// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the order of an OpenAB agent's start: its config's check comes before anything is installed or any
// window opens, so a config not signed in, a CLI missing or an agy too old leaves the Mac as it was. The login
// shell's probe, tmux, the window's status and the check are stand-ins; SOLOCREW_HOME is a scratch folder.

import {existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checkConfig} from '@electron/main/SoloCrewConfigs';
import {type SoloCrewPaths, soloCrewPaths} from '@electron/main/SoloCrewHome';
import {type OpenAbStart, openAbProgram, startOpenAb} from '@electron/main/SoloCrewOpenAb';
import {agentWindow, tmux} from '@electron/main/SoloCrewSprite';
import type {SoloCrewConfigCheck} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {OpenAbHarness} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import {afterAll, beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('@electron/common/Logger', () => ({createChildLogger: () => ({info() {}, warn() {}})}));
vi.mock('@electron/main/SoloCrewSprite', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSprite')>()),
	resolveToolchain: vi.fn(async () => ({
		shell: '/bin/zsh',
		path: '/usr/bin:/bin',
		tools: {tmux: '/opt/homebrew/bin/tmux', claude: null},
	})),
	spriteWindow: vi.fn(async () => ({kind: 'none'})),
	readStatus: vi.fn(async () => ({
		state: 'stopped',
		lastLines: null,
		attachCommand: "tmux attach -t '=solocrew:'",
		problem: null,
		reason: null,
		runningWithoutAsking: null,
		loginCommand: null,
	})),
	tmux: vi.fn(async () => ({code: 0, stdout: '', stderr: ''})),
}));
vi.mock('@electron/main/SoloCrewConfigs', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewConfigs')>()),
	checkConfig: vi.fn(),
}));

const root = mkdtempSync(path.join(os.tmpdir(), 'solocrew-openab-start-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

const TARGET = {socket: null, session: 'solocrew'};
const AGENT = {id: '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'Scout'};

/** A SOLOCREW_HOME of its own, and an agent's start and window in it. */
function agentIn(harness: OpenAbHarness): {paths: SoloCrewPaths; start: OpenAbStart} {
	const paths = soloCrewPaths({SOLOCREW_HOME: mkdtempSync(path.join(root, 'home-'))});
	const start: OpenAbStart = {
		harness,
		maxSessions: 1,
		chatMode: 'direct',
		claudeConfig: path.join(root, 'SoloCrew', 'harness', harness, 'builder'),
		workspace: path.join(root, 'SoloCrew', 'workspace', 'scout'),
		extraFolders: [],
		stateDir: path.join(paths.home, 'data', 'agents', AGENT.id),
		paths,
		token: 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only',
		apiUrl: 'https://chat.example.com/api/v10',
		ownerId: '5',
		channelId: '4',
		skipPermissions: true,
		provider: null,
		model: null,
		effort: null,
		instructions: '',
		homedir: path.join(root, 'home'),
	};
	return {paths, start};
}

const check = (more: Partial<SoloCrewConfigCheck>): SoloCrewConfigCheck => ({
	cli: '/opt/homebrew/bin/codex',
	version: '0.174.0',
	signedIn: true,
	loginCommand: 'codex login',
	problem: null,
	...more,
});

/** Nothing installed in SOLOCREW_HOME's tools/, and no window opened. */
function expectUntouched(paths: SoloCrewPaths): void {
	expect(existsSync(path.join(paths.home, 'tools'))).toBe(false);
	const opened = vi.mocked(tmux).mock.calls.filter(([, , first]) => first === 'new-window' || first === 'new-session');
	expect(opened).toEqual([]);
}

describe('starting an agent through OpenAB', () => {
	beforeEach(() => vi.mocked(tmux).mockClear());

	it('fails with not-logged-in and the command that signs it in, before any install or window', async () => {
		const {paths, start} = agentIn('codex');
		vi.mocked(checkConfig).mockResolvedValueOnce(check({signedIn: false}));
		const owner = {...agentWindow(AGENT), openab: openAbProgram(paths)};
		await expect(startOpenAb(TARGET, start, owner)).resolves.toMatchObject({
			state: 'failed',
			problem: 'not-logged-in',
			loginCommand: 'codex login',
		});
		expectUntouched(paths);
	});

	it('fails with missing-tools naming the CLI that isn’t there', async () => {
		const {paths, start} = agentIn('antigravity');
		vi.mocked(checkConfig).mockResolvedValueOnce(
			check({cli: null, version: null, signedIn: null, problem: 'missing-cli'}),
		);
		const owner = {...agentWindow(AGENT), openab: openAbProgram(paths)};
		await expect(startOpenAb(TARGET, start, owner)).resolves.toMatchObject({
			state: 'failed',
			problem: 'missing-tools',
			reason: 'agy',
		});
		expectUntouched(paths);
	});

	it('throws for an agy too old to say whether it is signed in, which the start reports as start-error', async () => {
		const {paths, start} = agentIn('antigravity');
		vi.mocked(checkConfig).mockResolvedValueOnce(
			check({cli: '/Users/someone/.local/bin/agy', version: '1.5.0', signedIn: null, problem: 'too-old'}),
		);
		const owner = {...agentWindow(AGENT), openab: openAbProgram(paths)};
		await expect(startOpenAb(TARGET, start, owner)).rejects.toThrow(
			/agy 1\.5\.0 is too old to run an agent: update it to 1\.5\.28 or later/,
		);
		expectUntouched(paths);
	});

	it('refuses an Antigravity config whose .gemini leads elsewhere, before agy runs with it', async () => {
		const {paths, start} = agentIn('antigravity');
		mkdirSync(start.claudeConfig, {recursive: true});
		mkdirSync(path.join(root, 'home', '.gemini'), {recursive: true});
		symlinkSync(path.join(root, 'home', '.gemini'), path.join(start.claudeConfig, '.gemini'));
		vi.mocked(checkConfig).mockClear();
		const owner = {...agentWindow(AGENT), openab: openAbProgram(paths)};
		await expect(startOpenAb(TARGET, start, owner)).rejects.toThrow(/\.gemini isn’t a folder of its own/);
		expect(checkConfig).not.toHaveBeenCalled();
		expectUntouched(paths);
	});
});
