// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder as a git repository on this Mac, where the task system keeps its files
// and commits them. Once git is there (Apple's Command Line Tools, or another git on the login shell's
// PATH), a SoloCrew folder that isn't the top of its own work tree becomes one, with GIT_RULES as its
// .gitignore in its first and only commit. The /usr/bin/git stub is never run while the Command Line
// Tools are missing: it opens Apple's installer instead of running. A device keeps the same rules in
// its repository's local exclude (SoloCrewRemote).

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
 * the first other git on the login shell's PATH (Homebrew's, say), which is read only then; null when
 * there is none.
 */
export async function findGit(
	searchPath: () => Promise<string>,
	setting: GitSetting = GIT_SETTING,
): Promise<string | null> {
	const developer = await run(setting.xcodeSelect, ['-p'], process.env, 15_000);
	const folder = developer.stdout.trim();
	if (developer.code === 0 && path.isAbsolute(folder)) {
		if ((await findOnPath('git', path.join(folder, 'usr', 'bin'))) !== null) return setting.stub;
	}
	const stubFolder = path.dirname(setting.stub);
	const others = (await searchPath()).split(':').filter((each) => path.resolve(each) !== stubFolder);
	return findOnPath('git', others.join(':'));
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
// as any git reads them. And the fsmonitor daemon, which the repository turns on for later commands,
// isn't started by these.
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

// Where the repository is made before it is moved in, inside the folder so it is on the same disk.
const SCRATCH = '.solocrew-git-new';

const lastLine = (text: string) => text.trim().split('\n').at(-1) ?? '';
const realPath = (folder: string) =>
	fs.realpath(folder).then(
		(real) => real.normalize('NFC'),
		() => null,
	);

/** The rules after the lines of a .gitignore that was there before, so the rules win where they differ. */
function withRules(kept: string | null): string {
	if (kept === null || kept.trim() === '') return GIT_RULES;
	if (kept.includes(GIT_RULES)) return kept;
	return `${kept.endsWith('\n') ? kept : `${kept}\n`}\n${GIT_RULES}`;
}

/**
 * Makes `folder` a git repository with `git`, unless it is the top of its own work tree already, which
 * is left exactly as it is; a folder inside another repository gets its own. The repository is made in
 * a folder of its own inside it, then moved in, so one that appears there always has the rules as its
 * first commit. The home folder is never made one. Never throws: what went wrong is logged and said.
 */
export async function ensureRepository(folder: string, git: string, homedir = os.homedir()): Promise<SoloCrewGit> {
	const failed = (reason: string, step: string): SoloCrewGit => {
		logger.warn('Couldn’t make the SoloCrew folder a git repository', {step});
		return {state: 'failed', reason};
	};
	const env = gitEnvironment();
	const real = await realPath(folder);
	if (real === null) return failed('The SoloCrew folder isn’t there', 'folder');
	// Every folder in it that isn't a repository of its own would become part of one, and Claude Code
	// would keep their local settings in the home folder's .claude.
	if (real === (await realPath(homedir))) {
		return failed('The SoloCrew folder is your home folder, which SoloCrew doesn’t make a git repository', 'home');
	}
	const top = await run(git, [...ONE_OFF, '-C', folder, 'rev-parse', '--show-toplevel'], env, 15_000);
	// Only the line end comes off: a folder's name may end with a space.
	if (top.code === 0 && (await realPath(top.stdout.replace(/\n$/, ''))) === real) {
		return {state: 'repository', reason: null};
	}
	// A .git git doesn't read as this folder's own (broken, or another account's) is left alone.
	if (
		await fs.lstat(path.join(folder, '.git')).then(
			() => true,
			() => false,
		)
	) {
		const why = lastLine(top.stderr);
		return failed(`The SoloCrew folder has a .git that git doesn’t read as its repository${why && `: ${why}`}`, 'git');
	}
	const scratch = path.join(folder, SCRATCH);
	try {
		// What an earlier try left, cut short before it moved the repository in.
		await fs.rm(scratch, {recursive: true, force: true});
		await fs.mkdir(scratch);
		const kept = await fs.readFile(path.join(folder, '.gitignore'), 'utf8').catch(() => null);
		await fs.writeFile(path.join(scratch, '.gitignore'), withRules(kept));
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
			['config', 'core.fsmonitor', 'true'],
		];
		for (const step of steps) {
			const ran = await run(git, [...ONE_OFF, '-C', scratch, ...step], env, 30_000);
			if (ran.code !== 0) return failed(lastLine(ran.stderr) || `git ${step[0]} failed`, step[0]);
		}
		// The rules first: a repository moved in without them would leave sign-ins to the next git add.
		await fs.rename(path.join(scratch, '.gitignore'), path.join(folder, '.gitignore'));
		await fs.rename(path.join(scratch, '.git'), path.join(folder, '.git'));
		return {state: 'repository', reason: null};
	} catch (error) {
		return failed(error instanceof Error ? error.message : String(error), 'files');
	} finally {
		await fs.rm(scratch, {recursive: true, force: true}).catch(() => undefined);
	}
}

/** The SoloCrew folder made a repository once git is there: whether it is one, and why not. */
export async function makeRepository(folder: string): Promise<SoloCrewGit> {
	const git = await findGit(recentPath).catch(() => null);
	return git === null ? {state: 'missing', reason: null} : ensureRepository(folder, git);
}

/**
 * Opens Apple's installer for the Command Line Tools, which include git, and returns at once: it runs in
 * a window of its own for a few minutes. Fails with what xcode-select said, as when they're there.
 */
export async function installGit(setting: GitSetting = GIT_SETTING): Promise<void> {
	const ran = await run(setting.xcodeSelect, ['--install'], process.env, 30_000);
	if (ran.code !== 0) throw new Error(lastLine(`${ran.stdout}\n${ran.stderr}`) || 'xcode-select couldn’t start it');
}
