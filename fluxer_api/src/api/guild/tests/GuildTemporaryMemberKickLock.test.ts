// SPDX-License-Identifier: AGPL-3.0-or-later

import {createGuildID, createUserID} from '@app/api/BrandedTypes';
import {GuildRepository} from '@app/api/guild/repositories/GuildRepository';
import {withGuildMemberRoleWriteLock} from '@app/api/guild/services/member/GuildMemberRoleWriteLock';
import {setupTestGuildWithMembers} from '@app/api/guild/tests/GuildTestUtils';
import {getGatewayService} from '@app/api/middleware/ServiceRegistry';
import {getCacheService} from '@app/api/middleware/ServiceSingletons';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {HTTP_STATUS, wait} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';

describe('Kicking a temporary member', () => {
	let harness: ApiTestHarness;

	beforeEach(async () => {
		harness = await createApiTestHarness();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await harness?.shutdown();
	});

	test('waits for the member role lock and keeps a member who got a role meanwhile', async () => {
		const {members, guild} = await setupTestGuildWithMembers(harness, 1);
		const guildId = createGuildID(BigInt(guild.id));
		const userId = createUserID(BigInt(members[0]!.userId));
		const guildRepository = new GuildRepository();
		const member = await guildRepository.getMember(guildId, userId);
		if (!member) throw new Error('expected the member row');
		await guildRepository.upsertMember({...member.toRow(), temporary: true}, member.toRow());

		const cache = getCacheService();
		const acquireLock = vi.spyOn(cache, 'acquireLock');
		const dispatchGuild = vi.spyOn(getGatewayService(), 'dispatchGuild');
		const leaveGuild = vi.spyOn(getGatewayService(), 'leaveGuild');
		const {kick, memberWhileLocked} = await withGuildMemberRoleWriteLock(cache, guildId, userId, async () => {
			const kick = createBuilder<{type: string; data: {success: boolean}}>(harness, '')
				.post('/test/rpc-session-init')
				.body({type: 'kick_temporary_member', user_id: userId.toString(), guild_ids: [guild.id]})
				.expect(HTTP_STATUS.OK)
				.execute();
			await wait(200);
			await vi.waitFor(() => expect(acquireLock).toHaveResolvedWith(null));
			const memberWhileLocked = await guildRepository.getMember(guildId, userId);
			if (memberWhileLocked) {
				const row = memberWhileLocked.toRow();
				await guildRepository.upsertMember({...row, temporary: false}, row);
			}
			return {kick, memberWhileLocked};
		});
		const response = await kick;

		expect(memberWhileLocked?.isTemporary).toBe(true);
		expect(response.data.success).toBe(true);
		const kept = await guildRepository.getMember(guildId, userId);
		expect(kept?.isTemporary).toBe(false);
		expect(dispatchGuild).not.toHaveBeenCalledWith(expect.objectContaining({event: 'GUILD_MEMBER_REMOVE'}));
		expect(leaveGuild).not.toHaveBeenCalled();
	});
});
