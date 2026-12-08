// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: an agent made with a text channel moves to a forum from its edit. The server can't turn a
// text channel into a forum, so the move makes a forum with the old channel's name in the agent's
// crew, saves it as the agent's channel before anything else, renames the old channel with -old (its
// messages stay), takes the bot's own overwrite off it, so the phone, which prefers a channel with
// that overwrite, opens the forum, and restarts the agent. Like the setup, it is bound to the
// account and server that started it, and a forum made but not saved is saved first on the next try,
// never made again.

import {Endpoints} from '@app/features/app/constants/Endpoints';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {
	agentChannelBody,
	describeSetupError,
	isSetUp,
	recorder,
	type SpritePatch,
	type SpritePost,
	type SpriteRemove,
	SpriteSaveError,
} from '@app/features/solocrew/SpriteSetup';
import {agentRestarts} from '@app/features/solocrew/SpriteSetupState';
import type {SoloCrewAgent, SoloCrewAgentUpdate, SoloCrewDesktopAPI} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

const OLD_SUFFIX = '-old';
/** The longest channel name the server takes, counted as it counts, in UTF-16 units. */
const CHANNEL_NAME_MAX = 100;

/**
 * The old channel's name once its agent has moved: as it is when it already ends in -old, else with
 * -old added, cut first so it stays within the server's limit, without splitting a character.
 */
export function oldChannelName(name: string): string {
	if (name.endsWith(OLD_SUFFIX)) return name;
	const kept = name.slice(0, CHANNEL_NAME_MAX - OLD_SUFFIX.length).replace(/[\uD800-\uDBFF]$/, '');
	return `${kept}${OLD_SUFFIX}`;
}

/**
 * Whether the old channel has a category or permission overwrites besides its bot's, which the forum
 * doesn't get: it is made at the crew's top level with a new agent's overwrite only.
 */
export function hasOwnAudience(
	channel: {readonly parentId: string | null; readonly permissionOverwrites: Readonly<Record<string, unknown>>},
	botId: string | null,
): boolean {
	return channel.parentId !== null || Object.keys(channel.permissionOverwrites).some((id) => id !== botId);
}

/**
 * Renames an agent's old channel after its move: nothing when its name already ends in -old, and
 * nothing left to do when the server says the channel isn't there (removed, or no longer one this
 * account sees).
 */
export async function renameOldChannel(patch: SpritePatch, channelId: string, name: string): Promise<void> {
	if (name.endsWith(OLD_SUFFIX)) return;
	try {
		await patch(Endpoints.CHANNEL(channelId), {name: oldChannelName(name)});
	} catch (error) {
		if (!isGone(error)) throw error;
	}
}

/**
 * Takes the bot's own member overwrite off its old channel, with the server's call for one overwrite,
 * which leaves the others as they are; one already gone is no error, and a channel that isn't there
 * any more has none.
 */
export async function removeBotOverwrite(remove: SpriteRemove, channelId: string, botId: string): Promise<void> {
	try {
		await remove(`${Endpoints.CHANNEL(channelId)}/permissions/${botId}`);
	} catch (error) {
		if (!isGone(error)) throw error;
	}
}

/** Whether the server says the channel isn't there (removed, or no longer one this account sees). */
function isGone(error: unknown): boolean {
	return error instanceof HttpError && error.status === 404;
}

/** Stops the agent for its move; a window still up would stay on the old channel. */
async function stopForMove(desktop: Pick<SoloCrewDesktopAPI, 'stopAgent'>, id: string): Promise<void> {
	const {state} = await desktop.stopAgent(id);
	if (state === 'running' || state === 'waiting') {
		throw new Error('The agent’s window didn’t close, so it would stay on its old channel; stop it, then try again.');
	}
	// fork: a device that doesn't answer may have its window up still.
	if (state === 'unreachable') {
		throw new Error(
			'This Mac can’t reach the agent’s device to stop it, so it would stay on its old channel; try again once it can.',
		);
	}
}

/**
 * Moves a text-channel agent to a forum: stops it, makes a forum called `channelName` in its crew,
 * with the bot's overwrite, and saves it as the agent's channel together with Forum and the edit's
 * other settings. A forum an earlier try made but couldn't save (`unsaved`) is saved instead, with
 * this try's settings, and never made again; an agent on a forum already is left as it is.
 */
export async function moveToForum(
	post: SpritePost,
	desktop: Pick<SoloCrewDesktopAPI, 'saveAgent' | 'stopAgent'>,
	agent: SoloCrewAgent,
	edit: SoloCrewAgentUpdate,
	channelName: string,
	options: {readonly unsaved?: SoloCrewAgentUpdate; readonly onReplayed?: () => void} = {},
): Promise<SoloCrewAgent> {
	const save = recorder((update: SoloCrewAgentUpdate) => desktop.saveAgent(update), 'save the agent');
	// A failed save keeps the forum, to save on the next try.
	const saveForum = (channelId: string) => save({...edit, id: agent.id, channelId, chatMode: 'forum'}, true);
	const kept = options.unsaved?.id === agent.id ? options.unsaved.channelId : undefined;
	if (kept !== undefined) {
		// A window started since the try that made it runs on the old channel: the restart after this
		// save replaces it.
		const moved = await saveForum(kept);
		options.onReplayed?.();
		return moved;
	}
	if (agent.chatMode === 'forum') return agent;
	if (!isSetUp(agent) || agent.botId === null) throw new Error('Only an agent that is set up can move to a forum.');
	// Stopped first: the window keeps the channel it started with.
	await stopForMove(desktop, agent.id);
	// ponytail: an answer lost to an account switch (the request is aborted) leaves no forum to keep, so the
	// next try makes another, as the setup does for its channel; look the forum up by name if it matters.
	const forum = await post<{id: string}>(
		Endpoints.GUILD_CHANNELS(agent.guildId),
		agentChannelBody(channelName, 'forum', agent.botId),
	);
	return saveForum(forum.id);
}

/** An old channel a move couldn't rename, or take its bot's overwrite off, with why, to try again. */
export interface PendingRename {
	readonly agentId: string;
	readonly channelId: string;
	/** Its name before the move, which the forum took. */
	readonly name: string;
	/** Whether it has its -old name already. */
	readonly renamed: boolean;
	/** The agent's bot, whose own overwrite is still on it; null once that is gone. */
	readonly botId: string | null;
	readonly reason: string;
}

/**
 * Moving an agent to a forum outlives the view that started it, so closing the window or pressing
 * Save again can't lead to a second forum. One move runs at a time; a forum the Mac app couldn't
 * save is kept for that agent's next try, and a rename that failed is kept to try again alone.
 */
export class ForumConversionState {
	running = false;
	/** The agent the running or last move is for, whose failure `error` says. */
	agentId: string | null = null;
	error: string | null = null;
	// ponytail: one rename is kept; a second move whose rename fails too replaces it. Keep one per
	// agent if moves pile up.
	pendingRename: PendingRename | null = null;
	renaming = false;
	/** Per agent, the forum the Mac app couldn't save; that agent's next try saves it first. */
	private readonly unsaved = new Map<string, SoloCrewAgentUpdate>();
	/** fork: the agents this state moved whose restart hasn't worked yet; their next try restarts them. */
	private readonly restartsOwed = new Set<string>();

	constructor() {
		// Shallow: a deep observable would turn what goes to the Mac app into a proxy, which IPC can't copy.
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/**
	 * Moves `agent`, on its text channel as the form opened it, to a forum with `edit`'s settings,
	 * then renames its old channel, `channelName`, takes the bot's overwrite off it and restarts the
	 * agent; one another form moved already is only started. The agent as saved, or null when another
	 * move runs or this one failed.
	 */
	async run(
		post: SpritePost,
		patch: SpritePatch,
		remove: SpriteRemove,
		desktop: Pick<SoloCrewDesktopAPI, 'state' | 'saveAgent' | 'stopAgent' | 'startAgent' | 'restartAgent'>,
		agent: SoloCrewAgent,
		edit: SoloCrewAgentUpdate,
		channelName: string,
	): Promise<SoloCrewAgent | null> {
		if (this.running) return null;
		this.running = true;
		this.agentId = agent.id;
		this.error = null;
		try {
			// The form's copy may be older than a move another form made since: the Mac app's is read.
			const current = (await desktop.state()).agents.find((other) => other.id === agent.id);
			if (current === undefined) throw new Error('The Mac app no longer has this agent.');
			const moved = await moveToForum(post, desktop, current, edit, channelName, {
				unsaved: this.unsaved.get(agent.id),
				onReplayed: () => this.unsaved.delete(agent.id),
			});
			// Whichever form started it, an agent channel's settings open now show where it went.
			soloCrewAgents.put(moved);
			if (agent.chatMode !== 'forum' && agent.channelId !== null) {
				const {id: agentId, channelId, botId} = agent;
				await this.finish(patch, remove, {agentId, channelId, name: channelName, renamed: false, botId});
			}
			// A Start pressed while it moved may have opened a window on the old channel, which a start would
			// leave running: an agent this run moved, or an earlier run whose restart failed (its device out
			// of reach, say), is restarted; one another form moved already, only started.
			if (moved.channelId !== current.channelId) this.restartsOwed.add(agent.id);
			const started = await (this.restartsOwed.has(agent.id)
				? desktop.restartAgent(agent.id)
				: desktop.startAgent(agent.id));
			// A device that went out of reach once the stop was made answers with its status, not an error.
			if (started.state === 'unreachable') {
				throw new Error('This Mac can’t reach the agent’s device to start it on the forum; try again once it can.');
			}
			this.restartsOwed.delete(agent.id);
			agentRestarts.done(agent.id);
			return moved;
		} catch (failure) {
			runInAction(() => {
				if (failure instanceof SpriteSaveError && failure.update !== undefined) {
					this.unsaved.set(agent.id, failure.update);
				}
				this.error = describeSetupError(failure);
			});
			return null;
		} finally {
			runInAction(() => {
				this.running = false;
			});
		}
	}

	/** Tries again, alone, what a move couldn't finish on its old channel. */
	async retryRename(patch: SpritePatch, remove: SpriteRemove): Promise<void> {
		const pending = this.pendingRename;
		if (pending === null || this.renaming) return;
		this.renaming = true;
		try {
			await this.finish(patch, remove, pending);
		} finally {
			runInAction(() => {
				this.renaming = false;
			});
		}
	}

	/**
	 * Renames an old channel and takes its bot's overwrite off, each once and either without the
	 * other; what fails is kept to try again and doesn't stop the move.
	 */
	private async finish(patch: SpritePatch, remove: SpriteRemove, old: Omit<PendingRename, 'reason'>): Promise<void> {
		const {agentId, channelId, name} = old;
		let {renamed, botId} = old;
		let reason: string | null = null;
		if (!renamed) {
			try {
				await renameOldChannel(patch, channelId, name);
				renamed = true;
			} catch (failure) {
				reason = describeSetupError(failure);
			}
		}
		if (botId !== null) {
			try {
				await removeBotOverwrite(remove, channelId, botId);
				botId = null;
			} catch (failure) {
				reason ??= describeSetupError(failure);
			}
		}
		runInAction(() => {
			if (reason !== null) this.pendingRename = {agentId, channelId, name, renamed, botId, reason};
			else if (this.pendingRename?.channelId === channelId) this.pendingRename = null;
		});
	}
}

export const forumConversion = new ForumConversionState();
