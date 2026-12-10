// SPDX-License-Identifier: AGPL-3.0-or-later

import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readAgentUpdate, soloCrewPaths} from '@electron/main/SoloCrewHome';
import {
	CODEX_ACP,
	ensureCodexAcp,
	ensureOpenAb,
	OPENAB_WINDOW_SCRIPT,
	openAbAgent,
	openAbBaseUrl,
	openAbProgram,
	openAbRecord,
	openAbToml,
	openAbWindowArgs,
	terminate,
	tomlString,
} from '@electron/main/SoloCrewOpenAb';
import {classifyOpenAb, OPENAB_MARK, parseProcessTable} from '@electron/main/SoloCrewSprite';
import type {SoloCrewAgentRecord} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, describe, expect, it, vi} from 'vitest';

vi.mock('@electron/common/Logger', () => ({createChildLogger: () => ({info() {}, warn() {}})}));

const scratch = mkdtempSync(path.join(os.tmpdir(), 'solocrew-openab-'));
afterAll(() => rmSync(scratch, {recursive: true, force: true}));

const AGENT: SoloCrewAgentRecord = {
	id: '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a',
	name: 'Scout',
	harness: 'codex',
	maxSessions: 3,
	claudeConfig: '/Users/someone/SoloCrew/harness/codex/builder',
	mainFolder: '/Users/someone/SoloCrew/workspace/scout',
	extraFolders: [],
	device: 'local',
	chatMode: 'direct',
	provider: null,
	model: null,
	effort: 'max',
	applicationId: '1',
	botId: '1',
	guildId: '3',
	channelId: '4',
	ownerId: '5',
	ownerName: 'someone',
	apiUrl: 'https://chat.example.com/api/v10',
	skipPermissions: true,
};

describe('records', () => {
	const update = (value: unknown) => {
		const read = readAgentUpdate(value, [AGENT.claudeConfig]);
		if (read === null) throw new Error('Invalid agent update');
		return read;
	};

	it('holds an OpenAB agent to this Mac with Apple silicon, no extra folders, a server it reaches and its range', () => {
		expect(openAbRecord(AGENT, null, {}, 'arm64')).toEqual(AGENT);
		// A model provider is Claude Code's: one kept from a Claude agent goes with its model.
		expect(openAbRecord({...AGENT, provider: 'lmstudio', model: 'qwen3-coder'}, null, {}, 'arm64')).toEqual(AGENT);
		expect(() => openAbRecord({...AGENT, device: AGENT.id}, null, {}, 'arm64')).toThrow(/on this Mac only/);
		expect(() => openAbRecord(AGENT, null, {}, 'x64')).toThrow(/Apple silicon/);
		expect(() => openAbRecord({...AGENT, extraFolders: ['/Users/someone/notes']}, null, {}, 'arm64')).toThrow(
			/no extra folders/,
		);
		for (const apiUrl of ['https://api.example.com/v10', 'https://example.com/fluxer/api/v10']) {
			expect(() => openAbRecord({...AGENT, apiUrl}, null, {}, 'arm64')).toThrow(/origin followed by \/api\/v<n>/);
		}
		expect(openAbRecord({...AGENT, apiUrl: 'http://localhost:8088/api/v10'}, null, {}, 'arm64').apiUrl).toBe(
			'http://localhost:8088/api/v10',
		);
		// Codex and Grok take 1 to 5, Antigravity 1 or 2; a value sent outside that is refused, never put right.
		expect(openAbRecord(AGENT, null, update({maxSessions: 5}), 'arm64').maxSessions).toBe(5);
		expect(() => openAbRecord(AGENT, null, update({maxSessions: 6}), 'arm64')).toThrow(/1 to 5 conversations/);
		expect(() => openAbRecord(AGENT, null, update({maxSessions: 0}), 'arm64')).toThrow(/1 to 5 conversations/);
		expect(() => openAbRecord(AGENT, null, update({maxSessions: null}), 'arm64')).toThrow(/1 to 5 conversations/);
		const antigravity = {...AGENT, harness: 'antigravity' as const, maxSessions: 1};
		expect(() => openAbRecord(antigravity, null, update({maxSessions: 3}), 'arm64')).toThrow(/1 to 2 conversations/);
	});
});

describe('openab.toml', () => {
	const values = {
		baseUrl: 'https://chat.example.com',
		ownerId: '5',
		channelId: '4',
		command: '/Users/someone/.local/bin/agy',
		args: ['acp', '--stdio'],
		workingDir: '/Users/someone/SoloCrew/workspace/scout',
		env: {HOME: '/Users/someone/SoloCrew/harness/antigravity/builder'},
		maxSessions: 1,
	};

	it('answers its owner in its channel by its chat mode, in DMs, and elsewhere when mentioned, with the token left to OpenAB', () => {
		const direct = openAbToml({...values, chatMode: 'direct'});
		expect(direct).toBe(
			[
				'# Written by SoloCrew from the agent’s settings on every start: a change here is lost at the next one.',
				'[discord]',
				// biome-ignore lint/suspicious/noTemplateCurlyInString: OpenAB's own placeholder
				'bot_token = "${DISCORD_BOT_TOKEN}"',
				'base_url = "https://chat.example.com"',
				'allowed_users = ["5"]',
				'home_channels = ["4"]',
				'home_reply = "channel"',
				'allow_dm = true',
				'allow_user_messages = "mentions"',
				'allow_bot_messages = "off"',
				'thread_history_messages = 50',
				'',
				'[agent]',
				'command = "/Users/someone/.local/bin/agy"',
				'args = ["acp", "--stdio"]',
				'working_dir = "/Users/someone/SoloCrew/workspace/scout"',
				'',
				'[agent.env]',
				'HOME = "/Users/someone/SoloCrew/harness/antigravity/builder"',
				'',
				'[pool]',
				'max_sessions = 1',
				'',
			].join('\n'),
		);
		expect(openAbToml({...values, chatMode: 'thread'})).toContain('\nhome_reply = "thread"\n');
		// A forum's posts are its threads: no reply place to choose.
		expect(openAbToml({...values, chatMode: 'forum'})).not.toContain('home_reply');
	});

	it('writes every value as an escaped string OpenAB can’t expand, so no folder name brings the token in', () => {
		// biome-ignore lint/suspicious/noTemplateCurlyInString: the attack being tested
		const awkward = '/Users/someone/a "b" \\c ${DISCORD_BOT_TOKEN} $HOME\u0001';
		const toml = openAbToml({...values, chatMode: 'direct', workingDir: awkward, env: {CODEX_HOME: awkward}});
		const written = '"/Users/someone/a \\"b\\" \\\\c \\u0024{DISCORD_BOT_TOKEN} \\u0024HOME\\u0001"';
		expect(toml).toContain(`working_dir = ${written}\n`);
		expect(toml).toContain(`CODEX_HOME = ${written}\n`);
		// OpenAB's own expansion of the raw text finds its one placeholder, the token's.
		// biome-ignore lint/suspicious/noTemplateCurlyInString: OpenAB's placeholder, as the file has it
		expect(toml.match(/\$\{\w+\}/g)).toEqual(['${DISCORD_BOT_TOKEN}']);
		expect(tomlString('説明')).toBe('"説明"');
		expect(() => openAbToml({...values, chatMode: 'direct', env: {'A B': 'x'}})).toThrow(
			/Invalid environment variable name/,
		);
		// biome-ignore lint/suspicious/noTemplateCurlyInString: what OpenAB would read from its environment
		expect(() => openAbToml({...values, chatMode: 'direct', env: {HOME: '${DISCORD_BOT_TOKEN}'}})).toThrow(
			/Invalid value of HOME/,
		);
		expect(() => tomlString('a\u0000b')).toThrow(/NUL/);
	});

	it('starts each CLI speaking ACP with its config, and Codex through codex-acp under bun', () => {
		const home = '/Users/someone';
		const folder = (platform: string) => `/Users/someone/SoloCrew/harness/${platform}/builder`;
		expect(openAbAgent('antigravity', '/Users/someone/.local/bin/agy', null, home, folder('antigravity'))).toEqual({
			command: '/Users/someone/.local/bin/agy',
			args: ['acp', '--stdio'],
			// Its HOME is its config, where it keeps its sign-in in a file of its own.
			env: {HOME: folder('antigravity'), AGY_CLI_FORCE_FILE_TOKEN_STORAGE: 'true', AGY_CLI_DISABLE_AUTO_UPDATE: 'true'},
		});
		expect(openAbAgent('grok', '/Users/someone/.grok/bin/grok', null, home, folder('grok'))).toEqual({
			command: '/Users/someone/.grok/bin/grok',
			args: ['agent', 'stdio'],
			env: {HOME: home, GROK_HOME: folder('grok')},
		});
		const codexAcp = {bun: '/opt/homebrew/bin/bun', folder: '/Users/someone/.solocrew/tools/codex-acp/current'};
		// With its own bunfig and no .env file: bun would otherwise read the main folder's, where OpenAB runs it.
		const bunArgs = [
			`--config=${codexAcp.folder}/bunfig.toml`,
			'--no-env-file',
			`${codexAcp.folder}/node_modules/@agentclientprotocol/codex-acp/dist/index.js`,
		];
		// And the Codex it carries, which codex-acp then starts itself, not through a second bun without those flags.
		const codexPath = `${codexAcp.folder}/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex`;
		expect(openAbAgent('codex', '/opt/homebrew/bin/codex', codexAcp, home, folder('codex'))).toEqual({
			command: '/opt/homebrew/bin/bun',
			args: bunArgs,
			env: {HOME: home, CODEX_HOME: folder('codex'), CODEX_PATH: codexPath},
		});
		expect(() => openAbAgent('codex', '/opt/homebrew/bin/codex', null, home, folder('codex'))).toThrow(/codex-acp/);
		const toml = openAbToml({
			...values,
			chatMode: 'direct',
			...openAbAgent('codex', 'codex', codexAcp, home, folder('codex')),
		});
		expect(toml).toContain(
			`[agent]\ncommand = "/opt/homebrew/bin/bun"\nargs = ["${bunArgs.join('", "')}"]\nworking_dir = "${values.workingDir}"\n\n[agent.env]\nHOME = "${home}"\nCODEX_HOME = "${folder('codex')}"\nCODEX_PATH = "${codexPath}"\n`,
		);
	});

	it('takes the server’s origin for base_url only when the API is at /api/v<n> there', () => {
		expect(openAbBaseUrl('https://chat.example.com/api/v10')).toBe('https://chat.example.com');
		expect(openAbBaseUrl('https://chat.example.com:8443/api/v9')).toBe('https://chat.example.com:8443');
		expect(openAbBaseUrl('http://127.0.0.1:8088/api/v10')).toBe('http://127.0.0.1:8088');
		expect(openAbBaseUrl('http://[::1]:8088/api/v10')).toBe('http://[::1]:8088');
		// As OpenAB holds it: the token goes with every request.
		expect(openAbBaseUrl('http://192.0.2.5/api/v10')).toBeNull();
		// Discord's own hosts, which OpenAB refuses as a base_url, under any name and with a final dot.
		expect(openAbBaseUrl('https://discord.com/api/v10')).toBeNull();
		expect(openAbBaseUrl('https://canary.discord.com./api/v10')).toBeNull();
		expect(openAbBaseUrl('https://notdiscord.com/api/v10')).toBe('https://notdiscord.com');
		expect(openAbBaseUrl('https://someone:secret@chat.example.com/api/v10')).toBeNull();
		expect(openAbBaseUrl('https://chat.example.com/api/v10?x=1')).toBeNull();
		expect(openAbBaseUrl('https://api.example.com/v10')).toBeNull();
		expect(openAbBaseUrl('https://example.com/fluxer/api/v10')).toBeNull();
		expect(openAbBaseUrl('not a url')).toBeNull();
	});
});

describe('the window script, in every login shell', () => {
	const folder = mkdtempSync(path.join(scratch, 'window-'));
	const state = path.join(folder, 'state');
	const main = path.join(folder, "it's main");
	const bin = path.join(folder, 'extra bin');
	mkdirSync(state);
	mkdirSync(main);
	mkdirSync(bin);
	const out = path.join(folder, 'out.txt');
	// Stands in for openab and writes down what it was started with and in, each on a line of its own.
	const openab = path.join(folder, 'openab');
	writeFileSync(
		openab,
		[
			'#!/bin/sh',
			'{',
			'for a; do printf "arg=%s\\n" "$a"; done',
			'printf "cwd=%s\\n" "$(pwd)"',
			'/usr/bin/env | /usr/bin/sort',
			`} > "${out}"`,
			'',
		].join('\n'),
	);
	chmodSync(openab, 0o755);
	const token = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only';
	const shells = ['/bin/sh', '/bin/bash', '/bin/zsh', '/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'];

	function launch(shell: string, env: Record<string, string> = {}): string {
		rmSync(out, {force: true});
		execFileSync(shell, ['-c', OPENAB_WINDOW_SCRIPT], {
			stdio: 'ignore',
			env: {
				// An empty entry and a relative one, which would find programs in the main folder: OpenAB gets none.
				PATH: '/usr/bin:/bin::.',
				HOME: '/Users/someone',
				USER: 'someone',
				LOGNAME: 'someone',
				SHELL: '/usr/bin/true',
				// Left behind by the tmux server or a startup file: none of them reaches OpenAB.
				DISCORD_BOT_TOKEN: 'inherited-token',
				SOLOCREW_BOT_TOKEN: 'inherited-token',
				TELEGRAM_BOT_TOKEN: 'someone-elses-bot',
				OPENAB_SOCK: '/tmp/openab.sock',
				RUST_LOG: 'trace',
				SOLOCREW_PATH: `/usr/bin:/bin:${bin}`,
				SOLOCREW_WORKSPACE: main,
				SOLOCREW_STATE_DIR: state,
				SOLOCREW_OPENAB: openab,
				...env,
			},
		});
		return existsSync(out) ? readFileSync(out, 'utf8') : '';
	}

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		it(`${path.basename(shell)}: runs openab in the main folder with the .env’s token, its own HOME and socket, and nothing inherited`, () => {
			writeFileSync(
				path.join(state, '.env'),
				`SOLOCREW_BOT_TOKEN=${token}\nDISCORD_API_URL=https://chat.example.com/api/v10\n`,
			);
			const lines = launch(shell).split('\n');
			expect(lines.filter((line) => line.startsWith('arg=') || line.startsWith('cwd='))).toEqual([
				'arg=run',
				'arg=-c',
				`arg=${state}/openab.toml`,
				`cwd=${main}`,
			]);
			const env = new Map(
				lines
					.filter((line) => line.includes('='))
					.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
			);
			expect(env.get('DISCORD_BOT_TOKEN')).toBe(token);
			expect(env.get('HOME')).toBe(state);
			expect(env.get('OPENAB_SOCK')).toBe(`${state}/ctl.sock`);
			expect(env.get('PATH')).toBe(`/usr/bin:/bin:${bin}`);
			expect(env.get('USER')).toBe('someone');
			for (const name of [
				'SOLOCREW_BOT_TOKEN',
				'TELEGRAM_BOT_TOKEN',
				'RUST_LOG',
				'SHELL',
				'SOLOCREW_PATH',
				'SOLOCREW_STATE_DIR',
				'SOLOCREW_OPENAB',
			]) {
				expect(env.has(name)).toBe(false);
			}
		});

		it(`${path.basename(shell)}: runs openab nowhere else, and not without a token`, () => {
			writeFileSync(path.join(state, '.env'), 'DISCORD_API_URL=https://chat.example.com/api/v10\n');
			expect(launch(shell)).toBe('');
			writeFileSync(path.join(state, '.env'), `SOLOCREW_BOT_TOKEN=${token}\n`);
			expect(launch(shell, {SOLOCREW_WORKSPACE: path.join(folder, 'gone')})).toBe('');
		});
	}
});

describe('installing the tools', () => {
	/** A release archive like the fork's, holding an openab that prints `prints` for --version, and its hash. */
	function fakeRelease(name: string, prints: string, contents?: string) {
		const folder = mkdtempSync(path.join(scratch, `release-${name}-`));
		const files = path.join(folder, 'files');
		mkdirSync(files);
		writeFileSync(path.join(files, 'openab'), `#!/bin/sh\n[ "$1" = --version ] && echo "${prints}"\n`);
		chmodSync(path.join(files, 'openab'), 0o755);
		writeFileSync(path.join(files, 'LICENSE'), 'MIT\n');
		const archive = path.join(folder, 'openab.tar.gz');
		if (contents === undefined) execFileSync('/usr/bin/tar', ['-czf', archive, '-C', files, 'openab', 'LICENSE']);
		else writeFileSync(archive, contents);
		const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
		return {version: '0.10.1-1', url: `file://${archive}`, sha256, prints: 'openab 0.10.1'};
	}
	const home = () => soloCrewPaths({SOLOCREW_HOME: mkdtempSync(path.join(scratch, 'home-'))});
	const searchPath = '/usr/bin:/bin';

	it('downloads the pinned release once, checks its hash and --version, and points current at it', async () => {
		const paths = home();
		const release = fakeRelease('good', 'openab 0.10.1');
		const program = await ensureOpenAb(paths, searchPath, release);
		expect(program).toBe(openAbProgram(paths));
		expect(readlinkSync(path.join(paths.home, 'tools', 'openab', 'current'))).toBe(path.join('releases', '0.10.1-1'));
		expect(execFileSync(program, ['--version'], {encoding: 'utf8'})).toBe('openab 0.10.1\n');
		expect(statSync(path.join(paths.home, 'tools')).mode & 0o777).toBe(0o700);
		// No download folder is left behind.
		expect(readdirOf(paths.home).filter((entry) => entry.includes('install'))).toEqual([]);
		// The version there runs: nothing is downloaded again, even from an address that has nothing.
		await expect(ensureOpenAb(paths, searchPath, {...release, url: 'file:///nowhere/openab.tar.gz'})).resolves.toBe(
			program,
		);
	});

	it('refuses a download whose hash isn’t the release’s, and an archive that doesn’t unpack or run', async () => {
		const paths = home();
		const release = fakeRelease('good', 'openab 0.10.1');
		await expect(ensureOpenAb(paths, searchPath, {...release, sha256: '0'.repeat(64)})).rejects.toThrow(
			/the download isn’t the release SoloCrew expects/,
		);
		const broken = fakeRelease('broken', '', 'not a tar archive');
		await expect(ensureOpenAb(paths, searchPath, broken)).rejects.toThrow(/Couldn’t unpack OpenAB/);
		const other = fakeRelease('other', 'openab 0.9.0');
		await expect(ensureOpenAb(paths, searchPath, other)).rejects.toThrow(/doesn’t run/);
		await expect(ensureOpenAb(paths, searchPath, {...release, url: 'file:///nowhere/openab.tar.gz'})).rejects.toThrow(
			/Couldn’t download OpenAB/,
		);
		expect(existsSync(path.join(paths.home, 'tools', 'openab', 'current'))).toBe(false);
		expect(readdirOf(paths.home).filter((entry) => entry.includes('install'))).toEqual([]);
		// A release folder that doesn't run is replaced, and current pointed at it again.
		await ensureOpenAb(paths, searchPath, release);
		writeFileSync(path.join(paths.home, 'tools', 'openab', 'releases', '0.10.1-1', 'openab'), '#!/bin/sh\nexit 1\n');
		await expect(ensureOpenAb(paths, searchPath, release)).resolves.toBe(openAbProgram(paths));
		expect(execFileSync(openAbProgram(paths), ['--version'], {encoding: 'utf8'})).toBe('openab 0.10.1\n');
	});

	it('installs codex-acp with bun into a folder of its own, once, with a bunfig of its own', async () => {
		const paths = home();
		// No .env loading, and a flat install whatever the account's own bunfig says.
		const bunfig = 'env = false\n\n[install]\nlinker = "hoisted"\n';
		// Plays bun: --config and --no-env-file come first, and as bun does it ends on a --config file that
		// isn't there; `add` makes the package where it runs, with the Codex it carries, and the entry point
		// answers --version, and `cli -V` only by running the Codex CODEX_PATH names, as codex-acp does.
		const bun = path.join(scratch, 'bun');
		const log = path.join(scratch, 'bun.log');
		// The chip it says it runs on, Apple silicon's unless this file says otherwise.
		const chip = path.join(scratch, 'bun-chip');
		const codexBin = 'node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin';
		writeFileSync(
			bun,
			[
				'#!/bin/sh',
				`echo "$PWD $*" >> "${log}"`,
				'while :; do',
				'  case $1 in',
				'    --config=*) [ -f "$(echo "$1" | sed s/^--config=//)" ] || exit 1; shift ;;',
				'    --no-env-file) shift ;;',
				'    *) break ;;',
				'  esac',
				'done',
				`[ "$1" = -e ] && { cat "${chip}" 2>/dev/null || echo arm64; exit 0; }`,
				'if [ "$1" = add ]; then',
				'  [ -f package.json ] && [ -f bunfig.toml ] || exit 3',
				'  mkdir -p node_modules/@agentclientprotocol/codex-acp/dist',
				`  printf '%s\\n' 'console.log("@agentclientprotocol/codex-acp ${CODEX_ACP.version}")' > node_modules/@agentclientprotocol/codex-acp/dist/index.js`,
				`  mkdir -p ${codexBin}`,
				`  printf '%s\\n' '#!/bin/sh' '[ "$1" = -V ] && echo "codex-cli 0.172.0"' > ${codexBin}/codex`,
				`  chmod +x ${codexBin}/codex`,
				'  exit 0',
				'fi',
				'[ -f "$1" ] && grep -q codex-acp "$1" || exit 1',
				'[ "$2" = --version ] && { echo "@agentclientprotocol/codex-acp 2.13.0"; exit 0; }',
				'[ "$2 $3" = "cli -V" ] && exec "$CODEX_PATH" -V',
				'exit 1',
				'',
			].join('\n'),
		);
		chmodSync(bun, 0o755);
		const current = path.join(paths.home, 'tools', 'codex-acp', 'current');
		await expect(ensureCodexAcp(paths, bun, searchPath)).resolves.toBe(current);
		expect(readFileSync(log, 'utf8')).toContain(`add --exact ${CODEX_ACP.name}@${CODEX_ACP.version}`);
		expect(readFileSync(path.join(current, 'bunfig.toml'), 'utf8')).toBe(bunfig);
		const adds = () =>
			readFileSync(log, 'utf8')
				.split('\n')
				.filter((line) => line.includes(' add ')).length;
		await ensureCodexAcp(paths, bun, searchPath);
		expect(adds()).toBe(1);
		// Checked as the agent runs it: with that bunfig, no .env file, and its Codex too.
		const release = path.join(paths.home, 'tools', 'codex-acp', 'releases', CODEX_ACP.version);
		expect(readFileSync(log, 'utf8')).toContain(
			` --config=${release}/bunfig.toml --no-env-file ${release}/node_modules/@agentclientprotocol/codex-acp/dist/index.js cli -V\n`,
		);
		// A release without its bunfig.toml doesn't run, and is installed again.
		rmSync(path.join(release, 'bunfig.toml'));
		await ensureCodexAcp(paths, bun, searchPath);
		expect(adds()).toBe(2);
		expect(readFileSync(path.join(current, 'bunfig.toml'), 'utf8')).toBe(bunfig);
		// An Intel bun would install Intel's Codex, which CODEX_PATH doesn't name: refused before it adds anything.
		rmSync(path.join(release, 'bunfig.toml'));
		writeFileSync(chip, 'x64\n');
		await expect(ensureCodexAcp(paths, bun, searchPath)).rejects.toThrow(/bun for Apple silicon/);
		expect(adds()).toBe(2);
	});
});

function readdirOf(folder: string): Array<string> {
	return existsSync(folder) ? readdirSync(folder) : [];
}

describe('an OpenAB agent’s status', () => {
	const openab = '/Users/someone/.solocrew/tools/openab/current/openab';
	const shell = `/bin/zsh -l -i -c ${OPENAB_WINDOW_SCRIPT}`;

	it('is running while SoloCrew’s openab runs in the window, or the window’s shell is on its way to it', () => {
		const running = parseProcessTable(
			[
				`  700     1 ${shell}`,
				`  701   700 ${openab} run -c /Users/someone/.solocrew/data/agents/x/openab.toml`,
				'  702   701 /Users/someone/.local/bin/agy acp --stdio',
			].join('\n'),
		);
		expect(classifyOpenAb(false, 700, running, openab)).toBe('running');
		expect(classifyOpenAb(false, 700, parseProcessTable(`  700     1 ${shell}`), openab)).toBe('running');
		expect(OPENAB_WINDOW_SCRIPT).toContain(OPENAB_MARK);
	});

	it('has failed once OpenAB exited and the login shell took over, or the pane is dead', () => {
		const exited = parseProcessTable('  700     1 -zsh');
		expect(classifyOpenAb(false, 700, exited, openab)).toBe('failed');
		expect(classifyOpenAb(true, 700, parseProcessTable(`  700     1 ${shell}`), openab)).toBe('failed');
		// An openab of someone else's, or SoloCrew's elsewhere, isn't the agent.
		const other = parseProcessTable(
			['  700     1 -zsh', '  701   700 /opt/homebrew/bin/openab run -c config.toml'].join('\n'),
		);
		expect(classifyOpenAb(false, 700, other, openab)).toBe('failed');
		const elsewhere = parseProcessTable(['  700     1 -zsh', `  801     1 ${openab} run -c other.toml`].join('\n'));
		expect(classifyOpenAb(false, 700, elsewhere, openab)).toBe('failed');
	});
});

describe('openAbWindowArgs', () => {
	it('opens a login shell in the main folder and hands the script its values in variables of its own', () => {
		const launch = {
			shell: '/bin/zsh',
			window: 'Scout #1',
			workspace: '/Users/someone/SoloCrew/workspace/scout #1',
			stateDir: '/Users/someone/.solocrew/data/agents/x',
			searchPath:
				'/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/Users/someone/.local/bin:/Users/someone/.solocrew/bin',
			openab: '/Users/someone/.solocrew/tools/openab/current/openab',
		};
		expect(openAbWindowArgs({socket: null, session: 'solocrew'}, launch, true)).toEqual([
			'new-window',
			'-d',
			'-t',
			'=solocrew:',
			'-n',
			'Scout ##1',
			'-P',
			'-F',
			'#{window_id}',
			'-c',
			'/Users/someone/SoloCrew/workspace/scout ##1',
			'-e',
			`SOLOCREW_PATH=${launch.searchPath}`,
			'-e',
			`SOLOCREW_WORKSPACE=${launch.workspace}`,
			'-e',
			`SOLOCREW_STATE_DIR=${launch.stateDir}`,
			'-e',
			`SOLOCREW_OPENAB=${launch.openab}`,
			'--',
			'/bin/zsh',
			'-l',
			'-i',
			'-c',
			OPENAB_WINDOW_SCRIPT,
		]);
		expect(openAbWindowArgs({socket: null, session: 'solocrew'}, launch, false).slice(0, 6)).toEqual([
			'new-session',
			'-d',
			'-s',
			'solocrew',
			'-n',
			'Scout ##1',
		]);
		// One quoted word in every login shell: the inner script has no quote of its own.
		expect(OPENAB_WINDOW_SCRIPT.split("'")).toHaveLength(3);
		expect(OPENAB_WINDOW_SCRIPT).not.toContain('\\');
	});
});

describe('terminate', () => {
	it('waits for a process that exits on SIGTERM, and gives up on one that ignores it', async () => {
		const exits = spawn('/bin/sleep', ['30']);
		expect(await terminate(exits.pid as number, 5_000)).toBe(true);
		// Says when its trap is set, so a slow machine's SIGTERM never comes before it.
		const stubborn = spawn('/bin/sh', ['-c', 'trap "" TERM; echo ready; while :; do sleep 1; done']);
		await new Promise((resolve) => stubborn.stdout.once('data', resolve));
		try {
			expect(await terminate(stubborn.pid as number, 500)).toBe(false);
		} finally {
			stubborn.kill('SIGKILL');
		}
		// Gone already: nothing to wait for.
		expect(await terminate(exits.pid as number, 500)).toBe(true);
	});
});
