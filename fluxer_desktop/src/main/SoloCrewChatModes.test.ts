// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the instructions each chat mode gives an agent at start.

import {chatModeInstructions} from '@electron/main/SoloCrewChatModes';
import {describe, expect, it} from 'vitest';

const CHANNEL = '1234567890123456789';

describe('chatModeInstructions', () => {
	it('tells a direct agent nothing', () => {
		expect(chatModeInstructions('direct', CHANNEL)).toBe('');
	});

	it('tells a thread agent to make a thread on its main channel’s messages and reply there in the same turn', () => {
		const text = chatModeInstructions('thread', CHANNEL);
		const parts = [
			CHANNEL,
			'create_thread',
			'same turn',
			'not a reply',
			'already has a thread',
			'main channel instead',
			'fetch_messages',
		];
		for (const part of parts) {
			expect(text).toContain(part);
		}
	});

	it('tells a forum agent each post is its own work, named by thread_name, and never to make a thread', () => {
		const text = chatModeInstructions('forum', CHANNEL);
		for (const part of [CHANNEL, 'thread_name', 'fetch_messages', 'chat_id as channel', 'never call create_thread']) {
			expect(text).toContain(part);
		}
	});

	it('keeps each on one line', () => {
		for (const mode of ['thread', 'forum'] as const) expect(chatModeInstructions(mode, CHANNEL)).not.toContain('\n');
	});
});
