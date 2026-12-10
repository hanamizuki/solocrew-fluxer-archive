// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: agents on a paired device, and its Steward, which runs there as one. Only this Mac runs
// SoloCrew: everything on the device happens over its key-only SSH login (SoloCrewDevices) as a fixed
// /bin/sh script. The device's login shell only ever parses DEVICE_SHELL, which holds no value; the
// script comes on ssh's standard input, its values first, as `set -- '<value>' …`, each in single
// quotes for /bin/sh, so no login shell (zsh, bash, fish, csh) reads any of them, whatever they hold.
// An agent there runs as it would here, from the same window script and values (SoloCrewSprite), in a
// tmux server of its own (`tmux -L solocrew`), started over SSH or by a LaunchAgent with
// SessionCreate: both see the login keychain locked, as the SSH session the config was signed in from
// did, so Claude Code reads and renews that sign-in in the config's .credentials.json. In a session
// with the keychain open it would move the sign-in into the keychain at its first renewal, where SSH,
// and this Mac's checks, no longer find it.

import {createChildLogger} from '@electron/common/Logger';
import {
	type DeviceOutput,
	type DeviceTools,
	DONE,
	deviceKey,
	MAX_REASON_LENGTH,
	NO_ANSWER,
	NOT_RUN,
	outOfReach,
	runOnDevice,
	sshArgs,
} from '@electron/main/SoloCrewDevices';
import {GIT_RULES, GIT_SETTING} from '@electron/main/SoloCrewGit';
import {
	FOLDER_LIMITS,
	isAbsolutePathValue,
	type SoloCrewPaths,
	spriteAccessText,
	spriteEnvText,
} from '@electron/main/SoloCrewHome';
import {readKeyHere} from '@electron/main/SoloCrewKeys';
import {GROK_CONFIG, PLATFORMS} from '@electron/main/SoloCrewPlatforms';
import {BOT_TOKEN_MARKER, FLUXER_ENDPOINT_MARKER, patchDiscordPluginSource} from '@electron/main/SoloCrewPluginPatch';
import {
	AGENT_OPTION,
	accountEnvironment,
	applyConfigFirst,
	BUN_DOWNLOADS,
	CLAUDE_SETTINGS_TEXT,
	channelsBlockedBy,
	classifySprite,
	DISCORD_PLUGIN,
	discordPluginEntries,
	findSpriteWindow,
	HOMEBREW_FOLDERS,
	isDefaultClaudeConfig,
	LMSTUDIO_LIST_MS,
	lastLines,
	MANAGED_SETTINGS,
	mergeClaudeStateData,
	PANE_FORMAT,
	PROBE_SCRIPT,
	PROJECT_SETTINGS,
	parseProcessTable,
	pluginFoldersProblem,
	providerRefusal,
	readAuthStatus,
	readLmStudioList,
	run,
	runsWithoutAsking,
	type SettingsText,
	type SpriteStart,
	settingsAddPluginFolders,
	TOOLS,
	tmuxArgument,
	tmuxTarget,
	trustedFolders,
	type WindowOwner,
	windowArgs,
} from '@electron/main/SoloCrewSprite';
import {
	outOfReachError,
	type SoloCrewCheck,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSleep,
	type SoloCrewDeviceTool,
	type SoloCrewFolders,
	type SoloCrewGit,
	type SoloCrewHomebrewInstall,
	type SoloCrewKeepAwake,
	type SoloCrewKeyChange,
	type SoloCrewKeysOn,
	type SoloCrewLmStudioModels,
	type SoloCrewNewConfig,
	type SoloCrewOutOfReach,
	type SoloCrewPlatform,
	type SoloCrewProblem,
	type SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const logger = createChildLogger('SoloCrewRemote');

/**
 * The one line the device's login shell parses: /bin/sh, reading the script from standard input, with
 * nothing from the account's environment but what names the account and its shell. A function bash
 * exports, GREP_OPTIONS or the like never reach the scripts (see SoloCrewDevices' deviceCommand).
 */
export const DEVICE_SHELL = '/usr/bin/env -i HOME="$HOME" SHELL="$SHELL" USER="$USER" LOGNAME="$LOGNAME" /bin/sh -s';
/** The LaunchAgent that starts a device's agents again at login. */
export const LAUNCH_AGENT = 'tw.hanamizuki.solocrew.agents';
const MARK = '@@solocrew:';
// The app's HOMEBREW_TIMEOUT_DESCRIPTOR and SoloCrewHomebrewInstall's doc say 30 minutes: change them with `homebrew`.
const TIMEOUTS = {quick: 30_000, windows: 60_000, start: 600_000, install: 900_000, homebrew: 1_800_000} as const;
// The Claude state file of a busy ~/.claude runs to megabytes, and comes base64-encoded.
const MAX_OUTPUT = 64 * 1024 * 1024;
// How long a change of a device's windows waits for another one to end.
const WINDOW_LOCK_SECONDS = 15;
// The most of a device's folder list read back: a few hundred thousand paths.
const FOLDER_LISTING_BYTES = 16 * 1024 * 1024;

/** A value as /bin/sh reads it back exactly: in single quotes, a ' closed, escaped and opened again. */
export function shellWord(value: string): string {
	// /bin/sh can't hold a NUL; nothing the app sends has one.
	if (value.includes('\0')) throw new Error('A value for the device has a NUL character');
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Every change of a device's agent windows, made while holding ~/.solocrew/.windows-lock (lockf's lock
 * ends with its process), so this Mac's starts and stops, another Mac's and the login script never
 * open two windows for one agent, nor close one another has just opened. $1 says which: `replace`
 * opens the agent's window in place of any it has, then writes its entry ($3) on the list the login
 * script starts; `close` takes the entry away and closes its windows; `keep`, the login script's,
 * reads the entry inside the lock, so a start or stop meanwhile is never undone, and opens the window
 * unless the agent has one. The window values follow: tmux, socket, session, agent, window, config,
 * then tmux's arguments. Prints the new window's ID. The tmux server it starts, and every window in
 * it, gets the usual umask, as this Mac's agents have from launchd. No ' in it: the login script holds
 * it in single quotes.
 */
export const WINDOWS = `mode=$1 entry=$2 extra=$3; shift 3
umask 022
if [ "$mode" = keep ]; then
	[ -f "$entry" ] || exit 0
	set --; . "$entry"
fi
tmux=$1 socket=$2 session=$3 agent=$4 window=$5; shift 6
t() { "$tmux" -u -L "$socket" "$@"; }
ids=$(t list-windows -t "=$session:" -F "#{window_id} #{${AGENT_OPTION}}" 2>/dev/null | while read -r id who; do [ "$who" = "$agent" ] && echo "$id"; done)
case $mode in
	keep) [ -z "$ids" ] || exit 0 ;;
	close) rm -f "$entry" "$entry.new" "$entry.held" || { echo "Couldn’t take the agent off the list started at login" >&2; exit 5; } ;;
esac
for id in $ids; do t kill-window -t "$id"; done
[ "$mode" = close ] && exit 0
if t has-session -t "=$session" 2>/dev/null; then id=$(t new-window -d -t "=$session:" -n "$window" "$@")
else id=$(t new-session -d -s "$session" -n "$window" "$@"); fi
case $id in @[0-9]*) ;; *) exit 4 ;; esac
t set-option -w -t "$id" ${AGENT_OPTION} "$agent"
t set-option -w -t "$id" remain-on-exit on
if [ "$mode" = replace ]; then printf "%s" "$extra" > "$entry.new" && chmod 600 "$entry.new" && mv -f "$entry.new" "$entry" || echo autostart-failed >&2; fi
echo "$id"`;

// The lock every change of a device's windows and login list holds, and the window change under it;
// the login script runs the same line.
const CHANGE_LOCK = `/usr/bin/lockf -k -t ${WINDOW_LOCK_SECONDS} "$HOME/.solocrew/.windows-lock"`;
const CHANGE_WINDOWS = `${CHANGE_LOCK} /bin/sh -c "$windows" solocrew`;

// Shared by the scripts and the login script: where Claude Code keeps the local settings of the folder
// $1 (absolute), as it finds it from that folder's real path: the nearest folder at or above it with a
// .git in it, a folder or a linked worktree's file; outside one, the folder itself. Printed as a real
// path, as /bin/pwd spells it on disk (the shell's own pwd keeps the spelling it was given). Each step up
// cuts the last name off, / last (as ''), without starting a program.
// ponytail: a linked worktree counts as a checkout of its own here, where this Mac counts its main
// checkout as Claude Code does: a worktree's folder gets a plugin copy of its own.
const CHECKOUT = `checkout() (
	s=$(cd -P "$1" 2>/dev/null && /bin/pwd -P) || s=$1
	c=$s
	until [ -d "$c/.git" ] || [ -f "$c/.git" ]; do
		case $c in */*) c=${'$'}{c%/*} ;; *) printf '%s' "$s"; exit ;; esac
	done
	cd -P "${'$'}{c:-/}" 2>/dev/null && /bin/pwd -P
)`;

// Shared by the scripts and the login script: where Claude Code keys the trust of a folder in the
// checkout $1 (as checkout prints it): for a linked worktree whose gitdir leads back to it, its main
// checkout (the folder its common .git is in), else $1, as this Mac's start finds it.
const MAIN_OF = `main_of() (
	w=$(sed -n 's/^gitdir: *//p' "$1/.git" 2>/dev/null) && [ -n "$w" ] || { printf '%s' "$1"; exit; }
	case $w in /*) ;; *) w="$1/$w" ;; esac
	b=$(cat "$w/gitdir" 2>/dev/null) && c=$(cat "$w/commondir" 2>/dev/null) || { printf '%s' "$1"; exit; }
	case $b in /*) ;; *) b="$w/$b" ;; esac
	case $c in /*) ;; *) c="$w/$c" ;; esac
	[ "$b" -ef "$1/.git" ] && c=$(cd -P "$c" 2>/dev/null && /bin/pwd -P) || { printf '%s' "$1"; exit; }
	case $c in */.git) c=${'$'}{c%/.git} ;; esac
	printf '%s' "$c"
)`;

// The settings files of the folders given (shell words) that claude reads there: each one's own.
const projectSettingsIn = (...folders: ReadonlyArray<string>) =>
	folders.flatMap((folder) => PROJECT_SETTINGS.map((file) => `"${folder}/${file}"`)).join(' ');

// Shared by every script. `say` prints a value, `section` starts a block of output (claude's JSON is
// pretty-printed, so none of its lines is a mark), `finish` says the script ran to its end. Tools are
// looked for on the login shell's PATH, probed as this Mac probes its own, then in Homebrew's folders
// and those Claude Code's installer and SoloCrew put tools in.
const PRELUDE = String.raw`PATH=/usr/bin:/bin:/usr/sbin:/sbin; export PATH
umask 077
tab=$(printf '\t')
windows='${WINDOWS}'
section() { printf '\n${MARK}%s\n' "$1"; }
say() { printf '%s=%s\n' "$1" "$2"; }
finish() { echo; echo ${DONE}; exit 0; }
tools_path() {
	p=$("${'$'}{SHELL:-/bin/zsh}" -l -i -c "$probe" </dev/null 2>/dev/null | sed -n 's/^__solocrew_path__//p' | tail -n 1)
	printf '%s' "${'$'}{p:+$p:}$brew_dirs:$HOME/.local/bin:$HOME/.solocrew/bin"
}
find_tool() {
	(IFS=:; set -f; for d in $search; do case $d in /*) if [ -f "$d/$1" ] && [ -x "$d/$1" ]; then printf '%s' "$d/$1"; exit 0; fi ;; esac; done; exit 1)
}
# git as this Mac looks for its own (SoloCrewGit's findGit): /usr/bin/git while Apple's Command Line Tools,
# or Xcode, are there with a git in them, as $xcode_select says, else the first other git in the tool
# folders (looked for only then), never /usr/bin/git by another name or a link to it. /usr/bin/git is
# never run without them: it opens Apple's installer on that Mac's screen instead.
find_git() (
	x=$("$xcode_select" -p 2>/dev/null) && [ -f "$x/usr/bin/git" ] && [ -x "$x/usr/bin/git" ] && { printf /usr/bin/git; exit 0; }
	[ -n "$search" ] || search=$(tools_path)
	IFS=:; set -f
	for d in $search; do
		case $d in /*) if [ -f "$d/git" ] && [ -x "$d/git" ] && ! [ "$d/git" -ef /usr/bin/git ]; then printf '%s' "$d/git"; exit 0; fi ;; esac
	done
	exit 1
)
# git without the account's own git settings (a template, hooks, another object or ref format). Only for
# the one command, never exported: the tmux server a start opens, and the agents in it, keep them.
plain_git() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 "$@"; }
${CHECKOUT}
${MAIN_OF}
# Whether git reads ~/.solocrew/workspace.git ($repo_x) as the history of ~/SoloCrew: its work tree, from
# its core.worktree, the same folder whatever its spelling. Run from ~/.solocrew, so one without a
# core.worktree names no SoloCrew folder.
repo_mine() { repo_t=$(plain_git "$repo_g" -C "$HOME/.solocrew" --git-dir="$repo_x" rev-parse --show-toplevel 2>/dev/null) && [ -n "$repo_t" ] && [ "$repo_t" -ef "$repo_d" ]; }
# ~/SoloCrew's history, kept outside it in ~/.solocrew/workspace.git with ~/SoloCrew as its work tree, so
# nothing in the folder is a git repository (Claude Code keys memory, approvals and trust on one). Made
# unless git reads the one there as ~/SoloCrew's, in a folder of its own inside ~/.solocrew: one git init
# from a template whose config turns on core.untrackedCache (and core.fsmonitor, on a git whose daemon
# has its macOS fixes, as SoloCrewGit's fsmonitorDaemon says) and whose info/exclude holds the rules
# ($rules), with ~/SoloCrew as its work tree, then main as its branch; then, while nothing is at
# ~/.solocrew/workspace.git, moved there by one rename, so it is there whole or not at all. So a history
# there never lacks the rules, one someone else made meanwhile is never touched, and a try cut short
# leaves nothing in ~/SoloCrew. No .gitignore and no commit: the device's history starts when it joins
# the shared one, which brings the tracked .gitignore. A ~/SoloCrew with a .git of its own is a
# repository someone made, and gets none, also when one appears while the history is made; nor does
# ~/.solocrew, the home folder or a folder holding either, by identity (-ef, up the parents of each by
# ..). Something else at ~/.solocrew/workspace.git is left as it is, and said. First
# of all, a login script there that isn't this build's ($boot) is replaced, whatever the history; none is
# made while that fails.
# Sets git_state (repository, missing or failed) and git_reason; its other variables start with repo_.
repository() {
	git_state=failed git_reason= repo_b=
	repo_d="$HOME/SoloCrew"
	repo_x="$HOME/.solocrew/workspace.git"
	mkdir -p "$repo_d" "$HOME/.solocrew" 2>/dev/null
	repo_l="$HOME/.solocrew/start-agents.sh"
	[ -z "$boot" ] || [ ! -f "$repo_l" ] || printf '%s' "$boot" | cmp -s - "$repo_l" || put "$repo_l" 700 "$boot" || repo_b=1
	repo_g=$(find_git) || { git_state=missing; return 0; }
	# Its real path, read once: what every check below and git init take, so a link that leads elsewhere
	# meanwhile is found before the history is moved in.
	repo_r=$(cd -P "$repo_d" 2>/dev/null && /bin/pwd -P) && [ -d "$repo_r" ] || { git_reason="$repo_d isn’t a folder"; return 0; }
	repo_s="$repo_d is a git repository itself (it has a .git), so SoloCrew can’t keep its history while that’s there"
	if [ -e "$repo_r/.git" ] || [ -L "$repo_r/.git" ]; then
		git_reason=$repo_s; return 0
	fi
	repo_mine && { git_state=repository; return 0; }
	if [ -e "$repo_x" ] || [ -L "$repo_x" ]; then
		git_reason="$repo_x is there, but git doesn’t read it as the history of $repo_d"; return 0
	fi
	# Each walked on its own: a ~/.solocrew that is a link has the parents of where it leads.
	for repo_h in "$HOME" "$HOME/.solocrew"; do
		for repo_n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
			[ "$repo_r" -ef "$repo_h" ] && { git_reason="$repo_d is, or holds, the home folder or ~/.solocrew, where SoloCrew keeps its history"; return 0; }
			[ "$repo_h/.." -ef "$repo_h" ] && break
			repo_h="$repo_h/.."
		done
	done
	# Nor a folder inside ~/.solocrew (through a link), where SoloCrew's own files are.
	repo_o=$(cd -P "$HOME/.solocrew" 2>/dev/null && /bin/pwd -P) || repo_o=
	case $repo_r/ in "${'$'}{repo_o:-/nowhere}"/*) git_reason="$repo_d is inside ~/.solocrew, where SoloCrew keeps its history"; return 0 ;; esac
	[ -z "$repo_b" ] || { git_reason='Couldn’t update the script that starts agents at login'; return 0; }
	repo_f= repo_c=
	case $(plain_git "$repo_g" version --build-options 2>/dev/null) in
		'git version 2.'4[89]*fsmonitor--daemon* | 'git version 2.'[5-9][0-9]*fsmonitor--daemon* | 'git version '[3-9]*fsmonitor--daemon*) repo_f=1 ;;
	esac
	repo_w=$(mktemp -d "$HOME/.solocrew/.workspace-git-XXXXXX") || { git_reason='Couldn’t make a temporary folder'; return 0; }
	if mkdir "$repo_w/t" "$repo_w/t/info" && printf '%s' "$rules" > "$repo_w/t/info/exclude" &&
		{ printf '[core]\n\tuntrackedCache = true\n'; [ -z "$repo_f" ] || printf '\tfsmonitor = true\n'; } > "$repo_w/t/config"; then
		# On main by symbolic-ref, which any git knows, rather than init's --initial-branch (2.28).
		git_reason=$({ plain_git "$repo_g" -c init.defaultObjectFormat=sha1 -c init.defaultRefFormat=files --git-dir="$repo_w/workspace.git" --work-tree="$repo_r" init -q --template="$repo_w/t" &&
			plain_git "$repo_g" --git-dir="$repo_w/workspace.git" symbolic-ref HEAD refs/heads/main; } 2>&1 >/dev/null) &&
			if [ -e "$repo_x" ] || [ -L "$repo_x" ]; then
				repo_c=1
			elif [ -e "$repo_r/.git" ] || [ -L "$repo_r/.git" ]; then
				git_reason=$repo_s
			elif ! [ "$repo_d" -ef "$repo_r" ]; then
				git_reason="$repo_d changed while SoloCrew was starting its history; check again"
			elif git_reason=$(mv "$repo_w/workspace.git" "$repo_x" 2>&1); then
				# A history another run moved in a moment after the test took this one inside it, as mv does
				# with a folder: this one comes back out, and that one stays.
				if [ -d "$repo_x/workspace.git" ] && ! [ -e "$repo_w/workspace.git" ]; then
					mv "$repo_x/workspace.git" "$repo_w/workspace.git" 2>/dev/null; repo_c=1
				else
					git_state=repository git_reason=
				fi
			fi
	fi
	# Another run (pairing's, the Devices tab's, a start's) made it a moment before.
	[ -z "$repo_c" ] || ! repo_mine || git_state=repository
	[ -z "$repo_c" ] || [ "$git_state" = repository ] || git_reason="$repo_x is there, but git doesn’t read it as the history of $repo_d"
	git_reason=$(printf '%s\n' "$git_reason" | tail -n 1)
	rm -rf -- "${'$'}{repo_w:?}"
}
# claude writes into a pipe of its own: it leaves its standard output non-blocking when it ends, and the
# script's is shared with every command after it, so a later base64 (the state file, a plugin copy) would
# stop short once ssh falls behind, and say nothing. Its status is cat's; no caller reads claude's.
claude_run() {
	if [ "$config" = "$HOME/.claude" ]; then PATH=$search "$claude" "$@"; else PATH=$search CLAUDE_CONFIG_DIR=$config "$claude" "$@"; fi | cat
}
inside() {
	r=$(cd -P "$root" 2>/dev/null && pwd -P) || return 1
	f=$(cd -P "$1" 2>/dev/null && pwd -P) || return 1
	# One whose real path a save would refuse (a control character in it) isn't one.
	case $f in *[[:cntrl:]]*) return 1 ;; esac
	case $f in "$r"/?*) kept="$root/${'$'}{f#"$r"/}"; return 0 ;; esac
	return 1
}
# Removes the $2 deepest folders of $1, the deepest first, each while it is empty (rmdir), skipping one
# already gone: only ever the folders a CREATE_FOLDER made.
take_back() {
	tb=$1 k=$2
	while [ "$k" -gt 0 ]; do
		if [ -d "$tb" ]; then rmdir "$tb" 2>/dev/null || return 0; fi
		tb=${'$'}{tb%/*}; k=$((k - 1))
	done
}
status_sections() {
	l=$("$tmux" -u -L "$socket" list-panes -s -t "=$session:" -F "$format" 2>/dev/null)
	section panes; [ -n "$l" ] && printf '%s\n' "$l"
	# ps and the last lines only for a window of the agent's: polling one without a window reads nothing more.
	case $l in *",$agent$tab"*) ;; *) return 0 ;; esac
	section ps; /bin/ps -A -o pid=,ppid=,args=
	section capture
	printf '%s\n' "$l" | while IFS= read -r line; do
		case $line in *",$agent$tab"*) "$tmux" -u -L "$socket" capture-pane -p -J -t "${'$'}{line%%"$tab"*}" -S -60 2>/dev/null | /usr/bin/base64; break ;; esac
	done
}
change_windows() {
	mkdir -p "$HOME/.solocrew/autostart" && ${CHANGE_WINDOWS} "$@"
}
# Writes $3 as $1, mode $2: into a temporary file beside it, then moved over it. mv moves a file into a
# folder at its target, so a folder at $1 fails the write rather than put saying it wrote $1, and -h has a
# link there to a folder replaced.
put() {
	[ -L "$1" ] || [ ! -d "$1" ] || return 1
	t=$(mktemp "$1.XXXXXX") || return 1
	printf '%s' "$3" > "$t" && chmod "$2" "$t" && mv -fh "$t" "$1" && return 0
	rm -f "$t"; return 1
}
copy_lines() {
	for c in "$@"; do
		[ -f "$c" ] || continue
		printf '%s\t%s\t%s\t' "$(stat -L -f %Lp "$c")" "$(cksum < "$c")" "$c"; /usr/bin/base64 < "$c"
	done
}
copies() { section copies; copy_lines "$config"/plugins/cache/claude-plugins-official/discord/*/server.ts; }
# The managed settings file $1 and each *.json in the managed-settings.d folder beside it (hidden ones left
# out, in name order), for this Mac to merge as Claude Code does (SoloCrewSprite's channelsBlockedBy): each on
# a line of its own, file, its path and its text, or unreadable and its path, in base64; the folder as
# unreadable when it is there but can't be listed. What isn't there isn't said.
managed_settings() {
	section managed
	ms_d="${'$'}{1%/*}/managed-settings.d"
	[ -e "$1" ] && managed_file "$1"
	if [ -d "$ms_d" ] && ls "$ms_d" >/dev/null 2>&1; then
		for ms_f in "$ms_d"/*.json; do [ -e "$ms_f" ] && managed_file "$ms_f"; done
	elif [ -e "$ms_d" ]; then
		printf 'unreadable\t%s\n' "$(printf '%s' "$ms_d" | /usr/bin/base64)"
	fi
}
managed_file() {
	ms_n=$(printf '%s' "$1" | /usr/bin/base64)
	if [ -f "$1" ] && ms_t=$(/usr/bin/base64 2>/dev/null < "$1"); then printf 'file\t%s\t%s\n' "$ms_n" "$ms_t"
	else printf 'unreadable\t%s\n' "$ms_n"; fi
}
# Whether LM Studio is there: its lms is an executable file, looked at and never run.
lmstudio() { [ -f "$HOME/.lmstudio/bin/lms" ] && [ -x "$HOME/.lmstudio/bin/lms" ]; }
state_path() {
	if [ "$config" = "$HOME/.claude" ]; then state="$HOME/.claude.json"; else state="$config/.claude.json"; fi
	# A legacy .config.json in the config folder that Claude Code still uses, picked as this Mac's start
	# picks it (SoloCrewSprite's resolveClaudeStateFile): one with something in it, or with a write bit,
	# while the other is missing; one with something in it while the other is empty or not a file, or
	# while the folder lists it by that exact name.
	l="$config/.config.json"
	if [ -f "$l" ]; then
		p=$(stat -L -f %Lp "$l"); p=${'$'}{p#${'$'}{p%???}}
		if [ -s "$l" ] || case $p in *[2367]*) true ;; *) false ;; esac; then
			if [ ! -e "$state" ]; then state=$l
			elif [ -s "$l" ] && { [ ! -f "$state" ] || [ ! -s "$state" ] || ls -a "$config" | grep -qxF .config.json; }; then state=$l; fi
		fi
	fi
	s=$state; n=0
	while [ -L "$s" ] && [ $n -lt 8 ]; do
		l=$(readlink "$s") || break
		case $l in /*) s=$l ;; *) s="$(dirname "$s")/$l" ;; esac
		n=$((n + 1))
	done
}
state_values() {
	if [ ! -e "$state" ] && [ ! -L "$state" ]; then say state_kind missing
	elif [ -f "$s" ] && [ ! -L "$s" ]; then say state_kind file; say state_mode "$(stat -f %Lp "$s")"; say state_sum "$(cksum < "$s")"
	else say state_kind other; fi
}
state_body() { if [ -f "$s" ] && [ ! -L "$s" ]; then section state; /usr/bin/base64 < "$s"; fi; }
# The configs a device offers for platform $1 besides Claude Code: its own folder in the home ($2) when it
# is there, then each folder in ~/SoloCrew/harness/$1/ (hidden ones left out, and one whose name has a
# control character, which would add a line to the values), each said as $3 and as exists.
list_platform() {
	[ -d "$HOME/$2" ] && { say "$3" "$HOME/$2"; say exists "$HOME/$2"; }
	for lp in "$HOME/SoloCrew/harness/$1"/*/; do
		lp=${'$'}{lp%/}
		case $lp in *[[:cntrl:]]*) continue ;; esac
		[ -d "$lp" ] && { say "$3" "$lp"; say exists "$lp"; }
	done
}`;

// The Claude configs a device offers: its SoloCrew folder's own, listed before it exists as this Mac
// lists its own (signing in makes it), ~/.claude, and the other folders in harness/claude/, but one whose
// name has a control character, which would add a line to the values.
export const LIST_CONFIGS = `h="$HOME/SoloCrew/harness/claude"
say config "$h/steward"
[ -d "$HOME/.claude" ] && say config "$HOME/.claude"
for d in "$h"/*/; do
	d=${'$'}{d%/}
	case $d in *[[:cntrl:]]*) continue ;; esac
	[ -d "$d" ] && [ "$d" != "$h/steward" ] && say config "$d"
done`;
const CONFIGS = `section values
${LIST_CONFIGS}
finish`;

// A new config's folder, harness/<platform>/<name>, made with its parents (0700, under the scripts' umask)
// unless a folder of that name is there, and never through a link or a file at harness/ or
// harness/<platform>/ (the SoloCrew folder itself may be a link); then the configs the device offers for
// that platform, read again
// (for Claude, LIST_CONFIGS; else list_platform with the platform's own folder in the home, $3). With a
// text ($4), a Grok config gets it as its config.toml, and only while the app manages it: that very folder
// of the SoloCrew folder, links resolved (PRELUDE's inside), its name in any case, and not a link itself,
// which would lead to another folder there. The text is written
// beside it and linked in place (ln -h), which never goes over anything there, nor through a link there.
// When mkdir or that write fails, its error is the script's last line; two made at once both find the
// folder there.
const NEW_CONFIG = `name=$1 platform=$2 default_home=$3 toml=$4; h="$HOME/SoloCrew/harness/$platform" root="$HOME/SoloCrew"
section values
if [ ! -d "$h/$name" ]; then
	for o in "$root/harness" "$h"; do
		[ ! -L "$o" ] && { [ ! -e "$o" ] || [ -d "$o" ]; } || { echo "$h isn’t a folder of the SoloCrew folder’s own" >&2; exit 3; }
	done
	mkdir -p "$h/$name" || exit 3
	say made 1
fi
if [ -n "$toml" ] && [ ! -L "$h/$name" ] && inside "$h/$name" && [ "${'$'}{kept%/*}" = "$h" ]; then
	c="$kept/config.toml"
	if [ ! -e "$c" ] && [ ! -L "$c" ]; then
		t=$(mktemp "$kept/.config.toml.XXXXXX") || exit 3
		printf '%s' "$toml" > "$t" && chmod 644 "$t" && { ln -h "$t" "$c" || [ -e "$c" ] || [ -L "$c" ]; }; r=$?
		rm -f "$t"; [ $r = 0 ] || exit 3
	fi
fi
say new "$h/$name"
if [ "$platform" = claude ]; then
${LIST_CONFIGS}
else
	list_platform "$platform" "$default_home" config
fi
finish`;

// Whether $config is a config the device offers, or one of its agents uses (the script's remaining values):
// known=1. $h is ~/SoloCrew/harness/claude.
export const KNOWN_CONFIG = `known=0
for c in "$@"; do [ "$c" = "$config" ] && known=1; done
[ "$config" = "$h/steward" ] && known=1
[ "$config" = "$HOME/.claude" ] && [ -d "$config" ] && known=1
case $config in "$h"/*/* | "$h"/.*) ;; "$h"/?*) [ -d "$config" ] && known=1 ;; esac`;

// A config's check, for one the device offers or one of its agents uses (the values after the fifth).
// claude would make a config folder that isn't there yet, so it is asked only about one that is. It also
// says whether git is there, which nothing waits for, and what an agent on a model provider needs there:
// LM Studio, and the managed settings.
const CHECK = `config=$1 probe=$2 brew_dirs=$3 xcode_select=$4 managed=$5; shift 5
h="$HOME/SoloCrew/harness/claude"
${KNOWN_CONFIG}
section values
[ $known = 1 ] || { say unknown 1; finish; }
say home "$HOME"
search=$(tools_path)
tmux=$(find_tool tmux); claude=$(find_tool claude); brew=$(find_tool brew)
say tmux "$tmux"; say claude "$claude"; say brew "$brew"; say git_path "$(find_git)"
lmstudio && say lmstudio 1
if [ -n "$claude" ] && [ -d "$config" ]; then
	say folder 1
	section auth; claude_run auth status 2>/dev/null
	section plugins; claude_run plugin list --json 2>/dev/null
fi
managed_settings "$managed"
finish`;

// The LLMs LM Studio has there, for the form once LM Studio is chosen: a script of its own, so a slow lms never
// holds up the device's other reads. lms runs in the background, ended after $1 seconds by a watchdog whose
// output goes nowhere (so the connection never waits for it); then its code, its list and its error's last
// lines, the two in base64.
const LMSTUDIO_MODELS = `seconds=$1 lms="$HOME/.lmstudio/bin/lms"
section values
lmstudio || { say missing 1; finish; }
o=$(mktemp) && e=$(mktemp) || exit 3
"$lms" ls --llm --json > "$o" 2> "$e" &
p=$!
( sleep "$seconds"; kill "$p" ) > /dev/null 2>&1 &
k=$!
wait "$p"; r=$?
kill "$k" 2> /dev/null
say code "$r"
section list; /usr/bin/base64 < "$o"
section error; tail -n 3 "$e" | /usr/bin/base64
rm -f "$o" "$e"
finish`;

// What Homebrew's installer and every brew install there run under: one at a time on a device, from this
// Mac or another, also past a wait this Mac gave up on. lockf takes the lock or gives up at once (75).
// ponytail: each step holds it, not the whole script: lockf on a descriptor, which could, isn't in older
// macOS versions' lockf.
// A retry that found no brew just before an earlier installer ended runs Homebrew's installer again,
// after it, which the installer allows.
const HOMEBREW_LOCK = '/usr/bin/lockf -k -s -t 0 "$HOME/.solocrew/.homebrew-lock"';

// Claude Code with Anthropic's installer, fetched to a file first so a failed download runs nothing,
// or tmux or git with Homebrew; all with the umask they expect. What they print goes to standard error,
// whose last line says why when they fail. Every download of what runs there is curl --disable: the
// account's ~/.curlrc, which could turn TLS checks off, isn't read.
const INSTALL = `tool=$1 probe=$2 brew_dirs=$3 installer=$4 xcode_select=$5
search=$(tools_path)
umask 022
case $tool in
	claude)
		w=$(mktemp -d) || exit 3
		/usr/bin/curl --disable -fsSL --max-time 120 -o "$w/install.sh" "$installer" >&2 && /bin/bash "$w/install.sh" >&2; r=$?
		rm -rf "$w"; [ $r = 0 ] || exit 3 ;;
	tmux | git) brew=$(find_tool brew) || { echo 'Homebrew isn’t on this Mac' >&2; exit 3; }
		(umask 077; mkdir -p "$HOME/.solocrew") || exit 3
		PATH=$search ${HOMEBREW_LOCK} "$brew" install "$tool" >&2; r=$?
		[ $r = 75 ] && echo "Homebrew or $tool is still being installed there" >&2
		[ $r = 0 ] || exit 3 ;;
	*) exit 3 ;;
esac
# Claude Code goes into ~/.local/bin and tmux and git beside brew, all already searched; git is looked for
# as the history's step looks for it, never the /usr/bin/git stub without the Command Line Tools.
section values
if [ "$tool" = git ]; then say path "$(find_git)"; else say path "$(find_tool "$tool")"; fi
finish`;

// The device's SoloCrew folder's history made unless it is there, right after pairing and when the
// Devices tab shows the device; a start does the same in INSPECT. The login shell's PATH is read only
// while the Command Line Tools are missing there.
const REPOSITORY = `probe=$1 brew_dirs=$2 xcode_select=$3 rules=$4 boot=$5
repository
section values
say git "$git_state"
say git_reason "$git_reason"
finish`;

// What HOMEBREW and KEEP_AWAKE share, each with sudo, groups (dseditgroup) and password among its values.
// First a folder of the script's own (0700, from mktemp -d) for the askpass helper, which a trap removes on
// every exit, running sudo -k first once sudo was asked, and how the script says how it ended. What each
// step prints on its error output is kept in memory, never in a file, as an installer's could hold
// anything; its last lines tell why one failed.
const SUDO_SETUP = `w=$(mktemp -d) || exit 3
asked=
trap '[ -z "$asked" ] || "$sudo" -k 2>/dev/null; rm -rf "$w"' EXIT
# A connection that closed shows when the script next writes: SIGPIPE, then the EXIT trap.
trap 'exit 3' HUP INT TERM PIPE
e=
outcome() { section values; say outcome "$1"; }
failed() { [ -z "$1" ] || e=$1; outcome failed; section error; printf '%s\\n' "$e" | tail -n 15 | /usr/bin/base64; finish; }`;

/**
 * Then sudo -A -k with `args` (shell words), once the account is an administrator there: dseditgroup answers
 * 67 for an account that isn't in admin, 64 when it can't look the account up. SUDO_ASKPASS names a helper
 * made in the script's folder; the helper holds no password: it prints the one in its environment, which
 * the password, the script's last value, reaches only in front of sudo, and takes it out of that
 * environment first, so the rm it runs doesn't get it. sudo -k asks for it afresh, never trusting a cached
 * sudo, and once (the helper answers once while SOLOCREW_SUDO_ONCE names a file), so a wrong one fails once.
 */
const sudoOnce = (args: string) => `e=$("$groups" -o checkmember -m "$USER" admin 2>&1)
case $? in 0) ;; 67) outcome not-admin; finish ;; *) failed ;; esac
h="$w/askpass"
printf '%s\\n' '#!/bin/sh' 'p=$SOLOCREW_SUDO_PASSWORD; unset SOLOCREW_SUDO_PASSWORD' \\
	'[ -z "$SOLOCREW_SUDO_ONCE" ] || /bin/rm "$SOLOCREW_SUDO_ONCE" 2>/dev/null || exit 1' \\
	'printf "%s\\n" "$p"' > "$h" && chmod 700 "$h" && : > "$w/once" || exit 3
asked=1
# The password goes in front of a program alone: before a function or a special builtin, a POSIX
# shell would keep it exported afterwards.
e=$(SOLOCREW_SUDO_ONCE="$w/once" SOLOCREW_SUDO_PASSWORD=$password SUDO_ASKPASS=$h "$sudo" -A -k ${args} 2>&1) || {
	# Only sudo's own count of a wrong one (in English: no locale reaches it) is a wrong password; any
	# other refusal, before asking or after a right one (sudoers, an expired password), says why.
	case $e in *'incorrect password attempt'*) outcome wrong-password; finish ;; esac
	failed
}`;

// Homebrew with its official installer, fetched to a file first, then tmux with it, when the account is
// an administrator there; with Homebrew there already, only brew install tmux. sudo -A -k -v (sudoOnce)
// checks the password before the installer runs, so a wrong one fails once; the installer asks sudo with -A
// too, through the same helper. The password, the last value, stays a variable of this shell, put only in
// the environment of sudo -k -v and of lockf and the installer, and so of what the installer starts, whose
// sudo runs the helper: never an argument, never in a file, nor in the environment of the login shell's
// probe, dseditgroup, curl or brew install. The installer and brew install run under HOMEBREW_LOCK.
const HOMEBREW = `probe=$1 brew_dirs=$2 installer=$3 sudo=$4 groups=$5 password=$6; set --
search=$(tools_path)
${SUDO_SETUP}
locked() { case $1 in 0) ;; 75) outcome busy; finish ;; *) failed ;; esac; }
mkdir -p "$HOME/.solocrew" || exit 3
if ! brew=$(find_tool brew); then
${sudoOnce('-v')}
	umask 022
	e=$(/usr/bin/curl --disable -fsSL --max-time 120 -o "$w/install.sh" "$installer" 2>&1) || failed
	e=$(NONINTERACTIVE=1 SOLOCREW_SUDO_PASSWORD=$password SUDO_ASKPASS=$h \\
		${HOMEBREW_LOCK} /bin/bash "$w/install.sh" 2>&1 > /dev/null)
	locked $?
	brew=$(find_tool brew) || failed 'No brew was found after Homebrew’s installer ended'
fi
password=
umask 022
e=$(PATH=$search ${HOMEBREW_LOCK} "$brew" install tmux 2>&1 > /dev/null)
locked $?
outcome installed
say path "$(find_tool tmux)"
finish`;

// Keeps the device from going to sleep by itself on power: pmset -c sleep 0 as root, the AC Power setting
// (a desktop Mac's only one; a laptop on battery still goes to sleep), when the account is an administrator
// there. The one sudo -A -k (sudoOnce) runs pmset itself: -k keeps no credential, so checking with -v first
// would leave a second sudo to ask again. The password, the last value, goes only into that sudo's
// environment: never an argument, never in a file, nor in dseditgroup's or pmset's, which env -u starts
// without it whatever sudoers keeps.
const KEEP_AWAKE = `sudo=$1 groups=$2 pmset=$3 password=$4; set --
${SUDO_SETUP}
${sudoOnce('/usr/bin/env -u SOLOCREW_SUDO_PASSWORD -u SOLOCREW_SUDO_ONCE -u SUDO_ASKPASS "$pmset" -c sleep 0')}
outcome done
finish`;

// What keeps the device from answering by itself, read without an administrator: pmset's custom settings
// (sleepMinutes reads their AC Power part), the account that logs in by itself after a restart, if any, and
// FileVault's state, which keeps any from doing so. defaults fails with 1 both while the key isn't there
// (none does) and for a preference it can't read, so the key is missing only when its message names the key
// ("Could not find key 'autoLoginUser' in domain …", or on older macOS "The domain/default pair of (…,
// autoLoginUser) does not exist"); the value is said only when it read. A tool that is missing, or answers
// otherwise, leaves its part unknown (sleepFrom).
const SLEEP = `pmset=$1 defaults=$2 fdesetup=$3
a=$("$defaults" read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>&1); s=$?
case $s:$a in 1:*autoLoginUser*) s=missing ;; esac
section values
say user "$USER"
say auto_login_status "$s"
if [ "$s" = 0 ]; then say auto_login "$a"; fi
section pmset; "$pmset" -g custom 2>/dev/null
section filevault; "$fdesetup" status 2>/dev/null
finish`;

// The folders under ~/SoloCrew/workspace, hidden ones and what is under them left out and links never
// followed but the workspace's own, the shallowest first, as this Mac's walk lists its own: it reads at most 5,000 folders,
// and every folder in those is offered, so each level is listed while the folders above it number
// 5,000 at most. Their paths come NUL-separated in base64, so any name comes through; 16 MB at most.
const FOLDERS = `root="$HOME/SoloCrew/workspace"
section values
say root "$root"
if [ -d "$root" ]; then
	d=1; last=-1
	while :; do
		n=$(find -H "$root" -mindepth 1 -maxdepth $d -name '.*' -prune -o -type d -print 2>/dev/null | head -n ${FOLDER_LIMITS.visits + 1} | wc -l | tr -d ' ')
		if [ "$n" -gt ${FOLDER_LIMITS.visits} ]; then say truncated 1; break; fi
		[ "$n" -eq "$last" ] && break
		# Still deeper at 64 levels: what is below them isn't listed.
		if [ $d -ge 64 ]; then say truncated 1; break; fi
		last=$n; d=$((d + 1))
	done
	section folders
	find -H "$root" -mindepth 1 -maxdepth $d -name '.*' -prune -o -type d -print0 2>/dev/null | head -c ${FOLDER_LISTING_BYTES} | /usr/bin/base64
fi
finish`;

// workspace/<name> (a path of folder names), made with its parents unless it is there, and the folder
// inside the workspace it is once links are resolved, then each of the path's folders it made, the
// deepest first, as a save keeps them: those missing before mkdir, counted from the path's end up to
// the workspace. One that isn't inside (a file, a link out) is an error, and the folders made for it go
// again (take_back), also when mkdir stopped part way.
const CREATE_FOLDER = `name=$1; root="$HOME/SoloCrew/workspace"
n=0 f="$root/$name"
while [ "$f" != "$root" ] && [ ! -d "$f" ]; do n=$((n + 1)); f=${'$'}{f%/*}; done
mkdir -p "$root/$name" 2>/dev/null
if ! inside "$root/$name"; then
	take_back "$root/$name" $n
	printf '%s in the workspace folder isn’t a folder inside it\\n' "$name" >&2; exit 3
fi
section values
say folder "$kept"
f=$kept
while [ $n -gt 0 ]; do say made "$f"; f=${'$'}{f%/*}; n=$((n - 1)); done
finish`;

// Takes back the folders its CREATE_FOLDER made, given deepest first as it reported them; each only while
// it is still that folder inside the workspace (a link changed since would lead elsewhere) and empty
// (rmdir leaves one with anything put in it since, and those after it); one already gone is skipped.
const REMOVE_FOLDER = `root="$HOME/SoloCrew/workspace"
for d in "$@"; do
	[ -d "$d" ] || continue
	inside "$d" && [ "$kept" = "$d" ] || break
	rmdir "$d" 2>/dev/null || break
done
finish`;

// The main folder as a save keeps it (inside the workspace once links are resolved), and which of the
// other paths are folders the account can list there: macOS keeps Desktop, Documents, Downloads and
// iCloud from SSH sessions unless Remote Login allows remote users full disk access.
const PATHS = `root="$HOME/SoloCrew/workspace"; main=$1; shift
section values
if [ -n "$main" ] && inside "$main"; then say main "$kept"; fi
for x in "$@"; do
	if [ -d "$x" ]; then if ls "$x" >/dev/null 2>&1; then say folder "$x"; else say unreadable "$x"; fi; fi
done
finish`;

// The agent's window as tmux and ps see it. The tmux found last time is used while it is there, so
// polling doesn't start a login shell each time.
const STATUS = `tmux=$1 probe=$2 brew_dirs=$3 socket=$4 session=$5 agent=$6 format=$7
if [ -z "$tmux" ] || [ ! -x "$tmux" ]; then search=$(tools_path); tmux=$(find_tool tmux); fi
section values
say tmux "$tmux"
[ -n "$tmux" ] && status_sections
finish`;

// Closes the agent's windows and takes it off the list the LaunchAgent starts at login; a Stop that
// can't take it off fails, as the agent would start again at login.
const STOP = `tmux=$1 probe=$2 brew_dirs=$3 socket=$4 session=$5 agent=$6 format=$7
if [ -z "$tmux" ] || [ ! -x "$tmux" ]; then search=$(tools_path); tmux=$(find_tool tmux); fi
entry="$HOME/.solocrew/autostart/$agent"
section values
say tmux "$tmux"
if [ -z "$tmux" ]; then
	rm -f "$entry" "$entry.new" "$entry.held" || { echo 'Couldn’t take the agent off the list started at login' >&2; exit 3; }
else
	e=$(mktemp)
	change_windows close "$entry" '' "$tmux" "$socket" "$session" "$agent" '' '' >/dev/null 2>"$e"; r=$?
	[ $r = 75 ] && echo 'Another start or stop of an agent there didn’t end in time' >> "$e"
	if [ $r != 0 ]; then tail -n 1 "$e" >&2; rm -f "$e"; exit 3; fi
	rm -f "$e"
	status_sections
fi
finish`;

// Takes the agent off the list the LaunchAgent starts at login, leaving its window as it is: its entry
// is kept aside, an earlier one kept aside dropped, for RESTORE to put back if the save it is for is
// refused. Under the window lock, as a start writes the entry.
const HOLD = `entry="$HOME/.solocrew/autostart/$1"
hold='rm -f "$1.held" "$1.new" && { [ ! -e "$1" ] || mv -f "$1" "$1.held"; }'
if [ -e "$entry" ] || [ -e "$entry.held" ] || [ -e "$entry.new" ]; then
	${CHANGE_LOCK} /bin/sh -c "$hold" solocrew "$entry" || { echo 'Couldn’t take the agent off the list started at login' >&2; exit 3; }
fi
finish`;

// Puts back the entry HOLD kept aside, unless a start wrote another since.
const RESTORE = `entry="$HOME/.solocrew/autostart/$1"
back='[ ! -f "$1.held" ] || [ -e "$1" ] || mv -f "$1.held" "$1"'
[ ! -f "$entry.held" ] || ${CHANGE_LOCK} /bin/sh -c "$back" solocrew "$entry"
finish`;

// What a start needs to know before it changes anything: the window, the tools, the sign-in, bun, the
// main folder, the plugin (from the main folder, as claude would load it there), every copy of it in
// the config's cache, the main folder's checkout (where Claude Code keeps its local settings) and the
// folders of the copies it lists that are in that checkout too, where Claude Code keys its trust (the
// checkout's main checkout, for a linked worktree whose gitdir leads back to it, as this Mac's start
// finds it), the settings files whose \`env\`
// reaches its sessions there (the config's, the Mac's managed settings, the main folder's own and its
// checkout's), and Claude's state file (links followed, eight at most), with what an agent on a model
// provider needs there: LM Studio, and the managed settings. A Steward's folder comes empty:
// it runs in the SoloCrew folder there, made when missing, as this Mac makes its own, and said as
// `workspace`. First of all, as part of every start, the SoloCrew folder's history there is made
// (`repository`); whether that worked is said, and the start goes on.
const INSPECT = String.raw`probe=$1 brew_dirs=$2 socket=$3 session=$4 agent=$5 format=$6 config=$7 main=$8 managed=$9 xcode_select=${'$'}{10} rules=${'$'}{11} boot=${'$'}{12}
[ -n "$main" ] || { main="$HOME/SoloCrew"; mkdir -p "$main"; }
search=$(tools_path)
# First, as on this Mac; the history is kept outside the folder, so nothing claude reads depends on it.
repository
tmux=$(find_tool tmux); claude=$(find_tool claude)
bun=$(find_tool bun) && "$bun" --version >/dev/null 2>&1 || bun=
list=
[ -n "$claude" ] && [ -d "$config" ] && [ -d "$main" ] && list=$(cd "$main" && claude_run plugin list --json 2>/dev/null)
main_root=$(checkout "$main")
state_path
section values
say home "$HOME"
say workspace "$main"
say real_home "$(cd -P "$HOME" && pwd -P)"
say shell "${'$'}{SHELL:-/bin/zsh}"
say search "$search"
say tmux "$tmux"; say claude "$claude"; say bun "$bun"
[ -d "$main" ] && say main "$(cd -P "$main" && pwd -P)"
[ -d "$config" ] && say folder 1
say git "$git_state"; say git_reason "$git_reason"
say main_checkout "$(main_of "$main_root")"
lmstudio && say lmstudio 1
if [ -n "$list" ] && pl=$(mktemp); then
	printf '%s' "$list" > "$pl"
	i=0
	while id=$(plutil -extract "$i.id" raw -o - "$pl" 2>/dev/null); do
		[ "$id" = '${DISCORD_PLUGIN}' ] && pp=$(plutil -extract "$i.projectPath" raw -o - "$pl" 2>/dev/null) &&
			[ "$(checkout "$pp")" = "$main_root" ] && say same_checkout "$pp"
		i=$((i + 1))
	done
	rm -f -- "$pl"
fi
state_values
if [ -n "$claude" ] && [ -d "$config" ]; then
	section auth; claude_run auth status 2>/dev/null
	section plugins; printf '%s\n' "$list"
fi
[ -n "$tmux" ] && status_sections
copies
for f in "$config/settings.json" "$managed" ${projectSettingsIn('$main', '$main_root')}; do
	[ -f "$f" ] && { section "settings:$f"; /usr/bin/base64 < "$f"; }
done
managed_settings "$managed"
state_body
finish`;

// What inspect found missing: bun, downloaded as this Mac downloads its own (Bun's latest release for
// the chip, unpacked in a folder of its own, kept once it runs), and the plugin installed (its
// marketplace added first when the config doesn't know it) or turned on for the main folder only; then
// the plugin and its copies again.
const PREPARE = String.raw`probe=$1 brew_dirs=$2 config=$3 main=$4 bun_url=$5 need_bun=$6 action=$7
search=$(tools_path); claude=$(find_tool claude)
download_bun() {
	case $(uname -m) in arm64) b=bun-darwin-aarch64 ;; x86_64) b=bun-darwin-x64 ;; *) return 1 ;; esac
	mkdir -p "$HOME/.solocrew/bin" || return 1
	w=$(mktemp -d "$HOME/.solocrew/bun-download-XXXXXX") || return 1
	r=1
	/usr/bin/curl --disable -fsSL --max-time 120 -o "$w/$b.zip" "$bun_url/$b.zip" && /usr/bin/unzip -oqd "$w" "$w/$b.zip" &&
		chmod 755 "$w/$b/bun" && "$w/$b/bun" --version >/dev/null 2>&1 && mv -f "$w/$b/bun" "$HOME/.solocrew/bin/bun" && r=0
	rm -rf "$w"
	return $r
}
section values
if [ "$need_bun" = 1 ]; then
	if download_bun; then say bun "$HOME/.solocrew/bin/bun"; else say bun ''; fi
fi
if [ "$action" = install ] && ! claude_run plugin marketplace list --json 2>/dev/null | grep -q '"claude-plugins-official"'; then
	claude_run plugin marketplace add anthropics/claude-plugins-official >&2
fi
if [ -n "$action" ]; then (cd "$main" && claude_run plugin "$action" discord@claude-plugins-official --scope local) >&2; fi
list=$(cd "$main" && claude_run plugin list --json 2>/dev/null)
section plugins; printf '%s\n' "$list"
copies
finish`;

// Copies of the plugin claude lists outside the config's cache, which it may load as well.
const READ_COPIES = `section copies
copy_lines "$@"
finish`;

// Claude's state file with onboarding done and the main folder trusted, written over only while it is
// still what was read, under Claude Code's own lock (proper-lockfile's <file>.lock folder), so another
// session's change is never lost; else what it is now, for another try.
const STATE = `config=$1 sum=$2 text=$3 mode=$4
state_path
section values
i=0
until mkdir "$s.lock" 2>/dev/null; do i=$((i + 1)); [ $i -ge 20 ] && break; sleep 0.1; done
if [ $i -lt 20 ]; then
	now=missing; [ -e "$s" ] && now=$(cksum < "$s")
	[ "$now" = "$sum" ] && put "$s" "$mode" "$text" && say wrote 1
	rmdir "$s.lock" 2>/dev/null
fi
state_values
state_body
finish`;

/**
 * A shell test that `file`, a quoted shell word, has the parts of the patch an agent can't start
 * without: the server's address, and the token under SoloCrew's name, which a copy patched by a build
 * before that name lacks.
 */
function hasPatch(file: string): string {
	return `{ grep -qF '${FLUXER_ENDPOINT_MARKER}' ${file} && grep -qF '${BOT_TOKEN_MARKER}' ${file}; }`;
}

// The start itself: the patched plugin copies (each only while it is what was read), every copy
// checked for the patch, the agent's state folder, then its window in place of an earlier one and the
// agent on the list the LaunchAgent starts at login. Each file is written beside its place and moved
// over it; the LaunchAgent only when it changed, since macOS tells the user each time it does.
const LAUNCH = `socket=$1 session=$2 agent=$3 tmux=$4 window=$5 config=$6 format=$7; shift 7
env_text=$1 access=$2 settings=$3 entry_text=$4 boot=$5 plist=$6 n=$7; shift 7
section values
while [ "$n" -gt 0 ]; do
	# Another path to the same file may have written it already in this loop.
	now=$(cksum < "$1" 2>/dev/null)
	if [ "$now" != "$(printf '%s' "$4" | cksum)" ]; then
		[ "$now" = "$3" ] || { echo 'A copy of the Discord plugin changed while the agent was starting; start it again' >&2; exit 3; }
		put "$1" "$2" "$4" || { echo "Couldn’t write $1" >&2; exit 3; }
	fi
	shift 4; n=$((n - 1))
done
patched() {
	[ ! -f "$1" ] || ${hasPatch('"$1"')} ||
		{ echo 'A copy of the Discord plugin isn’t patched for SoloCrew; start the agent again' >&2; exit 3; }
}
m=$1; shift
while [ "$m" -gt 0 ]; do patched "$1"; shift; m=$((m - 1)); done
for c in "$config"/plugins/cache/claude-plugins-official/discord/*/server.ts; do patched "$c"; done
d="$HOME/.solocrew/data/agents/$agent"
mkdir -p "$d" && chmod 700 "$d" || exit 3
put "$d/.env" 600 "$env_text" && put "$d/access.json" 600 "$access" || { echo 'Couldn’t write the agent’s state folder' >&2; exit 3; }
if [ -n "$settings" ]; then put "$d/claude-settings.json" 600 "$settings" || exit 3; else rm -f "$d/claude-settings.json"; fi
e=$(mktemp)
id=$(change_windows replace "$HOME/.solocrew/autostart/$agent" "$entry_text" "$tmux" "$socket" "$session" "$agent" "$window" "$config" "$@" 2>"$e")
case $id in
	@[0-9]*)
		say window "$id"
		p="$HOME/Library/LaunchAgents/${LAUNCH_AGENT}.plist"
		if ! grep -q autostart-failed "$e" && put "$HOME/.solocrew/start-agents.sh" 700 "$boot" &&
			{ printf '%s' "$plist" | cmp -s - "$p" || { mkdir -p "$HOME/Library/LaunchAgents" && put "$p" 644 "$plist"; }; }; then
			say autostart 1
		fi ;;
	*) say window_failed "$(tail -n 1 "$e")" ;;
esac
rm -f "$e"
status_sections
finish`;

/**
 * Run at login by the LaunchAgent: each agent the app last started on this Mac (one file each in
 * ~/.solocrew/autostart, written by a start, removed by Stop) starts again in its tmux server, as the
 * start opened it, unless its window is up already, its .env doesn't hold the token under
 * SoloCrew's name alone, or its Discord plugin may not be a patched copy: a settings file names a
 * folder claude loads plugins from, or a copy claude lists for its main folder, or keeps in the
 * config's cache, lacks the patch, or none is there. An update, or a change of the config, since the
 * app's last start could send the bot's token to Discord, and a copy patched before the token's name
 * finds no token. An agent an earlier SoloCrew started keeps the token under the plugin's own name,
 * where an unpatched copy loaded later would find it, even once another agent's start with the same
 * config has patched the copies and written this script. So that agent waits for a start from the
 * app, which patches it and writes its .env.
 */
const START_AGENTS_SCRIPT = `#!/bin/sh
# SoloCrew: run at login by the LaunchAgent ${LAUNCH_AGENT}. Starts again the agents the SoloCrew app
# last started on this Mac, each listed in ~/.solocrew/autostart with the values its window opened with,
# unless its window is up already, an earlier SoloCrew wrote its .env, or its Discord plugin may not
# be SoloCrew's patched copy (an update, or a change of its Claude config, since then); the app
# starts that one.
PATH=/usr/bin:/bin:/usr/sbin:/sbin; export PATH
# Nor a repository named by the environment: agents never run in one (see the window's own unset).
unset TMUX_TMPDIR GIT_DIR GIT_WORK_TREE
umask 077
log="$HOME/.solocrew/autostart.log"
windows='${WINDOWS}'
${CHECKOUT}
${MAIN_OF}
# Whether the agent is as the app's start left it: its .env holds the token under SoloCrew's name and
# not under the plugin's own, Claude Code keys its trust where that start trusted it (a folder that is
# in a repository since, a product's clone made around it say, would stop at the trust dialog; an entry
# an older app wrote trusted the main folder itself), no settings file (the config's, the Mac's managed
# settings, the main folder's own and its checkout's) names a folder claude loads plugins from, and
# every copy claude lists for the main folder, or keeps in the config's cache, has the patch. Says
# why not in the log.
verified() (
	trusted=
	. "$1"
	agent=$4 window=$5 config=$6
	skip() { echo "$(date): $window not started: $1; start it from the SoloCrew app" >> "$log"; exit 1; }
	e="$HOME/.solocrew/data/agents/$agent/.env"
	grep -qs '^SOLOCREW_BOT_TOKEN=' "$e" || skip "its .env lacks the bot token under SoloCrew’s name"
	# Under both names, as only a hand edit leaves it, an unpatched copy would still find the old one.
	! grep -qs '^DISCORD_BOT_TOKEN=' "$e" || skip "its .env still has the bot token under the name Discord’s plugin reads"
	root=$(checkout "$main")
	t=$(main_of "$root")
	[ "$t" = "${'$'}{trusted:-$(cd -P "$main" 2>/dev/null && /bin/pwd -P)}" ] || skip "Claude Code would ask to trust $t first"
	for f in "$config/settings.json" "${MANAGED_SETTINGS}" ${projectSettingsIn('$main', '$root')}; do
		if grep -Eqs 'CLAUDE_CODE_PLUGIN_(DIRS|SEED_DIR|CACHE_DIR)' "$f"; then skip "$f names a folder Claude Code loads plugins from"; fi
	done
	l=$(mktemp) || exit 1
	if [ "$config" = "$HOME/.claude" ]; then (cd "$main" && PATH=$search "$claude" plugin list --json)
	else (cd "$main" && PATH=$search CLAUDE_CONFIG_DIR=$config "$claude" plugin list --json); fi > "$l" 2>/dev/null ||
		{ rm -f "$l"; skip "Claude Code didn’t list its plugins"; }
	set --
	i=0
	while id=$(plutil -extract "$i.id" raw -o - "$l" 2>/dev/null); do
		[ "$id" = '${DISCORD_PLUGIN}' ] && set -- "$@" "$(plutil -extract "$i.installPath" raw -o - "$l" 2>/dev/null)/server.ts"
		i=$((i + 1))
	done
	rm -f "$l"
	found=0
	for f in "$@" "$config"/plugins/cache/claude-plugins-official/discord/*/server.ts; do
		[ -f "$f" ] || continue
		found=1
		${hasPatch('"$f"')} || skip "$f lacks SoloCrew’s patch"
	done
	[ $found = 1 ] || skip "no copy of its Discord plugin is there"
)
for entry in "$HOME/.solocrew/autostart/"*; do
	case $entry in *.new | *.held) continue ;; esac
	[ -f "$entry" ] && verified "$entry" || continue
	${CHANGE_WINDOWS} keep "$entry" '' >/dev/null 2>>"$log" ||
		echo "$(date): $entry couldn't be started" >> "$log"
done
`;

/**
 * The LaunchAgent, loaded by launchd at the next login without being bootstrapped. SessionCreate gives
 * it a security session of its own, whose login keychain is locked, as an SSH session's is (see the top
 * of this file); AbandonProcessGroup keeps launchd from ending what the script leaves running.
 */
export const LAUNCH_AGENT_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LAUNCH_AGENT}</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/sh</string>
		<string>-c</string>
		<string>exec /bin/sh "$HOME/.solocrew/start-agents.sh"</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>SessionCreate</key>
	<true/>
	<key>AbandonProcessGroup</key>
	<true/>
</dict>
</plist>
`;

/**
 * The script ssh hands /bin/sh: the values as its arguments, then the body as one block. With `keepInput`
 * (fork: a connector's sign-in), what comes on standard input after the script is the body's: it gives its
 * other commands /dev/null, reads that input to its end with one program and then ends the shell, so none of
 * it is ever run as a command. Not by copying the shell's standard input (`exec 3<&0`): bash 3.2, reading its
 * script from there, shares its buffer with the copy, and closing or reading the copy can crash it.
 */
export function deviceScript(body: string, values: ReadonlyArray<string>, keepInput = false): string {
	// bash reads the whole block before it runs any of it, and the block reads nothing from standard
	// input, so no command in it can take the rest of the script.
	return `set -- ${values.map(shellWord).join(' ')}\n{\n${PRELUDE}\n${body}\n}${keepInput ? '' : ' </dev/null'}\n`;
}

interface Answer {
	/** Each `say`, by name, in order. */
	readonly values: ReadonlyMap<string, ReadonlyArray<string>>;
	/** Each section's lines, joined. */
	readonly sections: ReadonlyMap<string, string>;
}

/** What a script printed, or null when it didn't say it ran to its end. */
export function readAnswer(stdout: string): Answer | null {
	const lines = stdout.split('\n');
	if (!lines.some((line) => line.trim() === DONE)) return null;
	const values = new Map<string, Array<string>>();
	const sections = new Map<string, Array<string>>();
	let current: Array<string> | null = null;
	for (const line of lines) {
		if (line.startsWith(MARK)) {
			current = [];
			sections.set(line.slice(MARK.length), current);
		} else if (line.trim() === DONE) {
			current = null;
		} else if (current !== null) {
			current.push(line);
		}
	}
	for (const line of sections.get('values') ?? []) {
		const at = line.indexOf('=');
		if (at > 0) values.set(line.slice(0, at), [...(values.get(line.slice(0, at)) ?? []), line.slice(at + 1)]);
	}
	return {values, sections: new Map([...sections].map(([name, block]) => [name, block.join('\n').trim()]))};
}

const first = (answer: Answer, name: string): string => answer.values.get(name)?.[0] ?? '';

export type DeviceAnswer =
	| ({readonly ok: true} & Answer)
	/**
	 * `unreachable`: ssh itself failed (exit 255) or timed out; else the script failed, saying why. `problem`: how
	 * runOnDevice read the failure (sshProblem), which says how ssh failed when `unreachable` (`failed`: in no
	 * known way); null on this Mac (askHere) and for a script that ended well without saying so (NOT_RUN).
	 * `outOfReach`: why no answer came at all, as Tailscale on this Mac said right then (whyOutOfReach); null
	 * otherwise.
	 */
	| {
			readonly ok: false;
			readonly unreachable: boolean;
			readonly problem: DeviceOutput['problem'];
			readonly outOfReach: SoloCrewOutOfReach | null;
			readonly reason: string;
	  };

/** Runs one of the scripts on the device over its key-only login. */
export async function askDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	body: string,
	values: ReadonlyArray<string>,
	timeoutMs: number = TIMEOUTS.quick,
): Promise<DeviceAnswer> {
	const input = {script: deviceScript(body, values), timeoutMs, maxBuffer: MAX_OUTPUT};
	const login = {key: deviceKey(paths, device.id)};
	const result = await runOnDevice(tools, paths, device, login, DEVICE_SHELL, input);
	if (result.problem !== null) {
		// ssh exits with 255 for its own errors, and a timeout kills it (or ssh never ran); any other code is the script's.
		const unreachable = result.code === null || result.code === 255;
		const why = await whyOutOfReach(tools, device, result);
		return {ok: false, unreachable, problem: result.problem, outOfReach: why, reason: result.reason ?? result.problem};
	}
	const answer = readAnswer(result.stdout);
	return answer === null
		? {ok: false, unreachable: false, problem: null, outOfReach: null, reason: NOT_RUN}
		: {ok: true, ...answer};
}

/**
 * Why the device didn't answer at all, asked of Tailscale on this Mac (outOfReach) only once ssh has failed;
 * null for any other failure. Tailscale not connected here is why, whatever ssh said. With it connected, two
 * failures keep their own reason: a name that doesn't resolve isn't a device asleep, as MagicDNS answers for
 * an offline one too (this Mac doesn't use Tailscale's DNS, or the device was renamed since pairing); and a
 * login this Mac's own time limit ended got through (ssh's ConnectTimeout covers the connection and its
 * handshake), so it says why only when Tailscale says when it last saw the device, offline.
 */
async function whyOutOfReach(
	tools: DeviceTools,
	device: SoloCrewDeviceRecord,
	result: DeviceOutput,
): Promise<SoloCrewOutOfReach | null> {
	if (result.problem !== 'offline') return null;
	const why = await outOfReach(tools, device.address);
	if (why.reach === 'tailscale-off') return why;
	if (result.reason?.includes('Could not resolve hostname')) return null;
	return result.reason === NO_ANSWER && why.lastSeen === null ? null : why;
}

/**
 * What a device call that got no answer rejects with: why the device is out of reach (outOfReachError), for
 * the window to say in its own words, or ssh's or the script's reason.
 */
function notReached(device: SoloCrewDeviceRecord, answer: Extract<DeviceAnswer, {ok: false}>): Error {
	return answer.outOfReach === null
		? new Error(`Couldn’t reach ${device.name}: ${answer.reason}`)
		: outOfReachError(answer.outOfReach);
}

/**
 * Runs one of the scripts on this Mac as askDevice runs it on a device: /bin/sh reads it on its standard
 * input, in the clean environment DEVICE_SHELL gives one there (execFile's env is all it gets).
 */
export async function askHere(
	body: string,
	values: ReadonlyArray<string>,
	timeoutMs: number = TIMEOUTS.quick,
): Promise<DeviceAnswer> {
	const env = accountEnvironment();
	const result = await run('/bin/sh', ['-s'], env, timeoutMs, undefined, deviceScript(body, values), MAX_OUTPUT);
	const answer = result.code === 0 ? readAnswer(result.stdout) : null;
	if (answer !== null) return {ok: true, ...answer};
	// Killed (its time or its output's size ran out), it gave no answer, as a device's ssh that was ended.
	const said = result.stderr.trim().split('\n').at(-1)?.trim().slice(0, MAX_REASON_LENGTH);
	return {
		ok: false,
		unreachable: false,
		problem: null,
		outOfReach: null,
		reason: result.code === null ? NO_ANSWER : said || 'The script stopped before its end',
	};
}

/** The device's tmux server and session: its own socket, unless tests name another, and SoloCrew's session. */
function deviceTmux(): {readonly socket: string; readonly session: string} {
	const {socket, session} = tmuxTarget();
	return {socket: socket ?? 'solocrew', session};
}

/**
 * For the user to copy into this Mac's Terminal: ssh to the device as the app does, with a terminal,
 * running `words` there, each in single quotes for its login shell.
 */
export function deviceTerminalCommand(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	words: ReadonlyArray<string>,
): string {
	const remote = words.map(shellWord).join(' ');
	return terminalLine([tools.ssh, '-t', ...sshArgs(paths, device, {key: deviceKey(paths, device.id)}, remote)]);
}

/**
 * `words` for the user to copy into this Mac's Terminal, each read back as it is: quoted where zsh would
 * read something into it, `=` only after its first character.
 */
export function terminalLine(words: ReadonlyArray<string>): string {
	return words
		.map((word) => (/^[A-Za-z0-9_./:@%+,-][A-Za-z0-9_./:@%+,=-]*$/.test(word) ? word : shellWord(word)))
		.join(' ');
}

/** The command that signs a config in on the device: ssh there, with claude auth login under that config. */
export function deviceLoginCommand(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	home: string,
	claudeConfig: string,
	claude: string,
): string {
	// As for this Mac's own: ~/.claude keeps its sign-in under CLAUDE_CONFIG_DIR unset, whatever the
	// account's shell files set.
	const config = isDefaultClaudeConfig(claudeConfig, home)
		? ['/usr/bin/env', '-u', 'CLAUDE_CONFIG_DIR']
		: ['/usr/bin/env', `CLAUDE_CONFIG_DIR=${claudeConfig}`];
	return deviceTerminalCommand(tools, paths, device, [...config, claude || 'claude', 'auth', 'login']);
}

// The tmux each device's last answer found, so status polls skip the login shell while it is there.
// ponytail: in memory, a minute at most, like this Mac's own probe (recentToolchain).
const tmuxFound = new Map<string, {readonly path: string; readonly at: number}>();

function remember(device: SoloCrewDeviceRecord, answer: Answer): void {
	const found = answer.values.get('tmux')?.[0];
	if (found !== undefined) tmuxFound.set(device.id, {path: found, at: Date.now()});
}

function knownTmux(device: SoloCrewDeviceRecord): string {
	const known = tmuxFound.get(device.id);
	return known !== undefined && Date.now() - known.at < 60_000 ? known.path : '';
}

/** Where tools are looked for and fetched from for a device, besides its login shell's PATH; tests point these at fakes. */
export interface DeviceSetting {
	readonly brewDirs: string;
	readonly bunDownloads: string;
	readonly claudeInstallerUrl: string;
	readonly homebrewInstallerUrl: string;
	readonly sudo: string;
	/** What tells whether the account is an administrator there. */
	readonly dseditgroup: string;
	/** What the agent scan asks for a job's run state, on this Mac as on a device. */
	readonly launchctl: string;
	/** What says where Apple's Command Line Tools are there, whose git the /usr/bin/git stub runs. */
	readonly xcodeSelect: string;
	/** Claude Code's managed settings file there, beside its managed-settings.d folder. */
	readonly managedSettings: string;
	/** What reads and sets when the device goes to sleep by itself. */
	readonly pmset: string;
	/** What reads which account logs in there by itself after a restart. */
	readonly defaults: string;
	/** What says whether FileVault is on there. */
	readonly fdesetup: string;
}

export const DEVICE_SETTING: DeviceSetting = {
	// Where Homebrew puts tools on Apple silicon and on Intel Macs; a fresh account's PATH may lack them.
	brewDirs: HOMEBREW_FOLDERS,
	bunDownloads: BUN_DOWNLOADS,
	// Anthropic's native installer for Claude Code (code.claude.com/docs/en/setup), run with bash as the device's account.
	claudeInstallerUrl: 'https://claude.ai/install.sh',
	// Homebrew's official installer (brew.sh), run with bash as the device's account: with NONINTERACTIVE=1
	// and SUDO_ASKPASS it runs sudo -A, and it installs Apple's Command Line Tools when they're missing.
	homebrewInstallerUrl: 'https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh',
	sudo: '/usr/bin/sudo',
	dseditgroup: '/usr/sbin/dseditgroup',
	launchctl: '/bin/launchctl',
	xcodeSelect: GIT_SETTING.xcodeSelect,
	managedSettings: MANAGED_SETTINGS,
	pmset: '/usr/bin/pmset',
	defaults: '/usr/bin/defaults',
	fdesetup: '/usr/bin/fdesetup',
};

export const DEVICE_REMOVED = 'This device was removed from this Mac';

function failedStatus(problem: SoloCrewProblem | null, lines: string | null = null): SoloCrewStatus {
	return {
		state: 'failed',
		lastLines: lines,
		attachCommand: '',
		problem,
		reason: null,
		runningWithoutAsking: null,
		loginCommand: null,
	};
}

/** An agent whose device can't be reached, or is no longer paired; why, when the device didn't answer at all. */
function unreachable(reason: string, why: SoloCrewOutOfReach | null = null): SoloCrewStatus {
	return {...failedStatus('device-unreachable'), state: 'unreachable', reason, ...(why !== null && {outOfReach: why})};
}

/** The agent's status from what a script printed of tmux and ps there, as SoloCrewSprite reads them here. */
function statusFrom(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	owner: WindowOwner,
	answer: Answer,
	tmux = first(answer, 'tmux'),
): SoloCrewStatus {
	const {socket, session} = deviceTmux();
	// Without TMUX_TMPDIR, as the server was started, whatever the login shell's files set.
	const attach = (window: string) =>
		tmux === ''
			? ''
			: deviceTerminalCommand(tools, paths, device, [
					'/usr/bin/env',
					'-u',
					'TMUX_TMPDIR',
					tmux,
					'-u',
					'-L',
					socket,
					'attach',
					'-t',
					`=${session}:${window}`,
				]);
	const window = findSpriteWindow(answer.sections.get('panes') ?? '', owner);
	if (window.kind !== 'ours') {
		const problem = window.kind === 'foreign' ? 'window-taken' : null;
		return {...failedStatus(problem), state: 'stopped', attachCommand: attach(owner.target)};
	}
	const processes = parseProcessTable(answer.sections.get('ps') ?? '');
	const state = classifySprite(window.paneDead, window.panePid, processes);
	return {
		state,
		// In base64, so no line of the window's reads as one of the answer's.
		lastLines:
			state === 'running'
				? null
				: lastLines(Buffer.from(answer.sections.get('capture') ?? '', 'base64').toString('utf8')),
		attachCommand: attach(window.id),
		problem: null,
		reason: null,
		runningWithoutAsking: window.paneDead ? null : runsWithoutAsking(window.panePid, processes),
		loginCommand: null,
	};
}

/** What a failed answer means for an agent: its device out of reach, or a step that failed there. */
function notAnswered(answer: Extract<DeviceAnswer, {ok: false}>): SoloCrewStatus {
	if (answer.unreachable) return unreachable(answer.reason, answer.outOfReach);
	throw new Error(answer.reason);
}

/** The agent's status on its device; a device no longer paired can't be reached. */
export async function deviceAgentStatus(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	owner: WindowOwner,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewStatus> {
	if (device === null) return unreachable(DEVICE_REMOVED);
	const {socket, session} = deviceTmux();
	const values = [knownTmux(device), PROBE_SCRIPT, setting.brewDirs, socket, session, owner.value, PANE_FORMAT];
	const answer = await askDevice(tools, paths, device, STATUS, values);
	if (!answer.ok)
		return answer.unreachable
			? unreachable(answer.reason, answer.outOfReach)
			: {...failedStatus('start-error'), reason: answer.reason};
	remember(device, answer);
	return statusFrom(tools, paths, device, owner, answer);
}

/** Closes the agent's windows on its device and takes it off the list started at login. */
export async function stopOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	owner: WindowOwner,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewStatus> {
	if (device === null) return unreachable(DEVICE_REMOVED);
	const {socket, session} = deviceTmux();
	const values = [knownTmux(device), PROBE_SCRIPT, setting.brewDirs, socket, session, owner.value, PANE_FORMAT];
	const answer = await askDevice(tools, paths, device, STOP, values, TIMEOUTS.windows);
	if (!answer.ok) return notAnswered(answer);
	remember(device, answer);
	return statusFrom(tools, paths, device, owner, answer);
}

/**
 * Takes the agent off its device's login list, its window left running, so the next login doesn't start
 * it with values a save changed since its start; false when the device can't be reached.
 */
export async function holdOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	owner: WindowOwner,
): Promise<boolean> {
	if (device === null) return false;
	const answer = await askDevice(tools, paths, device, HOLD, [owner.value]);
	if (!answer.ok && !answer.unreachable) throw new Error(answer.reason);
	return answer.ok;
}

/** Puts the agent back on its device's login list as holdOnDevice found it, for a save that was refused. */
export async function restoreOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	owner: WindowOwner,
): Promise<void> {
	const answer = device === null ? null : await askDevice(tools, paths, device, RESTORE, [owner.value]);
	if (answer?.ok !== true) logger.warn('Could not put an agent back on its device’s list started at login');
}

interface PluginCopy {
	readonly path: string;
	readonly mode: string;
	readonly sum: string;
	readonly source: string;
}

function pluginCopies(answer: Answer): Array<PluginCopy> {
	return (answer.sections.get('copies') ?? '').split('\n').flatMap((line) => {
		const [mode, sum, file, encoded] = line.split('\t');
		if (!/^[0-7]{3,4}$/.test(mode ?? '') || !sum || !file || encoded === undefined) return [];
		return [{path: file, mode, sum, source: Buffer.from(encoded, 'base64').toString('utf8')}];
	});
}

/**
 * Whether the plugin is installed for the main folder, and turned on there: a copy that is the user's,
 * one installed for that folder, or one installed for another folder of its checkout (a product's
 * clone's, for an agent whose folder is inside it), among `copies`, as claude loads them
 * there; one claude lists without its files is none, and is installed again, as this Mac's start does.
 * Whichever copy claude loads there is patched (every copy in the config's cache and every one it lists
 * is), so unlike this Mac's own start, the copies that may load aren't told apart. `sameCheckout` holds
 * the folders INSPECT found in the main folder's checkout.
 */
function pluginHere(
	answer: Answer,
	realMain: string,
	copies: ReadonlyArray<PluginCopy>,
	sameCheckout: ReadonlySet<string>,
): {readonly installed: boolean; readonly enabled: boolean} {
	const entries = (discordPluginEntries(answer.sections.get('plugins') ?? '') ?? []).filter((entry) =>
		copies.some((copy) => copy.path === `${entry.installPath}/server.ts`),
	);
	const here = entries.find(
		(entry) =>
			typeof entry.projectPath !== 'string' ||
			entry.projectPath.normalize('NFC') === realMain ||
			sameCheckout.has(entry.projectPath),
	);
	return {installed: here !== undefined, enabled: here !== undefined && here.enabled !== false};
}

/** Whether SoloCrew keeps a device's SoloCrew folder's history, as `repository` there said. */
function gitFrom(answer: Answer): SoloCrewGit {
	const state = first(answer, 'git');
	if (state === 'repository' || state === 'missing') return {state};
	return {state: 'failed', reason: first(answer, 'git_reason') || 'git couldn’t start its history'};
}

/** Each copy claude may load: every one in the config's cache, and any other it lists (a moved cache), read there too. */
async function loadableCopies(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	answer: Answer,
): Promise<Array<PluginCopy>> {
	const copies = pluginCopies(answer);
	const listed = (discordPluginEntries(answer.sections.get('plugins') ?? '') ?? []).map(
		(entry) => `${entry.installPath}/server.ts`,
	);
	const elsewhere = [...new Set(listed)].filter((file) => !copies.some((copy) => copy.path === file));
	if (elsewhere.length === 0) return copies;
	const read = await askDevice(tools, paths, device, READ_COPIES, elsewhere);
	if (!read.ok) throw new Error(read.reason);
	return [...copies, ...pluginCopies(read)];
}

/** Onboarding marked complete and the main folder trusted in Claude's state file as `answer` read it. */
function preparedState(
	answer: Answer,
	trusted: ReadonlyArray<string>,
): {text: string; sum: string; mode: string} | null {
	const kind = first(answer, 'state_kind');
	if (kind !== 'missing' && kind !== 'file') {
		logger.warn('Leaving a device’s Claude state file untouched because it is not a regular file');
		return null;
	}
	let data: Record<string, unknown> = {};
	if (kind === 'file') {
		try {
			const parsed: unknown = JSON.parse(Buffer.from(answer.sections.get('state') ?? '', 'base64').toString('utf8'));
			if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
			data = parsed as Record<string, unknown>;
		} catch {
			logger.warn('Leaving a device’s Claude state file untouched because it is not a JSON object');
			return null;
		}
	}
	const merged = mergeClaudeStateData(data, trusted);
	if (merged === 'unchanged' || merged === 'invalid') return null;
	return {
		text: `${JSON.stringify(merged, null, 2)}\n`,
		sum: kind === 'file' ? first(answer, 'state_sum') : 'missing',
		mode: kind === 'file' ? first(answer, 'state_mode') : '600',
	};
}

/**
 * Prepares Claude's state file there as this Mac prepares its own: written only over what was read,
 * so a change another session made meanwhile is read and merged again, three tries at most.
 */
async function prepareStateOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	claudeConfig: string,
	realMain: string,
	inspected: Answer,
): Promise<void> {
	// The main folder and its main checkout, where Claude Code keys trust; never the home folder itself.
	const checkout = first(inspected, 'main_checkout').normalize('NFC') || null;
	const trusted = trustedFolders(realMain, checkout, first(inspected, 'real_home').normalize('NFC'));
	let read: Answer = inspected;
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const state = preparedState(read, trusted);
		if (state === null) return;
		const values = [claudeConfig, state.sum, state.text, state.mode];
		const answer = await askDevice(tools, paths, device, STATE, values, TIMEOUTS.windows);
		if (!answer.ok) break;
		if (first(answer, 'wrote') === '1') return;
		read = answer;
	}
	logger.warn('Left a device’s Claude state file as it is: another session kept changing it or held its lock');
}

/**
 * Starts the agent on its device with what this Mac's start reads (SpriteStart): the same checks,
 * bun, the plugin installed and patched (read over SSH, patched here with the same code, written back),
 * the first-run preparation, the state folder and a window with the same values, so it runs there as
 * it would here; then puts it on the list the LaunchAgent starts at login. A Steward there starts the
 * same way, marked as an agent, with `start.workspace` '': it runs in the device's SoloCrew folder,
 * which the device makes when it's missing. Either first makes that folder's history, unless it is
 * there; a start goes on when it can't.
 */
export async function startOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	owner: WindowOwner,
	start: SpriteStart,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewStatus> {
	if (device === null) return unreachable(DEVICE_REMOVED);
	const {socket, session} = deviceTmux();
	const {claudeConfig, workspace: folder} = start;
	const inspected = await askDevice(
		tools,
		paths,
		device,
		INSPECT,
		[
			PROBE_SCRIPT,
			setting.brewDirs,
			socket,
			session,
			owner.value,
			PANE_FORMAT,
			claudeConfig,
			folder,
			setting.managedSettings,
			setting.xcodeSelect,
			GIT_RULES,
			START_AGENTS_SCRIPT,
		],
		TIMEOUTS.start,
	);
	if (!inspected.ok) return notAnswered(inspected);
	// Its history made there first; nothing waits for git, so a failure is only logged.
	const git = gitFrom(inspected);
	if (git.state !== 'repository')
		logger.warn('SoloCrew keeps no history of a device’s SoloCrew folder', {state: git.state});
	// Where claude runs: an agent's main folder, or a Steward's, the SoloCrew folder there as the device said it.
	const main = folder === '' ? first(inspected, 'workspace') : folder;
	// The settings files whose env reaches claude there, in the order this Mac reads its own.
	const settings = [...inspected.sections].flatMap(([name, encoded]) =>
		name.startsWith('settings:')
			? [{path: name.slice('settings:'.length), text: Buffer.from(encoded, 'base64').toString('utf8')}]
			: [],
	);
	const pluginFolders = settings.find((file) => settingsAddPluginFolders(file.text));
	if (pluginFolders !== undefined) throw new Error(pluginFoldersProblem(pluginFolders.path));
	remember(device, inspected);
	const current = statusFrom(tools, paths, device, owner, inspected);
	if (current.problem === 'window-taken') return {...current, state: 'failed'};
	if (current.state === 'running' || current.state === 'waiting') return current;
	const [home, claude, tmux] = [first(inspected, 'home'), first(inspected, 'claude'), first(inspected, 'tmux')];
	if (claude === '' || tmux === '') return failedStatus('missing-tools');
	const signedIn = first(inspected, 'folder') === '1' && readAuthStatus(inspected.sections.get('auth') ?? '').loggedIn;
	if (!signedIn) {
		const loginCommand = deviceLoginCommand(tools, paths, device, home, claudeConfig, claude);
		return {...failedStatus('not-logged-in'), loginCommand};
	}
	// fork: what an agent on a model provider can't start without there, as this Mac's start checks its own.
	const managedFiles = managedSettingsFrom(inspected);
	const refused = providerRefusal(start.provider, start.model, {
		mac: device.name,
		lmStudio: first(inspected, 'lmstudio') === '1',
		channelsBlockedBy: channelsBlockedBy(setting.managedSettings, managedFiles),
		settings: [...settings, ...managedFiles],
	});
	if (refused !== null) return {...failedStatus(refused.problem), reason: refused.reason};
	// Made again here, it would be empty, and the agent would run there. A Steward's the device made.
	const realMain = first(inspected, 'main').normalize('NFC');
	if (realMain === '' && folder === '') throw new Error(`The SoloCrew folder ${main} couldn’t be made`);
	if (realMain === '') throw new Error(`The main folder ${main} isn’t there`);
	// Each copy claude may load is patched, or the start fails: an unpatched one sends the token to Discord.
	let copies = await loadableCopies(tools, paths, device, inspected);
	// Read once: installing or turning the plugin on there changes no copy's folder, and a copy installed
	// for the main folder counts as its own.
	const sameCheckout = new Set(inspected.values.get('same_checkout') ?? []);
	const plugin = pluginHere(inspected, realMain, copies, sameCheckout);
	const needBun = first(inspected, 'bun') === '';
	let action = '';
	if (!plugin.installed) action = 'install';
	else if (!plugin.enabled) action = 'enable';
	if (needBun || action !== '') {
		const prepared = await askDevice(
			tools,
			paths,
			device,
			PREPARE,
			[PROBE_SCRIPT, setting.brewDirs, claudeConfig, main, setting.bunDownloads, needBun ? '1' : '0', action],
			TIMEOUTS.start,
		);
		if (!prepared.ok) return notAnswered(prepared);
		if (needBun && first(prepared, 'bun') === '') return failedStatus('bun-install-failed');
		copies = await loadableCopies(tools, paths, device, prepared);
		const after = pluginHere(prepared, realMain, copies, sameCheckout);
		if (!after.installed || !after.enabled) return failedStatus('plugin-install-failed');
	}
	if (copies.length === 0) throw new Error('The Discord plugin isn’t in the Claude config’s plugin folder');
	const patched: Array<string> = [];
	for (const copy of copies) {
		const patch = patchDiscordPluginSource(copy.source);
		if (patch.status === 'incompatible') {
			logger.warn('A Discord plugin copy on a device can’t be patched', {version: copy.path.split('/').at(-2)});
			return failedStatus('plugin-incompatible');
		}
		if (patch.status === 'patched') patched.push(copy.path, copy.mode, copy.sum, patch.source);
	}
	await applyConfigFirst(start);
	// The keys the window exports, there before it opens: copied from this Mac where missing.
	await start.copyKeys?.();
	await prepareStateOnDevice(tools, paths, device, claudeConfig, realMain, inspected);
	const stateDir = `${home}/.solocrew/data/agents/${owner.value}`;
	const window = tmuxArgument(owner.name.replaceAll('#', '##'));
	const args = windowArgs(
		{
			shell: first(inspected, 'shell'),
			window: owner.name,
			claudeConfig,
			stateDir,
			// Last on the window's PATH, after the login shell's own: Homebrew's folders, Claude Code's
			// installer's and SoloCrew's bin, where its bun is.
			binDir: [setting.brewDirs, `${home}/.local/bin`, `${home}/.solocrew/bin`].filter(Boolean).join(':'),
			workspace: main,
			extraFolders: start.extraFolders,
			skipPermissions: start.skipPermissions,
			// With LM Studio, its step too: an agent its login list starts loads its model the same way. The
			// entry holds no secret, as LM Studio's token is a placeholder.
			provider: start.provider,
			model: start.model,
			effort: start.effort,
			instructions: start.instructions,
			// The device's own keys, copied there above where they were missing; their names go into the entry
			// below with the window's other values, so a start at login exports them too.
			keyDir: `${home}/.solocrew/data/keys`,
			keys: start.keys ?? [],
		},
		home,
	).map(tmuxArgument);
	// What the login script reads back with /bin/sh: what its check of the plugin runs claude with, and
	// where this start trusted the main folder for Claude Code, then the window's values as arguments.
	const trusted = first(inspected, 'main_checkout') || realMain;
	const check = `claude=${shellWord(claude)} search=${shellWord(first(inspected, 'search'))} main=${shellWord(main)} trusted=${shellWord(trusted)}`;
	const entry = `${check}\nset -- ${[tmux, socket, session, owner.value, window, claudeConfig, ...args].map(shellWord).join(' ')}\n`;
	const launched = await askDevice(
		tools,
		paths,
		device,
		LAUNCH,
		[
			...[socket, session, owner.value, tmux, window, claudeConfig, PANE_FORMAT],
			spriteEnvText(start.token, start.apiUrl),
			spriteAccessText(start.ownerId, start.channelId),
			start.skipPermissions ? CLAUDE_SETTINGS_TEXT : '',
			entry,
			START_AGENTS_SCRIPT,
			LAUNCH_AGENT_PLIST,
			String(patched.length / 4),
			...patched,
			String(copies.length),
			...copies.map((copy) => copy.path),
			...args,
		],
		TIMEOUTS.windows,
	);
	if (!launched.ok) return notAnswered(launched);
	if (first(launched, 'autostart') !== '1' && first(launched, 'window') !== '') {
		logger.warn('Could not put an agent on its device’s list started at login');
	}
	if (launched.values.has('window_failed')) return failedStatus('tmux-failed', first(launched, 'window_failed'));
	return statusFrom(tools, paths, device, owner, launched, tmux);
}

/** The Claude configs a device listed, then those its agents use there. */
export function offeredConfigs(answer: Answer, recorded: ReadonlyArray<string>): Array<string> {
	return [...new Set([...(answer.values.get('config') ?? []), ...recorded])].filter(isAbsolutePathValue);
}

/** The Claude configs a device offers, then those its agents use there. */
export async function deviceClaudeConfigs(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	recorded: ReadonlyArray<string>,
): Promise<Array<string>> {
	const answer = await askDevice(tools, paths, device, CONFIGS, []);
	if (!answer.ok) throw notReached(device, answer);
	return offeredConfigs(answer, recorded);
}

/**
 * Makes harness/<platform>/<name> in the device's SoloCrew folder for a config of its own, unless a folder
 * of that name is there, which is then the one to choose; with the configs the device offers for that
 * platform, read again (for Claude, those its agents use there too). A Grok config the app manages gets
 * GROK_CONFIG as its config.toml unless something is there by that name. `name` is one isNewConfigName
 * takes, and goes there only as one of the script's values.
 */
export async function newDeviceConfig(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	name: string,
	recorded: ReadonlyArray<string>,
	platform: SoloCrewPlatform = 'claude',
): Promise<SoloCrewNewConfig> {
	const values = [name, platform, PLATFORMS[platform].defaultHome, platform === 'grok' ? GROK_CONFIG : ''];
	const answer = await askDevice(tools, paths, device, NEW_CONFIG, values);
	if (!answer.ok) return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: answer.reason};
	const listed = answer.values.get('config') ?? [];
	const folder = first(answer, 'new');
	// On a volume that ignores case (macOS's default), Writer there is the folder asked for as writer.
	const config =
		listed.find((each) => each === folder) ?? listed.find((each) => each.toLowerCase() === folder.toLowerCase());
	if (config === undefined) return {outcome: 'failed', reason: `${folder} isn’t among the configs there`};
	const outcome = answer.values.has('made') ? 'created' : 'exists';
	// Only Claude configs are recorded with the device's agents and Steward.
	return {outcome, config, configs: offeredConfigs(answer, platform === 'claude' ? recorded : [])};
}

/** A Claude config's check on the device, as checkSprite checks one here, with Homebrew and git besides. */
export async function checkOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	claudeConfig: string,
	recorded: ReadonlyArray<string>,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewCheck> {
	const answer = await askDevice(tools, paths, device, CHECK, [
		claudeConfig,
		PROBE_SCRIPT,
		setting.brewDirs,
		setting.xcodeSelect,
		setting.managedSettings,
		...recorded,
	]);
	if (!answer.ok) throw notReached(device, answer);
	if (answer.values.has('unknown')) throw new Error('Unknown Claude config');
	remember(device, answer);
	const claude = first(answer, 'claude');
	const missing = TOOLS.filter((tool) => first(answer, tool) === '');
	const loginCommand = deviceLoginCommand(tools, paths, device, first(answer, 'home'), claudeConfig, claude);
	// Said apart from `missing`: nothing waits for git, nor for what an agent on a model provider needs there.
	const there = {
		homebrew: first(answer, 'brew') !== '',
		git: first(answer, 'git_path') !== '',
		lmStudio: first(answer, 'lmstudio') === '1',
		providerChannelsBlockedBy: channelsBlockedBy(setting.managedSettings, managedSettingsFrom(answer)),
	};
	if (claude === '')
		return {missing, loggedIn: null, subscription: null, pluginInstalled: null, loginCommand, ...there};
	if (first(answer, 'folder') !== '1') {
		return {missing, loggedIn: false, subscription: null, pluginInstalled: false, loginCommand, ...there};
	}
	const auth = readAuthStatus(answer.sections.get('auth') ?? '');
	const pluginInstalled = (discordPluginEntries(answer.sections.get('plugins') ?? '') ?? []).length > 0;
	return {...auth, missing, pluginInstalled, loginCommand, ...there};
}

/** The managed settings a script's managed_settings reported, in its order, for channelsBlockedBy. */
function managedSettingsFrom(answer: Answer): Array<SettingsText> {
	return (answer.sections.get('managed') ?? '').split('\n').flatMap((line): Array<SettingsText> => {
		const [kind, name, text] = line.split('\t');
		if (name === undefined || name === '') return [];
		const file = Buffer.from(name, 'base64').toString('utf8');
		if (kind === 'unreadable') return [{path: file, text: null}];
		// An empty file's line ends in its tab, which the answer loses when that line is the section's last.
		return kind === 'file' ? [{path: file, text: Buffer.from(text ?? '', 'base64').toString('utf8')}] : [];
	});
}

/**
 * The LLMs LM Studio has on the device, as lmStudioModelsHere lists this Mac's (LMSTUDIO_MODELS); `seconds`
 * is how long lms gets there.
 */
export async function lmStudioModelsOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	seconds = LMSTUDIO_LIST_MS / 1000,
): Promise<SoloCrewLmStudioModels> {
	const answer = await askDevice(tools, paths, device, LMSTUDIO_MODELS, [String(seconds)]);
	if (!answer.ok) throw new Error(`Couldn’t reach ${device.name}: ${answer.reason}`);
	if (answer.values.has('missing')) return {installed: false, models: [], reason: null};
	const decoded = (section: string) => Buffer.from(answer.sections.get(section) ?? '', 'base64').toString('utf8');
	const code = Number(first(answer, 'code'));
	// Ended by the script's watchdog (SIGTERM): no answer in time, as this Mac's own run says.
	// ponytail: an lms that ends with 143 by itself reads as that too.
	return readLmStudioList(code === 143 ? null : code, decoded('list'), decoded('error'));
}

/**
 * Makes the device's SoloCrew folder's history unless it is there (REPOSITORY), as right after it is
 * paired and when the Devices tab shows it; says whether it is.
 */
export async function repositoryOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewGit> {
	const values = [PROBE_SCRIPT, setting.brewDirs, setting.xcodeSelect, GIT_RULES, START_AGENTS_SCRIPT];
	const answer = await askDevice(tools, paths, device, REPOSITORY, values);
	if (!answer.ok) throw notReached(device, answer);
	return gitFrom(answer);
}

// The devices this Mac installs something on now: one install each at a time, as two would run brew, or
// Homebrew's installer, there at once.
// ponytail: this Mac's own installs only, refused before reaching the device; there, HOMEBREW_LOCK keeps
// Homebrew's installer and brew apart from another Mac's, or from one that runs on after this Mac stopped
// waiting for it; Claude Code's installer isn't kept apart.
const installing = new Set<string>();

async function oneInstallOn<T>(device: SoloCrewDeviceRecord, install: () => Promise<T>): Promise<T> {
	if (installing.has(device.id)) throw new Error(`Another install is under way on ${device.name}`);
	installing.add(device.id);
	try {
		return await install();
	} finally {
		installing.delete(device.id);
	}
}

/** Installs Claude Code, tmux or git on the device; why not, when it couldn't. */
export async function installOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	tool: SoloCrewDeviceTool,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<void> {
	const values = [tool, PROBE_SCRIPT, setting.brewDirs, setting.claudeInstallerUrl, setting.xcodeSelect];
	const answer = await oneInstallOn(device, () => askDevice(tools, paths, device, INSTALL, values, TIMEOUTS.install));
	if (!answer.ok) throw new Error(answer.reason);
	if (first(answer, 'path') === '') throw new Error(`No ${tool} was found after installing it`);
}

// Nothing there prints the password, but what comes back is shown: it never holds it.
const hidden = (text: string, password: string) => text.replaceAll(password, '…');

/**
 * Why a script with SUDO_SETUP failed, from its error section: the last lines of what the step that failed
 * printed on its error output, the password hidden before they are trimmed, as one may start or end with a
 * space.
 */
function sudoFailure(answer: Answer, password: string): string {
	const error = Buffer.from(answer.sections.get('error') ?? '', 'base64').toString('utf8');
	const lines = lastLines(hidden(error, password));
	return lines === '' ? 'It printed nothing on its error output' : lines;
}

/**
 * Installs Homebrew, then tmux, on the device (HOMEBREW) with the password of its account there, which
 * goes there only in the script on ssh's standard input and isn't kept once the call ends.
 */
export async function installHomebrewOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	password: string,
	setting: DeviceSetting = DEVICE_SETTING,
	timeoutMs: number = TIMEOUTS.homebrew,
): Promise<SoloCrewHomebrewInstall> {
	const values = [PROBE_SCRIPT, setting.brewDirs, setting.homebrewInstallerUrl, setting.sudo, setting.dseditgroup];
	const answer = await oneInstallOn(device, () =>
		askDevice(tools, paths, device, HOMEBREW, [...values, password], timeoutMs),
	);
	if (!answer.ok) {
		if (answer.reason === NO_ANSWER) return {outcome: 'timeout', reason: null};
		return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: hidden(answer.reason, password)};
	}
	const outcome = first(answer, 'outcome');
	if (outcome === 'not-admin' || outcome === 'wrong-password' || outcome === 'busy') return {outcome, reason: null};
	if (outcome === 'failed') return {outcome, reason: sudoFailure(answer, password)};
	if (outcome === 'installed' && first(answer, 'path') !== '') return {outcome, reason: null};
	return {outcome: 'failed', reason: 'No tmux was found after installing it'};
}

/**
 * Keeps the device from going to sleep by itself on power (KEEP_AWAKE) with the password of its account
 * there, which goes there only in the script on ssh's standard input and isn't kept once the call ends.
 */
export async function keepAwakeOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	password: string,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewKeepAwake> {
	const values = [setting.sudo, setting.dseditgroup, setting.pmset, password];
	const answer = await askDevice(tools, paths, device, KEEP_AWAKE, values);
	if (!answer.ok) {
		const reason = hidden(answer.reason, password);
		if (!answer.unreachable) return {outcome: 'failed', reason};
		// Nothing changed only when ssh turned the login away before the script ran: Remote Login off, the key
		// refused, another host key, or a connection it never made, as its own words show: "ssh: connect to host
		// <host> port 22: <why>" (timed out, no route, a network it can't reach) or a name it couldn't resolve.
		// Any other way it failed, pmset may have run there: a login this Mac's own time limit ended got through
		// (ssh's ConnectTimeout bounds the connection and its handshake), and a session that timed out later,
		// which sshProblem reads as offline too ("packet_write_wait: Connection to <host> port 22: Operation
		// timed out", say), one that dropped, or an ssh failure of no known kind can come while the script runs.
		const turnedAway =
			answer.problem === 'remote-login-off' ||
			answer.problem === 'denied' ||
			answer.problem === 'host-key-changed' ||
			(answer.problem === 'offline' && /connect to host|Could not resolve hostname/.test(answer.reason));
		return {outcome: turnedAway ? 'unreachable' : 'unconfirmed', reason};
	}
	const outcome = first(answer, 'outcome');
	if (outcome === 'done' || outcome === 'wrong-password' || outcome === 'not-admin') return {outcome, reason: null};
	return {outcome: 'failed', reason: sudoFailure(answer, password)};
}

/**
 * After how many minutes without use a Mac goes to sleep by itself on power, from what `pmset -g custom`
 * prints: the `sleep` of its AC Power part (a desktop Mac's only one; a laptop's Battery Power part is left
 * out), 0 for never; null when it says none.
 */
export function sleepMinutes(custom: string): number | null {
	let ac = false;
	for (const line of custom.split('\n')) {
		// A part's name starts its line, and its settings are indented under it; "Sleep On Power Button" isn't one.
		if (!/^\s/.test(line)) ac = line.trim() === 'AC Power:';
		const sleep = ac ? /^\s+sleep\s+(\d+)(\s|$)/.exec(line) : null;
		if (sleep?.[1] !== undefined) return Number(sleep[1]);
	}
	return null;
}

/** What SLEEP found there, each part unknown (null) unless it read cleanly. */
function sleepFrom(answer: Answer): SoloCrewDeviceSleep {
	const status = first(answer, 'auto_login_status');
	let autoLogin: boolean | null = null;
	// No such key there: nobody logs in by itself. Any other failure, a preference defaults can't read, is unknown.
	if (status === 'missing') autoLogin = false;
	// Compared with the account's name as sshd gave it to the login, as the login window keeps it.
	else if (status === '0' && first(answer, 'user') !== '')
		autoLogin = first(answer, 'auto_login') === first(answer, 'user');
	const fileVault = (answer.sections.get('filevault') ?? '').split('\n')[0];
	let on: boolean | null = null;
	if (fileVault === 'FileVault is On.') on = true;
	else if (fileVault === 'FileVault is Off.') on = false;
	return {sleepMinutes: sleepMinutes(answer.sections.get('pmset') ?? ''), autoLogin, fileVault: on};
}

/**
 * When the device goes to sleep by itself, whether the account this Mac uses there logs in by itself after a
 * restart, and whether FileVault is on (SLEEP): read-only, without an administrator.
 */
export async function sleepOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewDeviceSleep> {
	const answer = await askDevice(tools, paths, device, SLEEP, [setting.pmset, setting.defaults, setting.fdesetup]);
	if (!answer.ok) throw notReached(device, answer);
	return sleepFrom(answer);
}

// Each device's last folder listing, so each pause in typing a filter doesn't log in there again.
// ponytail: in memory, half a minute; a folder made or removed from here reads it afresh.
const folderListings = new Map<string, {readonly at: number; readonly listing: Promise<Answer>}>();

function folderListing(tools: DeviceTools, paths: SoloCrewPaths, device: SoloCrewDeviceRecord): Promise<Answer> {
	const kept = folderListings.get(device.id);
	if (kept !== undefined && Date.now() - kept.at < 30_000) return kept.listing;
	const listing = askDevice(tools, paths, device, FOLDERS, []).then((answer) => {
		if (!answer.ok) throw notReached(device, answer);
		return answer;
	});
	folderListings.set(device.id, {at: Date.now(), listing});
	listing.catch(() => {
		if (folderListings.get(device.id)?.listing === listing) folderListings.delete(device.id);
	});
	return listing;
}

/** The folders under the device's workspace whose path holds `filter`, as listWorkspaceFolders lists this Mac's. */
export async function listDeviceFolders(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	filter: string,
): Promise<SoloCrewFolders> {
	const answer = await folderListing(tools, paths, device);
	const root = first(answer, 'root');
	const needle = filter.normalize('NFC').toLowerCase();
	const entries = Buffer.from(answer.sections.get('folders') ?? '', 'base64')
		.toString('utf8')
		.split('\0');
	// Each path ends with a NUL: after the last is nothing, or a path the listing's cap cut.
	entries.pop();
	// The shallowest first, as this Mac's walk keeps them when the list is cut short.
	const depth = (folder: string) => folder.split('/').length;
	const found = entries
		.filter((folder) => folder.startsWith(`${root}/`) && isAbsolutePathValue(folder))
		.map((folder) => folder.slice(root.length + 1))
		.filter((relative) => relative.normalize('NFC').toLowerCase().includes(needle))
		.sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
	return {
		root,
		folders: found.slice(0, FOLDER_LIMITS.folders).sort(),
		truncated: answer.values.has('truncated') || found.length > FOLDER_LIMITS.folders,
	};
}

/**
 * Makes workspace/<name> (a path, isFolderPath) on the device with its parents unless it is there; its
 * path, and the path's folders it made, the deepest first, both as a save keeps them.
 */
export async function createDeviceFolder(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	name: string,
): Promise<{readonly folder: string; readonly made: ReadonlyArray<string>}> {
	folderListings.delete(device.id);
	// Again once it ends: a listing read meanwhile may have kept the folders as they were.
	const answer = await askDevice(tools, paths, device, CREATE_FOLDER, [name]).finally(() =>
		folderListings.delete(device.id),
	);
	if (!answer.ok) throw answer.unreachable ? notReached(device, answer) : new Error(answer.reason);
	// No more than the path's own folders, the most it can have made: only these are ever taken back.
	const made = (answer.values.get('made') ?? []).slice(0, name.split('/').length);
	return {folder: first(answer, 'folder'), made};
}

/**
 * Takes back `folders` on the device, those createDeviceFolder made, given the deepest first as it gave
 * them: each while it is still that folder inside the workspace and empty (REMOVE_FOLDER).
 */
export async function removeDeviceFolder(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	folders: ReadonlyArray<string>,
): Promise<void> {
	folderListings.delete(device.id);
	await askDevice(tools, paths, device, REMOVE_FOLDER, folders).finally(() => folderListings.delete(device.id));
}

/**
 * The main folder as a save keeps it on the device (null when it isn't one), which of `folders` are
 * folders the account can list there, and which are folders it can't.
 */
export async function devicePaths(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	main: string,
	folders: ReadonlyArray<string>,
): Promise<{
	readonly main: string | null;
	readonly folders: ReadonlySet<string>;
	readonly unreadable: ReadonlySet<string>;
}> {
	const answer = await askDevice(tools, paths, device, PATHS, [main, ...folders]);
	if (!answer.ok) throw notReached(device, answer);
	return {
		main: answer.values.get('main')?.[0] ?? null,
		folders: new Set(answer.values.get('folder') ?? []),
		unreadable: new Set(answer.values.get('unreadable') ?? []),
	};
}

// fork: the device's keys (SoloCrewKeys), in its SoloCrew state folder, one file each, named after the key.
const KEY_DIR = 'd="$HOME/.solocrew/data/keys"';

// Which of the keys named (each one isKeyName takes, so a plain file name) are there: a file, links followed,
// as the window script tells one. No keys folder holds none; one the account can't search fails, since there
// a key it holds would look missing and setKey would skip that Mac, which then keeps the old value. So does
// one inside a ~/.solocrew or data folder the account can't search, where -e can't see the keys folder at
// all: each is checked from the top down, so the first that can't be searched fails before a -e below it can
// mislead.
const KEYS_ON = `${KEY_DIR}
for a in "$HOME/.solocrew" "$HOME/.solocrew/data" "$d"; do
	[ ! -e "$a" ] || { [ -d "$a" ] && [ -x "$a" ]; } || { echo "Couldn’t read the keys folder" >&2; exit 3; }
done
section values
for k in "$@"; do [ -f "$d/$k" ] && say set "$k"; done
finish`;

// Keys written there with put, a name and its value in base64 for each, as setKey writes one and a start
// copies one. A value is never printed, nor in a program's arguments: printf is the shell's own, base64 reads
// it on its standard input and put is a shell function. A value has no newline or NUL, so $(…) keeps it whole.
// A key that can't be written (a folder by its name, say) is said by name and the others are still written;
// then the script fails.
// ponytail: the app keeps stderr's last line, so of two keys that fail it names the last; one line naming
// them all if that matters.
const PUT_KEYS = `${KEY_DIR}
mkdir -p "$d" && chmod 700 "$d" || exit 3
bad=
while [ $# -gt 1 ]; do
	v=$(printf '%s' "$2" | /usr/bin/base64 -D) && put "$d/$1" 600 "$v" || { echo "Couldn’t write the key $1" >&2; bad=1; }
	shift 2
done
[ -z "$bad" ] || exit 3
finish`;

const REMOVE_KEY = `${KEY_DIR}
rm -f "$d/$1" || { echo "Couldn’t remove the key $1" >&2; exit 3; }
finish`;

/** What a key's write or removal on the device came to, as setKey and removeKey answer for each Mac. */
function keyChange(device: SoloCrewDeviceRecord, answer: DeviceAnswer, done: 'set' | 'removed'): SoloCrewKeyChange {
	if (answer.ok) return {device: device.id, outcome: done, reason: null};
	return {device: device.id, outcome: answer.unreachable ? 'unreachable' : 'failed', reason: answer.reason};
}

/** Which of `keys` (isKeyName's) the device holds, or why it couldn't say. */
export async function keysOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	keys: ReadonlyArray<string>,
): Promise<SoloCrewKeysOn> {
	const answer = await askDevice(tools, paths, device, KEYS_ON, keys);
	if (!answer.ok) return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: answer.reason};
	const set = new Set(answer.values.get('set') ?? []);
	return {outcome: 'listed', keys: keys.map((key) => ({key, state: set.has(key) ? 'set' : 'missing'}))};
}

/**
 * A new value for key `key`, sent to the device only while it holds that key, so a replaced key reaches the
 * Macs that use it and no other: one that doesn't hold it is `missing`, and gets it with a start that needs
 * it (copyKeysTo).
 */
export async function setKeyOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	key: string,
	value: string,
): Promise<SoloCrewKeyChange> {
	const on = await keysOnDevice(tools, paths, device, [key]);
	if (on.outcome !== 'listed') return {device: device.id, outcome: on.outcome, reason: on.reason};
	if (on.keys[0]?.state !== 'set') return {device: device.id, outcome: 'missing', reason: null};
	const values = [key, Buffer.from(value).toString('base64')];
	return keyChange(device, await askDevice(tools, paths, device, PUT_KEYS, values), 'set');
}

/** Takes key `key` off the device. */
export async function removeKeyOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	key: string,
): Promise<SoloCrewKeyChange> {
	return keyChange(device, await askDevice(tools, paths, device, REMOVE_KEY, [key]), 'removed');
}

/**
 * Before a start there: each of `keys` the device lacks, copied from this Mac, with the script setKey writes
 * one with. One that neither Mac holds, or that this Mac can't read, is logged by name, and the agent starts
 * without it. Nothing here fails the start, which says itself when it can't reach the device.
 */
export async function copyKeysTo(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	keys: ReadonlyArray<string>,
): Promise<void> {
	const on = await keysOnDevice(tools, paths, device, [...new Set(keys)]);
	if (on.outcome !== 'listed') {
		logger.warn('Could not ask a device which of a start’s keys it holds', {outcome: on.outcome, reason: on.reason});
		return;
	}
	const missing = on.keys.flatMap((each) => (each.state === 'missing' ? [each.key] : []));
	// A key this Mac can't read (an unreadable file, a folder by its name) counts as one it doesn't hold: the
	// start goes on without it.
	const read = await Promise.all(
		missing.map(async (key) => ({key, value: await readKeyHere(paths, key).catch(() => null)})),
	);
	const lacking = read.flatMap(({key, value}) => (value === null ? [key] : []));
	if (lacking.length > 0) logger.warn('Starting without keys neither this Mac nor the device holds', {keys: lacking});
	const copies = read.flatMap(({key, value}) => (value === null ? [] : [key, value.toString('base64')]));
	if (copies.length === 0) return;
	const put = await askDevice(tools, paths, device, PUT_KEYS, copies);
	if (!put.ok) logger.warn('Could not copy a start’s keys to its device', {reason: put.reason});
}
