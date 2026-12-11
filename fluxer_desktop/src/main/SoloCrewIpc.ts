// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: IPC for SoloCrew's settings, on macOS only. Only the app's own top-level document may
// call it, never a message's embed, an iframe or a page a link opened, and every value the
// renderer sends is checked here. A bot token goes into its plugin's .env and never comes back.

import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {readExactPlainRecord} from '@electron/common/PlainRecord';
import {requirePrivilegedRendererDocumentSender} from '@electron/main/PrivilegedRendererDocuments';
import {chatModeInstructions, stewardInstructions} from '@electron/main/SoloCrewChatModes';
import {
	claimsFromScan,
	joinCrewOnDevice,
	readPicks,
	recheckJoin,
	scanAgents,
	withClaims,
	withClaimUpdate,
} from '@electron/main/SoloCrewClaim';
import {
	applyBeforeStart,
	applyHere,
	applyOn,
	applyOnDevice,
	atFolderAsSpelled,
	type ConfigPick,
	checkConfig,
	configNames,
	configsHere,
	configsOnDevice,
	everyConfig,
	harnessFolders,
	logApplied,
	managedConfigName,
	managedFolders,
	named,
	newConfigHere,
	platformFolders,
	readInstructions,
	readInstructionsSave,
	saveInstructions,
} from '@electron/main/SoloCrewConfigs';
import {
	type AdoptFrom,
	addConnector,
	adoptConnector,
	cancelLogin,
	connectorStartKeys,
	connectorsHere,
	connectorsOnDevice,
	isServerName,
	loginStatus,
	loginUrl,
	managedNameThere,
	pasteLogin,
	previewConnector,
	readConnectorInput,
	removeConnector,
	startLoginHere,
	startLoginOnDevice,
} from '@electron/main/SoloCrewConnectors';
import {
	discoverDevices,
	isDevicePassword,
	pairDevice,
	reachDevice,
	readPairRequest,
	SYSTEM_OPENSSH,
	tailscaleClis,
	unpairDevice,
} from '@electron/main/SoloCrewDevices';
import {installGit, makeRepository, sameFolder} from '@electron/main/SoloCrewGit';
import {
	agentStateDir,
	agentsWorkspace,
	changesSpriteOwner,
	createWorkspaceFolder,
	ENV_FILE,
	folderInside,
	isAbsolutePathValue,
	isAgentId,
	isApiUrl,
	isDirectory,
	isExtraFolders,
	isSameGatewayAgent,
	listWorkspaceFolders,
	mergeAgent,
	mergeDeviceSteward,
	mergeSprite,
	readAgentUpdate,
	readClaimUpdate,
	readDeviceStewardUpdate,
	readSoloCrewConfig,
	readSpriteToken,
	readSpriteUpdate,
	relativeInside,
	removeEmptyFolders,
	type SoloCrewConfig,
	type SoloCrewPaths,
	server,
	soloCrewPaths,
	writeSoloCrewConfig,
	writeSpriteEnv,
} from '@electron/main/SoloCrewHome';
import {addStartKeys, keysHere, keysOnHere, removeKeyHere, setKeyHere, startKeys} from '@electron/main/SoloCrewKeys';
import {openAbProgram, openAbRecord, startOpenAb, stopOpenAb} from '@electron/main/SoloCrewOpenAb';
import {
	checkOnDevice,
	copyKeysTo,
	createDeviceFolder,
	deviceAgentStatus,
	deviceClaudeConfigs,
	devicePaths,
	holdOnDevice,
	installHomebrewOnDevice,
	installOnDevice,
	keepAwakeOnDevice,
	keysOnDevice,
	listDeviceFolders,
	lmStudioModelsOnDevice,
	newDeviceConfig,
	removeDeviceFolder,
	removeKeyOnDevice,
	repositoryOnDevice,
	restoreOnDevice,
	setKeyOnDevice,
	sleepOnDevice,
	startOnDevice,
	stopOnDevice,
} from '@electron/main/SoloCrewRemote';
import {
	agentWindow,
	attachCommand,
	checkSprite,
	isDefaultClaudeConfig,
	lmStudioModelsHere,
	type SpriteStart,
	STEWARD_WINDOW,
	spriteStatus,
	startSprite,
	stopSprite,
	type TmuxTarget,
	tmuxTarget,
	type WindowOwner,
} from '@electron/main/SoloCrewSprite';
import {
	connectWorkspace,
	disconnectHistory,
	githubAccount,
	readSync,
	reconnectHistory,
	recordSyncFailure,
	startSync,
} from '@electron/main/SoloCrewSync';
import {
	isConfigName,
	isFolderPath,
	isKeyName,
	isKeyValue,
	isNewConfigName,
	isPlatform,
	outOfReachError,
	SOLOCREW_CHANNELS,
	SOLOCREW_MODELS,
	type SoloCrewAgent,
	type SoloCrewAgentRecord,
	type SoloCrewClaimedAgent,
	type SoloCrewConfigApplied,
	type SoloCrewConnect,
	type SoloCrewConnectorChange,
	type SoloCrewDevice,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSteward,
	type SoloCrewDeviceStewardRecord,
	type SoloCrewDeviceTool,
	type SoloCrewDiscovery,
	type SoloCrewGit,
	type SoloCrewHarness,
	type SoloCrewKeyChange,
	type SoloCrewKeysOn,
	type SoloCrewPairing,
	type SoloCrewPlatform,
	type SoloCrewProblem,
	type SoloCrewRemoval,
	type SoloCrewSpriteRecord,
	type SoloCrewState,
	type SoloCrewStatus,
	type SoloCrewWorkspaceRemote,
	type SoloCrewWorkspaceSync,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isOpenAbHarness, SESSION_LIMITS} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import {LMSTUDIO, modelFits, soloCrewProvider} from '@fluxer/desktop_ipc/src/SoloCrewProviders';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';
import {BrowserWindow, dialog, type IpcMainInvokeEvent, ipcMain, type OpenDialogOptions, shell} from 'electron';

const logger = createChildLogger('SoloCrewIpc');

/**
 * The SoloCrew folder's own config first, chosen by default and listed before it exists (signing
 * in creates it), then ~/.claude when it exists, then the other folders in the SoloCrew folder's
 * harness/claude/ (configs made there, as a device lists its own), then the configs the recorded Steward
 * and this Mac's agents use, which stay on offer after the SoloCrew folder moves away from them, then the
 * configs the user added. No other folder is searched; an agent on a device uses one of that device's.
 */
export async function claudeConfigCandidates(
	config: SoloCrewConfig,
	homedir: string = os.homedir(),
): Promise<Array<string>> {
	const ownConfig = path.join(config.workspace, 'harness', 'claude', 'steward');
	const defaultConfig = path.join(homedir, '.claude');
	const found = (await isDirectory(defaultConfig)) ? [defaultConfig] : [];
	// fork: an agent through OpenAB has another platform's config, never one to offer as Claude's.
	const claudeAgents = config.agents.filter((agent) => agent.device === THIS_MAC && agent.harness === 'claude');
	const recorded = [config.sprite, ...claudeAgents].flatMap((record) => (record === null ? [] : [record.claudeConfig]));
	const made = await harnessFolders(config.workspace);
	return [...new Set([ownConfig, ...found, ...made, ...recorded, ...config.claudeConfigs])];
}

/**
 * Like Dropbox, the SoloCrew folder exists as soon as the app knows it, and SoloCrew keeps its history,
 * outside it in SoloCrew's own folder, as soon as git is there (SoloCrewGit), and syncs it (SoloCrewSync).
 * One that can't be created, on a drive that isn't mounted say, is only logged and said, so settings still
 * open to pick another; nothing else waits for git, nor for the sync.
 */
async function ensureWorkspace(paths: SoloCrewPaths, config: SoloCrewConfig): Promise<SoloCrewGit> {
	try {
		await fs.mkdir(config.workspace, {recursive: true});
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		logger.warn('Could not create the SoloCrew folder', {code});
		return {state: 'failed', reason: `The SoloCrew folder couldn’t be made (${code ?? 'unknown error'})`};
	}
	const git = await makeRepository(config.workspace, paths.home);
	if (git.state === 'repository') {
		// fork: the sync's script and job; the Folder tab says when the sync stops running, or couldn't start.
		await startSync(paths, config.workspace, await claudeConfigCandidates(config), config.devices ?? []).catch(
			async (error) => {
				logger.warn('Could not start the SoloCrew folder’s sync', {code: (error as NodeJS.ErrnoException).code});
				await recordSyncFailure(paths, config.workspace, errorMessage(error)).catch(() => undefined);
			},
		);
	}
	return git;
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

/** An agent or a Steward on a device, with whether its token is saved in its state folder here. */
async function withToken<R extends {readonly id: string}>(
	paths: SoloCrewPaths,
	record: R,
): Promise<R & {readonly hasToken: boolean}> {
	// A token file that can't be read still counts as saved: a setup mustn't make another bot over
	// it, and one agent's file mustn't fail the whole state. Starting that agent says why.
	const hasToken = await readSpriteToken(agentStateDir(paths, record.id)).then(
		(token) => token !== null,
		() => true,
	);
	return {...record, hasToken};
}

async function currentState(paths: SoloCrewPaths): Promise<SoloCrewState> {
	const config = await readSoloCrewConfig(paths);
	const git = await ensureWorkspace(paths, config);
	const hasToken = (await readSpriteToken(paths.spriteStateDir)) !== null;
	return {
		workspace: config.workspace,
		claudeConfigs: await claudeConfigCandidates(config),
		sprite: config.sprite === null ? null : {...config.sprite, hasToken},
		agents: await Promise.all(config.agents.map((agent) => withToken(paths, agent))),
		stewards: await Promise.all((config.stewards ?? []).map((steward) => withToken(paths, steward))),
		resident: config.resident ?? null,
		claimed: config.claimed ?? [],
		git,
		// fork: OpenAB's builds are for Apple silicon only.
		openAbHere: process.arch === 'arm64',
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
// start succeeds, the user stops it or saves it again, or the SoloCrew folder changes, any of which
// may have fixed it: without a window, status alone would only say it's stopped.
const lastStartFailures = new Map<string, SoloCrewStatus>();

const MAX_REASON_LENGTH = 300;

function failed(
	owner: WindowOwner,
	problem: SoloCrewProblem,
	reason: string | null = null,
	attach = attachCommand(tmuxTarget(), owner.target),
): SoloCrewStatus {
	return {
		state: 'failed',
		problem,
		reason,
		lastLines: null,
		attachCommand: attach,
		runningWithoutAsking: null,
		loginCommand: null,
	};
}

/** How an agent on a device is read, stopped and started: over SSH there (SoloCrewRemote). */
interface Remote {
	readonly read: () => Promise<SoloCrewStatus>;
	readonly halt: () => Promise<SoloCrewStatus>;
	readonly launch: (start: SpriteStart) => Promise<SoloCrewStatus>;
	/** Takes it off the device's login list; false when the device can't be reached. */
	readonly hold: () => Promise<boolean>;
	/** Puts it back as `hold` found it, for a save that was refused. */
	readonly restore: () => Promise<void>;
}

/**
 * An agent's window and, for one on a device, how to reach it there and that device's record; null for
 * this Mac's. A Steward on a device has its window there named and marked as an agent's.
 */
async function windowsOf(
	paths: SoloCrewPaths,
	agent: Pick<SoloCrewAgentRecord, 'id' | 'name' | 'device'> & {readonly harness?: SoloCrewHarness},
): Promise<{
	readonly owner: WindowOwner;
	readonly remote: Remote | null;
	readonly device: SoloCrewDeviceRecord | null;
}> {
	// fork: an agent through OpenAB runs while the openab SoloCrew installed runs in its window.
	const harness = agent.harness ?? 'claude';
	const owner = isOpenAbHarness(harness) ? {...agentWindow(agent), openab: openAbProgram(paths)} : agentWindow(agent);
	if (agent.device === THIS_MAC) return {owner, remote: null, device: null};
	// A device removed since is gone from the records; the agent can't be reached there any more.
	const device = (await readSoloCrewConfig(paths)).devices?.find((candidate) => candidate.id === agent.device) ?? null;
	return {
		owner,
		device,
		remote: {
			read: () => deviceAgentStatus(SYSTEM_OPENSSH, paths, device, owner),
			halt: () => stopOnDevice(SYSTEM_OPENSSH, paths, device, owner),
			launch: (spriteStart) => {
				// fork: the keys its pairs name, copied there from this Mac where missing once the start's checks there
				// pass, in turn with keys being set and removed, so neither an old value nor a key removed meanwhile
				// comes back there.
				const keys = (spriteStart.keys ?? []).map((pair) => pair.key);
				const copyKeys = async () => {
					if (device !== null) await inAgentOrder(KEYS, () => copyKeysTo(SYSTEM_OPENSSH, paths, device, keys));
				};
				return startOnDevice(SYSTEM_OPENSSH, paths, device, owner, {
					...spriteStart,
					// Its config's instructions and skills, written there right before the start prepares Claude's
					// state file.
					applyConfig: async () => {
						if (device !== null) await applyBeforeStart(SYSTEM_OPENSSH, paths, device, spriteStart.claudeConfig);
					},
					...(keys.length > 0 && {copyKeys}),
				});
			},
			hold: () => holdOnDevice(SYSTEM_OPENSSH, paths, device, owner),
			restore: () => restoreOnDevice(SYSTEM_OPENSSH, paths, device, owner),
		},
	};
}

/**
 * Starts the Steward or an agent with what `load` reads: its record, the folder claude starts in,
 * the folders it may reach, the plugin's state folder, and an agent's model provider, model, effort and
 * chat-mode instructions. Not set up while there is no record, bot token, owner, channel or server yet.
 * Why it failed is kept under the owner's value.
 */
async function start(
	owner: WindowOwner,
	paths: SoloCrewPaths,
	load: () => Promise<
		Pick<SpriteStart, 'workspace' | 'extraFolders' | 'stateDir' | 'provider' | 'model' | 'effort' | 'instructions'> & {
			// An agent's or a device Steward's has its device; this Mac's Steward's has none.
			readonly record: (Omit<SoloCrewSpriteRecord, 'guildCreated'> & {readonly device?: SoloCrewDevice}) | null;
		}
	>,
	remote: Remote | null = null,
	// fork: how this Mac starts it: an agent through OpenAB its own way (SoloCrewOpenAb), the rest as Claude Code.
	here: (target: TmuxTarget, start: SpriteStart, owner: WindowOwner) => Promise<SoloCrewStatus> = startSprite,
): Promise<SoloCrewStatus> {
	let result: SoloCrewStatus;
	// This Mac's tmux has no window of an agent on a device to offer.
	const attach = remote === null ? undefined : '';
	try {
		const {record, ...place} = await load();
		const token = await readSpriteToken(place.stateDir);
		if (record?.apiUrl == null || record.ownerId === null || record.channelId === null || token === null) {
			result = failed(owner, 'not-set-up', null, attach);
		} else {
			const {claudeConfig, apiUrl, ownerId, channelId, skipPermissions} = record;
			// fork: the keys the code that hands keys to starts gives this one (SoloCrewKeys), as names: its
			// config's connectors' (registerConnectorHandlers). Whose start it is goes as a config's users name it:
			// this Mac's Steward is `local`.
			const id = owner === STEWARD_WINDOW ? THIS_MAC : owner.value;
			const keys = await startKeys({id, device: record.device ?? THIS_MAC, claudeConfig});
			const spriteStart = {
				...place,
				claudeConfig,
				paths,
				token,
				apiUrl,
				ownerId,
				channelId,
				skipPermissions,
				...(keys.length > 0 && {keys}),
			};
			// This Mac's config gets its instructions and skills right before the start prepares Claude's state
			// file; a device's start does the same there (windowsOf).
			const applyConfig = () => applyBeforeStart(SYSTEM_OPENSSH, paths, null, claudeConfig);
			result =
				remote === null
					? await here(tmuxTarget(), {...spriteStart, applyConfig}, owner)
					: await remote.launch(spriteStart);
		}
	} catch (error) {
		// Before tmux, for example the plugin's server.ts gone or the state folder not writable.
		const reason = error instanceof Error ? error.message : String(error);
		result = failed(owner, 'start-error', reason.slice(0, MAX_REASON_LENGTH), attach);
	}
	if (result.state === 'failed' && result.problem !== null) lastStartFailures.set(owner.value, result);
	else lastStartFailures.delete(owner.value);
	return result;
}

function startSteward(paths: SoloCrewPaths): Promise<SoloCrewStatus> {
	return start(STEWARD_WINDOW, paths, async () => {
		const config = await readSoloCrewConfig(paths);
		return {
			record: config.sprite,
			workspace: config.workspace,
			extraFolders: [],
			stateDir: paths.spriteStateDir,
			// None of an agent's settings: it starts as it always has, on its config's own account, with the
			// effort it inherits.
			provider: null,
			model: null,
			effort: null,
			instructions: '',
		};
	});
}

async function startAgent(paths: SoloCrewPaths, agent: SoloCrewAgentRecord): Promise<SoloCrewStatus> {
	const {owner, remote} = await windowsOf(paths, agent);
	const {harness} = agent;
	// fork: an agent through OpenAB starts with OpenAB, its config's instructions and skills written for its platform.
	const openAb = isOpenAbHarness(harness)
		? (target: TmuxTarget, spriteStart: SpriteStart, windowOwner: WindowOwner) =>
				startOpenAb(
					target,
					{
						...spriteStart,
						harness,
						maxSessions: agent.maxSessions ?? SESSION_LIMITS[harness].byDefault,
						chatMode: agent.chatMode,
						applyConfig: () => applyBeforeStart(SYSTEM_OPENSSH, paths, null, spriteStart.claudeConfig, harness),
					},
					windowOwner,
				)
		: undefined;
	return start(
		owner,
		paths,
		async () => {
			// fork: one a later build put on a device would otherwise start there with Claude Code.
			if (isOpenAbHarness(harness) && agent.device !== THIS_MAC) {
				throw new Error('An agent that runs through OpenAB runs on this Mac only, for now');
			}
			// fork: only a config the app manages, as saving takes: a move of the SoloCrew folder can leave it
			// behind, or put a link in its place that leads to another account's (~/.codex, say).
			if (isOpenAbHarness(harness)) {
				const {workspace} = await readSoloCrewConfig(paths);
				if (!(await managedFolders(workspace, harness)).includes(agent.claudeConfig)) {
					throw new Error(
						'The agent’s config isn’t one the app manages in the SoloCrew folder any more; its edit can choose one',
					);
				}
			}
			// Not checked against workspace/ again: a move of the SoloCrew folder can leave it at its old
			// path on purpose, and whatever could swap it for a link out could rewrite config.json and
			// Claude's own state file just as well, so a check here would guard nothing.
			// startSprite would make it again, empty, and run the agent there. A device checks its own.
			if (remote === null && !(await isDirectory(agent.mainFolder))) {
				throw new Error(`The main folder ${agent.mainFolder} isn’t there`);
			}
			refuseLocalServer(agent, 'agent');
			// Checked when saved, but moving the SoloCrew folder can lengthen them past one tmux command.
			if (!isExtraFolders(agent.extraFolders)) {
				throw new Error('The extra folders are too long together to start the agent with');
			}
			await checkSavedToken(paths, agent, 'agent');
			return {
				record: agent,
				workspace: agent.mainFolder,
				extraFolders: agent.extraFolders,
				stateDir: agentStateDir(paths, agent.id),
				// Checked where the start checks the sign-in, on its Mac: a running window just answers its status.
				provider: agent.provider,
				model: agent.model,
				effort: agent.effort,
				// Without a channel it isn't set up and doesn't start.
				instructions: agent.channelId === null ? '' : chatModeInstructions(agent.chatMode, agent.channelId),
			};
		},
		remote,
		openAb,
	);
}

/**
 * A Fluxer bot token starts with the ID of the application it was made for, and one saved for another
 * bot would sign the agent, or Steward, in as that bot. A token of any other shape isn't judged.
 */
async function checkSavedToken(
	paths: SoloCrewPaths,
	record: Pick<SoloCrewAgentRecord, 'id' | 'applicationId' | 'botId'>,
	noun: Kind<Member>['noun'],
): Promise<void> {
	const madeFor = /^(\d+)\./.exec((await readSpriteToken(agentStateDir(paths, record.id))) ?? '')?.[1];
	const bot = record.applicationId ?? record.botId;
	if (madeFor !== undefined && bot !== null && madeFor !== bot) {
		throw new Error(`The ${noun}’s saved bot token is for another bot`);
	}
}

/** http is only ever to this Mac (isApiUrl), a server a device can't reach. */
function refuseLocalServer(record: Pick<SoloCrewAgentRecord, 'device' | 'apiUrl'>, noun: Kind<Member>['noun']): void {
	if (record.device !== THIS_MAC && record.apiUrl?.startsWith('http://')) {
		throw new Error(`The ${noun}’s server runs on this Mac, which its device can’t reach`);
	}
}

/**
 * Starts a Steward on its device as an agent there starts, with this Mac's Steward's values but for its
 * folder, the device's SoloCrew folder, and its instructions, made with the device's name.
 */
async function startDeviceSteward(paths: SoloCrewPaths, steward: SoloCrewDeviceStewardRecord): Promise<SoloCrewStatus> {
	const {owner, remote, device} = await windowsOf(paths, steward);
	return start(
		owner,
		paths,
		async () => {
			refuseLocalServer(steward, 'Steward');
			await checkSavedToken(paths, steward, 'Steward');
			return {
				record: steward,
				// The device runs it in its SoloCrew folder, made when missing.
				workspace: '',
				extraFolders: [],
				stateDir: agentStateDir(paths, steward.id),
				provider: null,
				model: null,
				effort: null,
				// A device removed since has no name, nor a start: startOnDevice says it can't be reached.
				instructions: stewardInstructions(device?.name ?? ''),
			};
		},
		remote,
	);
}

// How many starts of each agent were asked for and aren't over, by its ID, from their turn in its
// order on: one may still wait its turn behind another agent's start.
const startsAsked = new Map<string, number>();
// How many were asked for since the app started, so a save knows of one asked after it read the window.
const startRequests = new Map<string, number>();
// Each agent's saves under way, from the request on: one asks a device before its turn in the shared
// queue, and a start asked meanwhile waits for it, so it reads what was saved. They run one at a time,
// as one may take the agent off its device's login list and put it back.
const savesAsked = new Map<unknown, Promise<unknown>>();

function agentSave<T>(id: unknown, save: () => Promise<T>): Promise<T> {
	const saved = Promise.resolve(savesAsked.get(id)).then(save);
	const all = saved.catch(() => undefined);
	savesAsked.set(id, all);
	void all.then(() => {
		if (savesAsked.get(id) === all) savesAsked.delete(id);
	});
	return saved;
}

async function status(
	owner: WindowOwner,
	read: () => Promise<SoloCrewStatus> = () => spriteStatus(tmuxTarget(), owner),
): Promise<SoloCrewStatus> {
	const current = await read();
	const down = current.state === 'stopped' || current.state === 'failed';
	// A start under way is what counts, not why an earlier one failed nor an old window's last lines,
	// and its new window has the owner's name before it is marked as the owner's: it isn't taken. No
	// command either, as an agent's without a window of its own would open another's. The Steward's
	// status waits for its start in the shared queue.
	if (startsAsked.has(owner.value) && down) {
		return {
			...current,
			state: 'starting',
			problem: null,
			reason: null,
			loginCommand: null,
			lastLines: null,
			attachCommand: '',
		};
	}
	const last = lastStartFailures.get(owner.value);
	// Also over an earlier window that failed: the latest start's reason is the one to act on.
	if (last === undefined || !down || current.problem !== null) return current;
	const {problem, reason, lastLines, loginCommand} = last;
	return {...current, state: 'failed', problem, reason, loginCommand, lastLines: current.lastLines ?? lastLines};
}

async function stop(
	owner: WindowOwner,
	halt: () => Promise<SoloCrewStatus> = () => stopSprite(tmuxTarget(), owner),
): Promise<SoloCrewStatus> {
	lastStartFailures.delete(owner.value);
	return halt();
}

/** Stops an agent's window, here or on its device, or a Steward's on its device. */
async function stopAgent(
	paths: SoloCrewPaths,
	agent: Pick<SoloCrewAgentRecord, 'id' | 'name' | 'device'> & {readonly harness?: SoloCrewHarness},
): Promise<SoloCrewStatus> {
	const {owner, remote} = await windowsOf(paths, agent);
	// fork: OpenAB gets to end its agents and keep its sessions before its window closes.
	const here = owner.openab === undefined ? undefined : () => stopOpenAb(tmuxTarget(), owner);
	return stop(owner, remote?.halt ?? here);
}

type BotOnServer = Pick<SoloCrewAgentRecord, 'applicationId' | 'botId' | 'apiUrl'>;

/**
 * One bot, one agent or Steward: a bot two of them shared on a server would carry each DM to both. A
 * Fluxer bot's user has its application's ID, so either ID, in either field, names the bot.
 */
function sameBot(one: BotOnServer, other: BotOnServer): boolean {
	const ids = (bot: BotOnServer) => [bot.applicationId, bot.botId].filter((value) => value !== null);
	return server(other.apiUrl) === server(one.apiUrl) && ids(one).some((value) => ids(other).includes(value));
}

/**
 * Whether saving `next` in place of `current` gives it a bot one of `others` has. A bot it already
 * shared isn't counted: an older build compared servers as written and could save two records with
 * one bot, whose other settings should still be editable.
 */
function takesBot(current: BotOnServer | null, next: BotOnServer, others: ReadonlyArray<BotOnServer | null>): boolean {
	return others.some(
		(other) => other !== null && sameBot(next, other) && (current === null || !sameBot(current, other)),
	);
}

/** Whether a save gives a bot in place of the recorded one (a first bot replaces none). */
function replacesBot(current: BotOnServer | null, next: BotOnServer): boolean {
	return (
		current !== null &&
		((current.applicationId !== null && next.applicationId !== current.applicationId) ||
			(current.botId !== null && next.botId !== current.botId))
	);
}

async function findRecord<R extends Member>(paths: SoloCrewPaths, id: unknown, kind: Kind<R>): Promise<R> {
	if (!isAgentId(id)) throw new Error(`Invalid ${kind.noun}`);
	const record = kind.records(await readSoloCrewConfig(paths)).find((candidate) => candidate.id === id);
	if (record === undefined) throw new Error(`Unknown ${kind.noun}`);
	return record;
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
 * An agent's start or restart, run in its order: once the saves of it asked before it end (one asks
 * its device first, outside the shared queue), it is counted as asked for and reads its record in the
 * shared queue. Until then it isn't counted, so such a save isn't refused for it, and it reads what
 * that save wrote. This Mac's start runs in the shared queue, as starts share bun and the plugin
 * install; one on a device runs there, holding up nothing here but that device's other starts, which
 * share its bun and plugin. A Steward on a device starts as an agent there does.
 */
function agentStart<R extends Member>(
	id: unknown,
	kind: Kind<R>,
	task: (paths: SoloCrewPaths, record: R) => Promise<SoloCrewStatus>,
): Promise<SoloCrewStatus> {
	// Counted under an agent's or device Steward's ID only: any other value could stand for the Steward's.
	if (!isAgentId(id)) return Promise.reject(new Error(`Invalid ${kind.noun}`));
	return inAgentOrder(id, async () => {
		await savesAsked.get(id);
		startsAsked.set(id, (startsAsked.get(id) ?? 0) + 1);
		startRequests.set(id, (startRequests.get(id) ?? 0) + 1);
		try {
			const paths = soloCrewPaths();
			const here = await serialized(async (): Promise<{readonly started: SoloCrewStatus} | {readonly record: R}> => {
				const record = await findRecord(paths, id, kind);
				return record.device === THIS_MAC ? {started: await task(paths, record)} : {record};
			});
			if ('started' in here) return here.started;
			return await inAgentOrder(`device:${here.record.device}`, () => task(paths, here.record));
		} finally {
			const left = (startsAsked.get(id) ?? 1) - 1;
			if (left === 0) startsAsked.delete(id);
			else startsAsked.set(id, left);
		}
	});
}

/**
 * `serial` false is for calls that only read, so a start that takes minutes doesn't hold them up,
 * and for an agent's start, restart and stop, which keep their order as inAgentOrder says; its
 * starts still take their turn in the shared queue, since starts share bun and the plugin install.
 */
function handle(
	channel: string,
	task: (event: IpcMainInvokeEvent, value: unknown, other: unknown, third: unknown) => Promise<unknown>,
	serial = true,
): void {
	ipcMain.handle(channel, (event, value: unknown, other: unknown, third: unknown) => {
		requirePrivilegedRendererDocumentSender(event, channel);
		return serial ? serialized(() => task(event, value, other, third)) : task(event, value, other, third);
	});
}

/** What a save's device says about the Claude config, folders and window the save needs; none for this Mac's. */
interface DeviceFacts {
	/** The device the save is for, as the record read before the queue gave it. */
	readonly deviceId: unknown;
	/** The configs the device offers, when the save sends one. */
	readonly candidates: ReadonlyArray<string> | null;
	/** The main folder and extra folders as the device has them, when the save sends either. */
	readonly there: Awaited<ReturnType<typeof devicePaths>> | null;
	/** The agent's window there, when the save may rename it or give it another bot. */
	readonly open: SoloCrewStatus | null;
	/** Whether the save changes what the agent starts with there, which took it off the login list. */
	readonly relaunch: boolean;
	/** Puts the agent back on its device's login list as it was, for a save then refused. */
	readonly restore: (() => Promise<void>) | null;
	/** The agent's starts asked for before the window was read; -1 while one was under way. */
	readonly starts: number;
}

/**
 * The device the agent is on, or is put on, and what it says about the config and folders sent, which
 * are checked there, and about the agent's window, which a rename or another bot needs closed. A save
 * that changes what the agent starts with there takes it off the device's login list first, or is
 * refused while the device can't be reached, so its next login doesn't start it with the old values
 * (no approvals asked, say, after they were turned back on); its next start puts it back. The device is
 * asked only for those, so an agent whose device was removed still saves the rest. The values are only
 * ever passed there as arguments; the save checks them as it reads them. A Steward on a device is
 * asked about as an agent there is.
 */
async function askDeviceFacts<R extends Member>(
	paths: SoloCrewPaths,
	value: unknown,
	kind: Kind<R>,
): Promise<DeviceFacts> {
	const config = await readSoloCrewConfig(paths);
	const asked = isRecord(value) ? value : {};
	const current = kind.records(config).find((record) => record.id === asked.id);
	const deviceId = asked.device ?? current?.device ?? THIS_MAC;
	const sent = (key: string) => kind.askedThere.includes(key) && asked[key] !== undefined;
	const device = deviceId === THIS_MAC || !kind.askedThere.some(sent) ? null : deviceNamed(config, deviceId);
	const changes = (keys: ReadonlyArray<keyof R & string>) =>
		current !== undefined &&
		keys.some((key) => asked[key] !== undefined && JSON.stringify(asked[key]) !== JSON.stringify(current[key]));
	const renames = changes(['name', 'applicationId', 'botId']);
	const relaunch =
		current !== undefined && current.device !== THIS_MAC && current.channelId !== null && changes(kind.launchFields);
	const remote = current === undefined || current.device === THIS_MAC || !(renames || relaunch) ? null : current;
	const starts = remote === null || startsAsked.has(remote.id) ? -1 : (startRequests.get(remote.id) ?? 0);
	const main = isAbsolutePathValue(asked.mainFolder) ? asked.mainFolder : '';
	const extras = Array.isArray(asked.extraFolders) ? asked.extraFolders.filter(isAbsolutePathValue) : [];
	const [candidates, there] = await Promise.all([
		device === null || !sent('claudeConfig')
			? null
			: deviceClaudeConfigs(SYSTEM_OPENSSH, paths, device, configsOn(config, device.id)),
		device === null || !(sent('mainFolder') || sent('extraFolders'))
			? null
			: devicePaths(SYSTEM_OPENSSH, paths, device, main, extras),
	]);
	// Last, so nothing above that fails leaves it off the login list.
	const {open, restore} =
		remote === null ? {open: null, restore: null} : await onAgentDevice(paths, remote, renames, relaunch, kind.noun);
	return {deviceId, candidates, there, open, starts, relaunch, restore};
}

// What a start opens the agent's window with on a device, and the bot, channel and state folder it
// runs with there, which its entry on the device's login list holds as they were at that start.
const LAUNCH_FIELDS: ReadonlyArray<keyof SoloCrewAgentRecord> = [
	'name',
	'applicationId',
	'botId',
	'channelId',
	'claudeConfig',
	'mainFolder',
	'extraFolders',
	'skipPermissions',
	'provider',
	'model',
	'effort',
	'chatMode',
];

/** An agent, or a Steward on a device, which runs there as an agent does. */
type Member = SoloCrewAgentRecord | SoloCrewDeviceStewardRecord;

/** What tells agents and Stewards on devices apart where their saves, starts and stops share code. */
interface Kind<R extends Member> {
	/** How the messages name one. */
	readonly noun: 'agent' | 'Steward';
	/** How a message that starts with one names it. */
	readonly one: 'An agent' | 'A Steward';
	readonly records: (config: SoloCrewConfig) => ReadonlyArray<R>;
	readonly withRecords: (config: SoloCrewConfig, records: ReadonlyArray<R>) => SoloCrewConfig;
	/** What of a save its device is asked about before the queue (askDeviceFacts). */
	readonly askedThere: ReadonlyArray<string>;
	/** As LAUNCH_FIELDS: what its entry on its device's login list holds. */
	readonly launchFields: ReadonlyArray<keyof R & string>;
	/** Names it can't take besides the agents' and device Stewards', ignoring case and Unicode form. */
	readonly namesTaken: (config: SoloCrewConfig) => ReadonlyArray<string>;
	/** Why a save is refused a bot, or a name, that another has. */
	readonly botTaken: string;
	readonly nameTaken: string;
}

const AGENTS: Kind<SoloCrewAgentRecord> = {
	noun: 'agent',
	one: 'An agent',
	records: (config) => config.agents,
	withRecords: (config, agents) => ({...config, agents}),
	askedThere: ['device', 'claudeConfig', 'mainFolder', 'extraFolders'],
	launchFields: LAUNCH_FIELDS,
	namesTaken: () => [],
	botTaken: 'Another agent, or the Steward, already has that bot',
	nameTaken: 'Another agent, or the Steward’s window, already has that name',
};

const STEWARDS: Kind<SoloCrewDeviceStewardRecord> = {
	noun: 'Steward',
	one: 'A Steward',
	records: (config) => config.stewards ?? [],
	withRecords: (config, stewards) => ({...config, stewards}),
	// None of an agent's folders or settings: its window always opens in the device's SoloCrew folder.
	askedThere: ['device', 'claudeConfig'],
	launchFields: ['name', 'applicationId', 'botId', 'channelId', 'claudeConfig', 'skipPermissions'],
	// This Mac's Steward's too: they are listed together as Stewards.
	namesTaken: (config) => (config.sprite === null ? [] : [config.sprite.name]),
	botTaken: 'An agent, or another Steward, already has that bot',
	nameTaken: 'An agent, or another Steward, already has that name',
};

/**
 * The agent's window on its device, when a rename needs it closed; with `relaunch`, the agent is taken
 * off the device's login list as well, unless its window is open, or can't be seen, for a rename the
 * save then refuses; then how to put it back. A Steward's likewise.
 */
async function onAgentDevice(
	paths: SoloCrewPaths,
	agent: Pick<SoloCrewAgentRecord, 'id' | 'name' | 'device'>,
	rename: boolean,
	relaunch: boolean,
	noun: Kind<Member>['noun'],
): Promise<{readonly open: SoloCrewStatus | null; readonly restore: (() => Promise<void>) | null}> {
	const {remote} = await windowsOf(paths, agent);
	if (remote === null) return {open: null, restore: null};
	const open = rename ? await remote.read() : null;
	if (!relaunch || (open !== null && open.state !== 'stopped')) return {open, restore: null};
	if (!(await remote.hold())) {
		throw new Error(`This Mac can’t reach the ${noun}’s device to change what it starts with there at login`);
	}
	// Read again for a rename: the device's login script may have opened the window between the first
	// reading and the hold. Once held, nothing there opens it until the app starts it again, and the
	// app's starts wait for this save, so this reading holds until the save is written.
	return {open: rename ? await remote.read() : null, restore: remote.restore};
}

/** Saves an agent, in the shared queue, with what its device said before it (askDeviceFacts). */
async function saveAgent(paths: SoloCrewPaths, value: unknown, facts: DeviceFacts): Promise<SoloCrewAgent> {
	const config = await readSoloCrewConfig(paths);
	const asked = isRecord(value) ? value : {};
	const deviceId = asked.device ?? config.agents.find((agent) => agent.id === asked.id)?.device ?? THIS_MAC;
	// Another save moved it meanwhile: what its device said is another's.
	if (deviceId !== facts.deviceId) throw new Error('The agent changed while it was saved; save it again');
	// fork: its config is one of the harness it ends up with: an agent through OpenAB has a config the app
	// manages of that platform on this Mac, never the platform's own folder (openAbRecord holds it to this Mac).
	const harness = isPlatform(asked.harness)
		? asked.harness
		: (config.agents.find((agent) => agent.id === asked.id)?.harness ?? 'claude');
	let candidates: ReadonlyArray<string> = [];
	if (isOpenAbHarness(harness)) candidates = await managedFolders(config.workspace, harness);
	else if (deviceId === THIS_MAC) candidates = await claudeConfigCandidates(config);
	else if (asked.claudeConfig !== undefined) {
		// Named here too: a device removed meanwhile is refused.
		deviceNamed(config, deviceId);
		candidates = facts.candidates ?? [];
	}
	const update = readAgentUpdate(value, candidates);
	if (update === null) throw invalidUpdate(value, 'agent');
	const {id = randomUUID(), token, ...sent} = update;
	const current = config.agents.find((agent) => agent.id === id) ?? null;
	if (update.id !== undefined && current === null) throw new Error('Unknown agent');
	// A channel ties the agent to its device for good, so one recorded for an agent whose device was
	// removed meanwhile (during its setup, say) is refused: it may still move to a paired one first.
	if (deviceId !== THIS_MAC && update.channelId != null && current?.channelId == null) deviceNamed(config, deviceId);
	// Chosen with the agent: once its channel is made, a window of its may run there with its bot.
	if (update.device !== undefined && current !== null && update.device !== current.device) {
		if (current.channelId !== null) throw new Error('An agent stays on its device once its channel is made');
		if (update.claudeConfig === undefined || update.mainFolder === undefined || update.extraFolders === undefined) {
			throw new Error('An agent moving to another device needs its Claude config, main folder and extra folders there');
		}
	}
	// Kept as its path under workspace/, not a link that leads there, so it follows a move. On a
	// device, as the folder inside its workspace once links are resolved there.
	let mainFolder: string | null | undefined;
	if (sent.mainFolder === undefined) mainFolder = undefined;
	else if (deviceId === THIS_MAC) mainFolder = await folderInside(agentsWorkspace(config.workspace), sent.mainFolder);
	else {
		const there = facts.there?.main;
		mainFolder = isAbsolutePathValue(there) ? there : null;
	}
	if (mainFolder === null) throw new Error('The main folder must be a folder inside the SoloCrew folder’s workspace');
	// One a failed setup's cleanup is taking back there (removeFolder), outside this queue.
	if (mainFolder !== undefined && removingDeviceFolders.has(`${String(deviceId)}\n${mainFolder}`)) {
		throw new Error('The main folder was being removed; save it again');
	}
	const fields = mainFolder === undefined ? sent : {...sent, mainFolder};
	// Each a folder the account can list where the agent runs: on a device, as it said before the queue.
	for (const folder of fields.extraFolders ?? []) {
		if (deviceId === THIS_MAC ? await isDirectory(folder) : facts.there?.folders.has(folder) === true) continue;
		if (facts.there?.unreadable.has(folder) === true) {
			throw new Error(
				'An extra folder can’t be read over SSH: on that Mac, allow full disk access for remote users in Remote Login’s settings',
			);
		}
		throw new Error('An extra folder isn’t there');
	}
	if (changesSpriteOwner(current, update)) {
		throw new Error('This agent was set up by another account or on another server');
	}
	// fork: chosen with the agent, as its device is, so no window of one harness's is closed by a start of
	// another's; and another harness takes a config of its own, so one of the old harness's never stays.
	if (current !== null && update.harness !== undefined && update.harness !== current.harness) {
		if (current.channelId !== null) throw new Error('An agent keeps what it runs with once its channel is made');
		if (update.claudeConfig === undefined)
			throw new Error('An agent that changes what it runs with needs its config with it');
	}
	// The provider and the model the record is left with fit together, for a new agent and for a save that
	// changes either. One read with a model that doesn't fit keeps it through a save of other fields, the
	// form's included, which sends back the model it shows: its start is refused until a model that fits is
	// saved.
	const changes = (field: 'provider' | 'model') => sent[field] !== undefined && sent[field] !== current?.[field];
	// fork: an agent through OpenAB saves neither (openAbRecord), so what is sent for them isn't held to each other.
	if (!isOpenAbHarness(harness) && (current === null || changes('provider') || changes('model'))) {
		const {provider = current?.provider ?? null, model = current?.model ?? null} = sent;
		if (!modelFits(provider, model)) throw new Error(fittingModels(provider));
	}
	const merged = mergeAgent(current, id, fields);
	if (merged === null) throw new Error('A new agent needs a name, a Claude config and a main folder');
	// What OpenAB allows and needs, or a Claude agent's none of it.
	const agent = openAbRecord(merged, current, update);
	// A channel is a text channel or a forum for good: an agent moves between Forum and the text
	// modes only together with a new channel. Until it has a channel, its mode may change freely.
	const forum = (record: SoloCrewAgentRecord) => record.chatMode === 'forum';
	if (current?.channelId != null && agent.channelId === current.channelId && forum(current) !== forum(agent)) {
		throw new Error('Switching to or from Forum needs a new channel');
	}
	return saveRecord(paths, config, AGENTS, current, agent, token, facts);
}

/** What fits as the model of an agent on `provider` (null: the Claude config's own account), for a save refused one. */
function fittingModels(provider: string | null): string {
	const known = soloCrewProvider(provider);
	if (known === undefined) {
		return `On its Claude config’s own account, an agent’s model is one of ${SOLOCREW_MODELS.join(', ')}, or none for the config’s own`;
	}
	if (known.id === LMSTUDIO) {
		return 'With LM Studio, an agent’s model is a model key as LM Studio names it: 1 to 200 letters, digits and . _ - / @ :, not starting with -';
	}
	const models = known.models.map(({id}) => id);
	return `With ${known.name}, an agent’s model is one of ${models.join(', ')}, or none for ${models[0]}`;
}

/** Saves a Steward on a device, in the shared queue, with what its device said before it (askDeviceFacts). */
async function saveDeviceSteward(
	paths: SoloCrewPaths,
	value: unknown,
	facts: DeviceFacts,
): Promise<SoloCrewDeviceSteward> {
	const config = await readSoloCrewConfig(paths);
	const stewards = config.stewards ?? [];
	const asked = isRecord(value) ? value : {};
	const deviceId = asked.device ?? stewards.find((steward) => steward.id === asked.id)?.device ?? THIS_MAC;
	if (deviceId !== facts.deviceId) throw new Error('The Steward changed while it was saved; save it again');
	// The configs that device offers, said before the queue; named here too, so a device removed
	// meanwhile is refused.
	if (asked.claudeConfig !== undefined) deviceNamed(config, deviceId);
	const update = readDeviceStewardUpdate(value, facts.candidates ?? []);
	if (update === null) throw invalidUpdate(value, 'Steward');
	const {id = randomUUID(), token, ...sent} = update;
	const current = stewards.find((steward) => steward.id === id) ?? null;
	if (update.id !== undefined && current === null) throw new Error('Unknown Steward');
	// As an agent's, its first channel is recorded only while its device is paired: this Mac can't start
	// it on a device removed meanwhile (during its setup, say).
	if (update.channelId != null && current?.channelId == null) deviceNamed(config, deviceId);
	// Its window, state folder and login entry are that device's: it isn't moved.
	if (current !== null && update.device !== undefined && update.device !== current.device) {
		throw new Error('A Steward stays on the device it was added on');
	}
	if (current === null && stewards.some((other) => other.device === update.device)) {
		throw new Error('That device has a Steward already');
	}
	if (changesSpriteOwner(current, update)) {
		throw new Error('This Steward was set up by another account or on another server');
	}
	const steward = mergeDeviceSteward(current, id, sent);
	if (steward === null) throw new Error('A new Steward needs its device, a name and a Claude config');
	return saveRecord(paths, config, STEWARDS, current, steward, token, facts);
}

const fold = (name: string) => name.normalize('NFC').toLowerCase();

/**
 * What an agent's save and a device Steward's share once the record is merged: its bot held to its
 * owner and server, one bot and one name each, the window a new name or bot needs closed, then the
 * token and the record written together, or neither.
 */
async function saveRecord<R extends Member>(
	paths: SoloCrewPaths,
	config: SoloCrewConfig,
	kind: Kind<R>,
	current: R | null,
	record: R,
	token: string | undefined,
	facts: DeviceFacts,
): Promise<R & {readonly hasToken: boolean}> {
	const {id} = record;
	const {noun, one} = kind;
	// The owner lock only holds a bot to an owner and server recorded with it, and a token only
	// through its bot: one saved alone could be sent to any server a later save names.
	const hasBot = record.applicationId !== null || record.botId !== null;
	if (hasBot && (record.ownerId === null || record.apiUrl === null)) {
		throw new Error(`${one}’s bot needs its owner and server saved with it`);
	}
	if (token !== undefined && !hasBot) throw new Error(`${one}’s bot token needs its bot saved with it`);
	// Refused at the setup's first save, before a bot or channel is made for it there.
	refuseLocalServer(record, noun);
	// The recorded bot is the one whose token is saved, so another bot comes with its own token.
	const newBot = replacesBot(current, record);
	if (newBot && token === undefined) throw new Error(`${one}’s new bot needs its token saved with it`);
	const stewards = config.stewards ?? [];
	const named = [...config.agents, ...stewards].filter((other) => other.id !== id);
	if (takesBot(current, record, [config.sprite, ...named])) throw new Error(kind.botTaken);
	// Its window is named after it, and a window with its name that isn't its own counts as taken; and
	// names that differ only in case or Unicode form share a folder on the Mac's disk. As for bots, a
	// name already shared, saved by a build that compared names as written, keeps the record editable.
	const names = [...named.map((other) => other.name), ...kind.namesTaken(config)];
	const nameTaken = record.name === STEWARD_WINDOW.name || names.some((name) => fold(name) === fold(record.name));
	if (current?.name !== record.name && nameTaken) throw new Error(kind.nameTaken);
	// An open window keeps the name it opened with, which another agent could then save and not start
	// under, and the bot token it started with, which would let another agent take the bot it runs.
	// The device's login list lost it before the queue (askDeviceFacts) for a change of what it starts
	// with there: a start asked since may have put it back with the old values, and a save meanwhile
	// may have changed what this one does.
	if (
		current !== null &&
		current.device !== THIS_MAC &&
		current.channelId !== null &&
		kind.launchFields.some((key) => JSON.stringify(record[key]) !== JSON.stringify(current[key]))
	) {
		if (startsAsked.has(id)) throw new Error(`Wait for the ${noun}’s start to end, then save again`);
		if (!facts.relaunch || facts.starts !== (startRequests.get(id) ?? 0)) {
			throw new Error(`The ${noun} changed while it was saved; save it again`);
		}
	}
	if (current !== null && (record.name !== current.name || newBot)) {
		const stopFirst = newBot ? `Stop the ${noun} before giving it another bot` : `Stop the ${noun} before renaming it`;
		// A start under way opens a window with the name and bot it read; a device's runs outside this queue.
		if (startsAsked.has(id)) throw new Error(stopFirst);
		// A device's window was read before the queue (askDeviceFacts): a start asked since may have opened
		// it, and a save meanwhile may have changed what this one renames.
		const here = current.device === THIS_MAC;
		// fork: read as its start and stop read it (windowsOf), an agent through OpenAB's by its openab.
		const open = here ? await spriteStatus(tmuxTarget(), (await windowsOf(paths, current)).owner) : facts.open;
		if (open === null || (!here && facts.starts !== (startRequests.get(id) ?? 0))) {
			throw new Error(`The ${noun} changed while it was saved; save it again`);
		}
		// A device that doesn't answer may have it running: it counts as open.
		if (open.state === 'unreachable') {
			throw new Error(`This Mac can’t reach the ${noun}’s device to see that it’s stopped`);
		}
		if (open.state !== 'stopped') throw new Error(stopFirst);
	}
	// The token first: a recorded bot without its token would make a retried setup create another.
	const stateDir = agentStateDir(paths, id);
	// A token that can't be read couldn't be put back, so the save stops here; a missing one reads as none.
	const previousToken = token === undefined || current === null ? null : await readSpriteToken(stateDir);
	const records = kind.records(config);
	const saved = current === null ? [...records, record] : records.map((other) => (other.id === id ? record : other));
	// Both writes share the undo: either can fail after replacing its file (syncing its folder, say).
	const write = async () => {
		if (token !== undefined) await writeSpriteEnv(stateDir, token, record.apiUrl);
		await writeSoloCrewConfig(paths, kind.withRecords(config, saved));
	};
	await write().catch(async (error: unknown) => {
		// Unless config.json was replaced before the error (syncing its folder failed, say), the token
		// goes back to what the record names: none for a new one, whose ID reaches the window only
		// when this works, nor for one that had none, else the token of the bot it keeps.
		const recorded = await readSoloCrewConfig(paths).then(
			(written) =>
				kind
					.records(written)
					.some(
						(other) => other.id === id && other.applicationId === record.applicationId && other.botId === record.botId,
					),
			() => true,
		);
		if (token !== undefined && !recorded) {
			if (current === null) await fs.rm(stateDir, {recursive: true, force: true}).catch(() => {});
			else if (previousToken === null) await fs.rm(path.join(stateDir, ENV_FILE), {force: true}).catch(() => {});
			else await writeSpriteEnv(stateDir, previousToken, current.apiUrl).catch(() => {});
		}
		throw error;
	});
	// A failure kept from before may be fixed now (another config, folder, name or bot), and its
	// sign-in command may name the old config.
	lastStartFailures.delete(id);
	return withToken(paths, record);
}

let registered = false;
// The folders createFolder made, rather than found, since the app started, the deepest first, under the
// path it was asked for: removeFolder takes back only these, for a setup whose first save failed. This
// Mac's are kept by the path's place in workspace/, a device's by its ID and the path.
// ponytail: records are kept per path as typed, so a folder one call made that another call (another
// spelling or a parent path) then found and saved stays taken back by the first call's removeFolder only
// while no agent has it; claiming found folders across records would close that, if two forms at once
// ever matter.
const madeFolders = new Map<string, ReadonlyArray<string>>();
const madeDeviceFolders = new Map<string, ReadonlyArray<string>>();
// A device's folders removeFolder takes back over SSH, outside the shared queue, by device ID and path:
// a save meanwhile refuses one as a main folder.
const removingDeviceFolders = new Set<string>();

/** The device a call names: null for this Mac (named or not), else a paired one. */
function deviceNamed(config: SoloCrewConfig, value: unknown): SoloCrewDeviceRecord | null {
	if (value === undefined || value === THIS_MAC) return null;
	// Made like an agent's, with crypto.randomUUID.
	if (!isAgentId(value)) throw new Error('Invalid device');
	const device = config.devices?.find((candidate) => candidate.id === value);
	if (device === undefined) throw new Error('Unknown device');
	return device;
}

/** The claimed agent a call names by its record's ID, which the handler checked is one. */
function claimedNamed(config: SoloCrewConfig, value: string): SoloCrewClaimedAgent {
	const record = config.claimed?.find((each) => each.id === value);
	if (record === undefined) throw new Error('Unknown claimed agent');
	return record;
}

/** The Claude configs the agents and the Steward on a device use, which it keeps offering. */
function configsOn(config: SoloCrewConfig, deviceId: string): Array<string> {
	// fork: not another platform's config, which a later build's agent through OpenAB there may name.
	const claudeAgents = config.agents.filter((agent) => agent.harness === 'claude');
	return [...claudeAgents, ...(config.stewards ?? [])].flatMap((record) =>
		record.device === deviceId ? [record.claudeConfig] : [],
	);
}

/**
 * The save, status, start, stop and restart of agents, or of Stewards on devices, by ID. `serial` is
 * false for each: a save and a start take their turns in the shared queue themselves, as agentSave
 * and agentStart say, and a stop or status there would wait behind starts that take minutes.
 */
function handleRecords<R extends Member>(
	kind: Kind<R>,
	save: (paths: SoloCrewPaths, value: unknown, facts: DeviceFacts) => Promise<R & {readonly hasToken: boolean}>,
	startOne: (paths: SoloCrewPaths, record: R) => Promise<SoloCrewStatus>,
	channels: {
		readonly save: string;
		readonly status: string;
		readonly start: string;
		readonly stop: string;
		readonly restart: string;
	},
): void {
	handle(
		channels.save,
		async (_event, value) => {
			const paths = soloCrewPaths();
			// SSH to a device takes seconds, so what it says is asked before the shared queue, which it would
			// hold up; the save itself takes its turn there, and the starts asked meanwhile wait for it.
			return agentSave(isRecord(value) ? value.id : undefined, async () => {
				const facts = await askDeviceFacts(paths, value, kind);
				try {
					return await serialized(() => save(paths, value, facts));
				} catch (error) {
					// Refused, it goes back on its device's login list as it was.
					// ponytail: also after a write that failed once config.json was replaced (syncing its
					// folder, say), when the old entry then starts at login with what was there before.
					await facts.restore?.();
					throw error;
				}
			});
		},
		false,
	);
	handle(
		channels.status,
		async (_event, value) => {
			const paths = soloCrewPaths();
			const {owner, remote} = await windowsOf(paths, await findRecord(paths, value, kind));
			return status(owner, remote?.read);
		},
		false,
	);
	handle(channels.start, (_event, value) => agentStart(value, kind, startOne), false);
	handle(
		channels.stop,
		(_event, value) =>
			inAgentOrder(value, async () => {
				const paths = soloCrewPaths();
				return stopAgent(paths, await findRecord(paths, value, kind));
			}),
		false,
	);
	handle(
		channels.restart,
		(_event, value) =>
			agentStart(value, kind, async (paths, record) => {
				const stopped = await stopAgent(paths, record);
				// Its device didn't answer: the old window may run there still, which a start would leave as it is.
				// Out of reach, the window says why in its own words.
				if (stopped.state === 'unreachable') {
					if (stopped.outOfReach !== undefined) throw outOfReachError(stopped.outOfReach);
					throw new Error(`This Mac couldn’t reach the ${kind.noun}’s device to stop it: ${stopped.reason ?? ''}`);
				}
				return startOne(paths, record);
			}),
		false,
	);
}

export function registerSoloCrewHandlers(): void {
	if (registered || process.platform !== 'darwin') return;
	registered = true;
	void serialized(async () => {
		const paths = soloCrewPaths();
		return ensureWorkspace(paths, await readSoloCrewConfig(paths));
	}).catch((error) =>
		logger.warn('Could not read the SoloCrew settings', {code: (error as NodeJS.ErrnoException).code}),
	);
	handle(SOLOCREW_CHANNELS.state, () => currentState(soloCrewPaths()));
	handle(SOLOCREW_CHANNELS.chooseWorkspace, async (event) => {
		// fork: the folder a connect is pushing stays until it ends.
		if (connecting > 0) throw new Error('The SoloCrew folder is being connected to GitHub; change it once that ends');
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const workspace = await chooseFolder(event, {
			defaultPath: config.workspace,
			properties: ['openDirectory', 'createDirectory'],
		});
		if (workspace !== null) {
			// fork: nor one that began while the dialog was open.
			if (connecting > 0) throw new Error('The SoloCrew folder is being connected to GitHub; change it once that ends');
			const sprite = config.sprite && {
				...config.sprite,
				claudeConfig: await movedPath(config.sprite.claudeConfig, config.workspace, workspace),
			};
			const [from, to] = [agentsWorkspace(config.workspace), agentsWorkspace(workspace)];
			const agents = await Promise.all(
				config.agents.map(async (agent) => {
					// An agent on a device has its config and folders there.
					if (agent.device !== THIS_MAC) return agent;
					return {
						...agent,
						claudeConfig: await movedPath(agent.claudeConfig, config.workspace, workspace),
						// Folders follow only from workspace/, itself or inside it: anywhere else is the user's own.
						mainFolder: await movedMainFolder(agent.mainFolder, from, to),
						extraFolders: await Promise.all(agent.extraFolders.map((folder) => movedPath(folder, from, to, true))),
					};
				}),
			);
			// fork: another folder has a history of its own, which isn't connected to GitHub; until it has
			// one (git refuses one with a .git of its own, say), the job doesn't push this one's anywhere.
			const {workspaceRemote, ...rest} = config;
			const same = await sameFolder(config.workspace, workspace).catch(() => false);
			if (!same) await disconnectHistory(paths);
			await writeSoloCrewConfig(paths, {
				...rest,
				...(same && workspaceRemote !== undefined && {workspaceRemote}),
				workspace,
				sprite,
				agents,
			}).catch(async (error: unknown) => {
				// Not saved: the folder still chosen gets its remote back, and syncs on.
				if (!same && workspaceRemote !== undefined) {
					await reconnectHistory(paths, workspaceRemote).catch((reason: unknown) =>
						logger.warn('Could not put the SoloCrew folder’s GitHub remote back', {reason: errorMessage(reason)}),
					);
				}
				throw error;
			});
			// Where each runs, and maybe its config and folders, moved, which may fix why its last start
			// failed; a sign-in command kept from before may name the old config.
			lastStartFailures.clear();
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
	handle(
		SOLOCREW_CHANNELS.check,
		async (_event, value, asked) => {
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, asked);
			// A device's check takes seconds over SSH, and holds up nothing here; this Mac's keeps its turn.
			if (device !== null) {
				if (!isAbsolutePathValue(value)) throw new Error('Unknown Claude config');
				return checkOnDevice(SYSTEM_OPENSSH, paths, device, value, configsOn(config, device.id));
			}
			return serialized(async () => {
				const claudeConfigs = await claudeConfigCandidates(await readSoloCrewConfig(paths));
				if (typeof value !== 'string' || !claudeConfigs.includes(value)) throw new Error('Unknown Claude config');
				return checkSprite(value, paths.binDir);
			});
		},
		false,
	);
	// For the form once LM Studio is chosen: lms may take seconds there, so outside the shared queue.
	handle(
		SOLOCREW_CHANNELS.lmStudioModels,
		async (_event, value) => {
			const paths = soloCrewPaths();
			const device = deviceNamed(await readSoloCrewConfig(paths), value);
			return device === null ? lmStudioModelsHere() : lmStudioModelsOnDevice(SYSTEM_OPENSSH, paths, device);
		},
		false,
	);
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
		if (takesBot(config.sprite, sprite, config.agents)) throw new Error('An agent already has that bot');
		if (takesBot(config.sprite, sprite, config.stewards ?? [])) {
			throw new Error('A Steward on a device already has that bot');
		}
		// Listed together as Stewards, it doesn't take a device Steward's name either, compared as
		// saveRecord compares. Only a save that gives it the name is refused, so a name it already shares
		// keeps it editable.
		const named = sprite.name !== config.sprite?.name;
		if (named && (config.stewards ?? []).some((steward) => fold(steward.name) === fold(sprite.name))) {
			throw new Error('A Steward on a device already has that name');
		}
		// ponytail: unlike an agent, a running Steward isn't refused another bot. Its setup gives it one
		// only when its token is gone, from a page with no Stop.
		// The token first: a recorded bot without its token would make a retried setup create another.
		if (token !== undefined) await writeSpriteEnv(paths.spriteStateDir, token, sprite.apiUrl);
		await writeSoloCrewConfig(paths, {...config, sprite});
		// As for an agent: the save may have fixed why the last start failed.
		lastStartFailures.delete(STEWARD_WINDOW.value);
		return currentState(paths);
	});
	handle(SOLOCREW_CHANNELS.status, () => status(STEWARD_WINDOW));
	handle(SOLOCREW_CHANNELS.start, () => startSteward(soloCrewPaths()));
	handle(SOLOCREW_CHANNELS.stop, () => stop(STEWARD_WINDOW));
	handle(SOLOCREW_CHANNELS.restart, async () => {
		await stop(STEWARD_WINDOW);
		return startSteward(soloCrewPaths());
	});
	handleRecords(AGENTS, saveAgent, startAgent, {
		save: SOLOCREW_CHANNELS.saveAgent,
		status: SOLOCREW_CHANNELS.agentStatus,
		start: SOLOCREW_CHANNELS.startAgent,
		stop: SOLOCREW_CHANNELS.stopAgent,
		restart: SOLOCREW_CHANNELS.restartAgent,
	});
	handleRecords(STEWARDS, saveDeviceSteward, startDeviceSteward, {
		save: SOLOCREW_CHANNELS.saveDeviceSteward,
		status: SOLOCREW_CHANNELS.deviceStewardStatus,
		start: SOLOCREW_CHANNELS.startDeviceSteward,
		stop: SOLOCREW_CHANNELS.stopDeviceSteward,
		restart: SOLOCREW_CHANNELS.restartDeviceSteward,
	});
	handle(SOLOCREW_CHANNELS.setResident, async (_event, value) => {
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		// Read whatever is marked: a token file that can't be read fails here, before anything is written,
		// as reading the window's state (currentState) would fail after it.
		const saved = (await readSpriteToken(paths.spriteStateDir)) !== null;
		let resident: string | undefined;
		if (value === THIS_MAC) {
			// Its crew, channel and token saved; the window, which alone knows when its new bot is yet to join
			// its crew, doesn't offer it then either.
			if (config.sprite?.guildId == null || config.sprite.channelId === null || !saved) {
				throw new Error('This Mac’s Steward isn’t set up');
			}
			resident = THIS_MAC;
		} else if (value !== null) {
			// A Steward on a device as long as its record is there, whatever became of the device.
			resident = (await findRecord(paths, value, STEWARDS)).id;
		}
		// With none resident, config.json gets no `resident`: JSON leaves out a key whose value is undefined.
		await writeSoloCrewConfig(paths, {...config, resident});
		return currentState(paths);
	});
	handle(
		SOLOCREW_CHANNELS.listFolders,
		async (_event, value, asked) => {
			// Only ever matched against folder names, so a bounded string is all it has to be.
			const filter = value ?? '';
			if (typeof filter !== 'string' || filter.length > 1024) throw new Error('Invalid folder filter');
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, asked);
			if (device !== null) return listDeviceFolders(SYSTEM_OPENSSH, paths, device, filter);
			return listWorkspaceFolders(agentsWorkspace(config.workspace), filter);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.isMainFolder,
		async (_event, value, asked) => {
			// As saving checks a main folder; a value that isn't a path isn't one.
			if (!isAbsolutePathValue(value)) return false;
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, asked);
			if (device !== null) return (await devicePaths(SYSTEM_OPENSSH, paths, device, value, [])).main !== null;
			return (await folderInside(agentsWorkspace(config.workspace), value)) !== null;
		},
		false,
	);
	// A device's folders are made and removed over SSH, which takes seconds: outside the shared queue.
	handle(
		SOLOCREW_CHANNELS.createFolder,
		async (_event, value, asked) => {
			// A folder's name, or a path of them, which reaches a device only as one value of a fixed script.
			if (!isFolderPath(value)) throw new Error('Invalid folder name');
			const paths = soloCrewPaths();
			const device = deviceNamed(await readSoloCrewConfig(paths), asked);
			// Folders that were there already are never taken back, whoever made them: an empty list means
			// nothing to take back, as no entry does.
			if (device !== null) {
				const {folder, made} = await createDeviceFolder(SYSTEM_OPENSSH, paths, device, value);
				madeDeviceFolders.set(`${device.id}:${value}`, made);
				return folder;
			}
			return serialized(async () => {
				const root = agentsWorkspace((await readSoloCrewConfig(paths)).workspace);
				const {folder, made} = await createWorkspaceFolder(root, value);
				madeFolders.set(path.join(root, value), made);
				return folder;
			});
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.removeFolder,
		async (_event, value, asked) => {
			if (!isFolderPath(value)) throw new Error('Invalid folder name');
			const paths = soloCrewPaths();
			const device = deviceNamed(await readSoloCrewConfig(paths), asked);
			// The folders the path's createFolder made, the deepest first, up to one an agent has, which
			// stays with those above it. Whether an agent took one is read in the queue, after every save
			// asked before it.
			// Compared as the Mac's disk compares names, case, Unicode form and a trailing / ignored: an agent
			// may name workspace/Projects while a later call made it again as projects, and a device agent's
			// extra folders are kept as typed, workspace/Projects/ too.
			// ponytail: on a case-sensitive disk this keeps an empty folder that differs only in case;
			// comparing the folders themselves (inode) would need another SSH round trip for a device.
			const fold = (value: string) => value.replace(/\/+$/, '').normalize('NFC').toLowerCase();
			const same = (one: string, other: string) => fold(one) === fold(other);
			const free = (config: SoloCrewConfig, made: ReadonlyArray<string> = []) => {
				const taken = made.findIndex((folder) =>
					config.agents.some(
						(agent) =>
							agent.device === (device?.id ?? THIS_MAC) &&
							(same(agent.mainFolder, folder) || agent.extraFolders.some((extra) => same(extra, folder))),
					),
				);
				return taken === -1 ? made : made.slice(0, taken);
			};
			if (device === null) {
				return serialized(async () => {
					const config = await readSoloCrewConfig(paths);
					const root = agentsWorkspace(config.workspace);
					const key = path.join(root, value);
					const made = madeFolders.get(key);
					madeFolders.delete(key);
					// rmdir takes only an empty folder, so whatever was put there since stays; and each goes
					// only while it is still that folder inside workspace/.
					await removeEmptyFolders(free(config, made), root);
				});
			}
			const key = `${device.id}:${value}`;
			const removing = await serialized(async () => {
				const made = madeDeviceFolders.get(key) ?? [];
				madeDeviceFolders.delete(key);
				if (made.length === 0) return made;
				const folders = free(await readSoloCrewConfig(paths), made);
				for (const folder of folders) removingDeviceFolders.add(`${device.id}\n${folder}`);
				return folders;
			});
			// Removed outside the queue, as SSH takes seconds; a save meanwhile refuses each as a main folder.
			if (removing.length > 0) {
				await removeDeviceFolder(SYSTEM_OPENSSH, paths, device, removing).finally(() => {
					for (const folder of removing) removingDeviceFolders.delete(`${device.id}\n${folder}`);
				});
			}
		},
		false,
	);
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
	// Opens Apple's installer, which runs on its own for minutes: the Folder tab reads the state again
	// once the user says it is done.
	handle(SOLOCREW_CHANNELS.installGit, () => installGit(), false);
	registerSyncHandlers();
	registerDeviceHandlers();
	registerConfigHandlers();
	registerKeyHandlers();
	registerConnectorHandlers();
	registerClaimHandlers();
}

/**
 * Applies the configs `pick` takes on this Mac and on every paired device, each device on its own, with
 * `replaceEdited` for `replacing`'s configs alone.
 */
async function applyEverywhere(
	paths: SoloCrewPaths,
	config: SoloCrewConfig,
	pick: ConfigPick,
	replaceEdited: boolean,
	replacing: SoloCrewPlatform = 'claude',
): Promise<Array<SoloCrewConfigApplied>> {
	return Promise.all(
		[null, ...(config.devices ?? [])].map((device) =>
			applyOn(SYSTEM_OPENSSH, paths, device, config, pick, replaceEdited, replacing),
		),
	);
}

/**
 * The configs on every Mac and the instructions and skills shared by name (SoloCrewConfigs). None writes
 * config.json, and a device's take seconds over SSH: all of them are outside the shared queue, and the
 * writes to this Mac's configs take turns of their own.
 */
function registerConfigHandlers(): void {
	handle(
		SOLOCREW_CHANNELS.configs,
		async (_event, value) => {
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, value);
			if (device === null) return configsHere(config, await claudeConfigCandidates(config));
			return configsOnDevice(SYSTEM_OPENSSH, paths, device, config, configsOn(config, device.id));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.configNames,
		async () => {
			const config = await readSoloCrewConfig(soloCrewPaths());
			return configNames(config, await claudeConfigCandidates(config));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.configInstructions,
		async (_event, value) => {
			if (value !== null && !isConfigName(value)) throw new Error('Invalid config name');
			return readInstructions((await readSoloCrewConfig(soloCrewPaths())).workspace, value);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.saveConfigInstructions,
		async (_event, value) => {
			const save = readInstructionsSave(value);
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			// The folder changes before the window's state follows: a draft kept for the one before must not land in
			// this one, which a revision both folders share (none, say) wouldn't stop.
			if (save.workspace !== config.workspace)
				throw new Error('The SoloCrew folder changed: open the instructions again');
			const saved = await saveInstructions(config.workspace, save);
			if (saved.outcome === 'changed') return saved;
			// The shared part goes into every managed config, a name's own part into the configs of that name.
			const pick = save.name === null ? everyConfig : named(save.name);
			return {...saved, applied: await applyEverywhere(paths, config, pick, false)};
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.applyConfig,
		async (_event, value, options) => {
			if (!isConfigName(value)) throw new Error('Invalid config name');
			if (options !== undefined && !isRecord(options)) throw new Error('Invalid apply options');
			// The platform whose edited files replaceEdited replaces: Claude Code's unless the window names another.
			const {device, replaceEdited = false, platform = 'claude'} = options ?? {};
			if (typeof replaceEdited !== 'boolean' || !isPlatform(platform)) throw new Error('Invalid apply options');
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			if (device === undefined) return applyEverywhere(paths, config, named(value), replaceEdited, platform);
			const deviceRecord = deviceNamed(config, device);
			return [await applyOn(SYSTEM_OPENSSH, paths, deviceRecord, config, named(value), replaceEdited, platform)];
		},
		false,
	);
	// A Codex, Grok or Antigravity config's check (Claude's is `check`), only of one `configs` lists: a device's
	// script refuses one it doesn't offer, and this Mac's are its platformFolders. It records nothing in
	// config.json, so it takes no turn; the CLI it runs writes its own files in that folder.
	handle(
		SOLOCREW_CHANNELS.checkConfig,
		async (_event, platform, value, asked) => {
			if (!isPlatform(platform) || platform === 'claude') throw new Error('Invalid platform');
			if (!isAbsolutePathValue(value)) throw new Error('Unknown config');
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, asked);
			if (device === null && !(await platformFolders(config.workspace, platform)).includes(value)) {
				throw new Error('Unknown config');
			}
			return checkConfig(SYSTEM_OPENSSH, paths, device, platform, value);
		},
		false,
	);
}

// fork: keys are set and removed one call at a time, and copied to a device for a start in the same turns
// (windowsOf), so a value or a removal never lands on a Mac out of order.
// ponytail: one turn for every Mac, so a key change waiting on a device that can't be reached (5 s to connect,
// up to 30 s when it hangs) holds up the key copies of starts on other devices; turns per device if that matters.
const KEYS = Symbol('keys');
const KEY_NAME_RULE = 'A key’s name is 1 to 64 capital letters, digits and _, starting with a letter';

/**
 * The key store (SoloCrewKeys): this Mac's keys, and each paired device's over SSH, which takes seconds, so
 * none of these waits in the shared queue. A value reaches only this Mac and, inside a device's script on
 * ssh's standard input, the Macs that hold its key; no error, log or answer repeats it.
 */
function registerKeyHandlers(): void {
	handle(SOLOCREW_CHANNELS.keys, () => keysHere(soloCrewPaths()), false);
	handle(
		SOLOCREW_CHANNELS.keysOn,
		async (_event, value, asked): Promise<SoloCrewKeysOn> => {
			if (!Array.isArray(asked) || asked.length > 100 || !asked.every(isKeyName)) throw new Error('Invalid keys');
			const paths = soloCrewPaths();
			const device = deviceNamed(await readSoloCrewConfig(paths), value);
			if (device === null) return {outcome: 'listed', keys: await keysOnHere(paths, asked)};
			return keysOnDevice(SYSTEM_OPENSSH, paths, device, asked);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.setKey,
		async (_event, key, value) => {
			// Before anything is written; neither error repeats the value.
			if (!isKeyName(key)) throw new Error(KEY_NAME_RULE);
			if (!isKeyValue(value)) throw new Error('A key’s value is 1 to 8,192 bytes, without a line break or NUL');
			return inAgentOrder(KEYS, async (): Promise<Array<SoloCrewKeyChange>> => {
				const paths = soloCrewPaths();
				await setKeyHere(paths, key, value);
				// A paired Mac that holds the key gets the new value; one that doesn't, a start there that needs it.
				const devices = (await readSoloCrewConfig(paths)).devices ?? [];
				const there = await Promise.all(
					devices.map((device) => setKeyOnDevice(SYSTEM_OPENSSH, paths, device, key, value)),
				);
				return [{device: THIS_MAC, outcome: 'set', reason: null}, ...there];
			});
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.removeKey,
		async (_event, key) => {
			if (!isKeyName(key)) throw new Error(KEY_NAME_RULE);
			return inAgentOrder(KEYS, async (): Promise<Array<SoloCrewKeyChange>> => {
				const paths = soloCrewPaths();
				// The paired Macs are asked even when this Mac can't remove its file (an immutable flag, say), so none
				// that answers keeps the key. setKey stops at this Mac instead: devices copy its value.
				const here = await removeKeyHere(paths, key).then(
					(): SoloCrewKeyChange => ({device: THIS_MAC, outcome: 'removed', reason: null}),
					(error: unknown): SoloCrewKeyChange => ({device: THIS_MAC, outcome: 'failed', reason: errorMessage(error)}),
				);
				const devices = (await readSoloCrewConfig(paths)).devices ?? [];
				const there = await Promise.all(devices.map((device) => removeKeyOnDevice(SYSTEM_OPENSSH, paths, device, key)));
				return [here, ...there];
			});
		},
		false,
	);
}

/** What the window sends for a server of a config on a Mac: the Mac, the config's folder and the server's name. */
function readServerPick(value: unknown): {readonly device: unknown; readonly config: string; readonly server: string} {
	const record = readExactPlainRecord({value, expectedKeys: ['device', 'config', 'server']});
	if (record === null || !isAbsolutePathValue(record.config) || !isServerName(record.server)) {
		throw new Error('Invalid connector');
	}
	return {device: record.device, config: record.config, server: record.server};
}

/** A config of this Mac a connector call names: one it offers, as `check` takes one. */
async function offeredHere(config: SoloCrewConfig, folder: unknown): Promise<string> {
	if (typeof folder !== 'string' || !(await claudeConfigCandidates(config)).includes(folder)) {
		throw new Error('Unknown Claude config');
	}
	return folder;
}

/**
 * Connectors, one list per config name, written into the Claude configs the app manages, and Claude Code's
 * sign-ins to them (SoloCrewConnectors). Reading runs claude, a device's takes seconds over SSH and a
 * sign-in minutes: all of them are outside the shared queue, and a list's changes take turns of their own.
 */
function registerConnectorHandlers(): void {
	// A start, this Mac's or a device's, gets the keys its config's connectors need from the key store
	// (SoloCrewKeys), in variables of their names; a start never fails for them.
	addStartKeys(async (start) => {
		try {
			const config = await readSoloCrewConfig(soloCrewPaths());
			// This Mac's managed config itself (a case alias of its folder is it; a link never is);
			// a device's by its path's shape.
			// ponytail: a link there by a managed config's name gets that name's keys; telling would cost an SSH
			// round trip per start.
			const name =
				start.device === THIS_MAC
					? await managedConfigName(config, start.claudeConfig)
					: managedNameThere(start.claudeConfig);
			return await connectorStartKeys(config.workspace, name);
		} catch (error) {
			logger.warn('Couldn’t tell a start’s connector keys', {reason: errorMessage(error)});
			return [];
		}
	});
	// A list changed: that name's configs on every Mac, as a saved part of the instructions is.
	const applyName = (paths: SoloCrewPaths, config: SoloCrewConfig) => (name: string) =>
		applyEverywhere(paths, config, named(name), false);
	handle(
		SOLOCREW_CHANNELS.connectors,
		async (_event, value, folder) => {
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, value);
			if (device === null) {
				const offered = await offeredHere(config, folder);
				return connectorsHere(paths, config.workspace, offered, await managedConfigName(config, offered));
			}
			if (!isAbsolutePathValue(folder)) throw new Error('Unknown Claude config');
			return connectorsOnDevice(SYSTEM_OPENSSH, paths, device, config.workspace, folder, configsOn(config, device.id));
		},
		false,
	);
	// This Mac's and its paired devices' ids: a config of the name on one of them reaching an address already refuses it.
	const macsOf = (config: SoloCrewConfig) => [THIS_MAC, ...(config.devices ?? []).map((device) => device.id)];
	handle(
		SOLOCREW_CHANNELS.addConnector,
		async (_event, value, input) => {
			if (!isConfigName(value)) throw new Error('Invalid config name');
			const asked = readConnectorInput(input);
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			return addConnector(config.workspace, value, asked, applyName(paths, config), macsOf(config));
		},
		false,
	);
	// What the window shows of a pasted server before Add: it reads the list and writes nothing.
	handle(
		SOLOCREW_CHANNELS.previewConnector,
		async (_event, value, input) => {
			if (!isConfigName(value)) throw new Error('Invalid config name');
			const asked = readConnectorInput(input);
			const config = await readSoloCrewConfig(soloCrewPaths());
			return previewConnector(config.workspace, value, asked, macsOf(config));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.removeConnector,
		async (_event, value, connector) => {
			if (!isConfigName(value)) throw new Error('Invalid config name');
			if (typeof connector !== 'string' || connector.length > 64) throw new Error('Invalid connector');
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			return removeConnector(config.workspace, value, connector, applyName(paths, config));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.adoptConnector,
		async (_event, value): Promise<SoloCrewConnectorChange> => {
			const pick = readServerPick(value);
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, pick.device);
			let from: AdoptFrom;
			if (device === null) {
				const folder = await offeredHere(config, pick.config);
				const name = await managedConfigName(config, folder);
				if (name === null) return {outcome: 'refused', reason: 'SoloCrew doesn’t manage that config'};
				from = {device: null, folder, name};
			} else from = {device, tools: SYSTEM_OPENSSH, paths, folder: pick.config};
			return adoptConnector(config.workspace, from, pick.server, applyName(paths, config));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.startConnectorLogin,
		async (_event, value) => {
			const pick = readServerPick(value);
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, pick.device);
			// With the keys its connectors need, as an agent's start has them (an address can name its tenant with one).
			const name = device === null ? await managedConfigName(config, pick.config) : managedNameThere(pick.config);
			const keys = (await connectorStartKeys(config.workspace, name)).map((pair) => pair.key);
			if (device !== null) {
				const recorded = configsOn(config, device.id);
				return startLoginOnDevice(SYSTEM_OPENSSH, paths, device, pick.config, pick.server, recorded, keys);
			}
			// claude would make a config folder that isn't there yet.
			const folder = await offeredHere(config, pick.config);
			if (!(await isDirectory(folder))) throw new Error('That Claude config isn’t there yet');
			return startLoginHere(paths, folder, pick.server, keys);
		},
		false,
	);
	// Only the address that sign-in's claude printed, an https one, is ever opened.
	handle(SOLOCREW_CHANNELS.openConnectorLogin, (_event, value) => shell.openExternal(loginUrl(value)), false);
	handle(SOLOCREW_CHANNELS.pasteConnectorLogin, async (_event, value, url) => pasteLogin(value, url), false);
	handle(SOLOCREW_CHANNELS.connectorLoginStatus, async (_event, value) => loginStatus(value), false);
	handle(SOLOCREW_CHANNELS.cancelConnectorLogin, async (_event, value) => cancelLogin(value), false);
}

/**
 * Scanning a Mac for OpenClaw and Hermes agents and claiming them (SoloCrewClaim). A scan reads and writes
 * nothing here and takes seconds over SSH, so it runs outside the shared queue; a claim scans before its
 * turn there, and writes in it.
 */
function registerClaimHandlers(): void {
	// Each claimed agent forgotten since the app started, in order. A claim notes how many there were when it
	// came, and in its turn drops a pick forgotten since: a scan seconds old never brings back an agent
	// forgotten while it ran, even one another call claimed after this call read config.json.
	// ponytail: one entry per forget for as long as the app runs; dropping those older than every claim
	// under way would bound it, if forgets ever ran into the thousands.
	const forgotten: Array<SoloCrewClaimedAgent> = [];
	handle(
		SOLOCREW_CHANNELS.scanAgents,
		async (_event, value, apiUrl) => {
			// Only ever compared with the gateways' server addresses, but checked as a save checks one.
			if (apiUrl !== null && !isApiUrl(apiUrl)) throw new Error('Invalid server address');
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, value);
			return scanAgents(SYSTEM_OPENSSH, paths, device, apiUrl, config.claimed ?? []);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.claimAgents,
		async (_event, value, asked) => {
			const picks = readPicks(asked);
			if (picks === null) throw new Error('Invalid agents to claim');
			const forgetsBefore = forgotten.length;
			const paths = soloCrewPaths();
			const device = deviceNamed(await readSoloCrewConfig(paths), value);
			const scanned = await claimsFromScan(SYSTEM_OPENSSH, paths, device, picks);
			return serialized(async () => {
				const config = await readSoloCrewConfig(paths);
				// Named again: a device removed meanwhile is refused.
				deviceNamed(config, value);
				// One still claimed stays as it is (withClaims); one forgotten since the call came isn't claimed again.
				const since = forgotten.slice(forgetsBefore);
				const drafts = scanned.filter((draft) => !since.some((record) => isSameGatewayAgent(record, draft)));
				await writeSoloCrewConfig(paths, {...config, claimed: withClaims(config.claimed ?? [], drafts)});
				return currentState(paths);
			});
		},
		false,
	);
	handle(SOLOCREW_CHANNELS.unclaimAgent, async (_event, value) => {
		if (!isAgentId(value)) throw new Error('Invalid claimed agent');
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const record = claimedNamed(config, value);
		await writeSoloCrewConfig(paths, {...config, claimed: (config.claimed ?? []).filter((each) => each !== record)});
		forgotten.push(record);
		return currentState(paths);
	});
	// fork: adding a claimed OpenClaw agent to a crew. Each step's result is saved on its record, in the
	// queue, before the next request (withClaimUpdate holds it to its owner and server).
	handle(SOLOCREW_CHANNELS.saveClaim, async (_event, value, asked) => {
		if (!isAgentId(value)) throw new Error('Invalid claimed agent');
		const update = readClaimUpdate(asked);
		if (update === null) throw invalidUpdate(asked, 'claimed agent');
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const record = claimedNamed(config, value);
		// The change is made on its Mac: one removed since can't take it.
		deviceNamed(config, record.device);
		const saved = withClaimUpdate(record, update);
		const claimed = (config.claimed ?? []).map((each) => (each === record ? saved : each));
		await writeSoloCrewConfig(paths, {...config, claimed});
		return currentState(paths);
	});
	// The device step runs OpenClaw's CLI over SSH or here, which takes seconds to minutes: outside the queue,
	// one at a time for each gateway, with values from the record alone (joinCrewOnDevice), once the Mac app
	// has scanned that Mac itself (recheckJoin), and held to the config file that scan read.
	handle(
		SOLOCREW_CHANNELS.joinCrewOnDevice,
		async (_event, value, options) => {
			if (!isAgentId(value)) throw new Error('Invalid claimed agent');
			const asked = readExactPlainRecord({value: options, expectedKeys: ['dryRun']});
			if (asked === null || typeof asked.dryRun !== 'boolean') throw new Error('Invalid options');
			const {dryRun} = asked;
			const paths = soloCrewPaths();
			const first = claimedNamed(await readSoloCrewConfig(paths), value);
			return inAgentOrder(`gateway:${first.device}\n${first.gateway}`, async () => {
				// Read again once its turn comes: the agent, or its device, may have gone meanwhile.
				const config = await readSoloCrewConfig(paths);
				const record = claimedNamed(config, value);
				const device = deviceNamed(config, record.device);
				// The account as its Mac has it now, for the check (so before any request to the server) and again
				// for the write: the window's scan may be out of date.
				const scan = await scanAgents(SYSTEM_OPENSSH, paths, device, record.apiUrl ?? null, config.claimed ?? []);
				const checked = recheckJoin(scan, record);
				const joined =
					'outcome' in checked
						? checked
						: await joinCrewOnDevice(SYSTEM_OPENSSH, paths, device, record, dryRun, checked.configFile);
				if (joined.outcome !== 'joined') return joined;
				// Recorded only while the record is still the one the step was made from.
				await serialized(async () => {
					const now = await readSoloCrewConfig(paths);
					const records = now.claimed ?? [];
					const same = records.find(
						(each) =>
							each.id === record.id &&
							each.account === record.account &&
							each.guildId === record.guildId &&
							each.channelId === record.channelId &&
							each.ownerId === record.ownerId,
					);
					if (same === undefined) return;
					const marked = {...same, joined: true};
					await writeSoloCrewConfig(paths, {...now, claimed: records.map((each) => (each === same ? marked : each))});
				});
				return joined;
			});
		},
		false,
	);
}

// Pairings and removals go one at a time, in an order of their own, since their SSH logins take
// seconds; the records they write take their turn in the shared queue.
// ponytail: in this process only, as every config.json writer is. Two app processes on one
// SOLOCREW_HOME (a portable launch beside the installed app) pairing one Mac at the same moment
// could both add a key, and one record would name only one; a lock file in SOLOCREW_HOME around
// all writers would cover it if that ever matters.
const DEVICES = Symbol('devices');

async function findDevice(paths: SoloCrewPaths, id: unknown): Promise<SoloCrewDeviceRecord> {
	const device = deviceNamed(await readSoloCrewConfig(paths), id);
	if (device === null) throw new Error('Invalid device');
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

// fork: connects under way, while which the SoloCrew folder isn't changed.
let connecting = 0;

/** One connect of the SoloCrew folder to GitHub (SoloCrewSync), each step saved for the folder it began with. */
async function connectOnce(repository: unknown): Promise<SoloCrewConnect> {
	const paths = soloCrewPaths();
	// Its history and the sync's script first, for the folder chosen when its turn comes: the connect ends
	// with a run of it.
	const {config, git} = await serialized(async () => {
		const config = await readSoloCrewConfig(paths);
		return {config, git: await ensureWorkspace(paths, config)};
	});
	if (git.state !== 'repository') {
		return {outcome: 'failed', reason: git.state === 'failed' ? git.reason : 'git isn’t installed on this Mac'};
	}
	const save = (remote: SoloCrewWorkspaceRemote) =>
		serialized(async () => {
			const now = await readSoloCrewConfig(paths);
			if (!(await sameFolder(now.workspace, config.workspace).catch(() => false))) {
				throw new Error('The SoloCrew folder changed meanwhile; connect it again');
			}
			await writeSoloCrewConfig(paths, {...now, workspaceRemote: remote});
		});
	return connectWorkspace(paths, repository, config.workspaceRemote ?? null, save, config.devices ?? []);
}

// fork: the SoloCrew folder's GitHub connection. The sign-in and the status are read as they are; a
// connect goes in the devices' order, since a device's pairing will want the remote it makes, and saves
// each step in the shared queue, refused once the SoloCrew folder changed since it began.
function registerSyncHandlers(): void {
	handle(SOLOCREW_CHANNELS.github, () => githubAccount(), false);
	handle(
		SOLOCREW_CHANNELS.workspaceSync,
		async (): Promise<SoloCrewWorkspaceSync> => {
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			return {remote: config.workspaceRemote ?? null, status: await readSync(paths, config.workspace)};
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.connectWorkspace,
		(_event, repository) =>
			inAgentOrder(DEVICES, async (): Promise<SoloCrewConnect> => {
				connecting += 1;
				try {
					return await connectOnce(repository);
				} finally {
					connecting -= 1;
				}
			}),
		false,
	);
}

function registerDeviceHandlers(): void {
	handle(SOLOCREW_CHANNELS.devices, async () => (await readSoloCrewConfig(soloCrewPaths())).devices ?? [], false);
	handle(
		SOLOCREW_CHANNELS.discoverDevices,
		async (): Promise<SoloCrewDiscovery> => {
			const devices = (await readSoloCrewConfig(soloCrewPaths())).devices ?? [];
			const {peers, ...discovery} = await discoverDevices(await tailscaleClis(), devices);
			// The IPs stay here: pairing looks the Mac up again.
			const offered = peers.map(({name, address, node, online, paired}) => ({name, address, node, online, paired}));
			return {...discovery, peers: offered};
		},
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
				// ponytail: by address, not Tailscale's node ID, which changes when the same Mac signs in to
				// Tailscale again. Another Mac given a paired one's name gets that record back, and its first
				// check fails on the host key pinned at pairing (host-key-changed: remove it, pair again).
				const paired = (await readSoloCrewConfig(paths)).devices?.find((device) => device.address === request.address);
				if (paired !== undefined) return {outcome: 'already-paired', device: paired};
				// Only a Mac Tailscale lists right now is ever connected to.
				const {tailscale, peers} = await discoverDevices(await tailscaleClis(), []);
				// The problem says it all, so no reason repeats it.
				if (tailscale !== 'connected') return {outcome: 'failed', problem: 'tailscale-off', reason: null};
				const peer = peers.find((candidate) => candidate.address === request.address);
				// Renamed or gone since the window listed it, or never listed: nothing is made or sent.
				if (peer === undefined) {
					return {outcome: 'failed', problem: 'failed', reason: 'That Mac isn’t on this Mac’s tailnet now'};
				}
				// Another Mac can have taken the address since the window listed it: the password goes only
				// to the node the window was shown.
				if (peer.node !== request.node) {
					return {
						outcome: 'failed',
						problem: 'failed',
						reason: 'That Mac changed since it was listed; look for Macs again',
					};
				}
				const pairing = await pairDevice(SYSTEM_OPENSSH, paths, peer, request.user, request.password);
				if (pairing.outcome !== 'paired') return pairing;
				const {device} = pairing;
				return writeDevices(paths, (devices) => [...devices, device]).then(
					() => {
						// Its SoloCrew folder's history starts right away, without holding up the answer or the next
						// pairing; how that went is only logged, and the Devices tab says it.
						void repositoryOnDevice(SYSTEM_OPENSSH, paths, device).then(
							(git) => {
								if (git.state !== 'repository') {
									logger.warn('SoloCrew keeps no history of a paired device’s SoloCrew folder', {state: git.state});
								}
							},
							() => logger.warn('Could not reach a paired device to start its SoloCrew folder’s history'),
						);
						return pairing;
					},
					async (error: unknown): Promise<SoloCrewPairing> => {
						// Unless config.json was replaced before the error (syncing its folder failed, say), nothing
						// points to the new key. When that can't be told, the key stays.
						const recorded = await readSoloCrewConfig(paths).then(
							(config) => config.devices?.some((other) => other.id === device.id) ?? false,
							() => true,
						);
						if (recorded) throw error;
						// Unrecorded, the device comes off as a removal takes it, with the key still here to log in.
						logger.warn('Could not record a paired device', {code: (error as NodeJS.ErrnoException).code});
						const keyLeft = await unpairDevice(SYSTEM_OPENSSH, paths, device);
						const reason = 'This Mac couldn’t save the device';
						return {outcome: 'failed', problem: 'failed', reason, ...(keyLeft !== null && {keyLeft})};
					},
				);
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
		SOLOCREW_CHANNELS.deviceClaudeConfigs,
		async (_event, value) => {
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, value);
			if (device === null) throw new Error('Invalid device');
			return deviceClaudeConfigs(SYSTEM_OPENSSH, paths, device, configsOn(config, device.id));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.isDeviceFolder,
		async (_event, value, folder) => {
			const paths = soloCrewPaths();
			const device = await findDevice(paths, value);
			// As a save checks an extra folder there; a value that isn't a path isn't one.
			if (!isAbsolutePathValue(folder)) return false;
			return (await devicePaths(SYSTEM_OPENSSH, paths, device, '', [folder])).folders.has(folder);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.installOnDevice,
		async (_event, value, tool) => {
			const paths = soloCrewPaths();
			const device = await findDevice(paths, value);
			if (tool !== 'claude' && tool !== 'tmux' && tool !== 'git') throw new Error('Invalid tool');
			// Minutes, and on the device alone: nothing here waits for it.
			return installOnDevice(SYSTEM_OPENSSH, paths, device, tool satisfies SoloCrewDeviceTool);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.deviceGit,
		async (_event, value) => {
			const paths = soloCrewPaths();
			// Over SSH, outside the shared queue, as the device's other reads are.
			return repositoryOnDevice(SYSTEM_OPENSSH, paths, await findDevice(paths, value));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.installHomebrewOnDevice,
		async (_event, value, password) => {
			const paths = soloCrewPaths();
			const device = await findDevice(paths, value);
			// The error never repeats what was sent.
			if (!isDevicePassword(password)) throw new Error('Invalid password');
			return installHomebrewOnDevice(SYSTEM_OPENSSH, paths, device, password);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.deviceSleep,
		async (_event, value) => {
			const paths = soloCrewPaths();
			// Over SSH, outside the shared queue, as the device's other reads are.
			return sleepOnDevice(SYSTEM_OPENSSH, paths, await findDevice(paths, value));
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.keepDeviceAwake,
		async (_event, value, password) => {
			const paths = soloCrewPaths();
			const device = await findDevice(paths, value);
			// The error never repeats what was sent.
			if (!isDevicePassword(password)) throw new Error('Invalid password');
			return keepAwakeOnDevice(SYSTEM_OPENSSH, paths, device, password);
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.newDeviceConfig,
		async (_event, value, name, asked) => {
			// Checked before anything runs there: it stays one folder inside harness/<platform>.
			if (!isNewConfigName(name)) throw new Error('Invalid config name');
			const platform = asked === undefined ? 'claude' : asked;
			if (!isPlatform(platform)) throw new Error('Invalid platform');
			const paths = soloCrewPaths();
			const config = await readSoloCrewConfig(paths);
			const device = deviceNamed(config, value);
			// Either way the new config gets its name's instructions and skills, it alone; what that leaves
			// undone is only logged, and the Configs tab shows it.
			if (device === null) {
				const made = await newConfigHere(config.workspace, name, platform);
				if (made.outcome === 'failed') return made;
				logApplied(await applyHere(config, atFolderAsSpelled(made.config)));
				const configs =
					platform === 'claude'
						? await claudeConfigCandidates(await readSoloCrewConfig(paths))
						: await platformFolders(config.workspace, platform);
				return {...made, configs};
			}
			// Over SSH, outside the shared queue, as reading the device's configs is.
			const made = await newDeviceConfig(SYSTEM_OPENSSH, paths, device, name, configsOn(config, device.id), platform);
			if (made.outcome === 'created' || made.outcome === 'exists') {
				logApplied(await applyOnDevice(SYSTEM_OPENSSH, paths, device, config, atFolderAsSpelled(made.config)));
			}
			return made;
		},
		false,
	);
	handle(
		SOLOCREW_CHANNELS.removeDevice,
		(_event, value) =>
			inAgentOrder(DEVICES, async (): Promise<SoloCrewRemoval> => {
				const paths = soloCrewPaths();
				const device = await findDevice(paths, value);
				// The key goes first: a record left without its key can be removed again, while a key left
				// without its record would still open the device.
				const keyLeft = await unpairDevice(SYSTEM_OPENSSH, paths, device);
				const left = await writeDevices(paths, (devices) => devices.filter((other) => other.id !== device.id));
				return {devices: left, keyLeft};
			}),
		false,
	);
}
