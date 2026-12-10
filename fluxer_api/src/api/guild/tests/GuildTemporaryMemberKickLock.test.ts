// SPDX-License-Identifier: AGPL-3.0-or-later

import {createGuildID, createUserID} from '@app/api/BrandedTypes';
import {GuildRepository} from '@app/api/guild/repositories/GuildRepository';
import {withGuildMemberRoleWriteLock} from '@app/api/guild/services/member/GuildMemberRoleWriteLock';
import {setupTestGuildWithMembers} from '@app/api/guild/tests/GuildTestUtils';
import {getCacheService} from '@app/api/middleware/ServiceSingletons';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {HTTP_STATUS} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import {afterEach, beforeEach, describe, expect, test} from 'vitest';

interface KickTemporaryMemberResponse {
	type: string;
	data: {success: boolean};
}

describe('Kicking a temporary member', () => {
	let harness: ApiTestHarness;

	beforeEach(async () => {
		harness = await createApiTestHarness();
	});

	afterEach(async () => {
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

		const {kick, memberWhileLocked} = await withGuildMemberRoleWriteLock(
			getCacheService(),
			guildId,
			userId,
			async () => {
				const kick = createBuilder<KickTemporaryMemberResponse>(harness, '')
					.post('/test/rpc-session-init')
					.body({type: 'kick_temporary_member', user_id: userId.toString(), guild_ids: [guild.id]})
					.expect(HTTP_STATUS.OK)
					.execute();
				await new Promise((resolve) => setTimeout(resolve, 200));
				const memberWhileLocked = await guildRepository.getMember(guildId, userId);
				if (memberWhileLocked) {
					const row = memberWhileLocked.toRow();
					await guildRepository.upsertMember({...row, temporary: false}, row);
				}
				return {kick, memberWhileLocked};
			},
		);
		const response = await kick;

		expect(memberWhileLocked?.isTemporary).toBe(true);
		expect(response.data.success).toBe(true);
		const kept = await guildRepository.getMember(guildId, userId);
		expect(kept).not.toBeNull();
		expect(kept?.isTemporary).toBe(false);
	});
});
