// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: a setup outlives the window that started it. The Steward's and the agent being created
// each run one at a time, and a server result the Mac app couldn't save yet is kept for the retry,
// so switching tabs or closing the window while it runs, or after it failed, can't lead to a second
// bot, community or channel.

import {
	type AgentSetupRequest,
	describeSetupError,
	isSetUp,
	type SetupUpdate,
	type SpritePatch,
	type SpritePost,
	SpriteSaveError,
	setUpAgent,
	strandsBot,
} from '@app/features/solocrew/SpriteSetup';
import type {
	SoloCrewAgent,
	SoloCrewAgentUpdate,
	SoloCrewDesktopAPI,
	SoloCrewSpriteUpdate,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

/** One setup's progress: whether it runs, why it last stopped, and what the Mac app has yet to save. */
export class SetupState<U extends SetupUpdate> {
	running = false;
	/** Why the last try stopped, as thrown, or null; a form may say some failures under their field. */
	failure: unknown = null;
	/** What the last try got from the server but the Mac app couldn't save; the next try saves it first. */
	unsaved: U | undefined = undefined;

	constructor() {
		// Shallow: a deep observable would turn what goes to the Mac app into a proxy, which IPC can't copy.
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/** Why the last try stopped, as the user reads it, or null. */
	get error(): string | null {
		return this.failure === null ? null : describeSetupError(this.failure);
	}

	/** Runs `setUp`, then `start` with its result. False when another setup is running or this one failed. */
	async run<R>(
		setUp: (unsaved: U | undefined) => Promise<R>,
		start: (result: R) => Promise<unknown>,
	): Promise<boolean> {
		if (this.running) return false;
		this.running = true;
		this.failure = null;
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
				this.failure = failure;
			});
			return false;
		} finally {
			runInAction(() => {
				this.running = false;
			});
		}
	}
}

/** An account and server: a setup's, or the one signed in, when there may be none (ownerId null). */
type Account = {readonly ownerId: string | null; readonly apiUrl: string};

/**
 * Whether the agent, a Steward on a device or a claimed agent was saved by this account on this server:
 * another's would be refused.
 */
export function isOf(
	record: {readonly ownerId?: string | null; readonly apiUrl?: string | null},
	account: Account,
): boolean {
	return record.ownerId === account.ownerId && record.apiUrl === account.apiUrl;
}

/**
 * `record` with what the last try made for it that the Mac app has yet to save, `unsaved`, laid over it,
 * all but the token, which a record only says it has.
 */
export function withUnsaved<R extends {readonly id: string}>(
	record: R | undefined,
	unsaved: {readonly id?: string; readonly token?: string} | undefined,
): R | undefined {
	if (record === undefined || unsaved?.id !== record.id) return record;
	const {token: _token, ...made} = unsaved;
	return {...record, ...made};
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
	/** The agent `request` was for, once its try knew: the one it continued, else the one its first save made. */
	private requestAgent: string | null = null;
	/** The agent once it is set up and started, until the form that shows it is left. */
	created: SoloCrewAgent | null = null;
	/** Why the server refused the bot's nickname in the crew on the last try, which went on without it. */
	nicknameRefused: string | null = null;
	/** Each agent as the last try read or saved it, which tells starting over what a kept result does. */
	private readonly seen = new Map<string, SoloCrewAgent>();

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	async create(
		post: SpritePost,
		patch: SpritePatch,
		desktop: Pick<
			SoloCrewDesktopAPI,
			'state' | 'saveAgent' | 'createFolder' | 'removeFolder' | 'startAgent' | 'stopAgent'
		>,
		request: AgentSetupRequest,
	): Promise<boolean> {
		if (this.setup.running) return false;
		this.request = request;
		this.requestAgent = null;
		this.created = null;
		this.nicknameRefused = null;
		return this.setup.run(
			async (unsaved) => {
				const {agents} = await desktop.state();
				for (const agent of agents) this.seen.set(agent.id, agent);
				// A result kept for an agent that is gone can never be saved, so it is let go.
				const kept = unsaved !== undefined && agents.some((agent) => agent.id === unsaved.id) ? unsaved : undefined;
				if (kept === undefined) this.forgetUnsaved();
				// The bot is named once, so a try that made it keeps its name, as the form shows.
				const saved = this.saved(agents, request);
				if (saved?.applicationId != null && saved.name !== request.name) {
					throw new Error(`The agent’s bot was already made as ${saved.name}, so the agent keeps that name.`);
				}
				// The agent this try is for, which what the form shows for its username goes with (requestFor).
				const id = this.continued(agents, request)?.id;
				runInAction(() => {
					this.requestAgent = id ?? null;
				});
				return setUpAgent(post, patch, desktop, request, {
					id,
					unsaved: kept,
					agents,
					onReplayed: this.forgetUnsaved,
					// A result kept from another account's try is saved for that one, not continued.
					onSaved: (agent) =>
						runInAction(() => {
							this.seen.set(agent.id, agent);
							if (isOf(agent, request)) {
								this.agentId = agent.id;
								this.requestAgent = agent.id;
							}
						}),
					onNicknameRefused: (reason) =>
						runInAction(() => {
							this.nicknameRefused = reason;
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

	/**
	 * The agent a try asking for `request` continues, with what the last try made that the Mac app has
	 * yet to save. Names are unique, so it is this account's agent of that name whose setup didn't
	 * finish, whether it stopped just now or before the app quit (another account's would be taken over
	 * before it has a bot), one whose new bot isn't in its crew yet (newBots) included, else the one the
	 * last try saved, maybe renamed since.
	 */
	continued(
		agents: ReadonlyArray<SoloCrewAgent>,
		request: Pick<AgentSetupRequest, 'name' | 'ownerId' | 'apiUrl'>,
	): SoloCrewAgent | undefined {
		return this.named(agents, request) ?? this.saved(agents, request);
	}

	/** This account's agent of that name whose setup didn't finish, as `continued` gives it. */
	named(
		agents: ReadonlyArray<SoloCrewAgent>,
		request: Pick<AgentSetupRequest, 'name' | 'ownerId' | 'apiUrl'>,
	): SoloCrewAgent | undefined {
		return withUnsaved(
			agents.find((agent) => agent.name === request.name && !isSetUp(agent) && isOf(agent, request)),
			this.setup.unsaved,
		);
	}

	/** The agent the last try saved, if it is this account's on this server, as `continued` gives it. */
	saved(agents: ReadonlyArray<SoloCrewAgent>, account: Account): SoloCrewAgent | undefined {
		return withUnsaved(
			agents.find((agent) => agent.id === this.agentId && isOf(agent, account)),
			this.setup.unsaved,
		);
	}

	/**
	 * The last try's request when it was for the agent the form continues (`continued`), so what was typed
	 * there shows only for that agent: a new one (none continued), the one it continued or saved, maybe
	 * renamed since, or the one of its name. Another unfinished agent the name continues gets null, and shows
	 * the username typed for its own bot instead (typedUsername).
	 */
	requestFor(continued: Pick<SoloCrewAgent, 'id' | 'name'> | undefined): AgentSetupRequest | null {
		const {request} = this;
		if (request === null || continued === undefined) return request;
		return continued.id === this.requestAgent || continued.name === request.name ? request : null;
	}

	/**
	 * Create a different agent: forgets the agent that failed, which its name still finishes. What
	 * the Mac app couldn't save for it is tried once more and let go, as quitting the app would, so
	 * a save the Mac app keeps refusing can't hold up every other agent. That try isn't waited for:
	 * the Mac app saves one thing at a time, so the new form's reads and the next try's saves come
	 * after it. A bot strandsBot says would be left outside the crew is let go unsaved, judged from
	 * the agent as the try that kept it saw it last, which no form's older read can contradict.
	 */
	startOver(desktop: Pick<SoloCrewDesktopAPI, 'saveAgent'>): void {
		if (this.setup.running) return;
		const {unsaved} = this.setup;
		const agent = unsaved?.id === undefined ? undefined : this.seen.get(unsaved.id);
		if (unsaved !== undefined && !strandsBot(agent, unsaved)) void desktop.saveAgent(unsaved).catch(() => undefined);
		this.forgetUnsaved();
		this.reset();
	}

	private forgetUnsaved(): void {
		this.setup.unsaved = undefined;
	}

	/** Forgets the agent made, once the flow has shown it. */
	reset(): void {
		if (this.setup.running) return;
		this.request = null;
		this.requestAgent = null;
		this.agentId = null;
		this.created = null;
		this.nicknameRefused = null;
	}
}

export const agentSetup = new AgentSetupState();

/**
 * The agents an edit saved with settings their window may not run with: it was open or on its way
 * when the save came. Their status says to restart them until they start again or are seen stopped.
 * The status page clears it on its own Start and Restart; anything else that starts an agent again
 * calls `done` too.
 */
class AgentRestarts {
	readonly ids = new Set<string>();

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true});
	}

	need(id: string): void {
		this.ids.add(id);
	}

	done(id: string): void {
		this.ids.delete(id);
	}
}

export const agentRestarts = new AgentRestarts();

export default new SetupState<SoloCrewSpriteUpdate>();
