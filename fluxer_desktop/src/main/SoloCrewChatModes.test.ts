// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the instructions each chat mode gives an agent at start.

import {chatModeInstructions, stewardInstructions} from '@electron/main/SoloCrewChatModes';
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

describe('stewardInstructions', () => {
	it('tells a Steward on a device where it is, how its agents run there and what waits for the main Mac', () => {
		const text = stewardInstructions('Mac mini');
		expect(text).toMatch(/^You are the SoloCrew Steward on this Mac, Mac mini\. /);
		// What the device scripts use (SoloCrewRemote), which the device test of a Steward's start checks.
		const parts = [
			'`env -u TMUX_TMPDIR tmux -L solocrew`, session `solocrew`',
			'your own window is one of them',
			'`/usr/bin/env -i HOME="$HOME" SHELL="$SHELL" USER="$USER" LOGNAME="$LOGNAME" /bin/sh ~/.solocrew/start-agents.sh`',
			'`~/.solocrew/autostart/`',
			'`~/.solocrew/autostart.log`',
			'`~/.solocrew/data/agents/`',
			'wait until that Mac is open',
		];
		for (const part of parts) expect(text).toContain(part);
		expect(text).not.toContain('\n');
	});
});
