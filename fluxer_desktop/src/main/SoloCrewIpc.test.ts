// SPDX-License-Identifier: AGPL-3.0-or-later

import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {mergeSprite, soloCrewPaths, writeSoloCrewConfig, writeSpriteEnv} from '@electron/main/SoloCrewHome';
import {checkSprite, spriteStatus, startSprite, stopSprite} from '@electron/main/SoloCrewSprite';
import {SOLOCREW_CHANNELS, type SoloCrewState, type SoloCrewStatus} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {dialog} from 'electron';
import {afterAll, describe, expect, it, vi} from 'vitest';

// Never the real ~/.solocrew, ~/SoloCrew or ~/.claude: HOME is a scratch folder too.
const home = mkdtempSync(path.join(os.tmpdir(), 'solocrew-ipc-'));
const realHome = process.env.HOME;
process.env.SOLOCREW_HOME = home;
process.env.HOME = home;
const WORKSPACE = path.join(home, 'Work', 'SoloCrew');
await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null});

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
vi.mock('@electron/main/SoloCrewSprite', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSprite')>()),
	attachCommand: () => 'tmux attach -t solocrew:steward',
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
	await writeSoloCrewConfig(soloCrewPaths(), {workspace: from, claudeConfigs: [], sprite});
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
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null});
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
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null});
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
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null});
	});

	it('still opens settings when the folder can’t be created, so the user can pick another', async () => {
		const file = path.join(home, 'not-a-folder');
		writeFileSync(file, '');
		const unreachable = path.join(file, 'SoloCrew');
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: unreachable, claudeConfigs: [], sprite: null});
		await expect(handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})).resolves.toMatchObject({
			workspace: unreachable,
		});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null});
	});

	it('offers the SoloCrew folder’s own config first, even before it exists, then ~/.claude, then the user’s', async () => {
		const {claudeConfigCandidates} = await import('@electron/main/SoloCrewIpc');
		const someone = path.join(home, 'someone');
		const own = path.join(WORKSPACE, 'harness', 'claude', 'steward');
		const added = path.join(home, 'work-config');
		const config = {workspace: WORKSPACE, claudeConfigs: [added, own], sprite: null};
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
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite});
		const state = (await handlers.get(SOLOCREW_CHANNELS.state)?.({trusted: true})) as SoloCrewState;
		expect(state.claudeConfigs).toContain(recorded);
		vi.mocked(checkSprite).mockResolvedValueOnce({
			missing: [],
			loggedIn: true,
			pluginInstalled: true,
			loginCommand: 'claude auth login',
		});
		await expect(handlers.get(SOLOCREW_CHANNELS.check)?.({trusted: true}, recorded)).resolves.toMatchObject({
			loggedIn: true,
		});
		await expect(
			handlers.get(SOLOCREW_CHANNELS.saveSprite)?.({trusted: true}, {claudeConfig: recorded, name: 'Steward'}),
		).resolves.toMatchObject({sprite: {claudeConfig: recorded}});
		await writeSoloCrewConfig(soloCrewPaths(), {workspace: WORKSPACE, claudeConfigs: [], sprite: null});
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
		await writeSoloCrewConfig(paths, {workspace: path.join(home, 'SoloCrew'), claudeConfigs: [CONFIG], sprite});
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
		await writeSoloCrewConfig(paths, {workspace: from, claudeConfigs: [], sprite});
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
		await writeSoloCrewConfig(paths, {workspace: WORKSPACE, claudeConfigs: [], sprite: null});
	});
});
