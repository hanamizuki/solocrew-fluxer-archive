// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: a setup outlives the window that started it. The Steward's and the agent being created
// each run one at a time, and a server result the Mac app couldn't save yet is kept for the retry,
// so switching tabs or closing the window while it runs, or after it failed, can't lead to a second
// bot, community or channel.

import {
	type AgentSetupRequest,
	type BotNameProblems,
	describeSetupError,
	isSetUp,
	type SpritePatch,
	type SpritePost,
	SpriteSaveError,
	setUpAgent,
	strandsBot,
	UsernameRefused,
} from '@app/features/solocrew/SpriteSetup';
import type {
	SoloCrewAgent,
	SoloCrewAgentUpdate,
	SoloCrewDesktopAPI,
	SoloCrewSpriteUpdate,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

/** One setup's progress: whether it runs, why it last stopped, and what the Mac app has yet to save. */
export class SetupState<U extends SoloCrewSpriteUpdate | SoloCrewAgentUpdate> {
	running = false;
	error: string | null = null;
	/** Whether the server refused the bot's username, which the form then says under that field. */
	usernameRefused = false;
	/** What the last try got from the server but the Mac app couldn't save; the next try saves it first. */
	unsaved: U | undefined = undefined;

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
		this.usernameRefused = false;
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
				this.usernameRefused = failure instanceof UsernameRefused;
			});
			return false;
		} finally {
			runInAction(() => {
				this.running = false;
			});
		}
	}
}

type Account = Pick<AgentSetupRequest, 'ownerId' | 'apiUrl'>;

/** Whether the agent was saved by this account on this server: another's would be refused. */
function isOf(agent: SoloCrewAgent, account: Account): boolean {
	return agent.ownerId === account.ownerId && agent.apiUrl === account.apiUrl;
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
	/** The agent once it is set up and started, until the form that shows it is left. */
	created: SoloCrewAgent | null = null;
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
		this.created = null;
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
				return setUpAgent(post, patch, desktop, request, {
					id: this.continued(agents, request)?.id,
					unsaved: kept,
					agents,
					onReplayed: this.forgetUnsaved,
					// A result kept from another account's try is saved for that one, not continued.
					onSaved: (agent) =>
						runInAction(() => {
							this.seen.set(agent.id, agent);
							if (isOf(agent, request)) this.agentId = agent.id;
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
	 * before it has a bot), else the one the last try saved, maybe renamed since.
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
		return this.withUnsaved(
			agents.find((agent) => agent.name === request.name && !isSetUp(agent) && isOf(agent, request)),
		);
	}

	/** The agent the last try saved, if it is this account's on this server, as `continued` gives it. */
	saved(agents: ReadonlyArray<SoloCrewAgent>, account: Account): SoloCrewAgent | undefined {
		return this.withUnsaved(agents.find((agent) => agent.id === this.agentId && isOf(agent, account)));
	}

	private withUnsaved(agent: SoloCrewAgent | undefined): SoloCrewAgent | undefined {
		const {unsaved} = this.setup;
		if (agent === undefined || unsaved?.id !== agent.id) return agent;
		const {token: _token, ...made} = unsaved;
		return {...agent, ...made};
	}

	/**
	 * Create a different agent: forgets the agent that failed, which its name still finishes. What
	 * the Mac app couldn't save for it is tried once more and let go, as quitting the app would, so
	 * a save the Mac app keeps refusing can't hold up every other agent. That try isn't waited for:
	 * the Mac app saves one thing at a time, so the new form's reads and the next try's saves come
	 * after it. A bot strandsBot says nothing would add to the crew is let go unsaved, judged from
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
		this.agentId = null;
		this.created = null;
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

/**
 * Why each agent's last edit couldn't change its bot's username or its crew nickname, until its next
 * save; the save itself went ahead. Kept outside the form, which its page may open again with the
 * agent as saved (an agent channel's settings do); the Agents tab stays on the form while an agent
 * has any, so they are seen.
 */
class BotNameEdits {
	readonly problems = new Map<string, BotNameProblems>();

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true});
	}

	/** Keeps an edit's problems for its agent; none, or null, forgets them. */
	put(id: string, problems: BotNameProblems | null): void {
		if (problems === null || (problems.username === null && problems.nickname === null)) this.problems.delete(id);
		else this.problems.set(id, problems);
	}
}

export const botNameEdits = new BotNameEdits();

export default new SetupState<SoloCrewSpriteUpdate>();
