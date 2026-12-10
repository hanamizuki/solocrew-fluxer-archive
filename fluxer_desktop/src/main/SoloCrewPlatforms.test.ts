// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the platforms a config is for (SoloCrewPlatforms), and a Codex, Grok or Antigravity config's check
// on this Mac. The login shell's PATH is a scratch bin folder and Homebrew's folders are left out, so the
// CLIs found are fakes the test puts there, which print what the real ones printed (codex-cli 0.174.0, grok
// 1.0.46 and agy 1.5.28, asked read-only with throwaway folders) and note how they were run: no real CLI
// ever runs. HOME and every folder are scratch ones under the system's temporary folder.

import {spawnSync} from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checkConfig, skillLink} from '@electron/main/SoloCrewConfigs';
import {SYSTEM_OPENSSH} from '@electron/main/SoloCrewDevices';
import {soloCrewPaths} from '@electron/main/SoloCrewHome';
import {
	asksStatus,
	type CliAnswer,
	FIND_CLI,
	OTHER_PLATFORMS,
	type OtherPlatform,
	PLATFORMS,
	platformEnvironment,
	readCheck,
	readVersion,
	versionOf,
} from '@electron/main/SoloCrewPlatforms';
import {DEVICE_SETTING, deviceScript} from '@electron/main/SoloCrewRemote';
import {findPlatformCli} from '@electron/main/SoloCrewSprite';
import {SOLOCREW_PLATFORMS} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({searchPath: ''}));

vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => ({info() {}, warn() {}, error() {}, debug() {}}),
}));
// This Mac's login shell's PATH, without starting the account's login shell.
vi.mock('@electron/main/SoloCrewSprite', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSprite')>()),
	recentPath: async () => fake.searchPath,
}));

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'solocrew-platforms-')));
const realHome = process.env.HOME;
const home = path.join(root, 'home');
process.env.HOME = home;
const bin = path.join(root, 'bin');
const runs = path.join(root, 'cli-runs.log');
const agyVersion = path.join(root, 'agy-version');
// With a space, which the sign-in command quotes.
const soloCrew = path.join(root, 'Work Folder', 'SoloCrew');
// The scratch bin folder alone, so a CLI in the system's folders is never found: the fakes run any system tool
// by its path.
fake.searchPath = bin;
// Homebrew's real folders stay out: the CLIs are only where the test puts them.
const SETTING = {...DEVICE_SETTING, brewDirs: ''};
const paths = soloCrewPaths({SOLOCREW_HOME: path.join(root, '.solocrew')}, home);

afterAll(() => {
	// Set to undefined, it would be the text "undefined".
	if (realHome === undefined) delete process.env.HOME;
	else process.env.HOME = realHome;
	rmSync(root, {recursive: true, force: true});
});

beforeEach(() => {
	for (const folder of [home, bin, soloCrew]) {
		rmSync(folder, {recursive: true, force: true});
		mkdirSync(folder, {recursive: true});
	}
	rmSync(runs, {force: true});
	rmSync(agyVersion, {force: true});
});

function executable(file: string, lines: ReadonlyArray<string>): string {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, `${lines.join('\n')}\n`);
	chmodSync(file, 0o755);
	return file;
}

// The CLIs as far as SoloCrew asks them, each signed in while its folder holds what a sign-in leaves there
// (Codex's and Grok's auth.json, a test file for agy). Each notes its arguments and variables in `runs`;
// agy refuses to run without both of its variables.
const CODEX = [
	'#!/bin/sh',
	`printf 'codex\\t%s\\t%s\\t%s\\n' "$*" "$CODEX_HOME" "\${XAI_API_KEY-unset}" >> '${runs}'`,
	'case "$*" in',
	"\t--version) echo 'codex-cli 0.174.0' ;;",
	"\t'login status')",
	'\t\tif [ -f "$CODEX_HOME/auth.json" ]; then echo \'Logged in using ChatGPT\' >&2; exit 0; fi',
	"\t\techo 'Not logged in' >&2; exit 1 ;;",
	'\t*) exit 2 ;;',
	'esac',
];
const GROK = [
	'#!/bin/sh',
	`printf 'grok\\t%s\\t%s\\n' "$*" "$GROK_HOME" >> '${runs}'`,
	'case "$*" in',
	"\t--version) echo 'grok 1.0.46 (2765805b9442)' ;;",
	'\tmodels)',
	"\t\tif [ -f \"$GROK_HOME/auth.json\" ]; then echo 'You are logged in with a Grok account.'; else echo 'You are not authenticated.'; fi",
	"\t\tprintf '\\nDefault model: grok-4.6\\n\\nAvailable models:\\n  * grok-4.6 (default)\\n' ;;",
	'\t*) exit 2 ;;',
	'esac',
];
const AGY = [
	'#!/bin/sh',
	`printf 'agy\\t%s\\t%s\\t%s\\t%s\\n' "$*" "$HOME" "\${AGY_CLI_FORCE_FILE_TOKEN_STORAGE-unset}" "\${AGY_CLI_DISABLE_AUTO_UPDATE-unset}" >> '${runs}'`,
	'[ "$AGY_CLI_FORCE_FILE_TOKEN_STORAGE" = true ] && [ "$AGY_CLI_DISABLE_AUTO_UPDATE" = true ] || exit 99',
	'case "$*" in',
	`\t--version) /bin/cat '${agyVersion}' 2>/dev/null || echo 1.5.28 ;;`,
	"\t'login --status')",
	'\t\t[ -f "$HOME/.gemini/test-signed-in" ] && exit 0',
	'\t\techo "Error: not signed in; run \'agy login\' to sign in" >&2; exit 1 ;;',
	'\t*) exit 2 ;;',
	'esac',
];

const cliRuns = () =>
	existsSync(runs)
		? readFileSync(runs, 'utf8')
				.trim()
				.split('\n')
				.map((line) => line.split('\t'))
		: [];

/** A managed config's folder of `platform` in the SoloCrew folder. */
function made(platform: OtherPlatform, name = 'builder'): string {
	const folder = path.join(soloCrew, 'harness', platform, name);
	mkdirSync(folder, {recursive: true});
	return folder;
}

/** The words a shell reads a command for Terminal as (none of these has a newline in it). */
function words(command: string): Array<string> {
	return spawnSync('/bin/sh', ['-c', `set -- ${command}; for word do printf '%s\\n' "$word"; done`], {encoding: 'utf8'})
		.stdout.split('\n')
		.slice(0, -1);
}

const check = (platform: OtherPlatform, folder: string) =>
	checkConfig(SYSTEM_OPENSSH, paths, null, platform, folder, SETTING);
const said = (code: number | null, output: string): CliAnswer => ({code, output});
const MODELS = '\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5\n';

describe('the platform table', () => {
	it('says where each platform’s config keeps its instructions and skills, its own folder and its CLI', () => {
		expect(OTHER_PLATFORMS).toEqual(['codex', 'grok', 'antigravity']);
		const rows = SOLOCREW_PLATFORMS.map((platform) => {
			const {cli, instructions, skills, defaultHome, cliFolders} = PLATFORMS[platform];
			return {platform, cli, instructions, skills, defaultHome, cliFolders};
		});
		expect(rows).toEqual([
			{
				platform: 'claude',
				cli: 'claude',
				instructions: 'CLAUDE.md',
				skills: 'skills',
				defaultHome: '.claude',
				cliFolders: [],
			},
			{
				platform: 'codex',
				cli: 'codex',
				instructions: 'AGENTS.md',
				skills: 'skills',
				defaultHome: '.codex',
				cliFolders: [],
			},
			{
				platform: 'grok',
				cli: 'grok',
				instructions: 'AGENTS.md',
				skills: 'skills',
				defaultHome: '.grok',
				cliFolders: ['.grok/bin'],
			},
			{
				platform: 'antigravity',
				cli: 'agy',
				instructions: '.gemini/AGENTS.md',
				skills: '.gemini/config/skills',
				defaultHome: '.gemini',
				cliFolders: ['.local/bin'],
			},
		]);
		expect(PLATFORMS.codex.login).toEqual({here: ['login'], device: ['login', '--device-auth']});
		expect(PLATFORMS.grok.login).toEqual({here: ['login', '--device-auth'], device: ['login', '--device-auth']});
		expect(PLATFORMS.antigravity).toMatchObject({status: ['login', '--status'], minVersion: '1.5.28'});
	});

	it('links a skill from each platform’s skills folder back to configs/<name>/skills in the SoloCrew folder', () => {
		for (const platform of SOLOCREW_PLATFORMS) {
			const skills = path.join(soloCrew, 'harness', platform, 'builder', PLATFORMS[platform].skills);
			expect(path.resolve(skills, skillLink('builder', 'review', platform))).toBe(
				path.join(soloCrew, 'configs', 'builder', 'skills', 'review'),
			);
		}
		expect(skillLink('builder', 'review')).toBe('../../../../configs/builder/skills/review');
		expect(skillLink('builder', 'review', 'antigravity')).toBe('../../../../../../configs/builder/skills/review');
	});

	it('gives each CLI its folder in its own variable, and agy that folder as its home, its sign-in kept there', () => {
		const folder = path.join(soloCrew, 'harness', 'x', 'builder');
		expect(platformEnvironment('codex', folder)).toEqual({CODEX_HOME: folder});
		expect(platformEnvironment('grok', folder)).toEqual({GROK_HOME: folder});
		const agy = {AGY_CLI_FORCE_FILE_TOKEN_STORAGE: 'true', AGY_CLI_DISABLE_AUTO_UPDATE: 'true'};
		expect(platformEnvironment('antigravity', folder)).toEqual({HOME: folder, ...agy});
		// Its own ~/.gemini is the .gemini of the account's home.
		expect(platformEnvironment('antigravity', path.join(home, '.gemini'))).toEqual({HOME: home, ...agy});
	});

	it('finds a CLI in a device script as here: on the PATH, then in its own folders', () => {
		// Inside a device script, with the PRELUDE every one of them gets (its find_tool).
		const script = deviceScript(`${FIND_CLI}\nsearch=/nowhere; find_cli grok; r=$?; printf ' %s %s' "$search" $r`, []);
		const findGrok = () =>
			spawnSync('/bin/sh', ['-s'], {input: script, encoding: 'utf8', env: {HOME: home, PATH: '/usr/bin:/bin'}}).stdout;
		expect(findGrok()).toBe(' /nowhere 1');
		const grok = executable(path.join(home, '.grok', 'bin', 'grok'), ['#!/bin/sh']);
		// Found in its own folder, which the PATH it runs with doesn't get.
		expect(findGrok()).toBe(`${grok} /nowhere 0`);
	});
});

describe('reading what a CLI says', () => {
	it('reads a version from the first line that has one before any other digit', () => {
		expect(readVersion('codex-cli 0.174.0\n')).toBe('0.174.0');
		expect(readVersion('grok 1.0.46 (2765805b9442)')).toBe('1.0.46');
		expect(readVersion('1.5.28\n')).toBe('1.5.28');
		expect(readVersion('warning: an update is ready\n1.5.28\n')).toBe('1.5.28');
		expect(readVersion('v2 build 1.5.28')).toBeNull();
		expect(readVersion('')).toBeNull();
	});

	it('tells Codex signed in, signed out and anything else', () => {
		const version = said(0, 'codex-cli 0.174.0\n');
		expect(readCheck('codex', version, said(0, '\nLogged in using ChatGPT\n'))).toEqual({
			version: '0.174.0',
			signedIn: true,
			problem: null,
		});
		expect(readCheck('codex', version, said(1, '\nNot logged in\n'))).toEqual({
			version: '0.174.0',
			signedIn: false,
			problem: null,
		});
		for (const answer of [said(1, 'Error checking login status: a broken auth.json\n'), said(null, '')]) {
			expect(readCheck('codex', version, answer)).toEqual({version: '0.174.0', signedIn: null, problem: 'unknown'});
		}
	});

	it('tells Grok signed in and signed out by what it says first when it exits 0, anything else unknown', () => {
		const version = said(0, 'grok 1.0.46 (2765805b9442)\n');
		const loggedIn = `You are logged in with a Grok account.\n${MODELS}`;
		expect(readCheck('grok', version, said(0, `You are not authenticated.\n${MODELS}`))).toMatchObject({
			signedIn: false,
			problem: null,
		});
		expect(readCheck('grok', version, said(0, loggedIn))).toMatchObject({
			version: '1.0.46',
			signedIn: true,
			problem: null,
		});
		// Signed in by other means, which isn't the folder's sign-in, or no answer known.
		for (const first of ['You are using XAI_API_KEY.', 'You are authenticated via deployment key.', 'Error: offline']) {
			expect(readCheck('grok', version, said(0, `${first}\n${MODELS}`))).toMatchObject({
				signedIn: null,
				problem: 'unknown',
			});
		}
		// Cut short (no exit code) or failed, it gave no answer, whatever it printed first.
		for (const code of [null, 1]) {
			expect(readCheck('grok', version, said(code, loggedIn))).toMatchObject({signedIn: null, problem: 'unknown'});
		}
	});

	it('tells agy signed in by its exit from 1.5.28 on, too old before, and unknown without a version', () => {
		const signedOut = said(1, "\nError: not signed in; run 'agy login' to sign in\n");
		expect(readCheck('antigravity', said(0, '1.5.28\n'), signedOut)).toEqual({
			version: '1.5.28',
			signedIn: false,
			problem: null,
		});
		// Any other error, here a saved sign-in it can't read, exits 1 too but doesn't say it is signed out.
		expect(
			readCheck(
				'antigravity',
				said(0, '1.5.28\n'),
				said(
					1,
					'Error: failed to load saved credentials: failed to read token from file: open /x/.gemini/antigravity-cli/antigravity-oauth-token: not a directory\n',
				),
			),
		).toEqual({version: '1.5.28', signedIn: null, problem: 'unknown'});
		expect(readCheck('antigravity', said(0, '1.10.0\n'), said(0, ''))).toEqual({
			version: '1.10.0',
			signedIn: true,
			problem: null,
		});
		for (const old of ['1.5.25', '1.5.3', '0.99.99']) {
			expect(readCheck('antigravity', said(0, `${old}\n`), null)).toEqual({
				version: old,
				signedIn: null,
				problem: 'too-old',
			});
		}
		expect(readCheck('antigravity', said(0, 'agy\n'), signedOut)).toEqual({
			version: null,
			signedIn: null,
			problem: 'unknown',
		});
		expect(readCheck('antigravity', said(0, '1.5.28\n'), said(2, 'crashed'))).toMatchObject({problem: 'unknown'});
	});

	it('reads no version from a `--version` that failed, whatever it printed', () => {
		// Codex's npm launcher, crashing, ends with Node's own version and exits 1.
		const crashed = said(1, 'Error: …\n\nNode.js v26.0.0\n');
		expect(readCheck('codex', crashed, said(0, '\nLogged in using ChatGPT\n'))).toEqual({
			version: null,
			signedIn: true,
			problem: null,
		});
		// An agy whose version isn't read isn't asked its status.
		const failed = said(1, '1.5.28\nError: …\n');
		expect(versionOf(failed)).toBeNull();
		expect(asksStatus('antigravity', versionOf(failed))).toBe(false);
		expect(readCheck('antigravity', failed, null)).toEqual({version: null, signedIn: null, problem: 'unknown'});
	});
});

describe('checking a config on this Mac', () => {
	it('finds Codex on the login shell’s PATH and asks it with the folder as CODEX_HOME, nothing of the app’s', async () => {
		const codex = executable(path.join(bin, 'codex'), CODEX);
		const folder = made('codex');
		const apps = process.env.XAI_API_KEY;
		process.env.XAI_API_KEY = 'the app’s own';
		try {
			const checked = await check('codex', folder);
			expect(checked).toEqual({
				cli: codex,
				version: '0.174.0',
				signedIn: false,
				problem: null,
				loginCommand: expect.any(String),
			});
			// For Terminal: the sign-in with the folder's environment and the PATH Codex, a node script, needs.
			expect(words(checked.loginCommand)).toEqual([
				'/usr/bin/env',
				`PATH=${bin}:${path.join(home, '.local', 'bin')}`,
				`CODEX_HOME=${folder}`,
				codex,
				'login',
			]);
		} finally {
			if (apps === undefined) delete process.env.XAI_API_KEY;
			else process.env.XAI_API_KEY = apps;
		}
		expect(cliRuns()).toEqual([
			['codex', '--version', folder, 'unset'],
			['codex', 'login status', folder, 'unset'],
		]);
		writeFileSync(path.join(folder, 'auth.json'), '{}');
		await expect(check('codex', folder)).resolves.toMatchObject({signedIn: true, problem: null});
	});

	it('finds Grok in ~/.grok/bin, where its installer puts it, off the PATH', async () => {
		const grok = executable(path.join(home, '.grok', 'bin', 'grok'), GROK);
		const folder = made('grok');
		await expect(check('grok', folder)).resolves.toMatchObject({cli: grok, version: '1.0.46', signedIn: false});
		writeFileSync(path.join(folder, 'auth.json'), '{}');
		await expect(check('grok', folder)).resolves.toMatchObject({signedIn: true});
		expect(cliRuns().every(([, , grokHome]) => grokHome === folder)).toBe(true);
		const login = await check('grok', folder);
		expect(words(login.loginCommand).slice(2)).toEqual([`GROK_HOME=${folder}`, grok, 'login', '--device-auth']);
	});

	it('runs agy only with its sign-in kept in the folder and no update, and never asks one too old', async () => {
		const agy = executable(path.join(home, '.local', 'bin', 'agy'), AGY);
		const folder = made('antigravity');
		const checked = await check('antigravity', folder);
		expect(checked).toMatchObject({cli: agy, version: '1.5.28', signedIn: false, problem: null});
		expect(words(checked.loginCommand).slice(2)).toEqual([
			`HOME=${folder}`,
			'AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true',
			'AGY_CLI_DISABLE_AUTO_UPDATE=true',
			agy,
			'login',
			'--no-browser',
		]);
		mkdirSync(path.join(folder, '.gemini'));
		writeFileSync(path.join(folder, '.gemini', 'test-signed-in'), '');
		await expect(check('antigravity', folder)).resolves.toMatchObject({signedIn: true});
		// Its own ~/.gemini, with the account's home.
		mkdirSync(path.join(home, '.gemini'));
		await expect(check('antigravity', path.join(home, '.gemini'))).resolves.toMatchObject({signedIn: false});
		writeFileSync(agyVersion, '1.5.25\n');
		await expect(check('antigravity', folder)).resolves.toMatchObject({
			version: '1.5.25',
			signedIn: null,
			problem: 'too-old',
		});
		expect(cliRuns().map(([, args, agyHome]) => [args, agyHome])).toEqual([
			['--version', folder],
			['login --status', folder],
			['--version', folder],
			['login --status', folder],
			['--version', home],
			['login --status', home],
			['--version', folder],
		]);
		// Every agy run had both of them.
		expect(cliRuns().every(([, , , file, update]) => file === 'true' && update === 'true')).toBe(true);
	});

	it('says when the CLI isn’t there, and leaves a folder that isn’t there yet alone', async () => {
		const folder = path.join(soloCrew, 'harness', 'codex', 'later');
		await expect(check('codex', folder)).resolves.toMatchObject({
			cli: null,
			version: null,
			signedIn: null,
			problem: 'missing-cli',
		});
		executable(path.join(bin, 'codex'), CODEX);
		await expect(check('codex', folder)).resolves.toMatchObject({signedIn: false, problem: null});
		expect(cliRuns()).toEqual([]);
		expect(existsSync(folder)).toBe(false);
	});

	it('finds a CLI on the login shell’s PATH first, then in Homebrew’s folders and ~/.local/bin, then its own', async () => {
		const own = executable(path.join(home, '.grok', 'bin', 'grok'), ['#!/bin/sh']);
		const loginPath = async () => `${bin}:relative/bin`;
		const brew = path.join(root, 'homebrew', 'bin');
		const searchPath = `${bin}:${brew}:${path.join(home, '.local', 'bin')}`;
		await expect(findPlatformCli('grok', loginPath, brew, home)).resolves.toEqual({cli: own, searchPath});
		const branded = executable(path.join(brew, 'grok'), ['#!/bin/sh']);
		await expect(findPlatformCli('grok', loginPath, brew, home)).resolves.toEqual({cli: branded, searchPath});
		const first = executable(path.join(bin, 'grok'), ['#!/bin/sh']);
		await expect(findPlatformCli('grok', loginPath, brew, home)).resolves.toEqual({cli: first, searchPath});
		await expect(findPlatformCli('codex', loginPath, brew, home)).resolves.toEqual({cli: null, searchPath});
	});
});
