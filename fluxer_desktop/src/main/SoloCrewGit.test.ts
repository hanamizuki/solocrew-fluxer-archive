// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder made a git repository on this Mac, with this Mac's own git in folders the
// test makes under the system's temporary folder: never the real SoloCrew folder or home folder. Where
// git comes from is played by fakes, so the /usr/bin/git stub is never run here.

import {execFileSync, spawnSync} from 'node:child_process';
import {
	chmodSync,
	existsSync,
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

describe.skipIf(GIT === undefined)('making the SoloCrew folder a repository', () => {
	const gitPath = GIT as string;

	it('makes a folder one: the rules as its .gitignore and only commit, by SoloCrew, on main', async () => {
		const folder = path.join(folderFor('new'), 'SoloCrew');
		mkdirSync(folder);
		writeFileSync(path.join(folder, 'notes.md'), 'hello\n');
		// The app's own git variables, another author and another repository, don't reach it.
		vi.stubEnv('GIT_AUTHOR_NAME', 'Someone Else');
		vi.stubEnv('GIT_DIR', path.join(root, 'elsewhere'));
		try {
			await expect(ensureRepository(folder, gitPath)).resolves.toEqual({state: 'repository'});
		} finally {
			vi.unstubAllEnvs();
		}
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe(GIT_RULES);
		expect(git(folder, 'log', '--format=%an <%ae>|%cn <%ce>|%s')).toBe(
			'SoloCrew <noreply@solocrew.invalid>|SoloCrew <noreply@solocrew.invalid>|What the SoloCrew folder’s repository leaves out',
		);
		expect(git(folder, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('.gitignore');
		expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
		expect(git(folder, 'rev-parse', '--show-toplevel')).toBe(folder);
		expect(git(folder, 'config', '--local', '--get', 'core.untrackedCache')).toBe('true');
		const daemon = fsmonitorDaemon(execFileSync(gitPath, ['version', '--build-options'], {encoding: 'utf8'}));
		const fsmonitor = spawnSync(gitPath, ['-C', folder, 'config', '--local', '--get', 'core.fsmonitor'], {
			encoding: 'utf8',
			env: gitEnvironment(),
		});
		expect(fsmonitor.stdout.trim()).toBe(daemon ? 'true' : '');
		expect(git(folder, 'status', '--porcelain')).toBe('?? notes.md');
		// Nothing left of where it was made.
		expect(readdirSync(folder).sort()).toEqual(['.git', '.gitignore', 'notes.md']);
		expect(existsSync(path.join(root, 'elsewhere'))).toBe(false);
		// Asked again, it is one: left as it is.
		const head = git(folder, 'rev-parse', 'HEAD');
		await expect(ensureRepository(folder, gitPath)).resolves.toEqual({state: 'repository'});
		expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
	});

	it('leaves a folder that is its own repository exactly as it is', async () => {
		const folder = folderFor('own');
		git(folder, 'init', '-q');
		writeFileSync(path.join(folder, 'notes.md'), 'mine\n');
		git(folder, 'add', 'notes.md');
		git(folder, 'commit', '-q', '-m', 'mine');
		const head = git(folder, 'rev-parse', 'HEAD');
		const config = readFileSync(path.join(folder, '.git', 'config'), 'utf8');
		await expect(ensureRepository(folder, gitPath)).resolves.toEqual({state: 'repository'});
		expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
		expect(readFileSync(path.join(folder, '.git', 'config'), 'utf8')).toBe(config);
		expect(existsSync(path.join(folder, '.gitignore'))).toBe(false);
	});

	it('gives a folder inside another repository one of its own', async () => {
		const parent = folderFor('parent');
		git(parent, 'init', '-q');
		writeFileSync(path.join(parent, 'README.md'), 'parent\n');
		git(parent, 'add', 'README.md');
		git(parent, 'commit', '-q', '-m', 'parent');
		const head = git(parent, 'rev-parse', 'HEAD');
		const folder = path.join(parent, 'SoloCrew');
		mkdirSync(folder);
		await expect(ensureRepository(folder, gitPath)).resolves.toEqual({state: 'repository'});
		expect(git(folder, 'rev-parse', '--show-toplevel')).toBe(folder);
		expect(git(folder, 'ls-tree', '-r', '--name-only', 'HEAD')).toBe('.gitignore');
		expect(git(parent, 'rev-parse', 'HEAD')).toBe(head);
	});

	it('keeps the lines of a .gitignore that was there, before the rules, which win where they differ', async () => {
		const folder = folderFor('kept');
		writeFileSync(path.join(folder, '.gitignore'), 'build/');
		await expect(ensureRepository(folder, gitPath)).resolves.toMatchObject({state: 'repository'});
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe(`build/\n\n${GIT_RULES}`);
		// Byte for byte, whatever their encoding, and once: a .gitignore holding the rules already keeps them.
		const bytes = Buffer.from([0x62, 0xe9, 0x0a]);
		const latin = folderFor('kept-latin');
		writeFileSync(path.join(latin, '.gitignore'), bytes);
		await expect(ensureRepository(latin, gitPath)).resolves.toMatchObject({state: 'repository'});
		expect(readFileSync(path.join(latin, '.gitignore'))).toEqual(Buffer.concat([bytes, Buffer.from(`\n${GIT_RULES}`)]));
		const again = folderFor('kept-again');
		writeFileSync(path.join(again, '.gitignore'), `mine/\n${GIT_RULES}`);
		const file = statSync(path.join(again, '.gitignore')).ino;
		await expect(ensureRepository(again, gitPath)).resolves.toMatchObject({state: 'repository'});
		expect(readFileSync(path.join(again, '.gitignore'), 'utf8')).toBe(`mine/\n${GIT_RULES}`);
		expect(statSync(path.join(again, '.gitignore')).ino).toBe(file);
		// One kept private stays so with the rules after its lines.
		const private_ = folderFor('kept-private');
		writeFileSync(path.join(private_, '.gitignore'), 'secret/\n', {mode: 0o600});
		await expect(ensureRepository(private_, gitPath)).resolves.toMatchObject({state: 'repository'});
		expect(statSync(path.join(private_, '.gitignore')).mode & 0o777).toBe(0o600);
	});

	it('never replaces a .gitignore it can’t read, or one that isn’t a plain file', async () => {
		// root reads it anyway.
		if (process.getuid?.() !== 0) {
			const unreadable = folderFor('unreadable');
			writeFileSync(path.join(unreadable, '.gitignore'), 'secret/\n');
			chmodSync(path.join(unreadable, '.gitignore'), 0o000);
			try {
				await expect(ensureRepository(unreadable, gitPath)).resolves.toMatchObject({state: 'failed'});
			} finally {
				chmodSync(path.join(unreadable, '.gitignore'), 0o644);
			}
			expect(readFileSync(path.join(unreadable, '.gitignore'), 'utf8')).toBe('secret/\n');
			expect(readdirSync(unreadable)).toEqual(['.gitignore']);
		}
		const linked = folderFor('linked-ignore');
		writeFileSync(path.join(linked, 'shared-ignore'), 'shared/\n');
		symlinkSync('shared-ignore', path.join(linked, '.gitignore'));
		await expect(ensureRepository(linked, gitPath)).resolves.toEqual({
			state: 'failed',
			reason: 'The SoloCrew folder’s .gitignore isn’t a plain file, which SoloCrew doesn’t replace',
		});
		expect(readFileSync(path.join(linked, 'shared-ignore'), 'utf8')).toBe('shared/\n');
		expect(readdirSync(linked).sort()).toEqual(['.gitignore', 'shared-ignore']);
	});

	it('leaves a .git git doesn’t read alone, and says so', async () => {
		const folder = folderFor('broken');
		writeFileSync(path.join(folder, '.git'), 'not a repository\n');
		const made = await ensureRepository(folder, gitPath);
		expect(made.state === 'failed' && made.reason).toContain('has a .git that git doesn’t read as its repository');
		expect(readFileSync(path.join(folder, '.git'), 'utf8')).toBe('not a repository\n');
		expect(readdirSync(folder)).toEqual(['.git']);
	});

	it('reads a repository reached by another path to it as the same one', async () => {
		const folder = folderFor('own-alias');
		git(folder, 'init', '-q');
		// The same folder through the Data volume, as macOS also reaches it; git names it the other way.
		const alias = path.join('/System/Volumes/Data', folder);
		if (!existsSync(alias)) return;
		await expect(ensureRepository(alias, gitPath)).resolves.toEqual({state: 'repository'});
		expect(readdirSync(folder)).toEqual(['.git']);
	});

	it('never makes the home folder one, by another path to it either', async () => {
		const home = folderFor('home-alias');
		// The same folder through the Data volume, as macOS also reaches it.
		const alias = path.join('/System/Volumes/Data', home);
		if (!existsSync(alias)) return;
		await expect(ensureRepository(alias, gitPath, home)).resolves.toMatchObject({state: 'failed'});
		await expect(ensureRepository(path.dirname(alias), gitPath, home)).resolves.toMatchObject({state: 'failed'});
		expect(readdirSync(home)).toEqual([]);
	});

	it('never makes the home folder one, nor a folder holding it', async () => {
		const home = folderFor('home');
		const refused = {
			state: 'failed',
			reason: 'The SoloCrew folder is, or holds, your home folder, which SoloCrew doesn’t make a git repository',
		};
		await expect(ensureRepository(home, gitPath, home)).resolves.toEqual(refused);
		expect(readdirSync(home)).toEqual([]);
		mkdirSync(path.join(home, 'someone'));
		await expect(ensureRepository(home, gitPath, path.join(home, 'someone'))).resolves.toEqual(refused);
		expect(readdirSync(home)).toEqual(['someone']);
	});

	it('leaves nothing behind when a step fails, and only removes what it made', async () => {
		const folder = folderFor('fails');
		writeFileSync(path.join(folder, 'notes.md'), 'hello\n');
		// Named as SoloCrew names its own, but someone else's.
		mkdirSync(path.join(folder, '.solocrew-git-new'));
		writeFileSync(path.join(folder, '.solocrew-git-new', 'keep.md'), 'mine\n');
		const failing = path.join(root, 'git-without-commits');
		executable(
			failing,
			`#!/bin/sh\nfor a; do [ "$a" = commit ] && { echo 'fatal: no commit today' >&2; exit 1; }; done\nexec '${gitPath}' "$@"\n`,
		);
		await expect(ensureRepository(folder, failing)).resolves.toEqual({
			state: 'failed',
			reason: 'fatal: no commit today',
		});
		expect(readdirSync(folder).sort()).toEqual(['.solocrew-git-new', 'notes.md']);
		await expect(ensureRepository(folder, gitPath)).resolves.toMatchObject({state: 'repository'});
		expect(readdirSync(folder).sort()).toEqual(['.git', '.gitignore', '.solocrew-git-new', 'notes.md']);
		expect(readFileSync(path.join(folder, '.solocrew-git-new', 'keep.md'), 'utf8')).toBe('mine\n');
	});

	it('keeps a .gitignore edited while the repository is made, and makes none that time', async () => {
		const folder = folderFor('edited');
		writeFileSync(path.join(folder, '.gitignore'), 'build/\n');
		// Someone edits it while the commit runs.
		const editing = path.join(root, 'git-while-editing');
		executable(
			editing,
			`#!/bin/sh\ncase " $* " in *" commit "*) echo 'dist/' >> '${folder}/.gitignore' ;; esac\nexec '${gitPath}' "$@"\n`,
		);
		await expect(ensureRepository(folder, editing)).resolves.toEqual({
			state: 'failed',
			reason: 'The SoloCrew folder changed while it was being made a git repository; check again',
		});
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe('build/\ndist/\n');
		expect(readdirSync(folder)).toEqual(['.gitignore']);
		// The next try starts over from it.
		await expect(ensureRepository(folder, gitPath)).resolves.toEqual({state: 'repository'});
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
		await expect(ensureRepository(relinked, linking)).resolves.toMatchObject({state: 'failed'});
		expect(readlinkSync(path.join(relinked, '.gitignore'))).toBe('shared-ignore');
	});

	it('keeps a .gitignore made at the last moment, where there was none', async () => {
		const folder = folderFor('last-moment');
		// Someone saves one just as the rules are copied in.
		const copy = fsPromises.copyFile.bind(fsPromises);
		const copying = vi.spyOn(fsPromises, 'copyFile').mockImplementationOnce(async (from, to, mode) => {
			writeFileSync(to as string, 'mine/\n');
			return copy(from, to, mode);
		});
		try {
			await expect(ensureRepository(folder, gitPath)).resolves.toEqual({
				state: 'failed',
				reason: 'The SoloCrew folder changed while it was being made a git repository; check again',
			});
		} finally {
			copying.mockRestore();
		}
		expect(readFileSync(path.join(folder, '.gitignore'), 'utf8')).toBe('mine/\n');
		expect(readdirSync(folder)).toEqual(['.gitignore']);
	});

	it('leaves out the folder of a try cut short, so git add goes on', async () => {
		const folder = folderFor('cut-short');
		await expect(ensureRepository(folder, gitPath)).resolves.toEqual({state: 'repository'});
		// What a try cut short after its git init leaves: a repository without a commit.
		git(folder, 'init', '-q', '.solocrew-git-a1b2c3');
		writeFileSync(path.join(folder, 'notes.md'), 'hello\n');
		git(folder, 'add', '-A');
		expect(git(folder, 'diff', '--cached', '--name-only')).toBe('notes.md');
	});

	it('never touches the repository the folder is in once its own is gone midway', async () => {
		const parent = folderFor('outer');
		git(parent, 'init', '-q', '--initial-branch=trunk');
		const config = readFileSync(path.join(parent, '.git', 'config'), 'utf8');
		const folder = path.join(parent, 'SoloCrew');
		mkdirSync(folder);
		// Another try, or another build, removing this one's repository right after it is made.
		const losing = path.join(root, 'git-losing-its-repository');
		executable(
			losing,
			[
				'#!/bin/sh',
				'c= p=',
				'for a; do [ "$p" = -C ] && c=$a; p=$a; done',
				`case " $* " in *" symbolic-ref "*) case $c in '${parent}'/*) rm -rf -- "$c/.git" ;; esac ;; esac`,
				`exec '${gitPath}' "$@"`,
				'',
			].join('\n'),
		);
		await expect(ensureRepository(folder, losing)).resolves.toMatchObject({state: 'failed'});
		expect(git(parent, 'symbolic-ref', '--short', 'HEAD')).toBe('trunk');
		expect(readFileSync(path.join(parent, '.git', 'config'), 'utf8')).toBe(config);
		expect(readdirSync(folder)).toEqual([]);
	});

	it('tracks only what the rules allow, against the names a Steward’s Claude config holds', async () => {
		const folder = folderFor('rules');
		await expect(ensureRepository(folder, gitPath)).resolves.toMatchObject({state: 'repository'});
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
		expect(git(folder, 'ls-files', '--others', '--exclude-standard').split('\n').sort()).toEqual(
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
		git(folder, 'add', '--', 'harness/claude/steward/skills/review');
		expect(git(folder, 'ls-files', '--stage', '--', 'harness/claude/steward/skills/review')).toMatch(/^120000 /);
		// The rules that leave a folder's local settings and the account's synced skills out, as git
		// check-ignore -v names them.
		const line = (rule: string) => GIT_RULES.split('\n').indexOf(rule) + 1;
		expect(git(folder, 'check-ignore', '-v', 'workspace/scout/.claude/settings.local.json')).toBe(
			`.gitignore:${line('**/.claude/settings.local.json')}:**/.claude/settings.local.json\tworkspace/scout/.claude/settings.local.json`,
		);
		const synced = 'harness/claude/steward/skills/synced/.bucket-0a1b2c3d';
		expect(git(folder, 'check-ignore', '-v', synced)).toBe(
			`.gitignore:${line('/harness/claude/*/skills/synced/')}:/harness/claude/*/skills/synced/\t${synced}`,
		);
	});
});
