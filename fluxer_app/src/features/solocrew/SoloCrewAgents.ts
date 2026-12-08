// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the agents on this Mac, as the window last read them from the Mac app. A channel's settings
// decide their tabs at once, so the Agent tab of an agent's channel (ChannelSettingsModalUtils)
// comes from this list, which the settings read again as they open.

import {canEdit} from '@app/features/solocrew/SpriteSetup';
import type {SoloCrewAgent, SoloCrewDesktopAPI} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

class SoloCrewAgents {
	agents: ReadonlyArray<SoloCrewAgent> = [];
	/**
	 * The channel whose Agent tab is open. It stays in that channel's tab list while open, so an
	 * agent moved to a forum from it can say where it went.
	 */
	shownIn: string | null = null;
	/**
	 * The last read from the Mac app: under way, which may bring newer agents than the list kept
	 * meanwhile, done, or failed, when the list is the one kept from before.
	 */
	read: 'reading' | 'done' | 'failed' = 'done';
	/** Reads started, so only the latest one's answer counts. */
	private reads = 0;

	constructor() {
		// Shallow: a deep observable would turn what goes to the Mac app into a proxy, which IPC can't copy.
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/** Reads the agents from the Mac app; a read that fails keeps the last list. */
	async load(desktop: Pick<SoloCrewDesktopAPI, 'state'>): Promise<void> {
		const read = ++this.reads;
		this.read = 'reading';
		const state = await desktop.state().catch(() => null);
		runInAction(() => {
			if (read !== this.reads) return;
			if (state !== null) this.agents = state.agents;
			this.read = state === null ? 'failed' : 'done';
		});
	}

	/** Puts an agent as the Mac app saved it in place of the one with its ID. */
	put(agent: SoloCrewAgent): void {
		this.agents = [...this.agents.filter((other) => other.id !== agent.id), agent];
	}

	show(channelId: string | null): void {
		this.shownIn = channelId;
	}
}

export const soloCrewAgents = new SoloCrewAgents();

/**
 * The agent whose channel this is, if the signed-in account made it on this server and it is set up:
 * another account's isn't this one's to change, and Create an Agent finishes an unfinished one.
 */
export function agentForChannel(
	channelId: string,
	account: {readonly ownerId: string | null; readonly apiUrl: string},
): SoloCrewAgent | undefined {
	return soloCrewAgents.agents.find((agent) => agent.channelId === channelId && canEdit(agent, account));
}
