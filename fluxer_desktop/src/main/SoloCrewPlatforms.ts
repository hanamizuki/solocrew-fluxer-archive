// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the platforms a config is for, Claude Code, Codex, Grok and Antigravity, in one table: where the
// app writes a config's instructions and links its skills, the platform's own folder, where its CLI is
// found, how it says whether a config is signed in and how one is signed in; then the environment the
// Codex, Grok and Antigravity CLIs need to use a config folder and the reading of what they say. Agents
// for those three come through OpenAB, which builds on these. Nothing here runs anything: SoloCrewSprite
// finds a CLI on this Mac (findPlatformCli), SoloCrewConfigs checks a config (checkConfig).

import path from 'node:path';
import {
	SOLOCREW_PLATFORMS,
	type SoloCrewConfigCheck,
	type SoloCrewPlatform,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/**
 * A platform's row, under its ID (also the name of its configs' folder in the SoloCrew folder's harness/):
 * every path in it is relative, to the config's folder or to the account's home.
 */
export interface SoloCrewPlatformRow {
	/** Its CLI's program name. */
	readonly cli: string;
	/** The instructions file the app writes into a config it manages. */
	readonly instructions: string;
	/** Where the app links the config name's skills in that config. */
	readonly skills: string;
	/** The platform's own config folder, in the account's home: listed when it is there, never managed. */
	readonly defaultHome: string;
	/** In the account's home: where the CLI's installer puts it, looked in after the PATH and the usual folders. */
	readonly cliFolders: ReadonlyArray<string>;
	/** What, run with a config's environment, says whether it is signed in (readCheck reads it). */
	readonly status: ReadonlyArray<string>;
	/** What signs a config in: in this Mac's Terminal, and in a session opened on a device. */
	readonly login: {readonly here: ReadonlyArray<string>; readonly device: ReadonlyArray<string>};
	/** The first version whose status command says it, or null when every version's does. */
	readonly minVersion: string | null;
}

/** The platforms whose configs checkConfig checks; Claude's keep their own check. */
export type OtherPlatform = Exclude<SoloCrewPlatform, 'claude'>;

export const PLATFORMS: Readonly<Record<SoloCrewPlatform, SoloCrewPlatformRow>> = {
	// Its CLI's fields describe Claude Code for the table's users; the app's own Claude checks and sign-ins
	// are SoloCrewSprite's and SoloCrewRemote's.
	claude: {
		cli: 'claude',
		instructions: 'CLAUDE.md',
		skills: 'skills',
		defaultHome: '.claude',
		cliFolders: [],
		status: ['auth', 'status'],
		login: {here: ['auth', 'login'], device: ['auth', 'login']},
		minVersion: null,
	},
	codex: {
		cli: 'codex',
		instructions: 'AGENTS.md',
		skills: 'skills',
		defaultHome: '.codex',
		cliFolders: [],
		status: ['login', 'status'],
		// A session on a device has no browser of its own: a device code, which the account allows first in
		// ChatGPT's security settings.
		login: {here: ['login'], device: ['login', '--device-auth']},
		minVersion: null,
	},
	grok: {
		cli: 'grok',
		instructions: 'AGENTS.md',
		skills: 'skills',
		defaultHome: '.grok',
		cliFolders: ['.grok/bin'],
		status: ['models'],
		login: {here: ['login', '--device-auth'], device: ['login', '--device-auth']},
		minVersion: null,
	},
	antigravity: {
		cli: 'agy',
		instructions: '.gemini/AGENTS.md',
		skills: '.gemini/config/skills',
		defaultHome: '.gemini',
		cliFolders: ['.local/bin'],
		status: ['login', '--status'],
		// The user pastes the code the browser shows back into Terminal.
		login: {here: ['login', '--no-browser'], device: ['login', '--no-browser']},
		minVersion: '1.5.28',
	},
};

export const OTHER_PLATFORMS: ReadonlyArray<OtherPlatform> = SOLOCREW_PLATFORMS.filter(
	(platform): platform is OtherPlatform => platform !== 'claude',
);

/**
 * The environment a Codex, Grok or Antigravity CLI needs to use the config `folder`, on top of a clean one
 * (Claude's is SoloCrewSprite's claudeEnvironment). Codex's folder must be there. agy keeps its files in
 * $HOME/.gemini and has no variable of its own, so it gets the folder as its HOME, or for its own .gemini
 * the folder holding it; it also keeps a sign-in in that folder rather than the keychain, where an agy with
 * another HOME would read, and could clear, the Mac's own sign-in, and it never updates itself.
 */
export function platformEnvironment(platform: OtherPlatform, folder: string): Record<string, string> {
	switch (platform) {
		case 'codex':
			return {CODEX_HOME: folder};
		case 'grok':
			return {GROK_HOME: folder};
		case 'antigravity':
			return {
				HOME: path.basename(folder) === PLATFORMS.antigravity.defaultHome ? path.dirname(folder) : folder,
				AGY_CLI_FORCE_FILE_TOKEN_STORAGE: 'true',
				AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
			};
	}
}

/**
 * For a device script, after SoloCrewRemote's PRELUDE and `search=$(tools_path)` (the login shell's PATH,
 * Homebrew's folders, ~/.local/bin and ~/.solocrew/bin, which the CLI then runs with): `find_cli
 * <platform>` prints where that platform's CLI is there, also looking in its own folders, as
 * findPlatformCli finds it here, and fails when there is none.
 */
export const FIND_CLI = `find_cli() {
	case $1 in
${SOLOCREW_PLATFORMS.map((platform) => {
	const {cli, cliFolders} = PLATFORMS[platform];
	return `		${platform}) fc=${cli} fe="${cliFolders.map((folder) => `$HOME/${folder}`).join(':')}" ;;`;
}).join('\n')}
		*) return 1 ;;
	esac
	(search="$search\${fe:+:$fe}"; find_tool "$fc")
}`;

/** What a Grok config the app makes gets, unless something is there by that name: GROK_CONFIG. */
export const GROK_CONFIG_FILE = 'config.toml';

/**
 * Grok's compatibility with Claude Code and Cursor turned off: every cell of `[compat.claude]` and
 * `[compat.cursor]` in Grok's configuration docs, each on by default, with which Grok reads the account's
 * ~/.claude and ~/.cursor skills, rules, instructions, MCP servers and hooks. With them off, Grok 1.0.46
 * still reads the Claude Code plugins in ~/.claude/plugins and the skills nested in ~/.claude/skills/synced,
 * which no cell turns off. Grok adds sections of its own to the file later.
 */
export const GROK_CONFIG = `# SoloCrew: this file turns off Grok's compatibility with Claude Code and Cursor
# ([compat.claude] and [compat.cursor]).
[compat.claude]
skills = false
rules = false
agents = false
mcps = false
hooks = false
sessions = false

[compat.cursor]
skills = false
rules = false
agents = false
mcps = false
hooks = false
sessions = false
`;

/**
 * The version a `--version` printed: the X.Y.Z of the first line that starts with one, words before it
 * allowed (`codex-cli 0.174.0`, `grok 1.0.46 (…)`, `1.5.28`), as a device script's new_enough reads it.
 */
export function readVersion(text: string): string | null {
	return /^[^0-9\n]*(\d+\.\d+\.\d+)/m.exec(text)?.[1] ?? null;
}

/** Whether version X.Y.Z is `least` or later, each part compared as a number, as new_enough does. */
function isAtLeast(version: string, least: string): boolean {
	const [ours, theirs] = [version, least].map((each) => each.split('.').map(Number));
	for (let index = 0; index < 3; index += 1) {
		if (ours[index] !== theirs[index]) return ours[index] > theirs[index];
	}
	return true;
}

/**
 * Whether a CLI whose `--version` read `version` is asked its status command: always, unless its row needs a
 * least version, which it must then say (a device script's new_enough decides the same way).
 */
export function asksStatus(platform: OtherPlatform, version: string | null): boolean {
	const least = PLATFORMS[platform].minVersion;
	return least === null || (version !== null && isAtLeast(version, least));
}

/** What a CLI run printed, both streams, and its exit code (null: it gave no answer in time). */
export interface CliAnswer {
	readonly code: number | null;
	readonly output: string;
}

/**
 * The version a `--version` answer says, read only from one that exited 0, as a device's check script reads it
 * too: a CLI that fails to start can print another program's version (Codex's npm launcher, crashing, ends with
 * `Node.js v26.0.0`).
 */
export function versionOf(answer: CliAnswer): string | null {
	return answer.code === 0 ? readVersion(answer.output) : null;
}

/** Whether a config is signed in, by what its status command said; null when that isn't an answer known. */
function readSignedIn(platform: OtherPlatform, {code, output}: CliAnswer): boolean | null {
	switch (platform) {
		case 'codex':
			// codex-cli 0.174.0: `Logged in using …`, exit 0; `Not logged in`, exit 1; an error, exit 1 too.
			if (code === 0) return true;
			return code === 1 && /^Not logged in$/m.test(output) ? false : null;
		case 'grok': {
			// grok 1.0.46, exit 0 either way: `You are not authenticated.` or `You are logged in with …`, then
			// the models. Signed in by other means (`You are using XAI_API_KEY.`, a deployment key) isn't the
			// folder's sign-in. Any other exit, or none in time, isn't an answer, whatever it printed first.
			if (code !== 0) return null;
			const said = output.split('\n').find((line) => line.startsWith('You are '));
			if (said === 'You are not authenticated.') return false;
			return said?.startsWith('You are logged in with') === true ? true : null;
		}
		case 'antigravity':
			// agy 1.5.28 exits 0 signed in, and exits 1 both signed out (`Error: not signed in; …`) and when it
			// can't read its saved sign-in (`Error: failed to load saved credentials: …`), which isn't an answer.
			if (code === 0) return true;
			return code === 1 && /^Error: not signed in/m.test(output) ? false : null;
	}
}

/**
 * What a config's check comes to from what its CLI said: `version`, `--version`'s answer, and `status`, its
 * status command's, null when it wasn't asked: a version too old for one, or none read where one is needed.
 */
export function readCheck(
	platform: OtherPlatform,
	version: CliAnswer,
	status: CliAnswer | null,
): Omit<SoloCrewConfigCheck, 'cli' | 'loginCommand'> {
	const read = versionOf(version);
	if (!asksStatus(platform, read))
		return {version: read, signedIn: null, problem: read === null ? 'unknown' : 'too-old'};
	const signedIn = status === null ? null : readSignedIn(platform, status);
	return {version: read, signedIn, problem: signedIn === null ? 'unknown' : null};
}
