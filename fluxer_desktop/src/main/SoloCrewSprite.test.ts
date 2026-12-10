// SPDX-License-Identifier: AGPL-3.0-or-later

import {execFileSync, spawnSync} from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {chatModeInstructions} from '@electron/main/SoloCrewChatModes';
import {agentStateDir, type SoloCrewPaths, soloCrewPaths} from '@electron/main/SoloCrewHome';
import {isKeyEnv, type KeyPair, keysVariable} from '@electron/main/SoloCrewKeys';
import {
	agentWindow,
	attachCommand,
	CLAUDE_SETTINGS_FILE,
	channelsBlockedBy,
	checkSprite,
	classifySprite,
	claudeEnvironment,
	DISCORD_PLUGIN,
	findSpriteWindow,
	LMSTUDIO_STEP,
	lmStudioModelsHere,
	loginCommand,
	PANE_FORMAT,
	parseProbedPath,
	parseProcessTable,
	runsWithoutAsking,
	type SpriteStart,
	STEWARD_WINDOW,
	spriteStatus,
	spriteWindowArgs,
	startSprite,
	stopSprite,
	tmuxArgument,
	tmuxTarget,
	WINDOW_SCRIPT,
	type WindowOwner,
	windowArgs,
} from '@electron/main/SoloCrewSprite';
import type {SoloCrewStatus} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {lmStudioEnvironment} from '@fluxer/desktop_ipc/src/SoloCrewProviders';
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

interface FakeCall {
	readonly file: string;
	readonly args: ReadonlyArray<string>;
	readonly env: NodeJS.ProcessEnv;
	readonly cwd?: string;
}

interface FakeReply {
	readonly code?: number;
	readonly stdout?: string;
	readonly stderr?: string;
	/** Killed at its timeout, as execFile reports one. */
	readonly killed?: boolean;
}

// The app starts every command through execFile. Tests that set `reply` answer for it, so nothing
// runs and nothing is downloaded; a program that isn't on disk fails as it would for real. A reply
// may come later, as a promise.
const fake = vi.hoisted(() => ({
	calls: [] as Array<FakeCall>,
	warnings: [] as Array<string>,
	// Each warning with what it was logged with, as the log holds it.
	logged: [] as Array<string>,
	reply: (_call: FakeCall): FakeReply | Promise<FakeReply> => ({code: 99}),
}));

vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => ({
		info() {},
		warn(message: string, meta?: unknown) {
			fake.warnings.push(message);
			fake.logged.push(`${message} ${JSON.stringify(meta ?? null)}`);
		},
	}),
}));

vi.mock('node:child_process', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:child_process')>();
	const {existsSync: exists} = await import('node:fs');
	type Callback = (
		error: (Error & {code?: number | string; killed?: boolean}) | null,
		stdout: string,
		stderr: string,
	) => void;
	return {
		...actual,
		execFile: (
			file: string,
			args: ReadonlyArray<string>,
			options: {env: NodeJS.ProcessEnv; cwd?: string},
			callback: Callback,
		) => {
			const call = {file, args, env: options.env, cwd: options.cwd};
			fake.calls.push(call);
			setImmediate(async () => {
				if (!exists(file)) {
					callback(Object.assign(new Error(`spawn ${file} ENOENT`), {code: 'ENOENT'}), '', '');
					return;
				}
				const {code = 0, stdout = '', stderr = '', killed = false} = await fake.reply(call);
				if (killed) callback(Object.assign(new Error('killed'), {killed: true}), stdout, stderr);
				else callback(code === 0 ? null : Object.assign(new Error(`exit ${code}`), {code}), stdout, stderr);
			});
			return {stdin: null};
		},
	};
});

const HOME = '/Users/someone';
const AGENT = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
const OTHER = '7d3f9e1b-2a4c-4b6d-8e0f-a1b2c3d4e5f6';
const launch = {
	shell: '/bin/zsh',
	window: 'steward',
	claudeConfig: '/Users/someone/Claude Configs/work',
	stateDir: '/Users/someone/.solocrew/data/steward',
	binDir: '/Users/someone/.solocrew/bin',
	workspace: '/Users/someone/SoloCrew',
	extraFolders: [],
	skipPermissions: false,
	provider: null,
	model: null,
	effort: null,
	instructions: '',
	keyDir: '/Users/someone/.solocrew/data/keys',
	keys: [],
};
// The script the window hands /bin/sh: what WINDOW_SCRIPT quotes.
const LAUNCH_SCRIPT = WINDOW_SCRIPT.slice(WINDOW_SCRIPT.indexOf("'") + 1, WINDOW_SCRIPT.lastIndexOf("'"));

describe('tmux target', () => {
	it('uses the default socket and the solocrew session unless told otherwise', () => {
		expect(tmuxTarget({})).toEqual({socket: null, session: 'solocrew'});
		expect(attachCommand(tmuxTarget({}), STEWARD_WINDOW.target)).toBe("tmux attach -t '=solocrew:=steward'");
		const test = tmuxTarget({SOLOCREW_TMUX_SOCKET: 'test-socket', SOLOCREW_TMUX_SESSION: 'solocrew-test'});
		expect(attachCommand(test, STEWARD_WINDOW.target)).toBe("tmux -L test-socket attach -t '=solocrew-test:=steward'");
	});

	it('attaches to the marked window by its ID, which still works after a rename', () => {
		expect(attachCommand(tmuxTarget({}), '@12')).toBe("tmux attach -t '=solocrew:@12'");
	});

	it('ignores names tmux would read as something else', () => {
		expect(tmuxTarget({SOLOCREW_TMUX_SOCKET: '../x', SOLOCREW_TMUX_SESSION: 'a:b'})).toEqual({
			socket: null,
			session: 'solocrew',
		});
	});

	it('opens just the session for an agent without a window ID, since tmux reads a name as other things', () => {
		const target = agentWindow({id: AGENT, name: 'Scout.0'}).target;
		expect(attachCommand(tmuxTarget({}), target)).toBe("tmux attach -t '=solocrew:'");
	});
});

describe('spriteWindowArgs', () => {
	it('opens a login shell in the workspace and hands it the values in its own variables', () => {
		expect(spriteWindowArgs({socket: null, session: 'solocrew'}, launch, false)).toEqual([
			'new-session',
			'-d',
			'-s',
			'solocrew',
			'-n',
			'steward',
			'-P',
			'-F',
			'#{window_id}',
			'-c',
			'/Users/someone/SoloCrew',
			'-e',
			'SOLOCREW_CLAUDE_CONFIG_DIR=/Users/someone/Claude Configs/work',
			'-e',
			'SOLOCREW_DISCORD_STATE_DIR=/Users/someone/.solocrew/data/steward',
			'-e',
			'SOLOCREW_SKIP_PERMISSIONS=0',
			'-e',
			'SOLOCREW_EXTRA_PATH=/Users/someone/.solocrew/bin',
			'-e',
			'SOLOCREW_ADD_DIRS=',
			'-e',
			'SOLOCREW_WORKSPACE=/Users/someone/SoloCrew',
			// The Steward's launch has no model, effort or instructions.
			'-e',
			'SOLOCREW_MODEL=',
			'-e',
			'SOLOCREW_EFFORT=',
			'-e',
			'SOLOCREW_INSTRUCTIONS=',
			// Nor any key, though the folder is always named.
			'-e',
			'SOLOCREW_KEY_DIR=/Users/someone/.solocrew/data/keys',
			'-e',
			'SOLOCREW_KEYS=',
			// Nor a model provider's environment or LM Studio's step.
			'-e',
			'SOLOCREW_PROVIDER_ENV=',
			'-e',
			'SOLOCREW_LMSTUDIO_MODEL=',
			'-e',
			'SOLOCREW_LMSTUDIO_STEP=',
			'--',
			'/bin/zsh',
			'-l',
			'-i',
			'-c',
			WINDOW_SCRIPT,
		]);
	});

	it('hands the model, effort and instructions to the window in variables of their own', () => {
		const instructions = 'Reply in a "thread" $(touch x) `x` #1';
		const args = spriteWindowArgs(
			{socket: null, session: 'solocrew'},
			{...launch, model: 'sonnet', effort: 'high', instructions},
			false,
		);
		expect(args).toContain('SOLOCREW_MODEL=sonnet');
		expect(args).toContain('SOLOCREW_EFFORT=high');
		expect(args).toContain(`SOLOCREW_INSTRUCTIONS=${instructions}`);
	});

	it('hands the window the start’s keys by name only, each pair as env=key', () => {
		const keys = [
			{env: 'ANTHROPIC_AUTH_TOKEN', key: 'KIMI_API_KEY'},
			{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'},
		];
		const args = spriteWindowArgs({socket: null, session: 'solocrew'}, {...launch, keys}, false);
		expect(args).toContain('SOLOCREW_KEYS=ANTHROPIC_AUTH_TOKEN=KIMI_API_KEY SENTRY_TOKEN=SENTRY_TOKEN');
		expect(args).toContain('SOLOCREW_KEY_DIR=/Users/someone/.solocrew/data/keys');
	});

	it('adds a window to an existing session', () => {
		expect(spriteWindowArgs({socket: 'x', session: 'solocrew'}, launch, true).slice(0, 6)).toEqual([
			'new-window',
			'-d',
			'-t',
			'=solocrew:',
			'-n',
			'steward',
		]);
	});

	it('doubles # in the folder, which tmux would otherwise read as a format', () => {
		const args = spriteWindowArgs(
			{socket: null, session: 'solocrew'},
			{...launch, workspace: '/Users/a/#1 a#{S}b'},
			false,
		);
		expect(args[args.indexOf('-c') + 1]).toBe('/Users/a/##1 a##{S}b');
	});

	it('leaves the config empty for the default one and passes the permission choice', () => {
		const args = spriteWindowArgs(
			{socket: null, session: 'solocrew'},
			{...launch, claudeConfig: path.join(os.homedir(), '.claude'), skipPermissions: true},
			false,
		);
		expect(args).toContain('SOLOCREW_CLAUDE_CONFIG_DIR=');
		expect(args).toContain('SOLOCREW_SKIP_PERMISSIONS=1');
	});

	it('keeps every value out of the shell script', () => {
		expect(WINDOW_SCRIPT).not.toContain(launch.claudeConfig);
		expect(LAUNCH_SCRIPT).not.toMatch(/['\\]/);
	});

	it('hands no key in a variable the window script sets or unsets itself', () => {
		// fork: but a model provider's, which the script unsets and sets before it exports the keys, so a provider's
		// key goes in one of them (its ANTHROPIC_AUTH_TOKEN).
		const provider = WINDOW_SCRIPT.match(/"\$SOLOCREW_PROVIDER_ENV" \] && unset ([A-Z_ ]+);/)?.[1].split(' ') ?? [];
		expect(provider).toEqual(expect.arrayContaining(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']));
		const own = [
			...[...WINDOW_SCRIPT.matchAll(/unset ([A-Z_ ]+);/g)].flatMap((match) => match[1].split(' ')),
			...[...WINDOW_SCRIPT.matchAll(/export ([A-Z_]+)=/g)].map((match) => match[1]),
			// cd sets both, in every shell /bin/sh may be.
			...(/\bcd /.test(WINDOW_SCRIPT) ? ['PWD', 'OLDPWD'] : []),
		].filter((name) => !provider.includes(name));
		expect(own).toEqual(expect.arrayContaining(['CLAUDE_CODE_EFFORT_LEVEL', 'IFS']));
		for (const name of own) expect(isKeyEnv(name), name).toBe(false);
	});

	it('shows a login command that quotes the config folder', () => {
		expect(loginCommand(`${HOME}/.claude`, HOME)).toBe('claude auth login');
		expect(loginCommand(`${HOME}/it's mine`, HOME)).toBe(`CLAUDE_CONFIG_DIR='${HOME}/it'\\''s mine' claude auth login`);
	});

	it('leaves CLAUDE_CONFIG_DIR unset for the default config', () => {
		expect(claudeEnvironment(`${HOME}/.claude`, HOME)).toEqual({});
		expect(claudeEnvironment(`${HOME}/.claude/`, HOME)).toEqual({});
		expect(claudeEnvironment(`${HOME}/work`, HOME)).toEqual({CLAUDE_CONFIG_DIR: `${HOME}/work`});
	});

	it('names an agent’s window after it and opens it in its main folder, with its own state folder', () => {
		const stateDir = `/Users/someone/.solocrew/data/agents/${AGENT}`;
		const args = spriteWindowArgs(
			{socket: null, session: 'solocrew'},
			{
				...launch,
				window: 'Scout #1',
				workspace: '/Users/someone/SoloCrew/workspace/scout',
				stateDir,
				extraFolders: ['/Users/someone/notes', '/Volumes/Shared Drive/docs'],
			},
			true,
		);
		// tmux expands formats in -n too.
		expect(args.slice(0, 6)).toEqual(['new-window', '-d', '-t', '=solocrew:', '-n', 'Scout ##1']);
		expect(args[args.indexOf('-c') + 1]).toBe('/Users/someone/SoloCrew/workspace/scout');
		expect(args).toContain(`SOLOCREW_DISCORD_STATE_DIR=${stateDir}`);
		expect(args).toContain('SOLOCREW_ADD_DIRS=/Users/someone/notes\t/Volumes/Shared Drive/docs');
	});

	it('keeps the longest window, an LM Studio agent’s, well within one tmux command, here and on a device', () => {
		// 4 KB of extra folders, # and non-ASCII in every path, the longest instructions, a model key of 200, and
		// the most key pairs a start takes (SoloCrewKeys), 1 KB of names.
		const folder = (at: number) => `/Users/someone/Projects #${at}/資料夾-${'x'.repeat(40)}`;
		const extraFolders: Array<string> = [];
		while (Buffer.byteLength([...extraFolders, folder(extraFolders.length)].join('\t')) <= 4096) {
			extraFolders.push(folder(extraFolders.length));
		}
		const channelId = '9'.repeat(19);
		const instructions = [chatModeInstructions('thread', channelId), chatModeInstructions('forum', channelId)].sort(
			(a, b) => b.length - a.length,
		)[0];
		const keys: Array<KeyPair> = [];
		const pair = (at: number) => ({env: `CONNECTOR_${at}_TOKEN`, key: `CONNECTOR_${at}_KEY`});
		while (Buffer.byteLength(keysVariable([...keys, pair(keys.length)])) <= 1024) keys.push(pair(keys.length));
		const longest = {
			...launch,
			window: `小助手 #1 ${'w'.repeat(40)}`,
			claudeConfig: `/Users/someone/Claude Configs/工作 #2/${'c'.repeat(80)}`,
			stateDir: `/Users/someone/.solocrew/data/agents/${AGENT}`,
			binDir: '/opt/homebrew/bin:/Users/someone/.local/bin:/Users/someone/.solocrew/bin',
			workspace: `/Users/someone/SoloCrew/workspace/專案 #3/${'m'.repeat(80)}`,
			extraFolders,
			skipPermissions: true,
			provider: 'lmstudio',
			model: 'q'.repeat(200),
			effort: 'max',
			instructions: instructions ?? '',
			keyDir: `/Users/someone/.solocrew/data/keys`,
			keys,
		} as const;
		const bytes = (args: ReadonlyArray<string>) => args.reduce((total, arg) => total + Buffer.byteLength(arg) + 1, 0);
		expect(bytes(spriteWindowArgs({socket: 'solocrew', session: 'solocrew'}, longest, true))).toBeLessThan(14 * 1024);
		// A device's: what its login list replays, its tmux, socket, session, agent, window and config first.
		const entry = [
			'/opt/homebrew/bin/tmux',
			'solocrew',
			'solocrew',
			AGENT,
			longest.window.replaceAll('#', '##'),
			longest.claudeConfig,
			...windowArgs(longest, HOME).map(tmuxArgument),
		];
		// And what tmux gets of its own there: -u -L, new-window -d -t -n -P -F -c and the folder.
		expect(bytes(entry) + 200 + Buffer.byteLength(longest.workspace)).toBeLessThan(14 * 1024);
	});
});

describe('the window script, in every login shell', () => {
	const scratch = mkdtempSync(path.join(os.tmpdir(), 'solocrew-window-'));
	afterAll(() => rmSync(scratch, {recursive: true, force: true}));
	// Stands in for claude and writes down what it was started with, each argument on a line of its own.
	writeFileSync(
		path.join(scratch, 'claude'),
		[
			'#!/bin/sh',
			'{',
			'for a; do printf "arg=%s\\n" "$a"; done',
			'printf "bun=%s\\n" "$(command -v bun)"',
			'for name in CLAUDE_CONFIG_DIR DISCORD_BOT_TOKEN SOLOCREW_BOT_TOKEN DISCORD_ACCESS_MODE DISCORD_STATE_DIR CLAUDE_CODE_EFFORT_LEVEL CLAUDE_CODE_PLUGIN_CACHE_DIR CLAUDE_CODE_PLUGIN_SEED_DIR CLAUDE_CODE_PLUGIN_DIRS GIT_DIR GIT_WORK_TREE; do',
			// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell script, not a template
			'  eval "set=\\${$name+x}"; eval "value=\\${$name}"',
			'  if [ -n "$set" ]; then printf "%s=%s\\n" "$name" "$value"; else printf "%s unset\\n" "$name"; fi',
			'done',
			'} > "$SOLOCREW_TEST_OUT"',
			'',
		].join('\n'),
	);
	chmodSync(path.join(scratch, 'claude'), 0o755);
	// SoloCrew's own bin folder, and a bun of the user's own that has to win over it.
	const extra = path.join(scratch, 'extra bin');
	const system = path.join(scratch, 'system');
	for (const folder of [extra, system]) {
		mkdirSync(folder);
		writeFileSync(path.join(folder, 'bun'), '#!/bin/sh\n');
		chmodSync(path.join(folder, 'bun'), 0o755);
	}
	const shells = ['/bin/sh', '/bin/bash', '/bin/zsh', '/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'];
	// A tmux server or a startup file left these behind; the Sprite must not run with them, nor load
	// plugins from anywhere they name, where no copy is patched, nor run in a repository they name. The
	// effort is the exception: without an effort of its own (the Steward), claude keeps the one it inherits.
	const inherited = {
		CLAUDE_CONFIG_DIR: '/somewhere/else',
		DISCORD_BOT_TOKEN: 'inherited-token',
		// It would outrank the state folder's .env, whose values the plugin takes only when unset.
		SOLOCREW_BOT_TOKEN: 'inherited-token',
		DISCORD_ACCESS_MODE: 'static',
		CLAUDE_CODE_EFFORT_LEVEL: 'max',
		CLAUDE_CODE_PLUGIN_CACHE_DIR: '/somewhere/plugins',
		CLAUDE_CODE_PLUGIN_SEED_DIR: '/somewhere/seed',
		CLAUDE_CODE_PLUGIN_DIRS: '/somewhere/discord',
		GIT_DIR: '/somewhere/workspace.git',
		GIT_WORK_TREE: '/somewhere/SoloCrew',
	};
	const pluginPlacesUnset = [
		'CLAUDE_CODE_PLUGIN_CACHE_DIR unset',
		'CLAUDE_CODE_PLUGIN_SEED_DIR unset',
		'CLAUDE_CODE_PLUGIN_DIRS unset',
		'GIT_DIR unset',
		'GIT_WORK_TREE unset',
	];
	const channel = ['--allowedTools', 'mcp__plugin_discord_discord', '--channels', `plugin:${DISCORD_PLUGIN}`];
	const awkward = '/Users/someone/it\'s "mine" $HOME `x` #1';

	function launchWith(shell: string, values: Record<string, string>): string {
		const out = path.join(scratch, `${path.basename(shell)}-${values.SOLOCREW_SKIP_PERMISSIONS}.txt`);
		execFileSync(shell, ['-c', WINDOW_SCRIPT], {
			env: {
				PATH: `${scratch}:/usr/bin:/bin`,
				HOME: scratch,
				SHELL: '/usr/bin/true',
				SOLOCREW_TEST_OUT: out,
				SOLOCREW_WORKSPACE: scratch,
				...inherited,
				...values,
			},
		});
		return readFileSync(out, 'utf8');
	}

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		it(`${path.basename(shell)}: uses the chosen config, state folder and permission mode, never inherited ones, and finds bun`, () => {
			expect(
				launchWith(shell, {
					SOLOCREW_CLAUDE_CONFIG_DIR: awkward,
					SOLOCREW_DISCORD_STATE_DIR: `${awkward}/state`,
					SOLOCREW_SKIP_PERMISSIONS: '0',
					SOLOCREW_EXTRA_PATH: extra,
				}),
			).toBe(
				[
					...channel.map((arg) => `arg=${arg}`),
					`bun=${extra}/bun`,
					`CLAUDE_CONFIG_DIR=${awkward}`,
					'DISCORD_BOT_TOKEN unset',
					'SOLOCREW_BOT_TOKEN unset',
					'DISCORD_ACCESS_MODE unset',
					`DISCORD_STATE_DIR=${awkward}/state`,
					'CLAUDE_CODE_EFFORT_LEVEL=max',
					...pluginPlacesUnset,
					'',
				].join('\n'),
			);
			expect(
				launchWith(shell, {
					SOLOCREW_CLAUDE_CONFIG_DIR: '',
					SOLOCREW_DISCORD_STATE_DIR: '/state',
					SOLOCREW_SKIP_PERMISSIONS: '1',
					SOLOCREW_EXTRA_PATH: extra,
					PATH: `${system}:${scratch}:/usr/bin:/bin`,
				}),
			).toBe(
				[
					...['--dangerously-skip-permissions', '--settings', `/state/${CLAUDE_SETTINGS_FILE}`, ...channel].map(
						(arg) => `arg=${arg}`,
					),
					`bun=${system}/bun`,
					'CLAUDE_CONFIG_DIR unset',
					'DISCORD_BOT_TOKEN unset',
					'SOLOCREW_BOT_TOKEN unset',
					'DISCORD_ACCESS_MODE unset',
					'DISCORD_STATE_DIR=/state',
					'CLAUDE_CODE_EFFORT_LEVEL=max',
					...pluginPlacesUnset,
					'',
				].join('\n'),
			);
		});
	}

	// What an agent's window gets besides the Steward's values; each test sets what it is about.
	const agentValues = {
		SOLOCREW_CLAUDE_CONFIG_DIR: '',
		SOLOCREW_DISCORD_STATE_DIR: '/state',
		SOLOCREW_SKIP_PERMISSIONS: '0',
		SOLOCREW_EXTRA_PATH: extra,
		SOLOCREW_ADD_DIRS: '',
		SOLOCREW_MODEL: '',
		SOLOCREW_EFFORT: '',
		SOLOCREW_INSTRUCTIONS: '',
	};
	const lines = (output: string) => output.split('\n');
	const argLines = (output: string) => lines(output).filter((line) => line.startsWith('arg='));
	// Made only if something ran the instructions as a command.
	const touched = path.join(scratch, 'touched');

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		const name = path.basename(shell);

		it(`${name}: sets the agent’s effort over one the login shell exported`, () => {
			const output = launchWith(shell, {...agentValues, SOLOCREW_EFFORT: 'high'});
			expect(lines(output)).toContain('CLAUDE_CODE_EFFORT_LEVEL=high');
		});

		it(`${name}: leaves the inherited effort alone when none is given`, () => {
			expect(lines(launchWith(shell, agentValues))).toContain('CLAUDE_CODE_EFFORT_LEVEL=max');
		});

		it(`${name}: passes the model and the instructions after the channel flags, each as one argument`, () => {
			const instructions = `${awkward} $(touch ${touched})`;
			const output = launchWith(shell, {
				...agentValues,
				SOLOCREW_ADD_DIRS: [awkward, '/Users/someone/notes'].join('\t'),
				SOLOCREW_MODEL: 'sonnet',
				SOLOCREW_INSTRUCTIONS: instructions,
			});
			expect(argLines(output)).toEqual(
				[
					...channel,
					'--add-dir',
					awkward,
					'--add-dir',
					'/Users/someone/notes',
					'--model',
					'sonnet',
					'--append-system-prompt',
					instructions,
				].map((arg) => `arg=${arg}`),
			);
			expect(existsSync(touched)).toBe(false);
		});

		it(`${name}: adds neither when they are empty`, () => {
			expect(argLines(launchWith(shell, agentValues))).toEqual(channel.map((arg) => `arg=${arg}`));
		});
	}

	// The * matches the files in scratch, were globbing on.
	const extraFolders = [awkward, path.join(scratch, '*'), '/Users/someone/two  spaces ', '/Users/someone/小助手'];

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		it(`${path.basename(shell)}: gives each extra folder its own --add-dir, exactly as written`, () => {
			const addDirs = extraFolders.flatMap((folder) => ['--add-dir', folder]);
			const args = (skipPermissions: '0' | '1') =>
				argLines(
					launchWith(shell, {
						...agentValues,
						SOLOCREW_SKIP_PERMISSIONS: skipPermissions,
						SOLOCREW_ADD_DIRS: extraFolders.join('\t'),
					}),
				);
			expect(args('0')).toEqual([...channel, ...addDirs].map((arg) => `arg=${arg}`));
			expect(args('1')).toEqual(
				['--dangerously-skip-permissions', '--settings', `/state/${CLAUDE_SETTINGS_FILE}`, ...channel, ...addDirs].map(
					(arg) => `arg=${arg}`,
				),
			);
		});
	}

	// Stands in for claude and writes down the folder it runs in.
	const where = path.join(scratch, 'where');
	mkdirSync(where);
	writeFileSync(path.join(where, 'claude'), '#!/bin/sh\npwd -P > "$SOLOCREW_TEST_OUT"\n');
	chmodSync(path.join(where, 'claude'), 0o755);

	function claudeFolder(shell: string, workspace: string): string | null {
		const out = path.join(scratch, `${path.basename(shell)}-where.txt`);
		rmSync(out, {force: true});
		execFileSync(shell, ['-c', WINDOW_SCRIPT], {
			// As tmux does when the window's folder is gone, the shell starts in the home folder.
			cwd: scratch,
			stdio: 'ignore',
			env: {
				PATH: `${where}:/usr/bin:/bin`,
				HOME: scratch,
				SHELL: '/usr/bin/true',
				SOLOCREW_TEST_OUT: out,
				SOLOCREW_CLAUDE_CONFIG_DIR: '',
				SOLOCREW_DISCORD_STATE_DIR: '/state',
				SOLOCREW_SKIP_PERMISSIONS: '1',
				SOLOCREW_EXTRA_PATH: '',
				SOLOCREW_ADD_DIRS: '',
				SOLOCREW_WORKSPACE: workspace,
			},
		});
		return existsSync(out) ? readFileSync(out, 'utf8').trim() : null;
	}

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		it(`${path.basename(shell)}: runs claude in its own folder, and not at all when that folder is gone`, () => {
			const main = path.join(scratch, 'main folder #1');
			mkdirSync(main, {recursive: true});
			expect(claudeFolder(shell, main)).toBe(realpathSync(main));
			expect(claudeFolder(shell, path.join(scratch, 'gone'))).toBeNull();
		});
	}

	// Stands in for claude and writes down its whole environment.
	const dumps = path.join(scratch, 'dumps');
	mkdirSync(dumps);
	writeFileSync(path.join(dumps, 'claude'), '#!/bin/sh\n/usr/bin/env > "$SOLOCREW_TEST_OUT"\n');
	chmodSync(path.join(dumps, 'claude'), 0o755);
	// A key's file as SoloCrew keeps it: what a shell would read, a character of three bytes and a space at
	// the end, no newline.
	const keyDir = path.join(scratch, 'keys');
	mkdirSync(keyDir);
	const VALUE = `sk-"live" it's $HOME \`x\` \\ ; * 小 `;
	writeFileSync(path.join(keyDir, 'EXAMPLE_KEY'), VALUE);

	/** claude's whole environment, as the claude in dumps writes it down, with `keys` as the start's pairs. */
	function environment(shell: string, keys: string): Map<string, string> {
		const output = launchWith(shell, {
			...agentValues,
			PATH: `${dumps}:/usr/bin:/bin`,
			// What the tmux server or a startup file left: a variable a key goes in, one whose key isn't
			// there, and one no pair names.
			EXAMPLE_TOKEN: 'inherited',
			GONE_TOKEN: 'inherited',
			OTHER_TOKEN: 'inherited',
			SOLOCREW_KEY_DIR: keyDir,
			SOLOCREW_KEYS: keys,
		});
		return new Map(
			lines(output)
				.filter((line) => line.includes('='))
				.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
		);
	}

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		it(`${path.basename(shell)}: exports each key from its file, unsets one whose file isn’t there, and changes nothing else`, () => {
			const without = environment(shell, '');
			const keyed = environment(shell, 'EXAMPLE_TOKEN=EXAMPLE_KEY GONE_TOKEN=ABSENT_KEY ALSO_TOKEN=EXAMPLE_KEY');
			expect(keyed.get('EXAMPLE_TOKEN')).toBe(VALUE);
			expect(keyed.get('ALSO_TOKEN')).toBe(VALUE);
			expect(keyed.has('GONE_TOKEN')).toBe(false);
			expect([without.get('EXAMPLE_TOKEN'), without.get('GONE_TOKEN')]).toEqual(['inherited', 'inherited']);
			// Everything else as it was, the variable no pair names included.
			for (const name of ['EXAMPLE_TOKEN', 'GONE_TOKEN', 'ALSO_TOKEN', 'SOLOCREW_KEYS']) {
				without.delete(name);
				keyed.delete(name);
			}
			expect(keyed.get('OTHER_TOKEN')).toBe('inherited');
			expect(keyed).toEqual(without);
		});
	}

	// The script as /bin/sh runs it, in each shell /bin/sh may be on a Mac (bash, dash or zsh, as
	// /private/var/select/sh says): zsh acts as sh when started under that name.
	const asSh = [
		{file: '/bin/sh', argv0: 'sh'},
		{file: '/bin/dash', argv0: 'dash'},
		{file: '/bin/zsh', argv0: 'sh'},
	].filter(({file}) => existsSync(file));

	for (const {file, argv0} of asSh) {
		it(`${path.basename(file)} as ${argv0}: still starts claude with its keys when a pair names a variable the shell keeps read-only`, () => {
			const out = path.join(scratch, `${path.basename(file)}-${argv0}-read-only.txt`);
			rmSync(out, {force: true});
			// bash keeps UID and PPID read-only, zsh PPID, LINENO and HISTCMD: unsetting or setting one must not end
			// the script before claude runs. dash reads OPTIND as a number, and zsh SECONDS: the export that fails
			// must not print the value either, which the window's last lines would show.
			const keys =
				'UID=EXAMPLE_KEY PPID=EXAMPLE_KEY LINENO=EXAMPLE_KEY HISTCMD=ABSENT_KEY OPTIND=EXAMPLE_KEY SECONDS=EXAMPLE_KEY EXAMPLE_TOKEN=EXAMPLE_KEY';
			const ran = spawnSync(file, ['-c', LAUNCH_SCRIPT], {
				argv0,
				env: {
					PATH: `${dumps}:/usr/bin:/bin`,
					HOME: scratch,
					SOLOCREW_TEST_OUT: out,
					SOLOCREW_WORKSPACE: scratch,
					...agentValues,
					SOLOCREW_KEY_DIR: keyDir,
					SOLOCREW_KEYS: keys,
				},
			});
			expect(ran.status).toBe(0);
			expect(readFileSync(out, 'utf8').split('\n')).toContain(`EXAMPLE_TOKEN=${VALUE}`);
			// Neither the value nor a piece of it, as zsh quotes one, in what the shell said.
			for (const piece of [VALUE, 'sk-', 'live', "it's", '$HO', '小'])
				expect(ran.stderr.toString()).not.toContain(piece);
		});
	}

	/** The script as `file` runs it as /bin/sh, with `values` over an agent's: what it said, and claude's environment. */
	function asShWindow(file: string, argv0: string, values: Record<string, string>) {
		const out = path.join(scratch, `${path.basename(file)}-${argv0}-window.txt`);
		rmSync(out, {force: true});
		const ran = spawnSync(file, ['-c', LAUNCH_SCRIPT], {
			argv0,
			env: {
				PATH: `${dumps}:/usr/bin:/bin`,
				HOME: scratch,
				SOLOCREW_TEST_OUT: out,
				SOLOCREW_WORKSPACE: scratch,
				...agentValues,
				SOLOCREW_KEY_DIR: keyDir,
				...values,
			},
		});
		return {status: ran.status, stderr: ran.stderr.toString(), env: readFileSync(out, 'utf8').split('\n')};
	}

	for (const {file, argv0} of asSh) {
		it(`${path.basename(file)} as ${argv0}: traces no key and exports no variable of its own, whatever SHELLOPTS turns on`, () => {
			// bash as /bin/sh turns on the options SHELLOPTS names in its environment: xtrace would print the export
			// with the value, allexport would export the variable the value is read into, and so would the export
			// of one by that name the environment gave.
			const window = asShWindow(file, argv0, {
				SHELLOPTS: 'xtrace:allexport',
				solocrew_value: 'inherited',
				SOLOCREW_KEYS: 'EXAMPLE_TOKEN=EXAMPLE_KEY',
			});
			expect(window.status).toBe(0);
			for (const piece of [VALUE, 'sk-', 'live', "it's", '$HO', '小']) expect(window.stderr).not.toContain(piece);
			expect(window.env).toContain(`EXAMPLE_TOKEN=${VALUE}`);
			expect(window.env.filter((line) => line.startsWith('solocrew_value='))).toEqual([]);
		});
	}

	for (const {file, argv0} of asSh) {
		// Root reads any file, whatever its mode.
		it.skipIf(process.getuid?.() === 0)(
			`${path.basename(file)} as ${argv0}: leaves a key’s variable unset, not empty, when its file can’t be read`,
			() => {
				const locked = path.join(keyDir, 'LOCKED_KEY');
				writeFileSync(locked, VALUE);
				chmodSync(locked, 0o000);
				try {
					const window = asShWindow(file, argv0, {
						LOCKED_TOKEN: 'inherited',
						SOLOCREW_KEYS: 'LOCKED_TOKEN=LOCKED_KEY EXAMPLE_TOKEN=EXAMPLE_KEY',
					});
					expect(window.status).toBe(0);
					expect(window.env.filter((line) => line.startsWith('LOCKED_TOKEN='))).toEqual([]);
					expect(window.env).toContain(`EXAMPLE_TOKEN=${VALUE}`);
				} finally {
					chmodSync(locked, 0o600);
				}
			},
		);
	}

	// fork: an agent on a model provider. Stands in for claude and writes down its arguments, a line each, and
	// its whole environment.
	const dumped = path.join(scratch, 'dumped');
	mkdirSync(dumped);
	writeFileSync(
		path.join(dumped, 'claude'),
		'#!/bin/sh\nfor a; do printf "%s\\n" "$a"; done > "$SOLOCREW_TEST_OUT"\n/usr/bin/env -0 > "$SOLOCREW_TEST_OUT.env"\n',
	);
	chmodSync(path.join(dumped, 'claude'), 0o755);
	// What may send claude elsewhere, pick another credential or turn channels off, each left by a tmux server
	// or a startup file; and a proxy the login shell exports.
	const PROVIDER_UNSET = [
		'ANTHROPIC_API_KEY',
		'ANTHROPIC_AUTH_TOKEN',
		'ANTHROPIC_BASE_URL',
		'ANTHROPIC_MODEL',
		'ANTHROPIC_SMALL_FAST_MODEL',
		'ANTHROPIC_DEFAULT_FABLE_MODEL',
		'ANTHROPIC_DEFAULT_OPUS_MODEL',
		'ANTHROPIC_DEFAULT_SONNET_MODEL',
		'ANTHROPIC_DEFAULT_HAIKU_MODEL',
		'ANTHROPIC_CUSTOM_HEADERS',
		'ANTHROPIC_PROFILE',
		'ANTHROPIC_FEDERATION_RULE_ID',
		'CLAUDE_CODE_OAUTH_TOKEN',
		'CLAUDE_CODE_SUBAGENT_MODEL',
		'CLAUDE_CODE_USE_BEDROCK',
		'CLAUDE_CODE_USE_VERTEX',
		'CLAUDE_CODE_USE_FOUNDRY',
		'CLAUDE_CODE_USE_GATEWAY',
		'CLAUDE_CODE_USE_ANTHROPIC_AWS',
		'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
		'CLAUDE_CODE_USE_MANTLE',
		'ANTHROPIC_UNIX_SOCKET',
		'CLAUDE_CODE_MAX_CONTEXT_TOKENS',
		'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
		'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
		'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
		'CLAUDE_CODE_DISABLE_FEATURE_FLAGS',
		'DISABLE_GROWTHBOOK',
		'DISABLE_TELEMETRY',
		'DO_NOT_TRACK',
		'API_TIMEOUT_MS',
		'LMS_SERVER_HOST',
	];
	const elsewhere = {
		...Object.fromEntries(PROVIDER_UNSET.map((name) => [name, `inherited-${name}`])),
		NO_PROXY: 'proxy.example',
	};
	// The window's values as the app hands them to tmux, each -e's NAME=value.
	const windowValues = (overrides: Record<string, unknown>): Record<string, string> => {
		const args = windowArgs({...launch, ...overrides} as Parameters<typeof windowArgs>[0], HOME);
		return Object.fromEntries(
			args.flatMap((arg, at) =>
				args[at - 1] === '-e' ? [[arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]] : [],
			),
		);
	};
	// What a shell sets of its own as it runs; zsh exports LOGNAME when none is set.
	const SHELLS_OWN = ['PWD', 'OLDPWD', 'SHLVL', '_', 'LOGNAME'];

	function launchDumped(shell: string, values: Record<string, string>) {
		const out = path.join(scratch, `${path.basename(shell)}-dump`);
		rmSync(out, {force: true});
		const given = {
			PATH: `${dumped}:/usr/bin:/bin`,
			HOME: scratch,
			SHELL: '/usr/bin/true',
			SOLOCREW_TEST_OUT: out,
			...elsewhere,
			...values,
			SOLOCREW_WORKSPACE: scratch,
		};
		const ran = spawnSync(shell, ['-c', WINDOW_SCRIPT], {encoding: 'utf8', env: given});
		if (!existsSync(out)) return {given, args: null, env: null, stderr: ran.stderr};
		const env = Object.fromEntries(
			readFileSync(`${out}.env`, 'utf8')
				.split('\0')
				.slice(0, -1)
				.map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)])
				.filter(([name]) => !SHELLS_OWN.includes(name)),
		);
		return {given, args: readFileSync(out, 'utf8').split('\n').slice(0, -1), env, stderr: ran.stderr};
	}

	const stateDir = path.join(scratch, 'data', 'agents', 'scout');
	mkdirSync(stateDir, {recursive: true});

	for (const shell of shells.filter((candidate) => existsSync(candidate))) {
		const name = path.basename(shell);

		it.skipIf(!existsSync('/usr/bin/lockf'))(
			`${name}: runs an LM Studio agent’s step under the lock, then claude with LM Studio’s environment and nothing inherited that sends it elsewhere`,
			() => {
				const key = 'qwen/qwen3-coder-30b@q4_k_m';
				const said = path.join(scratch, `${name}-step`);
				const values = {
					...windowValues({
						provider: 'lmstudio',
						model: key,
						effort: 'medium',
						stateDir,
						extraFolders: [awkward, '/Users/someone/notes'],
						instructions: 'Be brief',
					}),
					// For the step itself: what it was given, whether the lock was held (75: taken), and then LM Studio's
					// port and the model's context.
					SOLOCREW_LMSTUDIO_STEP: `printf "%s %s " "$0" "$1" > "${said}"; /usr/bin/lockf -t 0 "${stateDir}/../.lmstudio-lock" true 2>/dev/null; echo $? >> "${said}"; echo "41234 65536"`,
				};
				const {args, env} = launchDumped(shell, values);
				expect(readFileSync(said, 'utf8')).toBe(`solocrew-lmstudio ${key} 75\n`);
				expect(args).toEqual([
					...channel,
					'--add-dir',
					awkward,
					'--add-dir',
					'/Users/someone/notes',
					'--model',
					key,
					'--append-system-prompt',
					'Be brief',
				]);
				// 5/3 of the model's context, as Claude Code counts LM Studio's cached tokens twice.
				const provided: Record<string, string> = {
					...lmStudioEnvironment(key),
					ANTHROPIC_BASE_URL: 'http://127.0.0.1:41234',
					CLAUDE_CODE_MAX_CONTEXT_TOKENS: '109226',
				};
				for (const variable of PROVIDER_UNSET)
					expect([variable, env?.[variable]]).toEqual([variable, provided[variable]]);
				expect(env).toMatchObject({
					...provided,
					CLAUDE_CODE_EFFORT_LEVEL: 'medium',
					NO_PROXY: 'proxy.example,127.0.0.1',
					no_proxy: '127.0.0.1',
				});
			},
		);

		it.skipIf(!existsSync('/usr/bin/lockf'))(
			`${name}: exports the start’s keys after the model provider’s environment, so a key in one of its variables stays`,
			() => {
				const {env} = launchDumped(shell, {
					...windowValues({
						provider: 'lmstudio',
						model: 'some/model',
						stateDir,
						keyDir,
						keys: [{env: 'ANTHROPIC_AUTH_TOKEN', key: 'EXAMPLE_KEY'}],
					}),
					SOLOCREW_LMSTUDIO_STEP: 'echo "41234 65536"',
				});
				// The key file's value, not the placeholder LM Studio's environment sets, nor what was inherited.
				expect(env?.ANTHROPIC_AUTH_TOKEN).toBe(VALUE);
				expect(env).toMatchObject({
					ANTHROPIC_BASE_URL: 'http://127.0.0.1:41234',
					ANTHROPIC_DEFAULT_OPUS_MODEL: 'some/model',
				});
			},
		);

		it.skipIf(!existsSync('/usr/bin/lockf'))(
			`${name}: stops before claude when LM Studio’s step fails or prints no port and context, its message left in the window`,
			() => {
				const values = (step: string) => ({
					...windowValues({provider: 'lmstudio', model: 'some/model', stateDir}),
					SOLOCREW_LMSTUDIO_STEP: step,
				});
				const failed = launchDumped(shell, values('echo "LM Studio has no model some/model" >&2; exit 1'));
				expect(failed.args).toBeNull();
				expect(failed.stderr).toContain('LM Studio has no model some/model\n');
				for (const printed of ['', 'oops', '41234 64k', 'port 65536', '41234 65536x']) {
					expect(launchDumped(shell, values(`echo "${printed}"`)).args).toBeNull();
				}
			},
		);

		it(`${name}: gives an agent without a model provider, and the Steward, the environment and arguments they had`, () => {
			const cases = [
				{values: windowValues({}), args: channel},
				{
					values: windowValues({
						window: 'Scout',
						model: 'sonnet',
						effort: 'high',
						instructions: 'Hi',
						extraFolders: [awkward],
					}),
					args: [...channel, '--add-dir', awkward, '--model', 'sonnet', '--append-system-prompt', 'Hi'],
				},
			];
			for (const {values, args} of cases) {
				const launched = launchDumped(shell, values);
				expect(launched.args).toEqual(args);
				// Everything it was given, what it inherited from elsewhere included, but what the window always sets.
				expect(launched.env).toEqual({
					...launched.given,
					PATH: `${launched.given.PATH}:${values.SOLOCREW_EXTRA_PATH}`,
					CLAUDE_CONFIG_DIR: values.SOLOCREW_CLAUDE_CONFIG_DIR,
					DISCORD_STATE_DIR: values.SOLOCREW_DISCORD_STATE_DIR,
					...(values.SOLOCREW_EFFORT !== '' && {CLAUDE_CODE_EFFORT_LEVEL: values.SOLOCREW_EFFORT}),
				});
			}
		});
	}
});

// fork: the LM Studio step, run by /bin/sh as the window runs it, with an lms and a curl the test plays under a
// home of its own; it reads JSON with /usr/bin/plutil, so on macOS only.
describe.skipIf(process.platform !== 'darwin')('the LM Studio step, with lms and curl answered by the test', () => {
	const KEY = 'qwen/qwen3-coder-30b';
	// LM Studio's command-line tool: what it was asked, a line each, and its answers from the home's JSON files.
	const FAKE_LMS = String.raw`#!/bin/sh
printf '%s\n' "$*" >> "$HOME/lms-calls"
case "$*" in
"server status --json") cat "$HOME/status.json" ;;
"server start --bind 127.0.0.1") echo "Starting the server"; cp "$HOME/started.json" "$HOME/status.json" ;;
"ps --json") cat "$HOME/ps.json" ;;
"ls --llm --json") cat "$HOME/ls.json" ;;
load\ *) echo "Loading the model"; [ -f "$HOME/load-fails" ] && { printf '%s\n' 'Loading failed' 'Error: not enough memory \c for it' >&2; exit 1; }; cp "$HOME/loaded.json" "$HOME/ps.json" ;;
*) exit 2 ;;
esac
`;
	// curl as the step's check of LM Studio's server runs it: its arguments, and the HTTP code the test sets.
	const FAKE_CURL = '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/curl-args"\ncat "$HOME/curl-code"\n';
	let home: string;

	const json = (name: string, value: unknown) => writeFileSync(path.join(home, name), JSON.stringify(value));
	const local = (fields: Record<string, unknown>) => ({type: 'llm', deviceIdentifier: null, ...fields});

	beforeEach(() => {
		home = mkdtempSync(path.join(os.tmpdir(), 'solocrew-lmstudio-'));
		mkdirSync(path.join(home, 'tmp'));
		const lms = path.join(home, '.lmstudio', 'bin', 'lms');
		mkdirSync(path.dirname(lms), {recursive: true});
		writeFileSync(lms, FAKE_LMS);
		chmodSync(lms, 0o755);
		writeFileSync(path.join(home, 'curl'), FAKE_CURL);
		chmodSync(path.join(home, 'curl'), 0o755);
		// Running on its default port, nothing loaded, the model downloaded with 256K of context.
		json('status.json', {running: true, port: 1234});
		json('started.json', {running: true, port: 1234});
		json('ps.json', []);
		json('ls.json', [local({modelKey: KEY, displayName: 'Qwen3 Coder 30B', maxContextLength: 262144})]);
		json('loaded.json', [local({identifier: KEY, modelKey: KEY, contextLength: 131072})]);
		writeFileSync(path.join(home, 'curl-code'), '200');
	});
	afterEach(() => rmSync(home, {recursive: true, force: true}));

	function step() {
		const ran = spawnSync(
			'/bin/sh',
			['-c', LMSTUDIO_STEP.replaceAll('/usr/bin/curl', path.join(home, 'curl')), 'solocrew-lmstudio', KEY],
			{encoding: 'utf8', env: {HOME: home, PATH: '/usr/bin:/bin', TMPDIR: path.join(home, 'tmp')}},
		);
		// Its temporary file is gone, whatever happened.
		expect(readdirSync(path.join(home, 'tmp'))).toEqual([]);
		const calls = path.join(home, 'lms-calls');
		return {
			code: ran.status,
			stdout: ran.stdout,
			stderr: ran.stderr,
			calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [],
		};
	}
	const load = (context: number) => `load ${KEY} --local --identifier ${KEY} -c ${context} -y`;

	it('fits in the tmux command beside the window script, the instructions and the extra folders', () => {
		expect(Buffer.byteLength(LMSTUDIO_STEP)).toBeLessThan(2048);
		expect(LMSTUDIO_STEP.match(/\/usr\/bin\/curl/g)).toHaveLength(1);
	});

	it('keeps a model loaded with enough context as it is, and checks the server takes the placeholder token', () => {
		json('ps.json', [local({identifier: KEY, modelKey: KEY, contextLength: 98304})]);
		expect(step()).toEqual({code: 0, stdout: '1234 98304\n', stderr: '', calls: ['server status --json', 'ps --json']});
		expect(readFileSync(path.join(home, 'curl-args'), 'utf8').trim().split('\n')).toEqual([
			'--disable',
			'--noproxy',
			'*',
			'-s',
			'-m',
			'5',
			'-o',
			'/dev/null',
			'-w',
			'%{http_code}',
			'-H',
			'Authorization: Bearer lmstudio',
			'http://127.0.0.1:1234/v1/models',
		]);
	});

	it('starts a stopped server on this Mac alone, then loads the model under its key with its context up to 131,072', () => {
		json('status.json', {running: false});
		json('started.json', {running: true, port: 41234});
		expect(step()).toEqual({
			code: 0,
			stdout: '41234 131072\n',
			stderr: '',
			calls: [
				'server status --json',
				'server start --bind 127.0.0.1',
				'server status --json',
				'ps --json',
				'ls --llm --json',
				load(131072),
				'ps --json',
			],
		});
		// One whose context is shorter gets all of it, and the context read back is the one LM Studio gave it.
		rmSync(path.join(home, 'lms-calls'));
		json('ps.json', []);
		json('ls.json', [local({modelKey: KEY, maxContextLength: 100000})]);
		json('loaded.json', [local({identifier: KEY, modelKey: KEY, contextLength: 98000})]);
		expect(step()).toMatchObject({code: 0, stdout: '41234 98000\n', calls: expect.arrayContaining([load(100000)])});
	});

	it('counts and loads only this Mac’s own models, never one LM Link shares from another, by their exact key', () => {
		json('ps.json', [
			local({identifier: KEY, contextLength: 131072, deviceIdentifier: 'studio'}),
			local({identifier: `${KEY}:2`, contextLength: 131072}),
		]);
		json('ls.json', [
			local({modelKey: KEY, maxContextLength: 262144, deviceIdentifier: 'studio'}),
			local({modelKey: `${KEY}-instruct`, maxContextLength: 262144}),
			local({modelKey: KEY, maxContextLength: 81920}),
		]);
		json('loaded.json', [
			local({identifier: KEY, contextLength: 131072, deviceIdentifier: 'studio'}),
			local({identifier: KEY, contextLength: 81920}),
		]);
		expect(step()).toMatchObject({code: 0, stdout: '1234 81920\n', calls: expect.arrayContaining([load(81920)])});
	});

	const failures: Array<[string, () => void, string]> = [
		[
			'loaded with too little context, which it leaves loaded',
			() => json('ps.json', [local({identifier: KEY, contextLength: 8192})]),
			`LM Studio has ${KEY} loaded with only 8192 tokens of context, too few for Claude Code; unload it in LM Studio and start the agent again`,
		],
		[
			'not downloaded',
			() => json('ls.json', [local({modelKey: `${KEY}-instruct`, maxContextLength: 262144})]),
			`LM Studio has no model ${KEY}`,
		],
		[
			'with too short a context',
			() => json('ls.json', [local({modelKey: KEY, maxContextLength: 32768})]),
			`${KEY}’s context is too short for Claude Code`,
		],
		[
			'failing to load, with LM Studio’s last line as it printed it',
			() => writeFileSync(path.join(home, 'load-fails'), ''),
			`LM Studio couldn’t load ${KEY}: Error: not enough memory \\c for it`,
		],
		[
			'loaded with less context than it takes',
			() => json('loaded.json', [local({identifier: KEY, contextLength: 4096})]),
			`LM Studio didn’t load ${KEY} with enough context for Claude Code`,
		],
		[
			'whose server doesn’t start',
			() => {
				json('status.json', {running: false});
				json('started.json', {running: false});
			},
			'LM Studio’s server didn’t start; open LM Studio and start the agent again',
		],
		[
			'whose server asks for a token',
			() => writeFileSync(path.join(home, 'curl-code'), '401'),
			'LM Studio’s server asks for an API token; turn off Serve on Local Network, then Require Authentication, in LM Studio’s server settings and start the agent again',
		],
		[
			'whose server refuses the token',
			() => writeFileSync(path.join(home, 'curl-code'), '403'),
			'LM Studio’s server asks for an API token; turn off Serve on Local Network, then Require Authentication, in LM Studio’s server settings and start the agent again',
		],
		[
			'whose server doesn’t answer',
			() => writeFileSync(path.join(home, 'curl-code'), '000'),
			'LM Studio’s server doesn’t answer on 127.0.0.1:1234',
		],
		[
			'without LM Studio',
			() => rmSync(path.join(home, '.lmstudio'), {recursive: true}),
			'LM Studio isn’t installed on this Mac',
		],
	];
	for (const [what, prepare, message] of failures) {
		it(`fails, saying why on its error output alone, for a model ${what}`, () => {
			prepare();
			const ran = step();
			expect(ran).toMatchObject({code: 1, stdout: '', stderr: `${message}\n`});
			expect(ran.calls.filter((call) => call.startsWith('unload'))).toEqual([]);
		});
	}
});

describe('findSpriteWindow', () => {
	it('knows the window it opened by its mark, even renamed', () => {
		expect(findSpriteWindow('@3\tsteward\t1\t0\t100\n')).toEqual({
			kind: 'ours',
			id: '@3',
			paneDead: false,
			panePid: 100,
		});
		expect(findSpriteWindow('@1\tzsh\t\t0\t90\n@4\tmine\t1\t1\t120\n')).toEqual({
			kind: 'ours',
			id: '@4',
			paneDead: true,
			panePid: 120,
		});
	});

	it('counts a window the build before the rename marked, each mark in its own part of the column', () => {
		expect(findSpriteWindow('@6\tsprite\t,1\t0\t130\n')).toMatchObject({kind: 'ours', id: '@6'});
		expect(findSpriteWindow('@6\tsprite\t1,1\t0\t130\n')).toMatchObject({kind: 'ours', id: '@6'});
		expect(findSpriteWindow('@6\tsteward\t10,\t0\t130\n')).toEqual({kind: 'foreign'});
		expect(findSpriteWindow('@6\tsteward\t,10\t0\t130\n')).toEqual({kind: 'foreign'});
	});

	const tmuxBinary = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'].find((file) =>
		existsSync(file),
	);
	it.skipIf(tmuxBinary === undefined)('reads every mark from a real tmux', () => {
		// A server of its own on a socket in a scratch folder, which goes away with the folder.
		const scratch = mkdtempSync(path.join(os.tmpdir(), 'solocrew-tmux-'));
		// As an app opened from Finder has it: no locale, where only -u keeps tabs and names intact.
		const env = Object.fromEntries(
			Object.entries(process.env).filter(([key]) => key !== 'LANG' && key !== 'TMUX' && !key.startsWith('LC_')),
		);
		const tmux = (...args: Array<string>) =>
			// -f /dev/null: no .tmux.conf hook renames the windows.
			execFileSync(tmuxBinary as string, ['-u', '-f', '/dev/null', '-S', path.join(scratch, 'socket'), ...args], {
				encoding: 'utf8',
				env: {...env, TERM: 'xterm'},
			});
		try {
			tmux('new-session', '-d', '-s', 'solocrew-test', '-n', 'sprite', 'sleep 60');
			tmux('new-window', '-d', '-t', '=solocrew-test:', '-n', 'mine', 'sleep 60');
			tmux('set-option', '-w', '-t', '=solocrew-test:sprite', '@solocrew_sprite', '1');
			const listing = tmux('list-panes', '-s', '-t', '=solocrew-test', '-F', PANE_FORMAT);
			expect(findSpriteWindow(listing)).toMatchObject({kind: 'ours', paneDead: false});
			tmux('set-option', '-w', '-u', '-t', '=solocrew-test:sprite', '@solocrew_sprite');
			tmux('set-option', '-w', '-t', '=solocrew-test:mine', '@solocrew_steward', '1');
			const marked = findSpriteWindow(tmux('list-panes', '-s', '-t', '=solocrew-test', '-F', PANE_FORMAT));
			expect(marked).toMatchObject({kind: 'ours'});
			expect(
				tmux('display-message', '-p', '-t', marked.kind === 'ours' ? marked.id : '', '#{window_name}').trim(),
			).toBe('mine');
			// An agent's window, named in any script and marked with its ID.
			const id = tmux(
				'new-window',
				'-d',
				'-P',
				'-F',
				'#{window_id}',
				'-t',
				'=solocrew-test:',
				'-n',
				'小助手',
				'sleep 60',
			);
			tmux('set-option', '-w', '-t', id.trim(), '@solocrew_agent', AGENT);
			const withAgent = tmux('list-panes', '-s', '-t', '=solocrew-test', '-F', PANE_FORMAT);
			expect(findSpriteWindow(withAgent, agentWindow({id: AGENT, name: '小助手'}))).toMatchObject({
				kind: 'ours',
				id: id.trim(),
			});
			expect(findSpriteWindow(withAgent, agentWindow({id: OTHER, name: '小助手'}))).toEqual({kind: 'foreign'});
			expect(findSpriteWindow(withAgent)).toEqual(marked);
		} finally {
			try {
				tmux('kill-server');
			} catch {}
			rmSync(scratch, {recursive: true, force: true});
		}
	});

	const shell = ['/bin/zsh', '/bin/sh'].find((file) => existsSync(file)) as string;
	it.skipIf(tmuxBinary === undefined)('names the session and the Steward’s window exactly, never by a prefix', () => {
		const scratch = mkdtempSync(path.join(os.tmpdir(), 'solocrew-tmux-'));
		const socket = path.join(scratch, 'socket');
		const env = {...process.env, TMUX: undefined, TERM: 'xterm'};
		const tmux = (...args: Array<string>) =>
			execFileSync(tmuxBinary as string, ['-u', '-f', '/dev/null', '-S', socket, ...args], {encoding: 'utf8', env});
		// Where the command, pasted into the Mac's shell (zsh, with no startup files), would take the
		// user: list-panes reads the target as attach does and, unlike display-message, fails when it
		// finds nothing.
		const opens = (command: string) => {
			const listing = command
				.replace(/^tmux /, `${tmuxBinary} -u -f /dev/null -S '${socket}' `)
				.replace(' attach ', " list-panes -F '#{session_name}:#{window_name}' ");
			try {
				return execFileSync(shell, ['-f', '-c', listing], {encoding: 'utf8', env, stdio: 'pipe'}).trim();
			} catch (error) {
				return String((error as {stderr?: unknown}).stderr).trim();
			}
		};
		const target = {socket: null, session: 'solocrew-test'};
		const agent = agentWindow({id: AGENT, name: 'steward-2'});
		try {
			// Only a session of the user's whose name starts with the app's.
			tmux('new-session', '-d', '-s', 'solocrew-test-2', '-n', 'steward', 'sleep 60');
			expect(opens(attachCommand(target, STEWARD_WINDOW.target))).toBe("can't find session: solocrew-test");
			expect(opens(attachCommand(target, agent.target))).toBe("can't find session: solocrew-test");
			// The app's session, where an agent named steward-2 runs and the Steward has no window.
			const id = tmux(
				'new-session',
				'-d',
				'-P',
				'-F',
				'#{window_id}',
				'-s',
				'solocrew-test',
				'-n',
				'steward-2',
				'sleep 60',
			);
			expect(opens(attachCommand(target, STEWARD_WINDOW.target))).toBe("can't find window: steward");
			expect(opens(attachCommand(target, agent.target))).toBe('solocrew-test:steward-2');
			expect(opens(attachCommand(target, id.trim()))).toBe('solocrew-test:steward-2');
		} finally {
			try {
				tmux('kill-server');
			} catch {}
			rmSync(scratch, {recursive: true, force: true});
		}
	});

	it('leaves a window with the same name it did not open alone', () => {
		expect(findSpriteWindow('@2\tsteward\t\t0\t80\n')).toEqual({kind: 'foreign'});
		expect(findSpriteWindow('@2\tsprite\t\t0\t80\n')).toEqual({kind: 'none'});
		expect(findSpriteWindow('@2\tsteward\t\t0\t80\n@5\tsteward\t1\t0\t81\n')).toMatchObject({kind: 'ours', id: '@5'});
		expect(findSpriteWindow('@1\tzsh\t\t0\t90\n')).toEqual({kind: 'none'});
		expect(findSpriteWindow('')).toEqual({kind: 'none'});
	});

	it('knows an agent’s window by its ID, and any other window with the agent’s name as taken', () => {
		const alpha = agentWindow({id: AGENT, name: 'Alpha'});
		expect(findSpriteWindow(`@4\tRenamed\t,,${AGENT}\t0\t95\n`, alpha)).toEqual({
			kind: 'ours',
			id: '@4',
			paneDead: false,
			panePid: 95,
		});
		// The user's own window, the Steward's renamed after the agent, and another agent's of that name.
		expect(findSpriteWindow('@2\tAlpha\t,,\t0\t80\n', alpha)).toEqual({kind: 'foreign'});
		expect(findSpriteWindow('@1\tAlpha\t1,,\t0\t70\n', alpha)).toEqual({kind: 'foreign'});
		expect(findSpriteWindow(`@3\tAlpha\t,,${OTHER}\t0\t90\n`, alpha)).toEqual({kind: 'foreign'});
		expect(findSpriteWindow(`@1\tsteward\t1,,\t0\t70\n@3\tBeta\t,,${OTHER}\t0\t90\n`, alpha)).toEqual({kind: 'none'});
		// Nor is an agent's window named steward ever the Steward's.
		expect(findSpriteWindow(`@5\tsteward\t,,${AGENT}\t0\t99\n`)).toEqual({kind: 'foreign'});
	});
});

describe('parseProbedPath', () => {
	it('finds the PATH among whatever the interactive shell printed', () => {
		const stdout = 'Welcome back!\n\n__solocrew_path__/opt/homebrew/bin:/usr/bin:/bin\n';
		expect(parseProbedPath(stdout)).toBe('/opt/homebrew/bin:/usr/bin:/bin');
		expect(parseProbedPath('no marker here')).toBeNull();
	});
});

describe('classifySprite', () => {
	const table = (rows: string) => parseProcessTable(rows);
	const RUNNER =
		'/opt/homebrew/bin/bun run --cwd /Users/someone/Claude Configs/work/plugins/cache/claude-plugins-official/discord/0.0.6 --shell=bun --silent start';

	it('is running once the Discord plugin serves under claude', () => {
		const processes = table(
			[
				'  100     1 -zsh',
				'  200   100 claude --channels plugin:discord@claude-plugins-official',
				`  300   200 ${RUNNER}`,
				'  400   300 bun server.ts',
			].join('\n'),
		);
		expect(classifySprite(false, 100, processes)).toBe('running');
	});

	it('does not count another MCP server named server.ts', () => {
		const other = table(
			[
				'100 1 -zsh',
				'200 100 claude --channels plugin:discord@claude-plugins-official',
				'300 200 node /Users/someone/tools/notes/server.ts',
				'310 200 bun run --cwd /Users/someone/plugins/cache/other-market/notes/1.0 start',
				'311 310 bun server.ts',
			].join('\n'),
		);
		expect(classifySprite(false, 100, other)).toBe('waiting');
	});

	it('is waiting while the plugin is still installing its packages', () => {
		const installing = table(`100 1 -zsh\n200 100 claude\n300 200 ${RUNNER}\n400 300 bun install --no-summary`);
		expect(classifySprite(false, 100, installing)).toBe('waiting');
	});

	it('is waiting while claude runs without the plugin, at a prompt', () => {
		expect(classifySprite(false, 100, table('100 1 -zsh\n200 100 claude --channels x'))).toBe('waiting');
	});

	it('is waiting while the login shell is still on its way to claude', () => {
		const starting = `100 1 /bin/zsh -l -i -c ${WINDOW_SCRIPT}`;
		expect(classifySprite(false, 100, table(starting))).toBe('waiting');
	});

	it('has failed when claude is gone or the pane is dead', () => {
		expect(classifySprite(false, 100, table('100 1 -zsh\n300 100 vim server.ts'))).toBe('failed');
		expect(classifySprite(true, 100, table('100 1 -zsh'))).toBe('failed');
	});

	it('does not count the plugin of a claude somewhere else', () => {
		const processes = table(`100 1 -zsh\n200 100 claude\n900 1 claude\n901 900 ${RUNNER}\n902 901 bun server.ts`);
		expect(classifySprite(false, 100, processes)).toBe('waiting');
	});
});

describe('runsWithoutAsking', () => {
	const table = (rows: string) => parseProcessTable(rows);

	it('reads the permission mode off the window’s own claude', () => {
		const asking = table(
			'100 1 -zsh\n200 100 claude --allowedTools mcp__plugin_discord_discord --channels plugin:discord@claude-plugins-official',
		);
		expect(runsWithoutAsking(100, asking)).toBe(false);
		const skipping = table(
			'100 1 -zsh\n200 100 claude --dangerously-skip-permissions --allowedTools mcp__plugin_discord_discord --channels x',
		);
		expect(runsWithoutAsking(100, skipping)).toBe(true);
	});

	it('reads the flag right after the program only, never from a folder further on', () => {
		const folder = table(
			`100 1 -zsh\n200 100 claude --allowedTools x --channels y --add-dir /x/claude --dangerously-skip-permissions`,
		);
		expect(runsWithoutAsking(100, folder)).toBe(false);
		const throughNode = table('100 1 -zsh\n200 100 node /opt/homebrew/bin/claude --dangerously-skip-permissions --x');
		expect(runsWithoutAsking(100, throughNode)).toBe(true);
	});

	it('finds the flag after the arguments a wrapper put first, and under a folder named claude', () => {
		const wrapped = table(
			'100 1 -zsh\n200 100 /opt/claude/bin/claude --model opus --dangerously-skip-permissions --settings /s/claude-settings.json --allowedTools x --channels y --add-dir /notes',
		);
		expect(runsWithoutAsking(100, wrapped)).toBe(true);
		const folder = table(
			'100 1 -zsh\n200 100 node /Users/x/claude tools/bin/claude --dangerously-skip-permissions --settings /s/claude-settings.json',
		);
		expect(runsWithoutAsking(100, folder)).toBe(true);
		const asking = table('100 1 -zsh\n200 100 /opt/claude/bin/claude --model opus --allowedTools x --channels y');
		expect(runsWithoutAsking(100, asking)).toBe(false);
		// A wrapper's own --add-dir first, then the launch up to its channel, then an agent's folders.
		const launch = `--allowedTools mcp__plugin_discord_discord --channels plugin:${DISCORD_PLUGIN}`;
		const ownAddDir = table(
			`100 1 -zsh\n200 100 /opt/claude/bin/claude --add-dir /shared --dangerously-skip-permissions --settings /s/claude-settings.json ${launch} --add-dir /notes`,
		);
		expect(runsWithoutAsking(100, ownAddDir)).toBe(true);
		const folderSaysIt = table(`100 1 -zsh\n200 100 claude ${launch} --add-dir /x --dangerously-skip-permissions`);
		expect(runsWithoutAsking(100, folderSaysIt)).toBe(false);
		// So do an agent's model and instructions, whatever they say.
		const instructed = table(
			`100 1 -zsh\n200 100 claude ${launch} --model sonnet --append-system-prompt Never pass --dangerously-skip-permissions`,
		);
		expect(runsWithoutAsking(100, instructed)).toBe(false);
	});

	it('knows nothing while no claude runs in the window', () => {
		expect(runsWithoutAsking(100, table(`100 1 /bin/zsh -l -i -c ${WINDOW_SCRIPT}`))).toBeNull();
		expect(runsWithoutAsking(100, table('100 1 -zsh\n900 1 claude --dangerously-skip-permissions'))).toBeNull();
	});
});

describe('checking and starting the Steward, with every command answered by the test', () => {
	const PLUGIN_SOURCE = readFileSync(path.join(__dirname, '__fixtures__', 'discord-plugin-server.ts.txt'), 'utf8');
	const DOWNLOADED = '#!/bin/sh\n# the bun in the release archive\n';
	const arch = Object.getOwnPropertyDescriptor(process, 'arch');
	let root: string;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), 'solocrew-start-'));
		fake.calls.length = 0;
		fake.warnings.length = 0;
		fake.logged.length = 0;
	});
	afterEach(() => {
		if (arch) Object.defineProperty(process, 'arch', arch);
		rmSync(root, {recursive: true, force: true});
	});

	interface FakeMac {
		/** Programs on the login shell's PATH. */
		readonly tools?: ReadonlyArray<string>;
		/** A bun in SoloCrew's bin folder, which runs or not. */
		readonly ownBun?: 'runs' | 'broken';
		readonly download?: 'works' | 'fails' | 'broken';
		readonly marketplaces?: ReadonlyArray<string>;
		readonly installs?: boolean;
		readonly pluginInstalled?: boolean;
	}

	/** A Mac whose programs the test plays: claude signed in, tmux opening window @7. */
	function fakeMac(options: FakeMac = {}): {tools: string; paths: SoloCrewPaths} {
		const tools = path.join(root, 'tools');
		mkdirSync(tools);
		for (const tool of options.tools ?? ['tmux', 'claude']) {
			writeFileSync(path.join(tools, tool), '#!/bin/sh\n');
			chmodSync(path.join(tools, tool), 0o755);
		}
		const paths = soloCrewPaths({SOLOCREW_HOME: path.join(root, 'home')});
		const ownBun = path.join(paths.binDir, 'bun');
		if (options.ownBun !== undefined) {
			mkdirSync(paths.binDir, {recursive: true});
			writeFileSync(ownBun, '#!/bin/sh\n');
			chmodSync(ownBun, 0o755);
		}
		const pluginDir = path.join(root, 'plugin');
		mkdirSync(pluginDir);
		writeFileSync(path.join(pluginDir, 'server.ts'), PLUGIN_SOURCE);
		const marketplaces = [...(options.marketplaces ?? ['claude-plugins-official'])];
		let installed = options.pluginInstalled === true;
		fake.reply = ({file, args, cwd}) => {
			const command = args.join(' ');
			if (args[3]?.includes('__solocrew_path__')) return {stdout: `motd\n__solocrew_path__${tools}\n`};
			switch (path.basename(file)) {
				case 'claude':
					if (command === 'auth status') return {stdout: JSON.stringify({loggedIn: true})};
					if (command === 'plugin list --json') {
						const plugins = installed ? [{id: DISCORD_PLUGIN, installPath: pluginDir, enabled: true}] : [];
						return {stdout: JSON.stringify(plugins)};
					}
					if (command === 'plugin marketplace list --json') {
						return {stdout: JSON.stringify(marketplaces.map((name) => ({name, source: 'github'})))};
					}
					if (command === 'plugin marketplace add anthropics/claude-plugins-official') {
						marketplaces.push('claude-plugins-official');
						return {};
					}
					if (command === `plugin install ${DISCORD_PLUGIN} --scope local`) {
						installed = options.installs !== false && marketplaces.includes('claude-plugins-official');
						if (installed && cwd !== undefined) {
							const claudeDir = path.join(cwd, '.claude');
							mkdirSync(claudeDir, {recursive: true});
							const localSettings = path.join(claudeDir, 'settings.local.json');
							if (!existsSync(localSettings)) {
								writeFileSync(
									localSettings,
									`${JSON.stringify({enabledPlugins: {[DISCORD_PLUGIN]: true}}, null, 2)}\n`,
								);
								chmodSync(localSettings, 0o640);
							}
						}
						return installed ? {} : {code: 1};
					}
					return {code: 99};
				case 'curl':
					if (options.download === 'fails') return {code: 22};
					writeFileSync(args[args.indexOf('-o') + 1], 'zip');
					return {};
				case 'unzip': {
					const [, folder, zip] = args;
					mkdirSync(path.join(folder, path.basename(zip, '.zip')));
					writeFileSync(path.join(folder, path.basename(zip, '.zip'), 'bun'), DOWNLOADED);
					return {};
				}
				case 'bun': {
					const broken = file === ownBun ? options.ownBun === 'broken' : options.download === 'broken';
					return command === '--version' && !broken ? {stdout: '1.4.5\n'} : {code: 1};
				}
				case 'tmux':
					if (args.includes('new-session') || args.includes('new-window')) return {stdout: '@7\n'};
					return args.includes('list-panes') || args.includes('has-session') ? {code: 1} : {};
				default:
					return {code: 99};
			}
		};
		return {tools, paths};
	}

	const config = () => path.join(root, 'SoloCrew', 'harness', 'claude', 'steward');
	const userHome = () => path.join(root, 'user-home');
	// This Mac's managed settings stand here, with its managed-settings.d beside them: none unless a test makes them.
	const managedSettings = () => path.join(root, 'managed', 'managed-settings.json');
	const ran = (program: string) => fake.calls.filter((call) => path.basename(call.file) === program);

	function start(paths: SoloCrewPaths, overrides: Partial<SpriteStart> = {}, owner: WindowOwner = STEWARD_WINDOW) {
		return startSprite(
			{socket: 'solocrew-test', session: 'solocrew-test'},
			{
				claudeConfig: config(),
				workspace: path.join(root, 'SoloCrew'),
				extraFolders: [],
				stateDir: paths.spriteStateDir,
				paths,
				token: 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only',
				apiUrl: 'https://chat.example.com/api/v10',
				ownerId: '5',
				channelId: '4',
				skipPermissions: false,
				provider: null,
				model: null,
				effort: null,
				instructions: '',
				homedir: userHome(),
				managedSettings: managedSettings(),
				...overrides,
			},
			owner,
		);
	}

	it('leaves claude alone until the config folder exists, because claude would create it', async () => {
		const {paths} = fakeMac();
		await expect(checkSprite(config(), paths.binDir, userHome(), managedSettings())).resolves.toEqual({
			missing: [],
			loggedIn: false,
			subscription: null,
			pluginInstalled: false,
			loginCommand: `CLAUDE_CONFIG_DIR='${config()}' claude auth login`,
			lmStudio: false,
			providerChannelsBlockedBy: null,
		});
		expect(ran('claude')).toEqual([]);
		expect(existsSync(config())).toBe(false);
		mkdirSync(config(), {recursive: true});
		await expect(checkSprite(config(), paths.binDir, userHome(), managedSettings())).resolves.toMatchObject({
			loggedIn: true,
			pluginInstalled: false,
		});
		expect(
			ran('claude')
				.map((call) => call.args.join(' '))
				.sort(),
		).toEqual(['auth status', 'plugin list --json']);
	});

	it('asks the user for tmux and claude only, never bun', async () => {
		const {paths} = fakeMac({tools: ['tmux']});
		await expect(checkSprite(config(), paths.binDir, userHome(), managedSettings())).resolves.toMatchObject({
			missing: ['claude'],
			loggedIn: null,
			subscription: null,
		});
	});

	/** Answers `claude auth status` with `answer`, every other command as the fake Mac does. */
	function authAnswer(answer: unknown) {
		// A string goes out as written, so one that isn't JSON really fails to parse.
		const stdout = typeof answer === 'string' ? answer : JSON.stringify(answer);
		const reply = fake.reply;
		fake.reply = (call) => (call.args.join(' ') === 'auth status' ? {stdout} : reply(call));
	}

	it('says which plan a signed-in config is on', async () => {
		const {paths} = fakeMac();
		mkdirSync(config(), {recursive: true});
		authAnswer({loggedIn: true, subscriptionType: 'max'});
		await expect(checkSprite(config(), paths.binDir, userHome(), managedSettings())).resolves.toMatchObject({
			loggedIn: true,
			subscription: 'max',
		});
	});

	it('has no plan when signed out or the answer names none', async () => {
		const {paths} = fakeMac();
		mkdirSync(config(), {recursive: true});
		const reply = fake.reply;
		for (const [answer, loggedIn] of [
			[{loggedIn: false, subscriptionType: 'max'}, false],
			[{loggedIn: true}, true],
			[{loggedIn: true, subscriptionType: null}, true],
			[{loggedIn: true, subscriptionType: 'Max plan; rm -rf ~'}, true],
			['not JSON', false],
		] as const) {
			fake.reply = reply;
			authAnswer(answer);
			await expect(checkSprite(config(), paths.binDir, userHome(), managedSettings())).resolves.toMatchObject({
				loggedIn,
				subscription: null,
			});
		}
	});

	it('uses the bun on the login shell’s PATH, or SoloCrew’s own one that runs, and downloads nothing', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(ran('curl')).toEqual([]);
		expect(existsSync(paths.binDir)).toBe(false);
		rmSync(path.join(root, 'tools'), {recursive: true});
		rmSync(path.join(root, 'plugin'), {recursive: true});
		fake.calls.length = 0;
		const own = fakeMac({ownBun: 'runs'});
		await expect(start(own.paths)).resolves.toMatchObject({problem: null});
		expect(ran('curl')).toEqual([]);
		expect(ran('bun').map((call) => [call.file, ...call.args])).toEqual([
			[path.join(own.paths.binDir, 'bun'), '--version'],
		]);
	});

	it.each([
		['no bun at all', undefined, 'arm64', 'bun-darwin-aarch64'],
		['only a bun of its own that doesn’t run', 'broken', 'x64', 'bun-darwin-x64'],
	] as const)('downloads the chip’s bun into SoloCrew’s bin folder with %s', async (_label, ownBun, chip, asset) => {
		Object.defineProperty(process, 'arch', {value: chip, configurable: true});
		const {paths} = fakeMac({ownBun});
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		const [curl, ...more] = ran('curl');
		expect(more).toEqual([]);
		expect(curl.args).toEqual([
			'-fsSL',
			'--max-time',
			'120',
			'-o',
			expect.stringMatching(new RegExp(`/${asset}\\.zip$`)),
			`https://github.com/oven-sh/bun/releases/latest/download/${asset}.zip`,
		]);
		expect(ran('unzip')[0]?.args.slice(0, 1)).toEqual(['-oqd']);
		const own = path.join(paths.binDir, 'bun');
		expect(readFileSync(own, 'utf8')).toBe(DOWNLOADED);
		expect(statSync(own).mode & 0o777).toBe(0o755);
		// The download folder is gone, and nothing else was left in SOLOCREW_HOME.
		expect(readdirSync(paths.home).sort()).toEqual(['bin', 'data']);
	});

	it.each([
		['the download fails', 'fails', 'arm64'],
		['the downloaded bun doesn’t run', 'broken', 'arm64'],
		['Bun has no build for the chip', 'works', 'ia32'],
	] as const)('stops with bun-install-failed when %s, leaving nothing behind', async (_label, download, chip) => {
		Object.defineProperty(process, 'arch', {value: chip, configurable: true});
		const {paths} = fakeMac({download});
		await expect(start(paths)).resolves.toMatchObject({state: 'failed', problem: 'bun-install-failed'});
		expect(existsSync(path.join(paths.binDir, 'bun'))).toBe(false);
		expect(existsSync(paths.home) ? readdirSync(paths.home) : []).toEqual(chip === 'ia32' ? [] : ['bin']);
		expect(ran('claude').map((call) => call.args[1])).not.toContain('install');
		expect(ran('tmux').some((call) => call.args.includes('new-session'))).toBe(false);
	});

	it('adds Anthropic’s plugin marketplace to a fresh config before installing the plugin', async () => {
		const {tools, paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], marketplaces: []});
		// Inherited by the app, they don't reach claude here, as the window unsets them there.
		vi.stubEnv('CLAUDE_CODE_PLUGIN_CACHE_DIR', '/elsewhere/cache');
		vi.stubEnv('GIT_DIR', '/elsewhere/workspace.git');
		try {
			await expect(start(paths)).resolves.toMatchObject({problem: null});
		} finally {
			vi.unstubAllEnvs();
		}
		expect(ran('claude').map((call) => call.args.join(' '))).toEqual([
			'auth status',
			'plugin list --json',
			'plugin marketplace list --json',
			'plugin marketplace add anthropics/claude-plugins-official',
			`plugin install ${DISCORD_PLUGIN} --scope local`,
			'plugin list --json',
		]);
		for (const call of ran('claude')) {
			expect(call.env.PATH).toBe(`${tools}:${paths.binDir}`);
			expect(call.env.CLAUDE_CONFIG_DIR).toBe(config());
			expect(call.env.CLAUDE_CODE_PLUGIN_CACHE_DIR).toBeUndefined();
			expect(call.env.GIT_DIR).toBeUndefined();
		}
		const window = ran('tmux').find((call) => call.args.includes('new-session'));
		expect(window?.args).toContain(`SOLOCREW_EXTRA_PATH=${paths.binDir}`);
	});

	it('keeps the marketplace a config already has', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		await expect(start(paths)).resolves.toMatchObject({problem: null, loginCommand: null});
		expect(ran('claude').map((call) => call.args.slice(1, 3).join(' '))).not.toContain('marketplace add');
	});

	it('hands back the command that signs the config in when it isn’t signed in', async () => {
		const {paths} = fakeMac();
		const reply = fake.reply;
		fake.reply = (call) =>
			call.args.join(' ') === 'auth status' ? {code: 1, stdout: JSON.stringify({loggedIn: false})} : reply(call);
		await expect(start(paths)).resolves.toMatchObject({
			state: 'failed',
			problem: 'not-logged-in',
			loginCommand: `CLAUDE_CONFIG_DIR='${config()}' claude auth login`,
		});
		expect(ran('curl')).toEqual([]);
	});

	it('refuses a config whose settings add plugin folders, where its Discord plugin may be unpatched', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		mkdirSync(config(), {recursive: true});
		const settings = path.join(config(), 'settings.json');
		writeFileSync(settings, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_DIRS: '/Users/someone/plugins'}}));
		await expect(start(paths)).rejects.toThrow(`${settings} sets other folders Claude Code loads plugins from`);
		expect(ran('tmux').some((call) => call.args.includes('new-session'))).toBe(false);
		// Nor in the workspace's own settings, which claude reads there too.
		rmSync(settings);
		const local = path.join(root, 'SoloCrew', '.claude', 'settings.local.json');
		mkdirSync(path.dirname(local), {recursive: true});
		writeFileSync(local, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_SEED_DIR: '/Users/someone/seed'}}));
		await expect(start(paths)).rejects.toThrow(`${local} sets other folders Claude Code loads plugins from`);
		rmSync(local);
		// A moved plugin cache is listed, and its copies patched where they are; a name outside `env` sets nothing.
		const permissions = {deny: ['Bash(printenv CLAUDE_CODE_PLUGIN_DIRS)']};
		writeFileSync(settings, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_CACHE_DIR: '/Users/someone/cache'}, permissions}));
		await expect(start(paths)).resolves.toMatchObject({problem: null});
	});

	it('hands the window its keys by name, and logs one this Mac doesn’t hold by name, never a value', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const value = 'sk-only-ever-in-its-file';
		mkdirSync(paths.keysDir, {recursive: true});
		writeFileSync(path.join(paths.keysDir, 'EXAMPLE_KEY'), value);
		const keys = [
			{env: 'EXAMPLE_TOKEN', key: 'EXAMPLE_KEY'},
			{env: 'GONE_TOKEN', key: 'ABSENT_KEY'},
		];
		await expect(start(paths, {keys})).resolves.toMatchObject({problem: null});
		const opened = ran('tmux').find((call) => call.args.includes('new-session'));
		expect(opened?.args).toContain('SOLOCREW_KEYS=EXAMPLE_TOKEN=EXAMPLE_KEY GONE_TOKEN=ABSENT_KEY');
		expect(opened?.args).toContain(`SOLOCREW_KEY_DIR=${paths.keysDir}`);
		expect(fake.logged).toContain('Starting without keys this Mac doesn’t hold {"keys":["ABSENT_KEY"]}');
		// The value stays in its file: no command the app ran, nor the log, has it.
		expect(JSON.stringify(fake.calls)).not.toContain(value);
		expect(JSON.stringify(fake.logged)).not.toContain(value);
		// A start without keys says nothing of them.
		fake.warnings.length = 0;
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(fake.warnings).not.toContain('Starting without keys this Mac doesn’t hold');
	});

	it('stops with plugin-install-failed when the plugin still isn’t there', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], marketplaces: [], installs: false});
		await expect(start(paths)).resolves.toMatchObject({state: 'failed', problem: 'plugin-install-failed'});
		expect(existsSync(path.join(config(), '.claude.json'))).toBe(false);
	});

	it('writes the config’s instructions and skills right before Claude’s state file, and starts when that fails', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const stateFile = path.join(config(), '.claude.json');
		const prepared: Array<boolean> = [];
		const applyConfig = async () => {
			prepared.push(existsSync(stateFile));
		};
		await expect(start(paths, {applyConfig})).resolves.toMatchObject({problem: null});
		expect(prepared).toEqual([false]);
		expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({hasCompletedOnboarding: true});
		rmSync(stateFile);
		const failing = () => Promise.reject(new Error('No space left on device'));
		await expect(start(paths, {applyConfig: failing})).resolves.toMatchObject({problem: null});
		expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({hasCompletedOnboarding: true});
		expect(fake.warnings).toContain('Could not write the config’s instructions and skills before a start');
	});

	it('marks onboarding complete and trusts the resolved SoloCrew folder in a custom config’s .claude.json', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const workspace = path.join(root, 'SoloCrew');
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		const stateFile = path.join(config(), '.claude.json');
		expect(statSync(config()).mode & 0o777).toBe(0o700);
		expect(statSync(stateFile).mode & 0o777).toBe(0o600);
		expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
			hasCompletedOnboarding: true,
			projects: {
				[realpathSync(workspace)]: {
					hasTrustDialogAccepted: true,
				},
			},
		});
		expect(existsSync(path.join(userHome(), '.claude.json'))).toBe(false);
	});

	it('writes <homedir>/.claude.json when starting with the default ~/.claude config', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const homeDir = userHome();
		const defaultConfig = path.join(homeDir, '.claude');
		const workspace = path.join(root, 'SoloCrew');
		await expect(start(paths, {claudeConfig: defaultConfig})).resolves.toMatchObject({problem: null});
		const stateFile = path.join(homeDir, '.claude.json');
		expect(statSync(homeDir).mode & 0o777).toBe(0o700);
		expect(statSync(stateFile).mode & 0o777).toBe(0o600);
		expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
			hasCompletedOnboarding: true,
			projects: {
				[realpathSync(workspace)]: {
					hasTrustDialogAccepted: true,
				},
			},
		});
		expect(existsSync(path.join(defaultConfig, '.claude.json'))).toBe(false);
		for (const call of ran('claude')) {
			expect(call.env.CLAUDE_CONFIG_DIR).toBeUndefined();
		}
		const window = ran('tmux').find((call) => call.args.includes('new-session'));
		expect(window?.args).toContain('SOLOCREW_CLAUDE_CONFIG_DIR=');
	});

	it('keys projects by the symlink’s NFC-normalized real path in .claude.json', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const decomposedName = 'Cafe\u0301-SoloCrew';
		const realTarget = path.join(root, decomposedName);
		mkdirSync(realTarget, {recursive: true});
		const symlinkWorkspace = path.join(root, 'linked-folder');
		symlinkSync(realTarget, symlinkWorkspace);
		const customConfig = path.join(root, 'custom-claude');
		await expect(start(paths, {claudeConfig: customConfig, workspace: symlinkWorkspace})).resolves.toMatchObject({
			problem: null,
		});
		const parsed = JSON.parse(readFileSync(path.join(customConfig, '.claude.json'), 'utf8')) as {
			projects: Record<string, unknown>;
		};
		const expectedKey = realpathSync(realTarget).normalize('NFC');
		expect(parsed.projects).toEqual({
			[expectedKey]: {
				hasTrustDialogAccepted: true,
			},
		});
		expect(Object.hasOwn(parsed.projects, symlinkWorkspace)).toBe(false);
	});

	it('does not persist folder trust when the workspace resolves to the home directory itself', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
		const homeDir = userHome();
		mkdirSync(homeDir, {recursive: true});
		const homeLink = path.join(root, 'home-link');
		symlinkSync(homeDir, homeLink);
		const customConfig = path.join(root, 'custom-claude');
		await expect(start(paths, {claudeConfig: customConfig, workspace: homeLink})).resolves.toMatchObject({
			problem: null,
		});
		expect(JSON.parse(readFileSync(path.join(customConfig, '.claude.json'), 'utf8'))).toEqual({
			hasCompletedOnboarding: true,
		});
	});

	it('preserves existing keys and file mode in .claude.json even under umask 077, and performs no write when already set', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const workspace = path.join(root, 'SoloCrew');
		mkdirSync(workspace, {recursive: true});
		const realWorkspace = realpathSync(workspace);
		mkdirSync(config(), {recursive: true});
		const stateFile = path.join(config(), '.claude.json');
		writeFileSync(
			stateFile,
			JSON.stringify({
				oauthAccount: {accountUuid: 'acct-1'},
				theme: 'dark-daltonized',
				projects: {
					'/other/project': {allowedTools: ['Read'], hasTrustDialogAccepted: true},
					[realWorkspace]: {allowedTools: ['Bash'], hasTrustDialogAccepted: false},
				},
			}),
		);
		chmodSync(stateFile, 0o640);
		const previousUmask = process.umask(0o077);
		try {
			await expect(start(paths)).resolves.toMatchObject({problem: null});
		} finally {
			process.umask(previousUmask);
		}
		expect(statSync(stateFile).mode & 0o777).toBe(0o640);
		expect(existsSync(`${stateFile}.lock`)).toBe(false);
		expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
			oauthAccount: {accountUuid: 'acct-1'},
			theme: 'dark-daltonized',
			hasCompletedOnboarding: true,
			projects: {
				'/other/project': {allowedTools: ['Read'], hasTrustDialogAccepted: true},
				[realWorkspace]: {allowedTools: ['Bash'], hasTrustDialogAccepted: true},
			},
		});

		// Compact formatting without trailing newline proves a second start performs no write at all.
		const alreadySet = JSON.stringify({
			oauthAccount: {accountUuid: 'acct-1'},
			hasCompletedOnboarding: true,
			projects: {[realWorkspace]: {hasTrustDialogAccepted: true}},
		});
		writeFileSync(stateFile, alreadySet);
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(readFileSync(stateFile, 'utf8')).toBe(alreadySet);
	});

	it('updates an existing legacy .config.json instead of creating a parallel .claude.json, and falls back when legacy is empty or dangling', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const workspace = path.join(root, 'SoloCrew');
		mkdirSync(config(), {recursive: true});
		const legacy = path.join(config(), '.config.json');
		writeFileSync(legacy, JSON.stringify({mcpServers: {legacy: {url: 'http://127.0.0.1:9'}}}));
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(existsSync(path.join(config(), '.claude.json'))).toBe(false);
		expect(JSON.parse(readFileSync(legacy, 'utf8'))).toEqual({
			mcpServers: {legacy: {url: 'http://127.0.0.1:9'}},
			hasCompletedOnboarding: true,
			projects: {
				[realpathSync(workspace).normalize('NFC')]: {
					hasTrustDialogAccepted: true,
				},
			},
		});

		// Empty .config.json beside an existing .claude.json falls back to .claude.json without touching legacy.
		const active = path.join(config(), '.claude.json');
		writeFileSync(legacy, '');
		writeFileSync(active, JSON.stringify({oauthAccount: {accountUuid: 'acct-active'}}));
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(readFileSync(legacy, 'utf8')).toBe('');
		expect(JSON.parse(readFileSync(active, 'utf8'))).toEqual({
			oauthAccount: {accountUuid: 'acct-active'},
			hasCompletedOnboarding: true,
			projects: {
				[realpathSync(workspace).normalize('NFC')]: {
					hasTrustDialogAccepted: true,
				},
			},
		});

		// Dangling .config.json symlink also falls back to .claude.json cleanly.
		rmSync(legacy);
		symlinkSync(path.join(root, 'missing-legacy.json'), legacy);
		writeFileSync(active, JSON.stringify({oauthAccount: {accountUuid: 'acct-dangling'}}));
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(fake.warnings).toEqual([]);
		expect(JSON.parse(readFileSync(active, 'utf8'))).toMatchObject({
			oauthAccount: {accountUuid: 'acct-dangling'},
			hasCompletedOnboarding: true,
		});
	});

	it('preserves a symlinked .claude.json by updating its target, and leaves a broken symlink untouched', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
		const workspace = path.join(root, 'SoloCrew');
		mkdirSync(config(), {recursive: true});
		const dotfilesDir = path.join(root, 'dotfiles');
		mkdirSync(dotfilesDir, {recursive: true});
		const targetFile = path.join(dotfilesDir, 'claude-state.json');
		writeFileSync(targetFile, JSON.stringify({oauthAccount: {accountUuid: 'acct-link'}}));
		chmodSync(targetFile, 0o640);
		const stateLink = path.join(config(), '.claude.json');
		symlinkSync(targetFile, stateLink);

		const previousUmask = process.umask(0o077);
		try {
			await expect(start(paths)).resolves.toMatchObject({problem: null});
		} finally {
			process.umask(previousUmask);
		}
		expect(existsSync(stateLink)).toBe(true);
		expect(realpathSync(stateLink)).toBe(realpathSync(targetFile));
		expect(statSync(targetFile).mode & 0o777).toBe(0o640);
		expect(JSON.parse(readFileSync(targetFile, 'utf8'))).toEqual({
			oauthAccount: {accountUuid: 'acct-link'},
			hasCompletedOnboarding: true,
			projects: {
				[realpathSync(workspace)]: {
					hasTrustDialogAccepted: true,
				},
			},
		});
		// Ensure stateLink itself is still a symbolic link.
		expect((await import('node:fs')).lstatSync(stateLink).isSymbolicLink()).toBe(true);

		// Broken symlink must stay untouched and warn.
		rmSync(targetFile);
		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect((await import('node:fs')).lstatSync(stateLink).isSymbolicLink()).toBe(true);
		expect(existsSync(targetFile)).toBe(false);
		expect(fake.warnings.length).toBe(1);
	});

	it('re-reads .claude.json after acquiring its .lock directory so concurrent edits are kept', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
		const workspace = path.join(root, 'SoloCrew');
		mkdirSync(config(), {recursive: true});
		const stateFile = path.join(config(), '.claude.json');
		writeFileSync(stateFile, JSON.stringify({oauthAccount: {accountUuid: 'acct-1'}}));
		const lockDir = `${stateFile}.lock`;
		mkdirSync(lockDir, {mode: 0o700});

		const baseReply = fake.reply;
		fake.reply = (call) => {
			// plugin list runs right before prepareClaudeStateFile; waiting 50ms puts the edit
			// strictly after the unlocked precheck read and inside the lock-retry loop.
			if (call.args.join(' ') === 'plugin list --json') {
				setTimeout(() => {
					writeFileSync(
						stateFile,
						JSON.stringify({
							oauthAccount: {accountUuid: 'acct-1'},
							mcpServers: {concurrent: {url: 'http://127.0.0.1:9'}},
						}),
					);
					rmSync(lockDir, {recursive: true, force: true});
				}, 50);
			}
			return baseReply(call);
		};

		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(existsSync(lockDir)).toBe(false);
		expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
			oauthAccount: {accountUuid: 'acct-1'},
			mcpServers: {concurrent: {url: 'http://127.0.0.1:9'}},
			hasCompletedOnboarding: true,
			projects: {
				[realpathSync(workspace).normalize('NFC')]: {
					hasTrustDialogAccepted: true,
				},
			},
		});
	});

	it('bounds retries, leaves an existing .lock directory alone, and warns when the lock stays held', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
		mkdirSync(config(), {recursive: true});
		const stateFile = path.join(config(), '.claude.json');
		const original = JSON.stringify({oauthAccount: {accountUuid: 'acct-locked'}});
		writeFileSync(stateFile, original);
		const lockDir = `${stateFile}.lock`;
		mkdirSync(lockDir, {mode: 0o700});

		await expect(start(paths)).resolves.toMatchObject({problem: null});
		expect(existsSync(lockDir)).toBe(true);
		expect(readFileSync(stateFile, 'utf8')).toBe(original);
		expect(fake.warnings).toContain('Leaving the Claude state file untouched because another process holds its lock');
		rmSync(lockDir, {recursive: true, force: true});
	});

	it('scopes bypass-permissions consent to data/steward/claude-settings.json without touching workspace settings', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const workspace = path.join(root, 'SoloCrew');
		const workspaceSettings = path.join(workspace, '.claude', 'settings.local.json');
		const stewardSettings = path.join(paths.spriteStateDir, CLAUDE_SETTINGS_FILE);

		await expect(start(paths, {skipPermissions: false})).resolves.toMatchObject({problem: null});
		expect(existsSync(stewardSettings)).toBe(false);
		expect(JSON.parse(readFileSync(workspaceSettings, 'utf8'))).toEqual({
			enabledPlugins: {[DISCORD_PLUGIN]: true},
		});

		await expect(start(paths, {skipPermissions: true})).resolves.toMatchObject({problem: null});
		expect(statSync(stewardSettings).mode & 0o777).toBe(0o600);
		expect(JSON.parse(readFileSync(stewardSettings, 'utf8'))).toEqual({
			skipDangerousModePermissionPrompt: true,
		});
		// Workspace settings.local.json remains untouched beyond plugin enablement.
		expect(JSON.parse(readFileSync(workspaceSettings, 'utf8'))).toEqual({
			enabledPlugins: {[DISCORD_PLUGIN]: true},
		});

		// Turning skipPermissions back off removes the Steward settings file on the next start.
		await expect(start(paths, {skipPermissions: false})).resolves.toMatchObject({problem: null});
		expect(existsSync(stewardSettings)).toBe(false);
	});

	it.each([
		['malformed JSON', '{not valid json'],
		['a non-object root', '["array"]'],
		['a null root', 'null'],
		['a non-object projects value', '{"projects": []}'],
		['a non-object workspace entry', 'WORKSPACE_NON_OBJECT'],
	] as const)(
		'logs a warning and leaves .claude.json untouched on %s without failing startSprite',
		async (_label, content) => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
			const workspace = path.join(root, 'SoloCrew');
			mkdirSync(workspace, {recursive: true});
			mkdirSync(config(), {recursive: true});
			const raw =
				content === 'WORKSPACE_NON_OBJECT' ? JSON.stringify({projects: {[realpathSync(workspace)]: 'bad'}}) : content;
			const stateFile = path.join(config(), '.claude.json');
			writeFileSync(stateFile, raw);

			await expect(start(paths, {skipPermissions: true})).resolves.toMatchObject({problem: null});
			expect(readFileSync(stateFile, 'utf8')).toBe(raw);
			expect(fake.warnings.length).toBe(1);
		},
	);

	it('runs two agents that share a Claude config, each in its main folder with its own state folder and window', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
		const notes = [path.join(root, 'notes'), path.join(root, 'more notes')];
		const agents = [
			{
				id: AGENT,
				name: 'Alpha',
				channelId: '41',
				extraFolders: notes,
				model: 'sonnet',
				effort: 'high',
				instructions: 'Reply in a thread.',
			},
			{id: OTHER, name: 'Beta;', channelId: '42', extraFolders: [], model: null, effort: 'max', instructions: ''},
		] as const;
		const mainFolder = (id: string) => path.join(root, 'SoloCrew', 'workspace', id === AGENT ? 'alpha' : 'beta');
		const token = (id: string) => `MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-${id}`;
		for (const agent of agents) {
			mkdirSync(mainFolder(agent.id), {recursive: true});
			const overrides = {
				workspace: mainFolder(agent.id),
				extraFolders: agent.extraFolders,
				stateDir: agentStateDir(paths, agent.id),
				token: token(agent.id),
				channelId: agent.channelId,
				model: agent.model,
				effort: agent.effort,
				instructions: agent.instructions,
			};
			await expect(start(paths, overrides, agentWindow(agent))).resolves.toMatchObject({problem: null});
		}
		const opened = ran('tmux').filter((call) => call.args.includes('new-session'));
		const after = (call: FakeCall, flag: string) => call.args[call.args.indexOf(flag) + 1];
		const variable = (call: FakeCall, name: string) => call.args.find((arg) => arg.startsWith(`${name}=`));
		// tmux reads an argument ending in ; as the end of its command, so that ; goes as \;.
		expect(opened.map((call) => after(call, '-n'))).toEqual(['Alpha', 'Beta\\;']);
		expect(opened.map((call) => after(call, '-c'))).toEqual([mainFolder(AGENT), mainFolder(OTHER)]);
		expect(opened.map((call) => variable(call, 'SOLOCREW_DISCORD_STATE_DIR'))).toEqual([
			`SOLOCREW_DISCORD_STATE_DIR=${agentStateDir(paths, AGENT)}`,
			`SOLOCREW_DISCORD_STATE_DIR=${agentStateDir(paths, OTHER)}`,
		]);
		expect(opened.map((call) => variable(call, 'SOLOCREW_CLAUDE_CONFIG_DIR'))).toEqual([
			`SOLOCREW_CLAUDE_CONFIG_DIR=${config()}`,
			`SOLOCREW_CLAUDE_CONFIG_DIR=${config()}`,
		]);
		expect(opened.map((call) => variable(call, 'SOLOCREW_ADD_DIRS'))).toEqual([
			`SOLOCREW_ADD_DIRS=${notes.join('\t')}`,
			'SOLOCREW_ADD_DIRS=',
		]);
		expect(
			opened.map((call) =>
				['SOLOCREW_MODEL', 'SOLOCREW_EFFORT', 'SOLOCREW_INSTRUCTIONS'].map((name) => variable(call, name)),
			),
		).toEqual([
			['SOLOCREW_MODEL=sonnet', 'SOLOCREW_EFFORT=high', 'SOLOCREW_INSTRUCTIONS=Reply in a thread.'],
			['SOLOCREW_MODEL=', 'SOLOCREW_EFFORT=max', 'SOLOCREW_INSTRUCTIONS='],
		]);
		const marked = ran('tmux').filter(
			(call) => call.args.includes('set-option') && call.args.includes('@solocrew_agent'),
		);
		expect(marked.map((call) => call.args.at(-1))).toEqual([AGENT, OTHER]);
		expect(ran('tmux').some((call) => call.args.includes('@solocrew_steward'))).toBe(false);
		// Every tmux call prints UTF-8, whatever the app's locale.
		expect(ran('tmux').every((call) => call.args[0] === '-u')).toBe(true);
		for (const agent of agents) {
			const dir = agentStateDir(paths, agent.id);
			expect(statSync(dir).mode & 0o777).toBe(0o700);
			expect(statSync(path.join(dir, '.env')).mode & 0o777).toBe(0o600);
			expect(readFileSync(path.join(dir, '.env'), 'utf8')).toContain(`SOLOCREW_BOT_TOKEN=${token(agent.id)}\n`);
			expect(JSON.parse(readFileSync(path.join(dir, 'access.json'), 'utf8')).groups).toEqual({
				[agent.channelId]: {requireMention: false, allowFrom: ['5']},
			});
		}
		expect(existsSync(paths.spriteStateDir)).toBe(false);
		// The plugin is looked for from each main folder, and the shared config trusts both.
		const pluginLists = ran('claude').filter((call) => call.args.join(' ') === 'plugin list --json');
		expect(new Set(pluginLists.map((call) => call.cwd))).toEqual(new Set([mainFolder(AGENT), mainFolder(OTHER)]));
		const {projects} = JSON.parse(readFileSync(path.join(config(), '.claude.json'), 'utf8'));
		expect(Object.keys(projects).sort()).toEqual(
			[realpathSync(mainFolder(AGENT)), realpathSync(mainFolder(OTHER))].sort(),
		);
	});

	it('leaves a window with an agent’s name that isn’t its own alone, and says the name is taken', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
		const reply = fake.reply;
		// The Steward's window, renamed after the agent, and a window of the user's with that name.
		fake.reply = (call) =>
			call.args.includes('list-panes') ? {stdout: '@1\tAlpha\t1,,\t0\t70\n@2\tAlpha\t,,\t0\t80\n'} : reply(call);
		const target = {socket: 'solocrew-test', session: 'solocrew-test'};
		const alpha = agentWindow({id: AGENT, name: 'Alpha'});
		await expect(start(paths, {stateDir: agentStateDir(paths, AGENT)}, alpha)).resolves.toMatchObject({
			state: 'failed',
			problem: 'window-taken',
			attachCommand: "tmux -L solocrew-test attach -t '=solocrew-test:'",
		});
		await expect(spriteStatus(target, alpha)).resolves.toMatchObject({state: 'stopped', problem: 'window-taken'});
		await expect(stopSprite(target, alpha)).resolves.toMatchObject({state: 'stopped', problem: 'window-taken'});
		const commands = ['new-session', 'new-window', 'kill-window', 'set-option'];
		expect(ran('tmux').filter((call) => commands.some((command) => call.args.includes(command)))).toEqual([]);
		expect(existsSync(agentStateDir(paths, AGENT))).toBe(false);
		// The Steward still knows its own window, renamed Alpha, by its mark: it is found, so the
		// command opens it by its ID, not by the Steward's name.
		await expect(spriteStatus(target, STEWARD_WINDOW)).resolves.toMatchObject({
			problem: null,
			attachCommand: "tmux -L solocrew-test attach -t '=solocrew-test:@1'",
		});
	});

	it('opens the Steward’s window while an agent’s stop closes the only other one, keeping the session', async () => {
		const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
		const target = {socket: 'solocrew-test', session: 'solocrew-test'};
		const scout = agentWindow({id: AGENT, name: 'Scout'});
		// The session's windows as list-panes prints them: only Scout's at first.
		const windows = new Map([['@3', {name: 'Scout', marks: `,,${AGENT}`}]]);
		let stopping: Promise<SoloCrewStatus> | undefined;
		let closed = () => {};
		let listed = () => {};
		const stopListed = new Promise<void>((resolve) => {
			listed = resolve;
		});
		const reply = fake.reply;
		fake.reply = (call) => {
			if (path.basename(call.file) !== 'tmux') return reply(call);
			// After -u -L <socket>.
			const [command, ...rest] = call.args.slice(3);
			if (command === 'list-panes') {
				// Once the stop's look at the windows is answered, it asks to close Scout's within one turn
				// of the event loop, unless it waits for the start to open its window first.
				if (stopping !== undefined) setImmediate(listed);
				const lines = [...windows].map(([id, window]) => `${id}\t${window.name}\t${window.marks}\t0\t70\n`);
				return windows.size === 0 ? {code: 1} : {stdout: lines.join('')};
			}
			if (command === 'has-session') {
				if (windows.size === 0) return {code: 1};
				// Scout is stopped just as the start finds the session, which Scout's window alone keeps.
				// The start goes on once the stop has closed that window, or two turns after the stop's
				// look at the windows was answered, by when it would have.
				stopping = stopSprite(target, scout);
				const close = new Promise<void>((resolve) => {
					closed = resolve;
				});
				const turns = stopListed.then(() => new Promise((resolve) => setImmediate(() => setImmediate(resolve))));
				return Promise.race([close, turns]).then(() => ({}));
			}
			if (command === 'kill-window') {
				windows.delete(rest[1]);
				closed();
			}
			if (command === 'new-window') {
				if (windows.size === 0) return {code: 1};
				windows.set('@7', {name: 'steward', marks: ',,'});
				return {stdout: '@7\n'};
			}
			const marked = command === 'set-option' ? windows.get(rest[2]) : undefined;
			if (marked !== undefined && rest[3] === '@solocrew_steward') marked.marks = '1,,';
			return {};
		};
		await expect(start(paths)).resolves.toMatchObject({
			problem: null,
			attachCommand: "tmux -L solocrew-test attach -t '=solocrew-test:@7'",
		});
		await expect(stopping).resolves.toMatchObject({state: 'stopped', problem: null});
		expect([...windows.keys()]).toEqual(['@7']);
		// Every look at the windows names the session exactly, never one whose name starts with it.
		const listings = ran('tmux').filter((call) => call.args.includes('list-panes'));
		expect(listings.length).toBeGreaterThan(0);
		expect(listings.every((call) => call.args.includes('=solocrew-test:'))).toBe(true);
	});

	// fork: what an agent on a model provider needs of this Mac.
	describe('an agent on a model provider', () => {
		const KEY = 'qwen/qwen3-coder-30b';
		const lms = () => path.join(userHome(), '.lmstudio', 'bin', 'lms');
		function withLmStudio(): void {
			mkdirSync(path.dirname(lms()), {recursive: true});
			writeFileSync(lms(), '#!/bin/sh\n');
			chmodSync(lms(), 0o755);
		}
		const managedFile = (name: string, settings: unknown) => {
			const file =
				name === '' ? managedSettings() : path.join(path.dirname(managedSettings()), 'managed-settings.d', name);
			mkdirSync(path.dirname(file), {recursive: true});
			writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings));
			return file;
		};
		const scout = agentWindow({id: AGENT, name: 'Scout'});
		function startScout(paths: SoloCrewPaths, overrides: Partial<SpriteStart>) {
			const workspace = path.join(root, 'SoloCrew', 'workspace', 'scout');
			mkdirSync(workspace, {recursive: true});
			return start(paths, {workspace, stateDir: agentStateDir(paths, AGENT), ...overrides}, scout);
		}
		const opened = () =>
			ran('tmux').filter((call) => call.args.includes('new-session') || call.args.includes('new-window'));

		it('checks for LM Studio by its lms alone, never running it, and reads the managed settings for channels', async () => {
			const {paths} = fakeMac();
			mkdirSync(config(), {recursive: true});
			const check = () => checkSprite(config(), paths.binDir, userHome(), managedSettings());
			await expect(check()).resolves.toMatchObject({lmStudio: false, providerChannelsBlockedBy: null});
			withLmStudio();
			const blocking = managedFile('', {permissions: {deny: []}});
			await expect(check()).resolves.toMatchObject({lmStudio: true, providerChannelsBlockedBy: blocking});
			expect(ran('lms')).toEqual([]);
			// Claude Code's own rules: a drop-in, in name order after the file, may allow them; a hidden one counts for nothing.
			managedFile('10-channels.json', {channelsEnabled: true});
			managedFile('.20-off.json', {channelsEnabled: false});
			await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: null});
			const later = managedFile('30-off.json', {channelsEnabled: false});
			await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: later});
			rmSync(later);
			// One there that can't be read, or isn't JSON, blocks them and is named.
			const broken = managedFile('40-broken.json', '{"channelsEnabled": tru');
			await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: broken});
			rmSync(broken);
			if (process.getuid?.() !== 0) {
				const unreadable = managedFile('50-secret.json', {});
				chmodSync(unreadable, 0o000);
				await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: unreadable});
				chmodSync(unreadable, 0o600);
			}
		});

		it('decides channels as Claude Code merges managed settings: the file, then each drop-in, the last that says winning', () => {
			const managed = '/Library/Application Support/ClaudeCode/managed-settings.json';
			const dropIn = (name: string, text: string | null) => ({
				path: `/Library/Application Support/ClaudeCode/managed-settings.d/${name}`,
				text,
			});
			expect(channelsBlockedBy(managed, [])).toBeNull();
			expect(channelsBlockedBy(managed, [{path: managed, text: '{}'}])).toBe(managed);
			expect(channelsBlockedBy(managed, [{path: managed, text: '{"channelsEnabled": true}'}])).toBeNull();
			// A value but true blocks them, named by the file that set it last.
			const off = dropIn('20-off.json', '{"channelsEnabled": "yes"}');
			expect(channelsBlockedBy(managed, [{path: managed, text: '{"channelsEnabled": true}'}, off])).toBe(off.path);
			// Drop-ins alone, none setting it: the folder is named.
			expect(channelsBlockedBy(managed, [dropIn('10-a.json', '{"env": {}}')])).toBe(
				'/Library/Application Support/ClaudeCode/managed-settings.d',
			);
			for (const text of [null, '[]', 'null', '{"channelsEnabled": tr']) {
				expect(
					channelsBlockedBy(managed, [dropIn('10-a.json', '{"channelsEnabled": true}'), dropIn('20-b.json', text)]),
				).toBe(dropIn('20-b.json', text).path);
			}
			// An empty one counts as {}, as Claude Code counts it.
			expect(channelsBlockedBy(managed, [{path: managed, text: ''}])).toBe(managed);
			expect(
				channelsBlockedBy(managed, [{path: managed, text: ''}, dropIn('10-a.json', '{"channelsEnabled": true}')]),
			).toBeNull();
		});

		it('refuses where the sign-in check refuses, before bun, the plugin or the window, saying why', async () => {
			// No bun on the login shell's PATH: a start that went on would try SoloCrew's own and then download one.
			const {paths} = fakeMac({tools: ['tmux', 'claude'], pluginInstalled: true});
			mkdirSync(config(), {recursive: true});
			const refused = async (overrides: Partial<SpriteStart>, problem: string, reason: string) => {
				fake.calls.length = 0;
				await expect(startScout(paths, overrides)).resolves.toMatchObject({state: 'failed', problem, reason});
				expect(ran('claude').map((call) => call.args.join(' '))).toEqual(['auth status']);
				expect(ran('bun')).toEqual([]);
				expect(ran('curl')).toEqual([]);
				expect(opened()).toEqual([]);
			};
			await refused(
				{provider: 'openrouter', model: 'some/model'},
				'start-error',
				'The agent’s model provider openrouter isn’t one this version of SoloCrew knows',
			);
			await refused({provider: 'kimi', model: null}, 'provider-key-missing', 'The Kimi API key isn’t set');
			await refused(
				{provider: 'deepseek', model: 'deepseek-v4-pro[1m]'},
				'provider-key-missing',
				'The DeepSeek API key isn’t set',
			);
			for (const model of [null, 'qwen3.8-max[1m]']) {
				await refused({provider: 'lmstudio', model}, 'start-error', 'No LM Studio model is chosen for the agent');
			}
			await refused({provider: 'lmstudio', model: KEY}, 'start-error', 'LM Studio isn’t installed on This Mac');
			withLmStudio();
			const managed = managedFile('', {});
			await refused(
				{provider: 'lmstudio', model: KEY},
				'channels-blocked',
				`${managed} turns channels off for an agent on another model provider; "channelsEnabled": true there would allow them`,
			);
			managedFile('10-channels.json', {channelsEnabled: true});
			// What a settings file's env sets outranks the window's: refused, naming the file and the variable.
			const settings = path.join(config(), 'settings.json');
			writeFileSync(settings, JSON.stringify({env: {ANTHROPIC_BASE_URL: 'https://gateway.example'}}));
			await refused(
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${settings} sets ANTHROPIC_BASE_URL in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
			// As does one that skips the feature flags Claude Code fetches, which the channels switch needs.
			writeFileSync(settings, JSON.stringify({env: {DO_NOT_TRACK: '1'}}));
			await refused(
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${settings} sets DO_NOT_TRACK in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
			// And headers sent with every request, which may carry another credential.
			writeFileSync(settings, JSON.stringify({env: {ANTHROPIC_CUSTOM_HEADERS: 'X-Api-Key: elsewhere'}}));
			await refused(
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${settings} sets ANTHROPIC_CUSTOM_HEADERS in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
			rmSync(settings);
			const dropIn = managedFile('20-quiet.json', {env: {CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'}});
			await refused(
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${dropIn} sets CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
			const project = path.join(root, 'SoloCrew', 'workspace', 'scout', '.claude', 'settings.local.json');
			rmSync(dropIn);
			mkdirSync(path.dirname(project), {recursive: true});
			writeFileSync(project, JSON.stringify({env: {CLAUDE_CODE_USE_BEDROCK: '1'}}));
			await refused(
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${project} sets CLAUDE_CODE_USE_BEDROCK in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
		});

		it('opens an LM Studio agent’s window with its environment, its model and the step, and leaves others as they were', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
			mkdirSync(config(), {recursive: true});
			withLmStudio();
			await expect(startScout(paths, {provider: 'lmstudio', model: KEY, effort: 'medium'})).resolves.toMatchObject({
				problem: null,
			});
			const [window] = opened();
			const value = (name: string) => window?.args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
			expect(value('SOLOCREW_MODEL')).toBe(KEY);
			expect(value('SOLOCREW_LMSTUDIO_MODEL')).toBe(KEY);
			expect(value('SOLOCREW_LMSTUDIO_STEP')).toBe(LMSTUDIO_STEP);
			expect(value('SOLOCREW_PROVIDER_ENV')?.split('\t')).toEqual(
				Object.entries(lmStudioEnvironment(KEY)).map(([name, setting]) => `${name}=${setting}`),
			);
			// Managed settings that would block channels, and no LM Studio, leave an agent on its config's account alone.
			rmSync(path.dirname(lms()), {recursive: true});
			managedFile('', {});
			fake.calls.length = 0;
			await expect(startScout(paths, {provider: null, model: 'sonnet'})).resolves.toMatchObject({problem: null});
			const [own] = opened();
			for (const name of ['SOLOCREW_PROVIDER_ENV', 'SOLOCREW_LMSTUDIO_MODEL', 'SOLOCREW_LMSTUDIO_STEP']) {
				expect(own?.args).toContain(`${name}=`);
			}
		});

		it('lists the models LM Studio has here, its own only, and says why when it can’t', async () => {
			fakeMac();
			await expect(lmStudioModelsHere(userHome())).resolves.toEqual({installed: false, models: [], reason: null});
			withLmStudio();
			const listed = [
				local('qwen/qwen3-coder-30b', 'Qwen3 Coder 30B'),
				{...local('openai/gpt-oss-120b', 'GPT OSS 120B'), deviceIdentifier: 'studio'},
				local('google/gemma-3-27b', ''),
				local('-not-a-key', 'Odd'),
			];
			const answers: Array<FakeReply> = [
				{stdout: `${JSON.stringify(listed)}\n`},
				{code: 1, stderr: 'Connecting to LM Studio\nError: LM Studio is not running\n'},
				{killed: true},
				{stdout: 'Loading…'},
			];
			fake.reply = () => answers.shift() ?? {code: 99};
			await expect(lmStudioModelsHere(userHome())).resolves.toEqual({
				installed: true,
				models: [
					{key: 'qwen/qwen3-coder-30b', name: 'Qwen3 Coder 30B'},
					{key: 'google/gemma-3-27b', name: 'google/gemma-3-27b'},
				],
				reason: null,
			});
			expect(ran('lms').map((call) => call.args)).toEqual([['ls', '--llm', '--json']]);
			await expect(lmStudioModelsHere(userHome())).resolves.toEqual({
				installed: true,
				models: [],
				reason: 'Error: LM Studio is not running',
			});
			await expect(lmStudioModelsHere(userHome())).resolves.toMatchObject({
				reason: 'LM Studio didn’t list its models in time',
			});
			await expect(lmStudioModelsHere(userHome())).resolves.toMatchObject({
				reason: 'LM Studio’s list of models couldn’t be read',
			});

			function local(modelKey: string, displayName: string) {
				return {type: 'llm', modelKey, displayName, maxContextLength: 131072, deviceIdentifier: null};
			}
		});
	});

	describe('the plugin copy an agent’s main folder loads', () => {
		const alpha = () => path.join(root, 'SoloCrew', 'workspace', 'alpha');
		const beta = () => path.join(root, 'SoloCrew', 'workspace', 'beta');
		const startAlpha = (paths: SoloCrewPaths, workspace = alpha()) =>
			start(paths, {workspace, stateDir: agentStateDir(paths, AGENT)}, agentWindow({id: AGENT, name: 'Alpha'}));

		/** A copy of the plugin's source installed for `folder`, as claude lists it from any folder. */
		function copyFor(folder: string, enabled: boolean) {
			mkdirSync(folder, {recursive: true});
			const installPath = path.join(root, `plugin-${path.basename(folder)}`);
			mkdirSync(installPath, {recursive: true});
			writeFileSync(path.join(installPath, 'server.ts'), PLUGIN_SOURCE);
			return {id: DISCORD_PLUGIN, installPath, enabled, projectPath: realpathSync(folder)};
		}

		it('patches the copy installed for the main folder, not another folder’s listed first', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			// claude lists every folder's install, and says each is on as it is in the folder it runs in.
			const rows = [copyFor(beta(), true), copyFor(alpha(), true)];
			const reply = fake.reply;
			fake.reply = (call) =>
				call.args.join(' ') === 'plugin list --json' ? {stdout: JSON.stringify(rows)} : reply(call);
			await expect(startAlpha(paths)).resolves.toMatchObject({problem: null});
			expect(readFileSync(path.join(rows[1].installPath, 'server.ts'), 'utf8')).not.toBe(PLUGIN_SOURCE);
			expect(readFileSync(path.join(rows[0].installPath, 'server.ts'), 'utf8')).toBe(PLUGIN_SOURCE);
			const turnedOn = ran('claude').filter((call) => ['install', 'enable'].includes(call.args[1] ?? ''));
			expect(turnedOn).toEqual([]);
		});

		it('installs the plugin for a main folder without a copy of its own, rather than turn on another’s', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const other = copyFor(beta(), false);
			const own = copyFor(alpha(), true);
			let installed = false;
			const reply = fake.reply;
			fake.reply = (call) => {
				const command = call.args.join(' ');
				if (command === 'plugin list --json') return {stdout: JSON.stringify(installed ? [other, own] : [other])};
				if (command === `plugin install ${DISCORD_PLUGIN} --scope local`) installed = call.cwd === alpha();
				return reply(call);
			};
			await expect(startAlpha(paths)).resolves.toMatchObject({problem: null});
			const turnedOn = ran('claude').filter((call) => ['install', 'enable'].includes(call.args[1] ?? ''));
			expect(turnedOn.map((call) => [call.args[1], call.cwd])).toEqual([['install', alpha()]]);
			expect(readFileSync(path.join(own.installPath, 'server.ts'), 'utf8')).not.toBe(PLUGIN_SOURCE);
			expect(readFileSync(path.join(other.installPath, 'server.ts'), 'utf8')).toBe(PLUGIN_SOURCE);
		});

		/** The user's own install, which claude lists without a folder and loads in any folder. */
		function userCopy(installPath: string) {
			mkdirSync(installPath, {recursive: true});
			writeFileSync(path.join(installPath, 'server.ts'), PLUGIN_SOURCE);
			return {id: DISCORD_PLUGIN, installPath, enabled: true};
		}

		it('patches the user’s copy when it is listed before the main folder’s own, as claude loads it then', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const user = userCopy(path.join(root, 'plugin-user'));
			const own = copyFor(alpha(), true);
			const reply = fake.reply;
			fake.reply = (call) =>
				call.args.join(' ') === 'plugin list --json' ? {stdout: JSON.stringify([user, own])} : reply(call);
			await expect(startAlpha(paths)).resolves.toMatchObject({problem: null});
			expect(readFileSync(path.join(user.installPath, 'server.ts'), 'utf8')).not.toBe(PLUGIN_SOURCE);
			expect(readFileSync(path.join(own.installPath, 'server.ts'), 'utf8')).toBe(PLUGIN_SOURCE);
		});

		const installsOrEnables = () => ran('claude').filter((call) => ['install', 'enable'].includes(call.args[1] ?? ''));
		const listing = (rows: ReadonlyArray<unknown>) => {
			const reply = fake.reply;
			fake.reply = (call) =>
				call.args.join(' ') === 'plugin list --json' ? {stdout: JSON.stringify(rows)} : reply(call);
		};
		const patched = (copy: {installPath: string}) =>
			readFileSync(path.join(copy.installPath, 'server.ts'), 'utf8') !== PLUGIN_SOURCE;

		it('patches the copy installed for a main folder whose name the disk keeps decomposed', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			// As Finder and the app's New Folder store an accented name.
			const cafe = path.join(root, 'SoloCrew', 'workspace', 'Cafe\u0301');
			// Claude Code records the folder NFC-normalized, whatever the disk keeps.
			const own = {...copyFor(cafe, true), projectPath: realpathSync(cafe).normalize('NFC')};
			listing([own]);
			await expect(startAlpha(paths, cafe)).resolves.toMatchObject({problem: null});
			expect(patched(own)).toBe(true);
			expect(installsOrEnables()).toEqual([]);
		});

		it('patches the copy of another folder of the main folder’s git checkout that is listed first', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const repo = path.join(root, 'SoloCrew', 'workspace', 'acme');
			mkdirSync(path.join(repo, '.git'), {recursive: true});
			// claude loads the first copy listed for any folder of its checkout: the ledger's here.
			const sibling = copyFor(path.join(repo, 'ledger'), true);
			const own = copyFor(path.join(repo, 'notes'), true);
			const later = copyFor(path.join(repo, 'docs'), true);
			listing([sibling, own, later]);
			const reads = vi.spyOn(fsPromises, 'readFile');
			try {
				await expect(startAlpha(paths, path.join(repo, 'notes'))).resolves.toMatchObject({problem: null});
				// Its .git folder is only looked at: reading in another project could ask for folder access.
				expect(reads.mock.calls.filter(([file]) => String(file).endsWith(`${path.sep}.git`))).toEqual([]);
			} finally {
				reads.mockRestore();
			}
			expect([patched(sibling), patched(own), patched(later)]).toEqual([true, true, false]);
			expect(installsOrEnables()).toEqual([]);
		});

		it('passes over a copy listed first whose folder holds only what claude’s cache leaves, as claude does', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const repo = path.join(root, 'SoloCrew', 'workspace', 'acme');
			mkdirSync(path.join(repo, '.git'), {recursive: true});
			// A version claude's cache emptied: its dependencies and a marker are all that is left.
			const sibling = copyFor(path.join(repo, 'ledger'), true);
			rmSync(path.join(sibling.installPath, 'server.ts'));
			mkdirSync(path.join(sibling.installPath, 'node_modules'));
			writeFileSync(path.join(sibling.installPath, '.orphaned_at'), '1');
			writeFileSync(path.join(sibling.installPath, '.claude-directory-proof.json'), '{}');
			const own = copyFor(path.join(repo, 'notes'), true);
			listing([sibling, own]);
			await expect(startAlpha(paths, path.join(repo, 'notes'))).resolves.toMatchObject({problem: null});
			expect(patched(own)).toBe(true);
			expect(installsOrEnables()).toEqual([]);
		});

		it('takes a copy of its git checkout for a main folder without one of its own, rather than install one', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const repo = path.join(root, 'SoloCrew', 'workspace', 'acme');
			mkdirSync(path.join(repo, '.git'), {recursive: true});
			mkdirSync(path.join(repo, 'notes'), {recursive: true});
			const sibling = copyFor(path.join(repo, 'ledger'), true);
			listing([sibling]);
			await expect(startAlpha(paths, path.join(repo, 'notes'))).resolves.toMatchObject({problem: null});
			expect(patched(sibling)).toBe(true);
			expect(installsOrEnables()).toEqual([]);
		});

		/** `worktree` as a linked worktree of `repo`, as git makes one, whose backlink leads to `backlink`. */
		function linkedWorktree(repo: string, worktree: string, backlink = path.join(worktree, '.git')) {
			const linked = path.join(repo, '.git', 'worktrees', path.basename(worktree));
			mkdirSync(linked, {recursive: true});
			writeFileSync(path.join(linked, 'commondir'), '../..\n');
			writeFileSync(path.join(linked, 'gitdir'), `${backlink}\n`);
			mkdirSync(worktree, {recursive: true});
			writeFileSync(path.join(worktree, '.git'), `gitdir: ${linked}\n`);
		}

		it('also patches a copy from another worktree of the repository listed first, as claude may load it', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const repo = path.join(root, 'SoloCrew', 'workspace', 'acme');
			const worktree = path.join(root, 'SoloCrew', 'workspace', 'acme-feature');
			linkedWorktree(repo, worktree);
			const otherRepo = path.join(root, 'SoloCrew', 'workspace', 'other');
			mkdirSync(path.join(otherRepo, '.git'), {recursive: true});
			const unrelated = copyFor(path.join(otherRepo, 'x'), true);
			const inRepo = copyFor(path.join(repo, 'ledger'), true);
			const own = copyFor(path.join(worktree, 'notes'), true);
			listing([unrelated, inRepo, own]);
			await expect(startAlpha(paths, path.join(worktree, 'notes'))).resolves.toMatchObject({problem: null});
			expect([patched(unrelated), patched(inRepo), patched(own)]).toEqual([false, true, true]);
		});

		it('counts a worktree moved without repair as a checkout of its own, as claude does', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const repo = path.join(root, 'SoloCrew', 'workspace', 'acme');
			const worktree = path.join(root, 'SoloCrew', 'workspace', 'acme-feature');
			// Its backlink still names the place it was moved from.
			linkedWorktree(repo, worktree, path.join(root, 'moved-from', '.git'));
			const inRepo = copyFor(path.join(repo, 'ledger'), true);
			const own = copyFor(path.join(worktree, 'notes'), true);
			listing([inRepo, own]);
			await expect(startAlpha(paths, path.join(worktree, 'notes'))).resolves.toMatchObject({problem: null});
			expect([patched(inRepo), patched(own)]).toEqual([false, true]);
		});

		// The SoloCrew folder made a repository by hand (SoloCrew keeps its own history outside it): every
		// folder in it is in its checkout.
		const soloCrewRepository = () => mkdirSync(path.join(root, 'SoloCrew', '.git'), {recursive: true});

		it('takes the Steward’s copy for an agent in workspace/ while the SoloCrew folder is a repository someone made', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			soloCrewRepository();
			mkdirSync(alpha(), {recursive: true});
			// Installed for the SoloCrew folder, where the Steward runs.
			const steward = copyFor(path.join(root, 'SoloCrew'), true);
			listing([steward]);
			await expect(startAlpha(paths)).resolves.toMatchObject({problem: null});
			expect(patched(steward)).toBe(true);
			expect(installsOrEnables()).toEqual([]);
			// Its folder trusted, and the repository's top, where Claude Code keys trust in a repository.
			const state = JSON.parse(readFileSync(path.join(config(), '.claude.json'), 'utf8'));
			expect(Object.keys(state.projects).sort()).toEqual(
				[realpathSync(alpha()), realpathSync(path.join(root, 'SoloCrew'))].sort(),
			);
		});

		it('takes an agent’s copy for the Steward while the SoloCrew folder is a repository someone made', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			soloCrewRepository();
			const agent = copyFor(alpha(), true);
			listing([agent]);
			await expect(start(paths)).resolves.toMatchObject({problem: null});
			expect(patched(agent)).toBe(true);
			expect(installsOrEnables()).toEqual([]);
		});

		it('refuses an agent in workspace/ when the SoloCrew folder’s settings add plugin folders, once someone made it a repository', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			listing([copyFor(alpha(), true)]);
			// Where claude keeps the local scope of every folder in the repository.
			const local = path.join(root, 'SoloCrew', '.claude', 'settings.local.json');
			mkdirSync(path.dirname(local), {recursive: true});
			writeFileSync(local, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_DIRS: '/Users/someone/plugins'}}));
			// Not a repository yet: claude reads that file only in the SoloCrew folder itself.
			await expect(startAlpha(paths)).resolves.toMatchObject({problem: null});
			soloCrewRepository();
			await expect(startAlpha(paths)).rejects.toThrow(`${local} sets other folders Claude Code loads plugins from`);
		});

		it('passes over a listed copy that is gone, as claude does', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun']});
			const gone = {id: DISCORD_PLUGIN, installPath: path.join(root, 'plugin-gone'), enabled: true};
			const own = copyFor(alpha(), true);
			const reply = fake.reply;
			fake.reply = (call) =>
				call.args.join(' ') === 'plugin list --json' ? {stdout: JSON.stringify([gone, own])} : reply(call);
			await expect(startAlpha(paths)).resolves.toMatchObject({problem: null});
			expect(readFileSync(path.join(own.installPath, 'server.ts'), 'utf8')).not.toBe(PLUGIN_SOURCE);
		});

		it('refuses to start an agent whose main folder went away, rather than make it again empty', async () => {
			const {paths} = fakeMac({tools: ['tmux', 'claude', 'bun'], pluginInstalled: true});
			await expect(startAlpha(paths)).rejects.toThrow(`The main folder ${alpha()} isn’t there`);
			expect(existsSync(alpha())).toBe(false);
			expect(ran('tmux').some((call) => call.args.includes('new-session') || call.args.includes('new-window'))).toBe(
				false,
			);
		});
	});
});
