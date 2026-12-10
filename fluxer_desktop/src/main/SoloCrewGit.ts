// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder's git history on this Mac, where the task system keeps its files and commits
// them. The history is kept outside the folder, in SoloCrew's own (~/.solocrew/workspace.git, whose
// core.worktree names the folder), so nothing in the folder is a git repository: Claude Code keys auto
// memory, "don't ask again" approvals, trust and a plugin's local scope on the repository a folder is in,
// which every agent in workspace/ would otherwise share. Once git is there (Apple's Command Line Tools, or
// another git on the login shell's PATH), the history starts with GIT_RULES as the folder's .gitignore in
// its first and only commit. The /usr/bin/git stub is never run while the Command Line Tools are missing:
// it opens Apple's installer instead of running. A device keeps the same rules in its history's local
// exclude (SoloCrewRemote).

import {randomBytes} from 'node:crypto';
import {constants as fsConstants} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {findOnPath, recentPath, run} from '@electron/main/SoloCrewSprite';
import type {SoloCrewGit} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

const logger = createChildLogger('SoloCrewGit');

/**
 * What the SoloCrew folder's history leaves out, the same on every Mac: this Mac's .gitignore, and a
 * device's local exclude. A Claude config folder is tracked by allowlist, so a file a later Claude
 * Code adds to one stays on its Mac unless it is listed here.
 */
export const GIT_RULES = `# SoloCrew: what the SoloCrew folder's git repository leaves out, on every Mac: sign-ins,
# conversations, caches and keys. A Claude config in harness/claude/ is tracked by allowlist (its
# instructions, settings, skills, agents, commands, hooks and output styles), but not skills/synced/,
# the skills its claude.ai account syncs; other harnesses' folders aren't tracked yet. Which folders
# each Mac keeps isn't chosen in this file.
/harness/*
!/harness/claude/
/harness/claude/*/*
!/harness/claude/*/CLAUDE.md
!/harness/claude/*/settings.json
!/harness/claude/*/skills/
/harness/claude/*/skills/synced/
!/harness/claude/*/agents/
!/harness/claude/*/commands/
!/harness/claude/*/hooks/
!/harness/claude/*/output-styles/
.env
.env.*
*.pem
*.key
*.p8
*.p12
id_rsa*
id_ed25519*
.credentials.json
**/.claude/settings.local.json
.DS_Store
node_modules/
__pycache__/
.cache/
.venv/
`;

/** Where git comes from on a Mac; tests point these at fakes. */
export interface GitSetting {
	/** Prints where the Command Line Tools, or Xcode, are, and fails while there are none. */
	readonly xcodeSelect: string;
	/** Runs their git, and opens Apple's installer instead while there are none. */
	readonly stub: string;
}

export const GIT_SETTING: GitSetting = {xcodeSelect: '/usr/bin/xcode-select', stub: '/usr/bin/git'};

/**
 * The git to run: the stub while the Command Line Tools, or Xcode, are there with a git in them, else
 * the first other git on the login shell's PATH (Homebrew's, say), which is read only then, never the
 * stub by another name (a link to it, or its folder spelled another way); null when there is none.
 */
export async function findGit(
	searchPath: () => Promise<string>,
	setting: GitSetting = GIT_SETTING,
): Promise<string | null> {
	const developer = await run(setting.xcodeSelect, ['-p'], process.env, 15_000);
	const tools = path.join(developer.stdout.trim(), 'usr', 'bin');
	if (developer.code === 0 && (await findOnPath('git', tools)) !== null) return setting.stub;
	const stub = await fs.realpath(setting.stub).catch(() => setting.stub);
	for (const folder of (await searchPath()).split(':')) {
		const found = await findOnPath('git', folder);
		if (found !== null && (await fs.realpath(found).catch(() => found)) !== stub) return found;
	}
	return null;
}

const AUTHOR = {name: 'SoloCrew', email: 'noreply@solocrew.invalid'};

/**
 * git's environment: none of the app's GIT_* variables, which could point it at another repository or
 * name another author, nor the user's own git settings (a signature that asks for a passphrase, hooks,
 * a template, another object or ref format); SoloCrew as the author and committer.
 */
export function gitEnvironment(): NodeJS.ProcessEnv {
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
	return {
		...env,
		GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_AUTHOR_NAME: AUTHOR.name,
		GIT_AUTHOR_EMAIL: AUTHOR.email,
		GIT_COMMITTER_NAME: AUTHOR.name,
		GIT_COMMITTER_EMAIL: AUTHOR.email,
	};
}

// The same for a git too old to know GIT_CONFIG_GLOBAL: no signature, no hooks, SHA-1 and plain refs,
// as any git reads them. And the fsmonitor daemon, which the repository may turn on for later
// commands, isn't started by these.
export const ONE_OFF = [
	'-c',
	'commit.gpgsign=false',
	'-c',
	'core.hooksPath=/dev/null',
	'-c',
	'init.defaultObjectFormat=sha1',
	'-c',
	'init.defaultRefFormat=files',
	'-c',
	'core.fsmonitor=false',
];

const lastLine = (text: string) => text.trim().split('\n').at(-1) ?? '';
/** Whether two paths lead to the same folder, by identity: macOS reaches one by more than one path. */
export async function sameFolder(one: string, other: string): Promise<boolean> {
	const [a, b] = await Promise.all([fs.stat(one), fs.stat(other)]);
	return a.dev === b.dev && a.ino === b.ino;
}
const isThere = (file: string) =>
	fs.lstat(file).then(
		() => true,
		() => false,
	);
/**
 * A .gitignore's bytes, null when it isn't there, or `other` when it isn't a plain file of its own (a
 * link, or a hard link that another file shares, which appending to would change too).
 */
async function ignoreBytes(file: string): Promise<Buffer | null | 'other'> {
	const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return null;
		throw error;
	});
	if (stat === null) return null;
	return stat.isFile() && stat.nlink === 1 ? fs.readFile(file) : 'other';
}

/**
 * Whether `folder` is `inside` (the home folder, say) or holds it, by identity: macOS reaches one folder
 * by more than one path (the Data volume's, say), so the parents of `inside` are walked by `..`, as the
 * disk has them.
 */
async function holds(folder: string, inside: string): Promise<boolean> {
	const target = await fs.stat(folder);
	let up = inside;
	for (let depth = 0; depth < 64; depth += 1) {
		const at = await fs.stat(up).catch(() => null);
		if (at === null) return false;
		if (at.dev === target.dev && at.ino === target.ino) return true;
		const parent = await fs.stat(`${up}/..`).catch(() => null);
		if (parent === null || (parent.dev === at.dev && parent.ino === at.ino)) return false;
		up = `${up}/..`;
	}
	return false;
}

/** The SoloCrew folder's history, in SoloCrew's own folder (SOLOCREW_HOME, ~/.solocrew by default). */
export const HISTORY = 'workspace.git';

const CHANGED = 'The SoloCrew folder or its history changed while SoloCrew was starting the history; check again';

/**
 * The rules after a .gitignore that was there before, its bytes as they were, so the rules win where
 * they differ: always what was there and then more, which is appended rather than the file replaced.
 */
function withRules(kept: Buffer | null): Buffer {
	const rules = Buffer.from(GIT_RULES);
	if (kept === null || kept.length === 0) return rules;
	if (kept.includes(rules)) return kept;
	return Buffer.concat([kept, Buffer.from(kept.at(-1) === 0x0a ? '\n' : '\n\n'), rules]);
}

/**
 * Where a history is set aside in `home`: workspace-<YYYYMMDD-HHMMSS>.git, in this Mac's time, with -2,
 * -3… after it when that name is taken (two changes in one second, or a clock set back), so no history
 * set aside earlier is ever replaced.
 */
const running = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
};

/**
 * fork: whether the history's lock was left behind, as the sync tells: its process is gone on this Mac, or
 * it is over 10 minutes old (by its start, else by the folder's own time), except a run of the sync still
 * at work on this Mac, which only the task tool takes over.
 */
async function staleLock(lock: string): Promise<boolean> {
	const text = await fs.readFile(path.join(lock, 'owner'), 'utf8').catch(() => null);
	let owner: unknown = null;
	try {
		owner = text === null ? null : JSON.parse(text);
	} catch {}
	const record = isRecord(owner) ? owner : {};
	const here = record.host === os.hostname() && typeof record.pid === 'number';
	const alive = here && running(record.pid as number);
	if (here && !alive) return true;
	if (alive && record.by === 'workspace-sync') return false;
	const started = typeof record.started === 'string' ? Date.parse(record.started) : Number.NaN;
	const since = Number.isNaN(started) ? ((await fs.stat(lock).catch(() => null))?.mtimeMs ?? null) : started;
	return since !== null && Date.now() - since > 600_000;
}

/**
 * fork: takes the history's lock (`solocrew.lock`, as the folder's sync and the task tool take it: made with
 * mkdir, holding an owner with this process) so nothing is at work in a history while it is set aside: a
 * run at work in it would go on in the new one. One left behind is taken over as the sync does (whoever
 * makes `solocrew.lock.takeover` beside it removes it; one over 30 seconds old was left by a taker that
 * died). Waits `wait` ms at most for one held; false if it stays held. The lock goes aside with the history.
 */
async function holdHistory(history: string, wait: number): Promise<boolean> {
	const lock = path.join(history, 'solocrew.lock');
	const owner = JSON.stringify({
		pid: process.pid,
		host: os.hostname(),
		started: new Date().toISOString(),
		id: randomBytes(8).toString('hex'),
		by: 'solocrew',
	});
	for (const end = Date.now() + wait; ; ) {
		const made = await fs.mkdir(lock).then(
			() => true,
			(error: NodeJS.ErrnoException) => {
				if (error.code === 'EEXIST') return false;
				throw error;
			},
		);
		if (made) {
			await fs.writeFile(path.join(lock, 'owner'), owner).catch(async (error: unknown) => {
				await fs.rm(lock, {recursive: true, force: true});
				throw error;
			});
			return true;
		}
		if (await staleLock(lock)) {
			const takeover = `${lock}.takeover`;
			const taking = await fs.mkdir(takeover).then(
				() => true,
				() => false,
			);
			if (taking) {
				try {
					if (await staleLock(lock)) await fs.rm(lock, {recursive: true, force: true});
				} finally {
					await fs.rmdir(takeover).catch(() => undefined);
				}
				continue;
			}
			const left = await fs.stat(takeover).catch(() => null);
			if (left !== null && Date.now() - left.mtimeMs > 30_000) await fs.rmdir(takeover).catch(() => undefined);
		}
		if (Date.now() >= end) return false;
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
}

async function asidePath(home: string, now = new Date()): Promise<string> {
	const two = (value: number) => String(value).padStart(2, '0');
	const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
	const name = `workspace-${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
	let aside = path.join(home, `${name}.git`);
	for (let n = 2; await isThere(aside); n += 1) aside = path.join(home, `${name}-${n}.git`);
	return aside;
}

/**
 * Whether the git `git version --build-options` describes reads core.fsmonitor=true as its own daemon,
 * with the daemon's macOS fixes (2.48): before 2.36 the value names a hook to run, which makes a git
 * before 2.26 miss changes and later ones warn on every command.
 */
export function fsmonitorDaemon(built: string): boolean {
	const [, major = '0', minor = '0'] = /^git version (\d+)\.(\d+)/.exec(built) ?? [];
	const recent = Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 48);
	return recent && built.includes('fsmonitor--daemon');
}

/**
 * Keeps the history of `folder` in `home` (SoloCrew's own folder) as workspace.git, a git repository whose
 * work tree is the folder, made with `git` unless git reads the one there as the folder's already. One
 * that is another folder's (the SoloCrew folder changed), or that git can't read, is set aside as
 * workspace-<time>.git, never deleted. A new one is made in a folder of this try's own in `home`, then
 * renamed into place, so one there always has the rules as its first commit and a try cut short leaves
 * nothing in the SoloCrew folder. A folder with a .git of its own, file or folder, is a repository
 * someone made: no history is made for it and nothing is deleted. The home folder, and one holding it,
 * never gets one, and a .gitignore that isn't a plain file, or can't be read, is never changed, nor one
 * changed while the history was made. Never throws: what went wrong is logged and said.
 */
export async function ensureRepository(
	folder: string,
	git: string,
	home: string,
	homedir = os.homedir(),
	lockWait = 30_000,
): Promise<SoloCrewGit> {
	const failed = (reason: string, step: string): SoloCrewGit => {
		logger.warn('Couldn’t keep the SoloCrew folder’s history', {step});
		return {state: 'failed', reason};
	};
	const env = gitEnvironment();
	// The folder as the disk names it, read once: what git records in core.worktree and where the rules
	// go, the same folder even when a link to it leads elsewhere meanwhile.
	const real = await fs.realpath(folder).catch(() => null);
	if (
		real === null ||
		!(await fs.stat(real).then(
			(stat) => stat.isDirectory(),
			() => false,
		))
	) {
		return failed('The SoloCrew folder isn’t there', 'folder');
	}
	// Every file in the home folder would be in its work tree, for a later commit to take.
	if (await holds(real, homedir).catch(() => false)) {
		return failed(
			'The SoloCrew folder is, or holds, your home folder, which SoloCrew doesn’t keep a history of',
			'home',
		);
	}
	const dotGit = path.join(real, '.git');
	if (await isThere(dotGit)) {
		return failed(
			'The SoloCrew folder is a git repository itself (it has a .git), so SoloCrew can’t keep its history while that’s there',
			'git',
		);
	}
	// Nor its own folder, one holding it (SOLOCREW_HOME inside the SoloCrew folder) or one inside it (the
	// history itself, picked by mistake): the history would be in its own work tree, or set aside from
	// under it. Made first, so it is there to compare; it is SoloCrew's anyway.
	await fs.mkdir(home, {recursive: true, mode: 0o700}).catch(() => undefined);
	if ((await holds(real, home).catch(() => false)) || (await holds(home, real).catch(() => false))) {
		return failed('The SoloCrew folder is, holds, or is inside the folder where SoloCrew keeps its history', 'home');
	}
	const history = path.join(home, HISTORY);
	// What is there now, by identity: only that is ever set aside, never one another try put there since.
	const seen = await fs.lstat(history).catch(() => null);
	if (seen !== null) {
		// The work tree git reads in its core.worktree; run from `home`, so one without it names no folder.
		const top = await run(
			git,
			[...ONE_OFF, '-C', home, `--git-dir=${history}`, 'rev-parse', '--show-toplevel'],
			env,
			15_000,
		);
		// Only the line end comes off: a folder's name may end with a space.
		if (top.code === 0 && (await sameFolder(top.stdout.replace(/\n$/, ''), real).catch(() => false))) {
			return {state: 'repository'};
		}
		// No answer (a slow disk, say) is no reason to set a history aside.
		if (top.code === null) return failed('git didn’t answer', 'history');
	}
	const ignore = path.join(real, '.gitignore');
	let scratch: string | null = null;
	try {
		const kept = await ignoreBytes(ignore);
		if (kept === 'other') {
			return failed(
				'The SoloCrew folder’s .gitignore isn’t a plain file of its own, which SoloCrew doesn’t change',
				'gitignore',
			);
		}
		// This try's own: another try, or another SoloCrew build's at the same moment, has its own.
		// ponytail: a try cut short (the app quit midway) leaves its folder in `home`, outside the SoloCrew
		// folder; remove stale ones at the next try if they ever pile up.
		scratch = await fs.mkdtemp(path.join(home, '.workspace-git-'));
		const merged = withRules(kept);
		await fs.writeFile(path.join(scratch, '.gitignore'), merged);
		const built = await run(git, ['version', '--build-options'], env, 15_000);
		const made = path.join(scratch, HISTORY);
		const steps = [
			// The SoloCrew folder as its work tree, which git records by its real path in core.worktree. No
			// template: none of the user's hooks or files.
			[`--work-tree=${real}`, 'init', '--quiet', '--template='],
			// Rather than init's --initial-branch, which a git before 2.28 doesn't know.
			['symbolic-ref', 'HEAD', 'refs/heads/main'],
			// The first commit takes the scratch folder's .gitignore, never anything in the SoloCrew folder.
			[`--work-tree=${scratch}`, 'add', '--force', '--', '.gitignore'],
			[`--work-tree=${scratch}`, 'commit', '--quiet', '--message', 'What the SoloCrew folder’s repository leaves out'],
			// The folder can hold many thousands of files, which git would otherwise look through in full for
			// every status. The fsmonitor daemon watches a history kept outside its work tree as well.
			['config', 'core.untrackedCache', 'true'],
			...(fsmonitorDaemon(built.stdout) ? [['config', 'core.fsmonitor', 'true']] : []),
		];
		for (const step of steps) {
			const ran = await run(git, [...ONE_OFF, '-C', scratch, `--git-dir=${made}`, ...step], env, 30_000);
			const name = step.find((word) => !word.startsWith('--')) ?? 'git';
			if (ran.code !== 0) return failed(lastLine(ran.stderr) || `git ${name} failed`, name);
		}
		// What changed meanwhile wins: a .gitignore someone edited or replaced, a .git someone made, a history
		// other than the one read at first (another try's), or the folder's path leading elsewhere. The next
		// try starts over from it.
		const now = await ignoreBytes(ignore);
		const same = now === null || now === 'other' || kept === null ? now === kept : now.equals(kept);
		const moved = !(await sameFolder(folder, real).catch(() => false));
		const there = await fs.lstat(history).catch(() => null);
		const other = seen === null ? there !== null : there?.dev !== seen.dev || there?.ino !== seen.ino;
		if (!same || moved || other || (await isThere(dotGit))) return failed(CHANGED, 'changed');
		// The rules first: a history in place without them would leave sign-ins to the next git add. A
		// .gitignore that appears from here on stays: one is copied in only while none is there.
		if (kept === null) {
			const copied = await fs.copyFile(path.join(scratch, '.gitignore'), ignore, fsConstants.COPYFILE_EXCL).then(
				() => true,
				(error: NodeJS.ErrnoException) => {
					if (error.code === 'EEXIST') return false;
					throw error;
				},
			);
			if (!copied) return failed(CHANGED, 'changed');
		} else if (merged !== kept) {
			// The rules after its lines, appended: the file keeps its mode, a line saved since the last read
			// stays, and nothing is written through a link that replaced it meanwhile.
			await fs.appendFile(ignore, merged.subarray(kept.length), {
				flag: fsConstants.O_WRONLY | fsConstants.O_APPEND | fsConstants.O_NOFOLLOW,
			});
		}
		// Only now is the history read at first set aside, so a try that fails leaves it in use.
		// ponytail: checked just above, not locked: two app processes sharing SOLOCREW_HOME can still set
		// aside a history the other made a moment ago (kept, never deleted). Take a lock file in `home`
		// around reading and replacing it if that ever bites.
		if (seen !== null) {
			// Only a folder has anything at work in it.
			if (seen.isDirectory() && !(await holdHistory(history, lockWait))) {
				return failed('The SoloCrew folder’s history is in use (its sync, say); try again in a moment', 'lock');
			}
			await fs.rename(history, await asidePath(home)).catch(async (error: unknown) => {
				await fs.rm(path.join(history, 'solocrew.lock'), {recursive: true, force: true});
				throw error;
			});
		}
		// A rename never replaces a folder with something in it: another try's history stays.
		await fs.rename(made, history);
		return {state: 'repository'};
	} catch (error) {
		return failed(errorMessage(error), 'files');
	} finally {
		if (scratch !== null) await fs.rm(scratch, {recursive: true, force: true}).catch(() => undefined);
	}
}

/** The SoloCrew folder's history, kept in `home` once git is there: whether it is, and why not. */
export async function makeRepository(folder: string, home: string): Promise<SoloCrewGit> {
	const git = await findGit(recentPath).catch(() => null);
	return git === null ? {state: 'missing'} : ensureRepository(folder, git, home);
}

/**
 * Opens Apple's installer for the Command Line Tools, which include git, and returns at once: it runs in
 * a window of its own for a few minutes. Fails with what xcode-select said, as when they're there.
 */
export async function installGit(xcodeSelect = GIT_SETTING.xcodeSelect): Promise<void> {
	const ran = await run(xcodeSelect, ['--install'], process.env, 30_000);
	if (ran.code !== 0) throw new Error(lastLine(`${ran.stdout}\n${ran.stderr}`) || 'xcode-select couldn’t start it');
}
