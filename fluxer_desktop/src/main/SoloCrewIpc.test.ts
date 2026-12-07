// SPDX-License-Identifier: AGPL-3.0-or-later

import {randomUUID} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chatModeInstructions} from '@electron/main/SoloCrewChatModes';
import {
	mergeAgent,
	mergeSprite,
	readSoloCrewConfig,
	type SoloCrewConfig,
	soloCrewPaths,
	writeSoloCrewConfig,
	writeSpriteEnv,
} from '@electron/main/SoloCrewHome';
import {
	attachCommand,
	checkSprite,
	STEWARD_WINDOW,
	spriteStatus,
	startSprite,
	stopSprite,
} from '@electron/main/SoloCrewSprite';
import {
	SOLOCREW_CHANNELS,
	type SoloCrewAgent,
	type SoloCrewAgentRecord,
	type SoloCrewState,
	type SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {dialog} from 'electron';
import {afterAll, beforeEach, describe, expect, it, vi} from 'vitest';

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
		await expect(handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})).resolves.toMatchObject({
			workspace: unreachable,
		});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null, agents: []});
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
				model: null,
				effort: null,
				instructions: '',
			}),
			STEWARD_WINDOW,
		);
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
			`DISCORD_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${SERVER}\n`,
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
			model: 'sonnet',
			effort: 'high',
			instructions: chatModeInstructions('thread', '4'),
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
		for (const name of ['../escape', 'a/b', '.', '..', '.hidden', '', ' padded', 7]) {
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
		expect(readFileSync(env, 'utf8')).toContain(`DISCORD_BOT_TOKEN=${TOKEN}\n`);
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
		expect(readFileSync(env, 'utf8')).toContain(`DISCORD_BOT_TOKEN=${TOKEN}\n`);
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
		expect(readFileSync(env, 'utf8')).toContain(`DISCORD_BOT_TOKEN=${TOKEN}\n`);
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
		expect(readFileSync(env, 'utf8')).toContain(`DISCORD_BOT_TOKEN=${TOKEN}\n`);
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
});
