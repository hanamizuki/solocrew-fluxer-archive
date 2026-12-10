// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the key store on this Mac and the pairs a start gets. Every folder is a scratch one: never the real
// ~/.solocrew.

import {execFileSync} from 'node:child_process';
import {
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {soloCrewPaths} from '@electron/main/SoloCrewHome';
import {
	addStartKeys,
	isKeyEnv,
	type KeyPair,
	type KeyStart,
	keysHere,
	keysOnHere,
	readKeyHere,
	removeKeyHere,
	setKeyHere,
	startKeys,
} from '@electron/main/SoloCrewKeys';
import {isKeyName, isKeyValue, MAX_KEY_BYTES} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, describe, expect, it} from 'vitest';

const root = mkdtempSync(path.join(os.tmpdir(), 'solocrew-keys-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

describe('the rules', () => {
	it('takes a key name of capital letters, digits and _, starting with a letter, 64 at most', () => {
		for (const name of ['A', 'KIMI_API_KEY', 'SENTRY_TOKEN_2', `K${'_'.repeat(63)}`])
			expect(isKeyName(name)).toBe(true);
		for (const name of [
			'',
			'kimi',
			'Kimi',
			'_KEY',
			'2KEY',
			'A-B',
			'A.B',
			'A B',
			'../A',
			`K${'_'.repeat(64)}`,
			7,
			null,
		]) {
			expect(isKeyName(name)).toBe(false);
		}
	});

	it('takes a value of 1 to 8,192 bytes of UTF-8, without a NUL or a line break', () => {
		// A leading byte order mark is UTF-8 too, kept as typed.
		for (const value of [
			'x',
			' spaces kept ',
			`"q" 'q' $HOME \`x\` \\ ;*`,
			'金鑰',
			'\uFEFFsk',
			'é'.repeat(MAX_KEY_BYTES / 2),
		]) {
			expect(isKeyValue(value)).toBe(true);
		}
		const refused = ['', 'a\nb', 'trailing\n', 'a\rb', 'a\0b', 'x'.repeat(MAX_KEY_BYTES + 1), '\uD800', 'a\uDC00b', 7];
		for (const value of refused) expect(isKeyValue(value)).toBe(false);
		// Counted in UTF-8 bytes, not characters.
		expect(isKeyValue('é'.repeat(MAX_KEY_BYTES / 2 + 1))).toBe(false);
	});

	it('hands keys in a variable of its own, never one the window, the shell, git, bun or the plugin reads', () => {
		for (const env of ['KIMI_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', '_X', `A${'B'.repeat(127)}`]) {
			expect(isKeyEnv(env)).toBe(true);
		}
		const refused = [
			'CLAUDE_CONFIG_DIR',
			'DISCORD_STATE_DIR',
			'DISCORD_BOT_TOKEN',
			'DISCORD_ACCESS_MODE',
			'CLAUDE_CODE_EFFORT_LEVEL',
			'IFS',
			'PWD',
			'OLDPWD',
			'SHELLOPTS',
			'BASHOPTS',
			'CLAUDE_ENV_FILE',
			'CLAUDE_CODE_SHELL_PREFIX',
			'SOLOCREW_BOT_TOKEN',
			'SOLOCREW_KEYS',
			'CLAUDE_CODE_PLUGIN_DIRS',
			'PATH',
			'HOME',
			'SHELL',
			'USER',
			'LOGNAME',
			'TMPDIR',
			'TMUX',
			'TERM',
			'LANG',
			'NODE_OPTIONS',
			'BUN_INSTALL',
			'BUN_OPTIONS',
			'DYLD_INSERT_LIBRARIES',
			'LC_ALL',
			'GIT_DIR',
			'BASH_ENV',
			'ENV',
			'ZDOTDIR',
			'TMUX_TMPDIR',
			'lower',
			'1KEY',
			'A-B',
			`A${'B'.repeat(128)}`,
			'',
			undefined,
		];
		for (const env of refused) expect(isKeyEnv(env)).toBe(false);
	});
});

describe('this Mac’s keys', () => {
	const paths = soloCrewPaths({SOLOCREW_HOME: path.join(root, 'solocrew')});
	const file = (key: string) => path.join(paths.keysDir, key);

	it('keeps a value as typed, 0600 in a 0700 folder, written beside its file and moved over it', async () => {
		const value = ` sk-"live" it's $HOME \`x\` \\ 金 `;
		await setKeyHere(paths, 'EXAMPLE_KEY', value);
		expect(readFileSync(file('EXAMPLE_KEY'), 'utf8')).toBe(value);
		expect(statSync(file('EXAMPLE_KEY')).mode & 0o777).toBe(0o600);
		expect(statSync(paths.keysDir).mode & 0o777).toBe(0o700);
		// Replaced by a new file, never written over in place: a second name for the old one keeps the old value.
		const old = path.join(root, 'old-link');
		linkSync(file('EXAMPLE_KEY'), old);
		await setKeyHere(paths, 'EXAMPLE_KEY', 'replaced');
		expect(readFileSync(file('EXAMPLE_KEY'), 'utf8')).toBe('replaced');
		expect(readFileSync(old, 'utf8')).toBe(value);
		// Nothing left beside it.
		expect(readdirSync(paths.keysDir)).toEqual(['EXAMPLE_KEY']);
		await expect(readKeyHere(paths, 'EXAMPLE_KEY')).resolves.toEqual(Buffer.from('replaced'));
		await expect(readKeyHere(paths, 'ABSENT_KEY')).resolves.toBeNull();
	});

	it('lists the names it holds and says which of those asked it holds, never a value', async () => {
		await setKeyHere(paths, 'SECOND_KEY', 'second');
		// Neither a write's temporary file nor a folder is a key.
		writeFileSync(path.join(paths.keysDir, 'SECOND_KEY.0123456789abcdef.tmp'), 'partial');
		mkdirSync(path.join(paths.keysDir, 'FOLDER'));
		await expect(keysHere(paths)).resolves.toEqual(['EXAMPLE_KEY', 'SECOND_KEY']);
		await expect(keysOnHere(paths, ['SECOND_KEY', 'ABSENT_KEY', 'FOLDER'])).resolves.toEqual([
			{key: 'SECOND_KEY', state: 'set'},
			{key: 'ABSENT_KEY', state: 'missing'},
			{key: 'FOLDER', state: 'missing'},
		]);
		await removeKeyHere(paths, 'SECOND_KEY');
		await removeKeyHere(paths, 'SECOND_KEY');
		expect(existsSync(file('SECOND_KEY'))).toBe(false);
		await expect(keysHere(soloCrewPaths({SOLOCREW_HOME: path.join(root, 'none yet')}))).resolves.toEqual([]);
	});

	it('reads no key from a named pipe or a folder by its name, without waiting for a writer', async () => {
		// Opening a pipe nothing writes to would wait until the test's time runs out.
		execFileSync('mkfifo', [file('PIPE_KEY')]);
		await expect(readKeyHere(paths, 'PIPE_KEY')).resolves.toBeNull();
		await expect(readKeyHere(paths, 'FOLDER')).resolves.toBeNull();
	});
});

describe('the keys a start gets', () => {
	// The sources the code that hands keys to starts would add, played by the test.
	const asked: Array<KeyStart> = [];
	let first: ReadonlyArray<KeyPair> = [];
	let second: ReadonlyArray<KeyPair> = [];
	addStartKeys((start) => {
		asked.push(start);
		return first;
	});
	addStartKeys(async () => second);
	const start: KeyStart = {
		id: 'local',
		device: 'local',
		claudeConfig: '/Users/someone/SoloCrew/harness/claude/steward',
	};

	it('gets none until a source gives some, then every source’s pairs, in order', async () => {
		await expect(startKeys(start)).resolves.toEqual([]);
		expect(asked).toEqual([start]);
		first = [{env: 'ANTHROPIC_AUTH_TOKEN', key: 'KIMI_API_KEY'}];
		second = [
			{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'},
			{env: 'ANTHROPIC_API_KEY', key: 'KIMI_API_KEY'},
		];
		await expect(startKeys(start)).resolves.toEqual([...first, ...second]);
	});

	it('fails a start whose pair names a variable or a key the rules refuse, without repeating it', async () => {
		for (const pair of [
			{env: 'PATH', key: 'KIMI_API_KEY'},
			{env: 'GIT_DIR', key: 'KIMI_API_KEY'},
			{env: 'KIMI', key: '../KIMI'},
			{env: 'KIMI', key: 'sk-a-value-by-mistake'},
		]) {
			second = [pair];
			const refusal = await startKeys(start).catch((error: Error) => error.message);
			expect(refusal).toBe('A start’s keys name an environment variable, or a key, SoloCrew doesn’t hand on');
		}
		second = [];
		first = [];
	});

	it('gives a pair two sources share once, and fails one variable given two keys or more names than a window takes', async () => {
		first = [{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'}];
		second = [
			{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'},
			{env: 'OTHER_TOKEN', key: 'SENTRY_TOKEN'},
		];
		await expect(startKeys(start)).resolves.toEqual([
			{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'},
			{env: 'OTHER_TOKEN', key: 'SENTRY_TOKEN'},
		]);
		// The window would keep whichever came last, or none when that key is missing.
		second = [{env: 'SENTRY_TOKEN', key: 'OTHER_KEY'}];
		await expect(startKeys(start)).rejects.toThrow('A start’s keys give one environment variable two keys');
		first = [];
		second = Array.from({length: 40}, (_pair, at) => ({env: `TOKEN_${at}_${'X'.repeat(100)}`, key: 'SENTRY_TOKEN'}));
		await expect(startKeys(start)).rejects.toThrow('A start’s keys are too many for its window, 4 KB of names at most');
		second = [];
	});
});
