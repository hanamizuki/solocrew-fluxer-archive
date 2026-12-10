// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder's history on this Mac, kept outside it, with this Mac's own git in folders
// the test makes under the system's temporary folder: never the real SoloCrew folder, SoloCrew's own
// folder or the home folder. Where git comes from is played by fakes, so the /usr/bin/git stub is never
// run here.

import {execFileSync, spawnSync} from 'node:child_process';
import {
	chmodSync,
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	ensureRepository,
	findGit,
	fsmonitorDaemon,
	GIT_RULES,
	type GitSetting,
	gitEnvironment,
	HISTORY,
	installGit,
} from '@electron/main/SoloCrewGit';
import {afterAll, describe, expect, it, vi} from 'vitest';

vi.mock('@electron/common/Logger', () => ({createChildLogger: () => ({info() {}, warn() {}})}));

const tmp = realpathSync(os.tmpdir());
const root = realpathSync(mkdtempSync(path.join(tmp, 'solocrew-git-')));

afterAll(() => {
	// Only the folder this test made, right under the system's temporary folder.
	if (path.dirname(root) === tmp && path.basename(root).startsWith('solocrew-git-')) {
		rmSync(root, {recursive: true, force: true});
	}
});

/** A new folder for one case, inside the test's own. */
function folderFor(name: string): string {
	const folder = path.join(root, name);
	const inside = path.relative(root, folder);
	if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`Not inside: ${folder}`);
	rmSync(folder, {recursive: true, force: true});
	mkdirSync(folder, {recursive: true});
	return folder;
}

function executable(file: string, contents: string): void {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, contents);
	chmodSync(file, 0o755);
}

/** A git that runs: its Command Line Tools' while there are some, else Homebrew's; never the stub without them. */
function realGit(): string | undefined {
	if (process.platform !== 'darwin') return ['/usr/bin/git', '/usr/local/bin/git'].find((file) => existsSync(file));
	if (spawnSync('/usr/bin/xcode-select', ['-p']).status === 0) return '/usr/bin/git';
	return ['/opt/homebrew/bin/git', '/usr/local/bin/git'].find((file) => existsSync(file));
}

const GIT = realGit();

/** git for the test's own checks: as SoloCrew's, without the user's settings or the fsmonitor daemon. */
function git(folder: string, ...args: Array<string>): string {
	const options = {encoding: 'utf8' as const, env: gitEnvironment()};
	return execFileSync(GIT as string, ['-c', 'core.fsmonitor=false', '-C', folder, ...args], options).trim();
}

describe('finding git', () => {
	/**
	 * Where git comes from on a Mac, played by fakes: the stub, which notes when it runs, the folder of the
	 * Command Line Tools with their git, xcode-select with and without them, and Homebrew's git.
	 */
	function fakes(name: string) {
		const folder = folderFor(name);
		const ran = path.join(folder, 'stub-ran');
		const stub = path.join(folder, 'usr-bin', 'git');
		executable(stub, `#!/bin/sh\ntouch '${ran}'\n`);
		const tools = path.join(folder, 'CommandLineTools');
		executable(path.join(tools, 'usr', 'bin', 'git'), '#!/bin/sh\n');
		const present = path.join(folder, 'xcode-select-present');
		executable(present, `#!/bin/sh\necho '${tools}'\n`);
		const missing = path.join(folder, 'xcode-select-missing');
		executable(
			missing,
			'#!/bin/sh\necho "xcode-select: error: unable to get active developer directory" >&2\nexit 2\n',
		);
		const empty = path.join(folder, 'Empty');
		mkdirSync(empty);
		const deleted = path.join(folder, 'xcode-select-deleted');
		executable(deleted, `#!/bin/sh\necho '${empty}'\n`);
		const brew = path.join(folder, 'homebrew', 'bin');
		executable(path.join(brew, 'git'), '#!/bin/sh\n');
		const setting = (xcodeSelect: string): GitSetting => ({xcodeSelect, stub});
		return {stub, ran, present, missing, deleted, brew, setting};
	}

	it('runs the stub while the Command Line Tools are there, without reading the login shell’s PATH', async () => {
		const {stub, present, setting} = fakes('clt');
		const searchPath = vi.fn(async () => '/nowhere');
		await expect(findGit(searchPath, setting(present))).resolves.toBe(stub);
		expect(searchPath).not.toHaveBeenCalled();
	});

	it('takes another git on the PATH without them, Homebrew’s say, and never the stub, even first on the PATH', async () => {
		const {stub, ran, missing, deleted, brew, setting} = fakes('homebrew');
		const stubFolder = path.dirname(stub);
		await expect(findGit(async () => `${stubFolder}:${brew}`, setting(missing))).resolves.toBe(path.join(brew, 'git'));
		// xcode-select can still name their folder once its git is gone.
		await expect(findGit(async () => `${stubFolder}/:${brew}`, setting(deleted))).resolves.toBe(path.join(brew, 'git'));
		await expect(findGit(async () => stubFolder, setting(missing))).resolves.toBeNull();
		// Nor by another name: its folder spelled another way, or a link to it in another folder.
		const linked = path.join(path.dirname(brew), 'linked');
		mkdirSync(linked);
		symlinkSync(stub, path.join(linked, 'git'));
		const others = [`${stubFolder}//`, path.join(stubFolder, '..', 'usr-bin'), linked].join(':');
		await expect(findGit(async () => others, setting(missing))).resolves.toBeNull();
		expect(existsSync(ran)).toBe(false);
	});

	it('turns on fsmonitor for a git whose daemon has its macOS fixes, 2.48 on', () => {
		const built = (version: string, daemon: boolean) =>
			`git version ${version}\ncpu: arm64\n${daemon ? 'feature: fsmonitor--daemon\n' : ''}`;
		expect(fsmonitorDaemon(built('2.54.0', true))).toBe(true);
		expect(fsmonitorDaemon(built('2.48.1', true))).toBe(true);
		expect(fsmonitorDaemon(built('3.0.0', true))).toBe(true);
		// Apple's Command Line Tools have shipped 2.39 for years.
		expect(fsmonitorDaemon(built('2.39.5 (Apple Git-154)', true))).toBe(false);
		expect(fsmonitorDaemon(built('2.50.1', false))).toBe(false);
		expect(fsmonitorDaemon(built('2.24.3', false))).toBe(false);
		expect(fsmonitorDaemon('')).toBe(false);
	});

	it('opens Apple’s installer, and says why when it can’t', async () => {
		const folder = folderFor('install');
		const asked = path.join(folder, 'asked');
		const opens = path.join(folder, 'xcode-select');
		executable(
			opens,
			`#!/bin/sh\necho "$@" > '${asked}'\necho 'xcode-select: note: install requested for command line developer tools'\n`,
		);
		await expect(installGit(opens)).resolves.toBeUndefined();
		expect(readFileSync(asked, 'utf8')).toBe('--install\n');
		const refuses = path.join(folder, 'xcode-select-refuses');
		executable(
			refuses,
			`#!/bin/sh\necho 'xcode-select: note: Command line tools are already installed.' >&2\nexit 1\n`,
		);
		await expect(installGit(refuses)).rejects.toThrow('xcode-select: note: Command line tools are already installed.');
	});
});

describe.skipIf(GIT === undefined)('keeping the SoloCrew folder’s history outside it', () => {
	const gitPath = GIT as string;
	/** SoloCrew's own folder for one case, not made yet: where the history is kept, as ~/.solocrew is. */
	const homeFor = (name: string) => path.join(folderFor(`${name}-home`), '.solocrew');
	/** git on the history kept in `home`, its work tree `folder` as its core.worktree says. */
	const history = (home: string, folder: string, ...args: Array<string>) =>
		git(folder, `--git-dir=${path.join(home, HISTORY)}`, ...args);
	const itself = {
		state: 'failed',
		reason:
			'The SoloCrew folder is a git repository itself (it has a .git), so SoloCrew can’t keep its history while that’s there',
	};
	const changed = {
		state: 'failed',
		reason: 'The SoloCrew folder or its history changed while SoloCrew was starting the history; check again',
	};

	it('keeps it in workspace.git: the rules as the folder’s .gitignore and only commit, by SoloCrew, on main', async () => {
		const folder = path.join(folderFor('new'), 'SoloCrew');
		mkdirSync(path.join(folder, 'workspace', 'scout'), {recursive: true});
		writeFileSync(path.join(folder, 'notes.md'), 'hello\n');
		const home = homeFor('new');
		// The app's own git variables, another author and another repository, don't reach it.
		vi.stubEnv('GIT_AUTHOR_NAME', 'Someone Else');
		vi.stubEnv('GIT_DIR', path.join(root, 'elsewhere'));
		try {
			await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual({state: 'repository'});
		} finally {
			vi.unstubAllEnvs();
		}
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe(GIT_RULES);
		expect(history(home, folder, 'log', '--format=%an <%ae>|%cn <%ce>|%s')).toBe(
			'SoloCrew <noreply@solocrew.invalid>|SoloCrew <noreply@solocrew.invalid>|What the SoloCrew folder’s repository leaves out',
		);
		expect(history(home, folder, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('.gitignore');
		expect(history(home, folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
		expect(history(home, folder, 'config', '--get', 'core.worktree')).toBe(realpathSync(folder));
		expect(history(home, folder, 'rev-parse', '--show-toplevel')).toBe(folder);
		expect(history(home, folder, 'config', '--local', '--get', 'core.untrackedCache')).toBe('true');
		const daemon = fsmonitorDaemon(execFileSync(gitPath, ['version', '--build-options'], {encoding: 'utf8'}));
		const fsmonitor = spawnSync(
			gitPath,
			[`--git-dir=${path.join(home, HISTORY)}`, 'config', '--get', 'core.fsmonitor'],
			{
				encoding: 'utf8',
				env: gitEnvironment(),
			},
		);
		expect(fsmonitor.stdout.trim()).toBe(daemon ? 'true' : '');
		expect(history(home, folder, 'status', '--porcelain')).toBe('?? notes.md');
		// No .git in the folder: git there, and in an agent's folder in it, finds no repository.
		expect(readdirSync(folder).sort()).toEqual(['.gitignore', 'notes.md', 'workspace']);
		for (const cwd of [folder, path.join(folder, 'workspace', 'scout')]) {
			const found = spawnSync(gitPath, ['rev-parse', '--show-toplevel'], {
				cwd,
				encoding: 'utf8',
				env: {...gitEnvironment(), GIT_CEILING_DIRECTORIES: root},
			});
			expect([found.status, found.stderr]).toEqual([128, expect.stringContaining('not a git repository')]);
		}
		// Nothing left of where it was made.
		expect(readdirSync(home)).toEqual([HISTORY]);
		expect(existsSync(path.join(root, 'elsewhere'))).toBe(false);
		// Asked again, it is there: left as it is.
		const head = history(home, folder, 'rev-parse', 'HEAD');
		await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual({state: 'repository'});
		expect(history(home, folder, 'rev-parse', 'HEAD')).toBe(head);
	});

	it('makes none for a folder with a .git of its own, a repository or not, and leaves it exactly as it is', async () => {
		const folder = folderFor('own');
		const home = homeFor('own');
		git(folder, 'init', '-q');
		writeFileSync(path.join(folder, 'notes.md'), 'mine\n');
		git(folder, 'add', 'notes.md');
		git(folder, 'commit', '-q', '-m', 'mine');
		const head = git(folder, 'rev-parse', 'HEAD');
		const config = readFileSync(path.join(folder, '.git', 'config'), 'utf8');
		await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual(itself);
		expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
		expect(readFileSync(path.join(folder, '.git', 'config'), 'utf8')).toBe(config);
		expect(existsSync(path.join(folder, '.gitignore'))).toBe(false);
		expect(existsSync(home)).toBe(false);
		const broken = folderFor('broken');
		writeFileSync(path.join(broken, '.git'), 'not a repository\n');
		await expect(ensureRepository(broken, gitPath, home)).resolves.toEqual(itself);
		expect(readFileSync(path.join(broken, '.git'), 'utf8')).toBe('not a repository\n');
		expect(readdirSync(broken)).toEqual(['.git']);
	});

	it('keeps the history of a folder inside another repository outside both', async () => {
		const parent = folderFor('parent');
		git(parent, 'init', '-q');
		writeFileSync(path.join(parent, 'README.md'), 'parent\n');
		git(parent, 'add', 'README.md');
		git(parent, 'commit', '-q', '-m', 'parent');
		const head = git(parent, 'rev-parse', 'HEAD');
		const folder = path.join(parent, 'SoloCrew');
		mkdirSync(folder);
		const home = homeFor('parent');
		await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual({state: 'repository'});
		expect(history(home, folder, 'rev-parse', '--show-toplevel')).toBe(folder);
		expect(history(home, folder, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('.gitignore');
		expect(git(parent, 'rev-parse', 'HEAD')).toBe(head);
		expect(existsSync(path.join(folder, '.git'))).toBe(false);
	});

	it('sets the history aside when the SoloCrew folder changes, and starts one for the new folder', async () => {
		const first = folderFor('first');
		const second = folderFor('second');
		const home = homeFor('change');
		await expect(ensureRepository(first, gitPath, home)).resolves.toEqual({state: 'repository'});
		const head = history(home, first, 'rev-parse', 'HEAD');
		// A switch that fails leaves the first folder's history in use.
		const failing = path.join(root, 'git-failing-switch');
		executable(failing, `#!/bin/sh\ncase " $* " in *" commit "*) exit 1 ;; esac\nexec '${gitPath}' "$@"\n`);
		await expect(ensureRepository(second, failing, home)).resolves.toMatchObject({state: 'failed'});
		expect([readdirSync(home), history(home, first, 'rev-parse', 'HEAD')]).toEqual([[HISTORY], head]);
		// Nor while something holds its lock (the folder's sync at work in it): that waits, then fails.
		const lock = path.join(home, HISTORY, 'solocrew.lock');
		mkdirSync(lock);
		await expect(ensureRepository(second, gitPath, home, os.homedir(), 300)).resolves.toEqual({
			state: 'failed',
			reason: 'The SoloCrew folder’s history is in use (its sync, say); try again in a moment',
		});
		expect(history(home, first, 'rev-parse', 'HEAD')).toBe(head);
		// One left behind (its process gone on this Mac) is taken over, as the sync does.
		const gone = spawnSync('/bin/sh', ['-c', 'exit 0']).pid;
		writeFileSync(
			path.join(lock, 'owner'),
			JSON.stringify({pid: gone, host: os.hostname(), started: new Date().toISOString(), id: 'x'}),
		);
		await expect(ensureRepository(second, gitPath, home)).resolves.toEqual({state: 'repository'});
		const aside = readdirSync(home).filter((name) => name !== HISTORY);
		// Set aside under the lock this took, with its owner.
		expect(
			JSON.parse(readFileSync(path.join(home, aside[0] as string, 'solocrew.lock', 'owner'), 'utf8')),
		).toMatchObject({
			pid: process.pid,
			by: 'solocrew',
		});
		expect(aside).toEqual([expect.stringMatching(/^workspace-\d{8}-\d{6}\.git$/)]);
		// The first folder's, whole, under its new name; the new one names the new folder.
		const kept = (...args: Array<string>) => git(first, `--git-dir=${path.join(home, aside[0] as string)}`, ...args);
		expect([kept('rev-parse', 'HEAD'), kept('config', '--get', 'core.worktree')]).toEqual([head, first]);
		expect(history(home, second, 'config', '--get', 'core.worktree')).toBe(second);
		expect(history(home, second, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('.gitignore');
		// Something there git doesn't read as a history is set aside too, never deleted, nor over one set
		// aside before in the same second.
		const other = homeFor('other');
		mkdirSync(other);
		writeFileSync(path.join(other, HISTORY), 'not a history\n');
		writeFileSync(path.join(other, 'workspace-20261210-120000.git'), 'set aside before\n');
		vi.useFakeTimers({toFake: ['Date']});
		vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
		try {
			await expect(ensureRepository(first, gitPath, other)).resolves.toEqual({state: 'repository'});
		} finally {
			vi.useRealTimers();
		}
		expect(readFileSync(path.join(other, 'workspace-20261210-120000.git'), 'utf8')).toBe('set aside before\n');
		expect(readFileSync(path.join(other, 'workspace-20261210-120000-2.git'), 'utf8')).toBe('not a history\n');
	});

	it('never sets aside a history it didn’t read: one another try put there meanwhile stays', async () => {
		const folder = folderFor('meanwhile');
		const home = homeFor('meanwhile');
		const ignore = path.join(folder, '.gitignore');
		const lstat = fsPromises.lstat.bind(fsPromises);
		// Another try publishes its history just as this one reads the .gitignore.
		const reading = vi.spyOn(fsPromises, 'lstat').mockImplementation((async (file: string) => {
			if (file === ignore && !existsSync(path.join(home, HISTORY))) {
				execFileSync(gitPath, [`--git-dir=${path.join(home, HISTORY)}`, `--work-tree=${folder}`, 'init', '-q'], {
					env: gitEnvironment(),
				});
			}
			return lstat(file);
		}) as typeof fsPromises.lstat);
		try {
			await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual(changed);
		} finally {
			reading.mockRestore();
		}
		expect(readdirSync(home)).toEqual([HISTORY]);
		await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual({state: 'repository'});
	});

	it('keeps the lines of a .gitignore that was there, before the rules, which win where they differ', async () => {
		const folder = folderFor('kept');
		writeFileSync(path.join(folder, '.gitignore'), 'build/');
		await expect(ensureRepository(folder, gitPath, homeFor('kept'))).resolves.toMatchObject({state: 'repository'});
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe(`build/\n\n${GIT_RULES}`);
		// Byte for byte, whatever their encoding, and once: a .gitignore holding the rules already keeps them.
		const bytes = Buffer.from([0x62, 0xe9, 0x0a]);
		const latin = folderFor('kept-latin');
		writeFileSync(path.join(latin, '.gitignore'), bytes);
		await expect(ensureRepository(latin, gitPath, homeFor('kept-latin'))).resolves.toMatchObject({state: 'repository'});
		expect(readFileSync(path.join(latin, '.gitignore'))).toEqual(Buffer.concat([bytes, Buffer.from(`\n${GIT_RULES}`)]));
		const again = folderFor('kept-again');
		writeFileSync(path.join(again, '.gitignore'), `mine/\n${GIT_RULES}`);
		const file = statSync(path.join(again, '.gitignore')).ino;
		await expect(ensureRepository(again, gitPath, homeFor('kept-again'))).resolves.toMatchObject({state: 'repository'});
		expect(readFileSync(path.join(again, '.gitignore'), 'utf8')).toBe(`mine/\n${GIT_RULES}`);
		expect(statSync(path.join(again, '.gitignore')).ino).toBe(file);
		// One kept private stays so with the rules after its lines.
		const private_ = folderFor('kept-private');
		writeFileSync(path.join(private_, '.gitignore'), 'secret/\n', {mode: 0o600});
		await expect(ensureRepository(private_, gitPath, homeFor('kept-private'))).resolves.toMatchObject({
			state: 'repository',
		});
		expect(statSync(path.join(private_, '.gitignore')).mode & 0o777).toBe(0o600);
	});

	it('never changes a .gitignore it can’t read, or one that isn’t a plain file of its own', async () => {
		// root reads it anyway.
		if (process.getuid?.() !== 0) {
			const unreadable = folderFor('unreadable');
			writeFileSync(path.join(unreadable, '.gitignore'), 'secret/\n');
			chmodSync(path.join(unreadable, '.gitignore'), 0o000);
			try {
				await expect(ensureRepository(unreadable, gitPath, homeFor('unreadable'))).resolves.toMatchObject({
					state: 'failed',
				});
			} finally {
				chmodSync(path.join(unreadable, '.gitignore'), 0o644);
			}
			expect(readFileSync(path.join(unreadable, '.gitignore'), 'utf8')).toBe('secret/\n');
			expect(readdirSync(unreadable)).toEqual(['.gitignore']);
		}
		const linked = folderFor('linked-ignore');
		const home = homeFor('linked-ignore');
		writeFileSync(path.join(linked, 'shared-ignore'), 'shared/\n');
		symlinkSync('shared-ignore', path.join(linked, '.gitignore'));
		const refused = {
			state: 'failed',
			reason: 'The SoloCrew folder’s .gitignore isn’t a plain file of its own, which SoloCrew doesn’t change',
		};
		await expect(ensureRepository(linked, gitPath, home)).resolves.toEqual(refused);
		expect(readFileSync(path.join(linked, 'shared-ignore'), 'utf8')).toBe('shared/\n');
		expect(readdirSync(linked).sort()).toEqual(['.gitignore', 'shared-ignore']);
		expect(existsSync(path.join(home, HISTORY))).toBe(false);
		// Nor a hard link another file shares, which appending to would change too.
		const hard = folderFor('hard-linked-ignore');
		writeFileSync(path.join(hard, 'shared-ignore'), 'shared/\n');
		linkSync(path.join(hard, 'shared-ignore'), path.join(hard, '.gitignore'));
		await expect(ensureRepository(hard, gitPath, homeFor('hard-linked-ignore'))).resolves.toEqual(refused);
		expect(readFileSync(path.join(hard, 'shared-ignore'), 'utf8')).toBe('shared/\n');
	});

	it('reads the history of a folder reached by another path to it as the same one', async () => {
		const folder = folderFor('own-alias');
		const home = homeFor('own-alias');
		await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual({state: 'repository'});
		// The same folder through the Data volume, as macOS also reaches it; core.worktree names it the other way.
		const alias = path.join('/System/Volumes/Data', folder);
		if (!existsSync(alias)) return;
		await expect(ensureRepository(alias, gitPath, home)).resolves.toEqual({state: 'repository'});
		expect(readdirSync(home)).toEqual([HISTORY]);
	});

	it('never keeps one of the home folder, by another path to it either', async () => {
		const home = folderFor('home-alias');
		// The same folder through the Data volume, as macOS also reaches it.
		const alias = path.join('/System/Volumes/Data', home);
		if (!existsSync(alias)) return;
		const solocrew = homeFor('home-alias');
		await expect(ensureRepository(alias, gitPath, solocrew, home)).resolves.toMatchObject({state: 'failed'});
		await expect(ensureRepository(path.dirname(alias), gitPath, solocrew, home)).resolves.toMatchObject({
			state: 'failed',
		});
		expect(readdirSync(home)).toEqual([]);
	});

	it('never keeps one of the home folder, nor of a folder holding it', async () => {
		const home = folderFor('home');
		const solocrew = homeFor('home');
		const refused = {
			state: 'failed',
			reason: 'The SoloCrew folder is, or holds, your home folder, which SoloCrew doesn’t keep a history of',
		};
		await expect(ensureRepository(home, gitPath, solocrew, home)).resolves.toEqual(refused);
		expect(readdirSync(home)).toEqual([]);
		mkdirSync(path.join(home, 'someone'));
		await expect(ensureRepository(home, gitPath, solocrew, path.join(home, 'someone'))).resolves.toEqual(refused);
		expect(readdirSync(home)).toEqual(['someone']);
		expect(existsSync(solocrew)).toBe(false);
	});

	it('never keeps one of the folder its history is kept in, nor of a folder holding it', async () => {
		const own = {
			state: 'failed',
			reason: 'The SoloCrew folder is, holds, or is inside the folder where SoloCrew keeps its history',
		};
		// ~/.solocrew picked as the SoloCrew folder, or SOLOCREW_HOME set inside the SoloCrew folder.
		const home = homeFor('picked-own');
		mkdirSync(home);
		await expect(ensureRepository(home, gitPath, home)).resolves.toEqual(own);
		expect(readdirSync(home)).toEqual([]);
		const folder = folderFor('holds-own');
		await expect(ensureRepository(folder, gitPath, path.join(folder, 'state'))).resolves.toEqual(own);
		expect(readdirSync(path.join(folder, 'state'))).toEqual([]);
		// Nor one inside it: the history itself, picked as the SoloCrew folder, is never set aside.
		const kept = homeFor('inside-own');
		await expect(ensureRepository(folderFor('inside-own-folder'), gitPath, kept)).resolves.toEqual({
			state: 'repository',
		});
		await expect(ensureRepository(path.join(kept, HISTORY), gitPath, kept)).resolves.toEqual(own);
		expect(readdirSync(kept)).toEqual([HISTORY]);
	});

	it('makes none when the folder is a link that leads elsewhere once the history is made', async () => {
		const base = folderFor('relinked-folder');
		mkdirSync(path.join(base, 'a'));
		mkdirSync(path.join(base, 'b'));
		const folder = path.join(base, 'SoloCrew');
		symlinkSync('a', folder);
		const home = homeFor('relinked-folder');
		const relinking = path.join(root, 'git-while-relinking');
		executable(
			relinking,
			`#!/bin/sh\ncase " $* " in *" commit "*) ln -sfn b '${folder}' ;; esac\nexec '${gitPath}' "$@"\n`,
		);
		await expect(ensureRepository(folder, relinking, home)).resolves.toEqual(changed);
		expect([readdirSync(path.join(base, 'a')), readdirSync(path.join(base, 'b')), readdirSync(home)]).toEqual([
			[],
			[],
			[],
		]);
	});

	it('leaves nothing behind when a step fails, and only removes what it made', async () => {
		const folder = folderFor('fails');
		writeFileSync(path.join(folder, 'notes.md'), 'hello\n');
		const home = homeFor('fails');
		// Named as SoloCrew names its own, but someone else's.
		mkdirSync(path.join(home, '.workspace-git-new'), {recursive: true});
		writeFileSync(path.join(home, '.workspace-git-new', 'keep.md'), 'mine\n');
		const failing = path.join(root, 'git-without-commits');
		executable(
			failing,
			`#!/bin/sh\nfor a; do [ "$a" = commit ] && { echo 'fatal: no commit today' >&2; exit 1; }; done\nexec '${gitPath}' "$@"\n`,
		);
		await expect(ensureRepository(folder, failing, home)).resolves.toEqual({
			state: 'failed',
			reason: 'fatal: no commit today',
		});
		expect(readdirSync(folder)).toEqual(['notes.md']);
		expect(readdirSync(home)).toEqual(['.workspace-git-new']);
		await expect(ensureRepository(folder, gitPath, home)).resolves.toMatchObject({state: 'repository'});
		expect(readdirSync(folder).sort()).toEqual(['.gitignore', 'notes.md']);
		expect(readdirSync(home).sort()).toEqual(['.workspace-git-new', HISTORY]);
		expect(readFileSync(path.join(home, '.workspace-git-new', 'keep.md'), 'utf8')).toBe('mine\n');
	});

	it('keeps a .gitignore edited while the history is made, and makes none that time', async () => {
		const folder = folderFor('edited');
		const home = homeFor('edited');
		writeFileSync(path.join(folder, '.gitignore'), 'build/\n');
		// Someone edits it while the commit runs.
		const editing = path.join(root, 'git-while-editing');
		executable(
			editing,
			`#!/bin/sh\ncase " $* " in *" commit "*) echo 'dist/' >> '${folder}/.gitignore' ;; esac\nexec '${gitPath}' "$@"\n`,
		);
		await expect(ensureRepository(folder, editing, home)).resolves.toEqual(changed);
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe('build/\ndist/\n');
		expect(readdirSync(folder)).toEqual(['.gitignore']);
		expect(readdirSync(home)).toEqual([]);
		// The next try starts over from it.
		await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual({state: 'repository'});
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe(`build/\ndist/\n\n${GIT_RULES}`);
		// Nor when it is replaced meanwhile by a link to the same bytes.
		const relinked = folderFor('relinked');
		writeFileSync(path.join(relinked, '.gitignore'), 'build/\n');
		writeFileSync(path.join(relinked, 'shared-ignore'), 'build/\n');
		const linking = path.join(root, 'git-while-linking');
		executable(
			linking,
			`#!/bin/sh\ncase " $* " in *" commit "*) ln -sf shared-ignore '${relinked}/.gitignore' ;; esac\nexec '${gitPath}' "$@"\n`,
		);
		await expect(ensureRepository(relinked, linking, homeFor('relinked'))).resolves.toMatchObject({state: 'failed'});
		expect(readlinkSync(path.join(relinked, '.gitignore'))).toBe('shared-ignore');
	});

	it('keeps a .gitignore made at the last moment, where there was none', async () => {
		const folder = folderFor('last-moment');
		const home = homeFor('last-moment');
		// Someone saves one just as the rules are copied in.
		const copy = fsPromises.copyFile.bind(fsPromises);
		const copying = vi.spyOn(fsPromises, 'copyFile').mockImplementationOnce(async (from, to, mode) => {
			writeFileSync(to as string, 'mine/\n');
			return copy(from, to, mode);
		});
		try {
			await expect(ensureRepository(folder, gitPath, home)).resolves.toEqual(changed);
		} finally {
			copying.mockRestore();
		}
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe('mine/\n');
		expect(readdirSync(folder)).toEqual(['.gitignore']);
		expect(existsSync(path.join(home, HISTORY))).toBe(false);
	});

	it('never touches the repository the folder is in once its own history is gone midway', async () => {
		const parent = folderFor('outer');
		git(parent, 'init', '-q', '--initial-branch=trunk');
		const config = readFileSync(path.join(parent, '.git', 'config'), 'utf8');
		const folder = path.join(parent, 'SoloCrew');
		mkdirSync(folder);
		const home = homeFor('outer');
		// Another try, or another build, removing this one's history right after it is made.
		const losing = path.join(root, 'git-losing-its-history');
		executable(
			losing,
			[
				'#!/bin/sh',
				'c= p=',
				'for a; do [ "$p" = -C ] && c=$a; p=$a; done',
				`case " $* " in *" symbolic-ref "*) case $c in '${home}'/*) rm -rf -- "$c/${HISTORY}" ;; esac ;; esac`,
				`exec '${gitPath}' "$@"`,
				'',
			].join('\n'),
		);
		await expect(ensureRepository(folder, losing, home)).resolves.toMatchObject({state: 'failed'});
		expect(git(parent, 'symbolic-ref', '--short', 'HEAD')).toBe('trunk');
		expect(readFileSync(path.join(parent, '.git', 'config'), 'utf8')).toBe(config);
		expect(readdirSync(folder)).toEqual([]);
	});

	it('tracks only what the rules allow, against the names a Steward’s Claude config holds', async () => {
		const folder = folderFor('rules');
		const home = homeFor('rules');
		await expect(ensureRepository(folder, gitPath, home)).resolves.toMatchObject({state: 'repository'});
		const files = [
			// The names at the top of a Steward's Claude config folder on a Mac in use (names, not contents),
			// with a file in each of its folders.
			'harness/claude/steward/.claude.json',
			'harness/claude/steward/.last-cleanup',
			'harness/claude/steward/.last-update-result.json',
			'harness/claude/steward/backups/.claude.json.backup',
			'harness/claude/steward/cache/changelog.md',
			'harness/claude/steward/history.jsonl',
			'harness/claude/steward/plugins/installed_plugins.json',
			'harness/claude/steward/projects/-Users-someone-SoloCrew/session.jsonl',
			'harness/claude/steward/session-env/session/env',
			'harness/claude/steward/sessions/session.json',
			'harness/claude/steward/settings.json',
			// What else a config can hold: a sign-in, local settings, instructions, skills (one with a key),
			// agents, commands, hooks and output styles.
			'harness/claude/steward/.credentials.json',
			'harness/claude/steward/settings.local.json',
			'harness/claude/steward/CLAUDE.md',
			'harness/claude/steward/skills/tasks/SKILL.md',
			'harness/claude/steward/skills/tasks/.env',
			// The skills the signed-in claude.ai account syncs: one folder per account bucket, and a marker.
			'harness/claude/steward/skills/synced/0a1b2c3d/digest/SKILL.md',
			'harness/claude/steward/skills/synced/.bucket-0a1b2c3d',
			'harness/claude/steward/agents/reviewer.md',
			'harness/claude/steward/commands/standup.md',
			'harness/claude/steward/hooks/notify.sh',
			'harness/claude/steward/output-styles/brief.md',
			'harness/claude/writer/settings.json',
			'harness/claude/writer/projects/session.jsonl',
			// Another harness's folder isn't tracked yet.
			'harness/codex/auth.json',
			'harness/codex/config.toml',
			// An agent's main folder: its work, but no local settings, keys or caches.
			'workspace/scout/notes.md',
			'workspace/scout/.claude/settings.json',
			'workspace/scout/.claude/settings.local.json',
			'workspace/scout/.env',
			'workspace/scout/.env.local',
			'workspace/scout/deploy.pem',
			'workspace/scout/id_ed25519.pub',
			'workspace/scout/node_modules/left-pad/index.js',
			'workspace/scout/.venv/bin/python',
			'workspace/scout/__pycache__/notes.pyc',
			'workspace/scout/.cache/data',
			'.DS_Store',
			'tasks/inbox.md',
			// Shared instructions and skills, as later work keeps them.
			'configs/writer/skills/review/SKILL.md',
		];
		for (const file of files) {
			mkdirSync(path.dirname(path.join(folder, file)), {recursive: true});
			writeFileSync(path.join(folder, file), '');
		}
		// A skill a config takes from configs/, by a relative link: tracked as the link it is.
		symlinkSync('../../../../configs/writer/skills/review', path.join(folder, 'harness/claude/steward/skills/review'));
		expect(history(home, folder, 'ls-files', '--others', '--exclude-standard').split('\n').sort()).toEqual(
			[
				'configs/writer/skills/review/SKILL.md',
				'harness/claude/steward/CLAUDE.md',
				'harness/claude/steward/agents/reviewer.md',
				'harness/claude/steward/commands/standup.md',
				'harness/claude/steward/hooks/notify.sh',
				'harness/claude/steward/output-styles/brief.md',
				'harness/claude/steward/settings.json',
				'harness/claude/steward/skills/review',
				'harness/claude/steward/skills/tasks/SKILL.md',
				'harness/claude/writer/settings.json',
				'tasks/inbox.md',
				'workspace/scout/.claude/settings.json',
				'workspace/scout/notes.md',
			].sort(),
		);
		history(home, folder, 'add', '--', 'harness/claude/steward/skills/review');
		expect(history(home, folder, 'ls-files', '--stage', '--', 'harness/claude/steward/skills/review')).toMatch(
			/^120000 /,
		);
		// The rules that leave a folder's local settings and the account's synced skills out, as git
		// check-ignore -v names them.
		const line = (rule: string) => GIT_RULES.split('\n').indexOf(rule) + 1;
		expect(history(home, folder, 'check-ignore', '-v', 'workspace/scout/.claude/settings.local.json')).toBe(
			`.gitignore:${line('**/.claude/settings.local.json')}:**/.claude/settings.local.json\tworkspace/scout/.claude/settings.local.json`,
		);
		const synced = 'harness/claude/steward/skills/synced/.bucket-0a1b2c3d';
		expect(history(home, folder, 'check-ignore', '-v', synced)).toBe(
			`.gitignore:${line('/harness/claude/*/skills/synced/')}:/harness/claude/*/skills/synced/\t${synced}`,
		);
	});
});
