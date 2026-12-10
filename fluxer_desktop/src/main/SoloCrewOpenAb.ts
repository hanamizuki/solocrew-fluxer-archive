// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: agents that run Codex, Grok or Antigravity through OpenAB (an ACP broker that connects one CLI to a
// Discord-style server as one bot; SoloCrew's builds come from its fork). On this Mac only, for now: the
// rules a save holds such an agent to, the tools a start installs (OpenAB itself, and codex-acp for Codex) in
// SOLOCREW_HOME's tools/, the openab.toml written from the record on every start, and the tmux window that
// runs OpenAB, which a fixed /bin/sh script starts with the bot token from the agent's .env. The window, its
// queue and its status are the Claude agents' (SoloCrewSprite); only what runs in it differs.

import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createChildLogger} from '@electron/common/Logger';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import {checkConfig} from '@electron/main/SoloCrewConfigs';
import {SYSTEM_OPENSSH} from '@electron/main/SoloCrewDevices';
import {isDirectory, type SoloCrewPaths, writeSpriteEnv} from '@electron/main/SoloCrewHome';
import {PLATFORMS, platformEnvironment} from '@electron/main/SoloCrewPlatforms';
import {
	accountEnvironment,
	applyConfigFirst,
	changingWindows,
	ensureBun,
	findPlatformCli,
	HOMEBREW_FOLDERS,
	lastLines,
	OPENAB_MARK,
	openAbProcess,
	parseProcessTable,
	readStatus,
	recentPath,
	resolveToolchain,
	run,
	type SpriteStart,
	spriteWindow,
	status,
	stopSprite,
	type TmuxTarget,
	tmux,
	type WindowOwner,
} from '@electron/main/SoloCrewSprite';
import {
	type SoloCrewAgentRecord,
	type SoloCrewAgentUpdate,
	type SoloCrewChatMode,
	type SoloCrewStatus,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {
	defaultMaxSessions,
	isMaxSessions,
	isOpenAbHarness,
	type OpenAbHarness,
	SESSION_LIMITS,
} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';

const logger = createChildLogger('SoloCrewOpenAb');

/**
 * The OpenAB build agents run: a release of SoloCrew's fork, for Apple silicon. A new release is its version and
 * hash here (the version names its tag and archive), and what its --version prints when that changes too.
 */
const OPENAB_VERSION = '0.10.1-1';
const OPENAB_RELEASE = {
	version: OPENAB_VERSION,
	url: `https://github.com/hanamizuki/solocrew-openab/releases/download/solocrew%40${OPENAB_VERSION}/openab-${OPENAB_VERSION}-macos-arm64.tar.gz`,
	sha256: '83a0876e48c5fae140cee59bc64e011f66d5bdcf43b12829c7d6e195aa4751af',
	prints: 'openab 0.10.1',
} as const;

/** What a start installs OpenAB from: the pinned release, or a test's archive. */
export type OpenAbRelease = {readonly [K in keyof typeof OPENAB_RELEASE]: string};

/**
 * Codex's ACP adapter, a Node package that runs under the bun SoloCrew already installs for Claude's plugin.
 * It carries its own Codex; the user's codex only signs a config in.
 * ponytail: its own version is pinned, its dependencies follow its ranges at install time; ship a bun.lock
 * with it if two Macs must run the same Codex.
 */
export const CODEX_ACP = {name: '@agentclientprotocol/codex-acp', version: '2.13.0'} as const;
const CODEX_ACP_ENTRY = ['node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js'];
/** The Codex codex-acp carries, its Apple-silicon binary, where bun installs it beside codex-acp (openAbAgent). */
const CODEX_BINARY = [
	'node_modules',
	'@openai',
	'codex-darwin-arm64',
	'vendor',
	'aarch64-apple-darwin',
	'bin',
	'codex',
];
/** The bunfig.toml installed with codex-acp, which bun reads in place of the main folder's (codexAcpArgs). */
const BUNFIG_FILE = 'bunfig.toml';
/**
 * What it holds: no .env loading, and a flat install, which `bun add` reads from it too, over the account's own
 * bunfig: one with `linker = "isolated"` would leave the Codex binary out of the top of node_modules, where
 * CODEX_BINARY has it. A release whose bunfig.toml lacks that line is kept while its check passes, its Codex
 * being there then.
 */
const BUNFIG_TEXT = 'env = false\n\n[install]\nlinker = "hoisted"\n';

/** What each CLI is started with to speak ACP on its standard input and output. */
const ACP_ARGS: Readonly<Record<Exclude<OpenAbHarness, 'codex'>, ReadonlyArray<string>>> = {
	antigravity: ['acp', '--stdio'],
	grok: ['agent', 'stdio'],
};

/** How many earlier messages a new session in a thread or forum post gets (OpenAB takes 100 at most). */
const THREAD_HISTORY_MESSAGES = 50;
/** macOS keeps a unix socket's path in 104 bytes, its NUL included. */
const MAX_SOCKET_PATH_BYTES = 104;
const OPENAB_CONFIG_FILE = 'openab.toml';
const SOCKET_FILE = 'ctl.sock';

/** Where SoloCrew keeps a tool: tools/<tool>/ in SOLOCREW_HOME, with releases/<version>/ and a `current` link. */
function toolFolder(paths: SoloCrewPaths, tool: 'openab' | 'codex-acp'): string {
	return path.join(paths.home, 'tools', tool);
}

/** The openab an OpenAB agent's window runs, through the `current` link: one running from it is the agent. */
export function openAbProgram(paths: SoloCrewPaths): string {
	return path.join(toolFolder(paths, 'openab'), 'current', 'openab');
}

/**
 * OpenAB's base_url for the server at `apiUrl`: its origin, when the address is that origin followed by
 * /api/v<n>, as OpenAB builds /api/v10/... on it, and one OpenAB takes, since the bot token goes with every
 * request: https, or http to this Mac, with no credentials, query or fragment, and not on Discord's own hosts,
 * which OpenAB refuses as a base_url. Else null.
 */
export function openAbBaseUrl(apiUrl: string): string | null {
	if (!URL.canParse(apiUrl)) return null;
	const url = new URL(apiUrl);
	const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
	const plain = url.username === '' && url.password === '' && url.search === '' && url.hash === '';
	const host = url.hostname.replace(/\.+$/, '');
	const discord = DISCORD_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
	return secure && plain && !discord && /^\/api\/v[0-9]+$/.test(url.pathname) ? url.origin : null;
}

/** The hosts OpenAB's base_url can't be on, and those under them (its is_discord_host). */
const DISCORD_HOSTS = ['discord.gg', 'discord.com', 'discordapp.com', 'discordapp.net', 'discord.media'];

const UNREACHABLE_SERVER =
	'OpenAB reaches a server only over https, or http on this Mac, at an API address that is its origin followed by /api/v<n>';

/**
 * The record a save writes, once merged (`agent`) from `current` and `update`: a Claude Code agent has no
 * conversations at once; one that runs through OpenAB is on this Mac with Apple silicon, on a server OpenAB
 * can reach, with no extra folders and its conversations at once in its harness's range, and it has no model
 * or model provider of its own (both are Claude Code's) and never asks before acting, since OpenAB allows
 * every tool it asks for. Throws why not.
 */
export function openAbRecord(
	agent: SoloCrewAgentRecord,
	current: SoloCrewAgentRecord | null,
	update: SoloCrewAgentUpdate,
	arch: string = process.arch,
): SoloCrewAgentRecord {
	const {harness} = agent;
	if (update.maxSessions !== undefined && !isMaxSessions(harness, update.maxSessions)) {
		throw new Error(
			isOpenAbHarness(harness)
				? `An agent that runs ${PLATFORMS[harness].cli} takes 1 to ${SESSION_LIMITS[harness].most} conversations at once`
				: 'A Claude Code agent has no number of conversations at once',
		);
	}
	if (!isOpenAbHarness(harness)) {
		// Back from OpenAB, which never asks, it asks again unless the save says otherwise.
		const wasOpenAb = current !== null && isOpenAbHarness(current.harness);
		return {
			...agent,
			maxSessions: null,
			...(wasOpenAb && update.skipPermissions === undefined && {skipPermissions: false}),
		};
	}
	if (agent.device !== THIS_MAC) throw new Error('Agents that run through OpenAB run on this Mac only, for now');
	if (arch !== 'arm64') throw new Error('OpenAB has builds for Macs with Apple silicon only');
	if (agent.extraFolders.length > 0) throw new Error('An agent that runs through OpenAB has no extra folders');
	if (agent.apiUrl !== null && openAbBaseUrl(agent.apiUrl) === null) throw new Error(UNREACHABLE_SERVER);
	const kept = current?.harness === harness ? current.maxSessions : null;
	const maxSessions = update.maxSessions ?? kept ?? defaultMaxSessions(harness);
	return {...agent, maxSessions, provider: null, model: null, skipPermissions: true};
}

/**
 * `value` as a TOML basic string. Besides what TOML escapes (`\`, `"`, control characters, DEL), `$` is
 * written as `\u0024`: OpenAB replaces every ${NAME} in the raw text of its config with that environment
 * variable before it parses it, so a folder named ${DISCORD_BOT_TOKEN} would otherwise put the bot token there.
 */
export function tomlString(value: string): string {
	// One OpenAB couldn't pass on to its CLI, which would then fail only at its first message.
	if (value.includes('\0')) throw new Error('A value for OpenAB has a NUL character');
	// JSON's escapes are all TOML 1.0 basic-string escapes; TOML also wants DEL escaped, and `$` goes as \u0024.
	return JSON.stringify(value).replaceAll('$', '\\u0024').replaceAll('\x7f', '\\u007f');
}

const tomlList = (values: ReadonlyArray<string>) => `[${values.map(tomlString).join(', ')}]`;

/** What openab.toml is written from: the record's values and where the agent's CLI is. */
export interface OpenAbConfig {
	readonly baseUrl: string;
	readonly ownerId: string;
	readonly channelId: string;
	readonly chatMode: SoloCrewChatMode;
	/** The CLI's absolute path, or bun's for Codex, and what it is started with. */
	readonly command: string;
	readonly args: ReadonlyArray<string>;
	/** The main folder. */
	readonly workingDir: string;
	/**
	 * What the CLI runs with besides HOME, PATH and USER, which OpenAB passes on: its config folder's, and for
	 * Codex the Codex codex-acp starts (CODEX_PATH).
	 */
	readonly env: Readonly<Record<string, string>>;
	readonly maxSessions: number;
}

/**
 * openab.toml: only the owner gets through, in the agent's own channel (its home channel, with its threads, or
 * the posts of its forum) without a mention, by direct message, and anywhere else with one each time; no other bot;
 * a new session in a thread gets the thread's earlier messages. The token is never in it: OpenAB reads
 * ${DISCORD_BOT_TOKEN} from its environment, which the window's script sets from the agent's .env.
 */
export function openAbToml(config: OpenAbConfig): string {
	const homeReply: Readonly<Record<SoloCrewChatMode, string | null>> = {
		direct: 'channel',
		thread: 'thread',
		forum: null,
	};
	const reply = homeReply[config.chatMode];
	const env = Object.entries(config.env).map(([key, value]) => {
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`Invalid environment variable name ${key}`);
		// OpenAB reads an [agent.env] value that is all ${NAME} from its own environment, the token's included.
		if (value.startsWith('${')) throw new Error(`Invalid value of ${key} for OpenAB`);
		return `${key} = ${tomlString(value)}`;
	});
	return [
		'# Written by SoloCrew from the agent’s settings on every start: a change here is lost at the next one.',
		'[discord]',
		// biome-ignore lint/suspicious/noTemplateCurlyInString: OpenAB's own placeholder, which it fills from its environment
		'bot_token = "${DISCORD_BOT_TOKEN}"',
		`base_url = ${tomlString(config.baseUrl)}`,
		`allowed_users = ${tomlList([config.ownerId])}`,
		`home_channels = ${tomlList([config.channelId])}`,
		...(reply === null ? [] : [`home_reply = ${tomlString(reply)}`]),
		'allow_dm = true',
		// Outside its home channel a mention every time, its threads there too, as a Claude agent's.
		'allow_user_messages = "mentions"',
		'allow_bot_messages = "off"',
		`thread_history_messages = ${THREAD_HISTORY_MESSAGES}`,
		'',
		'[agent]',
		`command = ${tomlString(config.command)}`,
		`args = ${tomlList(config.args)}`,
		`working_dir = ${tomlString(config.workingDir)}`,
		'',
		'[agent.env]',
		...env,
		'',
		'[pool]',
		`max_sessions = ${config.maxSessions}`,
		'',
	].join('\n');
}

/** codex-acp installed: the bun that runs it, and the folder it is in (`current`, or a release's). */
export interface CodexAcp {
	readonly bun: string;
	readonly folder: string;
}

/**
 * What bun runs codex-acp in `folder` with: the bunfig.toml installed beside it and no .env file, then its entry
 * point. bun otherwise loads the .env files of the folder it runs in and runs the preloads of that folder's
 * bunfig.toml, and OpenAB runs it in the main folder. They hold for this bun only, not for one it starts, so
 * codex-acp is also given the Codex to start directly (CODEX_PATH, openAbAgent).
 */
function codexAcpArgs(folder: string): Array<string> {
	return [`--config=${path.join(folder, BUNFIG_FILE)}`, '--no-env-file', path.join(folder, ...CODEX_ACP_ENTRY)];
}

/**
 * What OpenAB starts for an agent of `harness` with the config `folder`: its CLI speaking ACP, or codex-acp
 * under bun for Codex, and its environment. OpenAB gives the CLI its own HOME, the state folder, which
 * [agent.env] overrides: the account's for Codex and Grok, the config folder for agy (platformEnvironment).
 */
export function openAbAgent(
	harness: OpenAbHarness,
	cli: string,
	codexAcp: CodexAcp | null,
	homedir: string,
	folder: string,
): Pick<OpenAbConfig, 'command' | 'args' | 'env'> {
	const env = {HOME: homedir, ...platformEnvironment(harness, folder)};
	if (harness !== 'codex') return {command: cli, args: ACP_ARGS[harness], env};
	if (codexAcp === null) throw new Error('A Codex agent runs through codex-acp, which isn’t installed');
	// codex-acp starts the Codex that CODEX_PATH names; without it, through a second bun running Codex's
	// codex.js, in the main folder too and without codexAcpArgs' flags, so that bun would load the folder's
	// .env files, whose values would reach Codex, and run its bunfig.toml's preloads.
	const codexPath = path.join(codexAcp.folder, ...CODEX_BINARY);
	return {command: codexAcp.bun, args: codexAcpArgs(codexAcp.folder), env: {...env, CODEX_PATH: codexPath}};
}

/**
 * Points tools/<tool>/current at releases/<version>, unless it does already: a link made beside it and moved
 * over it, so a window started meanwhile finds the old release or the new one, never none.
 */
async function pointCurrent(folder: string, version: string): Promise<void> {
	const current = path.join(folder, 'current');
	const target = path.join('releases', version);
	if ((await fs.readlink(current).catch(() => null)) === target) return;
	const beside = `${current}.${randomBytes(8).toString('hex')}`;
	await fs.symlink(target, beside);
	await fs.rename(beside, current).catch(async (error: unknown) => {
		await fs.rm(beside, {force: true});
		throw error;
	});
}

/**
 * Installs a tool into tools/<tool>/releases/<version>/ unless `runs` says the one there runs: `install` fills
 * a new folder under SOLOCREW_HOME, which `runs` then checks, and the folder takes the release's place, which
 * the `current` link then names. A folder there that doesn't run goes. Throws, saying which step failed.
 */
async function ensureTool(
	paths: SoloCrewPaths,
	tool: 'openab' | 'codex-acp',
	version: string,
	runs: (folder: string) => Promise<boolean>,
	install: (scratch: string) => Promise<string>,
): Promise<string> {
	const folder = toolFolder(paths, tool);
	const release = path.join(folder, 'releases', version);
	if (!(await runs(release))) {
		await fs.mkdir(path.join(folder, 'releases'), {recursive: true, mode: 0o700});
		const scratch = await fs.mkdtemp(path.join(paths.home, `${tool}-install-`));
		try {
			const installed = await install(scratch);
			if (!(await runs(installed)))
				throw new Error(`Couldn’t install ${tool} ${version}: the one installed doesn’t run`);
			await fs.rm(release, {recursive: true, force: true});
			await fs.rename(installed, release);
			logger.info('Installed a tool for agents that run through OpenAB', {tool, version});
		} finally {
			await fs.rm(scratch, {recursive: true, force: true});
		}
	}
	await pointCurrent(folder, version);
	return path.join(folder, 'current');
}

/**
 * OpenAB, from `release` (the pinned one), into tools/openab/: downloaded with /usr/bin/curl (`--disable`, so no
 * ~/.curlrc), checked against its SHA-256, unpacked with /usr/bin/tar, and kept once its --version prints what
 * the release says. Returns the openab the windows run (openAbProgram).
 */
export async function ensureOpenAb(
	paths: SoloCrewPaths,
	searchPath: string,
	release: OpenAbRelease = OPENAB_RELEASE,
): Promise<string> {
	// The install and its check run with the account's names and the login shell's PATH, nothing of the app's.
	const env = {...accountEnvironment(), PATH: searchPath};
	const runs = async (folder: string) => {
		const answer = await run(path.join(folder, 'openab'), ['--version'], env, 15_000);
		return answer.code === 0 && answer.stdout.trim() === release.prints;
	};
	const current = await ensureTool(paths, 'openab', release.version, runs, async (scratch) => {
		const archive = path.join(scratch, 'openab.tar.gz');
		const download = await run(
			'/usr/bin/curl',
			['--disable', '-fsSL', '--proto-redir', '=https', '--max-time', '300', '-o', archive, release.url],
			env,
			330_000,
		);
		if (download.code !== 0)
			throw new Error(`Couldn’t download OpenAB ${release.version} (curl ${download.code ?? 'didn’t finish'})`);
		const sha256 = createHash('sha256')
			.update(await fs.readFile(archive))
			.digest('hex');
		if (sha256 !== release.sha256) {
			throw new Error(`Couldn’t install OpenAB ${release.version}: the download isn’t the release SoloCrew expects`);
		}
		const unpacked = path.join(scratch, 'release');
		await fs.mkdir(unpacked, {mode: 0o700});
		const tar = await run('/usr/bin/tar', ['-xzf', archive, '-C', unpacked], env, 60_000);
		if (tar.code !== 0) throw new Error(`Couldn’t unpack OpenAB ${release.version}`);
		return unpacked;
	});
	return path.join(current, 'openab');
}

/**
 * codex-acp, pinned, into tools/codex-acp/ with `bun` (`bun add --exact` in a folder of its own, with a
 * bunfig.toml that loads no .env file and installs flat, BUNFIG_TEXT), kept once it answers --version with that
 * version and the Codex it carries runs, at the path the agent's CODEX_PATH names, each run as the agent's
 * (codexAcpArgs), so a release without its bunfig.toml or that Codex is installed again. Returns the folder it
 * is in, through `current`.
 */
export async function ensureCodexAcp(paths: SoloCrewPaths, bun: string, searchPath: string): Promise<string> {
	const env = {...accountEnvironment(), PATH: searchPath};
	const runs = async (folder: string) => {
		const answer = await run(bun, [...codexAcpArgs(folder), '--version'], env, 30_000);
		if (answer.code !== 0 || !answer.stdout.includes(CODEX_ACP.version)) return false;
		// And the Codex it carries runs: `cli` hands it the rest, but codex-acp answers a --version there itself.
		// By CODEX_PATH, as the agent's codex-acp starts it (openAbAgent), so this is the binary the agent runs.
		const codexEnv = {...env, CODEX_PATH: path.join(folder, ...CODEX_BINARY)};
		const codex = await run(bun, [...codexAcpArgs(folder), 'cli', '-V'], codexEnv, 30_000);
		return codex.code === 0 && codex.stdout.startsWith('codex-cli');
	};
	const current = await ensureTool(paths, 'codex-acp', CODEX_ACP.version, runs, async (scratch) => {
		// bun installs Codex's package for its own chip, and CODEX_BINARY is Apple silicon's: an Intel bun (the login
		// shell's, say, under Rosetta) would install Intel's, whose start then fails at every try, so it is refused.
		const chip = await run(bun, ['-e', 'console.log(process.arch)'], env, 15_000, scratch);
		if (chip.stdout.trim() !== 'arm64')
			throw new Error(`Codex agents need a bun for Apple silicon, and ${bun} isn’t one`);
		// A package.json of its own, so bun installs here, never into one it would find above (the home folder's).
		await fs.writeFile(path.join(scratch, 'package.json'), '{"private": true}\n', {mode: 0o600});
		await fs.writeFile(path.join(scratch, BUNFIG_FILE), BUNFIG_TEXT, {mode: 0o600});
		const added = await run(bun, ['add', '--exact', `${CODEX_ACP.name}@${CODEX_ACP.version}`], env, 300_000, scratch);
		if (added.code !== 0)
			throw new Error(`Couldn’t install codex-acp ${CODEX_ACP.version} (bun ${added.code ?? 'didn’t finish'})`);
		return scratch;
	});
	return current;
}

// The inner /bin/sh script, inside single quotes in OPENAB_WINDOW_SCRIPT, so no single quote or backslash in
// it. Its values come in SOLOCREW_* variables set by tmux, never in the script (its PATH too, see below):
// the main folder it runs in or not at all (tmux opens the window in the home folder when its folder is gone,
// and a startup file may cd elsewhere), the bot token read from the state folder's .env (written there on
// every start, the only file that holds it) into DISCORD_BOT_TOKEN, which openab.toml names, HOME set to the
// state folder, where OpenAB keeps its sessions and caches (.openab/), and the control socket there too,
// since OpenAB's default /tmp/openab.sock is every OpenAB's on the Mac. exec makes openab the window shell's
// own child, which status looks for.
const OPENAB_LAUNCH = [
	'cd "$SOLOCREW_WORKSPACE" || exit 1',
	'DISCORD_BOT_TOKEN=$(/usr/bin/sed -n "s/^SOLOCREW_BOT_TOKEN=//p" "$SOLOCREW_STATE_DIR/.env" | /usr/bin/head -n 1)',
	'[ -n "$DISCORD_BOT_TOKEN" ] || { echo "SoloCrew: the agent’s state folder has no bot token"; exit 1; }',
	'export DISCORD_BOT_TOKEN',
	'export HOME="$SOLOCREW_STATE_DIR"',
	`export OPENAB_SOCK="$SOLOCREW_STATE_DIR/${SOCKET_FILE}"`,
	`config="$SOLOCREW_STATE_DIR/${OPENAB_CONFIG_FILE}"`,
	'openab=$SOLOCREW_OPENAB',
	'unset SOLOCREW_WORKSPACE SOLOCREW_STATE_DIR SOLOCREW_OPENAB',
	'exec "$openab" run -c "$config"',
].join('; ');

/**
 * What the window runs in the login shell: env -i hands the script nothing but what names the account, the
 * PATH the CLI's check ran with and SoloCrew's bin (SOLOCREW_PATH, never the shell's own, whose empty or
 * relative entry would find a program in the main folder) and the window's own values. So none of the tmux server's or the startup files' variables
 * reaches OpenAB: not DISCORD_BOT_TOKEN, nor the tokens OpenAB starts another chat adapter for when it finds
 * them in its environment (TELEGRAM_BOT_TOKEN, LINE_CHANNEL_SECRET, FEISHU_APP_ID and the like), nor RUST_LOG.
 * One quoted word in sh, bash, zsh and fish alike; when OpenAB exits the login shell takes over, so the
 * window stays with its last lines.
 */
export const OPENAB_WINDOW_SCRIPT = `/usr/bin/env -i HOME="$HOME" PATH="$SOLOCREW_PATH" USER="$USER" LOGNAME="$LOGNAME" SOLOCREW_WORKSPACE="$SOLOCREW_WORKSPACE" SOLOCREW_STATE_DIR="$SOLOCREW_STATE_DIR" ${OPENAB_MARK} /bin/sh -c '${OPENAB_LAUNCH}'; exec "$SHELL" -l`;

/** What opens an OpenAB agent's window. */
export interface OpenAbLaunch {
	readonly shell: string;
	readonly window: string;
	readonly workspace: string;
	readonly stateDir: string;
	/** OpenAB's PATH, whole: the one the CLI's check ran with (findPlatformCli), then SoloCrew's bin. */
	readonly searchPath: string;
	readonly openab: string;
}

/**
 * tmux arguments that open an OpenAB agent's window, in a new session or beside its other windows, printing
 * its ID, as spriteWindowArgs opens a Claude agent's: the values in variables of their own, then the login
 * shell and OPENAB_WINDOW_SCRIPT.
 */
export function openAbWindowArgs(target: TmuxTarget, launch: OpenAbLaunch, sessionExists: boolean): Array<string> {
	// tmux expands formats in -n and -c, so a # in the name or the folder has to be doubled.
	const window = launch.window.replaceAll('#', '##');
	const placement = sessionExists
		? ['new-window', '-d', '-t', `=${target.session}:`, '-n', window]
		: ['new-session', '-d', '-s', target.session, '-n', window];
	const environment = {
		SOLOCREW_PATH: launch.searchPath,
		SOLOCREW_WORKSPACE: launch.workspace,
		SOLOCREW_STATE_DIR: launch.stateDir,
		SOLOCREW_OPENAB: launch.openab,
	};
	return [
		...placement,
		'-P',
		'-F',
		'#{window_id}',
		'-c',
		launch.workspace.replaceAll('#', '##'),
		...Object.entries(environment).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
		'--',
		launch.shell,
		'-l',
		'-i',
		'-c',
		OPENAB_WINDOW_SCRIPT,
	];
}

/** An OpenAB agent's start: a start's values (SpriteStart), with what it runs and how many conversations at once. */
export interface OpenAbStart extends SpriteStart {
	readonly harness: OpenAbHarness;
	readonly maxSessions: number;
	readonly chatMode: SoloCrewChatMode;
}

/**
 * Starts an agent that runs through OpenAB in its window, as startSprite starts a Claude agent's, with the same
 * window, marks and problems: tmux; a window with its name that isn't its own is taken, and one running stays
 * as it is; its CLI found and its config signed in (cfg6a's check: one SoloCrew can't tell about goes on); its
 * tools installed; its config's instructions and skills written (only logged when that fails); then .env and
 * openab.toml in its state folder, and the window. Throws, before tmux, for what start-error says.
 */
export async function startOpenAb(target: TmuxTarget, start: OpenAbStart, owner: WindowOwner): Promise<SoloCrewStatus> {
	// ponytail: a start's keys (SoloCrewKeys) reach Claude agents only; hand them to [agent.env] once a key
	// source names an agent through OpenAB.
	if ((start.keys ?? []).length > 0) logger.warn('Starting an agent through OpenAB without its keys');
	const homedir = start.homedir ?? os.homedir();
	const toolchain = await resolveToolchain();
	if (toolchain.tools.tmux === null) return {...status(target, owner, 'failed', 'missing-tools'), reason: 'tmux'};
	const window = await spriteWindow(toolchain, target, owner);
	if (window.kind === 'foreign') return status(target, owner, 'failed', 'window-taken');
	const current = await readStatus(toolchain, target, owner, window);
	if (current.state === 'running') return current;
	const {harness, paths} = start;
	const row = PLATFORMS[harness];
	// agy uses the .gemini in its config folder: one that is a link (to the account's ~/.gemini, say) or a file
	// would run the agent, and its check, on that profile's sign-in, as the platform's own folder would.
	if (harness === 'antigravity') {
		const gemini = await fs.lstat(path.join(start.claudeConfig, '.gemini')).catch(() => null);
		if (gemini !== null && !gemini.isDirectory()) {
			throw new Error('The config’s .gemini isn’t a folder of its own: an agent with it would use another profile');
		}
	}
	const check = await checkConfig(SYSTEM_OPENSSH, paths, null, harness, start.claudeConfig);
	if (check.cli === null) return {...status(target, owner, 'failed', 'missing-tools'), reason: row.cli};
	if (check.problem === 'too-old') {
		throw new Error(
			`${row.cli} ${check.version ?? ''} is too old to run an agent: update it to ${row.minVersion} or later`,
		);
	}
	if (check.signedIn === false) {
		return {...status(target, owner, 'failed', 'not-logged-in'), loginCommand: check.loginCommand};
	}
	if (process.arch !== 'arm64') throw new Error('OpenAB has builds for Macs with Apple silicon only');
	// OpenAB's PATH: the one the CLI's check ran with (findPlatformCli: the login shell's absolute folders,
	// then Homebrew's and ~/.local/bin), read now rather than after the installs, which may take minutes, then
	// SoloCrew's bin, unless a colon in its path would split it into entries of which one may be relative; and
	// none of the window shell's own, whose empty or relative entry would find a program in the main folder.
	const checked = (await findPlatformCli(harness, recentPath, HOMEBREW_FOLDERS, homedir)).searchPath;
	const searchPath = paths.binDir.includes(':') ? checked : `${checked}:${paths.binDir}`;
	const openab = await ensureOpenAb(paths, toolchain.path);
	let codexAcp: CodexAcp | null = null;
	if (harness === 'codex') {
		const bun = await ensureBun(toolchain, paths);
		if (bun === null) return status(target, owner, 'failed', 'bun-install-failed');
		codexAcp = {bun, folder: await ensureCodexAcp(paths, bun, toolchain.path)};
	}
	await applyConfigFirst(start);
	// An agent's main folder was there when its start began, and one made again here would be empty.
	if (!(await isDirectory(start.workspace))) throw new Error(`The main folder ${start.workspace} isn’t there`);
	const socket = path.join(start.stateDir, SOCKET_FILE);
	if (Buffer.byteLength(socket) >= MAX_SOCKET_PATH_BYTES) {
		throw new Error(`The agent’s state folder’s path is too long for OpenAB’s control socket there (${socket})`);
	}
	const baseUrl = openAbBaseUrl(start.apiUrl);
	if (baseUrl === null) throw new Error(UNREACHABLE_SERVER);
	await writeSpriteEnv(start.stateDir, start.token, start.apiUrl);
	const toml = openAbToml({
		baseUrl,
		ownerId: start.ownerId,
		channelId: start.channelId,
		chatMode: start.chatMode,
		workingDir: start.workspace,
		maxSessions: start.maxSessions,
		...openAbAgent(harness, check.cli, codexAcp, homedir, start.claudeConfig),
	});
	await writeFileAtomically(path.join(start.stateDir, OPENAB_CONFIG_FILE), toml, 0o600);
	if (window.kind === 'ours') await tmux(toolchain, target, 'kill-window', '-t', window.id);
	const launch: OpenAbLaunch = {
		shell: toolchain.shell,
		window: owner.name,
		workspace: start.workspace,
		stateDir: start.stateDir,
		searchPath,
		openab,
	};
	const opened = await changingWindows(async () => {
		const session = await tmux(toolchain, target, 'has-session', '-t', `=${target.session}`);
		return tmux(toolchain, target, ...openAbWindowArgs(target, launch, session.code === 0));
	});
	const id = opened.stdout.trim();
	if (opened.code !== 0 || !/^@\d+$/.test(id)) {
		logger.warn('Opening an OpenAB agent’s window failed', {code: opened.code});
		return status(target, owner, 'failed', 'tmux-failed', lastLines(opened.stderr));
	}
	await tmux(toolchain, target, 'set-option', '-w', '-t', id, owner.option, owner.value);
	// If even the login shell exits, keep the pane so its last lines can still be read.
	await tmux(toolchain, target, 'set-option', '-w', '-t', id, 'remain-on-exit', 'on');
	return readStatus(toolchain, target, owner);
}

/** How long a stop gives OpenAB to keep its sessions and end its agents before its window closes. */
const STOP_GRACE_MS = 10_000;

/**
 * Sends `pid` SIGTERM and waits up to `graceMs` for it to exit; whether it did. One already gone counts as
 * exited.
 */
export async function terminate(pid: number, graceMs: number): Promise<boolean> {
	const alive = () => {
		try {
			return process.kill(pid, 0);
		} catch {
			return false;
		}
	};
	try {
		process.kill(pid, 'SIGTERM');
	} catch {
		return true;
	}
	for (const until = Date.now() + graceMs; alive(); ) {
		if (Date.now() >= until) return false;
		await sleep(200);
	}
	return true;
}

/**
 * Stops an OpenAB agent: its openab first gets SIGTERM, on which it keeps its sessions to resume at the next
 * start and ends its agents' processes, and up to STOP_GRACE_MS to exit, since closing the window hangs it up
 * (SIGHUP), which OpenAB doesn't handle; then the window closes as a Claude agent's does.
 * ponytail: a turn under way holds OpenAB's shutdown past the grace; the hang-up then ends OpenAB, and its
 * CLIs, each in a process group of its own, end when their input closes. Kill their groups here if one stays.
 */
export async function stopOpenAb(target: TmuxTarget, owner: WindowOwner): Promise<SoloCrewStatus> {
	const openab = owner.openab;
	const toolchain = await resolveToolchain();
	const window = await spriteWindow(toolchain, target, owner);
	if (openab !== undefined && window.kind === 'ours' && !window.paneDead) {
		const ps = await run('/bin/ps', ['-A', '-o', 'pid=,ppid=,args='], process.env, 10_000);
		const running = openAbProcess(window.panePid, parseProcessTable(ps.stdout), openab);
		if (running !== undefined && !(await terminate(running.pid, STOP_GRACE_MS))) {
			logger.warn('OpenAB didn’t exit within its grace period; closing its window');
		}
	}
	return stopSprite(target, owner, toolchain);
}
