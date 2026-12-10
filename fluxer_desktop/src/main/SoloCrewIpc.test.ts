// SPDX-License-Identifier: AGPL-3.0-or-later

import {randomUUID} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chatModeInstructions, stewardInstructions} from '@electron/main/SoloCrewChatModes';
import {checkConfig} from '@electron/main/SoloCrewConfigs';
import {installGit, makeRepository} from '@electron/main/SoloCrewGit';
import {
	mergeAgent,
	mergeSprite,
	readSoloCrewConfig,
	type SoloCrewConfig,
	soloCrewPaths,
	writeSoloCrewConfig,
	writeSpriteEnv,
} from '@electron/main/SoloCrewHome';
import {addStartKeys, type KeyPair, type KeyStart, startKeys} from '@electron/main/SoloCrewKeys';
import {startOpenAb, stopOpenAb} from '@electron/main/SoloCrewOpenAb';
import {GROK_CONFIG} from '@electron/main/SoloCrewPlatforms';
import {
	copyKeysTo,
	deviceAgentStatus,
	deviceClaudeConfigs,
	holdOnDevice,
	removeKeyOnDevice,
	repositoryOnDevice,
	restoreOnDevice,
	startOnDevice,
	stopOnDevice,
} from '@electron/main/SoloCrewRemote';
import {
	attachCommand,
	checkSprite,
	STEWARD_WINDOW,
	spriteStatus,
	startSprite,
	stopSprite,
} from '@electron/main/SoloCrewSprite';
import {connectWorkspace, disconnectHistory, reconnectHistory, startSync} from '@electron/main/SoloCrewSync';
import {
	SOLOCREW_CHANNELS,
	type SoloCrewAgent,
	type SoloCrewAgentRecord,
	type SoloCrewConfigCheck,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSteward,
	type SoloCrewState,
	type SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {dialog} from 'electron';
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

// Never the real ~/.solocrew, ~/SoloCrew or ~/.claude: HOME is a scratch folder too.
const home = mkdtempSync(path.join(os.tmpdir(), 'solocrew-ipc-'));
const realHome = process.env.HOME;
process.env.SOLOCREW_HOME = home;
process.env.HOME = home;
const WORKSPACE = path.join(home, 'Work', 'SoloCrew');
await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});

const handlers = new Map<string, (event: unknown, value?: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
	BrowserWindow: {fromWebContents: () => null},
	dialog: {showOpenDialog: vi.fn()},
	ipcMain: {
		handle: (channel: string, handler: (event: unknown, value?: unknown) => Promise<unknown>) =>
			handlers.set(channel, handler),
	},
}));
vi.mock('@electron/main/PrivilegedRendererDocuments', () => ({
	requirePrivilegedRendererDocumentSender: (event: {trusted?: boolean}, channel: string) => {
		if (!event.trusted) throw new Error(`${channel} is only reachable from a trusted top-level renderer document`);
	},
}));
vi.mock('@electron/common/Logger', () => ({createChildLogger: () => ({info() {}, warn() {}})}));
// While `failConfig` is set, writing config.json fails, other files are written: a full disk before
// anything is written, or syncing the folder failing after config.json was replaced. While `failEnv`
// is set, writing a .env fails after replacing it.
const atomic = vi.hoisted(() => ({failConfig: null as 'before-writing' | 'after-writing' | null, failEnv: false}));
vi.mock('@electron/main/AtomicFile', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@electron/main/AtomicFile')>();
	return {
		...actual,
		writeFileAtomically: async (target: string, contents: Uint8Array | string, mode: number) => {
			if (atomic.failEnv && target.endsWith('.env')) {
				await actual.writeFileAtomically(target, contents, mode);
				throw Object.assign(new Error('EIO: i/o error, fsync'), {code: 'EIO'});
			}
			if (atomic.failConfig === null || !target.endsWith('config.json')) {
				return actual.writeFileAtomically(target, contents, mode);
			}
			if (atomic.failConfig === 'after-writing') await actual.writeFileAtomically(target, contents, mode);
			throw Object.assign(new Error('ENOSPC: no space left on device'), {code: 'ENOSPC'});
		},
	};
});
vi.mock('@electron/main/SoloCrewSprite', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSprite')>()),
	attachCommand: vi.fn(() => 'tmux attach -t solocrew:steward'),
	checkSprite: vi.fn(),
	spriteStatus: vi.fn(),
	startSprite: vi.fn(),
	stopSprite: vi.fn(),
	tmuxTarget: () => ({socket: null, session: 'solocrew'}),
}));
// An agent through OpenAB's start and stop, which SoloCrewOpenAb's own tests run for real: here only the calls.
vi.mock('@electron/main/SoloCrewOpenAb', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewOpenAb')>()),
	startOpenAb: vi.fn(),
	stopOpenAb: vi.fn(),
}));
// What a device answers over SSH, which SoloCrewRemote's own tests run for real: here only the calls.
vi.mock('@electron/main/SoloCrewRemote', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewRemote')>()),
	copyKeysTo: vi.fn(),
	deviceAgentStatus: vi.fn(),
	deviceClaudeConfigs: vi.fn(),
	holdOnDevice: vi.fn(),
	removeKeyOnDevice: vi.fn(),
	repositoryOnDevice: vi.fn(),
	restoreOnDevice: vi.fn(),
	startOnDevice: vi.fn(),
	stopOnDevice: vi.fn(),
}));
// A Codex, Grok or Antigravity config's check, which runs its CLI and SoloCrewPlatforms' own tests run with
// fake ones: here only the calls.
vi.mock('@electron/main/SoloCrewConfigs', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewConfigs')>()),
	checkConfig: vi.fn(),
}));
// The SoloCrew folder's history and git's installer, which SoloCrewGit's own tests run: here only the
// calls.
vi.mock('@electron/main/SoloCrewGit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewGit')>()),
	installGit: vi.fn(),
	makeRepository: vi.fn(async () => ({state: 'repository'})),
}));
// The folder's sync, which SoloCrewSync's own tests run with fakes for launchctl and GitHub: here only the calls.
vi.mock('@electron/main/SoloCrewSync', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSync')>()),
	startSync: vi.fn(async () => undefined),
	githubAccount: vi.fn(async () => ({state: 'signed-out'})),
	connectWorkspace: vi.fn(),
	disconnectHistory: vi.fn(async () => undefined),
	reconnectHistory: vi.fn(async () => undefined),
}));

// The pairs the code that hands keys to starts would give, and the starts it was told of: no pair but in the
// tests that set some.
let startPairs: ReadonlyArray<KeyPair> = [];
const keyStarts: Array<KeyStart> = [];
addStartKeys((start) => {
	keyStarts.push(start);
	return startPairs;
});

const platform = Object.getOwnPropertyDescriptor(process, 'platform');
afterAll(() => {
	if (platform) Object.defineProperty(process, 'platform', platform);
	delete process.env.SOLOCREW_HOME;
	process.env.HOME = realHome;
	rmSync(home, {recursive: true, force: true});
});

const failedStatus: SoloCrewStatus = {
	state: 'stopped',
	problem: null,
	reason: null,
	lastLines: null,
	attachCommand: 'tmux attach -t solocrew:steward',
	runningWithoutAsking: null,
	loginCommand: null,
};

/** Records a Steward using `claudeConfig` in the folder `from`, then picks `to` in the folder picker. */
async function moveFolder(from: string, to: string, claudeConfig: string): Promise<SoloCrewState> {
	const sprite = mergeSprite(null, {claudeConfig});
	await writeSoloCrewConfig(soloCrewPaths(), {workspace: from, claudeConfigs: [], sprite, agents: []});
	vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [to]});
	return (await handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true})) as SoloCrewState;
}

describe('registerSoloCrewHandlers', () => {
	it('registers every channel on macOS, and each refuses a sender that is not the app itself', async () => {
		Object.defineProperty(process, 'platform', {value: 'darwin'});
		const {registerSoloCrewHandlers} = await import('@electron/main/SoloCrewIpc');
		registerSoloCrewHandlers();
		expect([...handlers.keys()].sort()).toEqual(Object.values(SOLOCREW_CHANNELS).sort());
		for (const [channel, handler] of handlers) {
			expect(() => handler({trusted: false}, {})).toThrow(/trusted top-level renderer document/);
			expect(channel).toMatch(/^solocrew:/);
		}
	});

	it('creates the SoloCrew folder as soon as the app starts, like Dropbox', async () => {
		vi.mocked(spriteStatus).mockResolvedValueOnce(failedStatus);
		// One call at a time: once this one is answered, the start-up work before it is done.
		await handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true});
		expect(existsSync(WORKSPACE)).toBe(true);
	});

	it('creates the folder again when settings open, and a new one as soon as it is picked', async () => {
		rmSync(WORKSPACE, {recursive: true});
		await handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true});
		expect(existsSync(WORKSPACE)).toBe(true);
		const picked = path.join(home, 'Elsewhere', 'Agents');
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [picked]});
		const state = (await handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true})) as SoloCrewState;
		expect(state.workspace).toBe(picked);
		expect(existsSync(picked)).toBe(true);
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('starts the SoloCrew folder’s sync as soon as it has a history, with this Mac’s Claude configs', async () => {
		vi.mocked(startSync).mockClear();
		await handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true});
		expect(startSync).toHaveBeenCalledWith(
			soloCrewPaths(),
			WORKSPACE,
			expect.arrayContaining([path.join(WORKSPACE, 'harness', 'claude', 'steward')]),
			[],
		);
		// Not without one; reading the state still answers when starting it fails.
		vi.mocked(startSync).mockClear();
		vi.mocked(makeRepository).mockResolvedValueOnce({state: 'missing'});
		await handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true});
		expect(startSync).not.toHaveBeenCalled();
		vi.mocked(startSync).mockRejectedValueOnce(Object.assign(new Error('launchctl'), {code: 'EIO'}));
		await expect(handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})).resolves.toMatchObject({
			git: {state: 'repository'},
		});
		// And the Folder tab says why the sync isn't running.
		await expect(handlers.get(SOLOCREW_CHANNELS.workspaceSync)?.({trusted: true})).resolves.toMatchObject({
			status: {lastError: 'The sync couldn’t start: launchctl'},
		});
		rmSync(path.join(soloCrewPaths().home, 'workspace-sync.json'));
	});

	it('connects the folder to GitHub, saving each step, and drops the connection when the folder changes', async () => {
		const remote = {account: 'someone', repository: 'someone/solocrew-workspace', state: 'key'} as const;
		vi.mocked(connectWorkspace).mockImplementationOnce(async (_paths, name, recorded, save) => {
			expect([name, recorded]).toEqual(['solocrew-workspace', null]);
			await save(remote);
			return {outcome: 'failed', reason: 'GitHub: Resource not accessible'};
		});
		await expect(
			handlers.get(SOLOCREW_CHANNELS.connectWorkspace)?.({trusted: true}, 'solocrew-workspace'),
		).resolves.toEqual({
			outcome: 'failed',
			reason: 'GitHub: Resource not accessible',
		});
		await expect(handlers.get(SOLOCREW_CHANNELS.workspaceSync)?.({trusted: true})).resolves.toEqual({
			remote,
			status: null,
		});
		// Trying again continues from what was saved.
		vi.mocked(connectWorkspace).mockImplementationOnce(async (_paths, _name, recorded, save) => {
			expect(recorded).toEqual(remote);
			await save({...remote, state: 'connected'});
			return {outcome: 'connected'};
		});
		await expect(handlers.get(SOLOCREW_CHANNELS.connectWorkspace)?.({trusted: true}, 'x')).resolves.toEqual({
			outcome: 'connected',
		});
		expect((await readSoloCrewConfig(soloCrewPaths())).workspaceRemote).toEqual({...remote, state: 'connected'});
		// The folder isn't changed while a connect runs.
		let release: () => void = () => {};
		vi.mocked(connectWorkspace).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = () => resolve({outcome: 'connected'});
				}),
		);
		const calls = vi.mocked(connectWorkspace).mock.calls.length;
		const running = handlers.get(SOLOCREW_CHANNELS.connectWorkspace)?.({trusted: true});
		await vi.waitFor(() => expect(connectWorkspace).toHaveBeenCalledTimes(calls + 1));
		await expect(handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true})).rejects.toThrow(/being connected/);
		release();
		await running;
		// Nor by a choice made in a dialog opened before a connect began.
		let choose: (value: {canceled: boolean; filePaths: Array<string>}) => void = () => {};
		vi.mocked(dialog.showOpenDialog).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					choose = resolve;
				}),
		);
		const picking = handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true});
		await vi.waitFor(() => expect(dialog.showOpenDialog).toHaveBeenCalled());
		let finish: () => void = () => {};
		vi.mocked(connectWorkspace).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = () => resolve({outcome: 'connected'});
				}),
		);
		const connectingNow = handlers.get(SOLOCREW_CHANNELS.connectWorkspace)?.({trusted: true});
		choose({canceled: false, filePaths: [path.join(home, 'Picked', 'Meanwhile')]});
		await expect(picking).rejects.toThrow(/being connected/);
		await vi.waitFor(() => expect(connectWorkspace).toHaveBeenCalledTimes(calls + 2));
		finish();
		await connectingNow;
		expect(path.basename((await readSoloCrewConfig(soloCrewPaths())).workspace)).not.toBe('Meanwhile');
		// A change that can't be saved puts the remote it took off back.
		const connectedRemote = {...remote, state: 'connected'} as const;
		chmodSync(soloCrewPaths().home, 0o500);
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
			canceled: false,
			filePaths: [path.join(home, 'Picked', 'Unsaved')],
		});
		try {
			await expect(handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true})).rejects.toThrow();
		} finally {
			chmodSync(soloCrewPaths().home, 0o700);
		}
		expect(reconnectHistory).toHaveBeenCalledWith(soloCrewPaths(), connectedRemote);
		expect((await readSoloCrewConfig(soloCrewPaths())).workspaceRemote).toEqual(connectedRemote);
		// Another folder's history has no remote, and this one's history loses its own, so its job pushes no more.
		vi.mocked(disconnectHistory).mockClear();
		const picked = path.join(home, 'Picked', 'Synced');
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [picked]});
		await handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true});
		expect((await readSoloCrewConfig(soloCrewPaths())).workspaceRemote).toBeUndefined();
		expect(disconnectHistory).toHaveBeenCalledWith(soloCrewPaths());
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('moves the Steward’s config along with the SoloCrew folder, unless only the old one is there', async () => {
		const from = path.join(home, 'Moving', 'Old');
		const to = path.join(home, 'Moving', 'New');
		const own = path.join('harness', 'claude', 'steward');
		const pickNewFolder = async (claudeConfig: string) =>
			(await moveFolder(from, to, claudeConfig)).sprite?.claudeConfig;
		// The user moved the folder on disk, config and all.
		mkdirSync(path.join(to, own), {recursive: true});
		expect(await pickNewFolder(path.join(from, own))).toBe(path.join(to, own));
		// The new folder has it too: it moves.
		mkdirSync(path.join(from, own), {recursive: true});
		expect(await pickNewFolder(path.join(from, own))).toBe(path.join(to, own));
		// Only the old one, signed in perhaps: it stays.
		rmSync(to, {recursive: true});
		expect(await pickNewFolder(path.join(from, own))).toBe(path.join(from, own));
		// The old one is gone: it follows the folder.
		rmSync(from, {recursive: true});
		expect(await pickNewFolder(path.join(from, own))).toBe(path.join(to, own));
		// A config outside the old folder, even one right beside it, stays.
		const beside = path.join(home, 'Moving', 'Old-copy', own);
		expect(await pickNewFolder(beside)).toBe(beside);
		expect(await pickNewFolder(path.join(home, 'elsewhere'))).toBe(path.join(home, 'elsewhere'));
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('never moves ~/.claude, nor to a path too long to keep', async () => {
		// The SoloCrew folder was the home folder, and the new one has a .claude of its own.
		const project = path.join(home, 'Project');
		mkdirSync(path.join(project, '.claude'), {recursive: true});
		const homeConfig = path.join(home, '.claude');
		expect((await moveFolder(home, project, homeConfig)).sprite?.claudeConfig).toBe(homeConfig);
		const deep = path.join(home, 'Short', 'd'.repeat(200), 'e'.repeat(200), 'f'.repeat(200), 'steward');
		const long = path.join(home, 'n'.repeat(200), 'o'.repeat(200));
		expect((await moveFolder(path.join(home, 'Short'), long, deep)).sprite?.claudeConfig).toBe(deep);
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('still opens settings when the folder can’t be created, so the user can pick another', async () => {
		const file = path.join(home, 'not-a-folder');
		writeFileSync(file, '');
		const unreachable = path.join(file, 'SoloCrew');
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: unreachable, claudeConfigs: [], sprite: null, agents: []});
		vi.mocked(makeRepository).mockClear();
		await expect(handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})).resolves.toMatchObject({
			workspace: unreachable,
			git: {state: 'failed', reason: 'The SoloCrew folder couldn’t be made (ENOTDIR)'},
		});
		expect(makeRepository).not.toHaveBeenCalled();
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('keeps the SoloCrew folder’s history in SoloCrew’s own folder, and says whether it does', async () => {
		vi.mocked(makeRepository).mockClear();
		const state = (await handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})) as SoloCrewState;
		expect(state.git).toEqual({state: 'repository'});
		expect(makeRepository).toHaveBeenCalledWith(WORKSPACE, soloCrewPaths().home);
		// Without git, every reading of the state tries again, as once git is installed.
		vi.mocked(makeRepository).mockResolvedValueOnce({state: 'missing'});
		await expect(handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})).resolves.toMatchObject({
			git: {state: 'missing'},
		});
		// A folder picked gets one as soon as it is.
		const picked = path.join(home, 'Picked', 'SoloCrew');
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [picked]});
		await handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true});
		expect(makeRepository).toHaveBeenLastCalledWith(picked, soloCrewPaths().home);
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('opens Apple’s installer for git when asked, and says why it couldn’t', async () => {
		vi.mocked(installGit).mockResolvedValueOnce();
		await expect(handlers.get(SOLOCREW_CHANNELS.installGit)?.({trusted: true})).resolves.toBeUndefined();
		vi.mocked(installGit).mockRejectedValueOnce(
			new Error('xcode-select: note: Command line tools are already installed.'),
		);
		await expect(handlers.get(SOLOCREW_CHANNELS.installGit)?.({trusted: true})).rejects.toThrow(
			'Command line tools are already installed',
		);
		expect(installGit).toHaveBeenCalledTimes(2);
	});

	it('offers the SoloCrew folder’s own config first, even before it exists, then ~/.claude, then the user’s', async () => {
		const {claudeConfigCandidates} = await import('@electron/main/SoloCrewIpc');
		const someone = path.join(home, 'someone');
		const own = path.join(WORKSPACE, 'harness', 'claude', 'steward');
		const added = path.join(home, 'work-config');
		const config = {workspace: WORKSPACE, claudeConfigs: [added, own], sprite: null, agents: []};
		expect(await claudeConfigCandidates(config, someone)).toEqual([own, added]);
		mkdirSync(path.join(someone, '.claude'), {recursive: true});
		expect(await claudeConfigCandidates(config, someone)).toEqual([own, path.join(someone, '.claude'), added]);
		expect(existsSync(own)).toBe(false);
		const recorded = path.join(home, 'Old', 'harness', 'claude', 'steward');
		const sprite = mergeSprite(null, {claudeConfig: recorded});
		expect(await claudeConfigCandidates({...config, sprite}, someone)).toEqual([
			own,
			path.join(someone, '.claude'),
			recorded,
			added,
		]);
	});

	it('keeps offering the config a recorded Steward uses after the SoloCrew folder moved away from it', async () => {
		const recorded = path.join(home, 'Old', 'harness', 'claude', 'steward');
		const sprite = mergeSprite(null, {claudeConfig: recorded});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite, agents: []});
		const state = (await handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})) as SoloCrewState;
		expect(state.claudeConfigs).toContain(recorded);
		vi.mocked(checkSprite).mockResolvedValueOnce({
			missing: [],
			loggedIn: true,
			subscription: 'max',
			pluginInstalled: true,
			loginCommand: 'claude auth login',
			lmStudio: false,
			providerChannelsBlockedBy: null,
		});
		await expect(handlers.get(SOLOCREW_CHANNELS.check)?.({trusted: true}, recorded)).resolves.toMatchObject({
			loggedIn: true,
			subscription: 'max',
		});
		await expect(
			handlers.get(SOLOCREW_CHANNELS.saveSprite)?.({trusted: true}, {claudeConfig: recorded, name: 'Steward'}),
		).resolves.toMatchObject({sprite: {claudeConfig: recorded}});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('refuses a Claude config the user was never offered', async () => {
		const check = handlers.get(SOLOCREW_CHANNELS.check);
		await expect(check?.({trusted: true}, '/etc')).rejects.toThrow('Unknown Claude config');
		const save = handlers.get(SOLOCREW_CHANNELS.saveSprite);
		await expect(save?.({trusted: true}, {claudeConfig: '/etc'})).rejects.toThrow('Invalid Steward update');
	});

	const CONFIG = path.join(home, 'claude-config');
	const API_URL = 'https://chat.example.com/api/v10';

	async function recordSprite(): Promise<void> {
		const paths = soloCrewPaths();
		const sprite = mergeSprite(null, {
			claudeConfig: CONFIG,
			applicationId: '1',
			botId: '2',
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			apiUrl: API_URL,
		});
		await writeSoloCrewConfig(paths, {
			workspace: path.join(home, 'SoloCrew'),
			claudeConfigs: [CONFIG],
			sprite,
			agents: [],
		});
		await writeSpriteEnv(paths.spriteStateDir, 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only', API_URL);
	}

	it('keeps a recorded bot with its account and server', async () => {
		await recordSprite();
		const save = handlers.get(SOLOCREW_CHANNELS.saveSprite);
		await expect(save?.({trusted: true}, {ownerId: '6'})).rejects.toThrow(/another account or on another server/);
		await expect(save?.({trusted: true}, {apiUrl: 'https://other.example.com/api/v10'})).rejects.toThrow(
			/another account or on another server/,
		);
		await expect(save?.({trusted: true}, {ownerId: '5', apiUrl: API_URL, ownerName: 'someone'})).resolves.toMatchObject(
			{
				sprite: {ownerId: '5', ownerName: 'someone', apiUrl: API_URL},
			},
		);
	});

	it('keeps an error thrown while starting until a start succeeds or the user stops', async () => {
		await recordSprite();
		const stopped: SoloCrewStatus = {
			state: 'stopped',
			problem: null,
			reason: null,
			lastLines: null,
			attachCommand: 'tmux attach -t solocrew:sprite',
			runningWithoutAsking: null,
			loginCommand: null,
		};
		vi.mocked(spriteStatus).mockResolvedValue(stopped);
		vi.mocked(startSprite).mockRejectedValueOnce(new Error("ENOENT: no such file or directory, open '/x/server.ts'"));
		const failure = {
			state: 'failed',
			problem: 'start-error',
			reason: "ENOENT: no such file or directory, open '/x/server.ts'",
		};
		await expect(handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true})).resolves.toMatchObject(failure);
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toMatchObject(failure);
		vi.mocked(stopSprite).mockResolvedValue(stopped);
		await handlers.get(SOLOCREW_CHANNELS.stop)?.({trusted: true});
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toEqual(stopped);
	});

	it('shows the latest start failure over an earlier window that failed', async () => {
		await recordSprite();
		const oldWindow: SoloCrewStatus = {
			state: 'failed',
			problem: null,
			reason: null,
			lastLines: 'claude exited',
			attachCommand: 'tmux attach -t solocrew:@3',
			runningWithoutAsking: null,
			loginCommand: null,
		};
		vi.mocked(spriteStatus).mockResolvedValue(oldWindow);
		const signIn = 'claude auth login';
		vi.mocked(startSprite).mockResolvedValueOnce({
			...oldWindow,
			problem: 'not-logged-in',
			lastLines: null,
			loginCommand: signIn,
		});
		await handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true});
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toEqual({
			...oldWindow,
			problem: 'not-logged-in',
			loginCommand: signIn,
		});
		await handlers.get(SOLOCREW_CHANNELS.stop)?.({trusted: true});
	});

	it('forgets the last start failure once the config moved with the folder', async () => {
		const from = path.join(home, 'Failing');
		const paths = soloCrewPaths();
		const sprite = mergeSprite(null, {
			claudeConfig: path.join(from, 'harness', 'claude', 'steward'),
			applicationId: '1',
			botId: '2',
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			apiUrl: API_URL,
		});
		await writeSoloCrewConfig(paths, {workspace: from, claudeConfigs: [], sprite, agents: []});
		await writeSpriteEnv(paths.spriteStateDir, 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only', API_URL);
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		vi.mocked(startSprite).mockResolvedValueOnce({
			...failedStatus,
			state: 'failed',
			problem: 'not-logged-in',
			loginCommand: 'claude auth login',
		});
		await handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true});
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toMatchObject({
			problem: 'not-logged-in',
		});
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [path.join(home, 'Fixed')]});
		await handlers.get(SOLOCREW_CHANNELS.chooseWorkspace)?.({trusted: true});
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toEqual(failedStatus);
		await writeSoloCrewConfig(paths, {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
	});

	it('forgets the last start failure once the Steward is saved again, which may have fixed it', async () => {
		await recordSprite();
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		const signIn = {state: 'failed', problem: 'not-logged-in', loginCommand: 'claude auth login'} as const;
		vi.mocked(startSprite).mockResolvedValueOnce({...failedStatus, ...signIn});
		await handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true});
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toMatchObject(signIn);
		await handlers.get(SOLOCREW_CHANNELS.saveSprite)?.({trusted: true}, {skipPermissions: true});
		await expect(handlers.get(SOLOCREW_CHANNELS.status)?.({trusted: true})).resolves.toEqual(failedStatus);
	});

	it('starts the Steward in the SoloCrew folder, with its state folder, config and window', async () => {
		await recordSprite();
		const running: SoloCrewStatus = {...failedStatus, state: 'running'};
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await expect(handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true})).resolves.toEqual(running);
		expect(startSprite).toHaveBeenLastCalledWith(
			{socket: null, session: 'solocrew'},
			expect.objectContaining({
				workspace: path.join(home, 'SoloCrew'),
				extraFolders: [],
				stateDir: soloCrewPaths().spriteStateDir,
				claudeConfig: CONFIG,
				// None of an agent's settings, so it keeps the effort its window inherits.
				provider: null,
				model: null,
				effort: null,
				instructions: '',
			}),
			STEWARD_WINDOW,
		);
	});

	it('hands the Steward’s start the keys its sources give, telling them it is this Mac’s', async () => {
		await recordSprite();
		const running: SoloCrewStatus = {...failedStatus, state: 'running'};
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true});
		// None until a source gives some: the start goes as it always has.
		expect(vi.mocked(startSprite).mock.lastCall?.[1]).not.toHaveProperty('keys');
		expect(keyStarts.at(-1)).toEqual({id: 'local', device: 'local', claudeConfig: CONFIG});
		startPairs = [{env: 'ANTHROPIC_AUTH_TOKEN', key: 'KIMI_API_KEY'}];
		try {
			vi.mocked(startSprite).mockResolvedValueOnce(running);
			await handlers.get(SOLOCREW_CHANNELS.start)?.({trusted: true});
			expect(vi.mocked(startSprite).mock.lastCall?.[1]).toMatchObject({keys: startPairs});
		} finally {
			startPairs = [];
		}
	});
});

describe('agents', () => {
	const ROOT = path.join(WORKSPACE, 'workspace');
	const OWN = path.join(WORKSPACE, 'harness', 'claude', 'steward');
	const MAIN = path.join(ROOT, 'scout');
	const NOTES = path.join(home, 'notes');
	const TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only';
	const SERVER = 'https://chat.example.com/api/v10';
	const TARGET = {socket: null, session: 'solocrew'};
	const running: SoloCrewStatus = {...failedStatus, state: 'running', runningWithoutAsking: true};
	const call = (channel: string, value?: unknown) => handlers.get(channel)?.({trusted: true}, value);
	const save = (value: unknown) => call(SOLOCREW_CHANNELS.saveAgent, value) as Promise<SoloCrewAgent>;
	const windowOf = (agent: SoloCrewAgentRecord) => ({
		name: agent.name,
		option: '@solocrew_agent',
		value: agent.id,
		target: '',
	});

	beforeEach(async () => {
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
		mkdirSync(MAIN, {recursive: true});
		mkdirSync(NOTES, {recursive: true});
	});

	it('creates an agent with an ID of its own and merges what a retried setup sends after it', async () => {
		const created = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN});
		expect(created).toMatchObject({
			name: 'Scout',
			harness: 'claude',
			maxSessions: null,
			device: 'local',
			claudeConfig: OWN,
			mainFolder: MAIN,
			extraFolders: [],
			applicationId: null,
			hasToken: false,
		});
		expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
		const bot = {applicationId: '1', botId: '2', ownerId: '5', ownerName: 'someone', apiUrl: SERVER};
		const withBot = await save({id: created.id, ...bot, token: TOKEN});
		expect(withBot).toEqual({...created, ...bot, hasToken: true});
		const withChannel = await save({id: created.id, guildId: '3', channelId: '4', extraFolders: [NOTES]});
		expect(withChannel).toEqual({...withBot, guildId: '3', channelId: '4', extraFolders: [NOTES]});
		// The token is in the agent's own state folder only.
		const stateDir = path.join(home, 'data', 'agents', created.id);
		expect(readFileSync(path.join(stateDir, '.env'), 'utf8')).toBe(
			`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${SERVER}\n`,
		);
		expect(statSync(stateDir).mode & 0o777).toBe(0o700);
		expect(statSync(path.join(stateDir, '.env')).mode & 0o777).toBe(0o600);
		expect(readFileSync(soloCrewPaths().configFile, 'utf8')).not.toContain(TOKEN);
		const second = await save({name: 'Ledger', claudeConfig: OWN, mainFolder: MAIN});
		expect(second.id).not.toBe(created.id);
		const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
		expect(state.agents).toEqual([withChannel, second]);
		expect(state.sprite).toBeNull();
	});

	it('keeps an agent’s bot with the account and server that made it', async () => {
		const {id} = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		// Until there is a bot, a setup may still go on under another account or server.
		await save({id, ownerId: '6', apiUrl: 'https://other.example.com/api/v10'});
		await save({id, ownerId: '5', apiUrl: SERVER, applicationId: '1', botId: '2'});
		await expect(save({id, ownerId: '6'})).rejects.toThrow(/another account or on another server/);
		await expect(save({id, apiUrl: 'https://other.example.com/api/v10'})).rejects.toThrow(
			/another account or on another server/,
		);
		await expect(save({id, ownerId: '5', ownerName: 'renamed'})).resolves.toMatchObject({ownerName: 'renamed'});
	});

	it('records an agent’s bot only with its owner and server, and its token only with its bot', async () => {
		const {id} = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN});
		const bot = {applicationId: '1', botId: '2', token: TOKEN};
		const alone = 'An agent’s bot needs its owner and server saved with it';
		await expect(save({id, ...bot})).rejects.toThrow(alone);
		await expect(save({id, ...bot, ownerId: '5'})).rejects.toThrow(alone);
		// A token alone isn't held to any server, so a later save could send it to another.
		await expect(save({id, token: TOKEN, ownerId: '5', apiUrl: SERVER})).rejects.toThrow(
			'An agent’s bot token needs its bot saved with it',
		);
		expect(existsSync(path.join(home, 'data', 'agents', id, '.env'))).toBe(false);
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).agents).toMatchObject([{botId: null}]);
		await expect(save({id, ...bot, ownerId: '5', apiUrl: SERVER})).resolves.toMatchObject({
			botId: '2',
			hasToken: true,
		});
	});

	it('takes another bot for an agent only with that bot’s token', async () => {
		const {id} = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		await save({id, applicationId: '1', botId: '2', token: TOKEN});
		const tokenless = 'An agent’s new bot needs its token saved with it';
		await expect(save({id, botId: '7'})).rejects.toThrow(tokenless);
		await expect(save({id, applicationId: '6', botId: '7'})).rejects.toThrow(tokenless);
		// Whatever else a setup sends, the same bot again included, needs no token.
		await expect(save({id, applicationId: '1', botId: '2', guildId: '3'})).resolves.toMatchObject({
			botId: '2',
			guildId: '3',
		});
		await expect(save({id, applicationId: '6', botId: '7', token: TOKEN})).resolves.toMatchObject({
			applicationId: '6',
			botId: '7',
			hasToken: true,
		});
	});

	it('refuses IDs it didn’t make, folders outside workspace/, missing extra folders and configs it never offered', async () => {
		const outside = path.join(home, 'outside');
		mkdirSync(outside, {recursive: true});
		symlinkSync(outside, path.join(ROOT, 'escape'));
		writeFileSync(path.join(ROOT, 'file'), '');
		const valid = {name: 'Scout', claudeConfig: OWN, mainFolder: MAIN};
		await expect(save({...valid, id: 'scout'})).rejects.toThrow('Invalid agent update');
		await expect(save({...valid, id: randomUUID()})).rejects.toThrow('Unknown agent');
		await expect(save({...valid, claudeConfig: '/etc'})).rejects.toThrow('Invalid agent update');
		await expect(save({...valid, mainFolder: 'workspace/scout'})).rejects.toThrow('Invalid agent update');
		for (const mainFolder of [outside, ROOT, WORKSPACE, path.join(ROOT, 'escape'), path.join(ROOT, 'file')]) {
			await expect(save({...valid, mainFolder})).rejects.toThrow(
				'The main folder must be a folder inside the SoloCrew folder’s workspace',
			);
		}
		await expect(save({...valid, extraFolders: ['notes']})).rejects.toThrow('Invalid agent update');
		const tooLong = [1, 2, 3, 4, 5].map((n) => `/${'x'.repeat(900)}${n}`);
		await expect(save({...valid, extraFolders: tooLong})).rejects.toThrow('The extra folders are too long together');
		await expect(save({...valid, extraFolders: [path.join(home, 'missing')]})).rejects.toThrow(
			'An extra folder isn’t there',
		);
		await expect(save({...valid, extraFolders: [path.join(ROOT, 'file')]})).rejects.toThrow(
			'An extra folder isn’t there',
		);
		await expect(save({...valid, harness: 'codex'})).rejects.toThrow('Invalid agent update');
		await expect(save({...valid, apiUrl: 'http://chat.example.com/api/v10'})).rejects.toThrow(
			'The server’s address must use https, or http on this Mac',
		);
		await expect(save({name: 'Scout', claudeConfig: OWN})).rejects.toThrow(
			'A new agent needs a name, a Claude config and a main folder',
		);
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).agents).toEqual([]);
		const byId = [
			SOLOCREW_CHANNELS.agentStatus,
			SOLOCREW_CHANNELS.startAgent,
			SOLOCREW_CHANNELS.stopAgent,
			SOLOCREW_CHANNELS.restartAgent,
		];
		for (const channel of byId) {
			await expect(call(channel, 'scout')).rejects.toThrow('Invalid agent');
			await expect(call(channel, randomUUID())).rejects.toThrow('Unknown agent');
		}
	});

	it('saves a main folder reached through a link as the folder inside workspace/ it leads to', async () => {
		const link = path.join(home, 'scout-link');
		symlinkSync(MAIN, link);
		await expect(save({name: 'Scout', claudeConfig: OWN, mainFolder: link})).resolves.toMatchObject({mainFolder: MAIN});
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).agents).toMatchObject([{mainFolder: MAIN}]);
	});

	it('keeps agents’ names apart, from each other and from the Steward’s window', async () => {
		const valid = {name: 'Scout', claudeConfig: OWN, mainFolder: MAIN};
		const taken = 'Another agent, or the Steward’s window, already has that name';
		await expect(save({...valid, name: 'steward'})).rejects.toThrow(taken);
		const scout = await save(valid);
		await expect(save(valid)).rejects.toThrow(taken);
		const ledger = await save({...valid, name: 'Ledger'});
		await expect(save({id: ledger.id, name: 'Scout'})).rejects.toThrow(taken);
		await expect(save({id: scout.id, name: 'Scout'})).resolves.toMatchObject({id: scout.id});
		await expect(save({...valid, name: 'Steward'})).resolves.toMatchObject({name: 'Steward'});
	});

	it('renames an agent only while its window is closed, as the window keeps its old name', async () => {
		const scout = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN});
		vi.mocked(spriteStatus).mockResolvedValueOnce(running);
		await expect(save({id: scout.id, name: 'Ledger'})).rejects.toThrow('Stop the agent before renaming it');
		expect(spriteStatus).toHaveBeenLastCalledWith(TARGET, windowOf(scout));
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).agents).toMatchObject([{name: 'Scout'}]);
		// claude has exited, but its window, and the old name, are still there.
		vi.mocked(spriteStatus).mockResolvedValueOnce({...failedStatus, state: 'failed'});
		await expect(save({id: scout.id, name: 'Ledger'})).rejects.toThrow('Stop the agent before renaming it');
		vi.mocked(spriteStatus).mockResolvedValueOnce(failedStatus);
		await expect(save({id: scout.id, name: 'Ledger'})).resolves.toMatchObject({name: 'Ledger'});
	});

	it('changes a running agent’s permission choice alone, which its next start uses', async () => {
		const scout = await readyAgent('Scout', MAIN);
		vi.mocked(spriteStatus).mockClear();
		await expect(save({id: scout.id, skipPermissions: true})).resolves.toEqual({...scout, skipPermissions: true});
		// Only a new name or bot waits for its window to close.
		expect(spriteStatus).not.toHaveBeenCalled();
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await call(SOLOCREW_CHANNELS.restartAgent, scout.id);
		// Saved without a chat mode, model or effort: no instructions, the config's model, max effort.
		expect(startSprite).toHaveBeenLastCalledWith(
			TARGET,
			expect.objectContaining({skipPermissions: true, model: null, effort: 'max', instructions: ''}),
			windowOf(scout),
		);
	});

	it('switches a text-channel agent between direct and thread', async () => {
		const scout = await readyAgent('Scout', MAIN);
		expect(scout).toMatchObject({channelId: '4', chatMode: 'direct'});
		await expect(save({id: scout.id, chatMode: 'thread'})).resolves.toMatchObject({chatMode: 'thread'});
		await expect(save({id: scout.id, chatMode: 'direct'})).resolves.toMatchObject({chatMode: 'direct'});
		await expect(save({id: scout.id, model: 'opus', effort: 'low'})).resolves.toMatchObject({
			model: 'opus',
			effort: 'low',
		});
		await expect(save({id: scout.id, model: null})).resolves.toMatchObject({model: null, effort: 'low'});
	});

	it('refuses Forum on the channel an agent has, and takes it with a new channel in the same save', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const refused = 'Switching to or from Forum needs a new channel';
		await expect(save({id: scout.id, chatMode: 'forum'})).rejects.toThrow(refused);
		await expect(save({id: scout.id, chatMode: 'forum', channelId: '4'})).rejects.toThrow(refused);
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).agents).toMatchObject([
			{chatMode: 'direct', channelId: '4'},
		]);
		await expect(save({id: scout.id, chatMode: 'forum', channelId: '40'})).resolves.toMatchObject({
			chatMode: 'forum',
			channelId: '40',
		});
		// Nor back to a text mode on the forum.
		await expect(save({id: scout.id, chatMode: 'thread'})).rejects.toThrow(refused);
		await expect(save({id: scout.id, effort: 'high'})).resolves.toMatchObject({chatMode: 'forum', effort: 'high'});
	});

	it('saves a model provider and a model that fit together, for a new agent and an edit alike', async () => {
		const valid = {name: 'Scout', claudeConfig: OWN, mainFolder: MAIN};
		const key = 'qwen/qwen3-coder-30b';
		const local = await save({...valid, provider: 'lmstudio', model: key});
		expect(local).toMatchObject({provider: 'lmstudio', model: key});
		await expect(save({...valid, name: 'Kimi', provider: 'kimi', model: 'opus'})).rejects.toThrow(
			'With Kimi, an agent’s model is one of k3.1-pro, or none for k3.1-pro',
		);
		await expect(save({...valid, name: 'Plain', model: 'k3.1-pro'})).rejects.toThrow(
			'On its Claude config’s own account, an agent’s model is one of opus, sonnet, haiku, fable, or none for the config’s own',
		);
		// A provider this build doesn't know, or a model no provider takes, isn't an update at all.
		await expect(save({...valid, name: 'Odd', provider: 'openrouter'})).rejects.toThrow('Invalid agent update');
		await expect(save({...valid, name: 'Odd', provider: 'lmstudio', model: 'has space'})).rejects.toThrow(
			'Invalid agent update',
		);
		// Omitting a field keeps it, null clears it, and what the record is left with fits.
		await expect(save({id: local.id, effort: 'low'})).resolves.toMatchObject({
			provider: 'lmstudio',
			model: key,
			effort: 'low',
		});
		await expect(save({id: local.id, provider: 'qwen'})).rejects.toThrow(
			'With Qwen, an agent’s model is one of qwen3.8-max[1m], qwen3.8-flash[1m], or none for qwen3.8-max[1m]',
		);
		await expect(save({id: local.id, provider: 'qwen', model: 'qwen3.8-flash[1m]'})).resolves.toMatchObject({
			provider: 'qwen',
			model: 'qwen3.8-flash[1m]',
		});
		await expect(save({id: local.id, model: key})).rejects.toThrow('With Qwen, an agent’s model is one of');
		await expect(save({id: local.id, provider: null})).rejects.toThrow('On its Claude config’s own account');
		await expect(save({id: local.id, provider: null, model: null})).resolves.toMatchObject({
			provider: null,
			model: null,
		});
		// LM Studio without a model yet saves: only its start needs one.
		await expect(save({id: local.id, provider: 'lmstudio'})).resolves.toMatchObject({
			provider: 'lmstudio',
			model: null,
		});
		expect((await readSoloCrewConfig(soloCrewPaths())).agents).toMatchObject([{provider: 'lmstudio', model: null}]);
		// Neither Steward has a provider.
		await expect(call(SOLOCREW_CHANNELS.saveSprite, {claudeConfig: OWN, provider: 'lmstudio'})).rejects.toThrow(
			'Invalid Steward update',
		);
	});

	it('keeps a provider this build doesn’t know, and a model that doesn’t fit, through an edit of other fields', async () => {
		const {id} = await readyAgent('Scout', MAIN);
		const written = await readSoloCrewConfig(soloCrewPaths());
		const record = (fields: Partial<SoloCrewAgentRecord>) =>
			writeSoloCrewConfig(soloCrewPaths(), {
				...written,
				agents: written.agents.map((agent) => ({...agent, ...fields})),
			});
		await record({provider: 'openrouter', model: 'some/model'});
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).agents).toMatchObject([
			{provider: 'openrouter', model: 'some/model'},
		]);
		await expect(save({id, effort: 'low'})).resolves.toMatchObject({
			provider: 'openrouter',
			model: 'some/model',
			effort: 'low',
		});
		await expect(save({id, provider: 'openrouter'})).rejects.toThrow('Invalid agent update');
		// On LM Studio with a model that is no LM Studio key: other fields save, and its start gets it as recorded,
		// which refuses it there (startSprite and startOnDevice).
		await record({provider: 'lmstudio', model: 'qwen3.8-max[1m]'});
		await expect(save({id, chatMode: 'thread'})).resolves.toMatchObject({
			chatMode: 'thread',
			provider: 'lmstudio',
			model: 'qwen3.8-max[1m]',
		});
		// As the form saves an edit: the model it shows sent back unchanged, with the other fields. Only a
		// model or provider that changes has to fit.
		await expect(save({id, effort: 'high', model: 'qwen3.8-max[1m]', provider: 'lmstudio'})).resolves.toMatchObject({
			effort: 'high',
			model: 'qwen3.8-max[1m]',
		});
		await expect(save({id, model: 'glm-5.3[1m]'})).rejects.toThrow('With LM Studio, an agent’s model is a model key');
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await call(SOLOCREW_CHANNELS.startAgent, id);
		expect(startSprite).toHaveBeenLastCalledWith(
			TARGET,
			expect.objectContaining({provider: 'lmstudio', model: 'qwen3.8-max[1m]'}),
			windowOf({...written.agents[0], id} as SoloCrewAgentRecord),
		);
	});

	it('says this Mac has no LM Studio while its lms isn’t there, and refuses a device that isn’t paired', async () => {
		await expect(call(SOLOCREW_CHANNELS.lmStudioModels, 'local')).resolves.toEqual({
			installed: false,
			models: [],
			reason: null,
		});
		await expect(call(SOLOCREW_CHANNELS.lmStudioModels, randomUUID())).rejects.toThrow('Unknown device');
		await expect(call(SOLOCREW_CHANNELS.lmStudioModels, 'studio')).rejects.toThrow('Invalid device');
	});

	it('lets an agent without a channel change its chat mode freely', async () => {
		const {id} = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, chatMode: 'forum'});
		await expect(save({id, chatMode: 'thread'})).resolves.toMatchObject({chatMode: 'thread', channelId: null});
		await expect(save({id, chatMode: 'forum'})).resolves.toMatchObject({chatMode: 'forum'});
		// Its first channel comes with whichever mode it has then.
		await expect(save({id, channelId: '4'})).resolves.toMatchObject({chatMode: 'forum', channelId: '4'});
	});

	it('starts, stops and restarts an agent in its own folders, with its state folder, window and settings', async () => {
		const agent = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, extraFolders: [NOTES], ownerId: '5'});
		await save({
			id: agent.id,
			apiUrl: SERVER,
			skipPermissions: true,
			chatMode: 'thread',
			model: 'sonnet',
			effort: 'high',
		});
		await save({id: agent.id, applicationId: '1', botId: '2', token: TOKEN, guildId: '3', channelId: '4'});
		const launched = {
			claudeConfig: OWN,
			workspace: MAIN,
			extraFolders: [NOTES],
			stateDir: path.join(home, 'data', 'agents', agent.id),
			paths: soloCrewPaths(),
			token: TOKEN,
			apiUrl: SERVER,
			ownerId: '5',
			channelId: '4',
			skipPermissions: true,
			provider: null,
			model: 'sonnet',
			effort: 'high',
			instructions: chatModeInstructions('thread', '4'),
			// What writes its config's instructions and skills right before its state file is prepared.
			applyConfig: expect.any(Function),
		};
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toEqual(running);
		expect(startSprite).toHaveBeenLastCalledWith(TARGET, launched, windowOf(agent));
		vi.mocked(spriteStatus).mockResolvedValueOnce(running);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, agent.id)).resolves.toEqual(running);
		expect(spriteStatus).toHaveBeenLastCalledWith(TARGET, windowOf(agent));
		vi.mocked(stopSprite).mockResolvedValueOnce(failedStatus);
		await expect(call(SOLOCREW_CHANNELS.stopAgent, agent.id)).resolves.toEqual(failedStatus);
		expect(stopSprite).toHaveBeenLastCalledWith(TARGET, windowOf(agent));
		const stops = vi.mocked(stopSprite).mock.calls.length;
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await expect(call(SOLOCREW_CHANNELS.restartAgent, agent.id)).resolves.toEqual(running);
		expect(vi.mocked(stopSprite).mock.calls.length).toBe(stops + 1);
		expect(startSprite).toHaveBeenLastCalledWith(TARGET, launched, windowOf(agent));
	});

	it('refuses to start an agent whose main folder is gone, rather than make it again empty', async () => {
		const gone = path.join(ROOT, 'gone');
		mkdirSync(gone, {recursive: true});
		const agent = await save({name: 'Scout', claudeConfig: OWN, mainFolder: gone, ownerId: '5', apiUrl: SERVER});
		await save({id: agent.id, applicationId: '1', botId: '2', token: TOKEN, guildId: '3', channelId: '4'});
		rmSync(gone, {recursive: true});
		const starts = vi.mocked(startSprite).mock.calls.length;
		await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toMatchObject({
			state: 'failed',
			problem: 'start-error',
			reason: `The main folder ${gone} isn’t there`,
		});
		expect(vi.mocked(startSprite).mock.calls.length).toBe(starts);
		expect(existsSync(gone)).toBe(false);
	});

	it('refuses to start an agent whose extra folders are too long together, as a move can make them', async () => {
		const id = randomUUID();
		const agent = mergeAgent(null, id, {
			name: 'Scout',
			claudeConfig: OWN,
			mainFolder: MAIN,
			extraFolders: [1, 2, 3, 4, 5].map((n) => `/${'x'.repeat(900)}${n}`),
			ownerId: '5',
			apiUrl: SERVER,
			channelId: '4',
		}) as SoloCrewAgentRecord;
		await writeSoloCrewConfig(soloCrewPaths(), {
			workspace: WORKSPACE,
			claudeConfigs: [],
			sprite: null,
			agents: [agent],
		});
		await writeSpriteEnv(path.join(home, 'data', 'agents', id), TOKEN, SERVER);
		const starts = vi.mocked(startSprite).mock.calls.length;
		await expect(call(SOLOCREW_CHANNELS.startAgent, id)).resolves.toMatchObject({
			state: 'failed',
			problem: 'start-error',
			reason: 'The extra folders are too long together to start the agent with',
		});
		expect(vi.mocked(startSprite).mock.calls.length).toBe(starts);
	});

	it('keeps why an agent couldn’t start apart from the Steward’s, with its own attach command', async () => {
		const agent = await save({name: 'Scout Bot', claudeConfig: OWN, mainFolder: MAIN});
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		const notSetUp = {state: 'failed', problem: 'not-set-up'};
		await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toMatchObject(notSetUp);
		expect(attachCommand).toHaveBeenLastCalledWith(TARGET, '');
		await expect(call(SOLOCREW_CHANNELS.agentStatus, agent.id)).resolves.toMatchObject(notSetUp);
		await expect(call(SOLOCREW_CHANNELS.status)).resolves.toEqual(failedStatus);
		await call(SOLOCREW_CHANNELS.stopAgent, agent.id);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, agent.id)).resolves.toEqual(failedStatus);
	});

	/** An agent with everything a start needs, its main folder made, and a bot of its own. */
	async function readyAgent(name: string, mainFolder: string, bot = '1'): Promise<SoloCrewAgent> {
		mkdirSync(mainFolder, {recursive: true});
		const {id} = await save({name, claudeConfig: OWN, mainFolder, ownerId: '5', apiUrl: SERVER});
		return save({id, applicationId: bot, botId: `${bot}2`, token: TOKEN, guildId: '3', channelId: '4'});
	}

	it('hands an agent’s start the keys its sources give, and fails one whose pair the rules refuse', async () => {
		const agent = await readyAgent('Scout', MAIN);
		startPairs = [{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'}];
		try {
			vi.mocked(startSprite).mockResolvedValueOnce(running);
			await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toEqual(running);
			expect(startSprite).toHaveBeenLastCalledWith(
				TARGET,
				expect.objectContaining({keys: startPairs}),
				windowOf(agent),
			);
			expect(keyStarts.at(-1)).toEqual({id: agent.id, device: 'local', claudeConfig: OWN});
			// The source's mistake, said without the pair; nothing is started.
			startPairs = [{env: 'GIT_DIR', key: 'SENTRY_TOKEN'}];
			const starts = vi.mocked(startSprite).mock.calls.length;
			await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toMatchObject({
				state: 'failed',
				problem: 'start-error',
				reason: 'A start’s keys name an environment variable, or a key, SoloCrew doesn’t hand on',
			});
			expect(vi.mocked(startSprite).mock.calls.length).toBe(starts);
		} finally {
			startPairs = [];
		}
	});

	it('forgets why an agent couldn’t start, and its sign-in command, once it gets another config', async () => {
		const other = path.join(home, 'other-claude');
		await writeSoloCrewConfig(soloCrewPaths(), {
			workspace: WORKSPACE,
			claudeConfigs: [other],
			sprite: null,
			agents: [],
		});
		const {id} = await readyAgent('Scout', MAIN);
		const signIn = {state: 'failed', problem: 'not-logged-in', loginCommand: 'claude auth login'} as const;
		vi.mocked(startSprite).mockResolvedValueOnce({...failedStatus, ...signIn});
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		await expect(call(SOLOCREW_CHANNELS.startAgent, id)).resolves.toMatchObject(signIn);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, id)).resolves.toMatchObject(signIn);
		await save({id, claudeConfig: other});
		await expect(call(SOLOCREW_CHANNELS.agentStatus, id)).resolves.toEqual(failedStatus);
	});

	it('answers an agent’s status and stop while another starts, and stops one only after its own start', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const ledger = await readyAgent('Ledger', path.join(ROOT, 'ledger'), '3');
		let finish: (status: SoloCrewStatus) => void = () => {};
		vi.mocked(startSprite).mockImplementationOnce(
			() =>
				new Promise<SoloCrewStatus>((resolve) => {
					finish = resolve;
				}),
		);
		const starting = call(SOLOCREW_CHANNELS.startAgent, scout.id);
		await vi.waitFor(() => expect(startSprite).toHaveBeenLastCalledWith(TARGET, expect.anything(), windowOf(scout)));
		// Scout's start, bun or the plugin install say, is still going: Ledger answers anyway.
		vi.mocked(spriteStatus).mockResolvedValueOnce(running);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, ledger.id)).resolves.toEqual(running);
		vi.mocked(stopSprite).mockResolvedValueOnce(failedStatus).mockResolvedValueOnce(failedStatus);
		await expect(call(SOLOCREW_CHANNELS.stopAgent, ledger.id)).resolves.toEqual(failedStatus);
		expect(stopSprite).toHaveBeenLastCalledWith(TARGET, windowOf(ledger));
		// Scout's own stop waits for its start, so the start can't open the window after the stop.
		const stopping = call(SOLOCREW_CHANNELS.stopAgent, scout.id);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(stopSprite).not.toHaveBeenCalledWith(TARGET, windowOf(scout));
		finish(running);
		await expect(starting).resolves.toEqual(running);
		await expect(stopping).resolves.toEqual(failedStatus);
		expect(stopSprite).toHaveBeenLastCalledWith(TARGET, windowOf(scout));
	});

	it('starts an agent only after a stop of it asked for first, so the latest request wins', async () => {
		const scout = await readyAgent('Scout', MAIN);
		let stopped: (status: SoloCrewStatus) => void = () => {};
		vi.mocked(stopSprite).mockImplementationOnce(
			() =>
				new Promise<SoloCrewStatus>((resolve) => {
					stopped = resolve;
				}),
		);
		const stopping = call(SOLOCREW_CHANNELS.stopAgent, scout.id);
		await vi.waitFor(() => expect(stopSprite).toHaveBeenLastCalledWith(TARGET, windowOf(scout)));
		// The stop is still looking for the window when a start of the same agent comes in.
		const starts = vi.mocked(startSprite).mock.calls.length;
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		const starting = call(SOLOCREW_CHANNELS.startAgent, scout.id);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(vi.mocked(startSprite).mock.calls.length).toBe(starts);
		stopped(failedStatus);
		await expect(stopping).resolves.toEqual(failedStatus);
		await expect(starting).resolves.toEqual(running);
		expect(vi.mocked(startSprite).mock.calls.length).toBe(starts + 1);
	});

	it('refuses to start an agent with a token saved for another bot', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const secret = 'abcdefghijklmnopqrstuvwxyz012345';
		await save({id: scout.id, token: `2.${secret}`});
		const starts = vi.mocked(startSprite).mock.calls.length;
		await expect(call(SOLOCREW_CHANNELS.startAgent, scout.id)).resolves.toMatchObject({
			state: 'failed',
			problem: 'start-error',
			reason: 'The agent’s saved bot token is for another bot',
		});
		expect(vi.mocked(startSprite).mock.calls.length).toBe(starts);
		await save({id: scout.id, token: `1.${secret}`});
		vi.mocked(startSprite).mockResolvedValueOnce(running);
		await expect(call(SOLOCREW_CHANNELS.startAgent, scout.id)).resolves.toEqual(running);
	});

	it('gives a bot to one agent only, never the Steward’s, on one server', async () => {
		const steward = mergeSprite(null, {
			claudeConfig: OWN,
			applicationId: '8',
			botId: '9',
			ownerId: '5',
			apiUrl: SERVER,
		});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: steward, agents: []});
		const taken = 'Another agent, or the Steward, already has that bot';
		const scout = await readyAgent('Scout', MAIN);
		const {id} = await save({name: 'Ledger', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		await expect(save({id, applicationId: '8', botId: '80', token: TOKEN})).rejects.toThrow(taken);
		await expect(save({id, applicationId: '7', botId: scout.botId, token: TOKEN})).rejects.toThrow(taken);
		await expect(save({id, applicationId: scout.applicationId, botId: '70', token: TOKEN})).rejects.toThrow(taken);
		// On another server the same IDs are another bot.
		await save({id, apiUrl: 'https://other.example.com/api/v10'});
		await expect(
			save({id, applicationId: scout.applicationId, botId: scout.botId, token: TOKEN}),
		).resolves.toMatchObject({botId: scout.botId});
	});

	it('still answers the state when an agent’s token file can’t be read, and says why when it starts', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const env = path.join(home, 'data', 'agents', scout.id, '.env');
		rmSync(env);
		mkdirSync(env);
		const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
		expect(state.agents).toMatchObject([{id: scout.id, hasToken: true}]);
		await expect(call(SOLOCREW_CHANNELS.startAgent, scout.id)).resolves.toMatchObject({
			state: 'failed',
			problem: 'start-error',
			reason: expect.stringContaining('EISDIR'),
		});
	});

	it('moves an agent’s config and folders along with the SoloCrew folder, but never one outside workspace/', async () => {
		const from = path.join(home, 'Agents', 'Old');
		const to = path.join(home, 'Agents', 'New');
		const agent = mergeAgent(null, randomUUID(), {
			name: 'Scout',
			claudeConfig: path.join(from, 'harness', 'claude', 'steward'),
			mainFolder: path.join(from, 'workspace', 'scout'),
			extraFolders: [path.join(from, 'workspace', 'shared'), path.join(from, 'Documents'), NOTES],
		}) as SoloCrewAgentRecord;
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: from, claudeConfigs: [], sprite: null, agents: [agent]});
		// The user moved the whole folder, so the new one has all of it.
		for (const folder of ['harness/claude/steward', 'workspace/scout', 'workspace/shared', 'Documents']) {
			mkdirSync(path.join(to, folder), {recursive: true});
		}
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [to]});
		const state = (await call(SOLOCREW_CHANNELS.chooseWorkspace)) as SoloCrewState;
		expect(state.agents).toEqual([
			{
				...agent,
				claudeConfig: path.join(to, 'harness', 'claude', 'steward'),
				mainFolder: path.join(to, 'workspace', 'scout'),
				extraFolders: [path.join(to, 'workspace', 'shared'), path.join(from, 'Documents'), NOTES],
				hasToken: false,
			},
		]);
	});

	it('moves an extra folder that is workspace/ itself along with the SoloCrew folder', async () => {
		const from = path.join(home, 'Whole', 'Old');
		const to = path.join(home, 'Whole', 'New');
		const agent = mergeAgent(null, randomUUID(), {
			name: 'Scout',
			claudeConfig: OWN,
			mainFolder: path.join(from, 'workspace', 'scout'),
			extraFolders: [path.join(from, 'workspace')],
		}) as SoloCrewAgentRecord;
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: from, claudeConfigs: [], sprite: null, agents: [agent]});
		// The user moved the whole folder, so only the new workspace/ is there.
		mkdirSync(path.join(to, 'workspace', 'scout'), {recursive: true});
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [to]});
		const state = (await call(SOLOCREW_CHANNELS.chooseWorkspace)) as SoloCrewState;
		expect(state.agents).toEqual([
			{
				...agent,
				mainFolder: path.join(to, 'workspace', 'scout'),
				extraFolders: [path.join(to, 'workspace')],
				hasToken: false,
			},
		]);
	});

	it('keeps an agent’s main folder where it was when its new place is a link out of the new workspace/', async () => {
		const from = path.join(home, 'Linked', 'Old');
		const to = path.join(home, 'Linked', 'New');
		const outside = path.join(home, 'Linked', 'outside');
		const mainFolder = path.join(from, 'workspace', 'scout');
		const agent = mergeAgent(null, randomUUID(), {name: 'Scout', claudeConfig: OWN, mainFolder}) as SoloCrewAgentRecord;
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: from, claudeConfigs: [], sprite: null, agents: [agent]});
		// Saving would refuse this link, so moving the SoloCrew folder must not adopt it either.
		mkdirSync(outside, {recursive: true});
		mkdirSync(path.join(to, 'workspace'), {recursive: true});
		symlinkSync(outside, path.join(to, 'workspace', 'scout'));
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [to]});
		const state = (await call(SOLOCREW_CHANNELS.chooseWorkspace)) as SoloCrewState;
		expect(state.workspace).toBe(to);
		expect(state.agents).toMatchObject([{mainFolder}]);
	});

	it('says whether saving takes a folder as a main folder: one inside workspace/ now', async () => {
		const isMainFolder = (value: unknown) => call(SOLOCREW_CHANNELS.isMainFolder, value);
		await expect(isMainFolder(MAIN)).resolves.toBe(true);
		const outside = path.join(home, 'outside-main');
		mkdirSync(outside, {recursive: true});
		await expect(isMainFolder(outside)).resolves.toBe(false);
		// A link out of workspace/ leads elsewhere, as saving judges it.
		symlinkSync(outside, path.join(ROOT, 'link-out'));
		await expect(isMainFolder(path.join(ROOT, 'link-out'))).resolves.toBe(false);
		// A main folder removed since it was saved is no longer one.
		const removed = path.join(ROOT, 'removed');
		mkdirSync(removed, {recursive: true});
		await save({name: 'Scout', claudeConfig: OWN, mainFolder: removed});
		rmSync(removed, {recursive: true});
		await expect(isMainFolder(removed)).resolves.toBe(false);
		await expect(save({name: 'Ledger', claudeConfig: OWN, mainFolder: removed})).rejects.toThrow(
			'The main folder must be a folder inside',
		);
		for (const value of [7, 'relative/path', null]) await expect(isMainFolder(value)).resolves.toBe(false);
	});

	it('takes back a folder createFolder made only while no agent has it and it is empty', async () => {
		mkdirSync(path.join(ROOT, 'Found'), {recursive: true});
		await call(SOLOCREW_CHANNELS.createFolder, 'Found');
		await call(SOLOCREW_CHANNELS.removeFolder, 'Found');
		expect(existsSync(path.join(ROOT, 'Found'))).toBe(true);
		const made = (await call(SOLOCREW_CHANNELS.createFolder, 'Made')) as string;
		await call(SOLOCREW_CHANNELS.removeFolder, 'Made');
		expect(existsSync(made)).toBe(false);
		const filled = (await call(SOLOCREW_CHANNELS.createFolder, 'Filled')) as string;
		writeFileSync(path.join(filled, 'notes.md'), 'kept');
		await call(SOLOCREW_CHANNELS.removeFolder, 'Filled');
		expect(existsSync(path.join(filled, 'notes.md'))).toBe(true);
		const used = (await call(SOLOCREW_CHANNELS.createFolder, 'Used')) as string;
		await save({name: 'Used', claudeConfig: OWN, mainFolder: used});
		await call(SOLOCREW_CHANNELS.removeFolder, 'Used');
		expect(existsSync(used)).toBe(true);
		await expect(call(SOLOCREW_CHANNELS.removeFolder, '../escape')).rejects.toThrow('Invalid folder name');
	});

	it('makes a typed path with its parents and takes back only the folders that made, the deepest first', async () => {
		const made = (await call(SOLOCREW_CHANNELS.createFolder, 'Typed/Notes')) as string;
		expect(made).toBe(path.join(ROOT, 'Typed', 'Notes'));
		expect(statSync(made).isDirectory()).toBe(true);
		await call(SOLOCREW_CHANNELS.removeFolder, 'Typed/Notes');
		expect(existsSync(path.join(ROOT, 'Typed'))).toBe(false);
		// With the outer one there, only the inner one is made, and only it goes.
		mkdirSync(path.join(ROOT, 'Typed'));
		await call(SOLOCREW_CHANNELS.createFolder, 'Typed/Notes');
		await call(SOLOCREW_CHANNELS.removeFolder, 'Typed/Notes');
		expect(existsSync(path.join(ROOT, 'Typed', 'Notes'))).toBe(false);
		expect(existsSync(path.join(ROOT, 'Typed'))).toBe(true);
		// One an agent took stays, with those above it.
		const inner = (await call(SOLOCREW_CHANNELS.createFolder, 'Taken/Inner')) as string;
		await save({name: 'Taker', claudeConfig: OWN, mainFolder: path.join(ROOT, 'Taken')});
		await call(SOLOCREW_CHANNELS.removeFolder, 'Taken/Inner');
		expect(existsSync(inner)).toBe(false);
		expect(existsSync(path.join(ROOT, 'Taken'))).toBe(true);
		// One with a file put in it since stays, with those above it.
		await call(SOLOCREW_CHANNELS.createFolder, 'Busy/Inner');
		writeFileSync(path.join(ROOT, 'Busy', 'Inner', 'note.md'), 'mine');
		await call(SOLOCREW_CHANNELS.removeFolder, 'Busy/Inner');
		expect(readFileSync(path.join(ROOT, 'Busy', 'Inner', 'note.md'), 'utf8')).toBe('mine');
		expect(existsSync(path.join(ROOT, 'Busy'))).toBe(true);
	});

	it('takes back the folders made themselves, past one already gone, and keeps one an agent names in any case', async () => {
		// A link changed since leads elsewhere: the folder made goes, never an empty one the link leads to now.
		mkdirSync(path.join(ROOT, 'real1'));
		mkdirSync(path.join(ROOT, 'real2', 'inner'), {recursive: true});
		symlinkSync(path.join(ROOT, 'real1'), path.join(ROOT, 'swap'));
		await expect(call(SOLOCREW_CHANNELS.createFolder, 'swap/inner')).resolves.toBe(path.join(ROOT, 'real1', 'inner'));
		rmSync(path.join(ROOT, 'swap'));
		symlinkSync(path.join(ROOT, 'real2'), path.join(ROOT, 'swap'));
		await call(SOLOCREW_CHANNELS.removeFolder, 'swap/inner');
		expect(existsSync(path.join(ROOT, 'real1', 'inner'))).toBe(false);
		expect(existsSync(path.join(ROOT, 'real2', 'inner'))).toBe(true);
		// An agent's main folder, made again in another case, is the same folder on the Mac's disk: it stays.
		mkdirSync(path.join(ROOT, 'Projects'));
		await save({name: 'Planner', claudeConfig: OWN, mainFolder: path.join(ROOT, 'Projects')});
		rmdirSync(path.join(ROOT, 'Projects'));
		await call(SOLOCREW_CHANNELS.createFolder, 'projects/Notes');
		await call(SOLOCREW_CHANNELS.removeFolder, 'projects/Notes');
		expect(existsSync(path.join(ROOT, 'projects', 'Notes'))).toBe(false);
		expect(existsSync(path.join(ROOT, 'projects'))).toBe(true);
		// So is an extra folder kept as typed, with a trailing /.
		mkdirSync(path.join(ROOT, 'Shelf'));
		await save({name: 'Shelver', claudeConfig: OWN, mainFolder: MAIN, extraFolders: [`${path.join(ROOT, 'Shelf')}/`]});
		rmdirSync(path.join(ROOT, 'Shelf'));
		await call(SOLOCREW_CHANNELS.createFolder, 'Shelf/Notes');
		await call(SOLOCREW_CHANNELS.removeFolder, 'Shelf/Notes');
		expect(existsSync(path.join(ROOT, 'Shelf', 'Notes'))).toBe(false);
		expect(existsSync(path.join(ROOT, 'Shelf'))).toBe(true);
		// One removed by hand since is skipped, and those above it still go.
		await call(SOLOCREW_CHANNELS.createFolder, 'Gone/Leaf');
		rmdirSync(path.join(ROOT, 'Gone', 'Leaf'));
		await call(SOLOCREW_CHANNELS.removeFolder, 'Gone/Leaf');
		expect(existsSync(path.join(ROOT, 'Gone'))).toBe(false);
	});

	it('refuses a typed path that isn’t one before anything is made, and one a link leads out of', async () => {
		const before = [readdirSync(WORKSPACE).sort(), readdirSync(ROOT).sort()];
		const nine = Array.from({length: 9}, (_, index) => `level${index}`).join('/');
		for (const name of ['../x', '/x', 'a//b', '.a/b', 'a/.b', 'a/../b', nine, 'a/', ' a/b']) {
			await expect(call(SOLOCREW_CHANNELS.createFolder, name)).rejects.toThrow('Invalid folder name');
		}
		expect([readdirSync(WORKSPACE).sort(), readdirSync(ROOT).sort()]).toEqual(before);
		await expect(call(SOLOCREW_CHANNELS.createFolder, nine.split('/').slice(1).join('/'))).resolves.toBe(
			path.join(ROOT, ...nine.split('/').slice(1)),
		);
		// mkdir follows a link in workspace/ that leads out; the folders it made there go again.
		const outside = path.join(home, 'typed-outside');
		mkdirSync(outside, {recursive: true});
		symlinkSync(outside, path.join(ROOT, 'typed-link'));
		await expect(call(SOLOCREW_CHANNELS.createFolder, 'typed-link/a/b')).rejects.toThrow('isn’t a folder inside it');
		expect(readdirSync(outside)).toEqual([]);
	});

	it('lists and makes folders under workspace/, and picks an extra folder anywhere', async () => {
		rmSync(ROOT, {recursive: true, force: true});
		await expect(call(SOLOCREW_CHANNELS.listFolders)).resolves.toEqual({root: ROOT, folders: [], truncated: false});
		await expect(call(SOLOCREW_CHANNELS.createFolder, 'Scout Bot')).resolves.toBe(path.join(ROOT, 'Scout Bot'));
		mkdirSync(path.join(ROOT, 'acme', 'ledger'), {recursive: true});
		await expect(call(SOLOCREW_CHANNELS.listFolders, 'LEDGER')).resolves.toEqual({
			root: ROOT,
			folders: ['acme/ledger'],
			truncated: false,
		});
		await expect(call(SOLOCREW_CHANNELS.listFolders, '')).resolves.toMatchObject({
			folders: ['Scout Bot', 'acme', 'acme/ledger'],
		});
		for (const filter of [7, {}, 'x'.repeat(1025)]) {
			await expect(call(SOLOCREW_CHANNELS.listFolders, filter)).rejects.toThrow('Invalid folder filter');
		}
		for (const name of ['../escape', '.', '..', '.hidden', '', ' padded', 7]) {
			await expect(call(SOLOCREW_CHANNELS.createFolder, name)).rejects.toThrow('Invalid folder name');
		}
		expect(existsSync(path.join(WORKSPACE, 'escape'))).toBe(false);
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: ['/Volumes/Shared/docs']});
		await expect(call(SOLOCREW_CHANNELS.chooseExtraFolder)).resolves.toBe('/Volumes/Shared/docs');
		expect(vi.mocked(dialog.showOpenDialog).mock.lastCall?.[0]).toMatchObject({defaultPath: ROOT});
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: true, filePaths: []});
		await expect(call(SOLOCREW_CHANNELS.chooseExtraFolder)).resolves.toBeNull();
	});

	it('says an agent is starting while its start waits its turn or runs, not why an earlier one failed', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const ledger = await readyAgent('Ledger', path.join(ROOT, 'ledger'), '3');
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		const signIn = {state: 'failed', problem: 'not-logged-in', loginCommand: 'claude auth login'} as const;
		vi.mocked(startSprite).mockResolvedValueOnce({...failedStatus, ...signIn});
		await expect(call(SOLOCREW_CHANNELS.startAgent, scout.id)).resolves.toMatchObject(signIn);
		// Ledger's first start holds the queue (bun, the plugin install), and Scout's waits behind it.
		const finish: Array<(status: SoloCrewStatus) => void> = [];
		let released = false;
		const held = () =>
			released ? Promise.resolve(running) : new Promise<SoloCrewStatus>((resolve) => finish.push(resolve));
		vi.mocked(startSprite).mockImplementationOnce(held).mockImplementationOnce(held);
		try {
			const ledgerStarting = call(SOLOCREW_CHANNELS.startAgent, ledger.id);
			await vi.waitFor(() => expect(finish).toHaveLength(1));
			const scoutStarting = call(SOLOCREW_CHANNELS.startAgent, scout.id);
			// A value that isn't an agent's ID is refused before it is counted, so it can't stand for the Steward's.
			await expect(call(SOLOCREW_CHANNELS.startAgent, '1')).rejects.toThrow('Invalid agent');
			// Not waiting for an answer, and no command, which would open another window.
			const starting = {state: 'starting', problem: null, loginCommand: null, lastLines: null, attachCommand: ''};
			// With the last lines of an earlier window that failed, which are old news too.
			vi.mocked(spriteStatus).mockResolvedValueOnce({...failedStatus, state: 'failed', lastLines: 'claude exited'});
			await expect(call(SOLOCREW_CHANNELS.agentStatus, scout.id)).resolves.toMatchObject(starting);
			finish[0](running);
			await expect(ledgerStarting).resolves.toEqual(running);
			await vi.waitFor(() => expect(finish).toHaveLength(2));
			// Scout's new window has its name before it is marked as Scout's.
			vi.mocked(spriteStatus).mockResolvedValueOnce({...failedStatus, problem: 'window-taken'});
			await expect(call(SOLOCREW_CHANNELS.agentStatus, scout.id)).resolves.toMatchObject(starting);
			finish[1](running);
			await expect(scoutStarting).resolves.toEqual(running);
			vi.mocked(spriteStatus).mockResolvedValueOnce(running);
			await expect(call(SOLOCREW_CHANNELS.agentStatus, scout.id)).resolves.toEqual(running);
		} finally {
			// A failed check must not leave a start holding the shared queue, or a held one queued, for
			// the tests after it.
			released = true;
			for (const resolve of finish) resolve(running);
			vi.mocked(startSprite).mockReset();
		}
	});

	it('forgets why an agent couldn’t start once it is saved again, which may have fixed it', async () => {
		const {id} = await readyAgent('Scout', MAIN);
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		vi.mocked(startSprite).mockResolvedValueOnce({...failedStatus, state: 'failed', problem: 'window-taken'});
		await call(SOLOCREW_CHANNELS.startAgent, id);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, id)).resolves.toMatchObject({problem: 'window-taken'});
		// Renamed away from a name another window has.
		await save({id, name: 'Ledger'});
		await expect(call(SOLOCREW_CHANNELS.agentStatus, id)).resolves.toEqual(failedStatus);
	});

	it('leaves no token behind when a new agent’s first save can’t be written, but keeps a recorded one’s', async () => {
		const agentsDir = path.join(home, 'data', 'agents');
		const folders = () => (existsSync(agentsDir) ? readdirSync(agentsDir) : []);
		const before = folders();
		const scout = {name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, applicationId: '1', botId: '2'};
		const bot = {...scout, ownerId: '5', apiUrl: SERVER, token: TOKEN};
		try {
			atomic.failConfig = 'before-writing';
			await expect(save(bot)).rejects.toThrow('ENOSPC');
			expect(folders()).toEqual(before);
			// config.json was replaced before the error, so the agent is recorded with its bot: its token stays.
			atomic.failConfig = 'after-writing';
			await expect(save(bot)).rejects.toThrow('ENOSPC');
		} finally {
			atomic.failConfig = null;
		}
		const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
		expect(state.agents).toMatchObject([{...scout, hasToken: true}]);
	});

	it('forgets why an agent couldn’t start once the SoloCrew folder changes, whether its config moves or not', async () => {
		// Only the old place has the config, so it stays where it is.
		mkdirSync(OWN, {recursive: true});
		const {id} = await readyAgent('Scout', MAIN);
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
		vi.mocked(startSprite).mockResolvedValueOnce({...failedStatus, state: 'failed', problem: 'window-taken'});
		await call(SOLOCREW_CHANNELS.startAgent, id);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, id)).resolves.toMatchObject({problem: 'window-taken'});
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [path.join(home, 'Moved')]});
		await call(SOLOCREW_CHANNELS.chooseWorkspace);
		await expect(call(SOLOCREW_CHANNELS.agentStatus, id)).resolves.toEqual(failedStatus);
	});

	it('compares an address URL can’t read as written, and never fails a save over it', async () => {
		// Accepted as an address, but its port is too large for a URL.
		const unreadable = 'https://chat.example.com:99999/api/v10';
		const bot = {applicationId: '8', botId: '82', ownerId: '5', apiUrl: unreadable};
		const steward = mergeSprite(null, {claudeConfig: OWN, ...bot});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: steward, agents: []});
		await expect(save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN})).resolves.toMatchObject({name: 'Scout'});
		await expect(readyAgent('Ledger', path.join(ROOT, 'ledger'), '8')).resolves.toMatchObject({applicationId: '8'});
	});

	it('keeps an agent’s bot and its token when a save giving it another can’t be written', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const env = path.join(home, 'data', 'agents', scout.id, '.env');
		const other = 'NjY2NjY2NjY2NjY2NjY2NjY2.GabcDE.another_token-for-tests';
		try {
			atomic.failConfig = 'before-writing';
			await expect(save({id: scout.id, applicationId: '6', botId: '62', token: other})).rejects.toThrow('ENOSPC');
		} finally {
			atomic.failConfig = null;
		}
		expect(readFileSync(env, 'utf8')).toContain(`SOLOCREW_BOT_TOKEN=${TOKEN}\n`);
		const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
		expect(state.agents).toMatchObject([{id: scout.id, applicationId: '1', botId: '12'}]);
	});

	it('keeps an agent’s token when a save changing one of its bot’s IDs can’t be written', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const env = path.join(home, 'data', 'agents', scout.id, '.env');
		const other = 'NjY2NjY2NjY2NjY2NjY2NjY2.GabcDE.another_token-for-tests';
		try {
			atomic.failConfig = 'before-writing';
			// The bot user ID it keeps is the same, so the record still names the old bot.
			await expect(save({id: scout.id, applicationId: '6', token: other})).rejects.toThrow('ENOSPC');
		} finally {
			atomic.failConfig = null;
		}
		expect(readFileSync(env, 'utf8')).toContain(`SOLOCREW_BOT_TOKEN=${TOKEN}\n`);
	});

	it('leaves no token for an agent that had none when the save giving it a bot can’t be written', async () => {
		const {id} = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		try {
			atomic.failConfig = 'before-writing';
			await expect(save({id, applicationId: '77', botId: '77', token: TOKEN})).rejects.toThrow('ENOSPC');
		} finally {
			atomic.failConfig = null;
		}
		expect(existsSync(path.join(home, 'data', 'agents', id, '.env'))).toBe(false);
		const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
		expect(state.agents).toMatchObject([{id, applicationId: null, hasToken: false}]);
	});

	it('knows one bot by either of its IDs, as a Fluxer bot’s user has its application’s ID', async () => {
		const {id} = await save({name: 'Scout', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		await save({id, applicationId: '77', token: TOKEN});
		const ledger = await save({name: 'Ledger', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		await expect(save({id: ledger.id, botId: '77', token: TOKEN})).rejects.toThrow(
			'Another agent, or the Steward, already has that bot',
		);
		// With only the bot's user ID recorded, its token is still held to that bot when it starts.
		const {id: solo} = await save({name: 'Solo', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		await save({id: solo, botId: '88', guildId: '3', channelId: '4', token: `99.${'x'.repeat(24)}`});
		await expect(call(SOLOCREW_CHANNELS.startAgent, solo)).resolves.toMatchObject({
			problem: 'start-error',
			reason: 'The agent’s saved bot token is for another bot',
		});
	});

	it('gives a running agent another bot only once it is stopped', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const other = 'NjY2NjY2NjY2NjY2NjY2NjY2.GabcDE.another_token-for-tests';
		vi.mocked(spriteStatus).mockResolvedValueOnce(running);
		await expect(save({id: scout.id, applicationId: '6', botId: '62', token: other})).rejects.toThrow(
			'Stop the agent before giving it another bot',
		);
		vi.mocked(spriteStatus).mockResolvedValueOnce(failedStatus);
		await expect(save({id: scout.id, applicationId: '6', botId: '62', token: other})).resolves.toMatchObject({
			applicationId: '6',
		});
	});

	it('gives the Steward the bot its setup makes without asking whether it runs', async () => {
		await call(SOLOCREW_CHANNELS.saveSprite, {claudeConfig: OWN, applicationId: '1', botId: '12'});
		vi.mocked(spriteStatus).mockClear();
		const other = {applicationId: '6', botId: '62', token: 'NjY2NjY2NjY2NjY2NjY2NjY2.GabcDE.another_token-for-tests'};
		await expect(call(SOLOCREW_CHANNELS.saveSprite, other)).resolves.toMatchObject({sprite: {applicationId: '6'}});
		// Its setup gives it another bot only when its token is gone, from a page with no Stop.
		expect(spriteStatus).not.toHaveBeenCalled();
	});

	it('keeps records an older build saved with one bot editable, but lets no other record take it', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const ledger = await readyAgent('Ledger', MAIN, '7');
		// An older build compared servers as written, so another spelling of the server let these share bot 1.
		const config = await readSoloCrewConfig(soloCrewPaths());
		const legacy = {applicationId: '1', botId: '12', apiUrl: 'https://CHAT.example.com:443/api/v9'};
		await writeSoloCrewConfig(soloCrewPaths(), {
			...config,
			sprite: {...mergeSprite(null, {claudeConfig: OWN}), ...legacy, ownerId: '5'},
			agents: config.agents.map((agent) => (agent.id === ledger.id ? {...agent, ...legacy} : agent)),
		} as SoloCrewConfig);
		await expect(save({id: ledger.id, skipPermissions: true})).resolves.toMatchObject({skipPermissions: true});
		await expect(save({id: scout.id, skipPermissions: true})).resolves.toMatchObject({skipPermissions: true});
		await expect(call(SOLOCREW_CHANNELS.saveSprite, {skipPermissions: true})).resolves.toMatchObject({
			sprite: {skipPermissions: true},
		});
		const {id} = await save({name: 'Solo', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
		await expect(save({id, applicationId: '1', botId: '12', token: TOKEN})).rejects.toThrow(
			'Another agent, or the Steward, already has that bot',
		);
	});

	it('keeps a token it can’t read rather than replace it with one it couldn’t take back', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const env = path.join(home, 'data', 'agents', scout.id, '.env');
		const other = 'NjY2NjY2NjY2NjY2NjY2NjY2.GabcDE.another_token-for-tests';
		chmodSync(env, 0o000);
		try {
			atomic.failConfig = 'before-writing';
			await expect(save({id: scout.id, applicationId: '6', botId: '62', token: other})).rejects.toThrow();
		} finally {
			atomic.failConfig = null;
			chmodSync(env, 0o600);
		}
		expect(readFileSync(env, 'utf8')).toContain(`SOLOCREW_BOT_TOKEN=${TOKEN}\n`);
	});

	it('puts an agent’s token back when writing the new one fails after replacing it', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const env = path.join(home, 'data', 'agents', scout.id, '.env');
		const other = 'NjY2NjY2NjY2NjY2NjY2NjY2.GabcDE.another_token-for-tests';
		try {
			atomic.failEnv = true;
			await expect(save({id: scout.id, applicationId: '6', botId: '62', token: other})).rejects.toThrow('EIO');
			// A new agent's token goes with its folder.
			const {id} = await save({name: 'Solo', claudeConfig: OWN, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER});
			await expect(save({id, applicationId: '8', botId: '8', token: other})).rejects.toThrow('EIO');
			expect(existsSync(path.join(home, 'data', 'agents', id, '.env'))).toBe(false);
		} finally {
			atomic.failEnv = false;
		}
		expect(readFileSync(env, 'utf8')).toContain(`SOLOCREW_BOT_TOKEN=${TOKEN}\n`);
	});

	it('refuses the Steward a bot an agent has on the same server', async () => {
		const scout = await readyAgent('Scout', MAIN);
		const steward = {claudeConfig: OWN, applicationId: scout.applicationId, botId: scout.botId, ownerId: '5'};
		await expect(call(SOLOCREW_CHANNELS.saveSprite, {...steward, apiUrl: SERVER})).rejects.toThrow(
			'An agent already has that bot',
		);
		// The same server spelled with its default port and a capital, or with another API version.
		for (const apiUrl of ['https://Chat.example.com:443/api/v10', 'https://chat.example.com/api/v9']) {
			await expect(call(SOLOCREW_CHANNELS.saveSprite, {...steward, apiUrl})).rejects.toThrow(
				'An agent already has that bot',
			);
		}
		// On another server the same IDs are another bot.
		const elsewhere = {...steward, apiUrl: 'https://other.example.com/api/v10'};
		await expect(call(SOLOCREW_CHANNELS.saveSprite, elsewhere)).resolves.toMatchObject({
			sprite: {botId: scout.botId},
		});
	});
	describe('through OpenAB', () => {
		const CODEX = path.join(WORKSPACE, 'harness', 'codex', 'builder');
		const AGY = path.join(WORKSPACE, 'harness', 'antigravity', 'reader');
		const own = {name: 'Scout', harness: 'codex', claudeConfig: CODEX, mainFolder: MAIN, ownerId: '5', apiUrl: SERVER};
		const openAbOwner = (agent: SoloCrewAgentRecord) => ({
			...windowOf(agent),
			openab: path.join(home, 'tools', 'openab', 'current', 'openab'),
		});
		const arch = Object.getOwnPropertyDescriptor(process, 'arch');
		const onChip = (value: string) => Object.defineProperty(process, 'arch', {value, configurable: true});

		beforeEach(() => {
			mkdirSync(CODEX, {recursive: true});
			mkdirSync(AGY, {recursive: true});
			onChip('arm64');
		});
		afterEach(() => {
			// The configs tests after these list what the SoloCrew folder and the home have.
			for (const platform of ['codex', 'antigravity', 'grok'])
				rmSync(path.join(WORKSPACE, 'harness', platform), {recursive: true, force: true});
			rmSync(path.join(home, '.codex'), {recursive: true, force: true});
		});
		afterAll(() => {
			if (arch) Object.defineProperty(process, 'arch', arch);
		});

		it('saves one with a config of its harness the app manages here, its range, no model and never asking', async () => {
			const agent = await save({...own, model: 'opus', skipPermissions: false});
			expect(agent).toMatchObject({
				harness: 'codex',
				claudeConfig: CODEX,
				maxSessions: 3,
				model: null,
				skipPermissions: true,
			});
			await expect(save({id: agent.id, maxSessions: 5})).resolves.toMatchObject({maxSessions: 5});
			await expect(save({id: agent.id, maxSessions: 6})).rejects.toThrow('1 to 5 conversations');
			await expect(save({id: agent.id, maxSessions: 1.5})).rejects.toThrow('Invalid agent update');
			await expect(save({id: agent.id, extraFolders: [NOTES]})).rejects.toThrow('no extra folders');
			await expect(save({id: agent.id, skipPermissions: false})).resolves.toMatchObject({skipPermissions: true});
			// A model provider and a model are Claude Code's: saved as none, even ones that don't fit each other.
			await expect(save({id: agent.id, provider: 'kimi', model: 'opus'})).resolves.toMatchObject({
				provider: null,
				model: null,
			});
			// A Claude config, or the platform's own folder, isn't one of its.
			await expect(save({...own, claudeConfig: OWN})).rejects.toThrow('Invalid agent update');
			mkdirSync(path.join(home, '.codex'), {recursive: true});
			await expect(save({...own, claudeConfig: path.join(home, '.codex')})).rejects.toThrow('Invalid agent update');
			// Another harness comes with a config of its own, and its own conversations at once.
			await expect(save({id: agent.id, harness: 'antigravity'})).rejects.toThrow('needs its config');
			await expect(save({id: agent.id, harness: 'antigravity', claudeConfig: CODEX})).rejects.toThrow(
				'Invalid agent update',
			);
			await expect(save({id: agent.id, harness: 'antigravity', claudeConfig: AGY})).resolves.toMatchObject({
				harness: 'antigravity',
				maxSessions: 1,
			});
			await expect(save({id: agent.id, maxSessions: 3})).rejects.toThrow('1 to 2 conversations');
			// Back with Claude Code, it asks before acting again and runs no number of conversations.
			mkdirSync(OWN, {recursive: true});
			await expect(save({id: agent.id, harness: 'claude', claudeConfig: OWN})).resolves.toMatchObject({
				harness: 'claude',
				maxSessions: null,
				skipPermissions: false,
			});
			await expect(save({id: agent.id, maxSessions: 2})).rejects.toThrow('A Claude Code agent has no number');
		});

		it('keeps what it runs with once its channel is made', async () => {
			const agent = await save({...own, applicationId: '1', botId: '2', token: TOKEN, guildId: '3', channelId: '4'});
			await expect(save({id: agent.id, harness: 'antigravity', claudeConfig: AGY})).rejects.toThrow(
				'keeps what it runs with once its channel is made',
			);
		});

		it('refuses one on another chip, or on a server OpenAB doesn’t take', async () => {
			await expect(save({...own, apiUrl: 'https://chat.example.com/fluxer/api/v10'})).rejects.toThrow('/api/v<n>');
			onChip('x64');
			await expect(save(own)).rejects.toThrow('Apple silicon');
			expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).openAbHere).toBe(false);
			onChip('arm64');
			expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).openAbHere).toBe(true);
		});

		it('offers no config of its as a Claude one', async () => {
			await save(own);
			const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
			expect(state.claudeConfigs).not.toContain(CODEX);
		});

		it('starts, reads and stops it with OpenAB, in its window marked as the agent’s', async () => {
			const agent = await save({...own, chatMode: 'thread', maxSessions: 2});
			await save({id: agent.id, applicationId: '1', botId: '2', token: TOKEN, guildId: '3', channelId: '4'});
			vi.mocked(startOpenAb).mockResolvedValueOnce(running);
			await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toEqual(running);
			expect(startOpenAb).toHaveBeenLastCalledWith(
				TARGET,
				expect.objectContaining({
					harness: 'codex',
					maxSessions: 2,
					chatMode: 'thread',
					claudeConfig: CODEX,
					workspace: MAIN,
					stateDir: path.join(home, 'data', 'agents', agent.id),
					token: TOKEN,
					ownerId: '5',
					channelId: '4',
					apiUrl: SERVER,
				}),
				openAbOwner(agent),
			);
			expect(startSprite).not.toHaveBeenCalledWith(TARGET, expect.anything(), openAbOwner(agent));
			vi.mocked(spriteStatus).mockResolvedValueOnce(running);
			await call(SOLOCREW_CHANNELS.agentStatus, agent.id);
			expect(spriteStatus).toHaveBeenLastCalledWith(TARGET, openAbOwner(agent));
			vi.mocked(stopOpenAb).mockResolvedValueOnce(failedStatus);
			await expect(call(SOLOCREW_CHANNELS.stopAgent, agent.id)).resolves.toEqual(failedStatus);
			expect(stopOpenAb).toHaveBeenLastCalledWith(TARGET, openAbOwner(agent));
		});

		it('refuses to start one a later build put on a device', async () => {
			const agent = await save({...own, applicationId: '1', botId: '2', token: TOKEN, guildId: '3', channelId: '4'});
			const config = await readSoloCrewConfig(soloCrewPaths());
			const studio: SoloCrewDeviceRecord = {
				id: randomUUID(),
				name: 'studio',
				address: 'studio.example',
				user: 'someone',
				hostKey: `SHA256:${'A'.repeat(43)}`,
				pairedAt: '2026-12-01T00:00:00.000Z',
			};
			const agents = config.agents.map((each) => ({...each, device: studio.id}));
			await writeSoloCrewConfig(soloCrewPaths(), {...config, devices: [studio], agents});
			await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toMatchObject({
				state: 'failed',
				problem: 'start-error',
				reason: expect.stringContaining('on this Mac only'),
			});
			expect(startOpenAb).not.toHaveBeenCalledWith(TARGET, expect.anything(), openAbOwner(agent));
		});

		it('refuses to start one whose config is no longer one the app manages', async () => {
			const agent = await save({...own, applicationId: '1', botId: '2', token: TOKEN, guildId: '3', channelId: '4'});
			// A move of the SoloCrew folder can follow it to a link there that leads to the platform's own
			// folder; afterEach removes both.
			const elsewhere = path.join(home, '.codex');
			mkdirSync(elsewhere, {recursive: true});
			rmSync(CODEX, {recursive: true, force: true});
			symlinkSync(elsewhere, CODEX);
			await expect(call(SOLOCREW_CHANNELS.startAgent, agent.id)).resolves.toMatchObject({
				state: 'failed',
				problem: 'start-error',
				reason: expect.stringContaining('isn’t one the app manages'),
			});
			expect(startOpenAb).not.toHaveBeenCalledWith(TARGET, expect.anything(), openAbOwner(agent));
		});
	});
});

describe('Stewards on devices', () => {
	const ROOT = path.join(WORKSPACE, 'workspace');
	const OWN = path.join(WORKSPACE, 'harness', 'claude', 'steward');
	const TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only';
	const SERVER = 'https://chat.example.com/api/v10';
	// The device's own config, as it offers it.
	const THERE = '/Users/someone/SoloCrew/harness/claude/steward';
	const device = (name: string): SoloCrewDeviceRecord => ({
		id: randomUUID(),
		name,
		address: `${name}.tailnet.example`,
		user: 'someone',
		hostKey: `SHA256:${'A'.repeat(43)}`,
		pairedAt: '2026-12-01T00:00:00.000Z',
	});
	const STUDIO = device('studio');
	const MINI = device('mini');
	const stopped: SoloCrewStatus = {...failedStatus, attachCommand: ''};
	const running: SoloCrewStatus = {...stopped, state: 'running', runningWithoutAsking: false};
	const unreachable: SoloCrewStatus = {...stopped, state: 'unreachable', problem: 'device-unreachable'};
	const call = (channel: string, value?: unknown) => handlers.get(channel)?.({trusted: true}, value);
	const save = (value: unknown) => call(SOLOCREW_CHANNELS.saveDeviceSteward, value) as Promise<SoloCrewDeviceSteward>;
	const windowOf = (record: {readonly id: string; readonly name: string}) => ({
		name: record.name,
		option: '@solocrew_agent',
		value: record.id,
		target: '',
	});

	/** A Steward on `on` as its setup leaves it: its bot and token, crew and channel saved. */
	async function readySteward(on = STUDIO, name = `${on.name}-steward`, bot = '7'): Promise<SoloCrewDeviceSteward> {
		const {id} = await save({device: on.id, name, claudeConfig: THERE, ownerId: '5', apiUrl: SERVER});
		return save({id, applicationId: bot, botId: `${bot}2`, token: TOKEN, guildId: '3', channelId: '4'});
	}

	beforeEach(async () => {
		const paths = soloCrewPaths();
		await writeSoloCrewConfig(paths, {
			workspace: WORKSPACE,
			claudeConfigs: [],
			sprite: null,
			agents: [],
			devices: [STUDIO, MINI],
		});
		vi.mocked(deviceClaudeConfigs).mockReset().mockResolvedValue([THERE]);
		vi.mocked(deviceAgentStatus).mockReset().mockResolvedValue(stopped);
		vi.mocked(holdOnDevice).mockReset().mockResolvedValue(true);
		vi.mocked(restoreOnDevice).mockReset().mockResolvedValue();
		vi.mocked(startOnDevice).mockReset().mockResolvedValue(running);
		vi.mocked(stopOnDevice).mockReset().mockResolvedValue(stopped);
		vi.mocked(spriteStatus).mockResolvedValue(failedStatus);
	});

	it('tells the code that adds a start’s keys which device the Steward runs on, and with none copies nothing', async () => {
		const steward = await readySteward();
		await expect(call(SOLOCREW_CHANNELS.startDeviceSteward, steward.id)).resolves.toEqual(running);
		expect(keyStarts.at(-1)).toEqual({id: steward.id, device: STUDIO.id, claudeConfig: THERE});
		expect(vi.mocked(startOnDevice).mock.lastCall?.[4]).not.toHaveProperty('keys');
	});

	it('copies a start’s keys to its device in turn with a key being removed, so the removal comes after', async () => {
		const steward = await readySteward();
		startPairs = [{env: 'EXAMPLE_TOKEN', key: 'EXAMPLE_KEY'}];
		try {
			await expect(call(SOLOCREW_CHANNELS.startDeviceSteward, steward.id)).resolves.toEqual(running);
		} finally {
			startPairs = [];
		}
		// The copy the start makes there once its checks pass, still going when the key is removed.
		const copyKeys = vi.mocked(startOnDevice).mock.lastCall?.[4].copyKeys;
		let copied: () => void = () => {};
		vi.mocked(copyKeysTo)
			.mockReset()
			.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						copied = resolve;
					}),
			);
		vi.mocked(removeKeyOnDevice)
			.mockReset()
			.mockImplementation(async (_tools, _paths, on) => ({device: on.id, outcome: 'removed', reason: null}));
		try {
			const copying = copyKeys?.();
			await vi.waitFor(() =>
				expect(copyKeysTo).toHaveBeenCalledWith(expect.anything(), expect.anything(), STUDIO, ['EXAMPLE_KEY']),
			);
			const removing = call(SOLOCREW_CHANNELS.removeKey, 'EXAMPLE_KEY');
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(removeKeyOnDevice).not.toHaveBeenCalled();
			copied();
			await copying;
			await expect(removing).resolves.toEqual([
				{device: 'local', outcome: 'removed', reason: null},
				{device: STUDIO.id, outcome: 'removed', reason: null},
				{device: MINI.id, outcome: 'removed', reason: null},
			]);
		} finally {
			// A copy still held must not keep the keys' turn from the tests after it.
			copied();
		}
	});

	it('removes a key from the paired Macs even when this Mac can’t, and answers failed for this Mac', async () => {
		// A folder by the key's name, which removing a key refuses on any platform, as macOS's immutable flag does.
		const folder = path.join(soloCrewPaths().keysDir, 'EXAMPLE_KEY');
		mkdirSync(folder, {recursive: true});
		vi.mocked(removeKeyOnDevice)
			.mockReset()
			.mockImplementation(async (_tools, _paths, on) => ({device: on.id, outcome: 'removed', reason: null}));
		try {
			await expect(call(SOLOCREW_CHANNELS.removeKey, 'EXAMPLE_KEY')).resolves.toEqual([
				{device: 'local', outcome: 'failed', reason: expect.stringContaining('EISDIR')},
				{device: STUDIO.id, outcome: 'removed', reason: null},
				{device: MINI.id, outcome: 'removed', reason: null},
			]);
		} finally {
			rmSync(folder, {recursive: true, force: true});
		}
	});

	it('makes a paired device’s SoloCrew folder’s history when asked, and says whether it is there', async () => {
		vi.mocked(repositoryOnDevice).mockReset().mockResolvedValueOnce({state: 'missing'});
		await expect(call(SOLOCREW_CHANNELS.deviceGit, STUDIO.id)).resolves.toEqual({state: 'missing'});
		expect(vi.mocked(repositoryOnDevice).mock.calls.map((args) => args[2])).toEqual([STUDIO]);
		await expect(call(SOLOCREW_CHANNELS.deviceGit, randomUUID())).rejects.toThrow('Unknown device');
		await expect(call(SOLOCREW_CHANNELS.deviceGit, 'local')).rejects.toThrow('Invalid device');
		expect(repositoryOnDevice).toHaveBeenCalledTimes(1);
	});

	it('adds one Steward per paired device, with a Claude config that device offers, and keeps it there', async () => {
		const paths = soloCrewPaths();
		const first = {device: STUDIO.id, name: 'studio-steward', claudeConfig: THERE};
		const saved = await save(first);
		expect(saved).toEqual({
			...first,
			id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
			applicationId: null,
			botId: null,
			guildId: null,
			channelId: null,
			ownerId: null,
			ownerName: null,
			apiUrl: null,
			skipPermissions: false,
			hasToken: false,
		});
		// The configs that device offers, asked over SSH before the save's turn.
		expect(deviceClaudeConfigs).toHaveBeenLastCalledWith(expect.anything(), paths, STUDIO, []);
		const refused: Array<[unknown, string]> = [
			[{...first, name: 'studio-steward-2'}, 'That device has a Steward already'],
			[{...first, device: randomUUID()}, 'Unknown device'],
			[{...first, device: 'studio'}, 'Invalid device'],
			[{...first, device: 'local'}, 'Invalid Steward update'],
			[{device: MINI.id, name: 'mini-steward', claudeConfig: '/Users/someone/elsewhere'}, 'Invalid Steward update'],
			[{device: MINI.id, name: 'mini-steward'}, 'A new Steward needs its device, a name and a Claude config'],
			[{id: saved.id, device: MINI.id}, 'A Steward stays on the device it was added on'],
			[{id: randomUUID(), skipPermissions: true}, 'Unknown Steward'],
			[{id: 'studio', skipPermissions: true}, 'Invalid Steward update'],
			[{id: saved.id, mainFolder: path.join(ROOT, 'scout')}, 'Invalid Steward update'],
		];
		for (const [value, why] of refused) await expect(save(value)).rejects.toThrow(why);
		// A retried setup may send its device again.
		await expect(save({...first, id: saved.id, ownerId: '5'})).resolves.toMatchObject({ownerId: '5'});
		// Not an agent: listed apart from them. Its device keeps offering the config it uses.
		const state = (await call(SOLOCREW_CHANNELS.state)) as SoloCrewState;
		expect(state.agents).toEqual([]);
		expect(state.stewards).toEqual([{...saved, ownerId: '5'}]);
		expect(state.resident).toBeNull();
		await call(SOLOCREW_CHANNELS.deviceClaudeConfigs, STUDIO.id);
		expect(deviceClaudeConfigs).toHaveBeenLastCalledWith(expect.anything(), paths, STUDIO, [THERE]);
	});

	it('holds its bot to its owner and server, and its token to its bot, as an agent’s', async () => {
		const {id} = await save({device: STUDIO.id, name: 'studio-steward', claudeConfig: THERE});
		const bot = {applicationId: '7', botId: '72', token: TOKEN};
		await expect(save({id, ...bot})).rejects.toThrow('A Steward’s bot needs its owner and server saved with it');
		await expect(save({id, token: TOKEN, ownerId: '5', apiUrl: SERVER})).rejects.toThrow(
			'A Steward’s bot token needs its bot saved with it',
		);
		await expect(save({id, ...bot, ownerId: '5', apiUrl: 'http://localhost:8088/api/v1'})).rejects.toThrow(
			'The Steward’s server runs on this Mac, which its device can’t reach',
		);
		await expect(save({id, ...bot, ownerId: '5', apiUrl: SERVER})).resolves.toMatchObject({
			botId: '72',
			hasToken: true,
		});
		// The token is in its own state folder here, which each start sends to the device.
		const stateDir = path.join(home, 'data', 'agents', id);
		expect(readFileSync(path.join(stateDir, '.env'), 'utf8')).toBe(
			`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${SERVER}\n`,
		);
		expect(statSync(path.join(stateDir, '.env')).mode & 0o777).toBe(0o600);
		expect(readFileSync(soloCrewPaths().configFile, 'utf8')).not.toContain(TOKEN);
		await expect(save({id, ownerId: '6'})).rejects.toThrow(
			'This Steward was set up by another account or on another server',
		);
		await expect(save({id, apiUrl: 'https://other.example.com/api/v10'})).rejects.toThrow(/another account/);
		await expect(save({id, applicationId: '8', botId: '82'})).rejects.toThrow(
			'A Steward’s new bot needs its token saved with it',
		);
		await expect(save({id, guildId: '3', channelId: '4', ownerName: 'someone'})).resolves.toMatchObject({
			channelId: '4',
			ownerName: 'someone',
		});
	});

	it('records its first channel only while its device is paired, as an agent’s', async () => {
		const paths = soloCrewPaths();
		const {id} = await save({
			device: STUDIO.id,
			name: 'studio-steward',
			claudeConfig: THERE,
			ownerId: '5',
			apiUrl: SERVER,
		});
		await save({id, applicationId: '7', botId: '72', token: TOKEN, guildId: '3'});
		// Its device removed during its setup: this Mac can't start it there any more.
		const config = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {...config, devices: [MINI]});
		await expect(save({id, channelId: '4'})).rejects.toThrow('Unknown device');
		// Its other settings still save.
		await expect(save({id, ownerName: 'someone'})).resolves.toMatchObject({channelId: null, ownerName: 'someone'});
	});

	it('never shares a bot with an agent, this Mac’s Steward or another Steward on a device, on one server', async () => {
		const paths = soloCrewPaths();
		const main = path.join(ROOT, 'scout');
		mkdirSync(main, {recursive: true});
		const sprite = mergeSprite(null, {
			claudeConfig: OWN,
			applicationId: '8',
			botId: '82',
			ownerId: '5',
			apiUrl: SERVER,
		});
		const scout = mergeAgent(null, randomUUID(), {
			name: 'Scout',
			claudeConfig: OWN,
			mainFolder: main,
			applicationId: '1',
			botId: '12',
			ownerId: '5',
			apiUrl: SERVER,
		}) as SoloCrewAgentRecord;
		await writeSoloCrewConfig(paths, {
			workspace: WORKSPACE,
			claudeConfigs: [],
			sprite,
			agents: [scout],
			devices: [STUDIO, MINI],
		});
		const studio = await readySteward(STUDIO, 'studio-steward', '7');
		const {id} = await save({device: MINI.id, name: 'mini-steward', claudeConfig: THERE, ownerId: '5', apiUrl: SERVER});
		const taken = 'An agent, or another Steward, already has that bot';
		// This Mac's Steward's, an agent's and another device Steward's, by either of its IDs.
		await expect(save({id, applicationId: '8', botId: '80', token: TOKEN})).rejects.toThrow(taken);
		await expect(save({id, applicationId: '9', botId: '12', token: TOKEN})).rejects.toThrow(taken);
		await expect(save({id, applicationId: '72', botId: '9', token: TOKEN})).rejects.toThrow(taken);
		// On another server the same IDs are another bot.
		await save({id, apiUrl: 'https://other.example.com/api/v10'});
		await expect(save({id, applicationId: '7', botId: '72', token: TOKEN})).resolves.toMatchObject({botId: '72'});
		// Nor does an agent, or this Mac's Steward, take a device Steward's bot.
		const ledger = (await call(SOLOCREW_CHANNELS.saveAgent, {
			name: 'Ledger',
			claudeConfig: OWN,
			mainFolder: main,
			ownerId: '5',
			apiUrl: SERVER,
		})) as SoloCrewAgent;
		await expect(
			call(SOLOCREW_CHANNELS.saveAgent, {id: ledger.id, applicationId: '7', botId: '70', token: TOKEN}),
		).rejects.toThrow('Another agent, or the Steward, already has that bot');
		await expect(
			call(SOLOCREW_CHANNELS.saveSprite, {applicationId: studio.applicationId, botId: studio.botId}),
		).rejects.toThrow('A Steward on a device already has that bot');
	});

	it('keeps names apart across agents and Stewards on devices, ignoring case and Unicode form', async () => {
		const main = path.join(ROOT, 'scout');
		mkdirSync(main, {recursive: true});
		const agent = (name: string) => call(SOLOCREW_CHANNELS.saveAgent, {name, claudeConfig: OWN, mainFolder: main});
		const agentTaken = 'Another agent, or the Steward’s window, already has that name';
		const stewardTaken = 'An agent, or another Steward, already has that name';
		await readySteward(STUDIO, 'Studio-Steward');
		await expect(agent('studio-steward')).rejects.toThrow(agentTaken);
		await expect(save({device: MINI.id, name: 'STUDIO-STEWARD', claudeConfig: THERE})).rejects.toThrow(stewardTaken);
		// The Steward's window name, as for an agent.
		await expect(save({device: MINI.id, name: 'steward', claudeConfig: THERE})).rejects.toThrow(stewardTaken);
		// Café composed, then decomposed and in capitals: one folder on the Mac's disk.
		const cafe = (await agent('Café')) as SoloCrewAgent;
		await expect(agent('CAFÉ')).rejects.toThrow(agentTaken);
		await expect(save({device: MINI.id, name: 'café', claudeConfig: THERE})).rejects.toThrow(stewardTaken);
		await expect(save({device: MINI.id, name: 'mini-steward', claudeConfig: THERE})).resolves.toMatchObject({
			name: 'mini-steward',
		});
		// Two records a build that compared names as written saved with one name stay editable, but no
		// save gives a record that name.
		const paths = soloCrewPaths();
		const config = await readSoloCrewConfig(paths);
		const twin = mergeAgent(null, randomUUID(), {
			name: 'café',
			claudeConfig: OWN,
			mainFolder: main,
		}) as SoloCrewAgentRecord;
		await writeSoloCrewConfig(paths, {...config, agents: [...config.agents, twin]});
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: twin.id, effort: 'low'})).resolves.toMatchObject({
			name: 'café',
			effort: 'low',
		});
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: cafe.id, effort: 'low'})).resolves.toMatchObject({
			name: 'Café',
		});
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: twin.id, name: 'CAFÉ'})).rejects.toThrow(agentTaken);
		// A Steward on a device is listed with this Mac's, so it doesn't take that one's name either; an
		// agent still may, as before.
		const named = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {...named, sprite: mergeSprite(null, {claudeConfig: OWN, name: 'Boss'})});
		const onMini = (await readSoloCrewConfig(paths)).stewards?.find((steward) => steward.device === MINI.id);
		await expect(save({id: onMini?.id, name: 'BOSS'})).rejects.toThrow(stewardTaken);
		await expect(agent('boss')).resolves.toMatchObject({name: 'boss'});
		// Nor does this Mac's Steward take a device Steward's name, but one it shares already stays editable.
		const spriteTaken = 'A Steward on a device already has that name';
		await expect(call(SOLOCREW_CHANNELS.saveSprite, {name: 'MINI-STEWARD'})).rejects.toThrow(spriteTaken);
		const shared = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {...shared, sprite: mergeSprite(null, {claudeConfig: OWN, name: 'Mini-Steward'})});
		await expect(
			call(SOLOCREW_CHANNELS.saveSprite, {name: 'Mini-Steward', skipPermissions: true}),
		).resolves.toMatchObject({sprite: {name: 'Mini-Steward', skipPermissions: true}});
	});

	it('starts, reads, stops and restarts it on its device, in the SoloCrew folder there with its instructions', async () => {
		const paths = soloCrewPaths();
		const steward = await readySteward();
		const owner = windowOf(steward);
		await expect(call(SOLOCREW_CHANNELS.startDeviceSteward, steward.id)).resolves.toEqual(running);
		// None of an agent's folders or settings: the device's SoloCrew folder ('' until the device names
		// it), no model or effort, and its own instructions with the device's name.
		expect(startOnDevice).toHaveBeenLastCalledWith(expect.anything(), paths, STUDIO, owner, {
			claudeConfig: THERE,
			workspace: '',
			extraFolders: [],
			stateDir: path.join(home, 'data', 'agents', steward.id),
			paths,
			token: TOKEN,
			apiUrl: SERVER,
			ownerId: '5',
			channelId: '4',
			skipPermissions: false,
			provider: null,
			model: null,
			effort: null,
			instructions: stewardInstructions('studio'),
			applyConfig: expect.any(Function),
		});
		vi.mocked(deviceAgentStatus).mockResolvedValueOnce(running);
		await expect(call(SOLOCREW_CHANNELS.deviceStewardStatus, steward.id)).resolves.toEqual(running);
		expect(deviceAgentStatus).toHaveBeenLastCalledWith(expect.anything(), paths, STUDIO, owner);
		await expect(call(SOLOCREW_CHANNELS.stopDeviceSteward, steward.id)).resolves.toEqual(stopped);
		expect(stopOnDevice).toHaveBeenLastCalledWith(expect.anything(), paths, STUDIO, owner);
		await expect(call(SOLOCREW_CHANNELS.restartDeviceSteward, steward.id)).resolves.toEqual(running);
		// A restart that can't reach the device to stop it doesn't start it: the old window may run there still.
		vi.mocked(stopOnDevice).mockResolvedValueOnce({...unreachable, reason: 'Operation timed out'});
		const starts = vi.mocked(startOnDevice).mock.calls.length;
		await expect(call(SOLOCREW_CHANNELS.restartDeviceSteward, steward.id)).rejects.toThrow(
			'This Mac couldn’t reach the Steward’s device to stop it: Operation timed out',
		);
		expect(vi.mocked(startOnDevice).mock.calls.length).toBe(starts);
		const byId = [
			SOLOCREW_CHANNELS.deviceStewardStatus,
			SOLOCREW_CHANNELS.startDeviceSteward,
			SOLOCREW_CHANNELS.stopDeviceSteward,
			SOLOCREW_CHANNELS.restartDeviceSteward,
		];
		for (const channel of byId) {
			await expect(call(channel, 'studio')).rejects.toThrow('Invalid Steward');
			await expect(call(channel, randomUUID())).rejects.toThrow('Unknown Steward');
		}
		// A record whose server is on this Mac doesn't start there.
		const config = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {
			...config,
			stewards: config.stewards?.map((record) => ({...record, apiUrl: 'http://localhost:8088/api/v1'})),
		});
		await expect(call(SOLOCREW_CHANNELS.startDeviceSteward, steward.id)).resolves.toMatchObject({
			state: 'failed',
			problem: 'start-error',
			reason: 'The Steward’s server runs on this Mac, which its device can’t reach',
		});
	});

	it('takes it off its device’s login list for a change of what it starts with, and puts it back when refused', async () => {
		const paths = soloCrewPaths();
		const steward = await readySteward();
		const owner = windowOf(steward);
		// Its permission choice on its own.
		await expect(save({id: steward.id, skipPermissions: true})).resolves.toMatchObject({skipPermissions: true});
		expect(holdOnDevice).toHaveBeenLastCalledWith(expect.anything(), paths, STUDIO, owner);
		expect(restoreOnDevice).not.toHaveBeenCalled();
		await expect(save({id: steward.id, skipPermissions: false, ownerId: '6'})).rejects.toThrow(/another account/);
		expect(restoreOnDevice).toHaveBeenCalledTimes(1);
		// While the device can't be reached, the next login there would start it with the old values.
		vi.mocked(holdOnDevice).mockResolvedValueOnce(false);
		await expect(save({id: steward.id, skipPermissions: false})).rejects.toThrow(
			'This Mac can’t reach the Steward’s device to change what it starts with there at login',
		);
		// Renamed only once its window there is seen closed.
		vi.mocked(deviceAgentStatus).mockResolvedValueOnce(running);
		await expect(save({id: steward.id, name: 'renamed'})).rejects.toThrow('Stop the Steward before renaming it');
		vi.mocked(deviceAgentStatus).mockResolvedValueOnce(unreachable);
		await expect(save({id: steward.id, name: 'renamed'})).rejects.toThrow(
			'This Mac can’t reach the Steward’s device to see that it’s stopped',
		);
		await expect(save({id: steward.id, name: 'renamed'})).resolves.toMatchObject({name: 'renamed'});
		expect((await readSoloCrewConfig(paths)).stewards).toMatchObject([{name: 'renamed', skipPermissions: true}]);
	});

	it('reads its window again once it is off its device’s login list, whose script may have opened it meanwhile', async () => {
		const paths = soloCrewPaths();
		const steward = await readySteward();
		// Closed when first read, then opened there at login before it came off the list.
		vi.mocked(deviceAgentStatus)
			.mockResolvedValueOnce(stopped)
			.mockResolvedValueOnce({...running, state: 'waiting'});
		await expect(save({id: steward.id, name: 'renamed'})).rejects.toThrow('Stop the Steward before renaming it');
		expect((await readSoloCrewConfig(paths)).stewards).toMatchObject([{name: steward.name}]);
		// Back on the list as it was.
		expect(restoreOnDevice).toHaveBeenCalledTimes(1);
	});

	it('marks one Steward resident: this Mac’s once it is set up, one on a device while its record is there, or none', async () => {
		const paths = soloCrewPaths();
		const setResident = (value: unknown) => call(SOLOCREW_CHANNELS.setResident, value) as Promise<SoloCrewState>;
		rmSync(paths.spriteStateDir, {recursive: true, force: true});
		rmSync(path.join(home, 'data', 'sprite'), {recursive: true, force: true});
		const notSetUp = 'This Mac’s Steward isn’t set up';
		await expect(setResident('local')).rejects.toThrow(notSetUp);
		const steward = await readySteward();
		await expect(setResident(steward.id)).resolves.toMatchObject({resident: steward.id, stewards: [steward]});
		for (const value of ['studio', 7, undefined]) await expect(setResident(value)).rejects.toThrow('Invalid Steward');
		await expect(setResident(randomUUID())).rejects.toThrow('Unknown Steward');
		// This Mac's Steward once its crew, channel and token are saved.
		const config = await readSoloCrewConfig(paths);
		const bot = {claudeConfig: OWN, applicationId: '8', botId: '82', ownerId: '5', apiUrl: SERVER, channelId: '40'};
		await writeSoloCrewConfig(paths, {...config, sprite: mergeSprite(null, bot)});
		await expect(setResident('local')).rejects.toThrow(notSetUp);
		await writeSoloCrewConfig(paths, {...config, sprite: mergeSprite(null, {...bot, guildId: '30'})});
		await expect(setResident('local')).rejects.toThrow(notSetUp);
		await writeSpriteEnv(paths.spriteStateDir, TOKEN, SERVER);
		await expect(setResident('local')).resolves.toMatchObject({resident: 'local'});
		await expect(setResident(steward.id)).resolves.toMatchObject({resident: steward.id});
		// A Steward whose device was removed keeps the mark.
		const paired = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {...paired, devices: [MINI]});
		await expect(call(SOLOCREW_CHANNELS.state)).resolves.toMatchObject({
			resident: steward.id,
			stewards: [{id: steward.id, device: STUDIO.id}],
		});
		await expect(setResident(null)).resolves.toMatchObject({resident: null});
		expect(JSON.parse(readFileSync(paths.configFile, 'utf8'))).not.toHaveProperty('resident');
		// A token file that can't be read fails the call, whatever it marks, before anything is written, as
		// reading the window's state would fail after it. Root reads a file whatever its mode: nothing to
		// check then.
		if (process.getuid?.() !== 0) {
			// Another Steward resident, which each of these would change.
			const {id: other} = await save({device: MINI.id, name: 'mini-steward', claudeConfig: THERE});
			await setResident(other);
			const env = path.join(paths.spriteStateDir, '.env');
			chmodSync(env, 0o000);
			try {
				for (const value of ['local', null, steward.id]) await expect(setResident(value)).rejects.toThrow('EACCES');
			} finally {
				chmodSync(env, 0o600);
			}
			expect(JSON.parse(readFileSync(paths.configFile, 'utf8'))).toHaveProperty('resident', other);
		}
	});
});

describe('configs', () => {
	const HARNESS = path.join(WORKSPACE, 'harness', 'claude');
	const SHARED = path.join(WORKSPACE, 'configs', 'INSTRUCTIONS.md');
	const call = (channel: string, value?: unknown, other?: unknown, third?: unknown) =>
		(handlers.get(channel) as (event: unknown, value?: unknown, other?: unknown, third?: unknown) => Promise<unknown>)(
			{trusted: true},
			value,
			other,
			third,
		);

	function shared(text: string): void {
		mkdirSync(path.dirname(SHARED), {recursive: true});
		writeFileSync(SHARED, text);
	}

	beforeEach(async () => {
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
		rmSync(path.join(WORKSPACE, 'harness'), {recursive: true, force: true});
		rmSync(path.join(WORKSPACE, 'configs'), {recursive: true, force: true});
	});

	it('offers the folders in harness/claude/ after the SoloCrew folder’s own and ~/.claude', async () => {
		const {claudeConfigCandidates} = await import('@electron/main/SoloCrewIpc');
		const someone = path.join(home, 'someone-else');
		mkdirSync(path.join(someone, '.claude'), {recursive: true});
		for (const name of ['writer', 'builder', '.hidden']) mkdirSync(path.join(HARNESS, name), {recursive: true});
		writeFileSync(path.join(HARNESS, 'not-a-folder'), '');
		const added = path.join(home, 'work-config');
		const config = {workspace: WORKSPACE, claudeConfigs: [added], sprite: null, agents: []};
		await expect(claudeConfigCandidates(config, someone)).resolves.toEqual([
			path.join(HARNESS, 'steward'),
			path.join(someone, '.claude'),
			path.join(HARNESS, 'builder'),
			path.join(HARNESS, 'writer'),
			added,
		]);
	});

	it('makes a config on this Mac, writes its name’s instructions into it, and offers it', async () => {
		shared('Shared.\n');
		const made = (await call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'writer')) as {configs: Array<string>};
		expect(made).toMatchObject({outcome: 'created', config: path.join(HARNESS, 'writer')});
		expect(made.configs).toContain(path.join(HARNESS, 'writer'));
		expect(statSync(path.join(HARNESS, 'writer')).mode & 0o777).toBe(0o700);
		expect(readFileSync(path.join(HARNESS, 'writer', 'CLAUDE.md'), 'utf8')).toMatch(/\nShared\.\n$/);
		// A folder of that name in another case is the one; steward is the SoloCrew folder's own already.
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'WRITER')).resolves.toMatchObject({
			outcome: 'exists',
			config: path.join(HARNESS, 'writer'),
		});
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'steward')).rejects.toThrow('Invalid config name');
	});

	it('hands this Mac’s start what writes a managed config’s instructions, and leaves any other config alone', async () => {
		const paths = soloCrewPaths();
		const own = path.join(HARNESS, 'steward');
		mkdirSync(own, {recursive: true});
		shared('Shared.\n');
		const record = {applicationId: '1', botId: '2', guildId: '3', channelId: '4', ownerId: '5'};
		const apiUrl = 'https://chat.example.com/api/v10';
		await writeSpriteEnv(paths.spriteStateDir, 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only', apiUrl);
		const startWith = async (claudeConfig: string) => {
			const sprite = mergeSprite(null, {...record, claudeConfig, apiUrl});
			await writeSoloCrewConfig(paths, {workspace: WORKSPACE, claudeConfigs: [claudeConfig], sprite, agents: []});
			vi.mocked(startSprite).mockResolvedValueOnce(failedStatus);
			await call(SOLOCREW_CHANNELS.start);
			await vi.mocked(startSprite).mock.lastCall?.[1].applyConfig?.();
		};
		await startWith(own);
		expect(readFileSync(path.join(own, 'CLAUDE.md'), 'utf8')).toMatch(/\nShared\.\n$/);
		const elsewhere = path.join(home, 'elsewhere-config');
		mkdirSync(elsewhere, {recursive: true});
		await startWith(elsewhere);
		expect(readdirSync(elsewhere)).toEqual([]);
	});

	it('lists this Mac’s configs and the names known, and saves a part only from the revision it was read at', async () => {
		mkdirSync(path.join(HARNESS, 'builder'), {recursive: true});
		const listed = (await call(SOLOCREW_CHANNELS.configs, 'local')) as {configs: Array<{name: string | null}>};
		expect(listed).toMatchObject({outcome: 'listed'});
		expect(listed.configs.map((entry) => entry.name)).toEqual(['steward', 'builder']);
		await expect(call(SOLOCREW_CHANNELS.configNames)).resolves.toEqual([
			{name: 'builder', shared: false},
			{name: 'steward', shared: false},
		]);
		const save = {name: 'builder', text: 'Own.\n', revision: null, workspace: WORKSPACE};
		// Edited for another SoloCrew folder (the window's state not yet following a change): refused, nothing written.
		await expect(
			call(SOLOCREW_CHANNELS.saveConfigInstructions, {...save, workspace: path.join(home, 'Elsewhere')}),
		).rejects.toThrow('The SoloCrew folder changed');
		expect(existsSync(path.join(WORKSPACE, 'configs'))).toBe(false);
		const saved = (await call(SOLOCREW_CHANNELS.saveConfigInstructions, save)) as {revision: string};
		expect(saved).toMatchObject({
			outcome: 'saved',
			applied: [{device: 'local', outcome: 'applied', configs: [{name: 'builder', instructions: 'current'}]}],
		});
		await expect(call(SOLOCREW_CHANNELS.configInstructions, 'builder')).resolves.toEqual({
			text: 'Own.\n',
			revision: saved.revision,
		});
		await expect(call(SOLOCREW_CHANNELS.saveConfigInstructions, {...save, text: 'Again.\n'})).resolves.toMatchObject({
			outcome: 'changed',
			text: 'Own.\n',
		});
		// Edited by hand, it stays until SoloCrew's is asked for, which puts it aside.
		writeFileSync(path.join(HARNESS, 'builder', 'CLAUDE.md'), 'By hand.\n');
		await expect(call(SOLOCREW_CHANNELS.applyConfig, 'builder', {device: 'local'})).resolves.toMatchObject([
			{outcome: 'applied', configs: [{instructions: 'edited'}]},
		]);
		await expect(
			call(SOLOCREW_CHANNELS.applyConfig, 'Builder', {device: 'local', replaceEdited: true}),
		).resolves.toMatchObject([{outcome: 'applied', configs: [{instructions: 'current'}]}]);
		expect(readdirSync(path.join(HARNESS, 'builder')).filter((name) => name.includes('.edited-'))).toHaveLength(1);
	});

	it('refuses a name, options or a device it doesn’t take before touching any file', async () => {
		await expect(call(SOLOCREW_CHANNELS.configInstructions, '../x')).rejects.toThrow('Invalid config name');
		await expect(call(SOLOCREW_CHANNELS.configInstructions, undefined)).rejects.toThrow('Invalid config name');
		await expect(call(SOLOCREW_CHANNELS.applyConfig, 'a b')).rejects.toThrow('Invalid config name');
		await expect(call(SOLOCREW_CHANNELS.applyConfig, 'builder', 'yes')).rejects.toThrow('Invalid apply options');
		await expect(call(SOLOCREW_CHANNELS.applyConfig, 'builder', {replaceEdited: 1})).rejects.toThrow(
			'Invalid apply options',
		);
		for (const platform of ['gemini', null]) {
			await expect(call(SOLOCREW_CHANNELS.applyConfig, 'builder', {replaceEdited: true, platform})).rejects.toThrow(
				'Invalid apply options',
			);
		}
		await expect(call(SOLOCREW_CHANNELS.applyConfig, 'builder', {device: randomUUID()})).rejects.toThrow(
			'Unknown device',
		);
		await expect(call(SOLOCREW_CHANNELS.configs, randomUUID())).rejects.toThrow('Unknown device');
		await expect(
			call(SOLOCREW_CHANNELS.saveConfigInstructions, {name: '../x', text: 'x', revision: null, workspace: WORKSPACE}),
		).rejects.toThrow('Invalid config name');
		expect(existsSync(path.join(WORKSPACE, 'configs'))).toBe(false);
	});

	it('makes a Codex, Grok or Antigravity config on this Mac, writes into it alone, and offers that platform’s', async () => {
		const folder = (platform: string) => path.join(WORKSPACE, 'harness', platform, 'writer');
		shared('Shared.\n');
		// Another config of the name, made by hand, is left for the next save or apply.
		mkdirSync(path.join(HARNESS, 'writer'), {recursive: true});
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'writer', 'antigravity')).resolves.toEqual({
			outcome: 'created',
			config: folder('antigravity'),
			configs: [folder('antigravity')],
		});
		expect(readFileSync(path.join(folder('antigravity'), '.gemini', 'AGENTS.md'), 'utf8')).toMatch(/\nShared\.\n$/);
		expect(readdirSync(path.join(HARNESS, 'writer'))).toEqual([]);
		mkdirSync(path.join(home, '.grok'));
		try {
			await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'writer', 'grok')).resolves.toEqual({
				outcome: 'created',
				config: folder('grok'),
				configs: [path.join(home, '.grok'), folder('grok')],
			});
			expect(readFileSync(path.join(folder('grok'), 'config.toml'), 'utf8')).toBe(GROK_CONFIG);
			expect(readFileSync(path.join(folder('grok'), 'AGENTS.md'), 'utf8')).toMatch(/\nShared\.\n$/);
			const listed = (await call(SOLOCREW_CHANNELS.configs, 'local')) as {
				configs: Array<{path: string; platform: string; name: string | null}>;
			};
			expect(listed.configs.map(({platform, name}) => [platform, name])).toEqual([
				['claude', 'steward'],
				['claude', 'writer'],
				['grok', null],
				['grok', 'writer'],
				['antigravity', 'writer'],
			]);
		} finally {
			rmSync(path.join(home, '.grok'), {recursive: true, force: true});
		}
		for (const platform of ['gemini', null, 1]) {
			await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'other', platform)).rejects.toThrow(
				'Invalid platform',
			);
		}
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'Steward', 'codex')).rejects.toThrow(
			'Invalid config name',
		);
		expect(existsSync(path.join(WORKSPACE, 'harness', 'codex'))).toBe(false);
	});

	it('checks only a Codex, Grok or Antigravity config this Mac offers, and refuses anything else first', async () => {
		const folder = path.join(WORKSPACE, 'harness', 'codex', 'writer');
		mkdirSync(path.join(folder, 'inner'), {recursive: true});
		mkdirSync(path.join(WORKSPACE, 'harness', 'grok', 'writer'), {recursive: true});
		const checked: SoloCrewConfigCheck = {
			cli: '/usr/local/bin/codex',
			version: '0.174.0',
			signedIn: false,
			loginCommand: 'codex login',
			problem: null,
		};
		vi.mocked(checkConfig).mockReset().mockResolvedValueOnce(checked);
		await expect(call(SOLOCREW_CHANNELS.checkConfig, 'codex', folder)).resolves.toBe(checked);
		expect(vi.mocked(checkConfig).mock.lastCall?.slice(2)).toEqual([null, 'codex', folder]);
		vi.mocked(checkConfig).mockClear();
		const refused: Array<[unknown, unknown, string]> = [
			['claude', path.join(HARNESS, 'steward'), 'Invalid platform'],
			['gemini', folder, 'Invalid platform'],
			[undefined, folder, 'Invalid platform'],
			['codex', 'harness/codex/writer', 'Unknown config'],
			['codex', path.join(folder, 'inner'), 'Unknown config'],
			['codex', path.join(WORKSPACE, 'harness', 'grok', 'writer'), 'Unknown config'],
			['codex', path.join(home, '.codex'), 'Unknown config'],
			['grok', '/etc', 'Unknown config'],
		];
		for (const [platform, value, error] of refused) {
			await expect(call(SOLOCREW_CHANNELS.checkConfig, platform, value)).rejects.toThrow(error);
		}
		await expect(call(SOLOCREW_CHANNELS.checkConfig, 'codex', folder, randomUUID())).rejects.toThrow('Unknown device');
		expect(vi.mocked(checkConfig)).not.toHaveBeenCalled();
	});
});

describe('connector keys', () => {
	it('gives a start of a config the app manages the keys its connectors need, on this Mac and on a device', async () => {
		if (!handlers.has(SOLOCREW_CHANNELS.connectors)) {
			// Registering is macOS-only; set here too, so the test runs alone (afterAll puts it back).
			Object.defineProperty(process, 'platform', {value: 'darwin'});
			const {registerSoloCrewHandlers} = await import('@electron/main/SoloCrewIpc');
			registerSoloCrewHandlers();
		}
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
		const folder = path.join(WORKSPACE, 'configs', 'steward');
		mkdirSync(folder, {recursive: true});
		const sentry = {
			name: 'sentry',
			transport: 'http',
			url: 'https://mcp.sentry.dev/mcp',
			headers: {Authorization: `Bearer \${SENTRY_TOKEN}`},
		};
		writeFileSync(path.join(folder, 'connectors.json'), JSON.stringify({version: 1, connectors: [sentry]}));
		try {
			const pair = {env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'};
			const own = path.join(WORKSPACE, 'harness', 'claude', 'steward');
			await expect(startKeys({id: 'local', device: 'local', claudeConfig: own})).resolves.toEqual([pair]);
			const there = '/Users/someone/SoloCrew/harness/claude/steward';
			await expect(startKeys({id: randomUUID(), device: randomUUID(), claudeConfig: there})).resolves.toEqual([pair]);
			// Recorded as harness/claude/steward, its folder spelled Steward: on a volume that ignores case it is that
			// config still, and gets its keys.
			const spelled = path.join(WORKSPACE, 'harness', 'claude', 'Steward');
			mkdirSync(spelled, {recursive: true});
			if (existsSync(own)) {
				await expect(startKeys({id: 'local', device: 'local', claudeConfig: own})).resolves.toEqual([pair]);
			}
			rmSync(spelled, {recursive: true, force: true});
			// A config the app doesn't manage gets none of them, nor does a link by a config's name to one.
			const elsewhere = path.join(home, 'other-claude');
			mkdirSync(elsewhere, {recursive: true});
			await expect(startKeys({id: 'local', device: 'local', claudeConfig: elsewhere})).resolves.toEqual([]);
			mkdirSync(path.join(WORKSPACE, 'configs', 'linked'), {recursive: true});
			writeFileSync(
				path.join(WORKSPACE, 'configs', 'linked', 'connectors.json'),
				JSON.stringify({version: 1, connectors: [sentry]}),
			);
			const linked = path.join(WORKSPACE, 'harness', 'claude', 'linked');
			mkdirSync(path.dirname(linked), {recursive: true});
			symlinkSync(elsewhere, linked);
			await expect(startKeys({id: 'local', device: 'local', claudeConfig: linked})).resolves.toEqual([]);
		} finally {
			for (const made of [
				folder,
				path.join(WORKSPACE, 'configs', 'linked'),
				path.join(WORKSPACE, 'harness', 'claude', 'linked'),
				path.join(home, 'other-claude'),
			]) {
				rmSync(made, {recursive: true, force: true});
			}
		}
	});
});
