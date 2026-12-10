// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder as a git repository on this Mac, where the task system keeps its files
// and commits them. Once git is there (Apple's Command Line Tools, or another git on the login shell's
// PATH), a SoloCrew folder that isn't the top of its own work tree becomes one, with GIT_RULES as its
// .gitignore in its first and only commit. The /usr/bin/git stub is never run while the Command Line
// Tools are missing: it opens Apple's installer instead of running. A device keeps the same rules in
// its repository's local exclude (SoloCrewRemote).

import {constants as fsConstants} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {findOnPath, recentPath, run} from '@electron/main/SoloCrewSprite';
import type {SoloCrewGit} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const logger = createChildLogger('SoloCrewGit');

/**
 * What the SoloCrew folder's repository leaves out, the same on every Mac: this Mac's .gitignore, and
 * a device's local exclude. A Claude config folder is tracked by allowlist, so a file a later Claude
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
const ONE_OFF = [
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
async function sameFolder(one: string, other: string): Promise<boolean> {
	const [a, b] = await Promise.all([fs.stat(one), fs.stat(other)]);
	return a.dev === b.dev && a.ino === b.ino;
}
const isThere = (file: string) =>
	fs.lstat(file).then(
		() => true,
		() => false,
	);
/** A .gitignore's bytes, null when it isn't there, or `other` when it isn't a plain file (a link, say). */
async function ignoreBytes(file: string): Promise<Buffer | null | 'other'> {
	const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return null;
		throw error;
	});
	if (stat === null) return null;
	return stat.isFile() ? fs.readFile(file) : 'other';
}

/**
 * Whether `folder` is the home folder or holds it, by identity: macOS reaches one folder by more than
 * one path (the Data volume's, say), so its parents are walked by `..`, as the disk has them.
 */
async function holdsHome(folder: string, homedir: string): Promise<boolean> {
	const target = await fs.stat(folder);
	let up = homedir;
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

const CHANGED = 'The SoloCrew folder changed while it was being made a git repository; check again';

// The local exclude of a repository made here: the folder of a try cut short (the app quit midway),
// which holds a repository git add would otherwise stop at.
const LOCAL_EXCLUDE = '/.solocrew-git-*/\n';

/** The rules after a .gitignore that was there before, its bytes as they were, so the rules win where they differ. */
function withRules(kept: Buffer | null): Buffer {
	const rules = Buffer.from(GIT_RULES);
	if (kept === null || kept.toString('latin1').trim() === '') return rules;
	if (kept.includes(rules)) return kept;
	return Buffer.concat([kept, Buffer.from(kept.at(-1) === 0x0a ? '\n' : '\n\n'), rules]);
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
 * Makes `folder` a git repository with `git`, unless it is the top of its own work tree already, which
 * is left exactly as it is; a folder inside another repository gets its own. The repository is made in
 * a folder of this try's own inside it, then moved in, so one that appears there always has the rules
 * as its first commit. The home folder, and one holding it, is never made one, and a .gitignore that
 * isn't a plain file, or can't be read, is never replaced, nor one changed while the repository was
 * made. Never throws: what went wrong is logged and said.
 */
export async function ensureRepository(folder: string, git: string, homedir = os.homedir()): Promise<SoloCrewGit> {
	const failed = (reason: string, step: string): SoloCrewGit => {
		logger.warn('Couldn’t make the SoloCrew folder a git repository', {step});
		return {state: 'failed', reason};
	};
	const env = gitEnvironment();
	if (
		!(await fs.stat(folder).then(
			(stat) => stat.isDirectory(),
			() => false,
		))
	) {
		return failed('The SoloCrew folder isn’t there', 'folder');
	}
	// Every folder in it that isn't a repository of its own would become part of one, and Claude Code
	// would keep their local settings, trust and memory at its top.
	if (await holdsHome(folder, homedir).catch(() => false)) {
		return failed(
			'The SoloCrew folder is, or holds, your home folder, which SoloCrew doesn’t make a git repository',
			'home',
		);
	}
	const top = await run(git, [...ONE_OFF, '-C', folder, 'rev-parse', '--show-toplevel'], env, 15_000);
	// Only the line end comes off: a folder's name may end with a space.
	if (top.code === 0 && (await sameFolder(top.stdout.replace(/\n$/, ''), folder).catch(() => false))) {
		return {state: 'repository'};
	}
	// A .git git doesn't read as this folder's own (broken, or another account's) is left alone.
	if (await isThere(path.join(folder, '.git'))) {
		const why = lastLine(top.stderr);
		return failed(`The SoloCrew folder has a .git that git doesn’t read as its repository${why && `: ${why}`}`, 'git');
	}
	const ignore = path.join(folder, '.gitignore');
	let scratch: string | null = null;
	try {
		const kept = await ignoreBytes(ignore);
		if (kept === 'other') {
			return failed('The SoloCrew folder’s .gitignore isn’t a plain file, which SoloCrew doesn’t replace', 'gitignore');
		}
		// This try's own: another try, or another SoloCrew build's at the same moment, has its own.
		// ponytail: a try cut short (the app quit midway) leaves its folder behind, which the repository's
		// local exclude leaves out; remove stale ones at the next try if they ever pile up.
		scratch = await fs.mkdtemp(path.join(folder, '.solocrew-git-'));
		const merged = withRules(kept);
		await fs.writeFile(path.join(scratch, '.gitignore'), merged);
		const built = await run(git, ['version', '--build-options'], env, 15_000);
		const steps = [
			// No template: none of the user's hooks or files.
			['init', '--quiet', '--template='],
			// Rather than init's --initial-branch, which a git before 2.28 doesn't know.
			['symbolic-ref', 'HEAD', 'refs/heads/main'],
			['add', '--force', '--', '.gitignore'],
			['commit', '--quiet', '--message', 'What the SoloCrew folder’s repository leaves out'],
			// The folder can hold many thousands of files, which git would otherwise look through in full for
			// every status.
			['config', 'core.untrackedCache', 'true'],
			...(fsmonitorDaemon(built.stdout) ? [['config', 'core.fsmonitor', 'true']] : []),
		];
		// After init, the scratch's own .git by name: never a repository the SoloCrew folder may be in.
		const own = [`--git-dir=${path.join(scratch, '.git')}`, `--work-tree=${scratch}`];
		for (const [index, step] of steps.entries()) {
			const ran = await run(git, [...ONE_OFF, '-C', scratch, ...(index === 0 ? [] : own), ...step], env, 30_000);
			if (ran.code !== 0) return failed(lastLine(ran.stderr) || `git ${step[0]} failed`, step[0]);
		}
		await fs.mkdir(path.join(scratch, '.git', 'info'), {recursive: true});
		await fs.writeFile(path.join(scratch, '.git', 'info', 'exclude'), LOCAL_EXCLUDE);
		// What changed there meanwhile wins: a .gitignore someone edited or replaced, or a .git another try
		// moved in. The next try starts over from it.
		const now = await ignoreBytes(ignore);
		const same = now === null || now === 'other' || kept === null ? now === kept : now.equals(kept);
		if (!same || (await isThere(path.join(folder, '.git')))) return failed(CHANGED, 'changed');
		// The rules first: a repository moved in without them would leave sign-ins to the next git add. A
		// .gitignore that appears from here on stays: one is copied in only while none is there, and the
		// .git renamed in only while none is (a rename never replaces a folder with something in it).
		const rules = path.join(scratch, '.gitignore');
		if (kept === null) {
			const copied = await fs.copyFile(rules, ignore, fsConstants.COPYFILE_EXCL).then(
				() => true,
				(error: NodeJS.ErrnoException) => {
					if (error.code === 'EEXIST') return false;
					throw error;
				},
			);
			if (!copied) return failed(CHANGED, 'changed');
		} else if (merged !== kept) {
			// Its lines and the rules, as the file it replaces was: the same mode.
			// ponytail: a save in the moment since the last read is lost; POSIX has no compare-and-swap of
			// a file's contents. Move the old one aside first and compare it if that ever bites.
			await fs.chmod(rules, (await fs.stat(ignore)).mode & 0o7777);
			await fs.rename(rules, ignore);
		}
		await fs.rename(path.join(scratch, '.git'), path.join(folder, '.git'));
		return {state: 'repository'};
	} catch (error) {
		return failed(errorMessage(error), 'files');
	} finally {
		if (scratch !== null) await fs.rm(scratch, {recursive: true, force: true}).catch(() => undefined);
	}
}

/** The SoloCrew folder made a repository once git is there: whether it is one, and why not. */
export async function makeRepository(folder: string): Promise<SoloCrewGit> {
	const git = await findGit(recentPath).catch(() => null);
	return git === null ? {state: 'missing'} : ensureRepository(folder, git);
}

/**
 * Opens Apple's installer for the Command Line Tools, which include git, and returns at once: it runs in
 * a window of its own for a few minutes. Fails with what xcode-select said, as when they're there.
 */
export async function installGit(xcodeSelect = GIT_SETTING.xcodeSelect): Promise<void> {
	const ran = await run(xcodeSelect, ['--install'], process.env, 30_000);
	if (ran.code !== 0) throw new Error(lastLine(`${ran.stdout}\n${ran.stderr}`) || 'xcode-select couldn’t start it');
}
