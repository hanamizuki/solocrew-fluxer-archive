// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder's sync on this Mac, and its connection to a private GitHub repository. Like
// Dropbox, everything in the folder syncs, all the time, but sign-ins, conversations, caches, keys, files
// over 100 MB and repositories of their own: a fixed /bin/sh script (SYNC_SCRIPT), run every minute by a
// LaunchAgent while the folder has a history (SoloCrewGit), commits it, and once the folder is connected
// to GitHub, fetches, merges the other Macs' commits with this Mac's (a conflict keeps both) and pushes,
// with a deploy key of this Mac's own. The app connects it with the GitHub CLI's sign-in on this
// Mac, run as `gh api` with fixed arguments, and never sees the token.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import {SSH_UNSAFE_PATH} from '@electron/main/SoloCrewDevices';
import {findGit, GIT_RULES, gitEnvironment, HISTORY, ONE_OFF, sameFolder} from '@electron/main/SoloCrewGit';
import {relativeInside, type SoloCrewPaths} from '@electron/main/SoloCrewHome';
import {shellWord} from '@electron/main/SoloCrewRemote';
import {findOnPath, type RunResult, recentPath, run} from '@electron/main/SoloCrewSprite';
import {
	isRepositoryName,
	type SoloCrewConnect,
	type SoloCrewGitHub,
	type SoloCrewSyncStatus,
	type SoloCrewWorkspaceRemote,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

/** The LaunchAgent that runs the sync every minute. */
export const SYNC_LABEL = 'tw.hanamizuki.solocrew.workspace-sync';
// The SoloCrew app's bundle ID (electron-builder.config.cjs), which Login Items shows the job under.
const BUNDLE_ID = 'tw.hanamizuki.solocrew.desktop';
/** This Mac's name in commits, conflict copies and its deploy key's title, in SoloCrew's own folder. */
export const MACHINE_NAME = 'machine-name';
const SCRIPT = 'workspace-sync.sh';
/** What the last sync did. */
export const SYNC_STATUS = 'workspace-sync.json';
/** The Claude configs the app knows inside the SoloCrew folder, as lines the sync copies into info/exclude. */
export const CONFIG_EXCLUDE = 'solocrew-exclude';
/** The folder's built-in rules (GIT_RULES), which the sync copies into info/exclude too. */
export const BUILT_IN_RULES = 'solocrew-rules';
/** The SoloCrew folder's default repository, under the account. */
export const DEFAULT_REPOSITORY = 'solocrew-workspace';

/** Where the sync's tools and files are; tests point these at fakes and folders of their own. */
export interface SyncSetting {
	readonly launchctl: string;
	readonly launchAgents: string;
	/**
	 * The SoloCrew home the account's job belongs to: one label, one job. Another (a test's, a build run
	 * with SOLOCREW_HOME) gets the script, for the app's own runs, but never the job.
	 */
	readonly jobHome: string;
	readonly uid: number;
	readonly scutil: string;
	readonly sshKeygen: string;
	/** The GitHub CLI, from the login shell's PATH as tmux and claude are found; null when it isn't there. */
	readonly gh: () => Promise<string | null>;
	/** The git the folder's history is kept with (SoloCrewGit's findGit). */
	readonly git: () => Promise<string | null>;
	/** The remote a repository (`owner/name`) is pushed to. */
	readonly remoteUrl: (repository: string) => string;
}

export function syncSetting(): SyncSetting {
	// The account's own home, from its record rather than HOME, which a test or a shell may point elsewhere.
	const home = os.userInfo().homedir;
	return {
		launchctl: '/bin/launchctl',
		launchAgents: path.join(home, 'Library', 'LaunchAgents'),
		jobHome: path.join(home, '.solocrew'),
		uid: process.getuid?.() ?? 0,
		scutil: '/usr/sbin/scutil',
		sshKeygen: '/usr/bin/ssh-keygen',
		gh: async () => findOnPath('gh', await recentPath()),
		git: () => findGit(recentPath),
		remoteUrl: (repository) => `git@github.com:${repository}.git`,
	};
}

const LOCAL_HOST_NAME = /^[A-Za-z0-9-]{1,63}$/;
// As agents' and devices' names are compared.
const fold = (name: string) => name.normalize('NFC').toLowerCase();
const lastLine = (text: string) => text.trim().split('\n').at(-1)?.trim() ?? '';

/**
 * This Mac's name, as `~/.solocrew/machine-name` keeps it: its LocalHostName, read once and never
 * changed after (renaming the Mac doesn't rename its history), with -2, -3… when a paired device has that
 * name, folded as device names are compared.
 */
export async function machineName(
	paths: SoloCrewPaths,
	devices: ReadonlyArray<{readonly name: string}>,
	setting: SyncSetting = syncSetting(),
): Promise<string> {
	const file = path.join(paths.home, MACHINE_NAME);
	const read = async () => (await fs.readFile(file, 'utf8').catch(() => '')).split('\n')[0]?.trim() ?? '';
	const kept = await read();
	if (kept !== '') return kept;
	const asked = await run(setting.scutil, ['--get', 'LocalHostName'], process.env, 15_000);
	const base = asked.code === 0 && LOCAL_HOST_NAME.test(asked.stdout.trim()) ? asked.stdout.trim() : 'Mac';
	const taken = new Set(devices.map((device) => fold(device.name)));
	let name = base;
	for (let n = 2; taken.has(fold(name)); n += 1) name = `${base}-${n}`;
	await fs.mkdir(paths.home, {recursive: true, mode: 0o700});
	// Only where none is: another try writing one at the same moment keeps its own.
	await fs.writeFile(file, `${name}\n`, {mode: 0o600, flag: 'wx'}).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'EEXIST') throw error;
	});
	return (await read()) || name;
}

/**
 * The info/exclude lines for the Claude configs the app knows that sit in `folder` other than right in
 * harness/claude/ (a config a user added in workspace/, say, or inside another config's skills/): the whole
 * folder, so its conversations and sign-ins never go in. Anchored, with git's wildcards escaped; one per
 * config, by its real path. A config that is the folder itself is refused: its sign-in and conversations
 * would be all through the folder.
 */
export async function configExcludes(folder: string, configs: ReadonlyArray<string>): Promise<string> {
	const real = await fs.realpath(folder);
	const lines = new Set<string>();
	for (const config of configs) {
		const target = await fs.realpath(config).catch(() => config);
		if (path.relative(real, target) === '')
			throw new Error('A Claude config SoloCrew knows is the SoloCrew folder itself');
		const inside = relativeInside(real, target);
		if (inside === null) continue;
		const relative = inside.split(path.sep).join('/');
		// One right in harness/claude/ is tracked by allowlist already (GIT_RULES): only its instructions,
		// settings and skills go in.
		if (/^harness\/claude\/[^/]+$/.test(relative)) continue;
		lines.add(`/${relative.replace(/[[\]\\*?]/g, '\\$&')}/`);
	}
	return [...lines]
		.sort()
		.map((line) => `${line}\n`)
		.join('');
}

// The sync, as launchd and the app run it: `/bin/sh <SOLOCREW_HOME>/workspace-sync.sh <SOLOCREW_HOME>`, and
// `now` after that for the app's own run, which waits a minute for the folder's lock rather than give the
// round up. The app writes it with the git to run in front (syncScript), so a new git changes the script,
// never the LaunchAgent.
export const SYNC_SCRIPT = String.raw`# SoloCrew: syncs the SoloCrew folder. Run every minute by the LaunchAgent ${SYNC_LABEL}
# and by the SoloCrew app, which writes this file, with the git line above, and writes it again when either
# changes. $1 is SoloCrew's own folder: the folder's history (workspace.git), this Mac's name
# (machine-name) and what the last sync did (workspace-sync.json). Holding the folder's lock (the task
# tool's), it leaves out what mustn't go in, commits the rest and, with a remote, fetches, merges the other
# Macs' commits with this Mac's (a conflict keeps both, this Mac's beside the other's) and pushes.
#
# It runs itself again for the steps that take paths as NUL-separated lists (xargs -0 gives each its own
# argument, so any name comes through; those take the step's name as $2), and git merge-index runs it for
# each path both sides changed, with SOLOCREW_SYNC_RESOLVE set.
if [ -n "${'$'}{SOLOCREW_SYNC_RESOLVE:-}" ]; then home=$SOLOCREW_SYNC_RESOLVE mode=resolve
else home=$1 mode=${'$'}{2:-run}; fi
case $0 in /*) self=$0 ;; *) self=$PWD/$0 ;; esac
PATH=/usr/bin:/bin:/usr/sbin:/sbin; export PATH
dir=$home/workspace.git
[ -n "$home" ] && [ -d "$dir" ] || exit 2
# Each run's scratch files are its own, in a folder named by its process: the steps it runs again and
# merge-index's get its name.
case $mode in run | now) t=$dir/solocrew-sync.$$/t ;; *) t=${'$'}{SOLOCREW_SYNC_TEMP:?} ;; esac
# None of the environment's git settings, which could name another repository, index or author, nor the
# account's own; no prompt, editor, hook or signature; git's own words in English; SoloCrew as committer.
for v in $(env | sed -n 's/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true LC_ALL=C
GIT_AUTHOR_EMAIL=noreply@solocrew.invalid GIT_COMMITTER_NAME=SoloCrew GIT_COMMITTER_EMAIL=noreply@solocrew.invalid
export GIT_CONFIG_GLOBAL GIT_CONFIG_NOSYSTEM GIT_TERMINAL_PROMPT GIT_EDITOR LC_ALL GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
umask 077
g() { "$git" -c commit.gpgsign=false -c core.hooksPath=/dev/null -c core.fsmonitor=false --git-dir="$dir" --work-tree=. "$@"; }
# git with the index at $1. In a subshell: /bin/sh keeps (and exports) an assignment made in front of a
# function's call, so GIT_INDEX_FILE=… g would leave the merge's index behind for every git after it.
gi() { (GIT_INDEX_FILE=$1; export GIT_INDEX_FILE; shift; g "$@"); }
nl='
'
# The files over 100 MB among the ./-prefixed paths given (so no name reads as one of find's options),
# each printed as git names it, with a NUL after it. A link is never followed or weighed.
big() {
	[ $# -gt 0 ] || return 0
	find "$@" -prune -type f -size +100M -exec /bin/sh -c 'for p; do printf "%s\0" "${'$'}{p#./}"; done' sh {} + 2> /dev/null
	return 0
}
# Whether the settings.json $1 stays on this Mac: one with any entry in its env, whatever it is (a key, a
# header that carries one, a URL with a password), or any header an HTTP hook sends (an Authorization,
# say), or one that can't be told: not JSON, or an env that isn't an object. The rest goes in.
secret() {
	j=$(plutil -convert json -o - "$1" 2> /dev/null) || return 0
	if e=$(plutil -type env "$1" 2> /dev/null); then
		[ "$e" = dictionary ] && [ "$(plutil -extract env json -o - "$1" 2> /dev/null)" = '{}' ] || return 0
	fi
	# plutil's JSON has no spaces, and a quote inside a string comes escaped.
	case $j in *'"headers":{"'*) return 0 ;; esac
	return 1
}
# A config's settings.json, or a project's .claude/settings.json (Claude Code reads both), by any case: a
# Mac's disk finds Settings.json for it, and so does Claude Code.
settings_json='[Hh][Aa][Rr][Nn][Ee][Ss][Ss]/[Cc][Ll][Aa][Uu][Dd][Ee]/*/[Ss][Ee][Tt][Tt][Ii][Nn][Gg][Ss].[Jj][Ss][Oo][Nn]'
project_json='[.][Cc][Ll][Aa][Uu][Dd][Ee]/[Ss][Ee][Tt][Tt][Ii][Nn][Gg][Ss].[Jj][Ss][Oo][Nn]'
config_settings() {
	case $1 in $project_json | */$project_json) return 0 ;; $settings_json) ;; *) return 1 ;; esac
	r=${'$'}{1#*/}; r=${'$'}{r#*/}
	case $r in */*/*) return 1 ;; esac
}
# The conflict copy's name for path $1, with $2 (" 2", " 3"…) when another file has the first.
copy_of() {
	b=${'$'}{1##*/} d=${'$'}{1%"${'$'}{1##*/}"}
	case $b in
	?*.*) s=${'$'}{b%.*} x=.${'$'}{b##*.} ;;
	*) s=$b x= ;;
	esac
	x=" ($SOLOCREW_SYNC_COPY$2)$x"
	# A name over 255 bytes can't be written (LC_ALL=C counts bytes): the name before the suffix gives
	# way, at a character's end.
	n=$((255 - ${'$'}{#x})); [ "$n" -gt 0 ] || n=1
	[ "${'$'}{#s}" -le "$n" ] || s=$(printf '%s' "$s" | head -c "$n" | iconv -c -f UTF-8 -t UTF-8)
	printf '%s%s%s' "$d" "$s" "$x"
}
# Whether something has path $1 already: the merge being made, or the folder.
taken() {
	g ls-files --error-unmatch -- ":(literal)$1" > /dev/null 2>&1 || [ -e "./$1" ] || [ -L "./$1" ]
}
case $mode in
scan)
	# Untracked paths as git lists them: a folder git doesn't go into, a repository of its own, on fd 3; a
	# key file on fd 4; a file over 100 MB on fd 1.
	shift 2; n=$#
	while [ "$n" -gt 0 ]; do
		p=$1; shift; n=$((n - 1))
		case $p in
		*/) printf '%s\0' "$p" >&3 ;;
		*) case ${'$'}{p##*/} in
			id_ecdsa* | id_dsa* | .netrc | .git-credentials | .npmrc | .pypirc | *.jks | *.keystore | *.pfx) printf '%s\0' "$p" >&4 ;;
			*) set -- "$@" "./$p" ;;
			esac ;;
		esac
	done
	big "$@"; exit 0 ;;
big)
	shift 2; n=$#
	while [ "$n" -gt 0 ]; do set -- "$@" "./$1"; shift; n=$((n - 1)); done
	big "$@"; exit 0 ;;
lines)
	# An info/exclude line for each path, anchored, with git's wildcards escaped; one with a line end in
	# it, which no line can hold, goes on fd 3, to be left out by pathspec instead.
	shift 2
	for p; do
		case $p in *"$nl"*) printf '%s\0' "$p" >&3; continue ;; esac
		printf '/%s\n' "$p" | sed -e 's/[][\\*?]/\\&/g' -e 's/ $/\\ /'
	done; exit 0 ;;
spec)
	prefix=$3; shift 3
	for p; do printf '%s%s\0' "$prefix" "$p"; done; exit 0 ;;
staged)
	# Each staged path given whose blob is over 100 MB, on fd 1, or which is a config's settings.json
	# whose staged version stays on this Mac (above), on fd 3: what grew, or got an env, since the checks.
	shift 2
	for p; do
		s=$(g cat-file -s ":$p" 2> /dev/null) || continue
		if [ "$s" -gt 104857600 ]; then printf '%s\0' "$p"; continue; fi
		! config_settings "$p" || { g cat-file blob ":$p" > "$t.json" && secret "$t.json" && printf '%s\0' "$p" >&3; }
	done; exit 0 ;;
locked)
	# Each path the switch would change that it can't: a file Finder locked (or one marked append-only),
	# or the nearest folder above it that is there being locked or not writable. git switches all the same
	# and says it did, the file left as it was.
	shift 2; seen= seen_ok=
	for p; do
		d=${'$'}{p%/*}; [ "$d" != "$p" ] || d=.
		while [ "$d" != . ] && [ ! -d "./$d" ]; do case $d in */*) d=${'$'}{d%/*} ;; *) d=. ;; esac; done
		if [ "$d" != "$seen" ]; then
			seen=$d seen_ok=
			f=$(stat -f %f "./$d" 2> /dev/null) || f=0
			[ ! -w "./$d" ] || [ $((f & 393222)) -ne 0 ] || seen_ok=1
		fi
		if [ -z "$seen_ok" ]; then printf '%s\0' "$p"; continue; fi
		[ -e "./$p" ] || [ -L "./$p" ] || continue
		f=$(stat -f %f "./$p" 2> /dev/null) || f=0
		[ $((f & 393222)) -eq 0 ] || printf '%s\0' "$p"
	done; exit 0 ;;
recent)
	# The paths given that were written in the last 5 seconds (an agent at work): the switch waits a round,
	# so it doesn't replace a file between git's check of it and its write.
	shift 2; at=$(date +%s)
	for p; do
		m=$(stat -f %m "./$p" 2> /dev/null) || continue
		[ $((at - m)) -lt 0 ] || [ $((at - m)) -ge 5 ] || printf '%s\0' "$p"
	done; exit 0 ;;
settings)
	# The config settings.json files given that stay on this Mac (above), a link never read.
	shift 2
	for f; do [ -f "./$f" ] && [ ! -L "./$f" ] && config_settings "$f" && secret "./$f" && printf '%s\0' "$f"; done; exit 0 ;;
stayed)
	# The paths given the switch deleted that are still there as a file or a link (git said it switched).
	shift 2
	for p; do [ -L "./$p" ] || { [ -e "./$p" ] && [ ! -d "./$p" ]; } && printf '%s\0' "$p"; done; exit 0 ;;
there)
	shift 2
	for p; do [ ! -e "./$p" ] && [ ! -L "./$p" ] || printf '%s\0' "$p"; done; exit 0 ;;
ident)
	# The identity (device and inode) of each path given that is there, one a line: a name the disk finds
	# for another (by case, by Unicode form) has that one's.
	shift 2
	for p; do stat -f '%d:%i' "./$p" 2> /dev/null; done; exit 0 ;;
unrenamed)
	# The paths given after the identities file $1 that aren't, by identity, one of those: what another
	# name of the same file (a rename by case, say) doesn't explain.
	shift 2; ids=$1; shift
	for p; do
		i=$(stat -f '%d:%i' "./$p" 2> /dev/null) && grep -qxF "$i" "$ids" && continue
		printf '%s\0' "$p"
	done; exit 0 ;;
renamed)
	# Each path given after the identities file $1 that is, here, the same file as one of those (a name the
	# switch adds) and as this Mac's commit $2 has it: set aside in the run's folder, and named, for git to
	# write it under the new name. git folds only ASCII case, so it would take one renamed by Unicode case
	# for an untracked file in its way.
	shift 2; ids=$1 c=$2; shift 2
	for p; do
		i=$(stat -f '%d:%i' "./$p" 2> /dev/null) && grep -qxF "$i" "$ids" || continue
		[ "$(g hash-object -- "./$p" 2> /dev/null)" = "$(g rev-parse -q --verify "$c:$p" 2> /dev/null)" ] || continue
		mv -f "./$p" "$t.aside.$(md5 -q -s "$p")" && printf '%s\0' "$p"
	done; exit 0 ;;
unaside)
	# Those set aside above back where they were, unless something is there now (the checkout wrote it).
	shift 2
	for p; do [ -e "./$p" ] || [ -L "./$p" ] || mv -f "$t.aside.$(md5 -q -s "$p")" "./$p"; done; exit 0 ;;
nested)
	# Of the tracked folders given (parents first), those holding a .git, each with its slash; none inside
	# one of those in the same call.
	shift 2; in=
	for p; do
		[ -z "$in" ] || case $p in "$in"*) continue ;; esac
		[ ! -e "./$p/.git" ] || { in=$p/; printf '%s/\0' "$p"; }
	done; exit 0 ;;
lined)
	# The paths given that hold a line end, which no list of lines can carry: held as they are.
	shift 2
	for p; do case $p in *"$nl"*) printf '%s\0' "$p" ;; esac; done; exit 0 ;;
unlined)
	shift 2
	for p; do case $p in *"$nl"*) ;; *) printf '%s\0' "$p" ;; esac; done; exit 0 ;;
ignored)
	# git status -z --ignored's entries given: the paths of those it leaves out (!!).
	shift 2
	for e; do case $e in '!! '*) printf '%s\0' "${'$'}{e#'!! '}" ;; esac; done; exit 0 ;;
deepest)
	# For each path the merge adds, three lines: X, the path, the path when something is at it here; else
	# F and the folder above it that is a file or link here, or D and the deepest folder above it that is
	# here; then the path. Nothing when nothing of it is here. (Names with a line end are held before.)
	shift 2
	for p; do
		case $p in *"$nl"*) continue ;; esac
		if [ -e "./$p" ] || [ -L "./$p" ]; then printf 'X\n%s\n%s\n' "$p" "$p"; continue; fi
		q=$p
		while case $q in */*) true ;; *) false ;; esac; do
			q=${'$'}{q%/*}
			if [ -L "./$q" ] || { [ -e "./$q" ] && [ ! -d "./$q" ]; }; then printf 'F\n%s\n%s\n' "$q" "$p"; break; fi
			if [ -d "./$q" ]; then printf 'D\n%s\n%s\n' "$q" "$p"; break; fi
		done
	done; exit 0 ;;

resolve)
	# A path both sides changed, in the index of the merge being made: merge-index gives the merge base's,
	# the other Macs' and this Mac's blob, the path and their modes. Two passes, so nothing of this Mac's
	# goes before it has a place: first this Mac's versions (merged, or beside the other Macs'), then the
	# other Macs' at the paths.
	GIT_INDEX_FILE=$t.index; export GIT_INDEX_FILE
	o1=$1 o2=$2 o3=$3 p=$4 m2=$6 m3=$7
	if [ "$SOLOCREW_SYNC_PASS" = place ]; then
		# The other Macs' version at the path (none when they deleted it), in place of what is in its way:
		# this Mac's version there, which the first pass gave a place of its own.
		g update-index --force-remove -- "$p" && { [ -z "$o2" ] || g update-index --add --replace --cacheinfo "$m2,$o2,$p"; } && exit 0
		: > "$t.failed"; exit 1
	fi
	# A text file both changed: git's own line merge, when their changes don't touch the same lines. A
	# .gitignore keeps both sides' lines (a union), so neither Mac's rules go, also when both added one.
	if [ -n "$o2" ] && [ -n "$o3" ] && [ "$m2" = "$m3" ] && { [ "$m2" = 100644 ] || [ "$m2" = 100755 ]; }; then
		union=
		case /$p in */[.][Gg][Ii][Tt][Ii][Gg][Nn][Oo][Rr][Ee]) union=--union ;; esac
		if [ -n "$o1" ] || [ -n "$union" ]; then
			if [ -n "$o1" ]; then g cat-file blob "$o1" > "$t.base"; else : > "$t.base"; fi &&
				g cat-file blob "$o2" > "$t.ours" && g cat-file blob "$o3" > "$t.theirs" || { : > "$t.failed"; exit 1; }
			if g merge-file -q -p $union "$t.ours" "$t.base" "$t.theirs" > "$t.merged" 2> /dev/null; then
				o=$(g hash-object -w -- "$t.merged") && g update-index --cacheinfo "$m2,$o,$p" && exit 0
				: > "$t.failed"; exit 1
			fi
		fi
	fi
	# Otherwise this Mac's version goes beside the other Macs' as <name> (conflict <this Mac> <YYYY-MM-DD
	# HHMM>)<.ext>, <… 2>, <… 3> while that name is taken; when a folder above it is a file on the other
	# Macs, that folder takes the name.
	[ -n "$o3" ] || exit 0
	at=$p rest= q=$p
	while case $q in */*) true ;; *) false ;; esac; do
		q=${'$'}{q%/*}
		[ "$(g cat-file -t "$SOLOCREW_SYNC_UP:$q" 2> /dev/null)" != blob ] || { at=$q rest=${'$'}{p#"$q"}; }
	done
	copy=$(copy_of "$at" '')$rest n=1
	while taken "$copy"; do n=$((n + 1)); copy=$(copy_of "$at" " $n")$rest; done
	g update-index --add --cacheinfo "$m3,$o3,$copy" || { : > "$t.failed"; exit 1; }
	printf '%s\0' "$copy" >> "$t.merging"
	exit 0 ;;
run | now) ;;
*) exit 2 ;;
esac

status=$home/workspace-sync.json
# What a rule change from the other Macs stopped leaving out, kept on this Mac (step 3).
kept=$dir/info/solocrew-kept
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
started=$(now) why= refused= tree=

# The SoloCrew folder's lock, taken as the task tool takes it: the folder solocrew.lock in the history,
# made with mkdir, holding an owner with this process, this host, when and a random ID, and here "by":
# "workspace-sync". One whose process is gone on this host, or over 10 minutes old (by its start, else by
# the folder's own time), is stale, except a run of this job still at work on this Mac (a first push can
# take longer): only the task tool takes that over. Whoever makes solocrew.lock.takeover beside it removes
# it, and a takeover folder over 30 seconds old was left by a taker that died. Busy, the minute's run
# gives its round up; the app's own waits a minute.
lock=$dir/solocrew.lock
host=$(hostname)
owner=$(printf '{"pid":%s,"host":"%s","started":"%s","id":"%s","by":"workspace-sync"}' $$ "$host" "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')")
age() { echo $(($(date +%s) - $1)); }
stale() {
	o=$(cat "$lock/owner" 2> /dev/null)
	p=$(printf '%s' "$o" | sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p')
	h=$(printf '%s' "$o" | sed -n 's/.*"host":"\([^"]*\)".*/\1/p')
	if [ -n "$p" ] && [ "$h" = "$host" ]; then
		ps -p "$p" > /dev/null 2>&1 || return 0
		# By its command too: a process that got the number since isn't one.
		case $o in *'"by":"workspace-sync"'*)
			case $(ps -p "$p" -o command= 2> /dev/null) in */workspace-sync.sh*) return 1 ;; esac ;;
		esac
	fi
	s=$(printf '%s' "$o" | sed -n 's/.*"started":"\([0-9-]*T[0-9:]*\).*/\1/p')
	at=
	[ -z "$s" ] || at=$(date -j -u -f %Y-%m-%dT%H:%M:%S "$s" +%s 2> /dev/null)
	[ -n "$at" ] || at=$(stat -f %m "$lock" 2> /dev/null) || return 1
	[ "$(age "$at")" -gt 600 ]
}
take() {
	if mkdir "$lock" 2> /dev/null; then
		printf '%s' "$owner" > "$lock/owner" && return 0
		rm -rf "$lock"; return 1
	fi
	stale || return 1
	if mkdir "$lock.takeover" 2> /dev/null; then
		! stale || rm -rf "$lock"
		rmdir "$lock.takeover"
	else
		m=$(stat -f %m "$lock.takeover" 2> /dev/null) && [ "$(age "$m")" -gt 30 ] && rmdir "$lock.takeover" 2> /dev/null
	fi
	return 1
}
limit=2; [ "$mode" = now ] && limit=600
tries=0
until take; do
	tries=$((tries + 1)); [ "$tries" -lt "$limit" ] || exit 75
	sleep 0.1
done

# git's own reason, one line: a refusal (ssh's "Permission denied") or git's (or GitHub's) fatal or error
# line first.
err() {
	r=$(awk '/denied|^(remote: )?(fatal|error):/ {
		l = $0
		# One ending with a colon names what on the next line (the files a checkout refused for).
		if (l ~ /:$/ && (getline n) > 0) { sub(/^[ \t]+/, "", n); l = l " " n }
		print l; exit
	}' "$t.err" 2> /dev/null)
	[ -n "$r" ] || r=$(sed '/^[[:space:]]*$/d' "$t.err" 2> /dev/null | tail -n 1)
	printf '%s' "${'$'}{r:-$1}"
}
# The entries of the NUL list $1 that no rule leaves out now: none matches, or a negation (!name) in a
# tracked .gitignore lets them in. check-ignore names only those a rule leaves out; a name with a line end
# can't be told apart here, and those never go in anyway (above).
not_ignored() {
	xargs -0 /bin/sh "$self" "$home" unlined < "$1" > "$t.asked"
	g check-ignore --no-index -z --stdin < "$t.asked" 2> /dev/null | tr '\0' '\n' > "$t.still"
	tr '\0' '\n' < "$t.asked" | awk 'FILENAME == ARGV[1] { still[$0] = 1; next } !($0 in still) { printf "%s%c", $0, 0 }' "$t.still" -
}
# Whether the lock is still this run's.
mine() { [ "$(cat "$lock/owner" 2> /dev/null)" = "$owner" ]; }
# What was left out before a switch (the NUL list in $kept.pending) and isn't now, a rule the other Macs
# changed or dropped: on the keep list from now on, listed as left out here.
pending=
fold_pending() {
	# One with a line end, which no rule can be asked about here: kept as it is.
	{ not_ignored "$kept.pending"; xargs -0 /bin/sh "$self" "$home" lined < "$kept.pending"; } | xargs -0 /bin/sh "$self" "$home" there > "$t.unkept" &&
		cat "$t.rule" "$t.unkept" | sort -zu > "$t.newkept" && mv -f "$t.newkept" "$kept" && cp "$kept" "$t.rule" &&
		rm -f "$kept.pending"
}
# Whether the remote is a public repository on GitHub, made so since the connect: its page answers anyone
# signed out (a private one's is not found). No answer (offline, a limit) proves nothing, and the push goes.
public() {
	u=$(g config --get remote.origin.url) || return 1
	case $u in git@github.com:?*/?*) ;; *) return 1 ;; esac
	r=${'$'}{u#git@github.com:}; r=${'$'}{r%.git}
	[ "$(curl -q -s -o /dev/null -I -L -w '%{http_code}' --max-time 15 "https://github.com/$r" 2> /dev/null)" = 200 ]
}
# Whether GitHub turned this Mac's key away (git's words in $1): it drops a deploy key when the sign-in that
# added it is revoked.
turned_away() { ! grep -q 'Permission denied (publickey)' "$1" 2> /dev/null || refused=1; }

# What the run did, written with plutil (which escapes any name for JSON) beside the status file and moved
# over it: when it ran, the last success (kept from before when this one failed), why it failed, whether
# GitHub turned this Mac's key away, what stays on this Mac, what the other Macs have that this Mac keeps
# to itself (the merge waits), and the conflict copies (kept from before until a run makes others).
write_status() {
	s=$t.plist
	rm -f "$s"; plutil -create xml1 "$s" 2> /dev/null || return 0
	put() { plutil -insert "$@" "$s" 2> /dev/null; }
	list() { k=$1; shift; put "$k" -array; cat "$@" 2> /dev/null | sort -zu | xargs -0 -n 1 -J % plutil -insert "$k" -string % -append "$s" 2> /dev/null; }
	put lastRun -string "$started"
	# The folder it was about: what a run of another folder's history wrote isn't carried over, and the app
	# shows a status only with its own folder.
	[ -z "$tree" ] || put folder -string "$tree"
	ours=; [ -z "$tree" ] || [ "$(plutil -extract folder raw -o - "$status" 2> /dev/null)" != "$tree" ] || ours=1
	if [ -z "$why" ]; then put lastSuccess -string "$(now)"
	else
		[ -z "$ours" ] || { last=$(plutil -extract lastSuccess raw -o - "$status" 2> /dev/null) && put lastSuccess -string "$last"; }
		put lastError -string "$why"
	fi
	if [ -n "$refused" ]; then put keyRefused -bool true; else put keyRefused -bool false; fi
	put leftOut -dictionary
	list leftOut.repository "$t.repository" "$t.trackedrepo"
	list leftOut.large "$t.large" "$t.tracked"
	list leftOut.key "$t.key"
	list leftOut.config "$t.config"
	list leftOut.secret "$t.secret"
	list leftOut.rule "$t.rule" "$t.trackedrule"
	put held -dictionary
	list held.inTheWay "$t.inway"
	list held.kept "$t.heldkept"
	list held.locked "$t.locked"
	if [ -s "$t.copies" ]; then list conflicts "$t.copies"
	elif [ -n "$ours" ] && old=$(plutil -extract conflicts json -o - "$status" 2> /dev/null); then put conflicts -json "$old"
	else put conflicts -array; fi
	plutil -convert json -o "$status.new" "$s" 2> /dev/null && mv -f "$status.new" "$status"
}
finish() {
	code=$?
	[ "$code" -eq 0 ] || [ -n "$why" ] || why='The sync stopped before its end'
	# The keep list this run's switch began (step 3), however it ended; one that can't be finished now is
	# finished at the start of the next run.
	[ -z "$pending" ] || fold_pending || [ -n "$why" ] || why='Couldn’t write what this Mac keeps to itself'
	write_status
	# Only while it is still this run's: one taken over as stale is someone else's now.
	! mine || rm -rf "$lock"
	rm -rf "$run"
}
trap finish EXIT
# /bin/sh runs this once the git it is waiting for ends, so the lock isn't let go under a running git.
trap 'why="The sync was stopped"; exit 1' HUP INT TERM
fail() { why=$1; exit 1; }
run=${'$'}{t%/t}
for d in "$dir"/solocrew-sync.*; do
	[ -d "$d" ] && [ "$d" != "$run" ] || continue
	ps -p "${'$'}{d##*.}" > /dev/null 2>&1 || rm -rf "$d"
done
rm -rf "$run"; mkdir "$run" || fail 'Couldn’t make a folder for the sync’s own files in the history'
SOLOCREW_SYNC_TEMP=$t; export SOLOCREW_SYNC_TEMP
# Apple's /usr/bin/git without the Command Line Tools behind it opens their installer: never from here.
if [ "$git" = /usr/bin/git ]; then
	d=$(/usr/bin/xcode-select -p 2> /dev/null) && [ -x "$d/usr/bin/git" ] || fail 'git isn’t installed on this Mac anymore; open SoloCrew'
fi
# git's own words when it can't run (a new Xcode whose license isn't agreed to yet, say).
tree=$(g config --get core.worktree 2> "$t.err") && cd "$tree" 2> /dev/null || fail "$(err 'The SoloCrew folder isn’t there')"
# One that became a repository itself since (git init there) is that one's, as the app says.
[ ! -e ./.git ] && [ ! -L ./.git ] ||
	fail 'The SoloCrew folder is a git repository itself (it has a .git), so SoloCrew can’t keep its history while that’s there'
name=$(head -n 1 "$home/machine-name" 2> /dev/null | tr '/' '-')
[ -n "$name" ] || fail 'This Mac has no name for its commits yet; open SoloCrew'
# Written by the app for each history, with the Claude configs it knows in the folder: without it, a
# config's conversations could go in.
[ -f "$dir/info/solocrew-exclude" ] && [ -f "$dir/info/solocrew-rules" ] ||
	fail 'SoloCrew hasn’t said yet which of its Claude configs this Mac leaves out; open SoloCrew'
# A rebase, merge, cherry-pick or revert under way was started by someone else (this sync starts none):
# it is theirs to finish, and the task tool refuses to work meanwhile too.
for f in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD sequencer; do
	[ ! -e "$dir/$f" ] || fail "Something else has a git operation under way in the SoloCrew folder’s history ($f)"
done
[ "$(g symbolic-ref -q HEAD)" = refs/heads/main ] || fail 'The SoloCrew folder’s history isn’t on its main branch'
# A git killed mid-command leaves a lock file behind (the index's, or a branch's), and every git after it
# stops there. Holding the folder's lock, no SoloCrew git is running, so one this old is such a leftover.
for f in index.lock HEAD.lock refs/heads/main.lock refs/remotes/origin/main.lock; do
	[ -z "$(find "$dir/$f" -mmin +10 2> /dev/null)" ] || rm -f "$dir/$f"
done
# The other Macs' commits are fetched before this Mac's are made, so what this run merges is as new as
# can be. Offline, this Mac still commits.
fetched=
if [ -n "$(g config --get remote.origin.url)" ]; then
	# --prune: a repository deleted on GitHub and made again leaves no main of the old one behind here.
	if g fetch -q --no-tags --prune origin 2> "$t.fetch"; then fetched=1; else fetched=0; turned_away "$t.fetch"; fi
fi

# 1. Leave out what mustn't go in: what the rules leave out (.gitignore files), the lines above SoloCrew's
# own in info/exclude (a device's rules) and the Claude configs the app named, but neither the key names
# nor what earlier runs found, which this run finds again, so it lists them.
mark='# SoloCrew: left out on this Mac only'
above() { [ ! -f "$dir/info/exclude" ] || sed "/^$mark/,\$d" "$dir/info/exclude" | awk 1; }
{ above; cat "$dir/info/solocrew-exclude"; } > "$t.scan"
g ls-files -z -o --exclude-per-directory=.gitignore --exclude-from="$t.scan" > "$t.untracked" 2> "$t.err" || fail "$(err)"
xargs -0 -n 500 /bin/sh "$self" "$home" scan < "$t.untracked" 3> "$t.repository" 4> "$t.key" > "$t.large"
# A folder this history tracks that became a repository of its own since (git init there, a clone in its
# place): git still takes what's in it, new files too, so it stays at its last committed version, as a
# kept file does, and is listed with the others.
: > "$t.trackedrepo"
if g rev-parse -q --verify HEAD > /dev/null; then
	g ls-tree -r -d -z --name-only HEAD | xargs -0 -n 500 /bin/sh "$self" "$home" nested > "$t.trackedrepo"
fi
# A tracked file that grew over 100 MB stays at its last committed version.
: > "$t.tracked"
if g rev-parse -q --verify HEAD > /dev/null; then
	g diff -z --name-only --no-renames --diff-filter=d HEAD -- | xargs -0 -n 500 /bin/sh "$self" "$home" big > "$t.tracked"
fi
# So does a tracked file the folder's built-in rules or the key names leave out (one committed by hand, say).
{ cat "$dir/info/solocrew-rules"; printf '%s\n' 'id_ecdsa*' 'id_dsa*' .netrc .git-credentials .npmrc .pypirc '*.jks' '*.keystore' '*.pfx'; } > "$t.builtin"
g ls-files -z -c -i --exclude-from="$t.builtin" > "$t.trackedrule" 2> "$t.err" || fail "$(err)"
# So does a config's settings.json with an env (above): its values stay on this Mac.
g ls-files -z -c -o --exclude-standard -- ':(icase,glob)harness/claude/*/settings.json' ':(icase,glob)**/.claude/settings.json' 2> "$t.err" > "$t.settings" || fail "$(err)"
xargs -0 /bin/sh "$self" "$home" settings < "$t.settings" > "$t.secret"
# The keep list (step 3): what of it is still there.
: > "$t.rule"
[ ! -s "$kept" ] || xargs -0 /bin/sh "$self" "$home" there < "$kept" > "$t.rule"
[ ! -f "$kept" ] || cmp -s "$t.rule" "$kept" || cp "$t.rule" "$kept"
# A run that switched and didn't get to finish its keep list (killed, a full disk): finished first.
[ ! -f "$kept.pending" ] || fold_pending || fail 'Couldn’t write what this Mac keeps to itself'
# info/exclude, machine-local: what was above SoloCrew's own lines, then the folder's built-in rules (so
# no change to a tracked .gitignore takes one away), the key names, the configs, what a rule change stopped
# leaving out and what this run found, written only when that changed.
{
	above
	printf '%s\n' "$mark (each sync writes what follows; edit above this line)"
	cat "$dir/info/solocrew-rules"
	printf '%s\n' 'id_ecdsa*' 'id_dsa*' .netrc .git-credentials .npmrc .pypirc '*.jks' '*.keystore' '*.pfx'
	cat "$dir/info/solocrew-exclude"
	cat "$t.rule" "$t.repository" "$t.large" | xargs -0 /bin/sh "$self" "$home" lines 3> "$t.odd"
} > "$t.exclude"
mkdir -p "$dir/info" && { cmp -s "$t.exclude" "$dir/info/exclude" || mv -f "$t.exclude" "$dir/info/exclude"; } ||
	fail 'Couldn’t write the history’s info/exclude'
# A tracked .gitignore's negation (!name) still lets one of those in (a kept file, a repository of its
# own): out of the commit by pathspec too.
cat "$t.rule" "$t.repository" > "$t.keepers"
: > "$t.loose"
[ ! -s "$t.keepers" ] || not_ignored "$t.keepers" > "$t.loose"

# 2. Commit the rest. What stays at its last committed version (a big or secret file, a config's folder)
# stays out even when something else staged it, and so do the names no info/exclude line can hold; what
# grew or got a key between the checks and git add comes out again, staged blob by staged blob. A config's
# folder isn't in add's list: the rules leave it out already, and add fails when told about an ignored
# path, even to leave it out; reset takes out what of it is tracked.
printf '.\0' > "$t.add"
cat "$t.tracked" "$t.secret" "$t.odd" "$t.loose" "$t.trackedrepo" | xargs -0 /bin/sh "$self" "$home" spec ':(exclude,literal,top)' >> "$t.add"
g add -A --pathspec-from-file="$t.add" --pathspec-file-nul 2> "$t.err" || fail "$(err)"
g diff --cached -z --name-only --no-renames --diff-filter=AM | xargs -0 -n 500 /bin/sh "$self" "$home" staged >> "$t.tracked" 3>> "$t.secret"
# The Claude configs the app named that are there now, by their paths (one made since the scan too).
sed -e 's|^/||' -e 's|/$||' -e 's/\\\(.\)/\1/g' "$dir/info/solocrew-exclude" | while IFS= read -r p; do
	[ ! -d "./$p" ] || printf '%s\0' "$p"
done > "$t.config"
# Nothing new the folder's built-in rules or the key names leave out goes in, even where a tracked
# .gitignore lets it in (a negation such as !.env, from another Mac say: a .gitignore outranks
# info/exclude): ls-files reads only those rules here. Out again, and kept out on this Mac from now on.
g diff --cached -z --name-only --no-renames --diff-filter=A > "$t.newz"
# A new one with a line end can't be compared line by line: it stays out too, as one a rule leaves out.
xargs -0 /bin/sh "$self" "$home" lined < "$t.newz" > "$t.late"
tr '\0' '\n' < "$t.newz" > "$t.new"
if [ -s "$t.new" ]; then
	g ls-files -z -c -i --exclude-from="$t.builtin" | tr '\0' '\n' > "$t.hits"
	awk 'FILENAME == ARGV[1] { hit[$0] = 1; next } ($0 in hit) { printf "%s%c", $0, 0 }' "$t.hits" "$t.new" >> "$t.late"
	if [ -s "$t.late" ]; then cat "$t.late" >> "$t.rule"; sort -zu "$t.rule" > "$kept"; fi
fi
cat "$t.tracked" "$t.secret" "$t.config" "$t.late" "$t.trackedrule" "$t.trackedrepo" > "$t.kept"
xargs -0 /bin/sh "$self" "$home" spec ':(literal,top)' < "$t.kept" > "$t.keep"
# Only with something in it: reset takes an empty list for everything.
if [ -s "$t.keep" ] && g rev-parse -q --verify HEAD > /dev/null; then
	g reset -q --pathspec-from-file="$t.keep" --pathspec-file-nul 2> "$t.err" || fail "$(err)"
elif [ -s "$t.keep" ]; then
	g rm -q -r --cached --ignore-unmatch --pathspec-from-file="$t.keep" --pathspec-file-nul 2> "$t.err" || fail "$(err)"
fi
if ! g diff --cached --quiet; then
	mine || fail 'The task tool took the folder meanwhile; this round stops'
	n=$(g diff --cached -z --name-only | tr -cd '\000' | wc -c | tr -d ' ')
	w=files; [ "$n" != 1 ] || w=file
	(GIT_AUTHOR_NAME="SoloCrew ($name)"; export GIT_AUTHOR_NAME; g commit -q --no-verify -m "sync $name: $n $w") 2> "$t.err" || fail "$(err)"
fi

# 3. With a remote: the other Macs' commits merged with this Mac's, then push.
if [ "$fetched" = 0 ]; then mv -f "$t.fetch" "$t.err"; fail "$(err)"; fi
[ "$fetched" = 1 ] || exit 0
up=$(g rev-parse -q --verify refs/remotes/origin/main)
old=$(g rev-parse -q --verify HEAD) || fail 'The SoloCrew folder’s history has no commit to send'
new=$old
if [ -n "$up" ] && [ "$up" != "$old" ]; then
	if g merge-base --is-ancestor "$old" "$up"; then new=$up
	elif ! g merge-base --is-ancestor "$up" "$old"; then
		base=$(g merge-base "$up" "$old") || fail 'The history on GitHub isn’t this folder’s'
		# The merge, made in an index of its own: git's three-way merge of whole files, then the paths both
		# sides changed (resolve, above), committed with both sides as parents. Nothing in the folder
		# changes meanwhile, and no merge is ever left in progress.
		rm -f "$t.index"
		gi "$t.index" read-tree -m -i --aggressive "$base" "$up" "$old" 2> "$t.err" || fail "$(err)"
		rm -f "$t.failed"
		for pass in keep place; do
			# merge-index's exit status counts failures modulo 256: the resolver marks one itself too.
			(SOLOCREW_SYNC_RESOLVE=$home SOLOCREW_SYNC_PASS=$pass SOLOCREW_SYNC_UP=$up SOLOCREW_SYNC_COPY="conflict $name $(date '+%Y-%m-%d %H%M')"
				export SOLOCREW_SYNC_RESOLVE SOLOCREW_SYNC_PASS SOLOCREW_SYNC_UP SOLOCREW_SYNC_COPY
				gi "$t.index" merge-index -o -q "$self" -a) 2> "$t.err" && [ ! -e "$t.failed" ] ||
				fail "$(err 'This Mac’s changes and the other Macs’ couldn’t be merged')"
		done
		made=$(gi "$t.index" write-tree 2> "$t.err") || fail "$(err)"
		# A merge commit even when the other Macs have all of this Mac's changes: its commits stay in main.
		# In $(…), a subshell of its own: the author stays in it.
		new=$(GIT_AUTHOR_NAME="SoloCrew ($name)"; export GIT_AUTHOR_NAME; g commit-tree "$made" -p "$old" -p "$up" -m "sync $name: merge" 2> "$t.err") || fail "$(err)"
	fi
fi
if [ "$new" != "$old" ]; then
	# Nothing this Mac keeps to itself is overwritten, deleted or written into: what the other Macs added
	# where something here git doesn't track is in the way (a file, a clone of its own, a folder the rules
	# leave out, a folder git tracks holding what it doesn't), or changed of what this Mac keeps at its last
	# committed version (above), holds the merge back, and this Mac's commits wait, until one of them is
	# renamed. One list of the paths the merge adds, joined with one of what is here untracked or left out.
	g diff-tree -r -z --no-renames --name-only --diff-filter=A "$old" "$new" > "$t.added"
	g diff-tree -r -z --no-renames --name-only --diff-filter=D "$old" "$new" > "$t.deleted"
	xargs -0 /bin/sh "$self" "$home" lined < "$t.added" > "$t.inway"
	xargs -0 /bin/sh "$self" "$home" deepest < "$t.added" > "$t.deep"
	# What this Mac's commit has at each of those (a tracked folder or file git replaces itself), and which
	# of the folders the rules leave out (or one above them: a clone of its own, a config), each asked once.
	awk 'NR % 3 == 2' "$t.deep" | sed "s|^|$old:|" | g cat-file --batch-check='%(objecttype)' > "$t.types"
	awk 'NR % 3 == 1 { k = $0 } NR % 3 == 2 && k == "D"' "$t.deep" | sort -u | tr '\n' '\0' |
		g check-ignore --no-index -z --stdin | tr '\0' '\n' > "$t.ruled"
	# And a folder inside a repository of its own here is in the way, whatever a tracked .gitignore says.
	cat "$t.repository" "$t.trackedrepo" | tr '\0' '\n' | sed 's|/$||' > "$t.repos"
	awk '
		FILENAME == ARGV[1] { ruled[$0] = 1; next }
		FILENAME == ARGV[2] { type[++n] = $0; next }
		FILENAME == ARGV[3] { repo[++m] = $0; next }
		{
			r = (FNR - 1) % 3
			if (r == 0) k = $0
			else if (r == 1) q = $0
			else {
				t = type[++i]
				own = 0
				if (k == "D") for (j = 1; j <= m; j++) if (q == repo[j] || index(q, repo[j] "/") == 1) own = 1
				if ((k == "X" && t != "tree") || (k == "F" && t != "blob") || (k == "D" && (own || (q in ruled)) && t != "tree")) printf "%s%c", $0, 0
			}
		}' "$t.ruled" "$t.types" "$t.repos" "$t.deep" >> "$t.inway"
	# A path the merge deletes that is, here, the same file as one it adds is that file renamed (a disk
	# that doesn't tell case or Unicode forms apart finds the one for the other): it isn't in the way.
	xargs -0 /bin/sh "$self" "$home" ident < "$t.deleted" > "$t.goneid"
	if [ -s "$t.goneid" ] && [ -s "$t.inway" ]; then
		xargs -0 /bin/sh "$self" "$home" unrenamed "$t.goneid" < "$t.inway" > "$t.inway2" && mv -f "$t.inway2" "$t.inway"
	fi
	: > "$t.heldkept"
	[ ! -s "$t.keep" ] || xargs -0 "$git" -c core.fsmonitor=false --git-dir="$dir" --work-tree=. diff-tree -r -z --no-renames --name-only "$old" "$new" -- < "$t.keep" > "$t.heldkept"
	[ ! -s "$t.inway" ] && [ ! -s "$t.heldkept" ] || fail 'The other Macs have files where this Mac keeps its own; this Mac’s changes wait until one of them is renamed'
	# What the switch changes must be writable: git leaves a locked file as it was and says it switched.
	g diff-tree -r -z --no-renames --name-only "$old" "$new" > "$t.changes"
	xargs -0 /bin/sh "$self" "$home" locked < "$t.changes" > "$t.locked"
	[ ! -s "$t.locked" ] || fail 'Files the other Macs changed are locked or read-only here; this Mac’s changes wait'
	# Nothing it changes was written in the last few seconds: git checks each file, then writes them all,
	# and an agent's save in between would go.
	xargs -0 /bin/sh "$self" "$home" recent < "$t.changes" > "$t.recent"
	[ ! -s "$t.recent" ] || fail 'Files the merge changes were just written here; it waits for the next round'
	# A .gitignore the switch changes may stop leaving out what this Mac keeps to itself: what is left out
	# now goes in the keep list's pending file first, finished once the switch is done (in finish, else at
	# the next run's start), so that whatever happens meanwhile, nothing of it goes in. The round stops
	# when that can't be written.
	# (By any case: a Mac's disk finds .GitIgnore for it, and so does git.)
	if tr '\0' '\n' < "$t.changes" | grep -q -i -E '(^|/)\.gitignore$'; then
		# Each by the rule it matches (a folder a rule leaves out as one, else each file in it a rule leaves
		# out): a folder whose files are all left out by rules of their own isn't one that is.
		g status --porcelain=v1 -z --ignored=matching --untracked-files=normal > "$t.status" 2> "$t.err" || fail "$(err)"
		xargs -0 /bin/sh "$self" "$home" ignored < "$t.status" > "$t.before"
		cp "$t.before" "$kept.pending.new" && mv -f "$kept.pending.new" "$kept.pending" ||
			fail 'Couldn’t write what this Mac keeps to itself'
		pending=1
	fi
	# Still this run's: the folder's lock and the commit it began with (the task tool takes a lock over 10
	# minutes old, and the switch would drop its commit).
	mine && [ "$(g rev-parse -q --verify HEAD)" = "$old" ] || fail 'The task tool took the folder meanwhile; this round stops'
	# The folder goes to the new commit in one step, which changes nothing when a file it would change was
	# edited since this run's commit (an agent writing), or an untracked file is in its way: the next round
	# commits the edit and tries again. (One that stops after writing the folder, a branch's lock left over
	# say, leaves the next round to commit what it wrote; the keep list is finished all the same.)
	xargs -0 /bin/sh "$self" "$home" ident < "$t.added" > "$t.cameid"
	: > "$t.aside"
	[ ! -s "$t.cameid" ] || xargs -0 /bin/sh "$self" "$home" renamed "$t.cameid" "$old" < "$t.deleted" > "$t.aside"
	if ! g checkout --no-overwrite-ignore -q -B main "$new" 2> "$t.err"; then
		[ ! -s "$t.aside" ] || xargs -0 /bin/sh "$self" "$home" unaside < "$t.aside"
		fail "$(err)"
	fi
	# What it didn't write all the same (a file locked meanwhile, a full disk): back to this Mac's commit,
	# with those files as they are, so no later commit takes them for this Mac's change.
	xargs -0 /bin/sh "$self" "$home" spec ':(literal,top)' < "$t.changes" > "$t.changespec"
	: > "$t.unwritten"
	[ ! -s "$t.changespec" ] || xargs -0 "$git" -c core.fsmonitor=false --git-dir="$dir" --work-tree=. diff --name-only -z -- < "$t.changespec" > "$t.unwritten"
	# (A deleted path that is, here, the same file as an added one is there as that one.)
	xargs -0 /bin/sh "$self" "$home" ident < "$t.added" > "$t.cameid"
	xargs -0 /bin/sh "$self" "$home" unrenamed "$t.cameid" < "$t.deleted" | xargs -0 /bin/sh "$self" "$home" stayed >> "$t.unwritten"
	if [ -s "$t.unwritten" ]; then
		xargs -0 "$git" --git-dir="$dir" --work-tree=. update-index --force-remove -- < "$t.unwritten"
		xargs -0 "$git" --git-dir="$dir" ls-tree -r -z "$old" -- < "$t.unwritten" | g update-index -z --index-info
		g checkout --no-overwrite-ignore -q -B main "$old" 2> "$t.err" || fail "$(err 'The folder couldn’t go back to this Mac’s commit')"
		cat "$t.unwritten" >> "$t.locked"
		fail 'Files the other Macs changed couldn’t be written here; this Mac’s changes wait'
	fi
	# The copies the merge made are in the folder now.
	[ ! -f "$t.merging" ] || mv -f "$t.merging" "$t.copies"
fi
if [ "$new" != "$up" ]; then
	mine || fail 'The task tool took the folder meanwhile; this round stops'
	! public || fail 'The SoloCrew folder’s GitHub repository is public now, so this Mac keeps its changes here; make it private on GitHub again'
	g push -q origin main 2> "$t.err" || { turned_away "$t.err"; fail "$(err)"; }
fi
exit 0
`;

/** The script as the app writes it: the git it runs, then SYNC_SCRIPT. */
export function syncScript(git: string): string {
	return `#!/bin/sh\ngit=${shellWord(git)}\n${SYNC_SCRIPT}`;
}

const xml = (value: string) =>
	value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/**
 * The LaunchAgent: the sync every minute and when it is loaded, as a background job, shown in Login Items
 * as the SoloCrew app's (launchd.plist(5) asks a plist an app installs to name it).
 */
export function syncPlist(paths: SoloCrewPaths): string {
	const args = ['/bin/sh', path.join(paths.home, SCRIPT), paths.home];
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${SYNC_LABEL}</string>
	<key>ProgramArguments</key>
	<array>
${args.map((arg) => `		<string>${xml(arg)}</string>`).join('\n')}
	</array>
	<key>StartInterval</key>
	<integer>60</integer>
	<key>RunAtLoad</key>
	<true/>
	<key>ProcessType</key>
	<string>Background</string>
	<key>AssociatedBundleIdentifiers</key>
	<array>
		<string>${BUNDLE_ID}</string>
	</array>
</dict>
</plist>
`;
}

/** Writes `contents` unless the file holds them already, beside it and moved over it; whether it wrote. */
async function writeIfChanged(file: string, contents: string, mode: number): Promise<boolean> {
	const kept = await fs.readFile(file, 'utf8').catch(() => null);
	if (kept === contents) return false;
	// Moved over, not written into: a sync reading the script as it runs keeps reading the one it began.
	await writeFileAtomically(file, contents, mode);
	return true;
}

/**
 * Starts the sync for the folder's history in `paths.home`, as soon as it has one: this Mac's name, the
 * Claude configs it leaves out, the script and the LaunchAgent, each written only when it changed, and
 * the LaunchAgent loaded with launchctl unless it is (loaded again after it changed). The app needn't be
 * open for it to run. The callers run one at a time (SoloCrewIpc's queue).
 */
export async function startSync(
	paths: SoloCrewPaths,
	folder: string,
	configs: ReadonlyArray<string>,
	devices: ReadonlyArray<{readonly name: string}>,
	setting: SyncSetting = syncSetting(),
): Promise<void> {
	const git = await setting.git();
	if (git === null) return;
	await machineName(paths, devices, setting);
	// A history made without a template has no info/ yet.
	const info = path.join(paths.home, HISTORY, 'info');
	await fs.mkdir(info, {recursive: true, mode: 0o700});
	const excludes = await configExcludes(folder, configs).catch(async (error: unknown) => {
		// Without its list the sync stops at its first check, so nothing of that config goes in.
		await fs.rm(path.join(info, CONFIG_EXCLUDE), {force: true});
		throw error;
	});
	await writeIfChanged(path.join(info, CONFIG_EXCLUDE), excludes, 0o600);
	// The folder's built-in rules, which the sync puts in info/exclude: a tracked .gitignore another Mac
	// changes can't take them away.
	await writeIfChanged(path.join(info, BUILT_IN_RULES), GIT_RULES, 0o600);
	await writeIfChanged(path.join(paths.home, SCRIPT), syncScript(git), 0o700);
	if (path.resolve(paths.home) !== setting.jobHome) return;
	await fs.mkdir(setting.launchAgents, {recursive: true});
	const plist = path.join(setting.launchAgents, `${SYNC_LABEL}.plist`);
	const changed = await writeIfChanged(plist, syncPlist(paths), 0o644);
	const domain = `gui/${setting.uid}`;
	const launchctl = (...args: Array<string>) => run(setting.launchctl, args, process.env, 15_000);
	if (!changed && (await launchctl('print', `${domain}/${SYNC_LABEL}`)).code === 0) return;
	// Loaded with what it said before: out first. launchd can still be letting go of it for a moment.
	// Never `enable`d: one the user turned off in Login Items stays off.
	if (changed) await launchctl('bootout', `${domain}/${SYNC_LABEL}`);
	let loaded = await launchctl('bootstrap', domain, plist);
	for (let tries = 1; loaded.code !== 0 && changed && tries < 3; tries += 1) {
		await new Promise((resolve) => setTimeout(resolve, 1000));
		loaded = await launchctl('bootstrap', domain, plist);
	}
	if (loaded.code !== 0) throw new Error(lastLine(loaded.stderr) || 'launchctl couldn’t load the sync');
}

/**
 * Takes the GitHub remote off the folder's history, when another SoloCrew folder is chosen: that one gets a
 * history of its own, and until it has, the job doesn't push this one's anywhere. Fails unless the remote
 * is gone for sure (a config git couldn't write, say), so the choice isn't saved.
 */
export async function disconnectHistory(paths: SoloCrewPaths, setting: SyncSetting = syncSetting()): Promise<void> {
	const history = path.join(paths.home, HISTORY);
	if ((await fs.lstat(history).catch(() => null)) === null) return;
	const git = await setting.git();
	if (git === null) {
		// Without git, its config as git writes it: a remote there would be pushed to once git is back.
		const text = await fs.readFile(path.join(history, 'config'), 'utf8').catch(() => '');
		if (/^\s*\[remote "origin"\]/m.test(text)) {
			throw new Error(
				'git isn’t installed on this Mac, so SoloCrew can’t take the GitHub remote off the SoloCrew folder’s history',
			);
		}
		return;
	}
	const config = (...step: Array<string>) =>
		run(git, [...ONE_OFF, `--git-dir=${history}`, 'config', ...step], gitEnvironment(), 15_000);
	// Each may be absent already, which git config says with a failure that changes nothing.
	for (const step of [
		['--remove-section', 'remote.origin'],
		['--unset', 'branch.main.remote'],
		['--unset', 'branch.main.merge'],
		['--unset', 'core.sshCommand'],
	]) {
		await config(...step);
	}
	// 1: no such key.
	if ((await config('--get', 'remote.origin.url')).code !== 1) {
		throw new Error('SoloCrew couldn’t take the GitHub remote off the SoloCrew folder’s history');
	}
}

/**
 * Puts the GitHub remote back on the folder's history, as the connect left it, when a folder change that
 * took it off couldn't be saved: the folder still chosen syncs on.
 */
export async function reconnectHistory(
	paths: SoloCrewPaths,
	remote: SoloCrewWorkspaceRemote,
	setting: SyncSetting = syncSetting(),
): Promise<void> {
	const git = await setting.git();
	if (git === null || remote.state !== 'connected') return;
	const knownHosts = path.join(paths.home, 'ssh', 'github_known_hosts');
	await connectHistory(
		paths,
		git,
		setting.remoteUrl(remote.repository),
		workspaceKeyFile(paths, remote.repository),
		knownHosts,
	);
}

/**
 * Puts why the sync couldn't start (launchd wouldn't load its job, say) in its status file, as a run that
 * failed would, so the Folder tab says so: what the last run of the same folder wrote stays.
 */
export async function recordSyncFailure(paths: SoloCrewPaths, workspace: string, reason: string): Promise<void> {
	const file = path.join(paths.home, SYNC_STATUS);
	const folder = await fs.realpath(workspace).catch(() => workspace);
	const last: unknown = await fs.readFile(file, 'utf8').then(JSON.parse, () => null);
	const kept = isRecord(last) && last.folder === folder ? last : {};
	const at = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
	const status = {...kept, folder, lastRun: at, lastError: `The sync couldn’t start: ${reason}`};
	await writeFileAtomically(file, JSON.stringify(status), 0o600);
}

/** Runs the sync once now, waiting a minute at most for the folder's lock. */
export function syncNow(paths: SoloCrewPaths): Promise<RunResult> {
	const env = {HOME: os.homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin'};
	// The first push of a big folder takes a while. At its end the script's trap waits for the git it runs.
	return run('/bin/sh', [path.join(paths.home, SCRIPT), paths.home, 'now'], env, 30 * 60_000);
}

const MAX_LISTED = 200;
const strings = (value: unknown): Array<string> =>
	Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string').slice(0, MAX_LISTED) : [];
// As the script writes them, UTC to the second.
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const time = (value: unknown): string | null =>
	typeof value === 'string' && TIME.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;

/** What the last sync did, from its status file; null before the first, or while it doesn't read. */
export async function readSync(paths: SoloCrewPaths, workspace?: string): Promise<SoloCrewSyncStatus | null> {
	let value: unknown;
	try {
		value = JSON.parse(await fs.readFile(path.join(paths.home, SYNC_STATUS), 'utf8'));
	} catch {
		return null;
	}
	if (!isRecord(value)) return null;
	// Another folder's (the one chosen before, whose job may run still): none for this one yet.
	if (
		workspace !== undefined &&
		typeof value.folder === 'string' &&
		value.folder !== workspace &&
		!(await sameFolder(value.folder, workspace).catch(() => false))
	) {
		return null;
	}
	const lastRun = time(value.lastRun);
	if (lastRun === null) return null;
	const left = isRecord(value.leftOut) ? value.leftOut : {};
	const held = isRecord(value.held) ? value.held : {};
	return {
		lastRun,
		lastSuccess: time(value.lastSuccess),
		lastError: typeof value.lastError === 'string' && value.lastError !== '' ? value.lastError.slice(0, 500) : null,
		keyRefused: value.keyRefused === true,
		leftOut: {
			repository: strings(left.repository),
			large: strings(left.large),
			key: strings(left.key),
			config: strings(left.config),
			secret: strings(left.secret),
			rule: strings(left.rule),
		},
		held: {inTheWay: strings(held.inTheWay), kept: strings(held.kept), locked: strings(held.locked)},
		conflicts: strings(value.conflicts),
	};
}

// --- GitHub ---------------------------------------------------------------------------------------

// A GitHub login: letters, digits and inner hyphens, 39 at most.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
// GitHub's SSH host keys as /meta gives them: the type and the key.
const HOST_KEY = /^(?:ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)|ssh-rsa) [A-Za-z0-9+/]+={0,3}$/;
const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}/;
const REPOSITORY_QUERY =
	'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){nameWithOwner isEmpty isPrivate}}';
// The sign-in gh keeps, the one the commands the app shows set up: no token from the environment, which
// `gh auth refresh` can't change, and no other host.
const GH_IGNORED = new Set(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST']);

/** gh with its own sign-in, without prompts or update checks. */
function ghEnvironment(): NodeJS.ProcessEnv {
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !GH_IGNORED.has(name)));
	return {...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1'};
}

/** What `gh api` answered from github.com, parsed; it prints GitHub's answer on failure too. */
async function ghApi(
	gh: string,
	args: ReadonlyArray<string>,
): Promise<{readonly ok: boolean; readonly body: unknown; readonly said: string}> {
	const ran = await run(gh, ['api', '--hostname', 'github.com', ...args], ghEnvironment(), 60_000);
	let body: unknown = null;
	try {
		body = JSON.parse(ran.stdout);
	} catch {}
	const message = isRecord(body) && typeof body.message === 'string' ? body.message : '';
	return {ok: ran.code === 0, body, said: lastLine(ran.stderr).replace(/^gh: /, '') || message || 'gh didn’t answer'};
}

async function ghApiOk(gh: string, args: ReadonlyArray<string>): Promise<unknown> {
	const answer = await ghApi(gh, args);
	if (!answer.ok) throw new Error(`GitHub: ${answer.said}`);
	return answer.body;
}

/**
 * Whether this Mac is signed in to GitHub with the GitHub CLI, as whom, and whether that sign-in may make
 * repositories (the `repo` scope); gh says so, the token never leaves it.
 */
export async function githubAccount(setting: SyncSetting = syncSetting()): Promise<SoloCrewGitHub> {
	const gh = await setting.gh();
	if (gh === null) return {state: 'missing'};
	const ran = await run(gh, ['auth', 'status', '--json', 'hosts', '--hostname', 'github.com'], ghEnvironment(), 30_000);
	let hosts: unknown;
	try {
		hosts = (JSON.parse(ran.stdout) as {hosts?: unknown}).hosts;
	} catch {
		const said = lastLine(ran.stderr);
		// --json came in gh 2.81.
		if (/unknown flag/.test(said))
			return {state: 'failed', reason: 'This GitHub CLI is too old; update it with brew upgrade gh'};
		return {state: 'failed', reason: said || 'gh didn’t answer'};
	}
	const accounts = isRecord(hosts) && Array.isArray(hosts['github.com']) ? hosts['github.com'] : [];
	const active = accounts.find((account) => isRecord(account) && account.active === true);
	if (!isRecord(active) || typeof active.login !== 'string' || !LOGIN.test(active.login)) return {state: 'signed-out'};
	if (active.state === 'timeout') return {state: 'failed', reason: 'GitHub didn’t answer'};
	// Also a token GitHub revoked ("error"): signing in again is the way back.
	if (active.state !== 'success') return {state: 'signed-out'};
	const scopes =
		typeof active.scopes === 'string'
			? active.scopes
					.split(',')
					.map((scope) => scope.trim())
					.filter(Boolean)
			: [];
	// A fine-grained token has no scopes to read: GitHub's answers tell.
	return {state: scopes.length === 0 || scopes.includes('repo') ? 'signed-in' : 'no-repo-scope', account: active.login};
}

type Found = 'missing' | {readonly repository: string; readonly empty: boolean; readonly private: boolean};

async function lookUp(gh: string, owner: string, name: string): Promise<Found> {
	const answer = await ghApi(gh, [
		'graphql',
		'-f',
		`query=${REPOSITORY_QUERY}`,
		'-f',
		`owner=${owner}`,
		'-f',
		`name=${name}`,
	]);
	const data = isRecord(answer.body) && isRecord(answer.body.data) ? answer.body.data : null;
	const found = data?.repository;
	if (isRecord(found) && typeof found.nameWithOwner === 'string' && FULL_NAME.test(found.nameWithOwner)) {
		return {repository: found.nameWithOwner, empty: found.isEmpty === true, private: found.isPrivate === true};
	}
	const errors = isRecord(answer.body) && Array.isArray(answer.body.errors) ? answer.body.errors : [];
	if (errors.some((error) => isRecord(error) && error.type === 'NOT_FOUND')) return 'missing';
	throw new Error(`GitHub: ${answer.said}`);
}

/** This Mac's key for a repository: one per repository, as GitHub takes a deploy key for one alone. */
export function workspaceKeyFile(paths: SoloCrewPaths, repository: string): string {
	return path.join(paths.home, 'ssh', 'workspace', ...repository.split('/'), 'id_ed25519');
}

/** This Mac's deploy key pair at `key`, made unless it is there; its public key, type and key alone. */
async function workspaceKey(key: string, machine: string, setting: SyncSetting): Promise<string> {
	await fs.mkdir(path.dirname(key), {recursive: true, mode: 0o700});
	const there = await fs.lstat(key).then(
		() => true,
		() => false,
	);
	if (!there) {
		// ssh-keygen writes the private key 0600 itself.
		const made = await run(
			setting.sshKeygen,
			['-q', '-t', 'ed25519', '-N', '', '-C', `SoloCrew ${machine}`, '-f', key],
			process.env,
			30_000,
		);
		if (made.code !== 0) throw new Error(lastLine(made.stderr) || 'ssh-keygen couldn’t make this Mac’s key');
	}
	// From the private key, which is what signs in, whatever became of the .pub beside it.
	const read = await run(setting.sshKeygen, ['-y', '-f', key], process.env, 30_000);
	const publicKey = PUBLIC_KEY.exec(read.stdout.trim())?.[0];
	if (read.code !== 0 || publicKey === undefined) throw new Error('This Mac’s key for GitHub couldn’t be read');
	return publicKey;
}

/** Adds this Mac's key to the repository as a deploy key that may push, unless it is there already. */
async function addDeployKey(gh: string, repository: string, publicKey: string, machine: string): Promise<void> {
	const listed = await ghApiOk(gh, [`repos/${repository}/keys?per_page=100`]);
	const keys = Array.isArray(listed) ? listed.filter(isRecord) : [];
	if (keys.some((each) => typeof each.key === 'string' && each.key.startsWith(publicKey) && each.read_only === false))
		return;
	await ghApiOk(gh, [
		'-X',
		'POST',
		`repos/${repository}/keys`,
		'-f',
		`title=SoloCrew ${machine}`,
		'-f',
		`key=${publicKey}`,
		'-F',
		'read_only=false',
	]);
}

/** GitHub's SSH host keys, fetched over HTTPS from its API, as the only ones the sync trusts. */
async function writeKnownHosts(gh: string, file: string): Promise<void> {
	const meta = await ghApiOk(gh, ['meta']);
	const keys =
		isRecord(meta) && Array.isArray(meta.ssh_keys)
			? meta.ssh_keys.filter((key): key is string => typeof key === 'string' && HOST_KEY.test(key))
			: [];
	if (keys.length === 0) throw new Error('GitHub didn’t give its SSH host keys');
	await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700});
	await writeFileAtomically(file, keys.map((key) => `github.com ${key}\n`).join(''), 0o600);
}

/**
 * Points the history at the repository: origin, main's upstream (the task tool pushes when main has one),
 * and ssh with GitHub's host keys and this Mac's key alone (no ssh config, no agent). When there is no
 * commit yet, an empty one gives the push something to send.
 */
async function connectHistory(
	paths: SoloCrewPaths,
	git: string,
	url: string,
	key: string,
	knownHosts: string,
): Promise<void> {
	// ssh would split, or expand, such a path in these options; the shell git runs it with reads the quotes.
	if (SSH_UNSAFE_PATH.test(key) || SSH_UNSAFE_PATH.test(knownHosts)) {
		throw new Error('SOLOCREW_HOME has a space, a quote, % or $ in it');
	}
	const ssh = [
		'/usr/bin/ssh -F /dev/null',
		'-o IdentitiesOnly=yes -o IdentityAgent=none',
		`-o IdentityFile=${shellWord(key)}`,
		`-o UserKnownHostsFile=${shellWord(knownHosts)} -o GlobalKnownHostsFile=/dev/null -o StrictHostKeyChecking=yes`,
		'-o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o LogLevel=ERROR',
	].join(' ');
	const history = path.join(paths.home, HISTORY);
	const git1 = (...args: Array<string>) =>
		run(git, [...ONE_OFF, `--git-dir=${history}`, ...args], gitEnvironment(), 30_000);
	// The URL last: a run of the job sees a remote only once its key and GitHub's host keys are set for it.
	for (const step of [
		['config', 'core.sshCommand', ssh],
		['config', '--replace-all', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'],
		['config', 'branch.main.remote', 'origin'],
		['config', 'branch.main.merge', 'refs/heads/main'],
		['config', 'remote.origin.url', url],
	]) {
		const ran = await git1(...step);
		if (ran.code !== 0) throw new Error(lastLine(ran.stderr) || 'git config failed');
	}
	if ((await git1('rev-parse', '-q', '--verify', 'HEAD')).code !== 0) {
		const made = await git1('commit', '--quiet', '--allow-empty', '--message', 'The SoloCrew folder');
		if (made.code !== 0) throw new Error(lastLine(made.stderr) || 'git commit failed');
	}
}

/**
 * Connects the SoloCrew folder to a private GitHub repository, `<account>/<name>` with this Mac's GitHub
 * CLI sign-in, each step saved (`save`) before the next, so a try that stopped continues where it did:
 * the repository (an empty one is used, a missing one made private; one with anything in it, or public,
 * is refused), this Mac's key on it as a deploy key that may push, GitHub's host keys, the history's
 * remote, and a first sync, which pushes. The sync's script must be there (startSync). With no name it
 * goes on with the recorded repository (made again when it was deleted on GitHub since), else the
 * default one; a name other than the recorded one's is refused. Connecting a connected folder again adds
 * this Mac's key back: GitHub deletes a deploy key when the sign-in that added it is revoked.
 */
export async function connectWorkspace(
	paths: SoloCrewPaths,
	name: unknown,
	recorded: SoloCrewWorkspaceRemote | null,
	save: (remote: SoloCrewWorkspaceRemote) => Promise<void>,
	devices: ReadonlyArray<{readonly name: string}>,
	setting: SyncSetting = syncSetting(),
): Promise<SoloCrewConnect> {
	const failed = (reason: string): SoloCrewConnect => ({outcome: 'failed', reason});
	try {
		const github = await githubAccount(setting);
		if (github.state === 'failed') return failed(github.reason);
		if (github.state !== 'signed-in')
			return failed('This Mac’s GitHub CLI isn’t signed in with access to make repositories');
		const [gh, git] = await Promise.all([setting.gh(), setting.git()]);
		if (gh === null) return failed('The GitHub CLI isn’t installed');
		if (git === null) return failed('git isn’t installed on this Mac');
		let remote = recorded;
		if (remote !== null && remote.account !== github.account) {
			return failed(
				`The SoloCrew folder was being connected as ${remote.account} on GitHub; sign the GitHub CLI in as that account`,
			);
		}
		const recordedName = remote?.repository.split('/')[1];
		if (
			remote !== null &&
			name !== undefined &&
			(typeof name !== 'string' || fold(name) !== fold(recordedName ?? ''))
		) {
			return failed(`The SoloCrew folder is being connected to ${remote.repository}; go on with that one`);
		}
		const wanted = name ?? recordedName ?? DEFAULT_REPOSITORY;
		if (!isRepositoryName(wanted)) return failed('Invalid repository name');
		// 1. The repository: found, or made private.
		const found = await lookUp(gh, github.account, wanted);
		let repository: string;
		if (found === 'missing') {
			const made = await ghApiOk(gh, ['-X', 'POST', 'user/repos', '-f', `name=${wanted}`, '-F', 'private=true']);
			repository =
				isRecord(made) && typeof made.full_name === 'string' && FULL_NAME.test(made.full_name) ? made.full_name : '';
			if (repository === '' || !isRecord(made) || made.private !== true)
				return failed('GitHub didn’t make a private repository');
			// The GitHub CLI signed in as someone else since it was asked: made there, which nothing here uses.
			if (fold(repository.split('/')[0] ?? '') !== fold(github.account)) {
				return failed(`The GitHub CLI’s account changed meanwhile, so ${repository} was made; check again`);
			}
		} else if (!found.private) {
			return {outcome: 'public', repository: found.repository};
		} else if (remote === null && !found.empty) {
			// What this sync pushed is the recorded one's; anything else may be someone's own.
			return {outcome: 'not-empty', repository: found.repository};
		} else {
			repository = found.repository;
		}
		if (remote === null) {
			remote = {account: github.account, repository, state: 'repository'};
			await save(remote);
		}
		// 2. This Mac's key on it.
		const machine = await machineName(paths, devices, setting);
		const key = workspaceKeyFile(paths, remote.repository);
		await addDeployKey(gh, remote.repository, await workspaceKey(key, machine, setting), machine);
		if (remote.state === 'repository') remote = {...remote, state: 'key'};
		// Saved again even when it was: `save` stops a connect whose folder changed meanwhile.
		await save(remote);
		// 3. GitHub's host keys; 4. the remote, then a first sync, which pushes.
		const knownHosts = path.join(paths.home, 'ssh', 'github_known_hosts');
		await writeKnownHosts(gh, knownHosts);
		await connectHistory(paths, git, setting.remoteUrl(remote.repository), key, knownHosts);
		const synced = await syncNow(paths);
		if (synced.code === 75) return failed('The SoloCrew folder stayed busy for a minute; try again');
		if (synced.code !== 0) return failed((await readSync(paths))?.lastError ?? 'The first sync failed');
		if (remote.state !== 'connected') await save({...remote, state: 'connected'});
		return {outcome: 'connected'};
	} catch (error) {
		return failed(errorMessage(error));
	}
}
