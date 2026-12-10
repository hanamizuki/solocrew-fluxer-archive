// SPDX-License-Identifier: AGPL-3.0-or-later

import {createTestAccount} from '@app/api/auth/tests/AuthTestUtils';
import {createGuildID, createStickerID, createUserID} from '@app/api/BrandedTypes';
import {loadFixture} from '@app/api/channel/tests/AttachmentTestUtils';
import type {GuildStickerRow} from '@app/api/database/types/GuildTypes';
import {getPngDataUrl, VALID_PNG_BASE64} from '@app/api/emoji/tests/EmojiTestUtils';
import {discordStickerFormatType} from '@app/api/guild/GuildModel';
import {GuildRepository} from '@app/api/guild/repositories/GuildRepository';
import {createChannelInvite, createGuild, updateGuild} from '@app/api/guild/tests/GuildTestUtils';
import type {IGatewayService} from '@app/api/infrastructure/IGatewayService';
import {DiscordV10ResponseShapeMiddleware} from '@app/api/middleware/DiscordV10ResponseShapeMiddleware';
import {getGatewayService} from '@app/api/middleware/ServiceRegistry';
import {getInstanceConfigRepository} from '@app/api/middleware/ServiceSingletons';
import {GuildSticker} from '@app/api/models/GuildSticker';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import type {HonoEnv} from '@app/api/types/HonoEnv';
import {GuildFeatures} from '@fluxer/constants/src/GuildConstants';
import type {
	GuildStickerBulkCreateResponse,
	GuildStickerResponse,
	GuildStickerWithUserResponse,
} from '@fluxer/schema/src/domains/guild/GuildEmojiSchemas';
import {Hono} from 'hono';
import {afterEach, beforeEach, describe, expect, type MockInstance, test, vi} from 'vitest';

describe('Guild sticker fields for Discord client libraries', () => {
	let harness: ApiTestHarness;
	let dispatchGuild: MockInstance<IGatewayService['dispatchGuild']>;
	beforeEach(async () => {
		harness = await createApiTestHarness();
		dispatchGuild = vi.spyOn(getGatewayService(), 'dispatchGuild');
	});
	afterEach(async () => {
		dispatchGuild.mockRestore();
		await harness?.shutdown();
	});

	test('a sticker is a guild sticker with its format, guild and availability', async () => {
		const account = await createTestAccount(harness);
		const guild = await createGuild(harness, account.token, 'Stickers');
		const create = (name: string, image: string) =>
			createBuilder<GuildStickerWithUserResponse>(harness, account.token)
				.post(`/guilds/${guild.id}/stickers`)
				.body({name, description: name, tags: ['wave'], image})
				.execute();
		const still = await create('still', getPngDataUrl());
		const moving = await create('moving', `data:image/gif;base64,${loadFixture('animated.gif').toString('base64')}`);
		expect(still).toMatchObject({type: 2, format_type: 1, guild_id: guild.id, available: true, tags: ['wave']});
		expect(moving).toMatchObject({animated: true, format_type: 4});
		const listed = await createBuilder<Array<GuildStickerResponse>>(harness, account.token)
			.get(`/guilds/${guild.id}/stickers`)
			.execute();
		expect(listed.find((sticker) => sticker.id === still.id)).toMatchObject({type: 2, format_type: 1});
	});

	test("a sticker's tags are one comma-separated string under /v10 only", async () => {
		await getInstanceConfigRepository().updateGuildVisitsConfig({enabled: true, user_basis_points: 10000});
		const account = await createTestAccount(harness);
		const guild = await createGuild(harness, account.token, 'Tags');
		await updateGuild(harness, account.token, guild.id, {
			features: [...guild.features, GuildFeatures.CLONE_STICKER_ENABLED],
		});
		const target = await createGuild(harness, account.token, 'Tags Target');
		type Sticker = {id: string; tags: unknown};
		const tags = ['wave', 'hi'];
		// Requests keep Fluxer's shape: JSON with a list of tags.
		const created = await createBuilder<Sticker>(harness, account.token)
			.post(`/v10/guilds/${guild.id}/stickers`)
			.body({name: 'wave', description: 'wave', tags, image: getPngDataUrl()})
			.execute();
		const edited = await createBuilder<Sticker>(harness, account.token)
			.patch(`/v10/guilds/${guild.id}/stickers/${created.id}`)
			.body({name: 'waving', description: 'wave', tags})
			.execute();
		const bulk = await createBuilder<{success: Array<Sticker>}>(harness, account.token)
			.post(`/v10/guilds/${guild.id}/stickers/bulk`)
			.body({stickers: [{name: 'bulk', description: 'bulk', tags, image: getPngDataUrl()}]})
			.execute();
		const cloned = await createBuilder<Sticker>(harness, account.token)
			.post(`/v10/guilds/${target.id}/stickers/clone`)
			.body({source_sticker_id: created.id})
			.execute();
		expect([created, edited, ...bulk.success, cloned].map((sticker) => sticker.tags)).toEqual([
			'wave, hi',
			'wave, hi',
			'wave, hi',
			'wave, hi',
		]);
		// Only the response changes: the Guild Stickers Update sent while answering keeps the list.
		const update = dispatchGuild.mock.calls.find(([params]) => params.event === 'GUILD_STICKERS_UPDATE');
		expect(update?.[0].data).toMatchObject({stickers: [{id: created.id, tags}]});

		const visitor = await createTestAccount(harness);
		const invite = await createChannelInvite(harness, account.token, guild.system_channel_id!);
		await createBuilder(harness, visitor.token).post(`/invites/${invite.code}/visit`).body(null).execute();
		// The tags of the guild's stickers as listed, and in the guild a member and a visitor read.
		const read = async (prefix: string) => {
			const listed = await createBuilder<Array<Sticker>>(harness, account.token)
				.get(`${prefix}/guilds/${guild.id}/stickers`)
				.execute();
			const guilds = await Promise.all(
				[account, visitor].map((reader) =>
					createBuilder<{stickers?: Array<Sticker>; visiting?: boolean}>(harness, reader.token)
						.get(`${prefix}/guilds/${guild.id}`)
						.execute(),
				),
			);
			expect(guilds.map((entry) => entry.visiting ?? false)).toEqual([false, true]);
			return [listed, ...guilds.map((entry) => entry.stickers ?? [])].map((stickers) =>
				stickers.map((sticker) => sticker.tags),
			);
		};
		for (const stickerTags of await read('/v10')) {
			expect(stickerTags).toEqual(['wave, hi', 'wave, hi']);
		}
		for (const prefix of ['/v1', '']) {
			for (const stickerTags of await read(prefix)) {
				expect(stickerTags).toEqual([tags, tags]);
			}
		}
	});
});

describe('Discord /v10 response shape', () => {
	const body = {
		reactions: [{emoji: {id: null, name: '👍'}, count: 1}],
		stickers: [{id: '1', tags: ['wave', 'hi'], format_type: 1}],
		meme: {id: '2', tags: ['wave', 'hi']},
	};
	const app = new Hono<HonoEnv>();
	app.use('/v10/*', DiscordV10ResponseShapeMiddleware);
	app.get('/v10/shaped', (ctx) => ctx.json(body));
	app.post('/v10/internal/rpc', (ctx) => ctx.json(body));

	test('a body with reactions and stickers gets both changes, and other tags stay a list', async () => {
		const response = await app.request('/v10/shaped');
		expect(await response.json()).toStrictEqual({
			reactions: [
				{
					emoji: {id: null, name: '👍'},
					count: 1,
					count_details: {burst: 0, normal: 1},
					me: false,
					me_burst: false,
					burst_colors: [],
				},
			],
			stickers: [{id: '1', tags: 'wave, hi', format_type: 1}],
			meme: {id: '2', tags: ['wave', 'hi']},
		});
	});

	test('internal routes under /v10 keep the body as it is', async () => {
		const response = await app.request('/v10/internal/rpc', {method: 'POST'});
		expect(await response.json()).toStrictEqual(body);
	});
});

describe('Discord sticker format type', () => {
	test('is the format the sticker was uploaded in, or a guess from animation', () => {
		expect(discordStickerFormatType('png', false)).toBe(1);
		expect(discordStickerFormatType('png', true)).toBe(2);
		expect(discordStickerFormatType('apng', false)).toBe(2);
		expect(discordStickerFormatType('apng', true)).toBe(2);
		expect(discordStickerFormatType('gif', false)).toBe(4);
		expect(discordStickerFormatType('gif', true)).toBe(4);
		for (const format of ['webp', 'jpeg', 'avif', 'svg', null]) {
			expect(discordStickerFormatType(format, false)).toBe(1);
			expect(discordStickerFormatType(format, true)).toBe(4);
		}
	});

	test('a row stored without a format, as the Postgres store reads an old one, has none', () => {
		const row: Omit<GuildStickerRow, 'format'> = {
			guild_id: createGuildID(1n),
			sticker_id: createStickerID(2n),
			name: 'old',
			description: null,
			animated: true,
			tags: null,
			creator_id: createUserID(3n),
			version: 1,
		};
		expect(new GuildSticker(row as GuildStickerRow).toRow().format).toBeNull();
	});
});

// The test media service reads a PNG holding an acTL chunk as a png that moves, an APNG.
const APNG = getPngDataUrl(
	Buffer.concat([Buffer.from(VALID_PNG_BASE64, 'base64'), Buffer.from('acTL')]).toString('base64'),
);
const GIF = `data:image/gif;base64,${loadFixture('animated.gif').toString('base64')}`;

describe('Guild sticker format types', () => {
	let harness: ApiTestHarness;
	beforeEach(async () => {
		harness = await createApiTestHarness();
	});
	afterEach(async () => {
		await harness?.shutdown();
	});

	async function stickerGuild(name: string) {
		const account = await createTestAccount(harness);
		const guild = await createGuild(harness, account.token, name);
		const create = (stickerName: string, image: string) =>
			createBuilder<GuildStickerResponse>(harness, account.token)
				.post(`/guilds/${guild.id}/stickers`)
				.body({name: stickerName, description: stickerName, tags: [], image})
				.execute();
		// The list route maps its stickers on a path of its own, so every test reads it too.
		const listed = async () => {
			const stickers = await createBuilder<Array<GuildStickerWithUserResponse>>(harness, account.token)
				.get(`/guilds/${guild.id}/stickers`)
				.execute();
			return Object.fromEntries(stickers.map((sticker) => [sticker.name, sticker.format_type]));
		};
		return {account, guild, create, listed};
	}

	test('a sticker has the format type of the image it was uploaded as', async () => {
		const {account, guild, create, listed} = await stickerGuild('Formats');
		expect(await create('still', getPngDataUrl())).toMatchObject({animated: false, format_type: 1});
		expect(await create('apng', APNG)).toMatchObject({animated: true, format_type: 2});
		expect(await create('gif', GIF)).toMatchObject({animated: true, format_type: 4});
		const bulk = await createBuilder<GuildStickerBulkCreateResponse>(harness, account.token)
			.post(`/guilds/${guild.id}/stickers/bulk`)
			.body({stickers: [{name: 'bulk', description: 'bulk', tags: [], image: APNG}]})
			.execute();
		expect(bulk.success).toMatchObject([{name: 'bulk', format_type: 2}]);
		expect(await listed()).toEqual({still: 1, apng: 2, gif: 4, bulk: 2});
	});

	test('a sticker with no recorded format, as one made before, is typed by whether it moves', async () => {
		const {guild, create, listed} = await stickerGuild('Old Formats');
		await create('apng', APNG);
		const repository = new GuildRepository();
		for (const sticker of await repository.listStickers(createGuildID(BigInt(guild.id)))) {
			await repository.upsertSticker({...sticker.toRow(), format: null});
		}
		expect(await listed()).toEqual({apng: 4});
	});

	test("an edit keeps the format, and a clone takes its source's", async () => {
		const source = await stickerGuild('Clone Source');
		const apng = await source.create('apng', APNG);
		const edited = await createBuilder<GuildStickerResponse>(harness, source.account.token)
			.patch(`/guilds/${source.guild.id}/stickers/${apng.id}`)
			.body({name: 'renamed', description: 'renamed', tags: []})
			.execute();
		expect(edited).toMatchObject({name: 'renamed', format_type: 2});
		expect(await source.listed()).toEqual({renamed: 2});
		await updateGuild(harness, source.account.token, source.guild.id, {
			features: [...source.guild.features, GuildFeatures.CLONE_STICKER_ENABLED],
		});
		const target = await stickerGuild('Clone Target');
		const cloned = await createBuilder<GuildStickerResponse>(harness, target.account.token)
			.post(`/guilds/${target.guild.id}/stickers/clone`)
			.body({source_sticker_id: apng.id})
			.execute();
		expect(cloned).toMatchObject({name: 'renamed', format_type: 2});
		expect(await target.listed()).toEqual({renamed: 2});
	});
});
