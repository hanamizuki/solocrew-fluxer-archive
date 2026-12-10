// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: API keys the user types once in the app (a connector's, a model provider's), handed to an agent as
// environment variables when it starts. Each key is a file of its own in SoloCrew's state folder,
// data/keys/ (0700), holding the value's bytes as typed (0600): never in git, a log, config.json or the
// SoloCrew folder. This Mac keeps every key; a paired Mac gets the keys its starts need (SoloCrewRemote).
// Which keys a start gets, and in which variables, is up to the code that adds them (addStartKeys); the
// window script exports them from their files (SoloCrewSprite), so only names reach tmux, ps and a device's
// autostart entries.

import fs from 'node:fs/promises';
import path from 'node:path';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import type {SoloCrewPaths} from '@electron/main/SoloCrewHome';
import {isKeyName, type SoloCrewDevice, type SoloCrewKeyHeld} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/** A start's key: environment variable `env`, exported with the content of key `key`. Names only, never a value. */
export interface KeyPair {
	readonly env: string;
	readonly key: string;
}

/** SOLOCREW_KEYS as the window gets it: each pair as `env=key`, separated by spaces. */
export const keysVariable = (pairs: ReadonlyArray<KeyPair>): string =>
	pairs.map(({env, key}) => `${env}=${key}`).join(' ');

const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;
// The window script's own variables (IFS among them, which it sets and unsets, and PWD and OLDPWD, which its cd
// sets), and those that would change
// how the shell, tmux, node, Claude Code or the plugin run: ENV and ZDOTDIR name the files a shell reads as it
// starts; SHELLOPTS and BASHOPTS, options every bash an agent runs turns on (only bash keeps them read-only,
// so a /bin/sh that is dash or zsh would export them); CLAUDE_ENV_FILE, a script Claude Code runs before each
// Bash command; CLAUDE_CODE_SHELL_PREFIX, a command it wraps each in, the plugin's server's start included.
const REFUSED_ENV = new Set([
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
	'ENV',
	'ZDOTDIR',
]);
// Likewise by prefix: BASH_ holds BASH_ENV, the file a bash script reads first, BUN_ BUN_INSTALL and
// BUN_OPTIONS, flags for every bun run, the plugin's included, and TMUX_ TMUX_TMPDIR, where tmux looks for
// the server an agent's own tmux commands reach.
const REFUSED_ENV_PREFIXES = ['SOLOCREW_', 'CLAUDE_CODE_PLUGIN_', 'DYLD_', 'LC_', 'GIT_', 'BASH_', 'BUN_', 'TMUX_'];

/**
 * Whether a start may hand a key in environment variable `value`: 1 to 128 capital letters, digits and _,
 * not starting with a digit, and none of the refused ones. ANTHROPIC_ names are allowed, for the code that
 * means to set one.
 */
export function isKeyEnv(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		ENV_NAME.test(value) &&
		!REFUSED_ENV.has(value) &&
		!REFUSED_ENV_PREFIXES.some((prefix) => value.startsWith(prefix))
	);
}

const keyFile = (paths: SoloCrewPaths, key: string) => path.join(paths.keysDir, key);

/** The names of the keys this Mac holds, sorted, never a value; the temporary file of a write isn't one. */
export async function keysHere(paths: SoloCrewPaths): Promise<Array<string>> {
	const entries = await fs.readdir(paths.keysDir, {withFileTypes: true}).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return [];
		throw error;
	});
	return entries
		.filter((entry) => entry.isFile() && isKeyName(entry.name))
		.map((entry) => entry.name)
		.sort();
}

/**
 * Keeps `value` (isKeyValue's) as key `key` (isKeyName's) on this Mac, as typed, no newline added: written to
 * a temporary file beside the key's own, then moved over it.
 */
export async function setKeyHere(paths: SoloCrewPaths, key: string, value: string): Promise<void> {
	await fs.mkdir(paths.keysDir, {recursive: true, mode: 0o700});
	await fs.chmod(paths.keysDir, 0o700);
	await writeFileAtomically(keyFile(paths, key), value, 0o600);
}

export async function removeKeyHere(paths: SoloCrewPaths, key: string): Promise<void> {
	await fs.rm(keyFile(paths, key), {force: true});
}

/**
 * Key `key`'s bytes as this Mac keeps them, for copying to a device; null while this Mac doesn't hold it. As
 * keysOnHere tells, a key is a file of that name, links followed: a folder or a named pipe there isn't one.
 */
export async function readKeyHere(paths: SoloCrewPaths, key: string): Promise<Buffer | null> {
	// Opened without waiting, and read only when it is a file: opening a named pipe waits for something to write
	// to it, and a device start reads its keys in the turn every key change and keyed start waits for.
	// O_NONBLOCK changes nothing for a file's reads.
	const handle = await fs
		.open(keyFile(paths, key), fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return null;
			throw error;
		});
	if (handle === null) return null;
	try {
		return (await handle.stat()).isFile() ? await handle.readFile() : null;
	} finally {
		await handle.close();
	}
}

/** Whether this Mac holds each of `keys`: a file of that name, links followed, as the window script tells one. */
export function keysOnHere(paths: SoloCrewPaths, keys: ReadonlyArray<string>): Promise<Array<SoloCrewKeyHeld>> {
	return Promise.all(
		keys.map(async (key): Promise<SoloCrewKeyHeld> => {
			const file = await fs.stat(keyFile(paths, key)).then(
				(stats) => stats.isFile(),
				() => false,
			);
			return {key, state: file ? 'set' : 'missing'};
		}),
	);
}

/**
 * A start, as the code that adds its keys sees it: whose start it is (`local` for this Mac's Steward, else
 * the ID of the agent or of the Steward on a device), the Mac it runs on (`local` or a paired device's ID)
 * and the Claude config it runs with there.
 */
export interface KeyStart {
	readonly id: string;
	readonly device: SoloCrewDevice;
	readonly claudeConfig: string;
}

/** Gives a start's keys, as pairs; none is fine. */
type StartKeys = (start: KeyStart) => ReadonlyArray<KeyPair> | Promise<ReadonlyArray<KeyPair>>;

const startKeySources: Array<StartKeys> = [];

/**
 * Adds `source` to every start from now on, this Mac's Steward's, an agent's here or on a device and a
 * Steward's on a device: the pairs it gives join the start's, which are none until code that hands keys to
 * agents (a connector's, a model provider's) adds them.
 */
export function addStartKeys(source: StartKeys): void {
	startKeySources.push(source);
}

// The most the pairs take as the window gets them: with 4 KB of extra folders and an agent on LM Studio, whose
// model and step the window gets too, 1 KB keeps its tmux command under 14 KB, here and as a device's login list
// replays it; tmux refuses one over about 16 KB.
export const MAX_PAIRS_BYTES = 1024;

/**
 * The pairs every source gives `start`, in the order the sources were added, each once. A pair whose variable
 * isn't one a start hands a key in (isKeyEnv), or whose key no file could be named after (isKeyName), a
 * variable given two keys (the window would end up with whichever came last, or none), or more pairs than one
 * tmux command takes, fails the start: that is a source's mistake, said without the pairs, which could hold
 * anything.
 */
export async function startKeys(start: KeyStart): Promise<Array<KeyPair>> {
	const given = await Promise.all(startKeySources.map((source) => source(start)));
	const pairs: Array<KeyPair> = [];
	for (const {env, key} of given.flat()) {
		if (!isKeyEnv(env) || !isKeyName(key)) {
			throw new Error('A start’s keys name an environment variable, or a key, SoloCrew doesn’t hand on');
		}
		const same = pairs.find((pair) => pair.env === env);
		if (same !== undefined && same.key !== key)
			throw new Error('A start’s keys give one environment variable two keys');
		if (same === undefined) pairs.push({env, key});
	}
	if (Buffer.byteLength(keysVariable(pairs)) > MAX_PAIRS_BYTES) {
		throw new Error('A start’s keys are too many for its window, 1 KB of names at most');
	}
	return pairs;
}
