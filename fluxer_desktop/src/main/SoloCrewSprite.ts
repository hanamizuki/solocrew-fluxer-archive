// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Steward and the agents on this Mac. Checks what they need, fetches bun when the Mac
// has none, installs and patches Claude's Discord channel plugin, and runs Claude Code in tmux,
// one window each. Apps opened from Finder get a bare PATH, so the PATH comes from the user's
// login shell, and every command is a fixed program with an argument list: nothing the renderer
// sends is ever put into a shell string. Every start, status and stop call names whose window it
// is, the Steward's or an agent's.

import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs, {type FileHandle} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {fsyncDirectory, renameWithRetry, writeFileAtomically} from '@electron/main/AtomicFile';
import {isDirectory, type SoloCrewPaths, writeSpriteAccess, writeSpriteEnv} from '@electron/main/SoloCrewHome';
import {type KeyPair, keysOnHere, keysVariable} from '@electron/main/SoloCrewKeys';
import {PLATFORMS} from '@electron/main/SoloCrewPlatforms';
import {patchDiscordPluginSource} from '@electron/main/SoloCrewPluginPatch';
import type {
	SoloCrewAgentModel,
	SoloCrewAgentRecord,
	SoloCrewCheck,
	SoloCrewEffort,
	SoloCrewLmStudioModels,
	SoloCrewPlatform,
	SoloCrewProblem,
	SoloCrewSpriteState,
	SoloCrewStatus,
	SoloCrewTool,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {
	isLmStudioModel,
	LMSTUDIO,
	lmStudioEnvironment,
	soloCrewProvider,
} from '@fluxer/desktop_ipc/src/SoloCrewProviders';

const logger = createChildLogger('SoloCrewSprite');

export const DISCORD_PLUGIN = 'discord@claude-plugins-official';
const MARKETPLACE = 'claude-plugins-official';
export const SPRITE_WINDOW = 'steward';
// What the user installs. bun, which the plugin runs on, is SoloCrew's to fetch (ensureBun).
export const TOOLS: ReadonlyArray<SoloCrewTool> = ['tmux', 'claude'];
const PROBE_MARK = '__solocrew_path__';
// Valid in sh, bash, zsh and fish.
export const PROBE_SCRIPT = `printf '\\n${PROBE_MARK}%s\\n' "$PATH"`;
// Every tool of the plugin's MCP server (reply, threads, reactions…): answering in its channel never
// waits for approval, whatever the config's permission mode. Anything else asks as the config says.
const CHANNEL_TOOLS = 'mcp__plugin_discord_discord';
export const CLAUDE_SETTINGS_FILE = 'claude-settings.json';
/** What claude-settings.json holds: the bypass-permissions warning accepted for this launch alone. */
export const CLAUDE_SETTINGS_TEXT = `${JSON.stringify({skipDangerousModePermissionPrompt: true}, null, 2)}\n`;
const CLAUDE = `claude --allowedTools ${CHANNEL_TOOLS} --channels plugin:${DISCORD_PLUGIN}`;
const CLAUDE_WITHOUT_ASKING = `claude --dangerously-skip-permissions --settings "$SOLOCREW_DISCORD_STATE_DIR/${CLAUDE_SETTINGS_FILE}" --allowedTools ${CHANNEL_TOOLS} --channels plugin:${DISCORD_PLUGIN}`;
// fork: what a settings file's env or the window's environment may set that sends claude's requests
// elsewhere, picks another credential or turns channels off (code.claude.com/docs/en/env-vars). Claude
// Code applies a settings file's env over the window's environment, and only command-line flags outrank
// it, so the window can't override these for an agent on a model provider: providerRefusal refuses its
// start when one of its settings files sets one.
const PROVIDER_ROUTING = [
	'ANTHROPIC_BASE_URL',
	'ANTHROPIC_AUTH_TOKEN',
	'ANTHROPIC_API_KEY',
	'CLAUDE_CODE_OAUTH_TOKEN',
	// Headers claude sends with every request, which may carry another credential.
	'ANTHROPIC_CUSTOM_HEADERS',
	'CLAUDE_CODE_USE_BEDROCK',
	'CLAUDE_CODE_USE_VERTEX',
	'CLAUDE_CODE_USE_FOUNDRY',
	'CLAUDE_CODE_USE_GATEWAY',
	'CLAUDE_CODE_USE_ANTHROPIC_AWS',
	'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
	'CLAUDE_CODE_USE_MANTLE',
	// Sends claude's requests through a socket instead (claude ssh).
	'ANTHROPIC_UNIX_SOCKET',
	// Each skips the feature flags Claude Code fetches, and the channels switch is off without them; some
	// providers' guides set one.
	'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
	'CLAUDE_CODE_DISABLE_FEATURE_FLAGS',
	'DISABLE_GROWTHBOOK',
	'DISABLE_TELEMETRY',
	'DO_NOT_TRACK',
];
// For an agent on a model provider, PROVIDER_ROUTING and the rest of what Claude Code reads for its model
// requests, and LMS_SERVER_HOST, whatever the tmux server or the user's startup files set; the provider's
// own environment then sets what it needs.
const PROVIDER_UNSET = [
	...PROVIDER_ROUTING,
	'ANTHROPIC_MODEL',
	'ANTHROPIC_SMALL_FAST_MODEL',
	'ANTHROPIC_DEFAULT_FABLE_MODEL',
	'ANTHROPIC_DEFAULT_OPUS_MODEL',
	'ANTHROPIC_DEFAULT_SONNET_MODEL',
	'ANTHROPIC_DEFAULT_HAIKU_MODEL',
	'ANTHROPIC_PROFILE',
	'ANTHROPIC_FEDERATION_RULE_ID',
	'CLAUDE_CODE_SUBAGENT_MODEL',
	'CLAUDE_CODE_MAX_CONTEXT_TOKENS',
	'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
	'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
	'API_TIMEOUT_MS',
	'LMS_SERVER_HOST',
];
// Runs in /bin/sh once the user's login shell has set PATH, so neither the tmux server's environment
// nor the user's startup files decide the Sprite's token, config or state folder, nor where claude
// finds plugins: those variables would let it load a copy of the plugin SoloCrew never patched, which
// would send the bot token to Discord (code.claude.com/docs/en/env-vars). The values come
// in SOLOCREW_* variables set by tmux, never in the script; an empty config means the default
// one, which Claude Code finds with CLAUDE_CONFIG_DIR unset. Nor do GIT_DIR or GIT_WORK_TREE reach it,
// which would make its folder part of a repository (the SoloCrew folder's history, say): Claude Code
// keys memory, approvals and trust on that. sh has no aliases or functions to slip flags in, and exec
// makes claude the login shell's own child.
const LAUNCH_SCRIPT = [
	'unset DISCORD_BOT_TOKEN SOLOCREW_BOT_TOKEN DISCORD_ACCESS_MODE CLAUDE_CONFIG_DIR CLAUDE_CODE_PLUGIN_CACHE_DIR CLAUDE_CODE_PLUGIN_SEED_DIR CLAUDE_CODE_PLUGIN_DIRS GIT_DIR GIT_WORK_TREE',
	'[ -n "$SOLOCREW_CLAUDE_CONFIG_DIR" ] && export CLAUDE_CONFIG_DIR="$SOLOCREW_CLAUDE_CONFIG_DIR"',
	'export DISCORD_STATE_DIR="$SOLOCREW_DISCORD_STATE_DIR"',
	// Last on PATH, so the user's own bun wins over the one SoloCrew downloaded.
	'[ -n "$SOLOCREW_EXTRA_PATH" ] && export PATH="$PATH:$SOLOCREW_EXTRA_PATH"',
	// An agent's extra folders, one --add-dir each. They come separated by tabs, which the app doesn't
	// accept in a folder path, with globbing off so a * or [ in a path stays as it is.
	'set -f; IFS="\t"; for dir in $SOLOCREW_ADD_DIRS; do set -- "$@" --add-dir "$dir"; done; unset IFS; set +f',
	// An agent's effort, model and chat-mode instructions, and a device Steward's instructions; this
	// Mac's Steward's are all empty, and no Steward has an effort, so it keeps the effort it inherits.
	// Effort goes in CLAUDE_CODE_EFFORT_LEVEL, never --effort: the variable outranks the flag, and the
	// tmux server or a login shell may export one. The flags land after --channels, where
	// runsWithoutAsking doesn't read, and each value stays one argument as written.
	'[ -n "$SOLOCREW_EFFORT" ] && export CLAUDE_CODE_EFFORT_LEVEL="$SOLOCREW_EFFORT"',
	'[ -n "$SOLOCREW_MODEL" ] && set -- "$@" --model "$SOLOCREW_MODEL"',
	'[ -n "$SOLOCREW_INSTRUCTIONS" ] && set -- "$@" --append-system-prompt "$SOLOCREW_INSTRUCTIONS"',
	// tmux opens the window in the home folder when its folder is gone, and a startup file may cd
	// elsewhere: claude runs in its own folder or not at all.
	'cd "$SOLOCREW_WORKSPACE" || exit 1',
	// fork: an agent on a model provider. First PROVIDER_UNSET, then the provider's environment, entries
	// separated by tabs (a model key or a value of the list has none, nor a newline), exported with globbing
	// off as the folders are read. With none (an agent on its config's own account, the Steward) the loop
	// has nothing to export, so their environment is as it always was. The start's keys come after it all.
	`[ -n "$SOLOCREW_PROVIDER_ENV" ] && unset ${PROVIDER_UNSET.join(' ')}`,
	'set -f; IFS="\t"; for entry in $SOLOCREW_PROVIDER_ENV; do export "$entry"; done; unset IFS; set +f',
	// An LM Studio agent's step (LMSTUDIO_STEP), one at a time on a Mac so no two load a model twice, the lock
	// beside the agents' state folders, which are there by now: when it fails, what it said stays in the
	// window and claude never runs; else it prints LM Studio's port and the model's context, which tell claude
	// where LM Studio is and how much context to plan for, 5/3 of the loaded one, as Claude Code adds up the
	// cached tokens LM Studio reports twice. Taken apart by parameter expansion: set -- would drop the
	// arguments built so far. A proxy the login shell exports is kept for claude.ai, but never between claude
	// and LM Studio, as the step's check of the server goes without one.
	// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell script, not a template
	'[ -n "$SOLOCREW_LMSTUDIO_MODEL" ] && { out=$(/usr/bin/lockf -k -t 600 "$SOLOCREW_DISCORD_STATE_DIR/../.lmstudio-lock" /bin/sh -c "$SOLOCREW_LMSTUDIO_STEP" solocrew-lmstudio "$SOLOCREW_LMSTUDIO_MODEL") || exit 1; port=${out%% *}; context=${out##* }; case $port in "" | *[!0-9]*) exit 1 ;; esac; case $context in "" | *[!0-9]*) exit 1 ;; esac; export ANTHROPIC_BASE_URL="http://127.0.0.1:$port" CLAUDE_CODE_MAX_CONTEXT_TOKENS=$((context * 5 / 3)) NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1" no_proxy="${no_proxy:+$no_proxy,}127.0.0.1"; }',
	// fork: the start's keys (SoloCrewKeys), last before claude, so a key in a variable the model provider's
	// unset names (its ANTHROPIC_AUTH_TOKEN) is never cleared again and the LM Studio step never sees one.
	// As names only, `env=key` pairs separated by spaces: each env is unset, whatever the tmux server or a
	// startup file set, then exported with the content of the keys folder's file named key once that file is
	// read, so one that can't be read leaves env unset: an empty one could stand in for a fallback of the
	// program that reads it. Each value goes through solocrew_value,
	// lowercase as no pair's env is, which is never exported: xtrace and allexport go off first (bash as
	// /bin/sh turns on the options SHELLOPTS in its environment names, and xtrace would also print the value
	// in the window's last lines), and it is unset before the loop, since one the environment gave keeps its
	// export, and after it. `command` keeps a name the shell holds read-only (bash's UID, zsh's LINENO) from
	// ending the script, whichever shell /bin/sh is, and cat is /bin/cat, never a cat on PATH. An export that
	// fails says nothing: a name the shell reads as a number (dash's OPTIND, zsh's SECONDS) would print the
	// value, or part of it, in the window's last lines. tmux expands no format in a window's command.
	// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell script, not a template
	'set +ax; unset solocrew_value; set -f; for pair in $SOLOCREW_KEYS; do command unset "${pair%%=*}"; [ -f "$SOLOCREW_KEY_DIR/${pair#*=}" ] && solocrew_value=$(/bin/cat "$SOLOCREW_KEY_DIR/${pair#*=}") && command export "${pair%%=*}=$solocrew_value" 2>/dev/null; done; unset solocrew_value; set +f',
	`[ "$SOLOCREW_SKIP_PERMISSIONS" = 1 ] && exec ${CLAUDE_WITHOUT_ASKING} "$@"`,
	`exec ${CLAUDE} "$@"`,
].join('; ');
// One quoted word in sh, bash, zsh and fish alike: LAUNCH_SCRIPT has no single quote or backslash.
// When claude exits the login shell takes over, so the window stays.
export const WINDOW_SCRIPT = `/bin/sh -c '${LAUNCH_SCRIPT}'; exec "$SHELL" -l`;

/**
 * fork: the LM Studio step, which the window script runs before claude for an agent on LM Studio, with the
 * model key as $1. Fixed text with no secret, it reaches the window in a variable of its own, so a device's
 * login list replays it and an agent started at login loads its model the same way. It makes sure LM
 * Studio's server runs, bound to this Mac alone whatever LMS_SERVER_HOST says, and that the model is loaded
 * under its key with at least 65,536 tokens of context: one LM Studio loads on the first request gets 8,192,
 * and Claude Code's first request fails. One loaded with less is never unloaded here, as another program may
 * use it; one not loaded is loaded with as much as it takes up to 131,072, and no TTL, so LM Studio keeps
 * it. Only this Mac's own models count, loaded or not, never one LM Link shares from another machine (its
 * deviceIdentifier names that machine; --local, added with LM Link, keeps the load here too). Then it checks
 * Claude Code can talk to the server with the placeholder token (a local GET, no model request) and prints
 * `<port> <context>`, the only thing on standard output: every message goes to standard error, which stays in
 * the window, with printf, as sh's echo would read a backslash in lms's last line, and lms's own output is
 * kept out but for a failed load's last line. It runs with nothing on its standard input, so a question lms
 * asked fails the step at once rather than waiting unseen. JSON is read with plutil, as a Mac needn't have
 * jq, from a temporary file the step removes. Under 2 KB: it goes in the same tmux command as the window
 * script, the chat-mode instructions and up to 4 KB of extra folders.
 */
export const LMSTUDIO_STEP = String.raw`exec </dev/null
lms=$HOME/.lmstudio/bin/lms m=$1 port= c=
f() { printf '%s\n' "$1" >&2; exit 1; }
[ -f "$lms" ] && [ -x "$lms" ] || f "LM Studio isn’t installed on this Mac"
j=$(mktemp) || exit 1
trap 'rm -f "$j"' EXIT
v() { /usr/bin/plutil -extract "$1" raw -expect "$2" -o - "$j" 2>/dev/null; }
here() { ! v $1.deviceIdentifier string >/dev/null; }
up() { "$lms" server status --json >"$j" 2>/dev/null && [ "$(v running bool)" = true ] && port=$(v port integer); }
up || { "$lms" server start --bind 127.0.0.1 >/dev/null 2>&1; up; } || f "LM Studio’s server didn’t start; open LM Studio and start the agent again"
pick() {
	i=0
	while k=$(v $i.$1 string); do
		[ "$k" = "$m" ] && here $i && { v $i.$2 integer; return; }
		i=$((i + 1))
	done
	return 1
}
ctx() { "$lms" ps --json >"$j" 2>/dev/null && pick identifier contextLength; }
if c=$(ctx); then
	[ "$c" -ge 65536 ] || f "LM Studio has $m loaded with only $c tokens of context, too few for Claude Code; unload it in LM Studio and start the agent again"
else
	"$lms" ls --llm --json >"$j" 2>/dev/null
	max=$(pick modelKey maxContextLength)
	[ -n "$max" ] || f "LM Studio has no model $m"
	[ "$max" -ge 65536 ] || f "$m’s context is too short for Claude Code"
	[ "$max" -le 131072 ] || max=131072
	o=$("$lms" load "$m" --local --identifier "$m" -c "$max" -y 2>&1) || f "LM Studio couldn’t load $m: $(printf '%s\n' "$o" | tail -n 1)"
	c=$(ctx) && [ "$c" -ge 65536 ] || f "LM Studio didn’t load $m with enough context for Claude Code"
fi
h=$(/usr/bin/curl --disable --noproxy '*' -s -m 5 -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer lmstudio' "http://127.0.0.1:$port/v1/models")
case $h in
	2??) ;;
	401 | 403) f "LM Studio’s server asks for an API token; turn off Serve on Local Network, then Require Authentication, in LM Studio’s server settings and start the agent again" ;;
	*) f "LM Studio’s server doesn’t answer on 127.0.0.1:$port" ;;
esac
echo "$port $c"`;
const LAST_LINES = 12;
// Set on the windows the app opens; a window without it is never treated as the Sprite or closed.
const OWNER_OPTION = '@solocrew_steward';
// The mark the build before the rename set; its windows are still the app's to stop or replace.
const OLD_OWNER_OPTION = '@solocrew_sprite';
// Set to the agent's ID on an agent's window.
export const AGENT_OPTION = '@solocrew_agent';

/** Whose window: the Steward's, or one agent's. The app sets `option` to `value` on the ones it opens. */
export interface WindowOwner {
	readonly name: string;
	readonly option: string;
	readonly value: string;
	/**
	 * How the attach command names the window before it has an ID: the Steward's exactly, as
	 * `=steward`, so with no such window it fails rather than open one whose name starts with
	 * steward (an agent's `steward-2`, say); an agent's not at all, so the command opens just the
	 * session. tmux reads a window name in a target as an index, a window ID, a special token or a
	 * window and pane, even after `=`: in tmux 3.6a `=Scout.0` opened window Scout, `=3` window
	 * index 3 and `=@1` the window with ID @1.
	 */
	readonly target: string;
	/**
	 * fork: for an agent that runs through OpenAB, the openab its window runs (SoloCrewOpenAb), which alone
	 * makes the window running (classifyOpenAb).
	 */
	readonly openab?: string;
}

export const STEWARD_WINDOW: WindowOwner = {
	name: SPRITE_WINDOW,
	option: OWNER_OPTION,
	value: '1',
	target: `=${SPRITE_WINDOW}`,
};

/** An agent's window is named after it and marked with its ID. */
export function agentWindow(agent: Pick<SoloCrewAgentRecord, 'id' | 'name'>): WindowOwner {
	return {name: agent.name, option: AGENT_OPTION, value: agent.id, target: ''};
}

export interface TmuxTarget {
	readonly socket: string | null;
	readonly session: string;
}

const TMUX_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** SOLOCREW_TMUX_SOCKET and SOLOCREW_TMUX_SESSION let a test run beside a real Sprite. */
export function tmuxTarget(env: NodeJS.ProcessEnv = process.env): TmuxTarget {
	const socket = env.SOLOCREW_TMUX_SOCKET;
	const session = env.SOLOCREW_TMUX_SESSION;
	return {
		socket: socket && TMUX_NAME.test(socket) ? socket : null,
		session: session && TMUX_NAME.test(session) ? session : 'solocrew',
	};
}

/** tmux takes an argument ending in ; as the end of its command, and one ending in \; as a ;. */
export function tmuxArgument(value: string): string {
	return value.endsWith(';') ? `${value.slice(0, -1)}\\;` : value;
}

/**
 * For the user to copy into Terminal. Targets the app's window by its ID when there is one, so a
 * renamed window still opens, else by the owner's target: the Steward's name or, for an agent,
 * just the session. The session is named exactly too: tmux would otherwise open another whose name
 * starts with it. Never a name of the user's; the target is quoted only because zsh, the Mac's
 * shell, reads a word that starts with = as a command's path.
 */
export function attachCommand(target: TmuxTarget, window: string): string {
	const socket = target.socket === null ? '' : ` -L ${target.socket}`;
	return `tmux${socket} attach -t '=${target.session}:${window}'`;
}

function tmuxArgs(target: TmuxTarget, ...args: Array<string>): Array<string> {
	// -u: an app opened from Finder has no UTF-8 locale, and tmux would then print _ for every tab
	// and non-ASCII character in what it lists.
	const escaped = args.map(tmuxArgument);
	return target.socket === null ? ['-u', ...escaped] : ['-u', '-L', target.socket, ...escaped];
}

export function isDefaultClaudeConfig(claudeConfig: string, homedir: string = os.homedir()): boolean {
	return path.resolve(claudeConfig) === path.join(homedir, '.claude');
}

/**
 * The environment claude runs with. The default config is left unset rather than named:
 * Claude Code keys its login on whether CLAUDE_CONFIG_DIR is set.
 */
export function claudeEnvironment(claudeConfig: string, homedir: string = os.homedir()): Record<string, string> {
	return isDefaultClaudeConfig(claudeConfig, homedir) ? {} : {CLAUDE_CONFIG_DIR: claudeConfig};
}

export interface SpriteLaunch {
	readonly shell: string;
	readonly window: string;
	readonly claudeConfig: string;
	readonly stateDir: string;
	/** SoloCrew's bin folder, put last on the window's PATH. */
	readonly binDir: string;
	/** Where claude runs: the SoloCrew folder for the Steward, the main folder for an agent. */
	readonly workspace: string;
	/** Passed to claude with --add-dir, one each. */
	readonly extraFolders: ReadonlyArray<string>;
	readonly skipPermissions: boolean;
	/** An agent's model provider (one whose start providerRefusal lets through), null for its config's own account. */
	readonly provider: string | null;
	/** Passed with --model; null: the config's own. With LM Studio, its model key. */
	readonly model: SoloCrewAgentModel | null;
	/** Set as CLAUDE_CODE_EFFORT_LEVEL; null: whatever the window inherits (the Steward). */
	readonly effort: SoloCrewEffort | null;
	/** Passed with --append-system-prompt; '': none. */
	readonly instructions: string;
	/** fork: where the window script finds the keys: this Mac's data/keys/, or the device's. */
	readonly keyDir: string;
	/** fork: the start's keys, exported in the window from their files; their names alone reach tmux. */
	readonly keys: ReadonlyArray<KeyPair>;
}

/**
 * The window's SOLOCREW_PROVIDER_ENV: the provider's environment, tab-separated NAME=value entries; '' for an
 * agent on its config's own account and the Steward. Only LM Studio starts in this build (providerRefusal):
 * any other provider here would run on the config's own account, so it throws instead.
 */
function providerEnvironment(provider: string | null, model: SoloCrewAgentModel | null): string {
	if (provider === null) return '';
	if (provider !== LMSTUDIO || !isLmStudioModel(model)) {
		throw new Error(`The agent’s model provider ${provider} can’t start in this version of SoloCrew`);
	}
	return Object.entries(lmStudioEnvironment(model))
		.map(([name, value]) => `${name}=${value}`)
		.join('\t');
}

/**
 * tmux arguments that open the Sprite's or an agent's window, in a new session or beside the
 * session's other windows, printing the new window's ID.
 */
export function spriteWindowArgs(
	target: TmuxTarget,
	launch: SpriteLaunch,
	sessionExists: boolean,
	homedir: string = os.homedir(),
): Array<string> {
	// tmux expands formats in -n and -c, so a # in the name or the folder has to be doubled.
	const window = launch.window.replaceAll('#', '##');
	const placement = sessionExists
		? ['new-window', '-d', '-t', `=${target.session}:`, '-n', window]
		: ['new-session', '-d', '-s', target.session, '-n', window];
	return [...placement, ...windowArgs(launch, homedir)];
}

/**
 * What follows the placement in spriteWindowArgs, the same whether the window opens a session or
 * joins one: print its ID, the folder, the values in variables of their own, the login shell and the
 * window script. An agent on a device gets these too, made with its device's shell and home.
 */
export function windowArgs(launch: SpriteLaunch, homedir: string = os.homedir()): Array<string> {
	const lmStudioModel = launch.provider === LMSTUDIO ? (launch.model ?? '') : '';
	const environment = {
		SOLOCREW_CLAUDE_CONFIG_DIR: claudeEnvironment(launch.claudeConfig, homedir).CLAUDE_CONFIG_DIR ?? '',
		SOLOCREW_DISCORD_STATE_DIR: launch.stateDir,
		SOLOCREW_SKIP_PERMISSIONS: launch.skipPermissions ? '1' : '0',
		SOLOCREW_EXTRA_PATH: launch.binDir,
		// Set even when empty, so nothing inherited adds a folder. tmux takes -e values as they are.
		SOLOCREW_ADD_DIRS: launch.extraFolders.join('\t'),
		SOLOCREW_WORKSPACE: launch.workspace,
		// Likewise set even when empty, so nothing inherited adds a model, an effort or instructions.
		SOLOCREW_MODEL: launch.model ?? '',
		SOLOCREW_EFFORT: launch.effort ?? '',
		SOLOCREW_INSTRUCTIONS: launch.instructions,
		// fork: likewise even when empty, the keys folder and the start's pairs: names, never a value.
		SOLOCREW_KEY_DIR: launch.keyDir,
		SOLOCREW_KEYS: keysVariable(launch.keys),
		// fork: likewise for an agent on a model provider: its environment, and for LM Studio the model key
		// and the step that loads it.
		SOLOCREW_PROVIDER_ENV: providerEnvironment(launch.provider, launch.model),
		SOLOCREW_LMSTUDIO_MODEL: lmStudioModel,
		SOLOCREW_LMSTUDIO_STEP: lmStudioModel === '' ? '' : LMSTUDIO_STEP,
	};
	return [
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
		WINDOW_SCRIPT,
	];
}

export interface RunResult {
	readonly code: number | null;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs `file`; `input` is what it reads on standard input, nothing when absent. */
export function run(
	file: string,
	args: ReadonlyArray<string>,
	env: NodeJS.ProcessEnv,
	timeoutMs: number,
	cwd?: string,
	input?: string,
	maxBuffer = 8 * 1024 * 1024,
): Promise<RunResult> {
	return new Promise((resolve) => {
		const child = execFile(file, args, {env, cwd, timeout: timeoutMs, maxBuffer}, (error, stdout, stderr) => {
			let code: number | null = 0;
			// Killed here, at its timeout or for too much output, it gave no answer, whatever it exited with:
			// ssh, for one, catches the SIGTERM once its session runs and exits with 255.
			if (error != null) code = typeof error.code === 'number' && error.killed !== true ? error.code : null;
			resolve({code, stdout: String(stdout), stderr: String(stderr)});
		});
		// A program that ends before reading it all closes the pipe under the write: its result says why.
		child.stdin?.on('error', () => undefined);
		child.stdin?.end(input);
	});
}

function loginShell(): string {
	const candidates = [os.userInfo().shell, process.env.SHELL, '/bin/zsh'];
	return candidates.find((shell): shell is string => typeof shell === 'string' && path.isAbsolute(shell)) ?? '/bin/zsh';
}

/**
 * fork: what names the account to a program run with nothing of the app's own environment (an API key,
 * NODE_OPTIONS): its home, its login shell and its name.
 */
export function accountEnvironment(): Record<string, string> {
	const user = os.userInfo().username;
	return {HOME: os.homedir(), SHELL: loginShell(), USER: user, LOGNAME: user};
}

export function parseProbedPath(stdout: string): string | null {
	const line = stdout.split('\n').find((candidate) => candidate.startsWith(PROBE_MARK));
	const value = line?.slice(PROBE_MARK.length).trim();
	return value ? value : null;
}

export async function findOnPath(tool: string, searchPath: string): Promise<string | null> {
	for (const directory of searchPath.split(':')) {
		if (!path.isAbsolute(directory)) continue;
		const candidate = path.join(directory, tool);
		try {
			await fs.access(candidate, fs.constants.X_OK);
			if ((await fs.stat(candidate)).isFile()) return candidate;
		} catch {}
	}
	return null;
}

interface Toolchain {
	readonly shell: string;
	readonly path: string;
	readonly tools: Readonly<Record<SoloCrewTool, string | null>>;
}

export async function resolveToolchain(): Promise<Toolchain> {
	const shell = loginShell();
	// Interactive too, because that's where installers such as bun's put their PATH line.
	const probe = await run(
		shell,
		['-l', '-i', '-c', PROBE_SCRIPT],
		{...process.env, SOLOCREW_RESOLVING_ENVIRONMENT: '1'},
		15_000,
	);
	const searchPath = parseProbedPath(probe.stdout) ?? process.env.PATH ?? '/usr/bin:/bin';
	const found = await Promise.all(TOOLS.map((tool) => findOnPath(tool, searchPath)));
	const tools = Object.fromEntries(TOOLS.map((tool, index) => [tool, found[index]])) as Record<
		SoloCrewTool,
		string | null
	>;
	lastToolchain = {at: Date.now(), toolchain: {shell, path: searchPath, tools}};
	return lastToolchain.toolchain;
}

const STATUS_PROBE_TTL_MS = 60_000;
let lastToolchain: {readonly at: number; readonly toolchain: Toolchain} | null = null;

/** The last probe's toolchain while it is under a minute old. */
function freshToolchain(): Toolchain | null {
	const recent = lastToolchain;
	return recent !== null && Date.now() - recent.at < STATUS_PROBE_TTL_MS ? recent.toolchain : null;
}

/** Status polls reuse a recent probe rather than start a login shell every few seconds. */
export async function recentToolchain(): Promise<Toolchain> {
	const fresh = freshToolchain();
	return fresh !== null && fresh.tools.tmux !== null ? fresh : resolveToolchain();
}

/**
 * The login shell's PATH from a recent probe, else a new one's. Unlike recentToolchain, also while tmux
 * is missing: looking for git at every read of the settings would otherwise start a login shell each
 * time on a Mac without the Command Line Tools.
 */
export async function recentPath(): Promise<string> {
	return (freshToolchain() ?? (await resolveToolchain())).path;
}

/** Where Homebrew puts tools on Apple silicon and on Intel Macs; a fresh account's PATH may lack them. */
export const HOMEBREW_FOLDERS = '/opt/homebrew/bin:/usr/local/bin';

/** A platform's CLI as found: its absolute path, or null, and the PATH it runs with. */
export interface PlatformCli {
	readonly cli: string | null;
	readonly searchPath: string;
}

/**
 * Where `platform`'s CLI is on this Mac, as a device script's find_cli finds it there (SoloCrewPlatforms):
 * on the login shell's PATH (`loginPath`, recentPath's by default), then in Homebrew's folders (`brewDirs`)
 * and ~/.local/bin, which make the PATH it runs with, then in its own folders (~/.grok/bin, say).
 */
export async function findPlatformCli(
	platform: SoloCrewPlatform,
	loginPath: () => Promise<string> = recentPath,
	brewDirs: string = HOMEBREW_FOLDERS,
	homedir: string = os.homedir(),
): Promise<PlatformCli> {
	const {cli, cliFolders} = PLATFORMS[platform];
	const folders = [...(await loginPath()).split(':'), ...brewDirs.split(':'), path.join(homedir, '.local', 'bin')];
	const searchPath = [...new Set(folders.filter((folder) => path.isAbsolute(folder)))].join(':');
	const own = cliFolders.map((folder) => path.join(homedir, folder));
	return {cli: await findOnPath(cli, [searchPath, ...own].join(':')), searchPath};
}

/** claude runs with the login shell's PATH, then SoloCrew's bin folder, where its own bun may be. */
export function toolEnvironment(
	toolchain: Toolchain,
	claudeConfig: string,
	binDir: string,
	homedir: string = os.homedir(),
): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {...process.env, PATH: `${toolchain.path}:${binDir}`};
	// fork: as the window unsets them (LAUNCH_SCRIPT), so claude lists, installs and patches the plugin
	// copies it then loads there.
	const unset = [
		'CLAUDE_CONFIG_DIR',
		'CLAUDE_CODE_PLUGIN_CACHE_DIR',
		'CLAUDE_CODE_PLUGIN_SEED_DIR',
		'CLAUDE_CODE_PLUGIN_DIRS',
		'GIT_DIR',
		'GIT_WORK_TREE',
	];
	for (const name of unset) delete env[name];
	return {...env, ...claudeEnvironment(claudeConfig, homedir)};
}

// A plan name as Claude Code writes one (max, pro, team…); anything else isn't passed on.
const SUBSCRIPTION = /^[a-z0-9_]{1,40}$/;

/** What `claude auth status` printed: signed in or not, and while it is, the plan, when it names one. */
export function readAuthStatus(stdout: string): {loggedIn: boolean; subscription: string | null} {
	try {
		const {loggedIn, subscriptionType} = JSON.parse(stdout) as {loggedIn?: unknown; subscriptionType?: unknown};
		if (loggedIn !== true) return {loggedIn: false, subscription: null};
		const named = typeof subscriptionType === 'string' && SUBSCRIPTION.test(subscriptionType);
		return {loggedIn: true, subscription: named ? subscriptionType : null};
	} catch {
		return {loggedIn: false, subscription: null};
	}
}

/** Whether the config is signed in, and while it is, the plan it is on, when the answer names one. */
async function claudeAuth(
	claude: string,
	env: NodeJS.ProcessEnv,
): Promise<{loggedIn: boolean; subscription: string | null}> {
	return readAuthStatus((await run(claude, ['auth', 'status'], env, 30_000)).stdout);
}

interface InstalledPlugin {
	/** The copies to patch, so that the one claude loads is patched (see installedDiscordPlugin). */
	readonly installPaths: ReadonlyArray<string>;
	readonly enabled: boolean;
}

/**
 * The checkout `folder` is in: the nearest folder at or above its real path with a .git in it, a folder
 * or, for a linked worktree, a file, as Claude Code finds one from the folder it runs in; null outside
 * one. Claude Code keeps a folder's local scope in that folder's .claude/settings.local.json.
 */
async function checkoutOf(folder: string): Promise<{readonly root: string; readonly linked: boolean} | null> {
	// A link on the way (a linked workspace/, say) leads where claude, in the folder itself, looks.
	const real = await fs.realpath(folder).catch(() => folder);
	for (let current = real; ; current = path.dirname(current)) {
		const git = await fs.stat(path.join(current, '.git')).catch(() => null);
		// A .git folder is never read, only looked at: reading another project's files from the app
		// can ask the user for access to the folder it is in.
		if (git !== null && (git.isDirectory() || git.isFile())) return {root: current, linked: git.isFile()};
		if (path.dirname(current) === current) return null;
	}
}

/**
 * The repository `folder` is in, as a real NFC path: its checkout, or for a linked worktree its main
 * checkout. Null outside one.
 */
async function repositoryOf(folder: string): Promise<string | null> {
	const checkout = await checkoutOf(folder);
	if (checkout === null) return null;
	return checkout.linked ? mainCheckout(checkout.root) : resolveRealPath(checkout.root);
}

/**
 * The repository of a checkout whose .git is a file: for a linked worktree, whose .git names a folder
 * in the repository's own, the main checkout (or a bare repository); for any other (a submodule),
 * itself. As a real NFC path, so two spellings of one folder compare equal.
 */
async function mainCheckout(root: string): Promise<string> {
	try {
		const gitdir = /^gitdir:(.*)$/m.exec(await fs.readFile(path.join(root, '.git'), 'utf8'))?.[1]?.trim();
		if (gitdir) {
			const worktree = path.resolve(root, gitdir);
			// Only while it leads back here: a worktree moved without `git worktree repair` is a checkout
			// of its own to Claude Code.
			const backlink = path.resolve(worktree, (await fs.readFile(path.join(worktree, 'gitdir'), 'utf8')).trim());
			if ((await fs.realpath(backlink)) === path.join(await fs.realpath(root), '.git')) {
				const common = path.resolve(worktree, (await fs.readFile(path.join(worktree, 'commondir'), 'utf8')).trim());
				return resolveRealPath(path.basename(common) === '.git' ? path.dirname(common) : common);
			}
		}
	} catch {}
	return resolveRealPath(root);
}

// What Claude Code's plugin cache can leave in a version's folder once the plugin is gone from it:
// its dependencies and its own marker files. Claude Code 2.1.337 passes over a copy whose folder
// holds nothing else, as it does one whose folder is gone, and takes one holding any other file.
const CACHE_LEFTOVERS = new Set([
	'node_modules',
	'.orphaned_at',
	'.in_use',
	'.links_materialized',
	'.claude-plugin-link',
	'.claude-directory-proof.json',
]);

/** A Discord plugin copy as `claude plugin list --json` lists it. */
export interface DiscordPluginEntry {
	readonly installPath: string;
	readonly enabled?: unknown;
	/** The folder a local or project install was made for; none for the user's own. */
	readonly projectPath?: unknown;
}

/** The Discord plugin's copies in `claude plugin list --json`, in its order; null when it isn't a list. */
export function discordPluginEntries(stdout: string): Array<DiscordPluginEntry> | null {
	try {
		const plugins = JSON.parse(stdout) as Array<{id?: unknown; installPath?: unknown}>;
		if (!Array.isArray(plugins)) return null;
		return plugins.filter(
			(candidate): candidate is DiscordPluginEntry & {id: string} =>
				candidate?.id === DISCORD_PLUGIN &&
				typeof candidate.installPath === 'string' &&
				path.isAbsolute(candidate.installPath),
		);
	} catch {
		return null;
	}
}

/**
 * The Discord plugin as `claude plugin list` sees it from `cwd`: the copies to patch so the one
 * claude loads there is. Without `cwd`, any copy, one that is on first.
 */
async function installedDiscordPlugin(
	claude: string,
	env: NodeJS.ProcessEnv,
	cwd?: string,
): Promise<InstalledPlugin | null> {
	const result = await run(claude, ['plugin', 'list', '--json'], env, 30_000, cwd);
	try {
		const entries = discordPluginEntries(result.stdout);
		if (entries === null) return null;
		if (cwd === undefined) {
			const plugin = entries.find((candidate) => candidate.enabled !== false) ?? entries[0];
			return plugin === undefined ? null : {installPaths: [plugin.installPath], enabled: plugin.enabled !== false};
		}
		// claude lists every folder's install in the order it keeps them, each under the real path of
		// the folder it was made in, NFC-normalized, and `enabled` as it is in cwd. In cwd it loads the
		// first copy listed whose folder still holds more than CACHE_LEFTOVERS, and is the user's,
		// cwd's own (that path exactly, as claude compares it with cwd's real path in NFC) or another
		// folder's in cwd's git repository, a linked worktree counting as its main checkout. Rather
		// than follow claude's checks of a checkout exactly, every copy of the repository listed before
		// the first of the other two is patched too, or every one when neither is there: whichever
		// claude loads is among them. Any other folder's copy, maybe another version, claude never
		// loads here, and turning the plugin on without a copy that applies loads nothing.
		const here = await resolveRealPath(cwd);
		const repository = await repositoryOf(here);
		const installPaths: Array<string> = [];
		let enabled = true;
		for (const candidate of entries) {
			const {installPath} = candidate;
			const folder = candidate.projectPath;
			const files = await fs.readdir(installPath).catch(() => []);
			if (!files.some((name) => !CACHE_LEFTOVERS.has(name))) continue;
			if (typeof folder !== 'string' || folder === here) {
				return {installPaths: [...installPaths, installPath], enabled: candidate.enabled !== false};
			}
			if (repository !== null && path.isAbsolute(folder) && (await repositoryOf(folder)) === repository) {
				installPaths.push(installPath);
				enabled = candidate.enabled !== false;
			}
		}
		return installPaths.length === 0 ? null : {installPaths, enabled};
	} catch {
		return null;
	}
}

/** For the user to copy into Terminal, never run by the app. */
export function loginCommand(claudeConfig: string, homedir: string = os.homedir()): string {
	if (isDefaultClaudeConfig(claudeConfig, homedir)) return 'claude auth login';
	return `CLAUDE_CONFIG_DIR='${claudeConfig.replaceAll("'", "'\\''")}' claude auth login`;
}

export async function checkSprite(
	claudeConfig: string,
	binDir: string,
	homedir: string = os.homedir(),
	managed: string = MANAGED_SETTINGS,
): Promise<SoloCrewCheck> {
	const toolchain = await resolveToolchain();
	const missing = TOOLS.filter((tool) => toolchain.tools[tool] === null);
	const claude = toolchain.tools.claude;
	const login = loginCommand(claudeConfig, homedir);
	// fork: what an agent on a model provider needs of this Mac; LM Studio is only looked for, never run.
	const here = {
		lmStudio: (await lmStudioTool(homedir)) !== null,
		providerChannelsBlockedBy: channelsBlockedBy(managed, await managedSettingsHere(managed)),
	};
	if (claude === null) {
		return {missing, loggedIn: null, subscription: null, pluginInstalled: null, loginCommand: login, ...here};
	}
	// claude creates a config folder that isn't there yet, so asking would make it. Signing in
	// from Terminal makes it instead, and the next check finds it.
	if (!(await isDirectory(claudeConfig))) {
		return {missing, loggedIn: false, subscription: null, pluginInstalled: false, loginCommand: login, ...here};
	}
	const env = toolEnvironment(toolchain, claudeConfig, binDir, homedir);
	const [auth, plugin] = await Promise.all([claudeAuth(claude, env), installedDiscordPlugin(claude, env)]);
	return {...auth, missing, pluginInstalled: plugin !== null, loginCommand: login, ...here};
}

export function lastLines(text: string): string {
	const lines = text.replace(/\s+$/, '').split('\n');
	return lines.slice(-LAST_LINES).join('\n');
}

export async function tmux(toolchain: Toolchain, target: TmuxTarget, ...args: Array<string>): Promise<RunResult> {
	const binary = toolchain.tools.tmux;
	if (binary === null) return {code: null, stdout: '', stderr: 'tmux is missing'};
	return run(binary, tmuxArgs(target, ...args), {...process.env, PATH: toolchain.path}, 10_000);
}

export type SpriteWindow =
	| {readonly kind: 'none'}
	| {readonly kind: 'foreign'}
	| {readonly kind: 'ours'; readonly id: string; readonly paneDead: boolean; readonly panePid: number};

/**
 * Reads `list-panes -s` with PANE_FORMAT: the owner's marked window wins, then any other one with
 * its name, which may be the user's, the Steward's or another agent's.
 */
export function findSpriteWindow(listing: string, owner: WindowOwner = STEWARD_WINDOW): SpriteWindow {
	let foreign = false;
	for (const line of listing.split('\n')) {
		const [id, name, marks, dead, pid] = line.split('\t');
		if (marks?.split(',').includes(owner.value) && id && /^\d+$/.test(pid ?? '')) {
			return {kind: 'ours', id, paneDead: dead === '1', panePid: Number(pid)};
		}
		if (name === owner.name) foreign = true;
	}
	return foreign ? {kind: 'foreign'} : {kind: 'none'};
}

// Every mark prints into one column, comma-separated: either Steward mark set to 1 makes it the
// Steward's window, the agent mark set to an agent's ID (never 1) makes it that agent's.
export const PANE_FORMAT = `#{window_id}\t#{window_name}\t#{${OWNER_OPTION}},#{${OLD_OWNER_OPTION}},#{${AGENT_OPTION}}\t#{pane_dead}\t#{pane_pid}`;

export async function spriteWindow(
	toolchain: Toolchain,
	target: TmuxTarget,
	owner: WindowOwner,
): Promise<SpriteWindow> {
	// The trailing colon keeps the session exact: list-panes reads `=solocrew` alone as a window, and
	// with no session of that name lists another's whose name starts with it.
	const panes = await tmux(toolchain, target, 'list-panes', '-s', '-t', `=${target.session}:`, '-F', PANE_FORMAT);
	return panes.code === 0 ? findSpriteWindow(panes.stdout, owner) : {kind: 'none'};
}

interface ProcessEntry {
	readonly pid: number;
	readonly ppid: number;
	readonly args: string;
}

export function parseProcessTable(stdout: string): Array<ProcessEntry> {
	const entries: Array<ProcessEntry> = [];
	for (const line of stdout.split('\n')) {
		const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		if (match) entries.push({pid: Number(match[1]), ppid: Number(match[2]), args: match[3]});
	}
	return entries;
}

// Claude Code starts the plugin as `bun run --cwd <plugin folder> ... start`, whose script runs
// `bun server.ts`; only the first carries the folder, .../claude-plugins-official/discord/<version>.
const DISCORD_PLUGIN_RUNNER = /\s--cwd\s.*\/claude-plugins-official\/discord\/[^/\s]+\s.*\bstart$/;
const PLUGIN_SERVER = /(^|[\s/])server\.ts(\s|$)/;

function descendants(root: number, children: ReadonlyMap<number, ReadonlyArray<ProcessEntry>>): Array<ProcessEntry> {
	const found: Array<ProcessEntry> = [];
	const pending = [...(children.get(root) ?? [])];
	while (pending.length > 0) {
		const entry = pending.pop() as ProcessEntry;
		found.push(entry);
		pending.push(...(children.get(entry.pid) ?? []));
	}
	return found;
}

function claudeProcess(panePid: number, processes: ReadonlyArray<ProcessEntry>): ProcessEntry | undefined {
	return processes.find((entry) => entry.ppid === panePid && /(^|\/)claude(\s|$)/.test(entry.args));
}

/** Whether the window's claude was started without asking; null when no claude runs there. */
export function runsWithoutAsking(panePid: number, processes: ReadonlyArray<ProcessEntry>): boolean | null {
	const claude = claudeProcess(panePid, processes);
	if (claude === undefined) return null;
	// Anywhere before the channel, the launch's last fixed argument: a wrapper named claude may put its
	// own arguments first (`--model opus`, an `--add-dir` of its own), and an agent's folders come after
	// it and may say anything. A claude without it, not started by the app, is read up to its first --add-dir.
	const channel = claude.args.indexOf(` --channels plugin:${DISCORD_PLUGIN}`);
	const flags = channel === -1 ? claude.args.split(/\s--add-dir\s/)[0] : claude.args.slice(0, channel);
	return /\s--dangerously-skip-permissions(\s|$)/.test(flags);
}

/**
 * Running: claude is the window shell's child and the Discord plugin's server runs under it.
 * Waiting: the shell is still starting claude, or claude runs without the plugin, at a prompt
 * such as trusting the folder or logging in.
 * Failed: claude has exited and the plain login shell took over, or the shell has exited too.
 */
export function classifySprite(
	paneDead: boolean,
	panePid: number,
	processes: ReadonlyArray<ProcessEntry>,
): SoloCrewSpriteState {
	if (paneDead) return 'failed';
	const claude = claudeProcess(panePid, processes);
	if (claude === undefined) {
		const shell = processes.find((entry) => entry.pid === panePid);
		return shell?.args.includes(`--channels plugin:${DISCORD_PLUGIN}`) ? 'waiting' : 'failed';
	}
	const children = new Map<number, Array<ProcessEntry>>();
	for (const entry of processes) children.set(entry.ppid, [...(children.get(entry.ppid) ?? []), entry]);
	const runners = descendants(claude.pid, children).filter((entry) => DISCORD_PLUGIN_RUNNER.test(entry.args));
	const serving = runners.some((runner) =>
		[runner, ...descendants(runner.pid, children)].some((entry) => PLUGIN_SERVER.test(entry.args)),
	);
	return serving ? 'running' : 'waiting';
}

/** fork: what an OpenAB agent's window script passes on (SoloCrewOpenAb's OPENAB_WINDOW_SCRIPT), and nothing else's. */
export const OPENAB_MARK = 'SOLOCREW_OPENAB="$SOLOCREW_OPENAB"';

/** fork: `openab`, SoloCrew's (WindowOwner.openab), running as the window shell's child, if it is. */
export function openAbProcess(
	panePid: number,
	processes: ReadonlyArray<ProcessEntry>,
	openab: string,
): ProcessEntry | undefined {
	return processes.find(
		(entry) => entry.ppid === panePid && (entry.args === openab || entry.args.startsWith(`${openab} `)),
	);
}

/**
 * fork: an OpenAB agent's window. Running while `openab`, SoloCrew's (WindowOwner.openab), runs as the window
 * shell's child, or while that shell is still on its way to it, running the OpenAB window script, which then
 * execs it. Failed once OpenAB has exited and the plain login shell took over, or the shell has exited too.
 * No waiting: OpenAB asks nothing in its window.
 */
export function classifyOpenAb(
	paneDead: boolean,
	panePid: number,
	processes: ReadonlyArray<ProcessEntry>,
	openab: string,
): SoloCrewSpriteState {
	if (paneDead) return 'failed';
	if (openAbProcess(panePid, processes, openab) !== undefined) return 'running';
	const shell = processes.find((entry) => entry.pid === panePid);
	return shell?.args.includes(OPENAB_MARK) === true ? 'running' : 'failed';
}

export function status(
	target: TmuxTarget,
	owner: WindowOwner,
	state: SoloCrewSpriteState,
	problem: SoloCrewProblem | null = null,
	lines: string | null = null,
	runningWithoutAsking: boolean | null = null,
): SoloCrewStatus {
	return {
		state,
		lastLines: lines,
		attachCommand: attachCommand(target, owner.target),
		problem,
		reason: null,
		runningWithoutAsking,
		loginCommand: null,
	};
}

export async function readStatus(
	toolchain: Toolchain,
	target: TmuxTarget,
	owner: WindowOwner,
	window?: SpriteWindow,
): Promise<SoloCrewStatus> {
	const found = window ?? (await spriteWindow(toolchain, target, owner));
	if (found.kind === 'foreign') return status(target, owner, 'stopped', 'window-taken');
	if (found.kind === 'none') return status(target, owner, 'stopped');
	const ps = await run('/bin/ps', ['-A', '-o', 'pid=,ppid=,args='], process.env, 10_000);
	const processes = parseProcessTable(ps.stdout);
	// fork: an OpenAB agent's window runs openab, never claude, and nothing there asks.
	const {openab} = owner;
	const state =
		openab === undefined
			? classifySprite(found.paneDead, found.panePid, processes)
			: classifyOpenAb(found.paneDead, found.panePid, processes, openab);
	const withoutAsking = found.paneDead || openab !== undefined ? null : runsWithoutAsking(found.panePid, processes);
	const attach = {attachCommand: attachCommand(target, found.id)};
	if (state === 'running') return {...status(target, owner, state, null, null, withoutAsking), ...attach};
	const capture = await tmux(toolchain, target, 'capture-pane', '-p', '-J', '-t', found.id, '-S', '-60');
	return {...status(target, owner, state, null, lastLines(capture.stdout), withoutAsking), ...attach};
}

export async function spriteStatus(target: TmuxTarget, owner: WindowOwner): Promise<SoloCrewStatus> {
	return readStatus(await recentToolchain(), target, owner);
}

let windowChanges: Promise<unknown> = Promise.resolve();

/**
 * Windows open and close one at a time. A stop runs beside another owner's start, and closing the
 * session's last window between that start's has-session and new-window would end the session
 * under it. ponytail: one lock for every owner, held for a few tmux calls; never around anything slow.
 */
export function changingWindows<T>(task: () => Promise<T>): Promise<T> {
	const next = windowChanges.then(task, task);
	windowChanges = next.catch(() => undefined);
	return next;
}

/**
 * Closes the owner's own window only; a foreign one with the same name stays. fork: with the `toolchain` of a
 * stop that probed the login shell already (stopOpenAb's), so it is probed once.
 */
export async function stopSprite(
	target: TmuxTarget,
	owner: WindowOwner,
	toolchain?: Toolchain,
): Promise<SoloCrewStatus> {
	const tools = toolchain ?? (await resolveToolchain());
	const window = await spriteWindow(tools, target, owner);
	if (window.kind === 'ours') await changingWindows(() => tmux(tools, target, 'kill-window', '-t', window.id));
	return readStatus(tools, target, owner);
}

/** Claude Code's settings for every session on the Mac, whatever the config (code.claude.com/docs/en/settings). */
export const MANAGED_SETTINGS = '/Library/Application Support/ClaudeCode/managed-settings.json';
/** A workspace's own settings, which Claude Code reads for its sessions there, relative to it. */
export const PROJECT_SETTINGS = ['.claude/settings.json', '.claude/settings.local.json'];
// What a settings file's `env` sets to make claude load plugins from folders it doesn't list as
// installed copies (code.claude.com/docs/en/env-vars): a Discord plugin there isn't patched, and would
// send the bot token to Discord. A moved plugin cache is listed, and patched where it is.
const PLUGIN_FOLDER_VARIABLES = ['CLAUDE_CODE_PLUGIN_SEED_DIR', 'CLAUDE_CODE_PLUGIN_DIRS'];

/**
 * The first of `names` a settings file's `env` sets, or null; one that isn't JSON counts when it names one,
 * as Claude Code can't be shown to leave it alone.
 */
function settingsEnvSets(text: string, names: ReadonlyArray<string>): string | null {
	let env: unknown;
	try {
		env = (JSON.parse(text) as {env?: unknown} | null)?.env;
	} catch {
		return names.find((name) => text.includes(name)) ?? null;
	}
	return typeof env === 'object' && env !== null ? (names.find((name) => name in env) ?? null) : null;
}

/** Whether a settings file's `env` sets other plugin folders; one that isn't JSON counts when it names one. */
export function settingsAddPluginFolders(text: string): boolean {
	return settingsEnvSets(text, PLUGIN_FOLDER_VARIABLES) !== null;
}

/** Why a config's sessions can't be started with a patched plugin for sure, if they can't. */
export function pluginFoldersProblem(settingsFile: string): string {
	return `${settingsFile} sets other folders Claude Code loads plugins from, so SoloCrew can’t make sure the Discord plugin it loads is patched`;
}

/**
 * The settings files whose `env` reaches `claudeConfig`'s sessions in `workspace`, with their text ('' for
 * one that isn't there or can't be read): the config's, the Mac's managed settings, the workspace's own, and
 * its checkout's when it is in one (a product's clone in workspace/, say), where Claude Code keeps the local
 * scope of the folders in it.
 */
async function settingsTexts(
	claudeConfig: string,
	workspace: string,
	managed: string,
): Promise<Array<{readonly path: string; readonly text: string}>> {
	const checkout = (await checkoutOf(workspace))?.root ?? workspace;
	const files = [
		path.join(claudeConfig, 'settings.json'),
		managed,
		...[...new Set([workspace, checkout])].flatMap((folder) => PROJECT_SETTINGS.map((file) => path.join(folder, file))),
	];
	return Promise.all(files.map(async (file) => ({path: file, text: await fs.readFile(file, 'utf8').catch(() => '')})));
}

/** The settings file that sets other plugin folders for `claudeConfig`'s sessions in `workspace`, or null. */
async function pluginFoldersSetting(claudeConfig: string, workspace: string, managed: string): Promise<string | null> {
	const files = await settingsTexts(claudeConfig, workspace, managed);
	return files.find((file) => settingsAddPluginFolders(file.text))?.path ?? null;
}

/** A settings file as Claude Code would read it: its text, or null for one that is there but can't be read. */
export interface SettingsText {
	readonly path: string;
	readonly text: string | null;
}

/**
 * The managed settings that keep an agent on another model provider from its channel, or null when they
 * allow it. With a key, which is how such an agent's claude authenticates (LM Studio's placeholder token
 * too), Claude Code allows channels unless managed settings are there, then only with `channelsEnabled:
 * true` (its channels docs, "Enterprise controls"); blocked, `--channels` is refused while the plugin's
 * server still runs, so the agent looks fine but no message arrives. A Claude account's agent there is
 * unaffected: Pro, Max and Ultra accounts skip that check. `files` are the managed settings file and then
 * each *.json in the managed-settings.d folder beside it, in name order, which Claude Code merges in that
 * order, a later one winning a key. An empty one counts as `{}`, as Claude Code counts it. One that isn't a
 * JSON object is named (Claude Code refuses to start on one), and so is one that can't be read, as what it
 * sets can't be told; else the last that sets `channelsEnabled`, else the managed settings file or,
 * without it, the folder.
 * ponytail: MDM profiles and server-managed settings aren't read; add them when someone runs SoloCrew on a
 * Mac that has them.
 */
export function channelsBlockedBy(managed: string, files: ReadonlyArray<SettingsText>): string | null {
	let decided: string | null = null;
	let enabled: unknown;
	for (const file of files) {
		let settings: unknown = null;
		try {
			settings = file.text === null ? null : JSON.parse(file.text || '{}');
		} catch {}
		if (!isPlainObject(settings)) return file.path;
		if (Object.hasOwn(settings, 'channelsEnabled')) {
			decided = file.path;
			enabled = settings.channelsEnabled;
		}
	}
	const [first] = files;
	if (first === undefined || enabled === true) return null;
	return decided ?? (first.path === managed ? managed : path.dirname(first.path));
}

/**
 * The managed settings file and the *.json in managed-settings.d beside it on this Mac, hidden ones left
 * out as Claude Code leaves them, in name order; a folder that is there but can't be listed counts as one
 * that can't be read.
 */
async function managedSettingsHere(managed: string): Promise<Array<SettingsText>> {
	const read = (file: string): Promise<SettingsText | null> =>
		fs.readFile(file, 'utf8').then(
			(text) => ({path: file, text}),
			(error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : {path: file, text: null}),
		);
	const folder = path.join(path.dirname(managed), 'managed-settings.d');
	const files = [await read(managed)];
	try {
		const names = (await fs.readdir(folder)).filter((name) => name.endsWith('.json') && !name.startsWith('.')).sort();
		for (const name of names) files.push(await read(path.join(folder, name)));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') files.push({path: folder, text: null});
	}
	return files.filter((file) => file !== null);
}

/** LM Studio's command-line tool on a Mac whose home is `homedir`; LM Studio puts it there. */
function lmStudioTool(homedir: string): Promise<string | null> {
	return findOnPath('lms', path.join(homedir, '.lmstudio', 'bin'));
}

/** What a start of an agent on a model provider knows of the Mac it runs on, here or on a device. */
interface ProviderFacts {
	/** This Mac, or the device's name, as a refusal names it. */
	readonly mac: string;
	readonly lmStudio: boolean;
	readonly channelsBlockedBy: string | null;
	/**
	 * The settings files claude reads for the agent there: those the plugin-folder check reads, and the managed
	 * settings' drop-ins, whose env outranks the window's as much.
	 */
	readonly settings: ReadonlyArray<SettingsText>;
}

/**
 * Why an agent on `provider` can't start there, or null when it can, and for one on its config's own
 * account: a problem kept as the agent's start problem as any other.
 */
export function providerRefusal(
	provider: string | null,
	model: SoloCrewAgentModel | null,
	facts: ProviderFacts,
): {readonly problem: SoloCrewProblem; readonly reason: string} | null {
	if (provider === null) return null;
	const known = soloCrewProvider(provider);
	// Never on the config's own account in its stead: the agent waits for a build that knows it.
	if (known === undefined) {
		return {
			problem: 'start-error',
			reason: `The agent’s model provider ${provider} isn’t one this version of SoloCrew knows`,
		};
	}
	// ponytail: every cloud provider is refused here until the key store hands it its key.
	if (known.keyName !== null) return {problem: 'provider-key-missing', reason: `The ${known.name} API key isn’t set`};
	if (!isLmStudioModel(model)) return {problem: 'start-error', reason: 'No LM Studio model is chosen for the agent'};
	if (!facts.lmStudio) return {problem: 'start-error', reason: `LM Studio isn’t installed on ${facts.mac}`};
	if (facts.channelsBlockedBy !== null) {
		return {
			problem: 'channels-blocked',
			reason: `${facts.channelsBlockedBy} turns channels off for an agent on another model provider; "channelsEnabled": true there would allow them`,
		};
	}
	for (const file of facts.settings) {
		// One that can't be read already blocks channels, above.
		const name = file.text === null ? null : settingsEnvSets(file.text, PROVIDER_ROUTING);
		if (name !== null) {
			return {
				problem: 'start-error',
				reason: `${file.path} sets ${name} in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			};
		}
	}
	return null;
}

// How long the form waits for LM Studio's list.
export const LMSTUDIO_LIST_MS = 15_000;

/**
 * The LLMs `lms ls --llm --json` listed, from what it printed: in its order, each with its key and name,
 * those LM Link shares from another machine left out (their deviceIdentifier names it; a local one's is
 * null), and any whose key a save wouldn't take. `code` null: it didn't answer in time.
 */
export function readLmStudioList(code: number | null, stdout: string, stderr: string): SoloCrewLmStudioModels {
	const failed = (reason: string) => ({installed: true, models: [], reason});
	if (code === null) return failed('LM Studio didn’t list its models in time');
	const said = (text: string) => text.trim().split('\n').at(-1)?.trim().slice(0, 300) ?? '';
	if (code !== 0) return failed(said(stderr) || said(stdout) || `lms ls failed (${code})`);
	let entries: unknown;
	try {
		entries = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
	} catch {}
	if (!Array.isArray(entries)) return failed('LM Studio’s list of models couldn’t be read');
	const models = entries.flatMap((entry: unknown) => {
		if (!isPlainObject(entry) || !isLmStudioModel(entry.modelKey) || entry.deviceIdentifier != null) return [];
		const name = entry.displayName;
		return [{key: entry.modelKey, name: typeof name === 'string' && name.trim() !== '' ? name : entry.modelKey}];
	});
	return {installed: true, models, reason: null};
}

/** The LLMs LM Studio has on this Mac, for an agent here; lms gets 15 seconds. */
export async function lmStudioModelsHere(homedir: string = os.homedir()): Promise<SoloCrewLmStudioModels> {
	const lms = await lmStudioTool(homedir);
	if (lms === null) return {installed: false, models: [], reason: null};
	const listed = await run(lms, ['ls', '--llm', '--json'], process.env, LMSTUDIO_LIST_MS);
	return readLmStudioList(listed.code, listed.stdout, listed.stderr);
}

/** A new config doesn't know the marketplace the plugin comes from, so it is added first. */
async function ensureMarketplace(claude: string, env: NodeJS.ProcessEnv, cwd: string): Promise<void> {
	const listed = await run(claude, ['plugin', 'marketplace', 'list', '--json'], env, 30_000, cwd);
	try {
		const marketplaces = JSON.parse(listed.stdout) as Array<{name?: unknown}>;
		if (marketplaces.some((marketplace) => marketplace.name === MARKETPLACE)) return;
	} catch {}
	const source = `anthropics/${MARKETPLACE}`;
	const added = await run(claude, ['plugin', 'marketplace', 'add', source], env, 180_000, cwd);
	if (added.code !== 0) logger.warn('Adding the plugin marketplace failed', {code: added.code});
}

async function ensurePatchedPlugin(
	claude: string,
	env: NodeJS.ProcessEnv,
	workspace: string,
): Promise<SoloCrewProblem | null> {
	// Turned on for the folder claude runs in only (local scope), so the config's other sessions don't
	// start it. In a checkout (a product's clone in workspace/, say; never the SoloCrew folder, whose
	// history is kept outside it), Claude Code keeps it in the checkout's .claude/settings.local.json,
	// which turns it on in every folder of the checkout.
	let plugin = await installedDiscordPlugin(claude, env, workspace);
	if (plugin === null || !plugin.enabled) {
		if (plugin === null) await ensureMarketplace(claude, env, workspace);
		const action = plugin === null ? 'install' : 'enable';
		const result = await run(claude, ['plugin', action, DISCORD_PLUGIN, '--scope', 'local'], env, 180_000, workspace);
		if (result.code !== 0) logger.warn('Turning on the Discord plugin failed', {action, code: result.code});
		plugin = await installedDiscordPlugin(claude, env, workspace);
		if (plugin === null || !plugin.enabled) return 'plugin-install-failed';
	}
	// Claude Code runs the copy it installed under plugins/cache/, so that is the one to patch. Each
	// copy claude may load is patched, or the start fails: an unpatched one sends the token to Discord.
	for (const installPath of new Set(plugin.installPaths)) {
		const file = path.join(installPath, 'server.ts');
		const source = await fs.readFile(file, 'utf8');
		const patch = patchDiscordPluginSource(source);
		if (patch.status === 'incompatible') {
			logger.warn('A Discord plugin copy claude may load can’t be patched', {version: path.basename(installPath)});
			return 'plugin-incompatible';
		}
		if (patch.permissionText === 'unsupported') {
			logger.warn('This Discord plugin version keeps permission requests in buttons the server drops');
		}
		if (patch.threadMetadata === 'unsupported') {
			logger.warn(
				'This Discord plugin version doesn’t say which thread a message is from, so a Forum agent can’t see post titles',
			);
		}
		if (patch.status === 'patched') {
			const mode = (await fs.stat(file)).mode & 0o777;
			await writeFileAtomically(file, patch.source, mode);
			const {permissionText, threadMetadata} = patch;
			logger.info('Patched the Discord plugin for SoloCrew', {permissionText, threadMetadata});
		}
	}
	return null;
}

/** Where Bun's latest release builds are downloaded from. */
export const BUN_DOWNLOADS = 'https://github.com/oven-sh/bun/releases/latest/download';

// Bun's macOS release builds, by Node's name for the chip.
const BUN_BUILDS: Readonly<Partial<Record<NodeJS.Architecture, string>>> = {
	arm64: 'bun-darwin-aarch64',
	x64: 'bun-darwin-x64',
};

/**
 * A bun for the Discord plugin, which Claude Code starts with it: the user's own on the login
 * shell's PATH, else SoloCrew's in its bin folder, downloaded from Bun's latest release when it is
 * missing or doesn't run (one copied from a Mac with another chip, say). Null when there is none.
 */
export async function ensureBun(toolchain: Toolchain, paths: SoloCrewPaths): Promise<string | null> {
	const system = await findOnPath('bun', toolchain.path);
	if (system !== null) return system;
	const own = path.join(paths.binDir, 'bun');
	if ((await run(own, ['--version'], process.env, 15_000)).code === 0) return own;
	const build = BUN_BUILDS[process.arch];
	if (build === undefined) return null;
	await fs.mkdir(paths.home, {recursive: true, mode: 0o700});
	await fs.mkdir(paths.binDir, {recursive: true, mode: 0o700});
	const scratch = await fs.mkdtemp(path.join(paths.home, 'bun-download-'));
	try {
		const archive = path.join(scratch, `${build}.zip`);
		const url = `${BUN_DOWNLOADS}/${build}.zip`;
		const download = await run(
			'/usr/bin/curl',
			['-fsSL', '--max-time', '120', '-o', archive, url],
			process.env,
			150_000,
		);
		if (download.code !== 0) {
			logger.warn('Downloading bun failed', {code: download.code});
			return null;
		}
		const unzip = await run('/usr/bin/unzip', ['-oqd', scratch, archive], process.env, 60_000);
		if (unzip.code !== 0) {
			logger.warn('Unpacking bun failed', {code: unzip.code});
			return null;
		}
		// The archive holds one folder named after it, with the bun executable inside.
		const unpacked = path.join(scratch, build, 'bun');
		await fs.chmod(unpacked, 0o755);
		const version = await run(unpacked, ['--version'], process.env, 15_000);
		if (version.code !== 0) {
			logger.warn('The downloaded bun does not run', {code: version.code});
			return null;
		}
		await fs.rename(unpacked, own);
		logger.info('Installed bun for the Discord plugin');
		return own;
	} catch (error) {
		logger.warn('Installing bun failed', {code: (error as NodeJS.ErrnoException).code});
		return null;
	} finally {
		await fs.rm(scratch, {recursive: true, force: true});
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

interface StateObjectFile {
	readonly exists: boolean;
	readonly target: string;
	readonly data: Record<string, unknown>;
	readonly mode: number;
}

async function readStateObjectFile(file: string): Promise<StateObjectFile | null> {
	let entryStats: Awaited<ReturnType<typeof fs.lstat>>;
	try {
		entryStats = await fs.lstat(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return {exists: false, target: file, data: {}, mode: 0o600};
		}
		logger.warn('Leaving the Claude state file untouched because it could not be inspected', {
			code: (error as NodeJS.ErrnoException).code,
		});
		return null;
	}
	let target = file;
	let mode = entryStats.mode & 0o777;
	if (entryStats.isSymbolicLink()) {
		try {
			target = await fs.realpath(file);
			const targetStats = await fs.stat(target);
			if (!targetStats.isFile()) {
				logger.warn('Leaving the Claude state file untouched because its symlink does not point to a regular file');
				return null;
			}
			mode = targetStats.mode & 0o777;
		} catch (error) {
			logger.warn('Leaving the Claude state file untouched because its symlink target could not be read', {
				code: (error as NodeJS.ErrnoException).code,
			});
			return null;
		}
	} else if (!entryStats.isFile()) {
		logger.warn('Leaving the Claude state file untouched because it is not a regular file');
		return null;
	}
	let raw: string;
	try {
		raw = await fs.readFile(target, 'utf8');
	} catch (error) {
		logger.warn('Leaving the Claude state file untouched because it could not be read', {
			code: (error as NodeJS.ErrnoException).code,
		});
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (isPlainObject(parsed)) return {exists: true, target, data: parsed, mode};
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
	}
	logger.warn('Leaving the Claude state file untouched because it is not a JSON object');
	return null;
}

/** Explicit chmod after open keeps an existing file's mode intact even under a restrictive umask. */
export async function writeModePreservingAtomically(
	target: string,
	contents: string,
	mode: number,
	canPublish?: () => Promise<boolean>,
): Promise<boolean> {
	const directory = path.dirname(target);
	const temporary = path.join(directory, `${path.basename(target)}.${randomBytes(8).toString('hex')}.tmp`);
	const handle: FileHandle = await fs.open(temporary, 'wx', 0o600);
	try {
		await handle.chmod(mode);
		await handle.writeFile(contents, 'utf8');
		await handle.sync();
	} catch (error) {
		await handle.close();
		await fs.rm(temporary, {force: true});
		throw error;
	}
	await handle.close();
	if (canPublish !== undefined && !(await canPublish())) {
		await fs.rm(temporary, {force: true});
		return false;
	}
	try {
		await renameWithRetry(temporary, target);
	} catch (error) {
		await fs.rm(temporary, {force: true});
		throw error;
	}
	await fsyncDirectory(directory);
	return true;
}

async function resolveRealPath(target: string): Promise<string> {
	try {
		return (await fs.realpath(target)).normalize('NFC');
	} catch {
		return path.resolve(target).normalize('NFC');
	}
}

/**
 * Matches Claude Code's state-file selection: when .config.json exists as a readable file and
 * .claude.json does not exist yet (and .config.json is non-empty or writable), .config.json wins;
 * when both exist, a non-empty exact-case .config.json wins over a non-empty .claude.json, and an
 * empty .claude.json still yields to a non-empty .config.json. Otherwise .claude.json wins.
 */
export async function resolveClaudeStateFile(claudeConfig: string, homedir: string): Promise<string> {
	const primary = isDefaultClaudeConfig(claudeConfig, homedir)
		? path.join(homedir, '.claude.json')
		: path.join(claudeConfig, '.claude.json');
	const legacy = path.join(claudeConfig, '.config.json');
	try {
		const legacyStats = await fs.stat(legacy);
		if (!legacyStats.isFile()) return primary;
		const writableOrNonEmpty = legacyStats.size > 0 || (legacyStats.mode & 0o222) !== 0;
		if (!writableOrNonEmpty) return primary;
		let primaryStats: Awaited<ReturnType<typeof fs.stat>> | undefined;
		try {
			primaryStats = await fs.stat(primary);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return legacy;
			if (legacyStats.size === 0) return legacy;
		}
		if (legacyStats.size > 0) {
			if (primaryStats !== undefined && (!primaryStats.isFile() || primaryStats.size === 0)) return legacy;
			const entries = await fs.readdir(claudeConfig);
			return entries.includes('.config.json') ? legacy : primary;
		}
	} catch {}
	return primary;
}

const STATE_LOCK_DELAYS_MS: ReadonlyArray<number> = [20, 40, 80, 160, 320, 640, 1000];
const STATE_LOCK_HEARTBEAT_MS = 2_500;

async function sameLockInode(lockDir: string, dev: number, ino: number): Promise<boolean> {
	try {
		const current = await fs.lstat(lockDir);
		return current.isDirectory() && current.dev === dev && current.ino === ino;
	} catch {
		return false;
	}
}

/**
 * Coordinates with Claude Code's own `<stateFile>.lock` directory lock (proper-lockfile): refreshes
 * mtime while held and verifies lock inode ownership before publishing or releasing.
 */
async function withClaudeStateLock(
	stateFile: string,
	action: (stillOwned: () => Promise<boolean>) => Promise<void>,
	delaysMs: ReadonlyArray<number> = STATE_LOCK_DELAYS_MS,
): Promise<boolean> {
	const lockDir = `${stateFile}.lock`;
	for (let attempt = 0; ; attempt += 1) {
		try {
			await fs.mkdir(lockDir, {mode: 0o700});
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
			const delay = delaysMs[attempt];
			if (delay === undefined) return false;
			await new Promise((resolve) => setTimeout(resolve, delay));
		}
	}
	const created = await fs.lstat(lockDir);
	let compromised = false;
	const stillOwned = async () => !compromised && (await sameLockInode(lockDir, created.dev, created.ino));
	const heartbeat = setInterval(() => {
		const now = new Date();
		void stillOwned()
			.then((owned) => (owned ? fs.utimes(lockDir, now, now) : undefined))
			.catch((error: NodeJS.ErrnoException) => {
				compromised = true;
				logger.warn('Refreshing the Claude state lock failed', {code: error.code});
			});
	}, STATE_LOCK_HEARTBEAT_MS);
	heartbeat.unref();
	try {
		await action(stillOwned);
		return true;
	} finally {
		clearInterval(heartbeat);
		if (await stillOwned()) await fs.rmdir(lockDir).catch(() => {});
	}
}

export function mergeClaudeStateData(
	data: Record<string, unknown>,
	trusted: ReadonlyArray<string>,
): Record<string, unknown> | 'unchanged' | 'invalid' {
	if (trusted.length === 0) {
		return data.hasCompletedOnboarding === true ? 'unchanged' : {...data, hasCompletedOnboarding: true};
	}
	let projects: Record<string, unknown> = {};
	if (Object.hasOwn(data, 'projects')) {
		if (!isPlainObject(data.projects)) {
			logger.warn('Leaving the Claude state file untouched because projects is not a JSON object');
			return 'invalid';
		}
		projects = data.projects;
	}
	const entries: Array<Record<string, unknown>> = [];
	for (const folder of trusted) {
		const entry = Object.hasOwn(projects, folder) ? projects[folder] : {};
		if (!isPlainObject(entry)) {
			logger.warn('Leaving the Claude state file untouched because the folder entry is not a JSON object');
			return 'invalid';
		}
		entries.push(entry);
	}
	if (data.hasCompletedOnboarding === true && entries.every((entry) => entry.hasTrustDialogAccepted === true)) {
		return 'unchanged';
	}
	const trust = trusted.map((folder, at) => [folder, {...entries[at], hasTrustDialogAccepted: true}]);
	return {...data, hasCompletedOnboarding: true, projects: {...projects, ...Object.fromEntries(trust)}};
}

/**
 * The folders whose trust Claude Code checks for a session in `realWorkspace`: the folder, and in a
 * repository its top (a linked worktree's main checkout), where Claude Code keys trust, as a product's
 * clone is for an agent whose folder is inside it. Never the home folder, which Claude Code never
 * trusts for good.
 */
export function trustedFolders(realWorkspace: string, repository: string | null, realHome: string): Array<string> {
	return [...new Set([realWorkspace, repository ?? realWorkspace])].filter((folder) => folder !== realHome);
}

/**
 * Marks onboarding complete and trusts the folder claude runs in and, in a repository, its top (except
 * the user's home directory itself, which Claude Code never trusts persistently) in the active Claude
 * state file.
 */
async function prepareClaudeStateFile(claudeConfig: string, workspace: string, homedir: string): Promise<void> {
	try {
		const [stateFile, realWorkspace, realHome] = await Promise.all([
			resolveClaudeStateFile(claudeConfig, homedir),
			resolveRealPath(workspace),
			resolveRealPath(homedir),
		]);
		const trusted = trustedFolders(realWorkspace, await repositoryOf(realWorkspace), realHome);
		const initial = await readStateObjectFile(stateFile);
		if (initial === null) return;
		if (initial.exists) {
			const precheck = mergeClaudeStateData(initial.data, trusted);
			if (precheck === 'unchanged' || precheck === 'invalid') return;
		}
		await fs.mkdir(path.dirname(stateFile), {recursive: true, mode: 0o700});
		const locked = await withClaudeStateLock(stateFile, async (stillOwned) => {
			const loaded = await readStateObjectFile(stateFile);
			if (loaded === null) return;
			const merged = mergeClaudeStateData(loaded.data, trusted);
			if (merged === 'unchanged' || merged === 'invalid') return;
			const published = await writeModePreservingAtomically(
				loaded.target,
				`${JSON.stringify(merged, null, 2)}\n`,
				loaded.mode,
				stillOwned,
			);
			if (!published) logger.warn('Leaving the Claude state file untouched because its lock was lost before writing');
		});
		if (!locked) logger.warn('Leaving the Claude state file untouched because another process holds its lock');
	} catch (error) {
		logger.warn('Preparing the Claude state file failed', {code: (error as NodeJS.ErrnoException).code});
	}
}

/**
 * Writes the `--settings` file in the launch's own state folder that accepts the
 * `--dangerously-skip-permissions` warning for this launch only, without touching the folder's
 * or the config's settings files.
 */
async function syncSpriteClaudeSettings(stateDir: string, skipPermissions: boolean): Promise<void> {
	const file = path.join(stateDir, CLAUDE_SETTINGS_FILE);
	if (!skipPermissions) {
		await fs.rm(file, {force: true});
		return;
	}
	await fs.mkdir(stateDir, {recursive: true, mode: 0o700});
	await writeFileAtomically(file, CLAUDE_SETTINGS_TEXT, 0o600);
}

export interface SpriteStart {
	readonly claudeConfig: string;
	/**
	 * Where claude runs: the SoloCrew folder for the Steward, the main folder for an agent. '' for a
	 * Steward on a device, which runs in that device's SoloCrew folder (startOnDevice).
	 */
	readonly workspace: string;
	/** Passed to claude with --add-dir; the Steward has none. */
	readonly extraFolders: ReadonlyArray<string>;
	/** The plugin's state folder: data/steward/, or the agent's own. */
	readonly stateDir: string;
	readonly paths: SoloCrewPaths;
	readonly token: string;
	readonly apiUrl: string;
	readonly ownerId: string;
	readonly channelId: string;
	readonly skipPermissions: boolean;
	/**
	 * The agent's model provider, model, effort and chat-mode instructions: null, null, null and '' for this
	 * Mac's Steward, and null, null, null and its own instructions for a Steward on a device.
	 */
	readonly provider: string | null;
	readonly model: SoloCrewAgentModel | null;
	readonly effort: SoloCrewEffort | null;
	readonly instructions: string;
	readonly homedir?: string;
	/** The Mac's managed settings file; tests point it elsewhere. */
	readonly managedSettings?: string;
	/**
	 * fork: writes the config's instructions and skills into it (SoloCrewConfigs) when the app manages it,
	 * right before Claude's state file is prepared, here or on the device.
	 */
	readonly applyConfig?: () => Promise<void>;
	/** fork: the keys the start hands claude as environment variables (SoloCrewKeys); none when absent. */
	readonly keys?: ReadonlyArray<KeyPair>;
	/**
	 * fork: on a device, once the start's checks there pass and before its window opens: copies there the keys
	 * it lacks from this Mac (SoloCrewRemote's copyKeysTo).
	 */
	readonly copyKeys?: () => Promise<void>;
}

/** Runs a start's applyConfig; one that fails is only logged, as the agent starts with what its config has. */
export async function applyConfigFirst(start: Pick<SpriteStart, 'applyConfig'>): Promise<void> {
	await start.applyConfig?.().catch((error: unknown) =>
		logger.warn('Could not write the config’s instructions and skills before a start', {
			error: errorMessage(error),
		}),
	);
}

export async function startSprite(target: TmuxTarget, start: SpriteStart, owner: WindowOwner): Promise<SoloCrewStatus> {
	const homedir = start.homedir ?? os.homedir();
	const managed = start.managedSettings ?? MANAGED_SETTINGS;
	const toolchain = await resolveToolchain();
	const claude = toolchain.tools.claude;
	if (claude === null || TOOLS.some((tool) => toolchain.tools[tool] === null)) {
		return status(target, owner, 'failed', 'missing-tools');
	}
	const window = await spriteWindow(toolchain, target, owner);
	if (window.kind === 'foreign') return status(target, owner, 'failed', 'window-taken');
	const current = await readStatus(toolchain, target, owner, window);
	if (current.state === 'running' || current.state === 'waiting') return current;
	const env = toolEnvironment(toolchain, start.claudeConfig, start.paths.binDir, homedir);
	// An agent on a model provider too: in a config that isn't signed in to claude.ai, Claude Code ignores
	// --channels whatever key is set.
	if (!(await claudeAuth(claude, env)).loggedIn) {
		const notLoggedIn = status(target, owner, 'failed', 'not-logged-in');
		return {...notLoggedIn, loginCommand: loginCommand(start.claudeConfig, homedir)};
	}
	// fork: what an agent on a model provider can't start without, here before bun and the plugin.
	if (start.provider !== null) {
		const managedFiles = await managedSettingsHere(managed);
		const refused = providerRefusal(start.provider, start.model, {
			mac: 'This Mac',
			lmStudio: (await lmStudioTool(homedir)) !== null,
			channelsBlockedBy: channelsBlockedBy(managed, managedFiles),
			settings: [...(await settingsTexts(start.claudeConfig, start.workspace, managed)), ...managedFiles],
		});
		if (refused !== null) return {...status(target, owner, 'failed', refused.problem), reason: refused.reason};
	}
	if ((await ensureBun(toolchain, start.paths)) === null) return status(target, owner, 'failed', 'bun-install-failed');
	// The Steward's folder is made when missing. An agent's main folder was there when its start
	// began, and one made again here would be empty, so it has to still be there.
	if (owner.option === OWNER_OPTION) await fs.mkdir(start.workspace, {recursive: true});
	else if (!(await isDirectory(start.workspace))) throw new Error(`The main folder ${start.workspace} isn’t there`);
	const pluginFolders = await pluginFoldersSetting(start.claudeConfig, start.workspace, managed);
	if (pluginFolders !== null) throw new Error(pluginFoldersProblem(pluginFolders));
	const problem = await ensurePatchedPlugin(claude, env, start.workspace);
	if (problem !== null) return status(target, owner, 'failed', problem);
	await applyConfigFirst(start);
	await prepareClaudeStateFile(start.claudeConfig, start.workspace, homedir);
	await writeSpriteEnv(start.stateDir, start.token, start.apiUrl);
	await writeSpriteAccess(start.stateDir, start.ownerId, start.channelId);
	await syncSpriteClaudeSettings(start.stateDir, start.skipPermissions);
	const keys = start.keys ?? [];
	// fork: a key this Mac doesn't hold: the agent starts without it, and the log says which, by name.
	const held = await keysOnHere(
		start.paths,
		keys.map((pair) => pair.key),
	);
	const missing = held.flatMap(({key, state}) => (state === 'missing' ? [key] : []));
	if (missing.length > 0) logger.warn('Starting without keys this Mac doesn’t hold', {keys: missing});
	if (window.kind === 'ours') await tmux(toolchain, target, 'kill-window', '-t', window.id);
	const launch: SpriteLaunch = {
		shell: toolchain.shell,
		window: owner.name,
		claudeConfig: start.claudeConfig,
		stateDir: start.stateDir,
		binDir: start.paths.binDir,
		workspace: start.workspace,
		extraFolders: start.extraFolders,
		skipPermissions: start.skipPermissions,
		provider: start.provider,
		model: start.model,
		effort: start.effort,
		instructions: start.instructions,
		keyDir: start.paths.keysDir,
		keys,
	};
	const opened = await changingWindows(async () => {
		const session = await tmux(toolchain, target, 'has-session', '-t', `=${target.session}`);
		return tmux(toolchain, target, ...spriteWindowArgs(target, launch, session.code === 0, homedir));
	});
	const id = opened.stdout.trim();
	if (opened.code !== 0 || !/^@\d+$/.test(id)) {
		logger.warn('Opening the Sprite window failed', {code: opened.code});
		return status(target, owner, 'failed', 'tmux-failed', lastLines(opened.stderr));
	}
	await tmux(toolchain, target, 'set-option', '-w', '-t', id, owner.option, owner.value);
	// If even the login shell exits, keep the pane so its last lines can still be read.
	await tmux(toolchain, target, 'set-option', '-w', '-t', id, 'remain-on-exit', 'on');
	return readStatus(toolchain, target, owner);
}
