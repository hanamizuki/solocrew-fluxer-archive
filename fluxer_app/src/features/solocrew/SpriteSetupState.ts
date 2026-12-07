// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: a setup outlives the window that started it. The Steward's and the agent being created
// each run one at a time, and a server result the Mac app couldn't save yet is kept for the retry,
// so switching tabs or closing the window while it runs, or after it failed, can't lead to a second
// bot, community or channel.

import {HttpError} from '@app/features/platform/types/EndpointError';
import {
	type AgentSetupRequest,
	errorReason,
	isSetUp,
	type SpritePost,
	SpriteSaveError,
	setUpAgent,
} from '@app/features/solocrew/SpriteSetup';
import type {
	SoloCrewAgent,
	SoloCrewAgentUpdate,
	SoloCrewDesktopAPI,
	SoloCrewSpriteUpdate,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

export function describeSetupError(error: unknown): string {
	if (error instanceof HttpError) {
		const message = (error.body as {message?: unknown} | null)?.message;
		return typeof message === 'string' ? message : error.message;
	}
	return errorReason(error);
}

/** One setup's progress: whether it runs, why it last stopped, and what the Mac app has yet to save. */
export class SetupState<U extends SoloCrewSpriteUpdate | SoloCrewAgentUpdate> {
	running = false;
	error: string | null = null;
	private unsaved: U | undefined = undefined;

	constructor() {
		// Shallow: a deep observable would turn what goes to the Mac app into a proxy, which IPC can't copy.
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/** Runs `setUp`, then `start` with its result. False when another setup is running or this one failed. */
	async run<R>(
		setUp: (unsaved: U | undefined) => Promise<R>,
		start: (result: R) => Promise<unknown>,
	): Promise<boolean> {
		if (this.running) return false;
		this.running = true;
		this.error = null;
		try {
			const result = await setUp(this.unsaved);
			runInAction(() => {
				this.unsaved = undefined;
			});
			await start(result);
			return true;
		} catch (failure) {
			runInAction(() => {
				if (failure instanceof SpriteSaveError) this.unsaved = failure.update as U | undefined;
				this.error = describeSetupError(failure);
			});
			return false;
		} finally {
			runInAction(() => {
				this.running = false;
			});
		}
	}
}

/**
 * The agent Create an Agent is making. One at a time; what was asked for stays after a failure, so
 * the flow opened again shows it and Try again continues it.
 */
export class AgentSetupState {
	readonly setup = new SetupState<SoloCrewAgentUpdate>();
	request: AgentSetupRequest | null = null;
	/** The agent the last try saved, which the next one continues for the same account and server. */
	agentId: string | null = null;
	/** The agent once it is set up and started, until the flow's last step is left. */
	created: SoloCrewAgent | null = null;

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	async create(
		post: SpritePost,
		desktop: Pick<SoloCrewDesktopAPI, 'state' | 'saveAgent' | 'createFolder' | 'startAgent'>,
		request: AgentSetupRequest,
	): Promise<boolean> {
		if (this.setup.running) return false;
		// Another account's agent, or one on another server, would be refused; that one starts afresh.
		if (this.request?.ownerId !== request.ownerId || this.request.apiUrl !== request.apiUrl) this.agentId = null;
		this.request = request;
		this.created = null;
		return this.setup.run(
			async (unsaved) => {
				// Names are unique, so this account's agent of that name whose setup didn't finish, whether
				// it stopped just now or before the app quit, is the one to continue (another account's
				// would be taken over before it has a bot); else the one the last try saved, maybe renamed.
				const {agents} = await desktop.state();
				const named = agents.find(
					(agent) =>
						agent.name === request.name &&
						!isSetUp(agent) &&
						agent.ownerId === request.ownerId &&
						agent.apiUrl === request.apiUrl,
				);
				return setUpAgent(post, desktop, request, {
					id: named?.id ?? this.agentId ?? undefined,
					unsaved,
					// A result kept from another account's try is saved for that one, not continued.
					onSaved: (agent) =>
						runInAction(() => {
							if (agent.ownerId === request.ownerId && agent.apiUrl === request.apiUrl) this.agentId = agent.id;
						}),
				});
			},
			async (agent) => {
				await desktop.startAgent(agent.id);
				runInAction(() => {
					this.agentId = null;
					this.created = agent;
				});
			},
		);
	}

	/** Forgets the agent made, once the flow has shown it. */
	reset(): void {
		if (this.setup.running) return;
		this.request = null;
		this.agentId = null;
		this.created = null;
	}
}

export const agentSetup = new AgentSetupState();

export default new SetupState<SoloCrewSpriteUpdate>();
