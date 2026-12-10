// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's Steward setup makes the Steward's channel private with three overwrites, and gives a
// bot made to replace a lost token its own with one PUT. The user making them is the crew's owner, or a
// member with just what Create an Agent asks for (canAddAgent, AGENT_PERMISSIONS in fluxer_app's
// SpriteSetup.ts, whose tests pin the body sent). An upstream sync that changes who may set them fails here
// instead of in a setup.

import {createTestBotAccount} from '@app/api/bot/tests/BotTestUtils';
import {setupTestGuildWithMembers} from '@app/api/channel/tests/ChannelTestUtils';
import {addMemberRole} from '@app/api/guild/tests/GuildTestUtils';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {HTTP_STATUS} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import {ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import {ThreadPermissionFlags} from '@fluxer/constants/src/ThreadPermissionUtils';
import type {ChannelResponse} from '@fluxer/schema/src/domains/channel/ChannelSchemas';
import type {GuildRoleResponse} from '@fluxer/schema/src/domains/guild/GuildRoleSchemas';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';

// The app sends these on every request; without them the server drops the thread bits it is given.
const FEATURES = 'X-Fluxer-Features';
const CAPABLE = 'view_channel_members_permission,channel_threads';

// What the Steward's bot gets, its overwrite on its channel, and what Create an Agent asks for.
const BOT =
	Permissions.VIEW_CHANNEL |
	Permissions.SEND_MESSAGES |
	Permissions.READ_MESSAGE_HISTORY |
	Permissions.ADD_REACTIONS |
	Permissions.ATTACH_FILES |
	Permissions.EMBED_LINKS;
const BOT_OVERWRITE =
	BOT | ThreadPermissionFlags.CREATE_PUBLIC_THREADS | ThreadPermissionFlags.SEND_MESSAGES_IN_THREADS;
const AGENT_MAKER =
	BOT_OVERWRITE |
	Permissions.MANAGE_GUILD |
	Permissions.MANAGE_CHANNELS |
	Permissions.MANAGE_ROLES |
	Permissions.MANAGE_NICKNAMES;

describe('a SoloCrew Steward’s private channel', () => {
	let harness: ApiTestHarness;
	beforeAll(async () => {
		harness = await createApiTestHarness();
	});
	beforeEach(async () => {
		await harness.reset();
	});
	afterAll(async () => {
		await harness?.shutdown();
	});

	/** A bot added to the crew by `token`, as the setup adds the Steward's. */
	async function addBot(token: string, guildId: string) {
		const bot = await createTestBotAccount(harness);
		await createBuilder(harness, token)
			.post('/oauth2/authorize/consent')
			.header(FEATURES, CAPABLE)
			.body({client_id: bot.appId, scope: 'bot', guild_id: guildId, permissions: BOT.toString()})
			.execute();
		return bot;
	}

	/** The channel as `token` sees it, each overwrite by its ID. */
	async function overwrites(token: string, channelId: string) {
		const channel = await createBuilder<ChannelResponse>(harness, token)
			.get(`/channels/${channelId}`)
			.header(FEATURES, CAPABLE)
			.execute();
		return Object.fromEntries(
			(channel.permission_overwrites ?? []).map(({id, type, allow, deny}) => [id, {type, allow, deny}]),
		);
	}

	async function status(token: string, channelId: string): Promise<number> {
		const response = await harness.requestJson({path: `/channels/${channelId}`, headers: {Authorization: token}});
		return response.status;
	}

	/**
	 * Makes the Steward's channel as `owner`, checks who sees it, then gives a second bot, as for a lost
	 * token, the bot's overwrite there.
	 */
	async function makeAndReplaceBot(owner: {token: string; userId: string}, other: {token: string}, guildId: string) {
		const bot = await addBot(owner.token, guildId);
		const channel = await createBuilder<ChannelResponse>(harness, owner.token)
			.post(`/guilds/${guildId}/channels`)
			.header(FEATURES, CAPABLE)
			.body({
				name: 'steward',
				type: ChannelTypes.GUILD_TEXT,
				permission_overwrites: [
					{id: guildId, type: 0, deny: Permissions.VIEW_CHANNEL.toString()},
					{id: owner.userId, type: 1, allow: BOT.toString()},
					{id: bot.botUserId, type: 1, allow: BOT_OVERWRITE.toString()},
				],
			})
			.execute();
		expect(await overwrites(owner.token, channel.id)).toEqual({
			[guildId]: {type: 0, allow: '0', deny: Permissions.VIEW_CHANNEL.toString()},
			[owner.userId]: {type: 1, allow: BOT.toString(), deny: '0'},
			[bot.botUserId]: {type: 1, allow: BOT_OVERWRITE.toString(), deny: '0'},
		});
		expect(await status(`Bot ${bot.botToken}`, channel.id)).toBe(HTTP_STATUS.OK);
		expect([HTTP_STATUS.FORBIDDEN, HTTP_STATUS.NOT_FOUND]).toContain(await status(other.token, channel.id));

		const replacement = await addBot(owner.token, guildId);
		expect(await status(`Bot ${replacement.botToken}`, channel.id)).not.toBe(HTTP_STATUS.OK);
		await createBuilder(harness, owner.token)
			.put(`/channels/${channel.id}/permissions/${replacement.botUserId}`)
			.header(FEATURES, CAPABLE)
			.body({type: 1, allow: BOT_OVERWRITE.toString()})
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		expect((await overwrites(owner.token, channel.id))[replacement.botUserId]).toEqual({
			type: 1,
			allow: BOT_OVERWRITE.toString(),
			deny: '0',
		});
		expect(await status(`Bot ${replacement.botToken}`, channel.id)).toBe(HTTP_STATUS.OK);
	}

	it('is made, and lets a new bot in, by the crew’s owner', async () => {
		const {owner, members, guild} = await setupTestGuildWithMembers(harness, 1);
		await makeAndReplaceBot(owner, members[0], guild.id);
	});

	it('is made, and lets a new bot in, by a member with just what Create an Agent asks for', async () => {
		const {owner, members, guild} = await setupTestGuildWithMembers(harness, 2);
		const [maker, other] = members;
		const role = await createBuilder<GuildRoleResponse>(harness, owner.token)
			.post(`/guilds/${guild.id}/roles`)
			.header(FEATURES, CAPABLE)
			.body({name: 'agent makers', permissions: AGENT_MAKER.toString()})
			.execute();
		expect(BigInt(role.permissions)).toBe(AGENT_MAKER);
		await addMemberRole(harness, owner.token, guild.id, maker.userId, role.id);
		// Nothing from the everyone role, so the maker has the role's permissions and no more.
		await createBuilder(harness, owner.token)
			.patch(`/guilds/${guild.id}/roles/${guild.id}`)
			.header(FEATURES, CAPABLE)
			.body({permissions: '0'})
			.execute();
		await makeAndReplaceBot(maker, other, guild.id);
	});
});
