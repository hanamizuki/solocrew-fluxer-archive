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
	deleteDeviceKey,
	discoverDevices,
	pairDevice,
	reachDevice,
	readPairRequest,
	SYSTEM_OPENSSH,
	tailscaleClis,
	unpairDevice,
} from '@electron/main/SoloCrewDevices';
import {
	agentStateDir,
	agentsWorkspace,
	changesSpriteOwner,
	createWorkspaceFolder,
	folderInside,
	isAbsolutePathValue,
	isAgentId,
	isApiUrl,
	isDirectory,
	isExtraFolders,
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
	type SpriteStart,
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
	type SoloCrewDeviceRecord,
	type SoloCrewPairing,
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
 * it stays, so a config's sign-in or a folder's files aren't cut off. With `orItself`, for agents'
 * folders, `from` itself follows to `to` the same way; a config that is the old folder stays.
 */
async function movedPath(recorded: string, from: string, to: string, orItself = false): Promise<string> {
	// ~/.claude is the user's own, even when the SoloCrew folder was the home folder.
	if (isDefaultClaudeConfig(recorded)) return recorded;
	const inside = orItself && path.relative(from, recorded) === '' ? '' : relativeInside(from, recorded);
	if (inside === null) return recorded;
	const moved = path.join(to, inside);
	// A path config.json can't keep (too long, say) would drop the whole record.
	if (!isAbsolutePathValue(moved)) return recorded;
	return (await isDirectory(moved)) || !(await isDirectory(recorded)) ? moved : recorded;
}

/**
 * An agent's main folder moves like the rest, but only to a folder inside the new workspace/ once
 * links are resolved, as saving requires; a link there that leads out leaves it where it was.
 */
async function movedMainFolder(recorded: string, from: string, to: string): Promise<string> {
	const moved = await movedPath(recorded, from, to);
	if (moved === recorded || !(await isDirectory(moved))) return moved;
	return (await folderInside(to, moved)) ?? recorded;
}

async function withToken(paths: SoloCrewPaths, agent: SoloCrewAgentRecord): Promise<SoloCrewAgent> {
	// A token file that can't be read still counts as saved: a setup mustn't make another bot over
	// it, and one agent's file mustn't fail the whole state. Starting that agent says why.
	const hasToken = await readSpriteToken(agentStateDir(paths, agent.id)).then(
		(token) => token !== null,
		() => true,
	);
	return {...agent, hasToken};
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
	const extraFolders = (value as {extraFolders?: unknown} | null)?.extraFolders;
	// Paths each fine but too long together for one tmux command.
	if (Array.isArray(extraFolders) && extraFolders.every(isAbsolutePathValue) && !isExtraFolders(extraFolders))
		return new Error('The extra folders are too long together, 4 KB at most');
	return new Error(`Invalid ${what} update`);
}

// Why the last start failed, under its owner's value (the Steward's 1, an agent's ID), kept until a
// start succeeds or the user stops it: without a window, status alone would only say it's stopped.
const lastStartFailures = new Map<string, SoloCrewStatus>();

const MAX_REASON_LENGTH = 300;

function failed(owner: WindowOwner, problem: SoloCrewProblem, reason: string | null = null): SoloCrewStatus {
	return {
		state: 'failed',
		problem,
		reason,
		lastLines: null,
		attachCommand: attachCommand(tmuxTarget(), owner.target),
		runningWithoutAsking: null,
		loginCommand: null,
	};
}

/**
 * Starts the Steward or an agent with what `load` reads: its record, the folder claude starts in,
 * the folders it may reach and the plugin's state folder. Not set up while there is no record, bot
 * token, owner, channel or server yet. Why it failed is kept under the owner's value.
 */
async function start(
	owner: WindowOwner,
	paths: SoloCrewPaths,
	load: () => Promise<
		Pick<SpriteStart, 'workspace' | 'extraFolders' | 'stateDir'> & {
			readonly record: Omit<SoloCrewSpriteRecord, 'guildCreated'> | null;
		}
	>,
): Promise<SoloCrewStatus> {
	let result: SoloCrewStatus;
	try {
		const {record, ...place} = await load();
		const token = await readSpriteToken(place.stateDir);
		if (record?.apiUrl == null || record.ownerId === null || record.channelId === null || token === null) {
			result = failed(owner, 'not-set-up');
		} else {
			const {claudeConfig, apiUrl, ownerId, channelId, skipPermissions} = record;
			result = await startSprite(
				tmuxTarget(),
				{...place, claudeConfig, paths, token, apiUrl, ownerId, channelId, skipPermissions},
				owner,
			);
		}
	} catch (error) {
		// Before tmux, for example the plugin's server.ts gone or the state folder not writable.
		const reason = error instanceof Error ? error.message : String(error);
		result = failed(owner, 'start-error', reason.slice(0, MAX_REASON_LENGTH));
	}
	if (result.state === 'failed' && result.problem !== null) lastStartFailures.set(owner.value, result);
	else lastStartFailures.delete(owner.value);
	return result;
}

function startSteward(paths: SoloCrewPaths): Promise<SoloCrewStatus> {
	return start(STEWARD_WINDOW, paths, async () => {
		const config = await readSoloCrewConfig(paths);
		return {record: config.sprite, workspace: config.workspace, extraFolders: [], stateDir: paths.spriteStateDir};
	});
}

function startAgent(paths: SoloCrewPaths, agent: SoloCrewAgentRecord): Promise<SoloCrewStatus> {
	return start(agentWindow(agent), paths, async () => {
		// Not checked against workspace/ again: a move of the SoloCrew folder can leave it at its old
		// path on purpose, and whatever could swap it for a link out could rewrite config.json and
		// Claude's own state file just as well, so a check here would guard nothing.
		// startSprite would make it again, empty, and run the agent there.
		if (!(await isDirectory(agent.mainFolder))) throw new Error(`The main folder ${agent.mainFolder} isn’t there`);
		// Checked when saved, but moving the SoloCrew folder can lengthen them past one tmux command.
		if (!isExtraFolders(agent.extraFolders)) {
			throw new Error('The extra folders are too long together to start the agent with');
		}
		// A Fluxer bot token starts with the ID of the application it was made for, and one saved for
		// another bot would sign the agent in as that bot. A token of any other shape isn't judged.
		const madeFor = /^(\d+)\./.exec((await readSpriteToken(agentStateDir(paths, agent.id))) ?? '')?.[1];
		if (madeFor !== undefined && agent.applicationId !== null && madeFor !== agent.applicationId) {
			throw new Error('The agent’s saved bot token is for another bot');
		}
		return {
			record: agent,
			workspace: agent.mainFolder,
			extraFolders: agent.extraFolders,
			stateDir: agentStateDir(paths, agent.id),
		};
	});
}

async function status(owner: WindowOwner): Promise<SoloCrewStatus> {
	const current = await spriteStatus(tmuxTarget(), owner);
	const last = lastStartFailures.get(owner.value);
	const down = current.state === 'stopped' || current.state === 'failed';
	// Also over an earlier window that failed: the latest start's reason is the one to act on.
	if (last === undefined || !down || current.problem !== null) return current;
	const {problem, reason, lastLines, loginCommand} = last;
	return {...current, state: 'failed', problem, reason, loginCommand, lastLines: current.lastLines ?? lastLines};
}

async function stop(owner: WindowOwner): Promise<SoloCrewStatus> {
	lastStartFailures.delete(owner.value);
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

// Each agent's starts, restarts and stops, in the order they were asked for under the ID asked
// with, so the latest wins: a stop waits out that agent's earlier start and a start its earlier
// stop. Another agent's long first start (bun, the plugin) holds up neither its stop nor its status.
const agentQueues = new Map<unknown, Promise<unknown>>();

function inAgentOrder<T>(id: unknown, task: () => Promise<T>): Promise<T> {
	const next = (agentQueues.get(id) ?? Promise.resolve()).then(task, task);
	const tail = next.catch(() => undefined);
	agentQueues.set(id, tail);
	void tail.then(() => {
		if (agentQueues.get(id) === tail) agentQueues.delete(id);
	});
	return next;
}

/**
 * `serial` false is for calls that only read, so a start that takes minutes doesn't hold them up,
 * and for an agent's start, restart and stop, which keep their order as inAgentOrder says; its
 * starts still take their turn in the shared queue, since starts share bun and the plugin install.
 */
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
			if (sprite?.claudeConfig !== config.sprite?.claudeConfig) lastStartFailures.delete(STEWARD_WINDOW.value);
			const [from, to] = [agentsWorkspace(config.workspace), agentsWorkspace(workspace)];
			const agents = await Promise.all(
				config.agents.map(async (agent) => {
					const claudeConfig = await movedPath(agent.claudeConfig, config.workspace, workspace);
					if (claudeConfig !== agent.claudeConfig) lastStartFailures.delete(agent.id);
					return {
						...agent,
						claudeConfig,
						// Folders follow only from workspace/, itself or inside it: anywhere else is the user's own.
						mainFolder: await movedMainFolder(agent.mainFolder, from, to),
						extraFolders: await Promise.all(agent.extraFolders.map((folder) => movedPath(folder, from, to, true))),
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
	handle(SOLOCREW_CHANNELS.status, () => status(STEWARD_WINDOW));
	handle(SOLOCREW_CHANNELS.start, () => startSteward(soloCrewPaths()));
	handle(SOLOCREW_CHANNELS.stop, () => stop(STEWARD_WINDOW));
	handle(SOLOCREW_CHANNELS.restart, async () => {
		await stop(STEWARD_WINDOW);
		return startSteward(soloCrewPaths());
	});
	handle(SOLOCREW_CHANNELS.saveAgent, async (_event, value) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const update = readAgentUpdate(value, await claudeConfigCandidates(config));
		if (update === null) throw invalidUpdate(value, 'agent');
		const {id = randomUUID(), token, ...sent} = update;
		const current = config.agents.find((agent) => agent.id === id) ?? null;
		if (update.id !== undefined && current === null) throw new Error('Unknown agent');
		// Kept as its path under workspace/, not a link that leads there, so it follows a move.
		const mainFolder =
			sent.mainFolder === undefined
				? undefined
				: await folderInside(agentsWorkspace(config.workspace), sent.mainFolder);
		if (mainFolder === null) throw new Error('The main folder must be a folder inside the SoloCrew folder’s workspace');
		const fields = mainFolder === undefined ? sent : {...sent, mainFolder};
		for (const folder of fields.extraFolders ?? []) {
			if (!(await isDirectory(folder))) throw new Error('An extra folder isn’t there');
		}
		if (changesSpriteOwner(current, update)) {
			throw new Error('This agent was set up by another account or on another server');
		}
		const agent = mergeAgent(current, id, fields);
		if (agent === null) throw new Error('A new agent needs a name, a Claude config and a main folder');
		// The owner lock above only holds a bot to an owner and server recorded with it, and a token
		// only through its bot: one saved alone could be sent to any server a later save names.
		const hasBot = agent.applicationId !== null || agent.botId !== null;
		if (hasBot && (agent.ownerId === null || agent.apiUrl === null)) {
			throw new Error('An agent’s bot needs its owner and server saved with it');
		}
		if (token !== undefined && !hasBot) throw new Error('An agent’s bot token needs its bot saved with it');
		// The recorded bot is the one whose token is saved, so another bot comes with its own token.
		const newBot =
			current !== null &&
			((current.applicationId !== null && agent.applicationId !== current.applicationId) ||
				(current.botId !== null && agent.botId !== current.botId));
		if (newBot && token === undefined) throw new Error('An agent’s new bot needs its token saved with it');
		// One bot, one agent: a bot two of them shared on a server would carry each DM to both.
		const sameBot = (other: Pick<SoloCrewAgentRecord, 'applicationId' | 'botId' | 'apiUrl'>) =>
			other.apiUrl === agent.apiUrl &&
			((agent.applicationId !== null && other.applicationId === agent.applicationId) ||
				(agent.botId !== null && other.botId === agent.botId));
		const others = config.agents.filter((other) => other.id !== id);
		if (hasBot && ((config.sprite !== null && sameBot(config.sprite)) || others.some(sameBot))) {
			throw new Error('Another agent, or the Steward, already has that bot');
		}
		// Its window is named after it, and a window with its name that isn't its own counts as taken.
		const named = (other: SoloCrewAgentRecord) => other.id !== id && other.name === agent.name;
		if (agent.name === STEWARD_WINDOW.name || config.agents.some(named)) {
			throw new Error('Another agent, or the Steward’s window, already has that name');
		}
		// An open window keeps the name it opened with, which another agent could then save and not start under.
		if (current !== null && agent.name !== current.name) {
			const open = await spriteStatus(tmuxTarget(), agentWindow(current));
			if (open.state !== 'stopped') throw new Error('Stop the agent before renaming it');
		}
		// The token first: a recorded bot without its token would make a retried setup create another.
		if (token !== undefined) await writeSpriteEnv(agentStateDir(paths, id), token, agent.apiUrl);
		const agents =
			current === null ? [...config.agents, agent] : config.agents.map((other) => (other.id === id ? agent : other));
		await writeSoloCrewConfig(paths, {...config, agents});
		// A failure kept from before, and its sign-in command, named the old config.
		if (current !== null && agent.claudeConfig !== current.claudeConfig) lastStartFailures.delete(id);
		return withToken(paths, agent);
	});
	handle(
		SOLOCREW_CHANNELS.agentStatus,
		async (_event, value) => {
			const agent = await findAgent(soloCrewPaths(), value);
			return status(agentWindow(agent));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.startAgent,
		(_event, value) =>
			inAgentOrder(value, () =>
				serialized(async () => {
					const paths = soloCrewPaths();
					return startAgent(paths, await findAgent(paths, value));
				}),
			),
		false,
	);
	handle(
		SOLOCREW_CHANNELS.stopAgent,
		(_event, value) =>
			inAgentOrder(value, async () => {
				const agent = await findAgent(soloCrewPaths(), value);
				return stop(agentWindow(agent));
			}),
		false,
	);
	handle(
		SOLOCREW_CHANNELS.restartAgent,
		(_event, value) =>
			inAgentOrder(value, () =>
				serialized(async () => {
					const paths = soloCrewPaths();
					const agent = await findAgent(paths, value);
					await stop(agentWindow(agent));
					return startAgent(paths, agent);
				}),
			),
		false,
	);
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
	registerDeviceHandlers();
}

// Pairings and removals go one at a time, in an order of their own, since their SSH logins take
// seconds; the records they write take their turn in the shared queue.
const DEVICES = Symbol('devices');

async function findDevice(paths: SoloCrewPaths, id: unknown): Promise<SoloCrewDeviceRecord> {
	// Made like an agent's, with crypto.randomUUID.
	if (!isAgentId(id)) throw new Error('Invalid device');
	const device = (await readSoloCrewConfig(paths)).devices?.find((candidate) => candidate.id === id);
	if (device === undefined) throw new Error('Unknown device');
	return device;
}

function writeDevices(
	paths: SoloCrewPaths,
	change: (devices: ReadonlyArray<SoloCrewDeviceRecord>) => ReadonlyArray<SoloCrewDeviceRecord>,
): Promise<ReadonlyArray<SoloCrewDeviceRecord>> {
	return serialized(async () => {
		const config = await readSoloCrewConfig(paths);
		const devices = change(config.devices ?? []);
		await writeSoloCrewConfig(paths, {...config, devices});
		return devices;
	});
}

function registerDeviceHandlers(): void {
	handle(SOLOCREW_CHANNELS.devices, async () => (await readSoloCrewConfig(soloCrewPaths())).devices ?? [], false);
	handle(
		SOLOCREW_CHANNELS.discoverDevices,
		async () => discoverDevices(await tailscaleClis(), (await readSoloCrewConfig(soloCrewPaths())).devices ?? []),
		false,
	);
	handle(
		SOLOCREW_CHANNELS.pairDevice,
		(_event, value) =>
			inAgentOrder(DEVICES, async (): Promise<SoloCrewPairing> => {
				const request = readPairRequest(value);
				if (request === null) throw new Error('Invalid pairing request');
				const paths = soloCrewPaths();
				// One record per address: one that is paired gives its device back, from any entry point.
				const paired = (await readSoloCrewConfig(paths)).devices?.find((device) => device.address === request.address);
				if (paired !== undefined) return {outcome: 'already-paired', device: paired};
				// Only a Mac Tailscale lists right now is ever connected to.
				const {peers} = await discoverDevices(await tailscaleClis(), []);
				const peer = peers.find((candidate) => candidate.address === request.address);
				if (peer === undefined) throw new Error('That Mac isn’t on this Mac’s tailnet');
				const pairing = await pairDevice(SYSTEM_OPENSSH, paths, peer, request.user, request.password);
				if (pairing.outcome !== 'paired') return pairing;
				const {device} = pairing;
				await writeDevices(paths, (devices) => [...devices, device]).catch(async (error: unknown) => {
					// Nothing would point to the new key: without it, the line on the device opens nothing.
					await deleteDeviceKey(paths, device.id);
					throw error;
				});
				return pairing;
			}),
		false,
	);
	handle(
		SOLOCREW_CHANNELS.checkDevice,
		async (_event, value) => {
			const paths = soloCrewPaths();
			return reachDevice(SYSTEM_OPENSSH, paths, await findDevice(paths, value));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.removeDevice,
		(_event, value) =>
			inAgentOrder(DEVICES, async () => {
				const paths = soloCrewPaths();
				const device = await findDevice(paths, value);
				// The key goes first: a record left without its key can be removed again, while a key left
				// without its record would still open the device.
				await unpairDevice(SYSTEM_OPENSSH, paths, device);
				return writeDevices(paths, (devices) => devices.filter((other) => other.id !== device.id));
			}),
		false,
	);
}
