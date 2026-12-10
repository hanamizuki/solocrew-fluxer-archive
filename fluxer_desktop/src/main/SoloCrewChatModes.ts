// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what an agent's chat mode tells it, and what a Steward on a device is told. The plugin
// receives and sends as it always does; an agent that makes a thread for each message, or works in a
// forum, does so because these words are appended to its system prompt at start
// (--append-system-prompt), so every turn carries them. A thread started from a message has that
// message's ID, on Discord and on the server alike, which is how an agent finds a thread the plugin
// says is already there.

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

/**
 * What a Steward on a device is told at each start, on one line: where it runs, how SoloCrew runs that
 * device's agents (the device scripts' tmux server and session, start-agents.sh, the autostart list
 * and its log, the state folders, all in SoloCrewRemote), and what waits for the main Mac. Its own
 * window's environment isn't the one those scripts run in: tmux is named without the TMUX_TMPDIR its
 * shell files may set, as the app's attach command does, and start-agents.sh is run with the clean
 * environment the app's scripts get (DEVICE_SHELL), so the CLAUDE_CONFIG_DIR of the Steward's own
 * window can't change which plugin copies its check reads. Built from fixed text and the device's name
 * as pairing recorded it (one line, no control characters), never from a string the renderer sends.
 */
export function stewardInstructions(device: string): string {
	return `You are the SoloCrew Steward on this Mac, ${device}. The SoloCrew app runs on the owner's main Mac, not here. Here you look after SoloCrew's agents: they run in tmux (\`env -u TMUX_TMPDIR tmux -L solocrew\`, session \`solocrew\`, one window per agent, named after it; your own window is one of them); \`~/.solocrew/start-agents.sh\`, run with a clean environment as at login (\`/usr/bin/env -i HOME="$HOME" SHELL="$SHELL" USER="$USER" LOGNAME="$LOGNAME" /bin/sh ~/.solocrew/start-agents.sh\`), opens the window of every agent listed in \`~/.solocrew/autostart/\` that has none, so closing an agent's window and running that restarts the agent, unless its Discord plugin may no longer be SoloCrew's patched copy or an earlier SoloCrew wrote its \`.env\` (\`~/.solocrew/autostart.log\` then says why, and that agent waits for a start from the app); their plugin state is in \`~/.solocrew/data/agents/\`. Making bots or channels, adding them to crews and changing who can see a forum need the owner's account in the app on the main Mac: when asked for those, say they wait until that Mac is open.`;
}
