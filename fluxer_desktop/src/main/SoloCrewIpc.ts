// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: IPC for SoloCrew's settings, on macOS only. Only the app's own top-level document may
// call it, never a message's embed, an iframe or a page a link opened, and every value the
// renderer sends is checked here. A bot token goes into its plugin's .env and never comes back.

import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createChildLogger} from '@electron/common/Logger';
import {requirePrivilegedRendererDocumentSender} from '@electron/main/PrivilegedRendererDocuments';
import {
	agentStateDir,
	agentsWorkspace,
	changesSpriteOwner,
	createWorkspaceFolder,
	isAbsolutePathValue,
	isAgentId,
	isApiUrl,
	isDirectory,
	isFolderInside,
	isFolderName,
	listWorkspaceFolders,
	mergeAgent,
	mergeSprite,
	readAgentUpdate,
	readSoloCrewConfig,
	readSpriteToken,
	readSpriteUpdate,
	relativeInside,
	type SoloCrewConfig,
	type SoloCrewPaths,
	soloCrewPaths,
	writeSoloCrewConfig,
	writeSpriteEnv,
} from '@electron/main/SoloCrewHome';
import {
	agentWindow,
	attachCommand,
	checkSprite,
	isDefaultClaudeConfig,
	STEWARD_WINDOW,
	spriteStatus,
	startSprite,
	stopSprite,
	tmuxTarget,
	type WindowOwner,
} from '@electron/main/SoloCrewSprite';
import {
	SOLOCREW_CHANNELS,
	type SoloCrewAgent,
	type SoloCrewAgentRecord,
	type SoloCrewProblem,
	type SoloCrewSpriteRecord,
	type SoloCrewState,
	type SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {BrowserWindow, dialog, type IpcMainInvokeEvent, ipcMain, type OpenDialogOptions} from 'electron';

const logger = createChildLogger('SoloCrewIpc');

/**
 * The SoloCrew folder's own config first, chosen by default and listed before it exists (signing
 * in creates it), then ~/.claude when it exists, then the configs the recorded Steward and agents
 * use, which stay on offer after the SoloCrew folder moves away from them, then the configs the
 * user added. The disk is never searched.
 */
export async function claudeConfigCandidates(
	config: SoloCrewConfig,
	homedir: string = os.homedir(),
): Promise<Array<string>> {
	const ownConfig = path.join(config.workspace, 'harness', 'claude', 'steward');
	const defaultConfig = path.join(homedir, '.claude');
	const found = (await isDirectory(defaultConfig)) ? [defaultConfig] : [];
	const recorded = [config.sprite, ...config.agents].flatMap((record) =>
		record === null ? [] : [record.claudeConfig],
	);
	return [...new Set([ownConfig, ...found, ...recorded, ...config.claudeConfigs])];
}

/**
 * Like Dropbox, the SoloCrew folder exists as soon as the app knows it. One that can't be created,
 * on a drive that isn't mounted say, is only logged, so settings still open to pick another.
 */
async function ensureWorkspace(workspace: string): Promise<void> {
	try {
		await fs.mkdir(workspace, {recursive: true});
	} catch (error) {
		logger.warn('Could not create the SoloCrew folder', {code: (error as NodeJS.ErrnoException).code});
	}
}

/**
 * Where a recorded path is once the folder it may sit in changes from `from` to `to`. One inside
 * the old folder (by default the Steward's config, harness/claude/steward) follows to the same
 * place in the new one when that is there or the old one is gone; while only the old one is there
 * it stays, so a config's sign-in or a folder's files aren't cut off.
 */
async function movedPath(recorded: string, from: string, to: string): Promise<string> {
	// ~/.claude is the user's own, even when the SoloCrew folder was the home folder.
	if (isDefaultClaudeConfig(recorded)) return recorded;
	const inside = relativeInside(from, recorded);
	if (inside === null) return recorded;
	const moved = path.join(to, inside);
	// A path config.json can't keep (too long, say) would drop the whole record.
	if (!isAbsolutePathValue(moved)) return recorded;
	return (await isDirectory(moved)) || !(await isDirectory(recorded)) ? moved : recorded;
}

async function withToken(paths: SoloCrewPaths, agent: SoloCrewAgentRecord): Promise<SoloCrewAgent> {
	return {...agent, hasToken: (await readSpriteToken(agentStateDir(paths, agent.id))) !== null};
}

async function currentState(paths: SoloCrewPaths): Promise<SoloCrewState> {
	const config = await readSoloCrewConfig(paths);
	await ensureWorkspace(config.workspace);
	const hasToken = (await readSpriteToken(paths.spriteStateDir)) !== null;
	return {
		workspace: config.workspace,
		claudeConfigs: await claudeConfigCandidates(config),
		sprite: config.sprite === null ? null : {...config.sprite, hasToken},
		agents: await Promise.all(config.agents.map((agent) => withToken(paths, agent))),
	};
}

async function chooseFolder(event: IpcMainInvokeEvent, options: OpenDialogOptions): Promise<string | null> {
	const window = BrowserWindow.fromWebContents(event.sender);
	const result = window === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(window, options);
	const chosen = result.canceled ? undefined : result.filePaths[0];
	return isAbsolutePathValue(chosen) ? chosen : null;
}

/** Why an update was refused: the server's address said plainly, else the update as a whole. */
function invalidUpdate(value: unknown, what: string): Error {
	const apiUrl = (value as {apiUrl?: unknown} | null)?.apiUrl;
	if (apiUrl !== undefined && !isApiUrl(apiUrl))
		return new Error('The server’s address must use https, or http on this Mac');
	return new Error(`Invalid ${what} update`);
}

// Why the last start failed, under the Steward's key or an agent's ID, kept until a start succeeds
// or the user stops it: without a window, status alone would only say it's stopped.
const lastStartFailures = new Map<string, SoloCrewStatus>();
// Agent IDs are UUIDs, never this.
const STEWARD = 'steward';

const MAX_REASON_LENGTH = 300;

function failed(owner: WindowOwner, problem: SoloCrewProblem, reason: string | null = null): SoloCrewStatus {
	return {
		state: 'failed',
		problem,
		reason,
		lastLines: null,
		attachCommand: attachCommand(tmuxTarget(), owner.name),
		runningWithoutAsking: null,
		loginCommand: null,
	};
}

type Runnable = Pick<SoloCrewSpriteRecord, 'claudeConfig' | 'apiUrl' | 'ownerId' | 'channelId' | 'skipPermissions'>;

/** Where it runs: the folder claude starts in, the folders it may reach and the plugin's state folder. */
interface Place {
	readonly workspace: string;
	readonly extraFolders: ReadonlyArray<string>;
	readonly stateDir: string;
}

/** Starts the Steward or an agent; null while it isn't set up: no bot token, owner, channel or server yet. */
async function launch(
	record: Runnable | null,
	place: Place,
	paths: SoloCrewPaths,
	owner: WindowOwner,
): Promise<SoloCrewStatus | null> {
	const token = await readSpriteToken(place.stateDir);
	if (record?.apiUrl == null || record.ownerId === null || record.channelId === null || token === null) return null;
	const {claudeConfig, apiUrl, ownerId, channelId, skipPermissions} = record;
	const start = {...place, claudeConfig, paths, token, apiUrl, ownerId, channelId, skipPermissions};
	return startSprite(tmuxTarget(), start, owner);
}

/** Runs `run` and keeps why the start failed under `key`. */
async function start(
	key: string,
	owner: WindowOwner,
	run: () => Promise<SoloCrewStatus | null>,
): Promise<SoloCrewStatus> {
	let result: SoloCrewStatus;
	try {
		result = (await run()) ?? failed(owner, 'not-set-up');
	} catch (error) {
		// Before tmux, for example the plugin's server.ts gone or the state folder not writable.
		const reason = error instanceof Error ? error.message : String(error);
		result = failed(owner, 'start-error', reason.slice(0, MAX_REASON_LENGTH));
	}
	if (result.state === 'failed' && result.problem !== null) lastStartFailures.set(key, result);
	else lastStartFailures.delete(key);
	return result;
}

function startSteward(paths: SoloCrewPaths): Promise<SoloCrewStatus> {
	return start(STEWARD, STEWARD_WINDOW, async () => {
		const config = await readSoloCrewConfig(paths);
		const place = {workspace: config.workspace, extraFolders: [], stateDir: paths.spriteStateDir};
		return launch(config.sprite, place, paths, STEWARD_WINDOW);
	});
}

function startAgent(paths: SoloCrewPaths, agent: SoloCrewAgentRecord): Promise<SoloCrewStatus> {
	const owner = agentWindow(agent);
	const place = {
		workspace: agent.mainFolder,
		extraFolders: agent.extraFolders,
		stateDir: agentStateDir(paths, agent.id),
	};
	return start(agent.id, owner, () => launch(agent, place, paths, owner));
}

async function status(key: string, owner: WindowOwner): Promise<SoloCrewStatus> {
	const current = await spriteStatus(tmuxTarget(), owner);
	const last = lastStartFailures.get(key);
	const down = current.state === 'stopped' || current.state === 'failed';
	// Also over an earlier window that failed: the latest start's reason is the one to act on.
	if (last === undefined || !down || current.problem !== null) return current;
	const {problem, reason, lastLines, loginCommand} = last;
	return {...current, state: 'failed', problem, reason, loginCommand, lastLines: current.lastLines ?? lastLines};
}

async function stop(key: string, owner: WindowOwner): Promise<SoloCrewStatus> {
	lastStartFailures.delete(key);
	return stopSprite(tmuxTarget(), owner);
}

async function findAgent(paths: SoloCrewPaths, id: unknown): Promise<SoloCrewAgentRecord> {
	if (!isAgentId(id)) throw new Error('Invalid agent');
	const agent = (await readSoloCrewConfig(paths)).agents.find((candidate) => candidate.id === id);
	if (agent === undefined) throw new Error('Unknown agent');
	return agent;
}

let queue: Promise<unknown> = Promise.resolve();

/** One operation at a time, so two clicks can't open two windows or interleave config writes. */
function serialized<T>(task: () => Promise<T>): Promise<T> {
	const next = queue.then(task, task);
	queue = next.catch(() => undefined);
	return next;
}

/** `serial` false is for calls that only read, so a start that takes minutes doesn't hold them up. */
function handle(
	channel: string,
	task: (event: IpcMainInvokeEvent, value: unknown) => Promise<unknown>,
	serial = true,
): void {
	ipcMain.handle(channel, (event, value: unknown) => {
		requirePrivilegedRendererDocumentSender(event, channel);
		return serial ? serialized(() => task(event, value)) : task(event, value);
	});
}

let registered = false;

export function registerSoloCrewHandlers(): void {
	if (registered || process.platform !== 'darwin') return;
	registered = true;
	void serialized(async () => ensureWorkspace((await readSoloCrewConfig(soloCrewPaths())).workspace)).catch((error) =>
		logger.warn('Could not read the SoloCrew settings', {code: (error as NodeJS.ErrnoException).code}),
	);
	handle(SOLOCREW_CHANNELS.state, () => currentState(soloCrewPaths()));
	handle(SOLOCREW_CHANNELS.chooseWorkspace, async (event) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const workspace = await chooseFolder(event, {
			defaultPath: config.workspace,
			properties: ['openDirectory', 'createDirectory'],
		});
		if (workspace !== null) {
			const sprite = config.sprite && {
				...config.sprite,
				claudeConfig: await movedPath(config.sprite.claudeConfig, config.workspace, workspace),
			};
			// A failure kept from before, and its sign-in command, named the old config.
			if (sprite?.claudeConfig !== config.sprite?.claudeConfig) lastStartFailures.delete(STEWARD);
			const [from, to] = [agentsWorkspace(config.workspace), agentsWorkspace(workspace)];
			const agents = await Promise.all(
				config.agents.map(async (agent) => {
					const claudeConfig = await movedPath(agent.claudeConfig, config.workspace, workspace);
					if (claudeConfig !== agent.claudeConfig) lastStartFailures.delete(agent.id);
					return {
						...agent,
						claudeConfig,
						// Folders follow only from inside workspace/: anywhere else is the user's own.
						mainFolder: await movedPath(agent.mainFolder, from, to),
						extraFolders: await Promise.all(agent.extraFolders.map((folder) => movedPath(folder, from, to))),
					};
				}),
			);
			await writeSoloCrewConfig(paths, {...config, workspace, sprite, agents});
		}
		return currentState(paths);
	});
	handle(SOLOCREW_CHANNELS.addClaudeConfig, async (event) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const folder = await chooseFolder(event, {
			defaultPath: os.homedir(),
			properties: ['openDirectory', 'showHiddenFiles'],
		});
		if (folder !== null && !config.claudeConfigs.includes(folder)) {
			await writeSoloCrewConfig(paths, {...config, claudeConfigs: [...config.claudeConfigs, folder]});
		}
		return currentState(paths);
	});
	handle(SOLOCREW_CHANNELS.check, async (_event, value) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const claudeConfigs = await claudeConfigCandidates(config);
		if (typeof value !== 'string' || !claudeConfigs.includes(value)) throw new Error('Unknown Claude config');
		return checkSprite(value, paths.binDir);
	});
	handle(SOLOCREW_CHANNELS.saveSprite, async (_event, value) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const update = readSpriteUpdate(value, await claudeConfigCandidates(config));
		if (update === null) throw invalidUpdate(value, 'Steward');
		if (changesSpriteOwner(config.sprite, update)) {
			throw new Error('This Steward was set up by another account or on another server');
		}
		const {token, ...fields} = update;
		const sprite = mergeSprite(config.sprite, fields);
		if (sprite === null) throw new Error('Choose a Claude config first');
		// The token first: a recorded bot without its token would make a retried setup create another.
		if (token !== undefined) await writeSpriteEnv(paths.spriteStateDir, token, sprite.apiUrl);
		await writeSoloCrewConfig(paths, {...config, sprite});
		return currentState(paths);
	});
	handle(SOLOCREW_CHANNELS.status, () => status(STEWARD, STEWARD_WINDOW));
	handle(SOLOCREW_CHANNELS.start, () => startSteward(soloCrewPaths()));
	handle(SOLOCREW_CHANNELS.stop, () => stop(STEWARD, STEWARD_WINDOW));
	handle(SOLOCREW_CHANNELS.restart, async () => {
		await stop(STEWARD, STEWARD_WINDOW);
		return startSteward(soloCrewPaths());
	});
	handle(SOLOCREW_CHANNELS.saveAgent, async (_event, value) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const update = readAgentUpdate(value, await claudeConfigCandidates(config));
		if (update === null) throw invalidUpdate(value, 'agent');
		const {id = randomUUID(), token, ...fields} = update;
		const current = config.agents.find((agent) => agent.id === id) ?? null;
		if (update.id !== undefined && current === null) throw new Error('Unknown agent');
		const {mainFolder, extraFolders = []} = fields;
		if (mainFolder !== undefined && !(await isFolderInside(agentsWorkspace(config.workspace), mainFolder))) {
			throw new Error('The main folder must be a folder inside the SoloCrew folder’s workspace');
		}
		for (const folder of extraFolders) {
			if (!(await isDirectory(folder))) throw new Error('An extra folder isn’t there');
		}
		if (changesSpriteOwner(current, update)) {
			throw new Error('This agent was set up by another account or on another server');
		}
		const agent = mergeAgent(current, id, fields);
		if (agent === null) throw new Error('A new agent needs a name, a Claude config and a main folder');
		// Its window is named after it, and a window with its name that isn't its own counts as taken.
		const named = (other: SoloCrewAgentRecord) => other.id !== id && other.name === agent.name;
		if (agent.name === STEWARD_WINDOW.name || config.agents.some(named)) {
			throw new Error('Another agent, or the Steward’s window, already has that name');
		}
		// The token first: a recorded bot without its token would make a retried setup create another.
		if (token !== undefined) await writeSpriteEnv(agentStateDir(paths, id), token, agent.apiUrl);
		const agents =
			current === null ? [...config.agents, agent] : config.agents.map((other) => (other.id === id ? agent : other));
		await writeSoloCrewConfig(paths, {...config, agents});
		return withToken(paths, agent);
	});
	handle(SOLOCREW_CHANNELS.agentStatus, async (_event, value) => {
		const agent = await findAgent(soloCrewPaths(), value);
		return status(agent.id, agentWindow(agent));
	});
	handle(SOLOCREW_CHANNELS.startAgent, async (_event, value) => {
		const paths = soloCrewPaths();
		return startAgent(paths, await findAgent(paths, value));
	});
	handle(SOLOCREW_CHANNELS.stopAgent, async (_event, value) => {
		const agent = await findAgent(soloCrewPaths(), value);
		return stop(agent.id, agentWindow(agent));
	});
	handle(SOLOCREW_CHANNELS.restartAgent, async (_event, value) => {
		const paths = soloCrewPaths();
		const agent = await findAgent(paths, value);
		await stop(agent.id, agentWindow(agent));
		return startAgent(paths, agent);
	});
	handle(
		SOLOCREW_CHANNELS.listFolders,
		async (_event, value) => {
			// Only ever matched against folder names, so a bounded string is all it has to be.
			const filter = value ?? '';
			if (typeof filter !== 'string' || filter.length > 1024) throw new Error('Invalid folder filter');
			const config = await readSoloCrewConfig(soloCrewPaths());
			return listWorkspaceFolders(agentsWorkspace(config.workspace), filter);
		},
		false,
	);
	handle(SOLOCREW_CHANNELS.createFolder, async (_event, value) => {
		if (!isFolderName(value)) throw new Error('Invalid folder name');
		const config = await readSoloCrewConfig(soloCrewPaths());
		return createWorkspaceFolder(agentsWorkspace(config.workspace), value);
	});
	handle(
		SOLOCREW_CHANNELS.chooseExtraFolder,
		async (event) => {
			const config = await readSoloCrewConfig(soloCrewPaths());
			const options: OpenDialogOptions = {
				defaultPath: agentsWorkspace(config.workspace),
				properties: ['openDirectory', 'createDirectory'],
			};
			return chooseFolder(event, options);
		},
		false,
	);
}
