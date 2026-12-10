// SPDX-License-Identifier: AGPL-3.0-or-later

import {sendChannelMessage, setupTestGuildWithMembers} from '@app/api/channel/tests/ChannelTestUtils';
import type {IGatewayService} from '@app/api/infrastructure/IGatewayService';
import {getGatewayService} from '@app/api/middleware/ServiceRegistry';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {HTTP_STATUS} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import type {MessageResponse} from '@fluxer/schema/src/domains/message/MessageResponseSchemas';
import {afterEach, beforeEach, describe, expect, it, type MockInstance, vi} from 'vitest';

describe('Reactions for Discord client libraries', () => {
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

	it('marks added and removed reactions as normal, not burst', async () => {
		const {owner, members, systemChannel} = await setupTestGuildWithMembers(harness, 1);
		const message = await sendChannelMessage(harness, owner.token, systemChannel.id, 'react to me');
		const path = `/channels/${systemChannel.id}/messages/${message.id}/reactions/${encodeURIComponent('👍')}/@me`;
		await createBuilder(harness, members[0]!.token).put(path).body(null).expect(HTTP_STATUS.NO_CONTENT).execute();
		await createBuilder(harness, members[0]!.token).delete(path).expect(HTTP_STATUS.NO_CONTENT).execute();

		await createBuilder(harness, members[0]!.token).put(path).body(null).expect(HTTP_STATUS.NO_CONTENT).execute();
		await createBuilder(harness, owner.token)
			.delete(`/channels/${systemChannel.id}/messages/${message.id}/reactions/${encodeURIComponent('👍')}`)
			.expect(HTTP_STATUS.NO_CONTENT)
			.execute();

		for (const event of ['MESSAGE_REACTION_ADD', 'MESSAGE_REACTION_REMOVE', 'MESSAGE_REACTION_REMOVE_EMOJI']) {
			const call = dispatchGuild.mock.calls.find(([params]) => params.event === event);
			expect(call?.[0].data).toMatchObject({type: 0, burst: false});
		}
	});

	it("gives a message's reactions Discord's fields under /v10 only", async () => {
		const {owner, members, systemChannel} = await setupTestGuildWithMembers(harness, 1);
		const message = await sendChannelMessage(harness, owner.token, systemChannel.id, 'react to me');
		const messagePath = `/channels/${systemChannel.id}/messages/${message.id}`;
		for (const [token, emoji] of [
			[owner.token, '👍'],
			[members[0]!.token, '🎉'],
		]) {
			await createBuilder(harness, token)
				.put(`${messagePath}/reactions/${encodeURIComponent(emoji)}/@me`)
				.body(null)
				.expect(HTTP_STATUS.NO_CONTENT)
				.execute();
		}
		// The owner reads the message in a list and on its own; reactions keyed by emoji name, emoji left out.
		const read = async (prefix: string) => {
			const listed = await createBuilder<Array<MessageResponse>>(harness, owner.token)
				.get(`${prefix}/channels/${systemChannel.id}/messages`)
				.execute();
			const fetched = await createBuilder<MessageResponse>(harness, owner.token)
				.get(`${prefix}${messagePath}`)
				.execute();
			return [listed.find((entry) => entry.id === message.id), fetched].map((entry) =>
				Object.fromEntries((entry?.reactions ?? []).map(({emoji, ...reaction}) => [emoji.name, reaction])),
			);
		};
		const discord = {count_details: {burst: 0, normal: 1}, me_burst: false, burst_colors: []};
		for (const reactions of await read('/v10')) {
			expect(reactions).toStrictEqual({
				'👍': {count: 1, me: true, ...discord},
				'🎉': {count: 1, me: false, ...discord},
			});
		}
		for (const prefix of ['/v1', '']) {
			for (const reactions of await read(prefix)) {
				expect(reactions).toStrictEqual({'👍': {count: 1, me: true}, '🎉': {count: 1}});
			}
		}
	});
});
