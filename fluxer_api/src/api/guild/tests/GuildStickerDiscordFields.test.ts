// SPDX-License-Identifier: AGPL-3.0-or-later

import {createTestAccount} from '@app/api/auth/tests/AuthTestUtils';
import {createGuildID, createStickerID, createUserID} from '@app/api/BrandedTypes';
import {loadFixture} from '@app/api/channel/tests/AttachmentTestUtils';
import type {GuildStickerRow} from '@app/api/database/types/GuildTypes';
import {getPngDataUrl, VALID_PNG_BASE64} from '@app/api/emoji/tests/EmojiTestUtils';
import {discordStickerFormatType} from '@app/api/guild/GuildModel';
import {GuildRepository} from '@app/api/guild/repositories/GuildRepository';
import {createGuild, updateGuild} from '@app/api/guild/tests/GuildTestUtils';
import {GuildSticker} from '@app/api/models/GuildSticker';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import {GuildFeatures} from '@fluxer/constants/src/GuildConstants';
import type {
	GuildStickerBulkCreateResponse,
	GuildStickerResponse,
	GuildStickerWithUserResponse,
} from '@fluxer/schema/src/domains/guild/GuildEmojiSchemas';
import {afterEach, beforeEach, describe, expect, test} from 'vitest';

describe('Guild sticker fields for Discord client libraries', () => {
	let harness: ApiTestHarness;
	beforeEach(async () => {
		harness = await createApiTestHarness();
	});
	afterEach(async () => {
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
