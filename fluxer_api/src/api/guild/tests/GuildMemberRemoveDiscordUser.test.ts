// SPDX-License-Identifier: AGPL-3.0-or-later

import {createGuildID, createUserID} from '@app/api/BrandedTypes';
import {setupTestGuildWithMembers} from '@app/api/channel/tests/ChannelTestUtils';
import {GuildRepository} from '@app/api/guild/repositories/GuildRepository';
import type {IGatewayService} from '@app/api/infrastructure/IGatewayService';
import {UserCacheService} from '@app/api/infrastructure/UserCacheService';
import {getGatewayService} from '@app/api/middleware/ServiceRegistry';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {HTTP_STATUS} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import {afterEach, beforeEach, describe, expect, it, type MockInstance, vi} from 'vitest';

describe('Member removal and ban events for Discord client libraries', () => {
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

	const usersOf = (event: string) =>
		dispatchGuild.mock.calls
			.filter(([params]) => params.event === event)
			.map(([params]) => (params.data as {user: {id: string; username?: string}}).user);

	it('carry the whole public user when a member leaves, is kicked, banned or unbanned', async () => {
		const {owner, members, guild} = await setupTestGuildWithMembers(harness, 4);
		const [leaver, kicked, banned, temporary] = members as [
			(typeof members)[0],
			(typeof members)[0],
			(typeof members)[0],
			(typeof members)[0],
		];
		const guildRepository = new GuildRepository();
		const guildId = createGuildID(BigInt(guild.id));
		const row = (await guildRepository.getMember(guildId, createUserID(BigInt(temporary.userId))))!.toRow();
		await guildRepository.upsertMember({...row, temporary: true}, row);
		await createBuilder(harness, leaver.token)
			.delete(`/users/@me/guilds/${guild.id}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, owner.token)
			.delete(`/guilds/${guild.id}/members/${kicked.userId}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, owner.token)
			.put(`/guilds/${guild.id}/bans/${banned.userId}`)
			.body({})
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, owner.token)
			.delete(`/guilds/${guild.id}/bans/${banned.userId}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, '')
			.post('/test/rpc-session-init')
			.body({type: 'kick_temporary_member', user_id: temporary.userId, guild_ids: [guild.id]})
			.expect(HTTP_STATUS.OK)
			.execute();

		const named = (user: {id: string}) => ({id: user.id, username: expect.any(String)});
		expect(usersOf('GUILD_MEMBER_REMOVE')).toEqual(
			[leaver, kicked, banned, temporary].map((member) => expect.objectContaining(named({id: member.userId}))),
		);
		expect(usersOf('GUILD_BAN_ADD')).toEqual([expect.objectContaining(named({id: banned.userId}))]);
		expect(usersOf('GUILD_BAN_REMOVE')).toEqual([expect.objectContaining(named({id: banned.userId}))]);
	});

	it('finish when the profile lookup fails, and then carry only the ID', async () => {
		const {owner, members, guild} = await setupTestGuildWithMembers(harness, 4);
		const [leaver, kicked, banned, temporary] = members as [
			(typeof members)[0],
			(typeof members)[0],
			(typeof members)[0],
			(typeof members)[0],
		];
		const guildRepository = new GuildRepository();
		const guildId = createGuildID(BigInt(guild.id));
		const row = (await guildRepository.getMember(guildId, createUserID(BigInt(temporary.userId))))!.toRow();
		await guildRepository.upsertMember({...row, temporary: true}, row);
		const leaveGuild = vi.spyOn(getGatewayService(), 'leaveGuild');
		const lookup = vi
			.spyOn(UserCacheService.prototype, 'getUserPartialResponse')
			.mockRejectedValue(new Error('users service unavailable'));

		await createBuilder(harness, leaver.token)
			.delete(`/users/@me/guilds/${guild.id}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, owner.token)
			.delete(`/guilds/${guild.id}/members/${kicked.userId}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, owner.token)
			.put(`/guilds/${guild.id}/bans/${banned.userId}`)
			.body({})
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		await createBuilder(harness, owner.token)
			.delete(`/guilds/${guild.id}/bans/${banned.userId}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();
		const kickedTemporary = await createBuilder<{data: {success: boolean}}>(harness, '')
			.post('/test/rpc-session-init')
			.body({type: 'kick_temporary_member', user_id: temporary.userId, guild_ids: [guild.id]})
			.expect(HTTP_STATUS.OK)
			.execute();
		expect(kickedTemporary.data.success).toBe(true);
		expect(lookup).toHaveBeenCalled();
		lookup.mockRestore();

		for (const gone of [leaver, kicked, banned, temporary]) {
			await createBuilder(harness, owner.token)
				.get(`/guilds/${guild.id}/members/${gone.userId}`)
				.expect(HTTP_STATUS.NOT_FOUND)
				.execute();
		}
		const bans = await createBuilder<Array<{user: {id: string}}>>(harness, owner.token)
			.get(`/guilds/${guild.id}/bans`)
			.execute();
		expect(bans.map((ban) => ban.user.id)).not.toContain(banned.userId);
		const left = leaveGuild.mock.calls.map(([params]) => params.userId.toString());
		expect(left).toEqual(expect.arrayContaining([banned.userId, temporary.userId]));
		leaveGuild.mockRestore();

		const named = (id: string) => expect.objectContaining({id, username: expect.any(String)});
		expect(usersOf('GUILD_MEMBER_REMOVE')).toEqual([
			{id: leaver.userId},
			{id: kicked.userId},
			named(banned.userId),
			{id: temporary.userId},
		]);
		expect(usersOf('GUILD_BAN_ADD')).toEqual([named(banned.userId)]);
		expect(usersOf('GUILD_BAN_REMOVE')).toEqual([{id: banned.userId}]);
	});
});
