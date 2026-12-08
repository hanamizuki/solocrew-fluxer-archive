// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's Agent tab as channel settings wire it in: whether a channel has it, and the read
// of the agents as the settings open. Kept here so the upstream files only call it.

import {currentAccount} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import {agentForChannel, soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {soloCrewDesktop} from '@app/features/solocrew/SoloCrewDesktop';
import {useEffect} from 'react';

/**
 * Whether a channel's settings have the Agent tab: only in the macOS app, where the agents' settings
 * live, and only on the channel of a set-up agent of the signed-in account on this server. It stays
 * while it is open, so an agent moved to a forum from it can say where it went.
 */
export function hasAgentTab(channelId: string): boolean {
	if (soloCrewDesktop() === null) return false;
	return agentForChannel(channelId, currentAccount()) !== undefined || soloCrewAgents.shownIn === channelId;
}

/**
 * For channel settings as they open: reads the agents again, and says whether this channel has the
 * Agent tab, read while rendering so the observer calling it follows the list.
 */
export function useAgentTab(channelId: string): boolean {
	useEffect(() => {
		const desktop = soloCrewDesktop();
		if (desktop !== null) void soloCrewAgents.load(desktop);
	}, []);
	return hasAgentTab(channelId);
}
