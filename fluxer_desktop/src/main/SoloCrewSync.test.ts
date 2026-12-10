// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder's sync and its GitHub connection, with this Mac's own git, a local bare
// repository standing in for GitHub's side of git and a fake GitHub CLI, launchctl and scutil, all in
// folders the test makes under the system's temporary folder: never the real SoloCrew folder,
// ~/.solocrew, ~/Library/LaunchAgents, launchd or GitHub.

import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {
	chmodSync,
	existsSync,
	lutimesSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	truncateSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ensureRepository, gitEnvironment, HISTORY} from '@electron/main/SoloCrewGit';
import {type SoloCrewPaths, soloCrewPaths} from '@electron/main/SoloCrewHome';
import {
	configExcludes,
	connectWorkspace,
	disconnectHistory,
	githubAccount,
	machineName,
	readSync,
	reconnectHistory,
	recordSyncFailure,
	SYNC_LABEL,
	type SyncSetting,
	startSync,
	syncPlist,
	workspaceKeyFile,
} from '@electron/main/SoloCrewSync';
import type {SoloCrewWorkspaceRemote} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, describe, expect, it, vi} from 'vitest';

vi.mock('@electron/common/Logger', () => ({createChildLogger: () => ({info() {}, warn() {}})}));

const tmp = realpathSync(os.tmpdir());
const root = realpathSync(mkdtempSync(path.join(tmp, 'solocrew-sync-')));

afterAll(() => {
	// Only the folder this test made, right under the system's temporary folder.
	if (path.dirname(root) === tmp && path.basename(root).startsWith('solocrew-sync-')) {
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

function executable(file: string, contents: string): string {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, contents);
	chmodSync(file, 0o755);
	return file;
}

/** A git that runs: its Command Line Tools' while there are some, else Homebrew's; never the stub without them. */
function realGit(): string | undefined {
	if (spawnSync('/usr/bin/xcode-select', ['-p']).status === 0) return '/usr/bin/git';
	return ['/opt/homebrew/bin/git', '/usr/local/bin/git'].find((file) => existsSync(file));
}

const GIT = process.platform === 'darwin' ? realGit() : undefined;
// Each case runs the sync, and git, a few times over.
const SLOW = 60_000;

/** git as SoloCrew runs it, in `cwd`. */
function git(cwd: string, ...args: Array<string>): string {
	return execFileSync(GIT as string, ['-c', 'core.fsmonitor=false', ...args], {
		cwd,
		encoding: 'utf8',
		env: gitEnvironment(),
	}).trim();
}

interface Mac {
	readonly paths: SoloCrewPaths;
	/** The SoloCrew folder, by its real path. */
	readonly folder: string;
	readonly setting: SyncSetting;
	/** launchctl's arguments, one call a line. */
	readonly launchctl: string;
	/** git on its history. */
	readonly history: (...args: Array<string>) => string;
}

/**
 * A Mac in a folder of its own: SoloCrew's own folder with the folder's history (SoloCrewGit) and its sync
 * started, launchctl, scutil and gh played by fakes, and `remote` standing in for GitHub's side of git.
 */
async function newMac(name: string, options: {remote?: string; gh?: string; hostName?: string} = {}): Promise<Mac> {
	const base = folderFor(name);
	const folder = path.join(base, 'SoloCrew');
	mkdirSync(folder);
	const paths = soloCrewPaths({SOLOCREW_HOME: path.join(base, 'home')});
	const launchctl = path.join(base, 'launchctl.log');
	const setting: SyncSetting = {
		launchctl: executable(
			path.join(base, 'bin', 'launchctl'),
			`#!/bin/sh\necho "$@" >> '${launchctl}'\n[ "$1" != print ] || grep -q bootstrap '${launchctl}'\n`,
		),
		launchAgents: path.join(base, 'LaunchAgents'),
		// The job is this Mac's: the fake launchctl takes it.
		jobHome: paths.home,
		uid: 501,
		scutil: executable(path.join(base, 'bin', 'scutil'), `#!/bin/sh\necho '${options.hostName ?? name}'\n`),
		sshKeygen: '/usr/bin/ssh-keygen',
		gh: async () => options.gh ?? null,
		git: async () => GIT ?? null,
		remoteUrl: () => options.remote ?? '',
	};
	await expect(ensureRepository(folder, GIT as string, paths.home)).resolves.toEqual({state: 'repository'});
	const history = (...args: Array<string>) => git(folder, `--git-dir=${path.join(paths.home, HISTORY)}`, ...args);
	// No fsmonitor daemon left behind for a folder the test removes.
	history('config', 'core.fsmonitor', 'false');
	await startSync(paths, folder, [], [], setting);
	return {paths, folder: realpathSync(folder), setting, launchctl, history};
}

/**
 * Every file in `folder` written 20 seconds ago, as far as the sync can tell: it waits a round to switch
 * a file written in the last 5 (an agent at work), which a test's files always are. A locked one stays.
 */
function backdate(folder: string): void {
	const past = new Date(Date.now() - 20_000);
	for (const name of readdirSync(folder, {recursive: true}) as Array<string>) {
		try {
			lutimesSync(path.join(folder, name), past, past);
		} catch {}
	}
}

/**
 * One run of the sync, as the LaunchAgent starts it, with nothing else in its environment: its exit code.
 * The folder's files backdated first, unless `fresh`.
 */
function sync(mac: Mac, mode = 'run', fresh = false): number | null {
	if (!fresh) backdate(mac.folder);
	const script = path.join(mac.paths.home, 'workspace-sync.sh');
	return spawnSync('/bin/sh', [script, mac.paths.home, mode], {env: {HOME: root}}).status;
}

const status = (mac: Mac) => JSON.parse(readFileSync(path.join(mac.paths.home, 'workspace-sync.json'), 'utf8'));
const write = (file: string, text: string) => {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, text);
};

/** This Mac with its history pushed to a bare repository, and another Mac's clone of it. */
async function connected(name: string) {
	const base = folderFor(`${name}-github`);
	const remote = path.join(base, 'remote.git');
	git(base, 'init', '-q', '--bare', '--initial-branch=main', remote);
	const mac = await newMac(name, {remote, hostName: 'Studio'});
	mac.history('config', 'remote.origin.url', remote);
	mac.history('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
	mac.history('config', 'branch.main.remote', 'origin');
	mac.history('config', 'branch.main.merge', 'refs/heads/main');
	expect(sync(mac)).toBe(0);
	const other = path.join(base, 'other');
	git(base, 'clone', '-q', remote, other);
	const commit = (file: string, text: string) => {
		write(path.join(other, file), text);
		git(other, 'add', '--', file);
		git(other, 'commit', '-q', '-m', `other: ${file}`);
		git(other, 'push', '-q', 'origin', 'main');
	};
	return {mac, remote, other, commit};
}

describe.skipIf(GIT === undefined)('the SoloCrew folder’s sync', () => {
	it(
		'commits what changed, with no remote, as SoloCrew on this Mac',
		async () => {
			const mac = await newMac('local', {hostName: 'Studio'});
			write(path.join(mac.folder, 'notes.md'), 'hello\n');
			write(path.join(mac.folder, 'workspace', 'scout', 'plan.md'), 'plan\n');
			// The rules leave sign-ins and caches out.
			write(path.join(mac.folder, 'workspace', 'scout', '.env'), 'TOKEN=1\n');
			expect(sync(mac)).toBe(0);
			expect(mac.history('log', '-1', '--format=%an <%ae>|%cn <%ce>|%s')).toBe(
				'SoloCrew (Studio) <noreply@solocrew.invalid>|SoloCrew <noreply@solocrew.invalid>|sync Studio: 2 files',
			);
			expect(mac.history('ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort()).toEqual([
				'.gitignore',
				'notes.md',
				'workspace/scout/plan.md',
			]);
			// Nothing changed since: no commit.
			const head = mac.history('rev-parse', 'HEAD');
			expect(sync(mac)).toBe(0);
			expect(mac.history('rev-parse', 'HEAD')).toBe(head);
			const said = status(mac);
			expect(said).toMatchObject({lastRun: expect.any(String), lastSuccess: expect.any(String), conflicts: []});
			expect(said.lastError).toBeUndefined();
			// Its scratch files and the lock are gone.
			expect(readdirSync(path.join(mac.paths.home, HISTORY)).filter((name) => name.startsWith('solocrew'))).toEqual([]);
		},
		SLOW,
	);
});

describe.skipIf(GIT === undefined)('what the sync leaves out', () => {
	it(
		'leaves out a clone, a file over 100 MB, key files, Claude configs and a settings.json with an env, and lists them',
		async () => {
			const mac = await newMac('left-out');
			const at = (...parts: Array<string>) => path.join(mac.folder, ...parts);
			write(at('workspace', 'app', 'README.md'), 'clone\n');
			git(at('workspace', 'app'), 'init', '-q');
			// Sparse: 101 MB on paper, nothing on disk, and never read.
			write(at('video.mov'), '');
			truncateSync(at('video.mov'), 101 * 1024 * 1024);
			write(at('exactly.bin'), '');
			truncateSync(at('exactly.bin'), 100 * 1024 * 1024);
			write(at('workspace', 'scout', '.npmrc'), '//registry/:_authToken=1\n');
			write(at('workspace', 'scout', 'id_ecdsa'), 'key\n');
			write(at('workspace', 'mine', '.claude', 'projects', 'chat.jsonl'), '{}\n');
			write(at('harness', 'claude', 'writer', 'settings.json'), '{"env":{"OPENAI_API_KEY":"sk-1"}}\n');
			// Any entry in env stays here, whatever its name or value: a header can carry a key too.
			write(at('harness', 'claude', 'plain', 'settings.json'), '{"env":{"MAX_THINKING_TOKENS":"8000"}}\n');
			write(
				at('harness', 'claude', 'headers', 'Settings.json'),
				'{"env":{"ANTHROPIC_CUSTOM_HEADERS":"Authorization: Bearer sk-2"}}\n',
			);
			// So does one with a header an HTTP hook sends: it can carry a key.
			write(
				at('harness', 'claude', 'hooked', 'settings.json'),
				'{"hooks":{"Stop":[{"hooks":[{"type":"http","url":"https://hooks.invalid","headers":{"Authorization":"Bearer sk-3"}}]}]}}\n',
			);
			// One that isn't JSON can't be told: it stays out too.
			write(at('harness', 'claude', 'odd', 'settings.json'), '{"env":\n');
			// A project's .claude/settings.json, which Claude Code reads as well, the same.
			write(at('workspace', 'site', '.claude', 'settings.json'), '{"env":{"API_KEY":"k"}}\n');
			write(at('.claude', 'settings.json'), '{"env":{"API_KEY":"k"}}\n');
			write(at('workspace', 'docs', '.claude', 'settings.json'), '{"model":null}\n');
			// No env, or an empty one, goes in.
			write(at('harness', 'claude', 'bare', 'settings.json'), '{"model":null}\n');
			write(at('harness', 'claude', 'empty', 'settings.json'), '{"env":{}}\n');
			write(at('-starts-with-dash.md'), 'dash\n');
			await startSync(
				mac.paths,
				mac.folder,
				[at('workspace', 'mine', '.claude'), at('harness', 'claude', 'writer')],
				[],
				mac.setting,
			);
			expect(sync(mac)).toBe(0);
			expect(mac.history('ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort()).toEqual([
				'-starts-with-dash.md',
				'.gitignore',
				'exactly.bin',
				'harness/claude/bare/settings.json',
				'harness/claude/empty/settings.json',
				'workspace/docs/.claude/settings.json',
			]);
			expect(status(mac).leftOut).toEqual({
				repository: ['workspace/app/'],
				large: ['video.mov'],
				key: ['workspace/scout/.npmrc', 'workspace/scout/id_ecdsa'],
				config: ['workspace/mine/.claude'],
				secret: [
					'.claude/settings.json',
					'harness/claude/headers/Settings.json',
					'harness/claude/hooked/settings.json',
					'harness/claude/odd/settings.json',
					'harness/claude/plain/settings.json',
					'harness/claude/writer/settings.json',
					'workspace/site/.claude/settings.json',
				],
				rule: [],
			});
			const exclude = readFileSync(path.join(mac.paths.home, HISTORY, 'info', 'exclude'), 'utf8');
			expect(exclude).toContain('\n/workspace/mine/.claude/\n/workspace/app/\n/video.mov\n');
			expect(exclude).toContain(
				'\nid_ecdsa*\nid_dsa*\n.netrc\n.git-credentials\n.npmrc\n.pypirc\n*.jks\n*.keystore\n*.pfx\n',
			);
			// So git leaves them alone, and the next run finds and lists the same.
			expect(mac.history('status', '--porcelain', '--untracked-files=all')).toBe(
				[
					'?? .claude/settings.json',
					'?? harness/claude/headers/Settings.json',
					'?? harness/claude/hooked/settings.json',
					'?? harness/claude/odd/settings.json',
					'?? harness/claude/plain/settings.json',
					'?? harness/claude/writer/settings.json',
					'?? workspace/site/.claude/settings.json',
				].join('\n'),
			);
			expect(sync(mac)).toBe(0);
			expect(status(mac).leftOut.repository).toEqual(['workspace/app/']);
		},
		SLOW,
	);

	it(
		'keeps a tracked file that grew over 100 MB, or got an env, at its last committed version',
		async () => {
			const mac = await newMac('kept');
			const notes = path.join(mac.folder, 'notes.md');
			const settings = path.join(mac.folder, 'harness', 'claude', 'writer', 'settings.json');
			write(notes, 'small\n');
			write(settings, '{"env":{}}\n');
			expect(sync(mac)).toBe(0);
			const head = mac.history('rev-parse', 'HEAD');
			truncateSync(notes, 101 * 1024 * 1024);
			write(settings, '{"env":{"GITHUB_TOKEN":"ghp_1"}}\n');
			// Even staged by someone else, it doesn't go in.
			mac.history('add', '--', settings);
			expect(sync(mac)).toBe(0);
			expect(mac.history('rev-parse', 'HEAD')).toBe(head);
			expect(mac.history('show', 'HEAD:notes.md')).toBe('small');
			expect(status(mac).leftOut).toMatchObject({large: ['notes.md'], secret: ['harness/claude/writer/settings.json']});
			// Once it is small again, and its env empty, both go in.
			truncateSync(notes, 0);
			write(settings, '{"env":{}, "model": "opus"}\n');
			expect(sync(mac)).toBe(0);
			expect(mac.history('diff', '--name-only', `${head}..HEAD`).split('\n').sort()).toEqual([
				'harness/claude/writer/settings.json',
				'notes.md',
			]);
		},
		SLOW,
	);

	it(
		'names the Claude configs inside the folder but outside harness/claude/, escaped for git',
		async () => {
			const folder = folderFor('configs');
			mkdirSync(path.join(folder, 'workspace', 'odd [one]*'), {recursive: true});
			await expect(
				configExcludes(folder, [
					path.join(folder, 'workspace', 'odd [one]*'),
					path.join(folder, 'harness', 'claude', 'steward'),
					path.join(os.homedir(), '.claude'),
					path.join(folder, 'workspace', 'missing'),
					// Inside another config's skills/, which the allowlist takes in whole: left out, all of it.
					path.join(folder, 'harness', 'claude', 'steward', 'skills', 'inner'),
				]),
			).resolves.toBe('/harness/claude/steward/skills/inner/\n/workspace/missing/\n/workspace/odd \\[one\\]\\*/\n');
			// One that is the folder itself would be all through it: refused.
			await expect(configExcludes(folder, [folder])).rejects.toThrow(/is the SoloCrew folder itself/);
		},
		SLOW,
	);
});

describe.skipIf(GIT === undefined)('syncing with the other Macs', () => {
	it(
		'pushes its first commit, then fast-forwards to the other Macs’, and merges its own with theirs',
		async () => {
			const {mac, remote, commit} = await connected('pushes');
			expect(git(remote, 'rev-parse', 'main')).toBe(mac.history('rev-parse', 'HEAD'));
			commit('from-other.md', 'other\n');
			expect(sync(mac)).toBe(0);
			expect(readFileSync(path.join(mac.folder, 'from-other.md'), 'utf8')).toBe('other\n');
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
			// Both sides moved: a merge, this Mac's commits in it as they were (an agent's keeps its author), and up.
			commit('again.md', 'again\n');
			write(path.join(mac.folder, 'tasks', 'ep-001.md'), 'started\n');
			mac.history('add', '--', 'tasks/ep-001.md');
			mac.history(
				'-c',
				'user.name=Scout',
				'-c',
				'user.email=scout@agents.invalid',
				'commit',
				'-q',
				'--author=Scout <scout@agents.invalid>',
				'-m',
				'ep-001: start',
			);
			write(path.join(mac.folder, 'mine.md'), 'mine\n');
			expect(sync(mac)).toBe(0);
			expect(git(remote, 'log', '-1', '--format=%s|%an', 'main')).toBe('sync Studio: merge|SoloCrew (Studio)');
			expect(git(remote, 'log', '-1', '--format=%p', 'main').split(' ')).toHaveLength(2);
			expect(git(remote, 'log', '--format=%s|%an', 'main^1').split('\n').slice(0, 2)).toEqual([
				'sync Studio: 1 file|SoloCrew (Studio)',
				'ep-001: start|Scout',
			]);
			expect(git(remote, 'log', '-1', '--format=%s', 'main^2')).toBe('other: again.md');
			expect(readFileSync(path.join(mac.folder, 'again.md'), 'utf8')).toBe('again\n');
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
			expect(mac.history('status', '--porcelain')).toBe('');
		},
		SLOW,
	);

	it(
		'merges changes to different lines of one file, as git does',
		async () => {
			const {mac, other, commit} = await connected('merges');
			write(path.join(mac.folder, 'list.md'), '1\n2\n3\n4\n5\n6\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			write(path.join(mac.folder, 'list.md'), 'one\n2\n3\n4\n5\n6\n');
			commit('list.md', '1\n2\n3\n4\n5\nsix\n');
			expect(sync(mac)).toBe(0);
			expect(readFileSync(path.join(mac.folder, 'list.md'), 'utf8')).toBe('one\n2\n3\n4\n5\nsix\n');
			expect(readdirSync(mac.folder).filter((name) => name.includes('(conflict '))).toEqual([]);
		},
		SLOW,
	);

	it(
		'keeps both sides of a conflict, like Dropbox, and leaves no rebase under way',
		async () => {
			const {mac, remote, other, commit} = await connected('conflict');
			write(path.join(mac.folder, 'notes.md'), 'base\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			write(path.join(mac.folder, 'notes.md'), 'from this Mac\n');
			write(path.join(mac.folder, 'README'), 'mine\n');
			// A folder here where the other Mac makes a file of the same name.
			write(path.join(mac.folder, 'plans', 'q1.md'), 'mine\n');
			commit('notes.md', 'from the other Mac\n');
			commit('README', 'theirs\n');
			commit('plans', 'a file\n');
			expect(sync(mac)).toBe(0);
			expect(readFileSync(path.join(mac.folder, 'plans'), 'utf8')).toBe('a file\n');
			const folders = readdirSync(mac.folder).filter((name) => name.startsWith('plans (conflict '));
			expect(folders).toHaveLength(1);
			expect(readFileSync(path.join(mac.folder, folders[0] as string, 'q1.md'), 'utf8')).toBe('mine\n');
			expect(readFileSync(path.join(mac.folder, 'notes.md'), 'utf8')).toBe('from the other Mac\n');
			const copies = readdirSync(mac.folder)
				.filter((name) => name.includes('(conflict ') && !name.startsWith('plans'))
				.sort();
			expect(copies).toHaveLength(2);
			expect(copies[0]).toMatch(/^README \(conflict Studio \d{4}-\d\d-\d\d \d{4}\)$/);
			expect(copies[1]).toMatch(/^notes \(conflict Studio \d{4}-\d\d-\d\d \d{4}\)\.md$/);
			const notesCopy = copies.find((name) => name.startsWith('notes')) as string;
			expect(readFileSync(path.join(mac.folder, notesCopy), 'utf8')).toBe('from this Mac\n');
			for (const state of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD']) {
				expect(existsSync(path.join(mac.paths.home, HISTORY, state))).toBe(false);
			}
			expect(mac.history('status', '--porcelain')).toBe('');
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
			const made = [...copies, `${folders[0]}/q1.md`].sort();
			expect([...status(mac).conflicts].sort()).toEqual(made);
			// The next run that makes none keeps saying which it made.
			expect(sync(mac)).toBe(0);
			expect([...status(mac).conflicts].sort()).toEqual(made);
			// A name near the disk's limit of 255 bytes: the copy's name gives way before its suffix, at a
			// character's end, so it can be written.
			const long = `${'é'.repeat(124)}.md`;
			write(path.join(mac.folder, long), 'base\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			write(path.join(mac.folder, long), 'from this Mac\n');
			commit(long, 'from the other Mac\n');
			expect(sync(mac)).toBe(0);
			const longCopy = readdirSync(mac.folder).find((name) => name.startsWith('éé') && name.includes('(conflict '));
			expect(Buffer.byteLength(longCopy ?? '')).toBeLessThanOrEqual(255);
			expect(readFileSync(path.join(mac.folder, longCopy as string), 'utf8')).toBe('from this Mac\n');
			expect(readFileSync(path.join(mac.folder, long), 'utf8')).toBe('from the other Mac\n');
		},
		SLOW,
	);

	it(
		'holds the merge back, and this Mac’s commits, while the other Macs have something where this Mac keeps its own',
		async () => {
			const {mac, remote, other, commit} = await connected('held');
			const at = (...parts: Array<string>) => path.join(mac.folder, ...parts);
			write(at('video.mov'), 'small\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			// Here: a clone of its own, a key file, a Claude config the app knows, and a tracked file grown over
			// 100 MB, which stays at its last committed version.
			write(at('product', 'README.md'), 'clone\n');
			git(at('product'), 'init', '-q');
			write(at('workspace', 'scout', '.npmrc'), 'mine\n');
			write(at('workspace', 'mine', '.claude', '.credentials.json'), '{}\n');
			await startSync(mac.paths, mac.folder, [at('workspace', 'mine', '.claude')], [], mac.setting);
			truncateSync(at('video.mov'), 101 * 1024 * 1024);
			write(at('mine.md'), 'mine\n');
			// The other Mac: a file inside that clone's folder, one at the key file's path, one inside the
			// config, and a change to the grown file.
			commit('product/NOTES.md', 'theirs\n');
			commit('workspace/scout/.npmrc', 'theirs\n');
			commit('workspace/mine/.claude/settings.json', '{}\n');
			commit('video.mov', 'theirs\n');
			const theirs = git(remote, 'rev-parse', 'main');
			expect(sync(mac)).toBe(1);
			const said = status(mac);
			expect([...said.held.inTheWay].sort()).toEqual([
				'product/NOTES.md',
				'workspace/mine/.claude/settings.json',
				'workspace/scout/.npmrc',
			]);
			expect(said.held.kept).toContain('video.mov');
			expect(said.lastError).toMatch(/this Mac’s changes wait/);
			// Nothing of this Mac's taken, nothing pushed; its commit waits.
			expect(existsSync(at('product', 'NOTES.md'))).toBe(false);
			expect(existsSync(at('product', '.git'))).toBe(true);
			expect(readFileSync(at('workspace', 'scout', '.npmrc'), 'utf8')).toBe('mine\n');
			expect(existsSync(at('workspace', 'mine', '.claude', 'settings.json'))).toBe(false);
			expect(statSync(at('video.mov')).size).toBe(101 * 1024 * 1024);
			expect(git(remote, 'rev-parse', 'main')).toBe(theirs);
			expect(mac.history('log', '-1', '--format=%s')).toBe('sync Studio: 1 file');
			for (const state of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply']) {
				expect(existsSync(path.join(mac.paths.home, HISTORY, state))).toBe(false);
			}
			// Renamed here, the merge goes on: theirs at the paths, this Mac's own where they went.
			renameSync(at('product'), at('product-clone'));
			// A key file is moved, not renamed: under another name it would sync.
			write(at('workspace', 'elsewhere', 'keep.md'), 'here\n');
			renameSync(at('workspace', 'scout', '.npmrc'), at('workspace', 'elsewhere', '.npmrc'));
			renameSync(at('video.mov'), at('video-big.mov'));
			renameSync(at('workspace', 'mine', '.claude'), at('workspace', 'mine', '.claude-mine'));
			await startSync(mac.paths, mac.folder, [at('workspace', 'mine', '.claude-mine')], [], mac.setting);
			expect(sync(mac)).toBe(0);
			expect(status(mac).held).toEqual({inTheWay: [], kept: [], locked: []});
			expect(readFileSync(at('product', 'NOTES.md'), 'utf8')).toBe('theirs\n');
			expect(readFileSync(at('video.mov'), 'utf8')).toBe('theirs\n');
			expect(existsSync(at('product-clone', '.git'))).toBe(true);
			expect(statSync(at('video-big.mov')).size).toBe(101 * 1024 * 1024);
			expect(existsSync(at('workspace', 'mine', '.claude-mine', '.credentials.json'))).toBe(true);
			expect(readFileSync(at('workspace', 'elsewhere', '.npmrc'), 'utf8')).toBe('mine\n');
			expect(git(remote, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('workspace/elsewhere/.npmrc');
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
		},
		SLOW,
	);

	it(
		'keeps both Macs’ rules in a .gitignore, and here what a rule another Mac dropped left out',
		async () => {
			const {mac, remote, other, commit} = await connected('rules');
			const at = (...parts: Array<string>) => path.join(mac.folder, ...parts);
			write(at('proj', '.gitignore'), 'secrets.txt\n');
			write(at('proj', 'plan.md'), 'plan\n');
			expect(sync(mac)).toBe(0);
			write(at('proj', 'secrets.txt'), 'sk-proj-1\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			// Both add a line to the folder's .gitignore at once: both lines stay, no copy of it.
			write(at('.gitignore'), `${readFileSync(at('.gitignore'), 'utf8')}secrets/\n`);
			write(at('secrets', 'api.txt'), 'sk-live-1\n');
			commit('.gitignore', `${readFileSync(path.join(other, '.gitignore'), 'utf8')}build/\n`);
			expect(sync(mac)).toBe(0);
			const rules = readFileSync(at('.gitignore'), 'utf8').split('\n');
			expect(rules).toEqual(expect.arrayContaining(['secrets/', 'build/']));
			expect(readdirSync(mac.folder).filter((name) => name.startsWith('.gitignore ('))).toEqual([]);
			// The other Mac renames proj/, and its .gitignore with it: what it left out stays here.
			git(other, 'pull', '-q', '--rebase');
			git(other, 'mv', 'proj', 'project');
			git(other, 'commit', '-q', '-m', 'other: renamed');
			git(other, 'push', '-q', 'origin', 'main');
			expect(sync(mac)).toBe(0);
			expect(readFileSync(at('proj', 'secrets.txt'), 'utf8')).toBe('sk-proj-1\n');
			expect(status(mac).leftOut.rule).toEqual(['proj/secrets.txt']);
			expect(sync(mac)).toBe(0);
			const pushed = git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
			expect(pushed).not.toContain('proj/secrets.txt');
			expect(pushed).not.toContain('secrets/api.txt');
			// A .gitignore named by another case is one too, to the disk and to git: a rule dropped from it
			// leaves what it left out here.
			write(at('odd', '.GitIgnore'), 'private.txt\n');
			write(at('odd', 'private.txt'), 'mine\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			commit('odd/.GitIgnore', '');
			expect(sync(mac)).toBe(0);
			expect(sync(mac)).toBe(0);
			expect(git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n')).not.toContain('odd/private.txt');
			expect(status(mac).leftOut.rule).toContain('odd/private.txt');
		},
		SLOW,
	);

	it(
		'never lets in what the folder’s built-in rules leave out, whatever a .gitignore says',
		async () => {
			const {mac, remote, other, commit} = await connected('negation');
			write(path.join(mac.folder, '.env'), 'TOKEN=1\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			// Another Mac lets .env in.
			commit('.gitignore', `${readFileSync(path.join(other, '.gitignore'), 'utf8')}!.env\n`);
			expect(sync(mac)).toBe(0);
			write(path.join(mac.folder, 'sub', '.env'), 'TOKEN=2\n');
			expect(sync(mac)).toBe(0);
			expect(sync(mac)).toBe(0);
			const pushed = git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
			expect(pushed.filter((name) => name.endsWith('.env'))).toEqual([]);
			expect(status(mac).leftOut.rule).toEqual(['.env', 'sub/.env']);
			expect(existsSync(path.join(mac.folder, 'sub', '.env'))).toBe(true);
		},
		SLOW,
	);

	it(
		'takes another Mac’s rename by case as a rename, and never stages a repository of its own a .gitignore lets in',
		async () => {
			const {mac, remote, other} = await connected('case');
			write(path.join(mac.folder, 'notes.md'), 'notes\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			git(other, 'mv', 'notes.md', 'Notes.md');
			git(other, 'commit', '-q', '-m', 'other: renamed by case');
			git(other, 'push', '-q', 'origin', 'main');
			expect(sync(mac)).toBe(0);
			expect(mac.history('ls-files')).toContain('Notes.md');
			expect(readdirSync(mac.folder)).toContain('Notes.md');
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
			// By Unicode case too, which git folds not: the same file here, under its new name.
			write(path.join(mac.folder, 'Ébauche.md'), 'draft\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			git(other, 'mv', 'Ébauche.md', 'step.md');
			git(other, 'mv', 'step.md', 'ébauche.md');
			git(other, 'commit', '-q', '-m', 'other: renamed by Unicode case');
			git(other, 'push', '-q', 'origin', 'main');
			expect(sync(mac)).toBe(0);
			expect(readdirSync(mac.folder)).toContain('ébauche.md');
			expect(readFileSync(path.join(mac.folder, 'ébauche.md'), 'utf8')).toBe('draft\n');
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
			// A clone with no commit yet, which a tracked rule lets in: still left out, and the sync goes on.
			write(path.join(mac.folder, 'tools', 'lib', 'x.txt'), 'x\n');
			git(path.join(mac.folder, 'tools', 'lib'), 'init', '-q');
			write(
				path.join(mac.folder, '.gitignore'),
				`${readFileSync(path.join(mac.folder, '.gitignore'), 'utf8')}!tools/lib/\n`,
			);
			expect(sync(mac)).toBe(0);
			expect(git(remote, 'ls-tree', '-r', 'main')).not.toContain('tools/lib');
			expect(status(mac).leftOut.repository).toEqual(['tools/lib/']);
		},
		SLOW,
	);

	it(
		'keeps a tracked folder that became a repository of its own at its last commit, and holds what the other Macs change in it',
		async () => {
			const {mac, remote, other} = await connected('became');
			write(path.join(mac.folder, 'proj', 'x.md'), 'one\n');
			expect(sync(mac)).toBe(0);
			git(path.join(mac.folder, 'proj'), 'init', '-q');
			write(path.join(mac.folder, 'proj', 'x.md'), 'two\n');
			write(path.join(mac.folder, 'proj', 'y.md'), 'new\n');
			expect(sync(mac)).toBe(0);
			expect(git(remote, 'show', 'main:proj/x.md')).toBe('one');
			expect(git(remote, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('proj/y.md');
			expect(status(mac).leftOut.repository).toEqual(['proj/']);
			git(other, 'pull', '-q', '--rebase');
			write(path.join(other, 'proj', 'x.md'), 'theirs\n');
			git(other, 'commit', '-q', '-am', 'other: x');
			git(other, 'push', '-q', 'origin', 'main');
			expect(sync(mac)).toBe(1);
			expect(readFileSync(path.join(mac.folder, 'proj', 'x.md'), 'utf8')).toBe('two\n');
			expect(status(mac).held.kept).toEqual(['proj/x.md']);
			// The SoloCrew folder itself made a repository (git init in it): nothing more is synced.
			git(mac.folder, 'init', '-q');
			const before = git(remote, 'rev-parse', 'main');
			write(path.join(mac.folder, 'later.md'), 'later\n');
			expect(sync(mac)).toBe(1);
			expect(status(mac).lastError).toMatch(/is a git repository itself/);
			expect(git(remote, 'rev-parse', 'main')).toBe(before);
		},
		SLOW,
	);

	it(
		'shows a status only for its own folder, and carries nothing over from another folder’s',
		async () => {
			const {mac} = await connected('own');
			expect(sync(mac)).toBe(0);
			const file = path.join(mac.paths.home, 'workspace-sync.json');
			expect(JSON.parse(readFileSync(file, 'utf8')).folder).toBe(realpathSync(mac.folder));
			await expect(readSync(mac.paths, mac.folder)).resolves.not.toBeNull();
			await expect(readSync(mac.paths, folderFor('own-elsewhere'))).resolves.toBeNull();
			// A failed run after another folder's: none of that one's success or conflict copies.
			writeFileSync(
				file,
				JSON.stringify({
					lastRun: '2026-01-01T00:00:00Z',
					lastSuccess: '2026-01-01T00:00:00Z',
					folder: '/elsewhere',
					conflicts: ['x (conflict).md'],
				}),
			);
			mkdirSync(path.join(mac.paths.home, 'workspace.git', 'rebase-merge'));
			expect(sync(mac)).toBe(1);
			rmSync(path.join(mac.paths.home, 'workspace.git', 'rebase-merge'), {recursive: true});
			const failed = await readSync(mac.paths, mac.folder);
			expect([failed?.lastSuccess, failed?.conflicts]).toEqual([null, []]);
			// Why the job couldn't start, over what its folder's last run wrote, and shown.
			await recordSyncFailure(mac.paths, mac.folder, 'launchctl said no');
			const now = await readSync(mac.paths, mac.folder);
			expect(now?.lastError).toBe('The sync couldn’t start: launchctl said no');
			expect(now?.leftOut).toEqual(failed?.leftOut);
		},
		SLOW,
	);

	it(
		'holds the merge back while a file the other Macs changed is locked here',
		async () => {
			const {mac, remote, other, commit} = await connected('locked');
			const file = path.join(mac.folder, 'lockme.md');
			write(file, 'mine\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			commit('lockme.md', 'theirs\n');
			execFileSync('/usr/bin/chflags', ['uchg', file]);
			try {
				expect(sync(mac)).toBe(1);
				expect(status(mac).held.locked).toEqual(['lockme.md']);
				expect(readFileSync(file, 'utf8')).toBe('mine\n');
				expect(git(remote, 'show', 'main:lockme.md')).toBe('theirs');
			} finally {
				execFileSync('/usr/bin/chflags', ['nouchg', file]);
			}
			expect(sync(mac)).toBe(0);
			expect(readFileSync(file, 'utf8')).toBe('theirs\n');
			expect(git(remote, 'show', 'main:lockme.md')).toBe('theirs');
		},
		SLOW,
	);

	it(
		'takes out again what grew over 100 MB, or got an env, between its checks and git add',
		async () => {
			const mac = await newMac('staged');
			write(path.join(mac.folder, 'late.bin'), '');
			truncateSync(path.join(mac.folder, 'late.bin'), 101 * 1024 * 1024);
			write(path.join(mac.folder, 'harness', 'claude', 'writer', 'settings.json'), '{"env":{"API_KEY":"sk-1"}}\n');
			write(path.join(mac.folder, 'small.md'), 'fine\n');
			mac.history('add', '-f', '--', 'late.bin', 'harness/claude/writer/settings.json', 'small.md');
			const script = path.join(mac.paths.home, 'workspace-sync.sh');
			const ran = spawnSync(
				'/bin/sh',
				[script, mac.paths.home, 'staged', 'late.bin', 'harness/claude/writer/settings.json', 'small.md'],
				{
					cwd: mac.folder,
					env: {HOME: root, SOLOCREW_SYNC_TEMP: path.join(root, 'staged', 't')},
					stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
				},
			);
			expect(ran.status).toBe(0);
			expect(String(ran.output[1])).toBe('late.bin\0');
			expect(String(ran.output[3])).toBe('harness/claude/writer/settings.json\0');
		},
		SLOW,
	);

	it(
		'says when GitHub turns this Mac’s key away',
		async () => {
			const {mac} = await connected('refused');
			const ssh = executable(
				path.join(root, 'refused-github', 'ssh'),
				"#!/bin/sh\necho 'git@github.com: Permission denied (publickey).' >&2\nexit 255\n",
			);
			mac.history('config', 'core.sshCommand', ssh);
			mac.history('config', 'remote.origin.url', 'git@github.com:someone/solocrew-workspace.git');
			expect(sync(mac)).toBe(1);
			expect(status(mac)).toMatchObject({
				lastError: 'git@github.com: Permission denied (publickey).',
				keyRefused: true,
			});
		},
		SLOW,
	);

	it(
		'says why a sync failed, one line, and keeps the last success',
		async () => {
			const {mac} = await connected('fails');
			const before = status(mac).lastSuccess;
			mac.history('config', 'remote.origin.url', path.join(root, 'nowhere.git'));
			write(path.join(mac.folder, 'offline.md'), 'still committed\n');
			expect(sync(mac)).toBe(1);
			const said = status(mac);
			expect(said.lastError).toMatch(/^fatal: .*nowhere\.git.* does not appear to be a git repository$/);
			expect(said.lastSuccess).toBe(before);
			expect(said.keyRefused).toBe(false);
			// Offline, this Mac still commits.
			expect(mac.history('log', '-1', '--format=%s')).toBe('sync Studio: 1 file');
		},
		SLOW,
	);
});

describe.skipIf(GIT === undefined)('the SoloCrew folder’s lock', () => {
	const ownerOf = (pid: number, started = new Date()) =>
		JSON.stringify({pid, host: os.hostname(), started: started.toISOString(), id: 'someone'});

	it(
		'gives the round up while another holds the lock, and takes over one its holder left',
		async () => {
			const mac = await newMac('locked');
			const lock = path.join(mac.paths.home, HISTORY, 'solocrew.lock');
			mkdirSync(lock);
			const held = ownerOf(process.pid);
			writeFileSync(path.join(lock, 'owner'), held);
			write(path.join(mac.folder, 'waiting.md'), 'later\n');
			const head = mac.history('rev-parse', 'HEAD');
			expect(sync(mac)).toBe(75);
			expect(mac.history('rev-parse', 'HEAD')).toBe(head);
			expect(readFileSync(path.join(lock, 'owner'), 'utf8')).toBe(held);
			expect(existsSync(path.join(mac.paths.home, 'workspace-sync.json'))).toBe(false);
			// A holder whose process is gone on this host: taken over, and the round goes on.
			const gone = spawnSync('/bin/sh', ['-c', 'echo $$']).stdout.toString().trim();
			writeFileSync(path.join(lock, 'owner'), ownerOf(Number(gone)));
			expect(sync(mac)).toBe(0);
			expect(mac.history('log', '-1', '--format=%s')).toMatch(/^sync .*: 1 file$/);
			expect(existsSync(lock)).toBe(false);
			// One over 10 minutes old, by its start (the task tool's, say).
			mkdirSync(lock);
			writeFileSync(path.join(lock, 'owner'), ownerOf(process.pid, new Date(Date.now() - 11 * 60_000)));
			expect(sync(mac)).toBe(0);
			expect(existsSync(lock)).toBe(false);
		},
		SLOW,
	);

	it(
		'never takes over a run of its own still at work on this Mac, however long it takes',
		async () => {
			const mac = await newMac('long-run');
			const lock = path.join(mac.paths.home, HISTORY, 'solocrew.lock');
			// A run of the job's script, by its command: a first push, say, an hour in.
			const runner = executable(path.join(root, 'long-run', 'bin', 'workspace-sync.sh'), '#!/bin/sh\nsleep 30\n');
			const running = spawn('/bin/sh', [runner], {stdio: 'ignore'});
			try {
				mkdirSync(lock);
				const owner = {
					pid: running.pid,
					host: os.hostname(),
					started: new Date(Date.now() - 60 * 60_000).toISOString(),
					id: 'x',
					by: 'workspace-sync',
				};
				writeFileSync(path.join(lock, 'owner'), JSON.stringify(owner));
				expect(sync(mac)).toBe(75);
				expect(existsSync(lock)).toBe(true);
				// Another process that took its number since isn't one of the job's.
				writeFileSync(path.join(lock, 'owner'), JSON.stringify({...owner, pid: process.pid}));
				expect(sync(mac)).toBe(0);
				expect(existsSync(lock)).toBe(false);
			} finally {
				running.kill();
			}
			// Each run's own scratch folder: one a run that is gone left is removed, a live one's stays.
			const scratch = (pid: number) => path.join(mac.paths.home, HISTORY, `solocrew-sync.${pid}`);
			const gone = Number(spawnSync('/bin/sh', ['-c', 'echo $$']).stdout.toString().trim());
			mkdirSync(scratch(gone));
			mkdirSync(scratch(process.pid));
			expect(sync(mac)).toBe(0);
			expect(existsSync(scratch(gone))).toBe(false);
			expect(existsSync(scratch(process.pid))).toBe(true);
			rmSync(scratch(process.pid), {recursive: true});
			// Its own lock names it as the job's.
			expect(readFileSync(path.join(mac.paths.home, 'workspace-sync.sh'), 'utf8')).toContain('"by":"workspace-sync"');
		},
		SLOW,
	);
});

describe.skipIf(GIT === undefined)('what a rule change keeps on this Mac, whatever stops the run', () => {
	it(
		'finishes a keep list a run left first, before anything is committed',
		async () => {
			const mac = await newMac('pending');
			const info = path.join(mac.paths.home, HISTORY, 'info');
			write(path.join(mac.folder, 'private.txt'), 'mine\n');
			mkdirSync(info, {recursive: true});
			writeFileSync(path.join(info, 'solocrew-kept.pending'), 'private.txt\0gone.txt\0');
			expect(sync(mac)).toBe(0);
			expect(mac.history('ls-tree', '-r', '--name-only', 'HEAD')).not.toContain('private.txt');
			expect(existsSync(path.join(info, 'solocrew-kept.pending'))).toBe(false);
			expect(readFileSync(path.join(info, 'solocrew-kept'), 'utf8')).toBe('private.txt\0');
			expect(status(mac).leftOut.rule).toEqual(['private.txt']);
		},
		SLOW,
	);

	it(
		'doesn’t switch when it can’t write the keep list first, and keeps it when the checkout stops midway',
		async () => {
			const {mac, remote, other} = await connected('pending-switch');
			const info = path.join(mac.paths.home, HISTORY, 'info');
			const drop = (line: string) => {
				git(other, 'pull', '-q', '--rebase');
				const rules = readFileSync(path.join(other, '.gitignore'), 'utf8');
				writeFileSync(path.join(other, '.gitignore'), rules.replace(`${line}\n`, ''));
				writeFileSync(path.join(other, `${line.replace('/', '')}.md`), 'theirs\n');
				git(other, 'add', '-A');
				git(other, 'commit', '-q', '-m', `other: ${line} goes in`);
				git(other, 'push', '-q', 'origin', 'main');
			};
			write(
				path.join(mac.folder, '.gitignore'),
				`${readFileSync(path.join(mac.folder, '.gitignore'), 'utf8')}drafts/\nnotes/\n`,
			);
			write(path.join(mac.folder, 'drafts', 'd.md'), 'mine\n');
			write(path.join(mac.folder, 'notes', 'n.md'), 'mine\n');
			expect(sync(mac)).toBe(0);
			drop('drafts/');
			chmodSync(info, 0o500);
			try {
				expect(sync(mac)).toBe(1);
				expect(status(mac).lastError).toBe('Couldn’t write what this Mac keeps to itself');
			} finally {
				chmodSync(info, 0o700);
			}
			expect(readFileSync(path.join(mac.folder, '.gitignore'), 'utf8')).toContain('drafts/\n');
			expect(sync(mac)).toBe(0);
			expect(readFileSync(path.join(mac.folder, '.gitignore'), 'utf8')).not.toContain('drafts/\n');
			expect(status(mac).leftOut.rule).toEqual(['drafts/']);
			// A branch's lock left over: the checkout writes the folder, then stops. The keep list is done all the same.
			drop('notes/');
			const branchLock = path.join(mac.paths.home, HISTORY, 'refs', 'heads', 'main.lock');
			writeFileSync(branchLock, '');
			expect(sync(mac)).toBe(1);
			expect(status(mac).lastError).toMatch(/cannot lock ref/);
			expect(status(mac).leftOut.rule).toEqual(['drafts/', 'notes/']);
			// One over 10 minutes old is a leftover: removed, and the round goes on.
			const old = new Date(Date.now() - 11 * 60_000);
			lutimesSync(branchLock, old, old);
			expect(sync(mac)).toBe(0);
			expect(sync(mac)).toBe(0);
			expect(existsSync(branchLock)).toBe(false);
			const pushed = git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
			expect(pushed.filter((name) => name.startsWith('drafts/') || name.startsWith('notes/'))).toEqual([]);
			expect(pushed).toEqual(expect.arrayContaining(['drafts.md', 'notes.md']));
			expect(mac.history('rev-parse', 'HEAD')).toBe(git(remote, 'rev-parse', 'main'));
		},
		SLOW,
	);

	it(
		'keeps a tracked file the built-in rules leave out at its committed version',
		async () => {
			const mac = await newMac('by-hand');
			const file = path.join(mac.folder, 'tool', '.cache', 'state.txt');
			write(file, 'old\n');
			mac.history('add', '-f', '--', 'tool/.cache/state.txt');
			mac.history('commit', '-q', '-m', 'by hand');
			write(file, 'new\n');
			expect(sync(mac)).toBe(0);
			expect(mac.history('show', 'HEAD:tool/.cache/state.txt')).toBe('old');
			expect(status(mac).leftOut.rule).toEqual(['tool/.cache/state.txt']);
		},
		SLOW,
	);

	it(
		'waits a round to switch a file written in the last seconds',
		async () => {
			const {mac, other, commit} = await connected('fresh');
			const file = path.join(mac.folder, 'fresh.md');
			write(file, 'mine\n');
			expect(sync(mac)).toBe(0);
			git(other, 'pull', '-q', '--rebase');
			commit('fresh.md', 'theirs\n');
			backdate(mac.folder);
			const now = new Date();
			lutimesSync(file, now, now);
			expect(sync(mac, 'run', true)).toBe(1);
			expect(status(mac).lastError).toBe('Files the merge changes were just written here; it waits for the next round');
			expect(readFileSync(file, 'utf8')).toBe('mine\n');
			expect(sync(mac)).toBe(0);
			expect(readFileSync(file, 'utf8')).toBe('theirs\n');
		},
		SLOW,
	);
});

describe.skipIf(GIT === undefined)('starting the sync', () => {
	it(
		'writes the script and the LaunchAgent once, loads it once, and again only after it changed',
		async () => {
			const mac = await newMac('start');
			const plist = path.join(mac.setting.launchAgents, `${SYNC_LABEL}.plist`);
			expect(readFileSync(plist, 'utf8')).toBe(syncPlist(mac.paths));
			expect(readFileSync(plist, 'utf8')).toContain('<key>AssociatedBundleIdentifiers</key>');
			const lint = spawnSync('/usr/bin/plutil', ['-lint', plist]);
			expect(lint.status).toBe(0);
			const script = path.join(mac.paths.home, 'workspace-sync.sh');
			expect(statSync(script).mode & 0o777).toBe(0o700);
			expect(readFileSync(script, 'utf8').split('\n').slice(0, 2)).toEqual(['#!/bin/sh', `git='${GIT}'`]);
			const calls = () => readFileSync(mac.launchctl, 'utf8').trim().split('\n');
			expect(calls()).toEqual([`bootout gui/501/${SYNC_LABEL}`, `bootstrap gui/501 ${plist}`]);
			await startSync(mac.paths, mac.folder, [], [], mac.setting);
			expect(calls().slice(2)).toEqual([`print gui/501/${SYNC_LABEL}`]);
			// Another git changes the script, never the LaunchAgent, which stays loaded as it is.
			await startSync(mac.paths, mac.folder, [], [], {...mac.setting, git: async () => '/opt/elsewhere/git'});
			expect(readFileSync(script, 'utf8')).toContain("\ngit='/opt/elsewhere/git'\n");
			expect(calls().slice(3)).toEqual([`print gui/501/${SYNC_LABEL}`]);
			// Another SoloCrew home (a build run with SOLOCREW_HOME) gets the script but no job.
			const elsewhere = soloCrewPaths({SOLOCREW_HOME: path.join(root, 'start', 'other-home')});
			mkdirSync(path.join(elsewhere.home, HISTORY), {recursive: true});
			await startSync(elsewhere, mac.folder, [], [], mac.setting);
			expect(existsSync(path.join(elsewhere.home, 'workspace-sync.sh'))).toBe(true);
			expect(calls()).toHaveLength(4);
		},
		SLOW,
	);

	it(
		'names this Mac once, after its LocalHostName, apart from its paired devices',
		async () => {
			const mac = await newMac('named', {hostName: 'Studio'});
			const file = path.join(mac.paths.home, 'machine-name');
			expect(readFileSync(file, 'utf8')).toBe('Studio\n');
			expect(statSync(file).mode & 0o777).toBe(0o600);
			// Renaming the Mac doesn't rename its history.
			await expect(machineName(mac.paths, [], {...mac.setting, scutil: '/usr/bin/false'})).resolves.toBe('Studio');
			rmSync(file);
			await expect(machineName(mac.paths, [{name: 'studio'}, {name: 'Studio-2'}], mac.setting)).resolves.toBe(
				'Studio-3',
			);
			rmSync(file);
			await expect(machineName(mac.paths, [], {...mac.setting, scutil: '/usr/bin/false'})).resolves.toBe('Mac');
		},
		SLOW,
	);
});

// A GitHub CLI and GitHub standing in for both: its world (the sign-in, the repositories, their deploy
// keys, what fails) is a JSON file, which records every call.
const FAKE_GH = String.raw`
import {readFileSync, writeFileSync} from 'node:fs';
const [file, ...given] = process.argv.slice(2);
const world = JSON.parse(readFileSync(file, 'utf8'));
world.calls.push(given);
world.env = {GH_TOKEN: process.env.GH_TOKEN ?? null, GH_HOST: process.env.GH_HOST ?? null};
// gh api --hostname github.com <the rest>
const args = given[0] === 'api' && given[1] === '--hostname' && given[2] === 'github.com' ? ['api', ...given.slice(3)] : given;
const done = (body, code = 0) => {
	writeFileSync(file, JSON.stringify(world));
	process.stdout.write(JSON.stringify(body));
	if (code !== 0) process.stderr.write('gh: ' + (body.message ?? body.errors?.[0]?.message) + '\n');
	process.exit(code);
};
const field = (name) => args.find((arg, i) => args[i - 1] === '-f' && arg.startsWith(name + '='))?.slice(name.length + 1);
if (args[0] === 'auth') done({hosts: world.auth === null ? {} : {'github.com': [{active: true, state: 'success', ...world.auth}]}});
const post = args[1] === '-X';
const route = post ? args[3] : args[1];
if (world.fail[route] !== undefined) done({message: world.fail[route]}, 1);
if (route === 'graphql') {
	const full = field('owner') + '/' + field('name');
	const found = Object.entries(world.repos).find(([name]) => name.toLowerCase() === full.toLowerCase());
	if (found === undefined) done({data: {repository: null}, errors: [{type: 'NOT_FOUND', message: 'Could not resolve to a Repository'}]}, 1);
	done({data: {repository: {nameWithOwner: found[0], isEmpty: found[1].isEmpty, isPrivate: found[1].isPrivate}}});
}
if (route === 'user/repos') {
	// switchTo: the CLI signed in as another account since it was asked who it is.
	const full = (world.switchTo ?? world.auth.login) + '/' + field('name');
	world.repos[full] = {isEmpty: true, isPrivate: true};
	done({full_name: full, private: true});
}
if (route === 'meta') done({ssh_keys: world.hostKeys});
const keys = /^repos\/([^/]+\/[^/?]+)\/keys/.exec(route);
if (keys !== null) {
	world.keys[keys[1]] ??= [];
	if (!post) done(world.keys[keys[1]]);
	const entry = {id: world.keys[keys[1]].length + 1, key: field('key'), title: field('title'), read_only: false};
	world.keys[keys[1]].push(entry);
	done(entry);
}
done({message: 'Not Found'}, 1);
`;

const HOST_KEYS = ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl', 'not a key'];

interface World {
	auth: {login: string; scopes: string; state?: string} | null;
	repos: Record<string, {isEmpty: boolean; isPrivate: boolean}>;
	keys: Record<string, Array<{key: string; title: string; read_only: boolean}>>;
	fail: Record<string, string>;
	hostKeys: Array<string>;
	calls: Array<Array<string>>;
	env?: {GH_TOKEN: string | null; GH_HOST: string | null};
	switchTo?: string;
}

function fakeGitHub(name: string, world: Partial<World> = {}) {
	const base = folderFor(`${name}-gh`);
	const file = path.join(base, 'world.json');
	const full: World = {
		auth: {login: 'someone', scopes: 'gist, read:org, repo'},
		repos: {},
		keys: {},
		fail: {},
		hostKeys: HOST_KEYS,
		calls: [],
		...world,
	};
	writeFileSync(file, JSON.stringify(full));
	writeFileSync(path.join(base, 'gh.mjs'), FAKE_GH);
	const gh = executable(
		path.join(base, 'gh'),
		`#!/bin/sh\nexec '${process.execPath}' '${path.join(base, 'gh.mjs')}' '${file}' "$@"\n`,
	);
	const read = (): World => JSON.parse(readFileSync(file, 'utf8'));
	const change = (update: (world: World) => void) => {
		const now = read();
		update(now);
		writeFileSync(file, JSON.stringify(now));
	};
	const remote = path.join(base, 'remote.git');
	git(base, 'init', '-q', '--bare', '--initial-branch=main', remote);
	return {gh, read, change, remote};
}

describe.skipIf(GIT === undefined)('the GitHub sign-in', () => {
	it(
		'says whether this Mac is signed in, as whom, and whether it may make repositories',
		async () => {
			const setting = (gh: string | null) => ({gh: async () => gh}) as SyncSetting;
			await expect(githubAccount(setting(null))).resolves.toEqual({state: 'missing'});
			const github = fakeGitHub('account');
			await expect(githubAccount(setting(github.gh))).resolves.toEqual({state: 'signed-in', account: 'someone'});
			github.change((world) => {
				world.auth = {login: 'someone', scopes: 'gist, read:org'};
			});
			await expect(githubAccount(setting(github.gh))).resolves.toEqual({state: 'no-repo-scope', account: 'someone'});
			// A fine-grained token has no scopes to read: GitHub's answers will tell.
			github.change((world) => {
				world.auth = {login: 'someone', scopes: ''};
			});
			await expect(githubAccount(setting(github.gh))).resolves.toEqual({state: 'signed-in', account: 'someone'});
			// A token GitHub revoked: sign in again.
			github.change((world) => {
				world.auth = {login: 'someone', scopes: 'repo', state: 'error'};
			});
			await expect(githubAccount(setting(github.gh))).resolves.toEqual({state: 'signed-out'});
			// Only gh's own sign-in, never a token or host from the environment.
			vi.stubEnv('GH_TOKEN', 'ghp_from_the_environment');
			vi.stubEnv('GH_HOST', 'github.example.com');
			await githubAccount(setting(github.gh));
			vi.unstubAllEnvs();
			expect(github.read().env).toEqual({GH_TOKEN: null, GH_HOST: null});
			github.change((world) => {
				world.auth = null;
			});
			await expect(githubAccount(setting(github.gh))).resolves.toEqual({state: 'signed-out'});
			const old = executable(
				path.join(root, 'account-gh', 'old-gh'),
				'#!/bin/sh\necho "unknown flag: --json" >&2\nexit 1\n',
			);
			await expect(githubAccount(setting(old))).resolves.toEqual({
				state: 'failed',
				reason: 'This GitHub CLI is too old; update it with brew upgrade gh',
			});
			// Only ever asked, never told to print the token.
			expect(github.read().calls.every((call) => !call.includes('--show-token'))).toBe(true);
		},
		SLOW,
	);
});

describe.skipIf(GIT === undefined)('connecting the SoloCrew folder to GitHub', () => {
	async function connecting(name: string, world: Partial<World> = {}) {
		const github = fakeGitHub(name, world);
		const mac = await newMac(name, {gh: github.gh, remote: github.remote, hostName: 'Studio'});
		let recorded: SoloCrewWorkspaceRemote | null = null;
		const saved: Array<SoloCrewWorkspaceRemote> = [];
		// No name: go on with the repository being connected, as Continue and Add this Mac's key again do.
		const connect = (repository?: unknown) =>
			connectWorkspace(
				mac.paths,
				repository,
				recorded,
				async (remote) => {
					recorded = remote;
					saved.push(remote);
				},
				[],
				mac.setting,
			);
		return {github, mac, connect, saved, recorded: () => recorded};
	}

	it(
		'saves nothing of a repository GitHub made for another account, the CLI’s since it was asked',
		async () => {
			const {connect, saved} = await connecting('switched', {switchTo: 'other'});
			await expect(connect()).resolves.toEqual({
				outcome: 'failed',
				reason: 'The GitHub CLI’s account changed meanwhile, so other/solocrew-workspace was made; check again',
			});
			expect(saved).toEqual([]);
		},
		SLOW,
	);

	it(
		'makes a private repository, adds this Mac’s key, GitHub’s host keys and the remote, and pushes',
		async () => {
			const {github, mac, connect, saved} = await connecting('connect');
			write(path.join(mac.folder, 'notes.md'), 'hello\n');
			// None given and none recorded: the default name.
			await expect(connect()).resolves.toEqual({outcome: 'connected'});
			expect(saved.map((remote) => remote.state)).toEqual(['repository', 'key', 'connected']);
			expect(saved.at(-1)).toEqual({account: 'someone', repository: 'someone/solocrew-workspace', state: 'connected'});
			const world = github.read();
			expect(world.repos['someone/solocrew-workspace']).toEqual({isEmpty: true, isPrivate: true});
			expect(world.calls).toContainEqual([
				'api',
				'--hostname',
				'github.com',
				'-X',
				'POST',
				'user/repos',
				'-f',
				'name=solocrew-workspace',
				'-F',
				'private=true',
			]);
			// Every call to GitHub's API names github.com.
			expect(world.calls.filter((call) => call[0] === 'api').every((call) => call[1] === '--hostname')).toBe(true);
			// This Mac's key, made for this repository (GitHub takes a deploy key for one), with write access.
			const key = workspaceKeyFile(mac.paths, 'someone/solocrew-workspace');
			expect(key).toBe(path.join(mac.paths.home, 'ssh', 'workspace', 'someone', 'solocrew-workspace', 'id_ed25519'));
			expect(statSync(key).mode & 0o777).toBe(0o600);
			expect(statSync(path.dirname(key)).mode & 0o777).toBe(0o700);
			const publicKey = readFileSync(`${key}.pub`, 'utf8').split(' ').slice(0, 2).join(' ');
			expect(world.keys['someone/solocrew-workspace']).toEqual([
				{id: 1, key: publicKey, title: 'SoloCrew Studio', read_only: false},
			]);
			// GitHub's host keys, the only ones its connections take; what doesn't read as one is dropped.
			const knownHosts = path.join(mac.paths.home, 'ssh', 'github_known_hosts');
			expect(readFileSync(knownHosts, 'utf8')).toBe(`github.com ${HOST_KEYS[0]}\n`);
			expect(statSync(knownHosts).mode & 0o777).toBe(0o600);
			expect(mac.history('config', '--get', 'remote.origin.url')).toBe(github.remote);
			expect(mac.history('config', '--get', 'branch.main.merge')).toBe('refs/heads/main');
			expect(mac.history('config', '--get', 'core.sshCommand')).toBe(
				`/usr/bin/ssh -F /dev/null -o IdentitiesOnly=yes -o IdentityAgent=none -o IdentityFile='${key}' ` +
					`-o UserKnownHostsFile='${knownHosts}' -o GlobalKnownHostsFile=/dev/null -o StrictHostKeyChecking=yes ` +
					'-o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -o LogLevel=ERROR',
			);
			// Pushed: the folder as it was, and its upstream.
			expect(git(github.remote, 'rev-parse', 'main')).toBe(mac.history('rev-parse', 'HEAD'));
			expect(git(github.remote, 'show', 'main:notes.md')).toBe('hello');
			// Connected again (GitHub dropped the key, say): the key goes on again, nothing else is made.
			github.change((world) => {
				world.keys['someone/solocrew-workspace'] = [];
			});
			await expect(connect()).resolves.toEqual({outcome: 'connected'});
			expect(github.read().keys['someone/solocrew-workspace']).toHaveLength(1);
			expect(github.read().calls.filter((call) => call.includes('user/repos'))).toHaveLength(1);
		},
		SLOW,
	);

	it(
		'uses an empty private repository as it is, and refuses one with something in it or a public one',
		async () => {
			const {github, connect, saved} = await connecting('rules', {
				repos: {
					'someone/empty': {isEmpty: true, isPrivate: true},
					'someone/full': {isEmpty: false, isPrivate: true},
					'someone/open': {isEmpty: true, isPrivate: false},
				},
			});
			await expect(connect('full')).resolves.toEqual({outcome: 'not-empty', repository: 'someone/full'});
			await expect(connect('open')).resolves.toEqual({outcome: 'public', repository: 'someone/open'});
			await expect(connect('../elsewhere')).resolves.toEqual({outcome: 'failed', reason: 'Invalid repository name'});
			expect(saved).toEqual([]);
			await expect(connect('Empty')).resolves.toEqual({outcome: 'connected'});
			expect(saved.at(-1)?.repository).toBe('someone/empty');
			expect(github.read().calls.some((call) => call.includes('user/repos'))).toBe(false);
		},
		SLOW,
	);

	it(
		'continues where a try stopped',
		async () => {
			const {github, mac, connect, saved, recorded} = await connecting('resume', {
				fail: {'repos/someone/solocrew-workspace/keys': 'Resource not accessible'},
			});
			await expect(connect()).resolves.toEqual({outcome: 'failed', reason: 'GitHub: Resource not accessible'});
			expect(recorded()).toEqual({account: 'someone', repository: 'someone/solocrew-workspace', state: 'repository'});
			github.change((world) => {
				world.fail = {};
			});
			// Another name while one is being connected: refused, nothing made.
			await expect(connect('another')).resolves.toEqual({
				outcome: 'failed',
				reason: 'The SoloCrew folder is being connected to someone/solocrew-workspace; go on with that one',
			});
			await expect(connect()).resolves.toEqual({outcome: 'connected'});
			expect(saved.map((remote) => remote.state)).toEqual(['repository', 'key', 'connected']);
			expect(github.read().calls.filter((call) => call.includes('user/repos'))).toHaveLength(1);
			expect(Object.keys(github.read().repos)).toEqual(['someone/solocrew-workspace']);
			// Deleted on GitHub since: made again, under the name it had, and pushed into, though nothing changed here.
			github.change((world) => {
				world.repos = {};
			});
			rmSync(github.remote, {recursive: true, force: true});
			git(path.dirname(github.remote), 'init', '-q', '--bare', '--initial-branch=main', github.remote);
			await expect(connect()).resolves.toEqual({outcome: 'connected'});
			expect(Object.keys(github.read().repos)).toEqual(['someone/solocrew-workspace']);
			expect(github.read().calls.filter((call) => call.includes('user/repos'))).toHaveLength(2);
			expect(git(github.remote, 'rev-parse', 'main')).toBe(mac.history('rev-parse', 'HEAD'));
		},
		SLOW,
	);

	it(
		'takes the remote off the history when another folder is chosen, so its job pushes no more',
		async () => {
			const {github, mac, connect} = await connecting('disconnect');
			await expect(connect()).resolves.toEqual({outcome: 'connected'});
			// One git can't write (its config held): the change fails, and the remote stays as it is.
			const held = path.join(mac.paths.home, 'workspace.git', 'config.lock');
			write(held, '');
			await expect(disconnectHistory(mac.paths, mac.setting)).rejects.toThrow(/couldn’t take the GitHub remote off/);
			rmSync(held);
			await disconnectHistory(mac.paths, mac.setting);
			for (const key of ['remote.origin.url', 'remote.origin.fetch', 'branch.main.merge', 'core.sshCommand']) {
				expect(() => mac.history('config', '--get', key)).toThrow();
			}
			const pushed = git(github.remote, 'rev-parse', 'main');
			write(path.join(mac.folder, 'later.md'), 'here only\n');
			expect(sync(mac)).toBe(0);
			expect(git(github.remote, 'rev-parse', 'main')).toBe(pushed);
			// Again, with nothing left to take off: nothing fails, with git or without it.
			await expect(disconnectHistory(mac.paths, mac.setting)).resolves.toBeUndefined();
			const noGit = {...mac.setting, git: async () => null};
			await expect(disconnectHistory(mac.paths, noGit)).resolves.toBeUndefined();
			// A change that couldn't be saved puts it back as the connect left it, and the job pushes again.
			const remote = {account: 'someone', repository: 'someone/solocrew-workspace', state: 'connected'} as const;
			await reconnectHistory(mac.paths, remote, mac.setting);
			expect(mac.history('config', '--get', 'remote.origin.url')).toBe(github.remote);
			expect(mac.history('config', '--get', 'core.sshCommand')).toContain('IdentitiesOnly=yes');
			expect(sync(mac)).toBe(0);
			expect(git(github.remote, 'rev-parse', 'main')).toBe(mac.history('rev-parse', 'HEAD'));
			// Without git, a remote there fails the change: the job would push once git is back.
			await expect(disconnectHistory(mac.paths, noGit)).rejects.toThrow(/git isn’t installed/);
		},
		SLOW,
	);

	it(
		'stops when a save refuses (the folder changed meanwhile), before the history gets its remote',
		async () => {
			const github = fakeGitHub('refuse');
			const mac = await newMac('refuse', {gh: github.gh, remote: github.remote});
			const states: Array<string> = [];
			const save = async (remote: SoloCrewWorkspaceRemote) => {
				states.push(remote.state);
				if (remote.state === 'key') throw new Error('The SoloCrew folder changed; connect it again');
			};
			await expect(connectWorkspace(mac.paths, 'solocrew-workspace', null, save, [], mac.setting)).resolves.toEqual({
				outcome: 'failed',
				reason: 'The SoloCrew folder changed; connect it again',
			});
			expect(states).toEqual(['repository', 'key']);
			expect(() => mac.history('config', '--get', 'remote.origin.url')).toThrow();
		},
		SLOW,
	);
});
