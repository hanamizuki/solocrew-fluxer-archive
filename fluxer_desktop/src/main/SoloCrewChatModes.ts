// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what an agent's chat mode tells it. The plugin receives and sends as it always does; an
// agent that makes a thread for each message, or works in a forum, does so because these words are
// appended to its system prompt at start (--append-system-prompt), so every turn carries them. A
// thread started from a message has that message's ID, on Discord and on the server alike, which
// is how an agent finds a thread the plugin says is already there.

import type {SoloCrewChatMode} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/**
 * The instructions for an agent in `chatMode` whose channel is `channelId`, on one line, and '' for
 * direct, which needs none. Built here from fixed text and the recorded channel ID (a snowflake),
 * never from a string the renderer sends.
 */
export function chatModeInstructions(chatMode: SoloCrewChatMode, channelId: string): string {
	switch (chatMode) {
		case 'direct':
			return '';
		case 'thread':
			return `SoloCrew chat mode: a thread for each message. Each message whose chat_id is ${channelId}, your main channel (is_thread="false"), gets its own thread: call create_thread with that chat_id, the message's message_id and a short title in the user's language saying what it is about, then, in the same turn, reply in that thread, passing the ID create_thread returns as chat_id, not your main channel's. Making the thread is not a reply: always send the reply. If the message already has a thread, that thread's ID is the message's message_id: reply there. If making the thread or replying in it fails otherwise, reply in your main channel instead. Messages from a thread or a DM: reply where they came from, and when one continues work you have no context for, as after a restart, first read that thread's history with fetch_messages, passing its chat_id as channel.`;
		case 'forum':
			return `SoloCrew chat mode: forum. Your channel ${channelId} is a forum: each post in it is a thread for one long-running piece of work (its messages come with parent_channel_id="${channelId}"), and a message's thread_name is its post's title. Reply in the post a message came from, passing the message's chat_id, and never call create_thread. When a message continues work you have no context for, as after a restart, first read that post's history with fetch_messages, passing the message's chat_id as channel. A DM: reply in the DM.`;
	}
}
