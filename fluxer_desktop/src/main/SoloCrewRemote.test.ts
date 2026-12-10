// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: agents on a paired device. A fake ssh plays the other Mac: it runs what ssh would run there
// with /bin/sh in a scratch home, with the script on its standard input, so the device scripts run for
// real; a fake login shell, a fake claude and, for windows, this Mac's own tmux on a socket of the
// test's own stand in for that Mac's. Nothing reaches a real device, the real home folder or a real
// keychain: HOME is a scratch folder, and so is each device's.

import {type ChildProcess, execFile, execFileSync, spawn, spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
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
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {stewardInstructions} from '@electron/main/SoloCrewChatModes';
import {
	applyBeforeStart,
	applyOnDevice,
	changeOnDevice,
	checkConfig,
	composeInstructions,
	configsOnDevice,
	everyConfig,
	named,
} from '@electron/main/SoloCrewConfigs';
import {
	applyConnectorsOnDevice,
	cancelLogin,
	connectorsOnDevice,
	fingerprintOf,
	loginStatus,
	pasteLogin,
	startLoginOnDevice,
	WRITE_CONNECTORS,
	writeValues,
} from '@electron/main/SoloCrewConnectors';
import {deviceKey, makeDeviceKey, NO_ANSWER} from '@electron/main/SoloCrewDevices';
import {fsmonitorDaemon, GIT_RULES, gitEnvironment} from '@electron/main/SoloCrewGit';
import {readSoloCrewConfig, type SoloCrewConfig, soloCrewPaths, writeSoloCrewConfig} from '@electron/main/SoloCrewHome';
import {addStartKeys, type KeyPair, setKeyHere} from '@electron/main/SoloCrewKeys';
import {GROK_CONFIG} from '@electron/main/SoloCrewPlatforms';
import {BOT_TOKEN_MARKER, FLUXER_ENDPOINT_MARKER} from '@electron/main/SoloCrewPluginPatch';
import {
	askDevice,
	checkOnDevice,
	copyKeysTo,
	createDeviceFolder,
	DEVICE_REMOVED,
	DEVICE_SETTING,
	DEVICE_SHELL,
	type DeviceSetting,
	deviceAgentStatus,
	deviceClaudeConfigs,
	devicePaths,
	deviceScript,
	installHomebrewOnDevice,
	installOnDevice,
	keepAwakeOnDevice,
	LAUNCH_AGENT,
	listDeviceFolders,
	lmStudioModelsOnDevice,
	newDeviceConfig,
	repositoryOnDevice,
	sleepMinutes,
	sleepOnDevice,
	startOnDevice,
	stopOnDevice,
	WINDOWS,
} from '@electron/main/SoloCrewRemote';
import {agentWindow, LMSTUDIO_STEP, PROBE_SCRIPT, type SpriteStart} from '@electron/main/SoloCrewSprite';
import {
	outOfReachOf,
	SOLOCREW_CHANNELS,
	type SoloCrewAgent,
	type SoloCrewConfigApplied,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSteward,
	type SoloCrewOutOfReach,
	type SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({
	// ssh and Tailscale's CLI are the test's fakes, set before the tests run.
	tools: {ssh: '', sshKeygen: '/usr/bin/false', tailscale: async (): Promise<ReadonlyArray<string>> => []},
	handlers: new Map<string, (event: unknown, value?: unknown, other?: unknown, third?: unknown) => Promise<unknown>>(),
	logs: [] as Array<string>,
}));

vi.mock('electron', () => ({
	BrowserWindow: {fromWebContents: () => null},
	dialog: {showOpenDialog: vi.fn()},
	ipcMain: {
		handle: (
			channel: string,
			handler: (event: unknown, value?: unknown, other?: unknown, third?: unknown) => Promise<unknown>,
		) => fake.handlers.set(channel, handler),
	},
}));
vi.mock('@electron/main/PrivilegedRendererDocuments', () => ({requirePrivilegedRendererDocumentSender: () => {}}));
vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => {
		const log = (message: string, meta?: unknown) => fake.logs.push(`${message} ${JSON.stringify(meta ?? null)}`);
		return {info: log, warn: log, error: log, debug: log};
	},
}));
// The IPC runs the fake ssh instead of the Mac's own.
vi.mock('@electron/main/SoloCrewDevices', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewDevices')>()),
	SYSTEM_OPENSSH: fake.tools,
}));
// This Mac's own SoloCrew folder isn't these tests' (SoloCrewGit's are): reading the state leaves it as it is.
// The folder's sync, which SoloCrewSync's own tests run: never launchctl from here.
vi.mock('@electron/main/SoloCrewSync', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSync')>()),
	startSync: vi.fn(async () => undefined),
}));
vi.mock('@electron/main/SoloCrewGit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewGit')>()),
	makeRepository: async () => ({state: 'repository'}),
}));

// The scripts run here as on a device, so they need macOS's own tools (stat -f, base64 -D).
const MAC = process.platform === 'darwin';
// Root reads any file, whatever its mode: a file the account can't read can't be made then.
const AS_ROOT = process.getuid?.() === 0;
// Whether the scratch folders' volume ignores case, as macOS's default one does.
const CASE_INSENSITIVE = (() => {
	const probe = mkdtempSync(path.join(os.tmpdir(), 'solocrew-case-'));
	try {
		mkdirSync(path.join(probe, 'Case'));
		return existsSync(path.join(probe, 'case'));
	} finally {
		rmSync(probe, {recursive: true, force: true});
	}
})();
const TMUX = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'].find((file) => existsSync(file));
// Whether Apple's Command Line Tools, or Xcode, are here, whose git /usr/bin/git runs; and a git that runs
// here, which a device's PATH gets as Homebrew's.
const CLT = MAC && spawnSync('/usr/bin/xcode-select', ['-p']).status === 0;
const GIT = CLT ? '/usr/bin/git' : ['/opt/homebrew/bin/git', '/usr/local/bin/git'].find((file) => existsSync(file));

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'solocrew-remote-')));
const realHome = process.env.HOME;
process.env.HOME = path.join(root, 'user');
process.env.SOLOCREW_HOME = path.join(root, 'solocrew');
// The devices' tmux server: a socket of this test's own, never SoloCrew's.
const SOCKET = `solocrew-test-${process.pid}`;
process.env.SOLOCREW_TMUX_SOCKET = SOCKET;
process.env.SOLOCREW_TMUX_SESSION = 'solocrew-test';
const paths = soloCrewPaths();
const world = path.join(root, 'world');
const STUDIO = 'studio.tailnet.example';
const USER = 'someone';
const PLUGIN_SOURCE = readFileSync(path.join(__dirname, '__fixtures__', 'discord-plugin-server.ts.txt'), 'utf8');
/** A patched copy as a SoloCrew before the token's name left it: without the token edit's line. */
const withoutTokenEdit = (source: string) => source.replace(/^.*\/\*solocrew-bot-token\*\/\n/m, '');
// Names and paths with what a shell would read: spaces, both quotes, $, a backslash, a backquote, ; and *.
const ODD = `Scout "the" 'one' $HOME \\ \`x\`; *`;
const TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only';
const API_URL = 'https://chat.example.com/api/v10';
// The device account's password in these tests, with what a shell would read in it, and a space at each
// end, which nothing may trim off. Checked trimmed, so a password that lost an end is still caught.
const DEVICE_PASSWORD = ` correct horse ‘battery’ $HOME "staple" \\ ; it's `;
const LEAKED = DEVICE_PASSWORD.trim();
// Homebrew's real folders stay out: the test's device has what the test puts in its bin. Homebrew's
// installer, sudo and dseditgroup are fakes in the test's world, and launchctl (no test here scans) is
// in it too.
const SETTING: DeviceSetting = {
	brewDirs: '',
	bunDownloads: `file://${path.join(world, 'bun-releases')}`,
	claudeInstallerUrl: `file://${path.join(world, 'install-claude.sh')}`,
	homebrewInstallerUrl: `file://${path.join(world, 'install-homebrew.sh')}`,
	sudo: path.join(world, 'sudo'),
	dseditgroup: path.join(world, 'dseditgroup'),
	launchctl: path.join(world, 'launchctl'),
	// No Command Line Tools there, unless a test says otherwise: git is the one in the device's PATH, if any.
	xcodeSelect: path.join(world, 'xcode-select'),
	// None there, unless a test makes it: the device's managed settings are the test's own, never this Mac's.
	managedSettings: path.join(world, 'managed', 'managed-settings.json'),
	// When the device sleeps, who logs in by itself and FileVault: fakes, each reading the device's home.
	pmset: path.join(world, 'pmset'),
	defaults: path.join(world, 'defaults'),
	fdesetup: path.join(world, 'fdesetup'),
};

// When this Mac's Tailscale, a fake CLI reading tailscale.json, last saw the devices: studio offline since.
const LAST_SEEN = '2026-12-08T10:21:41.100Z';
const TAILSCALE_STATUS = {
	BackendState: 'Running',
	CurrentTailnet: {MagicDNSEnabled: true},
	TailscaleIPs: ['127.0.0.1'],
	Peer: {
		a: {
			ID: 'n10',
			HostName: 'studio',
			DNSName: `${STUDIO}.`,
			OS: 'macOS',
			TailscaleIPs: ['192.0.2.10'],
			Online: false,
			LastSeen: LAST_SEEN,
		},
	},
};

// The other Mac's ssh login: options parsed as ssh's, the key file required, then the command run
// with /bin/sh in the device's home with the account's environment, standard input passed through.
const FAKE_SSH = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const crypto = require('node:crypto');
const [world, ...args] = process.argv.slice(2);
const options = {};
let user = null;
let index = 0;
for (; index < args.length; index += 1) {
	const arg = args[index];
	if (arg === '--') { index += 1; break; }
	if (arg === '-o') { const [key, ...rest] = args[++index].split('='); options[key] = rest.join('='); }
	else if (arg === '-l') user = args[++index];
	else if (arg === '-F') index += 1;
	else if (arg === '-t') continue;
	else break;
}
const host = args[index];
const command = args.slice(index + 1).join(' ');
// Its arguments, and whether a variable of its environment is the device's password: never the values,
// which can hold the user's own credentials.
const expected = fs.existsSync(path.join(world, 'device-password.sha256')) ? fs.readFileSync(path.join(world, 'device-password.sha256'), 'utf8') : '';
const passwordInEnvironment = Object.values(process.env).some((value) => crypto.createHash('sha256').update(value).digest('hex') === expected);
fs.appendFileSync(path.join(world, 'ssh.jsonl'), JSON.stringify({host, command, argv: process.argv.slice(2), passwordInEnvironment}) + '\n');
const fail = (message) => { process.stderr.write(message + '\n'); process.exit(255); };
const file = path.join(world, 'devices', host + '.json');
if (!fs.existsSync(file)) fail('ssh: Could not resolve hostname ' + host + ': nodename nor servname provided, or not known');
const device = JSON.parse(fs.readFileSync(file, 'utf8'));
if (device.offline) fail('ssh: connect to host ' + host + ' port 22: Operation timed out');
if (options.BatchMode !== 'yes' || options.IdentitiesOnly !== 'yes' || !fs.existsSync(options.IdentityFile ?? '')) {
	fail(user + '@' + host + ': Permission denied (publickey).');
}
const home = path.join(world, 'devices', host);
const env = {HOME: home, SHELL: path.join(world, 'login-shell'), USER: user, LOGNAME: user, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'};
// A connection that drops, or times out, while the command runs there: it runs to its end all the same, but
// nothing it prints on its standard output comes back, and ssh ends with an error of its own.
const lost = device.dropped || device.timedOut;
const ran = spawn('/bin/sh', ['-c', command], {cwd: home, env, stdio: lost ? ['inherit', 'ignore', 'inherit'] : 'inherit'});
if (device.dropped) ran.on('exit', () => fail('Connection to ' + host + ' closed by remote host.'));
if (device.timedOut) ran.on('exit', () => fail('packet_write_wait: Connection to ' + host + ' port 22: Operation timed out'));
ran.on('exit', (code) => process.exit(code ?? 255));
// As OpenSSH's client does once its session runs: SIGTERM ends it with 255, and the command goes on there.
process.on('SIGTERM', () => process.exit(255));
`;

// The device account's login shell: reads ~/.profile, as a login shell would, then runs the -c script.
const LOGIN_SHELL = `#!/bin/sh
[ -f "$HOME/.profile" ] && . "$HOME/.profile"
while [ $# -gt 1 ]; do shift; done
[ "$1" = -l ] && exit 0
exec /bin/sh -c "$1"
`;

// Claude Code as far as SoloCrew uses it there. Signed in while the config has a .credentials.json, as
// an SSH session's sign-in leaves it; the plugin's install is recorded per folder, and counted in its
// state file, as another session's change would be; as an agent, it writes down how it was started and
// stays up. plugins/test-listed.json adds copies it lists, wherever they are. Turning the plugin on also
// turns on every copy listed (plugins/test-enabled), as it does in a repository, where claude keeps it on
// in the checkout's local settings, read in every folder of it.
const FAKE_CLAUDE = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
// claude mcp, for connectors: the fake the connector tests share, which records its runs in the config.
if (args[0] === 'mcp') {
	require(${JSON.stringify(path.join(__dirname, '__fixtures__', 'fake-claude-mcp.cjs'))})(args);
	return;
}
const home = process.env.HOME;
const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude');
const plugins = path.join(config, 'plugins');
const installs = path.join(plugins, 'test-installs.json');
const read = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);
const command = args.join(' ');
const here = fs.realpathSync(process.cwd()).normalize('NFC');
if (args.includes('--channels')) {
	fs.appendFileSync(path.join(home, 'claude-runs.jsonl'), JSON.stringify({
		args,
		cwd: here,
		env: {
			CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null,
			DISCORD_STATE_DIR: process.env.DISCORD_STATE_DIR ?? null,
			CLAUDE_CODE_EFFORT_LEVEL: process.env.CLAUDE_CODE_EFFORT_LEVEL ?? null,
			GIT_DIR: process.env.GIT_DIR ?? null,
			GIT_WORK_TREE: process.env.GIT_WORK_TREE ?? null,
			EXAMPLE_TOKEN: process.env.EXAMPLE_TOKEN ?? null,
			GONE_TOKEN: process.env.GONE_TOKEN ?? null,
			PATH: process.env.PATH,
			// Where an agent on a model provider sends its requests, and with what.
			ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL ?? null,
			ANTHROPIC_AUTH_TOKEN: process.env.ANTHROPIC_AUTH_TOKEN ?? null,
			ANTHROPIC_DEFAULT_OPUS_MODEL: process.env.ANTHROPIC_DEFAULT_OPUS_MODEL ?? null,
			CLAUDE_CODE_MAX_CONTEXT_TOKENS: process.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS ?? null,
		},
	}) + '\n');
	// A line of the window's that looks like one of the scripts' own.
	process.stdout.write('@@solocrew:panes\nready\n');
	setInterval(() => undefined, 1000);
	return;
}
if (command === 'auth status') {
	const signedIn = fs.existsSync(path.join(config, '.credentials.json'));
	fs.mkdirSync(config, {recursive: true});
	process.stdout.write(JSON.stringify(signedIn ? {loggedIn: true, subscriptionType: 'max'} : {loggedIn: false}, null, 2));
} else if (command === 'plugin marketplace list --json') {
	const known = fs.existsSync(path.join(plugins, 'test-marketplace'));
	process.stdout.write(JSON.stringify(known ? [{name: 'claude-plugins-official', source: 'github'}] : [], null, 2));
} else if (command === 'plugin marketplace add anthropics/claude-plugins-official') {
	fs.mkdirSync(plugins, {recursive: true});
	fs.writeFileSync(path.join(plugins, 'test-marketplace'), '');
} else if (command === 'plugin install discord@claude-plugins-official --scope local') {
	if (!fs.existsSync(path.join(plugins, 'test-marketplace'))) {
		process.stderr.write('Plugin not found in any marketplace\n');
		process.exit(1);
	}
	const copy = path.join(plugins, 'cache', 'claude-plugins-official', 'discord', '0.0.6');
	fs.mkdirSync(copy, {recursive: true});
	if (!fs.existsSync(path.join(copy, 'server.ts'))) {
		fs.copyFileSync(process.env.TEST_PLUGIN_SOURCE ?? path.join(home, 'plugin-source.ts'), path.join(copy, 'server.ts'));
		fs.chmodSync(path.join(copy, 'server.ts'), 0o644);
	}
	fs.writeFileSync(installs, JSON.stringify([...read(installs, []), {projectPath: here, enabled: true}]));
	const state = path.join(process.env.CLAUDE_CONFIG_DIR ? config : home, '.claude.json');
	const data = read(state, {});
	fs.writeFileSync(state, JSON.stringify({...data, pluginInstalls: (data.pluginInstalls ?? 0) + 1}));
} else if (command === 'plugin enable discord@claude-plugins-official --scope local') {
	fs.writeFileSync(installs, JSON.stringify(read(installs, []).map((entry) => (entry.projectPath === here ? {...entry, enabled: true} : entry))));
	fs.mkdirSync(plugins, {recursive: true});
	fs.writeFileSync(path.join(plugins, 'test-enabled'), '');
} else if (command === 'plugin list --json') {
	const copy = path.join(plugins, 'cache', 'claude-plugins-official', 'discord', '0.0.6');
	const enabled = fs.existsSync(path.join(plugins, 'test-enabled'));
	const entries = [...read(installs, []), ...read(path.join(plugins, 'test-listed.json'), [])].map((entry) => ({
		id: 'discord@claude-plugins-official',
		version: '0.0.6',
		scope: 'local',
		installPath: copy,
		...entry,
		...(enabled && {enabled: true}),
	}));
	process.stdout.write(JSON.stringify(entries, null, 2));
} else {
	process.stderr.write('fake claude: ' + command + '\n');
	process.exit(2);
}
`;

// The tools that install Homebrew there, each a node program in the test's world logging its call to
// tools.jsonl: never the password, only whether a variable of its environment holds it, as told by the
// password's SHA-256. Flag files in the device's home (.test-<flag>) make the account no administrator or
// one dseditgroup can't look up, sudo hold a cached credential or refuse the account before or after
// asking, or the installer wait for .test-go, print the password it was given or fail.
const TOOL_LOG = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync, spawnSync} = require('node:child_process');
const flag = (name) => fs.existsSync(path.join(process.env.HOME, '.test-' + name));
// Whether the device's lock on installing Homebrew or tmux is held, by the script that ran this.
const lockHeld = () => spawnSync('/usr/bin/lockf', ['-k', '-s', '-t', '0', path.join(process.env.HOME, '.solocrew', '.homebrew-lock'), '/usr/bin/true']).status === 75;
const expected = fs.readFileSync(path.join(__dirname, 'device-password.sha256'), 'utf8');
const isPassword = (text) => crypto.createHash('sha256').update(text).digest('hex') === expected;
const call = {
	args: process.argv.slice(2),
	askpass: process.env.SUDO_ASKPASS ?? null,
	passwordInEnvironment: Object.values(process.env).some(isPassword),
};
const logged = (tool, code) => {
	fs.appendFileSync(path.join(__dirname, 'tools.jsonl'), JSON.stringify({tool, ...call}) + '\n');
	process.exit(code);
};
`;

// sudo as far as the script and the installer use it: -k alone forgets; -A asks the askpass helper, up to
// three times as sudo's passwd_tries, stopping once it gives no answer, and checks the answer against the
// password's SHA-256, then says how many wrong ones it got, as sudo does; then runs the command, if any.
// With .test-sudo-cached, a credential sudo cached earlier answers instead, unless -k says to ignore it. It
// notes the helper's mode, its folder's, whether the helper's text holds the answer, and whether any
// process's arguments do right then.
const FAKE_SUDO = String.raw`${TOOL_LOG}
if (call.args[0] === '-k' && call.args.length === 1) logged('sudo', 0);
if (call.args[0] !== '-A' || call.askpass === null) logged('sudo', 1);
if (flag('sudo-refuses')) {
	process.stderr.write('Sorry, user someone may not run sudo on studio.\n');
	logged('sudo', 1);
}
let right = flag('sudo-cached') && !call.args.includes('-k');
call.prompts = 0;
while (!right && call.prompts < 3) {
	let answer = '';
	try {
		answer = execFileSync(call.askpass, ['Password:'], {encoding: 'utf8'}).replace(/\n$/, '');
	} catch {}
	if (answer === '') break;
	call.prompts += 1;
	const mode = (file) => (fs.statSync(file).mode & 0o777).toString(8);
	call.helper = {mode: mode(call.askpass), folder: mode(path.dirname(call.askpass)), holdsPassword: fs.readFileSync(call.askpass, 'utf8').includes(answer)};
	call.passwordInArguments = execFileSync('/bin/ps', ['-A', '-ww', '-o', 'args='], {encoding: 'utf8'}).includes(answer);
	right = isPassword(answer);
	if (!right) process.stderr.write('Sorry, try again.\n');
}
if (!right) {
	const wrong = call.prompts;
	process.stderr.write(wrong === 0 ? 'sudo: no password was provided\n' : 'sudo: ' + wrong + ' incorrect password attempt' + (wrong === 1 ? '' : 's') + '\n');
	logged('sudo', 1);
}
// The account isn't allowed by sudoers: sudo asks for the password first.
if (flag('sudo-denies-after-asking')) {
	process.stderr.write('Sorry, user someone may not run sudo on studio.\n');
	logged('sudo', 1);
}
const command = call.args.slice(1).filter((arg) => arg !== '-v' && arg !== '-k');
if (command.length > 0) execFileSync(command[0], command.slice(1), {stdio: 'inherit'});
logged('sudo', 0);
`;

// dseditgroup -o checkmember: 0 for a member, 67 for an account that isn't one, 64 when it can't look the
// account up.
const FAKE_DSEDITGROUP = `${TOOL_LOG}
if (flag('no-record')) {
	process.stdout.write('Unable to find the user record\\n');
	logged('dseditgroup', 64);
}
logged('dseditgroup', flag('not-admin') ? 67 : 0);
`;

// pmset as far as SoloCrew uses it there: -g custom prints the device's .test-pmset, as pmset prints its
// custom settings, and -c sleep 0 sets their AC Power part's sleep to 0, as it would as root.
const FAKE_PMSET = String.raw`${TOOL_LOG}
const file = path.join(process.env.HOME, '.test-pmset');
const asked = call.args.join(' ');
if (asked === '-g custom') {
	if (!fs.existsSync(file)) logged('pmset', 1);
	process.stdout.write(fs.readFileSync(file, 'utf8'));
	logged('pmset', 0);
}
if (asked !== '-c sleep 0' || !fs.existsSync(file)) logged('pmset', 1);
const [battery, ac = ''] = fs.readFileSync(file, 'utf8').split('AC Power:');
fs.writeFileSync(file, battery + 'AC Power:' + ac.replace(/^( sleep +)\d+/m, (_, lead) => lead + '0'));
logged('pmset', 0);
`;

// Homebrew's installer: like the real one, it stops in a shell that exports POSIXLY_CORRECT, and runs
// sudo -A for what needs an administrator; then brew in the device's homebrew/bin, the brew folder the
// tests' setting names.
const FAKE_HOMEBREW_INSTALLER = String.raw`${TOOL_LOG}
call.noninteractive = process.env.NONINTERACTIVE ?? null;
call.locked = lockHeld();
if ('POSIXLY_CORRECT' in process.env) {
	process.stderr.write('Bash must not run in POSIX mode. Please unset POSIXLY_CORRECT and try again.\n');
	logged('installer', 1);
}
execFileSync(path.join(__dirname, 'sudo'), ['-A', '/usr/bin/true'], {stdio: 'inherit'});
for (let waited = 0; flag('waits') && !flag('go') && waited < 300; waited += 1) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}
if (flag('echoes')) {
	process.stderr.write('The password: ' + process.env.SOLOCREW_SUDO_PASSWORD + '\n');
	const folder = path.dirname(process.env.SUDO_ASKPASS);
	call.passwordInFolder = fs.readdirSync(folder).some((file) => fs.readFileSync(path.join(folder, file), 'utf8').includes(process.env.SOLOCREW_SUDO_PASSWORD));
}
if (flag('fails')) {
	process.stderr.write('==> Installing Command Line Tools for Xcode\nFailed during: /usr/bin/sudo -A /usr/sbin/softwareupdate -i Command Line Tools for Xcode\n');
	// Its last line, too: the password's end space is the output's.
	if (flag('echoes')) process.stderr.write(process.env.SOLOCREW_SUDO_PASSWORD);
	logged('installer', 1);
}
const bin = path.join(process.env.HOME, 'homebrew', 'bin');
fs.mkdirSync(bin, {recursive: true});
fs.writeFileSync(path.join(bin, 'brew'), '#!/bin/sh\nexec ' + JSON.stringify(process.execPath) + ' ' + JSON.stringify(path.join(__dirname, 'brew.cjs')) + ' "$0" "$@"\n', {mode: 0o755});
logged('installer', 0);
`;

// brew install tmux: tmux beside brew, as Homebrew links it.
const fakeBrew = (tmux: string) => `${TOOL_LOG}
const brew = call.args.shift();
call.locked = lockHeld();
if (call.args.join(' ') !== 'install tmux') logged('brew', 1);
const link = path.join(path.dirname(brew), 'tmux');
if (!fs.existsSync(link)) fs.symlinkSync(${JSON.stringify(tmux)}, link);
logged('brew', 0);
`;

const deviceHome = (address = STUDIO) => path.join(world, 'devices', address);
const deviceBin = (address = STUDIO) => path.join(deviceHome(address), 'test-bin');

function executable(file: string, contents: string): void {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, contents);
	chmodSync(file, 0o755);
}

/** A program on the device's login PATH, here a node script. */
function nodeProgram(file: string, script: string): void {
	const source = `${file}.cjs`;
	writeFileSync(source, script);
	executable(file, `#!/bin/sh\nexec '${process.execPath}' '${source}' "$@"\n`);
}

interface DeviceWith {
	readonly claude?: boolean;
	readonly tmux?: boolean;
	readonly brew?: boolean;
	/** Homebrew's git, which notes each run in the device's git-runs. */
	readonly git?: boolean;
	readonly offline?: boolean;
	/** Its connection drops while the command runs: the command does its work there, but its answer is lost. */
	readonly dropped?: boolean;
	/** As `dropped`, but the connection times out after the login, as ssh says once it can't send any more. */
	readonly timedOut?: boolean;
}

/** git in a device's PATH, as Homebrew links it: this Mac's own, noting each run. */
const deviceGit = (address = STUDIO) =>
	`#!/bin/sh\necho "$*" >> '${deviceHome(address)}/git-runs'\nexec '${GIT ?? '/usr/bin/false'}' "$@"\n`;

/** A paired Mac with a fresh home folder: its login PATH has what `tools` asks for, nothing else. */
function setDevice(tools: DeviceWith = {}, address = STUDIO): SoloCrewDeviceRecord {
	const home = deviceHome(address);
	rmSync(home, {recursive: true, force: true});
	mkdirSync(deviceBin(address), {recursive: true});
	writeFileSync(
		path.join(world, 'devices', `${address}.json`),
		JSON.stringify({
			offline: tools.offline === true,
			dropped: tools.dropped === true,
			timedOut: tools.timedOut === true,
		}),
	);
	writeFileSync(
		path.join(home, '.profile'),
		`PATH='${deviceBin(address)}':/usr/bin:/bin:/usr/sbin:/sbin; export PATH\n`,
	);
	writeFileSync(path.join(home, 'plugin-source.ts'), PLUGIN_SOURCE);
	if (tools.claude !== false) {
		const claude = path.join(deviceBin(address), 'claude');
		nodeProgram(claude, FAKE_CLAUDE);
		// Claude Code leaves its standard output non-blocking when it ends. node sets it back as it exits,
		// so the fake's wrapper does it after node; an agent's window runs node itself, as it did.
		executable(
			claude,
			[
				'#!/bin/sh',
				`case " $* " in *" --channels "*) exec '${process.execPath}' '${claude}.cjs' "$@" ;; esac`,
				`'${process.execPath}' '${claude}.cjs' "$@"; r=$?`,
				`/usr/bin/perl -MFcntl -e 'fcntl(STDOUT, F_SETFL, fcntl(STDOUT, F_GETFL, 0) | O_NONBLOCK)'`,
				'exit $r',
				'',
			].join('\n'),
		);
	}
	if (tools.tmux !== false && TMUX !== undefined) symlinkSync(TMUX, path.join(deviceBin(address), 'tmux'));
	if (tools.git === true) executable(path.join(deviceBin(address), 'git'), deviceGit(address));
	if (tools.brew === true) {
		// Homebrew's tmux and git installs: this Mac's own tmux, linked into the login PATH, and its git.
		const bin = deviceBin(address);
		executable(
			path.join(bin, 'brew'),
			`#!/bin/sh\ncase "$1 $2" in\n"install tmux") ln -s '${TMUX ?? '/usr/bin/true'}' '${bin}/tmux' ;;\n"install git") cp '${bin}/.git-to-install' '${bin}/git' ;;\n*) exit 1 ;;\nesac\n`,
		);
		executable(path.join(bin, '.git-to-install'), deviceGit(address));
	}
	const device: SoloCrewDeviceRecord = {
		id: randomUUID(),
		name: 'studio',
		address,
		user: USER,
		hostKey: `SHA256:${'A'.repeat(43)}`,
		pairedAt: new Date().toISOString(),
	};
	// The device's key pair, which ssh is pointed at.
	const key = deviceKey(paths, device.id);
	mkdirSync(path.dirname(key), {recursive: true});
	writeFileSync(key, 'fake private key\n', {mode: 0o600});
	writeFileSync(`${key}.pub`, 'ssh-ed25519 AAAA solocrew@this-mac\n');
	return device;
}

/** A Claude config folder on the device, signed in as an SSH session's sign-in leaves one. */
function signedIn(config: string): string {
	mkdirSync(config, {recursive: true});
	writeFileSync(path.join(config, '.credentials.json'), '{"claudeAiOauth":{}}', {mode: 0o600});
	return config;
}

function tmux(...args: Array<string>): string {
	return execFileSync(TMUX as string, ['-u', '-L', SOCKET, ...args], {encoding: 'utf8'});
}

/** A JSON-lines log in the test's world, one record per line; none before the first. */
function jsonLines<T>(name: string): Array<T> {
	const log = path.join(world, name);
	return existsSync(log)
		? readFileSync(log, 'utf8')
				.trim()
				.split('\n')
				.map((line) => JSON.parse(line))
		: [];
}

const sshCalls = () =>
	jsonLines<{host: string; command: string; argv: Array<string>; passwordInEnvironment: boolean}>('ssh.jsonl');

/** How the fake claude on the device was started, once it has been. */
async function claudeRuns(count = 1): Promise<Array<{args: Array<string>; cwd: string; env: Record<string, string>}>> {
	const log = path.join(deviceHome(), 'claude-runs.jsonl');
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const runs = existsSync(log)
			? readFileSync(log, 'utf8')
					.trim()
					.split('\n')
					.map((line) => JSON.parse(line))
			: [];
		if (runs.length >= count) return runs;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`claude ran fewer than ${count} times on the device`);
}

/** The words a shell reads `command` as: its program first. */
function terminalWords(command: string): Array<string> {
	const printed = spawnSync('/bin/zsh', ['-c', `printf '%s\\0' ${command}`], {encoding: 'utf8'});
	return printed.stdout.split('\0').slice(0, -1);
}

const after = (args: ReadonlyArray<string>, flag: string) =>
	args.flatMap((arg, index) => (args[index - 1] === flag ? [arg] : []));

const call = (channel: string, value?: unknown, other?: unknown, third?: unknown) => {
	const handler = fake.handlers.get(channel);
	if (handler === undefined) throw new Error(`No handler for ${channel}`);
	return handler({}, value, other, third);
};

const platform = Object.getOwnPropertyDescriptor(process, 'platform');

beforeAll(async () => {
	mkdirSync(path.join(world, 'devices'), {recursive: true});
	writeFileSync(path.join(world, 'ssh.cjs'), FAKE_SSH);
	executable(path.join(world, 'ssh'), `#!/bin/sh\nexec '${process.execPath}' '${world}/ssh.cjs' '${world}' "$@"\n`);
	fake.tools.ssh = path.join(world, 'ssh');
	// Tailscale's CLI: the status in tailscale.json, or, without it, Tailscale not running, as its CLI says it.
	executable(
		path.join(world, 'tailscale'),
		`#!/bin/sh\n[ -f '${world}/tailscale.json' ] || { echo 'failed to connect to local Tailscale service; is Tailscale running?' >&2; exit 1; }\nexec /bin/cat '${world}/tailscale.json'\n`,
	);
	fake.tools.tailscale = async () => [path.join(world, 'tailscale')];
	// What the device says of its sleep, its login after a restart and FileVault: files in its home, if any.
	nodeProgram(path.join(world, 'pmset'), FAKE_PMSET);
	executable(
		path.join(world, 'defaults'),
		`#!/bin/sh\n[ "$*" = 'read /Library/Preferences/com.apple.loginwindow autoLoginUser' ] || exit 2\n[ -f "$HOME/.test-loginwindow-unreadable" ] && { echo "Domain /Library/Preferences/com.apple.loginwindow does not exist" >&2; exit 1; }\n[ -f "$HOME/.test-auto-login" ] || { echo "Error: Could not find key 'autoLoginUser' in domain 'com.apple.loginwindow'." >&2; exit 1; }\nexec /bin/cat "$HOME/.test-auto-login"\n`,
	);
	executable(
		path.join(world, 'fdesetup'),
		'#!/bin/sh\n[ "$*" = status ] && [ -f "$HOME/.test-filevault" ] || exit 1\nexec /bin/cat "$HOME/.test-filevault"\n',
	);
	executable(path.join(world, 'login-shell'), LOGIN_SHELL);
	// xcode-select on a Mac without the Command Line Tools.
	executable(
		path.join(world, 'xcode-select'),
		'#!/bin/sh\necho "xcode-select: error: unable to get active developer directory" >&2\nexit 2\n',
	);
	// Anthropic's installer, as far as the test goes: Claude Code in ~/.local/bin, where it puts it.
	executable(
		path.join(world, 'install-claude.sh'),
		`#!/bin/sh\nmkdir -p "$HOME/.local/bin"\necho "Installing Claude Code native build latest..."\nnode='${process.execPath}'\nprintf '#!/bin/sh\\nexec %s %s "$@"\\n' "'$node'" "'${world}/claude-installed.cjs'" > "$HOME/.local/bin/claude"\nchmod 755 "$HOME/.local/bin/claude"\n`,
	);
	writeFileSync(path.join(world, 'claude-installed.cjs'), FAKE_CLAUDE);
	// sudo, dseditgroup, Homebrew's installer and brew there, and the password that device's sudo takes.
	nodeProgram(path.join(world, 'sudo'), FAKE_SUDO);
	nodeProgram(path.join(world, 'dseditgroup'), FAKE_DSEDITGROUP);
	writeFileSync(path.join(world, 'homebrew-installer.cjs'), FAKE_HOMEBREW_INSTALLER);
	writeFileSync(
		path.join(world, 'install-homebrew.sh'),
		`#!/bin/bash\nexec '${process.execPath}' '${world}/homebrew-installer.cjs' "$@"\n`,
	);
	writeFileSync(path.join(world, 'brew.cjs'), fakeBrew(TMUX ?? '/usr/bin/true'));
	writeFileSync(path.join(world, 'device-password.sha256'), createHash('sha256').update(DEVICE_PASSWORD).digest('hex'));
	// Bun's release archives, one bun each that runs.
	for (const build of ['bun-darwin-aarch64', 'bun-darwin-x64']) {
		const folder = path.join(world, 'bun-build', build);
		executable(path.join(folder, 'bun'), '#!/bin/sh\necho 1.4.5\n');
		mkdirSync(path.join(world, 'bun-releases'), {recursive: true});
		execFileSync('/usr/bin/zip', ['-qr', path.join(world, 'bun-releases', `${build}.zip`), build], {
			cwd: path.join(world, 'bun-build'),
		});
	}
	Object.defineProperty(process, 'platform', {value: 'darwin'});
	const {registerSoloCrewHandlers} = await import('@electron/main/SoloCrewIpc');
	registerSoloCrewHandlers();
});

afterAll(() => {
	if (TMUX !== undefined) spawnSync(TMUX, ['-L', SOCKET, 'kill-server']);
	if (platform) Object.defineProperty(process, 'platform', platform);
	process.env.HOME = realHome;
	delete process.env.SOLOCREW_HOME;
	delete process.env.SOLOCREW_TMUX_SOCKET;
	delete process.env.SOLOCREW_TMUX_SESSION;
	rmSync(root, {recursive: true, force: true});
});

beforeEach(() => {
	rmSync(path.join(world, 'ssh.jsonl'), {force: true});
	writeFileSync(path.join(world, 'tailscale.json'), JSON.stringify(TAILSCALE_STATUS));
	rmSync(paths.home, {recursive: true, force: true});
	if (TMUX !== undefined) spawnSync(TMUX, ['-L', SOCKET, 'kill-server']);
});

describe.skipIf(!MAC)('values reach a device as they are', () => {
	it('quotes each value for /bin/sh, so nothing in it is read as shell', () => {
		const values = [
			ODD,
			"it's",
			'',
			'\'"\\$`!*;|&<>(){}[]~#%',
			'two\nlines',
			' leading and trailing ',
			'-n',
			'ends with;',
			'Cafe\u0301 décomposé'.normalize('NFD'),
		];
		const printed = spawnSync('/bin/sh', ['-s'], {input: deviceScript('printf "%s\\0" "$@"; finish', values)});
		expect(printed.stdout.toString().split('\0').slice(0, values.length)).toEqual(values);
	});

	const shells = ['/bin/sh', '/bin/bash', '/bin/zsh', '/bin/dash', '/bin/ksh', '/bin/csh', '/bin/tcsh'].filter(
		(shell) => existsSync(shell),
	);
	it('runs the whole script as one block with nothing on standard input, so no command takes the rest', () => {
		// A command that reads standard input in the body gets nothing, not the script's next line.
		const script = `${deviceScript('if read -r line; then printf "took:%s" "$line"; else printf nothing; fi', [])}printf ,after\n`;
		const ran = spawnSync('/bin/sh', ['-s'], {input: script});
		expect([ran.stdout.toString(), ran.stderr.toString(), ran.status]).toEqual(['nothing,after', '', 0]);
	});

	it('with its input kept, leaves what comes after the script to the one reader the body gives it', () => {
		// As a connector's sign-in reads it: one program to its end, its other commands given /dev/null.
		const home = mkdtempSync(path.join(root, 'kept-'));
		const body = '{ read -r nothing; } </dev/null; sed -n "1s/^/took:/p"';
		const ran = spawnSync('/bin/sh', ['-s'], {
			input: `${deviceScript(body, [], true)}first line\ntouch "$HOME/pwned"\n`,
			env: {HOME: home, PATH: '/usr/bin:/bin'},
		});
		expect(ran.stdout.toString()).toContain('took:first line');
		expect(existsSync(path.join(home, 'pwned'))).toBe(false);
	});

	it('keeps the window change in single quotes for the login script', () => {
		expect(WINDOWS).not.toContain("'");
	});

	it.each(shells)('%s, as the login shell, only ever reads the fixed line', (shell) => {
		const home = mkdtempSync(path.join(root, 'shell-'));
		const ran = spawnSync(shell, ['-c', DEVICE_SHELL], {
			input: deviceScript('printf "%s\\0" "$HOME" "$1" "$2"; finish', [ODD, '$(touch pwned)']),
			env: {HOME: home, SHELL: shell, USER: USER, LOGNAME: USER, PATH: '/usr/bin:/bin'},
		});
		expect(ran.stdout.toString().split('\0').slice(0, 3)).toEqual([home, ODD, '$(touch pwned)']);
		expect(existsSync(path.join(home, 'pwned'))).toBe(false);
	});
});

describe.skipIf(!MAC)('reading a device for the form', () => {
	it('offers its SoloCrew folder’s own config before it exists, ~/.claude, the others in harness/claude and its agents’', async () => {
		const device = setDevice();
		const home = deviceHome();
		mkdirSync(path.join(home, '.claude'));
		mkdirSync(path.join(home, 'SoloCrew', 'harness', 'claude', 'work and play'), {recursive: true});
		const recorded = path.join(home, 'Configs', ODD);
		await expect(deviceClaudeConfigs(fake.tools, paths, device, [recorded])).resolves.toEqual([
			path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'),
			path.join(home, '.claude'),
			path.join(home, 'SoloCrew', 'harness', 'claude', 'work and play'),
			recorded,
		]);
	});

	it('checks a config there: tools, sign-in, plan and plugin, with a sign-in command for this Mac’s Terminal', async () => {
		const device = setDevice();
		const config = path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', 'steward');
		const fresh = await checkOnDevice(fake.tools, paths, device, config, [], SETTING);
		expect(fresh).toMatchObject({missing: TMUX === undefined ? ['tmux'] : [], loggedIn: false, homebrew: false});
		expect(existsSync(config)).toBe(false);
		// ssh with the app's own options and a terminal, then claude auth login under that config there,
		// each word as the device's login shell reads it.
		const words = terminalWords(fresh.loginCommand);
		expect(words.slice(0, 4)).toEqual([fake.tools.ssh, '-t', '-F', '/dev/null']);
		expect(words).toContain('BatchMode=yes');
		expect(words.slice(-4, -1)).toEqual([USER, '--', STUDIO]);
		expect(terminalWords(words.at(-1) ?? '')).toEqual([
			'/usr/bin/env',
			`CLAUDE_CONFIG_DIR=${config}`,
			`${deviceBin()}/claude`,
			'auth',
			'login',
		]);
		signedIn(config);
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({
			loggedIn: true,
			subscription: 'max',
			pluginInstalled: false,
		});
	});

	it('says what is missing there, and whether Homebrew is', async () => {
		const config = signedIn(path.join(deviceHome(), '.claude'));
		let device = setDevice({claude: false, tmux: false});
		signedIn(config);
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({
			missing: ['tmux', 'claude'],
			loggedIn: null,
			homebrew: false,
		});
		device = setDevice({tmux: false, brew: true});
		signedIn(config);
		const checked = await checkOnDevice(fake.tools, paths, device, config, [], SETTING);
		expect(checked).toMatchObject({missing: ['tmux'], homebrew: true});
		// ~/.claude signs in with CLAUDE_CONFIG_DIR unset, whatever the account's shell files set.
		const login = terminalWords(terminalWords(checked.loginCommand).at(-1) ?? '');
		expect(login.slice(0, 3)).toEqual(['/usr/bin/env', '-u', 'CLAUDE_CONFIG_DIR']);
	});

	it('refuses a config the device doesn’t offer, and says when the device can’t be reached', async () => {
		const device = setDevice();
		const elsewhere = path.join(deviceHome(), 'Elsewhere');
		mkdirSync(elsewhere);
		await expect(checkOnDevice(fake.tools, paths, device, elsewhere, [], SETTING)).rejects.toThrow(
			'Unknown Claude config',
		);
		await expect(checkOnDevice(fake.tools, paths, device, elsewhere, [elsewhere], SETTING)).resolves.toMatchObject({
			loggedIn: false,
		});
		// Out of reach, it says why as Tailscale here sees it, for the window to say in its own words.
		const offline = setDevice({offline: true});
		const failed = await checkOnDevice(fake.tools, paths, offline, elsewhere, [], SETTING).catch((error) => error);
		expect(outOfReachOf(failed)).toEqual({reach: 'offline', lastSeen: LAST_SEEN});
		expect(String(failed)).not.toContain('Operation timed out');
		rmSync(path.join(world, 'tailscale.json'));
		const off = await checkOnDevice(fake.tools, paths, offline, elsewhere, [], SETTING).catch((error) => error);
		expect(outOfReachOf(off)).toEqual({reach: 'tailscale-off', lastSeen: null});
		// Any other failure of ssh's keeps its reason: here the key it signs in with is gone.
		const keyless = setDevice();
		rmSync(deviceKey(paths, keyless.id));
		await expect(checkOnDevice(fake.tools, paths, keyless, elsewhere, [], SETTING)).rejects.toThrow(
			/^Couldn’t reach studio: someone@studio\.tailnet\.example: Permission denied \(publickey\)\.$/,
		);
	});

	it('says whether LM Studio is there, never running it, and which managed settings there keep channels off', async () => {
		const device = setDevice();
		const config = path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', 'steward');
		const managed = SETTING.managedSettings;
		const dropIns = path.join(path.dirname(managed), 'managed-settings.d');
		const check = () => checkOnDevice(fake.tools, paths, device, config, [], SETTING);
		try {
			await expect(check()).resolves.toMatchObject({lmStudio: false, providerChannelsBlockedBy: null});
			// It would leave a mark, were it run.
			executable(path.join(deviceHome(), '.lmstudio', 'bin', 'lms'), `#!/bin/sh\ntouch '${deviceHome()}/lms-ran'\n`);
			mkdirSync(dropIns, {recursive: true});
			// Empty, and the last line of what the device says of them: it counts as {}, which leaves channels off.
			writeFileSync(managed, '');
			await expect(check()).resolves.toMatchObject({lmStudio: true, providerChannelsBlockedBy: managed});
			expect(existsSync(path.join(deviceHome(), 'lms-ran'))).toBe(false);
			// Merged as Claude Code merges them: the file, then each *.json beside it in name order, hidden ones left out.
			writeFileSync(managed, JSON.stringify({env: {}}));
			writeFileSync(path.join(dropIns, '10-on.json'), JSON.stringify({channelsEnabled: true}));
			writeFileSync(path.join(dropIns, '.20-off.json'), JSON.stringify({channelsEnabled: false}));
			writeFileSync(path.join(dropIns, '20-notes.txt'), JSON.stringify({channelsEnabled: false}));
			await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: null});
			const later = path.join(dropIns, `30-${ODD}.json`);
			writeFileSync(later, JSON.stringify({channelsEnabled: false}));
			await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: later});
			rmSync(later);
			if (!AS_ROOT) {
				// One that can't be read keeps them off and is named; so is a folder that can't be listed.
				const secret = path.join(dropIns, '40-secret.json');
				writeFileSync(secret, '{}', {mode: 0o000});
				await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: secret});
				rmSync(secret);
				chmodSync(dropIns, 0o000);
				try {
					await expect(check()).resolves.toMatchObject({providerChannelsBlockedBy: dropIns});
				} finally {
					chmodSync(dropIns, 0o755);
				}
			}
		} finally {
			rmSync(path.dirname(managed), {recursive: true, force: true});
		}
	});

	it('lists the models LM Studio has there in a script of its own, which a slow lms never holds up', async () => {
		const device = setDevice();
		await expect(lmStudioModelsOnDevice(fake.tools, paths, device)).resolves.toEqual({
			installed: false,
			models: [],
			reason: null,
		});
		const lms = path.join(deviceHome(), '.lmstudio', 'bin', 'lms');
		writeFileSync(
			path.join(deviceHome(), 'ls.json'),
			JSON.stringify([
				{type: 'llm', modelKey: 'qwen/qwen3-coder-30b', displayName: 'Qwen3 Coder 30B', deviceIdentifier: null},
				{type: 'llm', modelKey: 'openai/gpt-oss-120b', displayName: 'GPT OSS 120B', deviceIdentifier: 'elsewhere'},
			]),
		);
		executable(lms, `#!/bin/sh\n[ "$*" = "ls --llm --json" ] || exit 2\ncat '${deviceHome()}/ls.json'\n`);
		// Its watchdog holds nothing of the connection: an answer in time ends the call then.
		const began = Date.now();
		await expect(lmStudioModelsOnDevice(fake.tools, paths, device, 5)).resolves.toEqual({
			installed: true,
			models: [{key: 'qwen/qwen3-coder-30b', name: 'Qwen3 Coder 30B'}],
			reason: null,
		});
		expect(Date.now() - began).toBeLessThan(4000);
		executable(
			lms,
			'#!/bin/sh\necho "Connecting to LM Studio" >&2\necho "Error: LM Studio is not running" >&2\nexit 1\n',
		);
		await expect(lmStudioModelsOnDevice(fake.tools, paths, device, 5)).resolves.toEqual({
			installed: true,
			models: [],
			reason: 'Error: LM Studio is not running',
		});
		executable(lms, '#!/bin/sh\nexec sleep 30\n');
		const slow = Date.now();
		await expect(lmStudioModelsOnDevice(fake.tools, paths, device, 1)).resolves.toEqual({
			installed: true,
			models: [],
			reason: 'LM Studio didn’t list its models in time',
		});
		expect(Date.now() - slow).toBeLessThan(8000);
	});

	it('says why a call its time limit ended, or whose name doesn’t resolve, got no answer only when Tailscale explains it', async () => {
		const device = setDevice();
		const failed = (outOfReach: SoloCrewOutOfReach | null, reason = NO_ANSWER) => ({
			ok: false,
			unreachable: true,
			problem: 'offline',
			outOfReach,
			reason,
		});
		// The login gets through, then this Mac's own time limit for the call ends it.
		const ask = () => askDevice(fake.tools, paths, device, 'sleep 5', [], 300);
		// Tailscale lists the device offline since a time: that is why.
		await expect(ask()).resolves.toEqual(failed({reach: 'offline', lastSeen: LAST_SEEN}));
		// Listed online, it says no more than that no answer came in time.
		const online = {...TAILSCALE_STATUS.Peer.a, Online: true, LastSeen: undefined};
		writeFileSync(path.join(world, 'tailscale.json'), JSON.stringify({...TAILSCALE_STATUS, Peer: {a: online}}));
		await expect(ask()).resolves.toEqual(failed(null));
		rmSync(path.join(world, 'tailscale.json'));
		await expect(ask()).resolves.toEqual(failed({reach: 'tailscale-off', lastSeen: null}));
		// With Tailscale connected here, a name that doesn't resolve isn't a Mac asleep: MagicDNS answers for an
		// offline one too. ssh's own reason stays; with Tailscale off here, that is why.
		rmSync(path.join(world, 'devices', `${STUDIO}.json`));
		const unresolved = `ssh: Could not resolve hostname ${STUDIO}: nodename nor servname provided, or not known`;
		await expect(ask()).resolves.toEqual(failed({reach: 'tailscale-off', lastSeen: null}, unresolved));
		writeFileSync(path.join(world, 'tailscale.json'), JSON.stringify(TAILSCALE_STATUS));
		await expect(ask()).resolves.toEqual(failed(null, unresolved));
	});

	it('lists the folders under its workspace, hidden ones left out, and makes one there', async () => {
		const device = setDevice();
		const workspace = path.join(deviceHome(), 'SoloCrew', 'workspace');
		for (const folder of ['Ledger', 'notes/Inner', '.hidden/inside', ODD])
			mkdirSync(path.join(workspace, folder), {recursive: true});
		symlinkSync(root, path.join(workspace, 'out'));
		await expect(listDeviceFolders(fake.tools, paths, device, '')).resolves.toEqual({
			root: workspace,
			folders: ['Ledger', ODD, 'notes', 'notes/Inner'].sort(),
			truncated: false,
		});
		await expect(listDeviceFolders(fake.tools, paths, device, 'INNER')).resolves.toMatchObject({
			folders: ['notes/Inner'],
		});
		await expect(createDeviceFolder(fake.tools, paths, device, 'Writer')).resolves.toEqual({
			folder: path.join(workspace, 'Writer'),
			made: [path.join(workspace, 'Writer')],
		});
		await expect(createDeviceFolder(fake.tools, paths, device, 'Writer')).resolves.toMatchObject({made: []});
		// A link out of the workspace isn’t a folder in it, and what mkdir made through it goes again.
		await expect(createDeviceFolder(fake.tools, paths, device, 'out')).rejects.toThrow('isn’t a folder inside it');
		await expect(createDeviceFolder(fake.tools, paths, device, 'out/typed/deeper')).rejects.toThrow(
			'isn’t a folder inside it',
		);
		expect(existsSync(path.join(root, 'typed'))).toBe(false);
		// Too long for the disk: mkdir -p makes the first folders and stops; they go again too.
		const long = Array.from({length: 8}, () => '寫'.repeat(80)).join('/');
		await expect(createDeviceFolder(fake.tools, paths, device, long)).rejects.toThrow();
		expect(readdirSync(workspace)).not.toContain('寫'.repeat(80));
		await expect(devicePaths(fake.tools, paths, device, path.join(workspace, 'out'), [])).resolves.toMatchObject({
			main: null,
		});
		// One the account can't list, as macOS keeps Documents from SSH sessions by default.
		const kept = path.join(deviceHome(), 'Documents');
		mkdirSync(kept);
		chmodSync(kept, 0);
		try {
			const there = await devicePaths(fake.tools, paths, device, path.join(workspace, ODD), [
				workspace,
				path.join(root, 'nowhere'),
				kept,
			]);
			expect(there.main).toBe(path.join(workspace, ODD));
			expect([...there.folders]).toEqual([workspace]);
			expect([...there.unreadable]).toEqual([kept]);
		} finally {
			chmodSync(kept, 0o755);
		}
	});
});

describe.skipIf(!MAC)('making a Claude config on a device', () => {
	const harness = () => path.join(deviceHome(), 'SoloCrew', 'harness', 'claude');
	const mode = (folder: string) => (statSync(folder).mode & 0o777).toString(8);

	it('makes harness/claude/<name> there, 0700 with its parents, and chooses it among the configs read again', async () => {
		const device = setDevice();
		const recorded = path.join(deviceHome(), 'Configs', ODD);
		const config = path.join(harness(), 'writer_2-b');
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer_2-b', [recorded])).resolves.toEqual({
			outcome: 'created',
			config,
			configs: [path.join(harness(), 'steward'), config, recorded],
		});
		for (const folder of [path.join(deviceHome(), 'SoloCrew'), path.dirname(harness()), harness(), config]) {
			expect(mode(folder)).toBe('700');
		}
		// The name went there only in the script on ssh's standard input, never in its arguments.
		expect(sshCalls()).toEqual([expect.objectContaining({command: DEVICE_SHELL})]);
		expect(JSON.stringify(sshCalls())).not.toContain('writer_2-b');
		// Chosen, it is checked there as any config: not signed in, with the command that signs it in.
		const checked = await checkOnDevice(fake.tools, paths, device, config, [], SETTING);
		expect(checked.loggedIn).toBe(false);
		expect(terminalWords(terminalWords(checked.loginCommand).at(-1) ?? '')).toContain(`CLAUDE_CONFIG_DIR=${config}`);
		// The settings API never sends such a name; the script would make it as it is, never reading it as shell.
		await expect(newDeviceConfig(fake.tools, paths, device, ODD, [])).resolves.toMatchObject({
			outcome: 'created',
			config: path.join(harness(), ODD),
		});
		expect(statSync(path.join(harness(), ODD)).isDirectory()).toBe(true);
	});

	it('chooses a folder of that name there already instead of failing, and leaves it as it is', async () => {
		const device = setDevice();
		const there = path.join(harness(), 'writer');
		mkdirSync(there, {recursive: true});
		chmodSync(there, 0o755);
		writeFileSync(path.join(there, 'settings.json'), '{}');
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [])).resolves.toMatchObject({
			outcome: 'exists',
			config: there,
		});
		expect(mode(there)).toBe('755');
		expect(readdirSync(there)).toEqual(['settings.json']);
		// On a volume that ignores case, as macOS's does by default, Writer is that folder.
		if (existsSync(path.join(harness(), 'WRITER'))) {
			await expect(newDeviceConfig(fake.tools, paths, device, 'Writer', [])).resolves.toMatchObject({
				outcome: 'exists',
				config: there,
			});
		}
	});

	it('says when the device can’t be reached, or mkdir’s error when the folder can’t be made there', async () => {
		const offline = setDevice({offline: true});
		await expect(newDeviceConfig(fake.tools, paths, offline, 'writer', [])).resolves.toEqual({
			outcome: 'unreachable',
			reason: expect.stringContaining('Operation timed out'),
		});
		const device = setDevice();
		// A file by that name: harness/claude itself is a folder, so mkdir runs, and its error is the reason.
		mkdirSync(harness(), {recursive: true});
		writeFileSync(path.join(harness(), 'writer'), '');
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [])).resolves.toEqual({
			outcome: 'failed',
			reason: `mkdir: ${path.join(harness(), 'writer')}: File exists`,
		});
		// A file at harness/claude is no folder of the SoloCrew folder's own: nothing is made through it.
		rmSync(harness(), {recursive: true});
		writeFileSync(harness(), '');
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [])).resolves.toEqual({
			outcome: 'failed',
			reason: `${harness()} isn’t a folder of the SoloCrew folder’s own`,
		});
	});

	it('refuses, before anything runs there, a name it doesn’t take and a device that isn’t paired', async () => {
		const device = setDevice();
		await writeSoloCrewConfig(paths, {workspace: root, claudeConfigs: [], sprite: null, agents: [], devices: [device]});
		const shell = ['two words', "it's", '"quoted"', '$(touch pwned)', '`touch pwned`', 'a;b', 'a/b', '..'];
		for (const name of [...shell, '', '-n', '.hidden', 'Café', 'x'.repeat(41), 'steward', 'Steward', 7, null]) {
			await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, device.id, name)).rejects.toThrow('Invalid config name');
		}
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, randomUUID(), 'writer')).rejects.toThrow('Unknown device');
		// This Mac's own is made here, in its SoloCrew folder, with nothing sent anywhere.
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'writer')).resolves.toMatchObject({
			outcome: 'created',
			config: path.join(root, 'harness', 'claude', 'writer'),
		});
		expect(sshCalls()).toEqual([]);
		expect(existsSync(path.join(deviceHome(), 'SoloCrew'))).toBe(false);
		await expect(call(SOLOCREW_CHANNELS.newDeviceConfig, device.id, 'x'.repeat(40))).resolves.toMatchObject({
			outcome: 'created',
			config: path.join(harness(), 'x'.repeat(40)),
		});
	});
});

describe.skipIf(!MAC)('installing on a device', () => {
	it('runs Anthropic’s installer there once asked, after which the check finds Claude Code', async () => {
		const device = setDevice({claude: false});
		const config = signedIn(path.join(deviceHome(), '.claude'));
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({
			missing: expect.arrayContaining(['claude']),
		});
		await expect(installOnDevice(fake.tools, paths, device, 'claude', SETTING)).resolves.toBeUndefined();
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({
			loggedIn: true,
		});
	});

	it('installs tmux with Homebrew, and without Homebrew says so', async () => {
		let device = setDevice({tmux: false, brew: true});
		const config = signedIn(path.join(deviceHome(), '.claude'));
		await expect(installOnDevice(fake.tools, paths, device, 'tmux', SETTING)).resolves.toBeUndefined();
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({missing: []});
		device = setDevice({tmux: false});
		await expect(installOnDevice(fake.tools, paths, device, 'tmux', SETTING)).rejects.toThrow(
			'Homebrew isn’t on this Mac',
		);
	});

	it('says whether git is there, apart from the tools a start waits for, and installs it with Homebrew', async () => {
		const config = path.join(deviceHome(), '.claude');
		let device = setDevice({brew: true});
		signedIn(config);
		// /usr/bin/git, there on every Mac, is never git without the Command Line Tools.
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({
			missing: TMUX === undefined ? ['tmux'] : [],
			git: false,
			homebrew: true,
		});
		await expect(installOnDevice(fake.tools, paths, device, 'git', SETTING)).resolves.toBeUndefined();
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({git: true});
		device = setDevice();
		signedIn(config);
		await expect(installOnDevice(fake.tools, paths, device, 'git', SETTING)).rejects.toThrow(
			'Homebrew isn’t on this Mac',
		);
		// Not installed, it says so even before claude is there.
		device = setDevice({claude: false, git: true});
		signedIn(config);
		await expect(checkOnDevice(fake.tools, paths, device, config, [], SETTING)).resolves.toMatchObject({
			loggedIn: null,
			git: true,
		});
	});
});

describe.skipIf(!MAC || GIT === undefined)('the SoloCrew folder’s history on a device', () => {
	const folder = () => path.join(deviceHome(), 'SoloCrew');
	const history = () => path.join(deviceHome(), '.solocrew', 'workspace.git');
	/** git on the device's history, its work tree ~/SoloCrew as its core.worktree says. */
	const git = (...args: Array<string>) =>
		execFileSync(GIT as string, ['-c', 'core.fsmonitor=false', '-C', folder(), `--git-dir=${history()}`, ...args], {
			encoding: 'utf8',
			env: gitEnvironment(),
		}).trim();
	const repository = {state: 'repository'};
	/** Whether the history there has core.fsmonitor on. */
	const fsmonitor = () =>
		spawnSync(GIT as string, [`--git-dir=${history()}`, 'config', '--get', 'core.fsmonitor'], {
			encoding: 'utf8',
			env: gitEnvironment(),
		}).stdout.trim() === 'true';
	/** The device's git, answering `version --build-options` with `built` and running this Mac's for the rest. */
	const gitAnswering = (built: string) =>
		executable(
			path.join(deviceBin(), 'git'),
			`#!/bin/sh\n[ "$1 $2" = 'version --build-options' ] && { printf '%s\\n' '${built}'; exit 0; }\nexec '${GIT}' "$@"\n`,
		);

	it('keeps it in ~/.solocrew/workspace.git: no .git in ~/SoloCrew (0700), the rules in its exclude, no commit, on main', async () => {
		const device = setDevice({git: true});
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		// Made with the device's git, the one in its PATH.
		const inits = () =>
			readFileSync(path.join(deviceHome(), 'git-runs'), 'utf8')
				.split('\n')
				.filter((line) => line.includes(' init -q '));
		expect(inits()).toHaveLength(1);
		expect(statSync(folder()).mode & 0o777).toBe(0o700);
		expect(readdirSync(folder())).toEqual([]);
		expect(
			readdirSync(path.join(deviceHome(), '.solocrew')).filter((name) => name.startsWith('.workspace-git-')),
		).toEqual([]);
		expect(readFileSync(path.join(history(), 'info', 'exclude'), 'utf8')).toBe(GIT_RULES);
		expect(git('config', '--get', 'core.worktree')).toBe(realpathSync(folder()));
		expect(git('config', '--local', '--get', 'core.untrackedCache')).toBe('true');
		expect(fsmonitor()).toBe(
			fsmonitorDaemon(execFileSync(GIT as string, ['version', '--build-options'], {encoding: 'utf8'})),
		);
		expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
		expect(spawnSync(GIT as string, [`--git-dir=${history()}`, 'rev-parse', '--verify', '-q', 'HEAD']).status).not.toBe(
			0,
		);
		// The rules work there as a .gitignore would.
		for (const file of ['harness/claude/steward/CLAUDE.md', 'harness/claude/steward/.credentials.json', '.env']) {
			mkdirSync(path.dirname(path.join(folder(), file)), {recursive: true});
			writeFileSync(path.join(folder(), file), '');
		}
		expect(git('ls-files', '--others', '--exclude-standard')).toBe('harness/claude/steward/CLAUDE.md');
		// git in the folder finds no repository.
		const found = spawnSync(GIT as string, ['rev-parse', '--show-toplevel'], {
			cwd: path.join(folder(), 'harness'),
			encoding: 'utf8',
			env: {...gitEnvironment(), GIT_CEILING_DIRECTORIES: deviceHome()},
		});
		expect(found.status).toBe(128);
		// Asked again, it is there: left as it is.
		const config = readFileSync(path.join(history(), 'config'), 'utf8');
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		expect(readFileSync(path.join(history(), 'config'), 'utf8')).toBe(config);
		expect(inits()).toHaveLength(1);
	});

	it('says git is missing when only /usr/bin’s is there, and still makes the folder', async () => {
		const device = setDevice();
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({state: 'missing'});
		expect(readdirSync(folder())).toEqual([]);
	});

	it.skipIf(!CLT)('runs /usr/bin/git while the Command Line Tools are there', async () => {
		const device = setDevice();
		const tools = {...SETTING, xcodeSelect: '/usr/bin/xcode-select'};
		await expect(repositoryOnDevice(fake.tools, paths, device, tools)).resolves.toEqual(repository);
		expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
	});

	it('makes none for a folder with a .git of its own, nor over another folder’s, and keeps one when home is a repository', async () => {
		let device = setDevice({git: true});
		mkdirSync(folder());
		execFileSync(GIT as string, ['init', '-q', folder()], {env: gitEnvironment()});
		writeFileSync(path.join(folder(), '.git', 'info', 'exclude'), 'mine\n');
		const itself = {
			state: 'failed',
			reason: `${folder()} is a git repository itself (it has a .git), so SoloCrew can’t keep its history while that’s there`,
		};
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(itself);
		expect(readFileSync(path.join(folder(), '.git', 'info', 'exclude'), 'utf8')).toBe('mine\n');
		expect(existsSync(history())).toBe(false);
		device = setDevice({git: true});
		mkdirSync(folder());
		writeFileSync(path.join(folder(), '.git'), 'not a repository\n');
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(itself);
		expect(readFileSync(path.join(folder(), '.git'), 'utf8')).toBe('not a repository\n');
		// Another folder's history there is left as it is.
		device = setDevice({git: true});
		const elsewhere = path.join(deviceHome(), 'Elsewhere');
		mkdirSync(elsewhere);
		mkdirSync(path.dirname(history()), {recursive: true});
		execFileSync(GIT as string, [`--git-dir=${history()}`, `--work-tree=${elsewhere}`, 'init', '-q'], {
			env: gitEnvironment(),
		});
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({
			state: 'failed',
			reason: `${history()} is there, but git doesn’t read it as the history of ${folder()}`,
		});
		expect(git('config', '--get', 'core.worktree')).toBe(realpathSync(elsewhere));
		// The home folder there a repository, as some keep their settings.
		device = setDevice({git: true});
		execFileSync(GIT as string, ['init', '-q', deviceHome()], {env: gitEnvironment()});
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		expect(git('rev-parse', '--show-toplevel')).toBe(folder());
		expect(existsSync(path.join(folder(), '.git'))).toBe(false);
	});

	it('turns on fsmonitor only with a git whose daemon has its macOS fixes, as this Mac decides', async () => {
		for (const [built, on] of [
			['git version 2.39.5 (Apple Git-154) feature: fsmonitor--daemon', false],
			['git version 2.50.1 cpu: arm64', false],
			['git version 2.48.0 feature: fsmonitor--daemon', true],
			['git version 2.54.0 (Apple Git-170) feature: fsmonitor--daemon', true],
		] as const) {
			const device = setDevice({git: true});
			gitAnswering(built);
			await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
			expect([fsmonitor(), fsmonitorDaemon(built)]).toEqual([on, on]);
			expect(git('config', '--local', '--get', 'core.untrackedCache')).toBe('true');
		}
	});

	it('never keeps one of the home folder or ~/.solocrew, through a link or as the folder holding it', async () => {
		const refused = () => ({
			state: 'failed',
			reason: `${folder()} is, or holds, the home folder or ~/.solocrew, where SoloCrew keeps its history`,
		});
		let device = setDevice({git: true});
		symlinkSync(deviceHome(), folder());
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(refused());
		expect(existsSync(path.join(deviceHome(), '.git'))).toBe(false);
		expect(existsSync(history())).toBe(false);
		device = setDevice({git: true});
		mkdirSync(path.join(deviceHome(), '.solocrew'));
		symlinkSync(path.join(deviceHome(), '.solocrew'), folder());
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(refused());
		expect(existsSync(history())).toBe(false);
		// Nor a folder inside ~/.solocrew.
		device = setDevice({git: true});
		mkdirSync(path.join(deviceHome(), '.solocrew', 'data'), {recursive: true});
		symlinkSync(path.join(deviceHome(), '.solocrew', 'data'), folder());
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({
			state: 'failed',
			reason: `${folder()} is inside ~/.solocrew, where SoloCrew keeps its history`,
		});
		expect(existsSync(history())).toBe(false);
		// The home folder is still found when ~/.solocrew is a link that leads outside it.
		device = setDevice({git: true});
		const elsewhere = path.join(world, 'devices', 'solocrew-elsewhere');
		rmSync(elsewhere, {recursive: true, force: true});
		mkdirSync(elsewhere);
		symlinkSync(elsewhere, path.join(deviceHome(), '.solocrew'));
		symlinkSync(deviceHome(), folder());
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(refused());
		expect(readdirSync(elsewhere).filter((name) => name.endsWith('.git'))).toEqual([]);
	});

	it('makes none when ~/SoloCrew gets a .git of its own, or leads elsewhere, while the history is made', async () => {
		let device = setDevice({git: true});
		executable(
			path.join(deviceBin(), 'git'),
			`#!/bin/sh\ncase " $* " in *" symbolic-ref "*) mkdir -p "$HOME/SoloCrew/.git" ;; esac\nexec '${GIT}' "$@"\n`,
		);
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({
			state: 'failed',
			reason: `${folder()} is a git repository itself (it has a .git), so SoloCrew can’t keep its history while that’s there`,
		});
		expect(existsSync(history())).toBe(false);
		// A link that another folder takes the place of meanwhile.
		device = setDevice({git: true});
		mkdirSync(path.join(deviceHome(), 'First'));
		mkdirSync(path.join(deviceHome(), 'Second'));
		symlinkSync(path.join(deviceHome(), 'First'), folder());
		executable(
			path.join(deviceBin(), 'git'),
			`#!/bin/sh\ncase " $* " in *" symbolic-ref "*) ln -sfn "$HOME/Second" "$HOME/SoloCrew" ;; esac\nexec '${GIT}' "$@"\n`,
		);
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({
			state: 'failed',
			reason: `${folder()} changed while SoloCrew was starting its history; check again`,
		});
		expect(existsSync(history())).toBe(false);
	});

	it('reads a history whose work tree git spells another way as the same one', async (context) => {
		const device = setDevice({git: true});
		mkdirSync(path.join(deviceHome(), 'solocrew'));
		// Only on a disk that doesn't tell the two apart, as a Mac's own is by default.
		if (!existsSync(folder())) context.skip();
		mkdirSync(path.dirname(history()), {recursive: true});
		const solocrew = path.join(deviceHome(), 'solocrew');
		execFileSync(GIT as string, [`--git-dir=${history()}`, `--work-tree=${solocrew}`, 'init', '-q'], {
			env: gitEnvironment(),
		});
		expect(git('config', '--get', 'core.worktree')).toBe(solocrew);
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		expect(readFileSync(path.join(deviceHome(), 'git-runs'), 'utf8')).not.toMatch(/ init /);
	});

	it('takes it as one when another run made it a moment before, and never touches that one', async () => {
		const device = setDevice({git: true});
		// Another run's history appears while this one makes its own, on another branch.
		executable(
			path.join(deviceBin(), 'git'),
			`#!/bin/sh\ncase " $* " in *" symbolic-ref "*) '${GIT}' --git-dir="$HOME/.solocrew/workspace.git" --work-tree="$HOME/SoloCrew" init -q --initial-branch=trunk ;; esac\nexec '${GIT}' "$@"\n`,
		);
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/trunk');
		expect(readFileSync(path.join(history(), 'info', 'exclude'), 'utf8')).not.toContain('/harness/*');
		// A branch it couldn't set, though, stays a failure.
		const unset = setDevice({git: true});
		executable(
			path.join(deviceBin(), 'git'),
			`#!/bin/sh\ncase " $* " in *" symbolic-ref "*) echo 'fatal: no branch today' >&2; exit 128 ;; esac\nexec '${GIT}' "$@"\n`,
		);
		await expect(repositoryOnDevice(fake.tools, paths, unset, SETTING)).resolves.toEqual({
			state: 'failed',
			reason: 'fatal: no branch today',
		});
	});

	it('replaces a login script an older app left before it makes one, and makes none until it can', async () => {
		const device = setDevice({git: true});
		const login = path.join(deviceHome(), '.solocrew', 'start-agents.sh');
		mkdirSync(path.dirname(login), {recursive: true});
		writeFileSync(login, '#!/bin/sh\n# an older app’s\n');
		chmodSync(path.dirname(login), 0o500);
		try {
			await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({
				state: 'failed',
				reason: 'Couldn’t update the script that starts agents at login',
			});
		} finally {
			chmodSync(path.dirname(login), 0o700);
		}
		expect(existsSync(history())).toBe(false);
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		const current = readFileSync(login, 'utf8');
		expect(current).toContain('checkout() (');
		expect(statSync(login).mode & 0o777).toBe(0o700);
		// Replaced with a history there already too, and left alone while it is this build's.
		writeFileSync(login, '#!/bin/sh\n# an older app’s\n');
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		expect(readFileSync(login, 'utf8')).toBe(current);
		const written = statSync(login).ino;
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual(repository);
		expect(statSync(login).ino).toBe(written);
		// None where there was none.
		const fresh = setDevice({git: true});
		await expect(repositoryOnDevice(fake.tools, paths, fresh, SETTING)).resolves.toEqual(repository);
		expect(existsSync(login)).toBe(false);
	});

	it('never runs /usr/bin/git by another name without the Command Line Tools', async () => {
		const device = setDevice();
		symlinkSync('/usr/bin/git', path.join(deviceBin(), 'git'));
		await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({state: 'missing'});
	});

	it('says the device is unreachable', async () => {
		const offline = setDevice({offline: true});
		const failed = await repositoryOnDevice(fake.tools, paths, offline, SETTING).catch((error) => error);
		expect(outOfReachOf(failed)).toEqual({reach: 'offline', lastSeen: LAST_SEEN});
	});
});

interface ToolCall {
	readonly tool: string;
	readonly args: Array<string>;
	readonly askpass: string | null;
	readonly passwordInEnvironment: boolean;
	readonly [detail: string]: unknown;
}

const toolCalls = () => jsonLines<ToolCall>('tools.jsonl');

/** Every file's text under `folder`, links not followed. */
function textsUnder(folder: string): Array<string> {
	if (!existsSync(folder)) return [];
	return readdirSync(folder, {withFileTypes: true}).flatMap((entry) => {
		const file = path.join(folder, entry.name);
		if (entry.isDirectory()) return textsUnder(file);
		return entry.isFile() ? [readFileSync(file, 'utf8')] : [];
	});
}

describe.skipIf(!MAC)('installing Homebrew and tmux on a device', () => {
	// Where the fake installer puts brew, as Homebrew's folders are searched on a real device.
	const setting: DeviceSetting = {...SETTING, brewDirs: path.join(deviceHome(), 'homebrew', 'bin')};
	const flag = (name: string) => writeFileSync(path.join(deviceHome(), `.test-${name}`), '');
	const install = (device: SoloCrewDeviceRecord, password = DEVICE_PASSWORD, timeoutMs?: number) =>
		installHomebrewOnDevice(fake.tools, paths, device, password, setting, timeoutMs);

	beforeEach(() => {
		rmSync(path.join(world, 'tools.jsonl'), {force: true});
		fake.logs.length = 0;
	});

	it('installs Homebrew with its installer, then tmux, the password going there only in the script ssh reads', async () => {
		const device = setDevice({tmux: false});
		const config = signedIn(path.join(deviceHome(), '.claude'));
		await expect(checkOnDevice(fake.tools, paths, device, config, [], setting)).resolves.toMatchObject({
			missing: ['tmux'],
			homebrew: false,
		});
		await expect(install(device)).resolves.toEqual({outcome: 'installed', reason: null});
		await expect(checkOnDevice(fake.tools, paths, device, config, [], setting)).resolves.toMatchObject({
			missing: [],
			homebrew: true,
		});
		const calls = toolCalls();
		expect(calls.map(({tool, args}) => [tool, ...args])).toEqual([
			['dseditgroup', '-o', 'checkmember', '-m', USER, 'admin'],
			['sudo', '-A', '-k', '-v'],
			// The installer's own sudo, through the same helper.
			['sudo', '-A', '/usr/bin/true'],
			['installer'],
			['brew', 'install', 'tmux'],
			['sudo', '-k'],
		]);
		const [admin, check, asked, installer, brew, forget] = calls;
		const helper = {prompts: 1, helper: {mode: '700', folder: '700', holdsPassword: false}, passwordInArguments: false};
		expect(check).toMatchObject({passwordInEnvironment: true, ...helper});
		expect(asked).toMatchObject({askpass: check?.askpass, passwordInEnvironment: true, ...helper});
		expect(installer).toMatchObject({noninteractive: '1', askpass: check?.askpass, passwordInEnvironment: true});
		// Both run under the device's lock, taken before the script looked for Homebrew.
		expect([installer?.locked, brew?.locked]).toEqual([true, true]);
		// Nothing else gets it.
		for (const other of [admin, brew, forget]) expect(other?.passwordInEnvironment).toBe(false);
		// The helper's folder goes with the script.
		expect(existsSync(path.dirname(String(check?.askpass)))).toBe(false);
		// Not in this Mac's ssh arguments or environment, nor in its logs, nor in a file here or there.
		const escaped = JSON.stringify(LEAKED).slice(1, -1);
		for (const text of [...textsUnder(world), ...textsUnder(paths.home), ...fake.logs]) {
			expect(text).not.toContain(LEAKED);
			expect(text).not.toContain(escaped);
		}
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL && ssh.passwordInEnvironment === false)).toBe(true);
	});

	it('stops at a wrong password, tried once, before the installer runs', async () => {
		const device = setDevice({tmux: false});
		await expect(install(device, 'not the password')).resolves.toEqual({outcome: 'wrong-password', reason: null});
		const calls = toolCalls();
		expect(calls.map(({tool, args}) => [tool, ...args])).toEqual([
			['dseditgroup', '-o', 'checkmember', '-m', USER, 'admin'],
			['sudo', '-A', '-k', '-v'],
			['sudo', '-k'],
		]);
		expect(calls[1]).toMatchObject({prompts: 1, helper: {holdsPassword: false}});
		expect(existsSync(path.dirname(String(calls[1]?.askpass)))).toBe(false);
	});

	it('stops before anything is installed when the account isn’t an administrator there', async () => {
		const device = setDevice({tmux: false});
		flag('not-admin');
		await expect(install(device)).resolves.toEqual({outcome: 'not-admin', reason: null});
		expect(toolCalls().map(({tool}) => tool)).toEqual(['dseditgroup']);
	});

	it('tells an account dseditgroup can’t look up from one that isn’t an administrator', async () => {
		const device = setDevice({tmux: false});
		flag('no-record');
		await expect(install(device)).resolves.toEqual({outcome: 'failed', reason: 'Unable to find the user record'});
		expect(toolCalls().map(({tool}) => tool)).toEqual(['dseditgroup']);
	});

	it('downloads the installer without the account’s curl settings', async () => {
		const device = setDevice({tmux: false});
		// Read, it would refuse every protocol, the installer's download among them.
		writeFileSync(path.join(deviceHome(), '.curlrc'), 'proto = "-all"\n');
		await expect(install(device)).resolves.toEqual({outcome: 'installed', reason: null});
	});

	it('only runs brew install tmux when Homebrew is there', async () => {
		const device = setDevice({tmux: false, brew: true});
		await expect(install(device)).resolves.toEqual({outcome: 'installed', reason: null});
		// No dseditgroup, sudo or installer: the device's brew, which logs nothing, linked tmux.
		expect(toolCalls()).toEqual([]);
		expect(existsSync(path.join(deviceBin(), 'tmux'))).toBe(true);
	});

	it('says why the installer failed with its last error lines, never the password, and removes the helper', async () => {
		const device = setDevice({tmux: false});
		flag('fails');
		flag('echoes');
		const failed = await install(device);
		expect(failed.outcome).toBe('failed');
		expect(failed.reason).toContain(
			'Failed during: /usr/bin/sudo -A /usr/sbin/softwareupdate -i Command Line Tools for Xcode',
		);
		// The installer printed the password it was given: never into a file there, and it comes back hidden.
		expect(failed.reason).toContain('The password: …');
		expect(failed.reason).not.toContain(LEAKED);
		expect(failed.reason?.endsWith('Command Line Tools for Xcode\n…')).toBe(true);
		const calls = toolCalls();
		expect(calls.map(({tool}) => tool)).toEqual(['dseditgroup', 'sudo', 'sudo', 'installer', 'sudo']);
		expect(calls[3]).toMatchObject({passwordInFolder: false});
		expect(existsSync(path.dirname(String(calls[1]?.askpass)))).toBe(false);
	});

	it('says when the install doesn’t end in time, and the helper goes once it ends there', async () => {
		const device = setDevice({tmux: false});
		flag('waits');
		flag('fails');
		await expect(install(device, DEVICE_PASSWORD, 1500)).resolves.toEqual({outcome: 'timeout', reason: null});
		// This Mac stopped waiting; there it runs on until the installer ends.
		const folder = await vi.waitFor(
			() => {
				const askpass = toolCalls().find(({tool}) => tool === 'sudo')?.askpass;
				if (typeof askpass !== 'string') throw new Error('sudo hasn’t run there yet');
				return path.dirname(askpass);
			},
			{timeout: 10_000, interval: 100},
		);
		expect(existsSync(folder)).toBe(true);
		flag('go');
		await vi.waitFor(() => expect(existsSync(folder)).toBe(false), {timeout: 10_000, interval: 100});
	});

	it('tells a sudo that refused without asking for the password from a wrong password', async () => {
		const device = setDevice({tmux: false});
		flag('sudo-refuses');
		await expect(install(device)).resolves.toEqual({
			outcome: 'failed',
			reason: expect.stringContaining('may not run sudo'),
		});
		expect(toolCalls().map(({tool}) => tool)).toEqual(['dseditgroup', 'sudo', 'sudo']);
	});

	it('tells a sudo that refused after a right password from a wrong password', async () => {
		const device = setDevice({tmux: false});
		flag('sudo-denies-after-asking');
		await expect(install(device)).resolves.toEqual({
			outcome: 'failed',
			reason: expect.stringContaining('may not run sudo'),
		});
		expect(toolCalls()[1]).toMatchObject({args: ['-A', '-k', '-v'], prompts: 1});
		expect(toolCalls().map(({tool}) => tool)).toEqual(['dseditgroup', 'sudo', 'sudo']);
	});

	it('asks sudo for the password afresh, whatever it has cached', async () => {
		const device = setDevice({tmux: false});
		flag('sudo-cached');
		await expect(install(device, 'not the password')).resolves.toEqual({outcome: 'wrong-password', reason: null});
		expect(toolCalls()[1]).toMatchObject({args: ['-A', '-k', '-v'], prompts: 1});
	});

	it('leaves an earlier install still running there alone, with or without Homebrew there yet', async () => {
		// Homebrew's installer, or brew, from a try this Mac stopped waiting for or from another Mac.
		const holders: Array<ChildProcess> = [];
		const holdLock = async () => {
			const lock = path.join(deviceHome(), '.solocrew', '.homebrew-lock');
			mkdirSync(path.dirname(lock), {recursive: true});
			holders.push(spawn('/usr/bin/lockf', ['-k', lock, '/bin/sleep', '30'], {detached: true, stdio: 'ignore'}));
			await vi.waitFor(() =>
				expect(spawnSync('/usr/bin/lockf', ['-k', '-t', '0', lock, '/usr/bin/true']).status).toBe(75),
			);
		};
		try {
			const device = setDevice({tmux: false});
			await holdLock();
			await expect(install(device)).resolves.toEqual({outcome: 'busy', reason: null});
			const brewed = setDevice({tmux: false, brew: true});
			await holdLock();
			await expect(install(brewed)).resolves.toEqual({outcome: 'busy', reason: null});
			await expect(installOnDevice(fake.tools, paths, brewed, 'tmux', setting)).rejects.toThrow(
				'Homebrew or tmux is still being installed there',
			);
			// sudo -v, then sudo -k on the way out: no installer or brew ran.
			expect(toolCalls().map(({tool}) => tool)).toEqual(['dseditgroup', 'sudo', 'sudo']);
			expect(existsSync(path.join(deviceBin(), 'tmux'))).toBe(false);
		} finally {
			for (const holder of holders) if (holder.pid !== undefined) process.kill(-holder.pid);
		}
	});

	it('runs one install on a device at a time', async () => {
		const device = setDevice({tmux: false});
		const first = install(device);
		await expect(install(device)).rejects.toThrow('Another install is under way on studio');
		await expect(installOnDevice(fake.tools, paths, device, 'claude', setting)).rejects.toThrow(
			'Another install is under way on studio',
		);
		await expect(first).resolves.toEqual({outcome: 'installed', reason: null});
		await expect(installOnDevice(fake.tools, paths, device, 'claude', setting)).resolves.toBeUndefined();
	});

	it('says the device is unreachable', async () => {
		const device = setDevice({tmux: false, offline: true});
		await expect(install(device)).resolves.toEqual({
			outcome: 'unreachable',
			reason: expect.stringContaining('Operation timed out'),
		});
		expect(toolCalls()).toEqual([]);
	});
});

// Real `pmset -g custom` outputs, the AC Power part's sleep made a value: a Mac mini's, which has only that
// part, and a MacBook Pro's, whose Battery Power part comes first and goes to sleep after a minute.
const desktopPmset = (sleep: number) => `AC Power:
 Sleep On Power Button 1
 autorestartatconnect 0
 powermode            0
 standby              0
 ttyskeepawake        1
 powernap             1
 displaysleep         0
 womp                 1
 networkoversleep     0
 sleep                ${sleep}
 tcpkeepalive         1
 autorestart          0
 disksleep            10
`;
const laptopPmset = (sleep: number) => `Battery Power:
 Sleep On Power Button 1
 powermode            0
 standby              1
 ttyskeepawake        1
 hibernatemode        3
 powernap             1
 hibernatefile        /var/vm/sleepimage
 displaysleep         5
 womp                 1
 networkoversleep     0
 sleep                1
 lessbright           1
 tcpkeepalive         1
 disksleep            10
AC Power:
 Sleep On Power Button 1
 powermode            0
 standby              1
 ttyskeepawake        1
 hibernatemode        3
 powernap             1
 hibernatefile        /var/vm/sleepimage
 displaysleep         0
 womp                 1
 networkoversleep     0
 sleep                ${sleep}
 tcpkeepalive         1
 disksleep            10
`;

describe('when a Mac goes to sleep by itself', () => {
	it('is its AC Power part’s sleep, a desktop’s only part, never a laptop’s Battery Power part', () => {
		expect(sleepMinutes(desktopPmset(0))).toBe(0);
		expect(sleepMinutes(desktopPmset(1))).toBe(1);
		// Its Battery Power part says a minute.
		expect(sleepMinutes(laptopPmset(0))).toBe(0);
		expect(sleepMinutes(laptopPmset(10))).toBe(10);
		// What it can't read is unknown: nothing, another part's alone, or no sleep in it.
		for (const unreadable of ['', 'pmset: not found', 'Battery Power:\n sleep                1\n', 'AC Power:\n']) {
			expect(sleepMinutes(unreadable)).toBeNull();
		}
	});
});

describe.skipIf(!MAC)('a device’s sleep and login', () => {
	const put = (name: string, text: string) => writeFileSync(path.join(deviceHome(), name), text);
	const read = (device: SoloCrewDeviceRecord, setting = SETTING) => sleepOnDevice(fake.tools, paths, device, setting);

	beforeEach(() => {
		rmSync(path.join(world, 'tools.jsonl'), {force: true});
	});

	it('reads them there without an administrator, from what pmset, defaults and fdesetup say', async () => {
		const device = setDevice();
		put('.test-pmset', desktopPmset(1));
		put('.test-filevault', 'FileVault is Off.\n');
		// Nobody logs in by itself: the key isn't there.
		await expect(read(device)).resolves.toEqual({sleepMinutes: 1, autoLogin: false, fileVault: false});
		// The account this Mac uses there does; FileVault on.
		put('.test-auto-login', `${USER}\n`);
		put('.test-pmset', laptopPmset(0));
		put('.test-filevault', 'FileVault is On.\n');
		await expect(read(device)).resolves.toEqual({sleepMinutes: 0, autoLogin: true, fileVault: true});
		// Another account's automatic login brings this one's agents nothing.
		put('.test-auto-login', 'someone-else\n');
		await expect(read(device)).resolves.toMatchObject({autoLogin: false});
		// Read only: no sudo, and nothing changed.
		expect(toolCalls().map(({tool, args}) => [tool, ...args])).toEqual(Array(3).fill(['pmset', '-g', 'custom']));
		expect(readFileSync(path.join(deviceHome(), '.test-pmset'), 'utf8')).toBe(laptopPmset(0));
	});

	it('leaves what it can’t read unknown, never a problem', async () => {
		const device = setDevice();
		put('.test-pmset', 'Unrecognized output\n');
		put('.test-filevault', 'FileVault is Off, but will be enabled after the next restart.\n');
		await expect(read(device)).resolves.toEqual({sleepMinutes: null, autoLogin: false, fileVault: null});
		// defaults failing otherwise than for a missing key: a preference it can't read says nothing of the login.
		put('.test-loginwindow-unreadable', '');
		await expect(read(device)).resolves.toMatchObject({autoLogin: null});
		// None of the three there.
		const missing = path.join(world, 'nowhere');
		const without = {...SETTING, pmset: missing, defaults: missing, fdesetup: missing};
		await expect(read(device, without)).resolves.toEqual({sleepMinutes: null, autoLogin: null, fileVault: null});
	});

	it('says the device is unreachable', async () => {
		const failed = await read(setDevice({offline: true})).catch((error) => error);
		expect(outOfReachOf(failed)).toEqual({reach: 'offline', lastSeen: LAST_SEEN});
	});
});

describe.skipIf(!MAC)('keeping a device awake', () => {
	const flag = (name: string) => writeFileSync(path.join(deviceHome(), `.test-${name}`), '');
	const pmsetFile = () => path.join(deviceHome(), '.test-pmset');
	const keepAwake = (device: SoloCrewDeviceRecord, password = DEVICE_PASSWORD) =>
		keepAwakeOnDevice(fake.tools, paths, device, password, SETTING);

	beforeEach(() => {
		rmSync(path.join(world, 'tools.jsonl'), {force: true});
		fake.logs.length = 0;
	});

	it('runs pmset -c sleep 0 as root with the password, which goes there only in the script ssh reads', async () => {
		const device = setDevice();
		writeFileSync(pmsetFile(), laptopPmset(10));
		await expect(sleepOnDevice(fake.tools, paths, device, SETTING)).resolves.toMatchObject({sleepMinutes: 10});
		await expect(keepAwake(device)).resolves.toEqual({outcome: 'done', reason: null});
		// Read again, it no longer sleeps by itself on power; on battery it still does.
		await expect(sleepOnDevice(fake.tools, paths, device, SETTING)).resolves.toMatchObject({sleepMinutes: 0});
		expect(readFileSync(pmsetFile(), 'utf8')).toBe(laptopPmset(0));
		const calls = toolCalls();
		const started = ['/usr/bin/env', '-u', 'SOLOCREW_SUDO_PASSWORD', '-u', 'SOLOCREW_SUDO_ONCE', '-u', 'SUDO_ASKPASS'];
		expect(calls.map(({tool, args}) => [tool, ...args])).toEqual([
			['pmset', '-g', 'custom'],
			['dseditgroup', '-o', 'checkmember', '-m', USER, 'admin'],
			// sudo runs pmset, then says so; then sudo -k on the way out.
			['pmset', '-c', 'sleep', '0'],
			['sudo', '-A', '-k', ...started, SETTING.pmset, '-c', 'sleep', '0'],
			['sudo', '-k'],
			['pmset', '-g', 'custom'],
		]);
		// One sudo asks for it, once, through a helper that holds none of it, in a folder that is gone now.
		const asked = calls[3];
		expect(asked).toMatchObject({passwordInEnvironment: true, prompts: 1, passwordInArguments: false});
		expect(asked).toMatchObject({helper: {mode: '700', folder: '700', holdsPassword: false}});
		expect(existsSync(path.dirname(String(asked?.askpass)))).toBe(false);
		// Nothing else gets it: dseditgroup, pmset, which env starts without it, and the reads.
		for (const other of calls.filter((call) => call !== asked)) expect(other.passwordInEnvironment).toBe(false);
		// Not in this Mac's ssh arguments or environment, nor in its logs, nor in a file here or there.
		const escaped = JSON.stringify(LEAKED).slice(1, -1);
		for (const text of [...textsUnder(world), ...textsUnder(paths.home), ...fake.logs]) {
			expect(text).not.toContain(LEAKED);
			expect(text).not.toContain(escaped);
		}
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL && ssh.passwordInEnvironment === false)).toBe(true);
	});

	it('stops at a wrong password, tried once, before pmset runs', async () => {
		const device = setDevice();
		writeFileSync(pmsetFile(), desktopPmset(1));
		await expect(keepAwake(device, 'not the password')).resolves.toEqual({outcome: 'wrong-password', reason: null});
		const calls = toolCalls();
		expect(calls.map(({tool}) => tool)).toEqual(['dseditgroup', 'sudo', 'sudo']);
		expect(calls[1]).toMatchObject({prompts: 1, helper: {holdsPassword: false}});
		expect(readFileSync(pmsetFile(), 'utf8')).toBe(desktopPmset(1));
	});

	it('stops before asking anything when the account isn’t an administrator there', async () => {
		const device = setDevice();
		flag('not-admin');
		await expect(keepAwake(device)).resolves.toEqual({outcome: 'not-admin', reason: null});
		expect(toolCalls().map(({tool}) => tool)).toEqual(['dseditgroup']);
	});

	it('says why it failed when sudo refused, or the account couldn’t be looked up', async () => {
		let device = setDevice();
		flag('sudo-denies-after-asking');
		await expect(keepAwake(device)).resolves.toEqual({
			outcome: 'failed',
			reason: expect.stringContaining('may not run sudo'),
		});
		device = setDevice();
		flag('no-record');
		await expect(keepAwake(device)).resolves.toEqual({outcome: 'failed', reason: 'Unable to find the user record'});
	});

	it('says the device is unreachable', async () => {
		const device = setDevice({offline: true});
		await expect(keepAwake(device)).resolves.toEqual({
			outcome: 'unreachable',
			reason: expect.stringContaining('Operation timed out'),
		});
		expect(toolCalls()).toEqual([]);
	});

	it('says it couldn’t confirm the change when the connection dropped before the script’s answer came back', async () => {
		const device = setDevice({dropped: true});
		writeFileSync(pmsetFile(), desktopPmset(1));
		await expect(keepAwake(device)).resolves.toEqual({
			outcome: 'unconfirmed',
			reason: `Connection to ${STUDIO} closed by remote host.`,
		});
		// pmset ran there all the same.
		expect(readFileSync(pmsetFile(), 'utf8')).toBe(desktopPmset(0));
	});

	it('says it couldn’t confirm the change when the connection timed out after the login, not before', async () => {
		const device = setDevice({timedOut: true});
		writeFileSync(pmsetFile(), desktopPmset(1));
		await expect(keepAwake(device)).resolves.toEqual({
			outcome: 'unconfirmed',
			reason: `packet_write_wait: Connection to ${STUDIO} port 22: Operation timed out`,
		});
		// pmset ran there all the same, though ssh's timed out reads as offline.
		expect(readFileSync(pmsetFile(), 'utf8')).toBe(desktopPmset(0));
	});
});

function agentOn(device: SoloCrewDeviceRecord, mainFolder: string, config: string): SoloCrewAgent {
	return {
		id: randomUUID(),
		name: ODD,
		harness: 'claude',
		maxSessions: null,
		claudeConfig: config,
		mainFolder,
		extraFolders: [path.join(deviceHome(), 'Notes and "drafts"'), path.join(deviceHome(), `it's $HOME`)],
		device: device.id,
		chatMode: 'forum',
		provider: null,
		model: 'sonnet',
		effort: 'high',
		applicationId: '7',
		botId: '7',
		guildId: '3',
		channelId: '4',
		ownerId: '5',
		ownerName: USER,
		apiUrl: API_URL,
		skipPermissions: true,
		hasToken: true,
	};
}

function startOf(agent: SoloCrewAgent): SpriteStart {
	return {
		claudeConfig: agent.claudeConfig,
		workspace: agent.mainFolder,
		extraFolders: agent.extraFolders,
		stateDir: path.join(paths.home, 'data', 'agents', agent.id),
		paths,
		token: TOKEN,
		apiUrl: API_URL,
		ownerId: '5',
		channelId: '4',
		skipPermissions: agent.skipPermissions,
		provider: agent.provider,
		model: agent.model,
		effort: agent.effort,
		instructions: `SoloCrew chat mode: forum, with "quotes", 'apostrophes', $HOME and \\.`,
	};
}

describe.skipIf(!MAC || TMUX === undefined)('an agent on a device', () => {
	async function started(prepare?: (config: string) => void, overrides: Partial<SpriteStart> = {}) {
		const device = setDevice();
		const home = deviceHome();
		const config = signedIn(path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'));
		prepare?.(config);
		const main = path.join(home, 'SoloCrew', 'workspace', ODD);
		mkdirSync(main, {recursive: true});
		const agent = agentOn(device, main, config);
		for (const folder of agent.extraFolders) mkdirSync(folder, {recursive: true});
		// A copy claude lists outside its cache, for another folder: patched as well.
		const listed = path.join(config, 'plugins', 'marketplaces', 'discord-dev');
		mkdirSync(listed, {recursive: true});
		writeFileSync(path.join(listed, 'server.ts'), PLUGIN_SOURCE);
		writeFileSync(
			path.join(config, 'plugins', 'test-listed.json'),
			JSON.stringify([{projectPath: '/elsewhere', enabled: true, installPath: listed}]),
		);
		const start = {...startOf(agent), ...overrides};
		const status = await startOnDevice(fake.tools, paths, device, agentWindow(agent), start, SETTING);
		return {device, home, config, main, agent, status};
	}

	it('writes its config’s instructions and skills before Claude’s state file there, and starts when that fails', async () => {
		const onboarded: Array<unknown> = [];
		const state = () => path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', 'steward', '.claude.json');
		const applyConfig = async () => {
			// The plugin's install has written the state file by then, but not the first-run preparation.
			onboarded.push(JSON.parse(readFileSync(state(), 'utf8')).hasCompletedOnboarding ?? null);
		};
		const {device, agent, status} = await started(undefined, {applyConfig});
		expect(status).toMatchObject({state: 'waiting', problem: null});
		expect(onboarded).toEqual([null]);
		expect(JSON.parse(readFileSync(state(), 'utf8')).hasCompletedOnboarding).toBe(true);
		await stopOnDevice(fake.tools, paths, device, agentWindow(agent), SETTING);
		rmSync(state());
		const failing = {...startOf(agent), applyConfig: () => Promise.reject(new Error('No space left on device'))};
		await expect(startOnDevice(fake.tools, paths, device, agentWindow(agent), failing, SETTING)).resolves.toMatchObject(
			{state: 'waiting', problem: null},
		);
		expect(JSON.parse(readFileSync(state(), 'utf8')).hasCompletedOnboarding).toBe(true);
	});

	it('starts there as it would here: state files, patched plugin, first-run preparation and the window’s values', async () => {
		const {device, home, config, main, agent, status} = await started();
		expect(status).toMatchObject({state: 'waiting', problem: null});
		// For this Mac's Terminal: ssh there, then tmux attached to the agent's window by its ID.
		const attach = terminalWords(terminalWords(status.attachCommand).at(-1) ?? '');
		expect(attach.slice(0, -1)).toEqual([
			'/usr/bin/env',
			'-u',
			'TMUX_TMPDIR',
			path.join(deviceBin(), 'tmux'),
			'-u',
			'-L',
			SOCKET,
			'attach',
			'-t',
		]);
		expect(attach.at(-1)).toMatch(/^=solocrew-test:@\d+$/);
		const [run] = await claudeRuns();
		// What the window shows never reads as the answer's own lines.
		await vi.waitFor(async () =>
			expect(await deviceAgentStatus(fake.tools, paths, device, agentWindow(agent), SETTING)).toMatchObject({
				state: 'waiting',
				lastLines: expect.stringContaining('@@solocrew:panes'),
			}),
		);
		// The folder claude starts in and every folder it may reach, exactly as written.
		expect(run.cwd).toBe(main);
		expect(after(run.args, '--add-dir')).toEqual(agent.extraFolders);
		expect(after(run.args, '--model')).toEqual(['sonnet']);
		expect(after(run.args, '--append-system-prompt')).toEqual([startOf(agent).instructions]);
		expect(run.args).toContain('--dangerously-skip-permissions');
		const stateDir = path.join(home, '.solocrew', 'data', 'agents', agent.id);
		expect(after(run.args, '--settings')).toEqual([path.join(stateDir, 'claude-settings.json')]);
		expect(run.env).toMatchObject({
			CLAUDE_CONFIG_DIR: config,
			DISCORD_STATE_DIR: stateDir,
			CLAUDE_CODE_EFFORT_LEVEL: 'high',
		});
		// SoloCrew's bun and Claude Code's installer's folder, last on the window's PATH.
		expect(run.env.PATH.endsWith(`:${home}/.local/bin:${home}/.solocrew/bin`)).toBe(true);
		// Its state folder for the owner only, with the token and the address, and who may talk to it.
		expect(statSync(stateDir).mode & 0o777).toBe(0o700);
		for (const file of ['.env', 'access.json', 'claude-settings.json']) {
			expect(statSync(path.join(stateDir, file)).mode & 0o777).toBe(0o600);
		}
		expect(readFileSync(path.join(stateDir, '.env'), 'utf8')).toBe(
			`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${API_URL}\n`,
		);
		expect(JSON.parse(readFileSync(path.join(stateDir, 'access.json'), 'utf8'))).toEqual({
			dmPolicy: 'allowlist',
			allowFrom: ['5'],
			groups: {'4': {requireMention: false, allowFrom: ['5']}},
		});
		// bun fetched into ~/.solocrew/bin, the plugin installed for the main folder and patched here.
		expect(readFileSync(path.join(home, '.solocrew', 'bin', 'bun'), 'utf8')).toContain('1.4.5');
		const server = path.join(config, 'plugins', 'cache', 'claude-plugins-official', 'discord', '0.0.6', 'server.ts');
		expect(statSync(server).mode & 0o777).toBe(0o644);
		const listed = path.join(config, 'plugins', 'marketplaces', 'discord-dev', 'server.ts');
		for (const copy of [server, listed]) {
			expect(readFileSync(copy, 'utf8')).toContain(FLUXER_ENDPOINT_MARKER);
			expect(readFileSync(copy, 'utf8')).toContain(BOT_TOKEN_MARKER);
		}
		// Onboarding done and the main folder trusted, by its real path; the plugin's install changed the
		// file after it was first read, and that change is kept, read again and merged.
		const state = JSON.parse(readFileSync(path.join(config, '.claude.json'), 'utf8'));
		expect(state.hasCompletedOnboarding).toBe(true);
		expect(state.projects[realpathSync(main)]).toEqual({hasTrustDialogAccepted: true});
		expect(state.pluginInstalls).toBe(1);
		// The window is the agent's, and the status reads it.
		expect(tmux('list-panes', '-s', '-t', '=solocrew-test:', '-F', '#{@solocrew_agent}').trim()).toBe(agent.id);
	});

	// fork: LM Studio there, as its command-line tool answers the step: running on `port`, the model downloaded
	// with 256K of context, and loaded with 128K once the step loads it.
	function lmStudioOn(home: string, port: number, key: string): void {
		executable(
			path.join(home, '.lmstudio', 'bin', 'lms'),
			String.raw`#!/bin/sh
printf '%s\n' "$*" >> "$HOME/lms-calls"
case "$*" in
"server status --json") printf '{"running":true,"port":${port}}' ;;
"ps --json") cat "$HOME/lms-ps.json" 2>/dev/null || echo '[]' ;;
"ls --llm --json") printf '[{"type":"llm","modelKey":"${key}","maxContextLength":262144,"deviceIdentifier":null}]' ;;
"load ${key} --local --identifier ${key} -c 131072 -y") printf '[{"identifier":"${key}","contextLength":131072,"deviceIdentifier":null}]' > "$HOME/lms-ps.json" ;;
*) exit 2 ;;
esac
`,
		);
	}

	it('starts one on LM Studio there: its step loads the model, claude gets LM Studio’s environment, its entry no secret', async () => {
		const KEY = 'qwen/qwen3-coder-30b';
		// LM Studio's server, as the step's check of it reaches it: any GET answered.
		const server = net.createServer((socket) =>
			socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}')),
		);
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		try {
			const {port} = server.address() as net.AddressInfo;
			const {home, agent, status} = await started(() => lmStudioOn(deviceHome(), port, KEY), {
				provider: 'lmstudio',
				model: KEY,
			});
			expect(status).toMatchObject({problem: null});
			const [run] = await claudeRuns();
			expect(after(run.args, '--model')).toEqual([KEY]);
			expect(run.env).toMatchObject({
				ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
				ANTHROPIC_AUTH_TOKEN: 'lmstudio',
				ANTHROPIC_DEFAULT_OPUS_MODEL: KEY,
				CLAUDE_CODE_MAX_CONTEXT_TOKENS: '218453',
				CLAUDE_CODE_EFFORT_LEVEL: 'high',
			});
			expect(readFileSync(path.join(home, 'lms-calls'), 'utf8')).toContain(
				`load ${KEY} --local --identifier ${KEY} -c 131072 -y\n`,
			);
			// Its entry on the login list: the step, the model and LM Studio's placeholder token, which is no
			// secret, and never the bot's token.
			const entry = path.join(home, '.solocrew', 'autostart', agent.id);
			expect(readFileSync(entry, 'utf8')).not.toContain(TOKEN);
			const words = execFileSync('/bin/sh', ['-c', '. "$1"; printf "%s\\0" "$@"', 'sh', entry], {encoding: 'utf8'})
				.split('\0')
				.slice(0, -1);
			expect(words).toContain(`SOLOCREW_MODEL=${KEY}`);
			expect(words).toContain(`SOLOCREW_LMSTUDIO_MODEL=${KEY}`);
			expect(words).toContain(`SOLOCREW_LMSTUDIO_STEP=${LMSTUDIO_STEP}`);
			const provided = words.find((word) => word.startsWith('SOLOCREW_PROVIDER_ENV='));
			expect(provided?.split('\t')).toContain('ANTHROPIC_AUTH_TOKEN=lmstudio');
		} finally {
			server.close();
		}
	});

	it('refuses one on a model provider there as here, before bun, the plugin or the window, saying why', async () => {
		const KEY = 'qwen/qwen3-coder-30b';
		const managed = SETTING.managedSettings;
		const refused = async (
			prepare: (config: string) => void,
			overrides: Partial<SpriteStart>,
			problem: string,
			reason: string,
		) => {
			const {home, config, status} = await started(prepare, overrides);
			expect(status).toMatchObject({state: 'failed', problem, reason});
			expect(existsSync(path.join(home, '.solocrew', 'bin', 'bun'))).toBe(false);
			expect(existsSync(path.join(config, 'plugins', 'test-installs.json'))).toBe(false);
			expect(spawnSync(TMUX as string, ['-L', SOCKET, 'list-windows', '-t', '=solocrew-test:']).status).not.toBe(0);
		};
		try {
			await refused(
				() => {},
				{provider: 'kimi', model: 'k3.1-pro'},
				'provider-key-missing',
				'The Kimi API key isn’t set',
			);
			await refused(() => {}, {provider: 'lmstudio', model: KEY}, 'start-error', 'LM Studio isn’t installed on studio');
			const withLmStudio = () => lmStudioOn(deviceHome(), 1, KEY);
			mkdirSync(path.dirname(managed), {recursive: true});
			writeFileSync(managed, '{}');
			await refused(
				withLmStudio,
				{provider: 'lmstudio', model: KEY},
				'channels-blocked',
				`${managed} turns channels off for an agent on another model provider; "channelsEnabled": true there would allow them`,
			);
			const dropIn = path.join(path.dirname(managed), 'managed-settings.d', '10-gateway.json');
			mkdirSync(path.dirname(dropIn), {recursive: true});
			writeFileSync(
				dropIn,
				JSON.stringify({channelsEnabled: true, env: {ANTHROPIC_BASE_URL: 'https://gateway.example'}}),
			);
			await refused(
				withLmStudio,
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${dropIn} sets ANTHROPIC_BASE_URL in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
			writeFileSync(dropIn, JSON.stringify({channelsEnabled: true}));
			await refused(
				(config) => {
					withLmStudio();
					writeFileSync(
						path.join(config, 'settings.json'),
						JSON.stringify({env: {ANTHROPIC_AUTH_TOKEN: 'sk-elsewhere'}}),
					);
				},
				{provider: 'lmstudio', model: KEY},
				'start-error',
				`${path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', 'steward', 'settings.json')} sets ANTHROPIC_AUTH_TOKEN in its env, which outranks what SoloCrew sets for the agent’s model provider`,
			);
		} finally {
			rmSync(path.dirname(managed), {recursive: true, force: true});
		}
	});

	it('trusts the main folder however large Claude’s state file is', async () => {
		// Far past what a pipe holds: read back through an output claude left non-blocking, it would stop short.
		const padding = 'x'.repeat(2 * 1024 * 1024);
		const {config, main, status} = await started((folder) =>
			writeFileSync(path.join(folder, '.claude.json'), JSON.stringify({padding})),
		);
		expect(status).toMatchObject({state: 'waiting', problem: null});
		const state = JSON.parse(readFileSync(path.join(config, '.claude.json'), 'utf8'));
		expect(state.hasCompletedOnboarding).toBe(true);
		expect(state.projects[realpathSync(main)]).toEqual({hasTrustDialogAccepted: true});
		expect(state.padding).toBe(padding);
	});

	it('comes back at login from its entry on the list, and Stop takes it off', async () => {
		const {home, agent, device} = await started();
		await claudeRuns(1);
		const plist = readFileSync(path.join(home, 'Library', 'LaunchAgents', `${LAUNCH_AGENT}.plist`), 'utf8');
		expect(plist).toContain('<key>RunAtLoad</key>\n\t<true/>');
		expect(plist).toContain('<key>SessionCreate</key>\n\t<true/>');
		expect(plist).toContain('exec /bin/sh "$HOME/.solocrew/start-agents.sh"');
		const entry = path.join(home, '.solocrew', 'autostart', agent.id);
		const plugins = path.join(agent.claudeConfig, 'plugins');
		const server = path.join(plugins, 'cache', 'claude-plugins-official', 'discord', '0.0.6', 'server.ts');
		const listed = path.join(plugins, 'marketplaces', 'discord-dev', 'server.ts');
		// The window's values as /bin/sh arguments, read back exactly, after what the plugin's check runs.
		const words = execFileSync('/bin/sh', ['-c', '. "$1"; printf "%s\\0" "$main" "$@"', 'sh', entry], {
			encoding: 'utf8',
		})
			.split('\0')
			.slice(0, -1);
		expect(words[0]).toBe(agent.mainFolder);
		expect(words.slice(2, 7)).toEqual([SOCKET, 'solocrew-test', agent.id, ODD, agent.claudeConfig]);
		expect(words).toContain(`SOLOCREW_INSTRUCTIONS=${startOf(agent).instructions}`);
		expect(statSync(entry).mode & 0o777).toBe(0o600);
		// A repository named by the login's environment reaches neither the tmux server nor the agent.
		const repository = {GIT_DIR: path.join(world, 'elsewhere.git'), GIT_WORK_TREE: home};
		const atLogin = () =>
			new Promise<void>((resolve, reject) =>
				execFile(
					'/bin/sh',
					[path.join(home, '.solocrew', 'start-agents.sh')],
					{env: {HOME: home, SHELL: path.join(world, 'login-shell'), PATH: '/usr/bin:/bin', ...repository}},
					(error) => (error === null ? resolve() : reject(error)),
				),
			);
		const windows = () => tmux('list-windows', '-t', '=solocrew-test:').trim().split('\n');
		// Up already: left alone.
		await atLogin();
		expect(windows()).toHaveLength(1);
		// Gone, as after a restart of the Mac: started again with the same values, once even when two
		// starts (the login script's and another's) come at the same moment.
		tmux('kill-server');
		await Promise.all([atLogin(), atLogin()]);
		const runs = await claudeRuns(2);
		expect(runs[1]).toEqual(runs[0]);
		expect(runs[1]?.env).toMatchObject({GIT_DIR: null, GIT_WORK_TREE: null});
		expect(tmux('show-environment', '-g')).not.toMatch(/^GIT_(DIR|WORK_TREE)=/m);
		expect(windows()).toHaveLength(1);
		expect(tmux('list-panes', '-s', '-t', '=solocrew-test:', '-F', '#{@solocrew_agent}').trim()).toBe(agent.id);
		// A plugin copy without SoloCrew's patch (an update since), in the cache or one claude lists now,
		// or settings that name a folder claude loads plugins from: not started, and said why.
		const log = path.join(home, '.solocrew', 'autostart.log');
		const settings = path.join(agent.claudeConfig, 'settings.json');
		const own = path.join(agent.mainFolder, '.claude', 'settings.json');
		const elsewhere = path.join(plugins, 'marketplaces', 'discord-next');
		const spoilers: Array<[() => void, string]> = [
			[() => writeFileSync(server, PLUGIN_SOURCE), `${server} lacks SoloCrew’s patch`],
			[() => writeFileSync(listed, PLUGIN_SOURCE), `${listed} lacks SoloCrew’s patch`],
			// Patched by a SoloCrew before the token's name: it would find no token in the .env a start writes now.
			[() => writeFileSync(server, withoutTokenEdit(readFileSync(server, 'utf8'))), `${server} lacks SoloCrew’s patch`],
			// Its .env as a SoloCrew before the token's name wrote it, though another agent's start has patched the
			// copies since: an unpatched copy loaded later would find the token.
			[
				() =>
					writeFileSync(
						path.join(home, '.solocrew', 'data', 'agents', agent.id, '.env'),
						`DISCORD_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${API_URL}\n`,
					),
				'its .env lacks the bot token under SoloCrew’s name',
			],
			// Under both names, as a hand edit could leave it: an unpatched copy would still read the old one.
			[
				() =>
					writeFileSync(
						path.join(home, '.solocrew', 'data', 'agents', agent.id, '.env'),
						`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${API_URL}\n`,
					),
				'its .env still has the bot token under the name Discord’s plugin reads',
			],
			[
				() => {
					// Listed for the main folder since the start: claude would load it there.
					mkdirSync(elsewhere, {recursive: true});
					writeFileSync(path.join(elsewhere, 'server.ts'), PLUGIN_SOURCE);
					writeFileSync(
						path.join(plugins, 'test-listed.json'),
						JSON.stringify([{projectPath: realpathSync(agent.mainFolder), enabled: true, installPath: elsewhere}]),
					);
				},
				`${path.join(elsewhere, 'server.ts')} lacks SoloCrew’s patch`,
			],
			[
				() => writeFileSync(settings, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_DIRS: '/plugins'}})),
				`${settings} names a folder Claude Code loads plugins from`,
			],
			[
				() => {
					mkdirSync(path.dirname(own), {recursive: true});
					writeFileSync(own, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_SEED_DIR: '/seed'}}));
				},
				`${own} names a folder Claude Code loads plugins from`,
			],
		];
		for (const [spoil, said] of spoilers) {
			rmSync(settings, {force: true});
			rmSync(own, {force: true});
			// So what the log says is this login's own.
			rmSync(log, {force: true});
			await startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING);
			tmux('kill-server');
			spoil();
			await atLogin();
			expect(spawnSync(TMUX as string, ['-L', SOCKET, 'has-session']).status).not.toBe(0);
			expect(readFileSync(log, 'utf8')).toContain(said);
		}
		rmSync(settings, {force: true});
		rmSync(own, {force: true});
		// Stop closes its window and takes it off the list; one that can't take it off fails, as the agent
		// would start again at login.
		await startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING);
		const list = path.dirname(entry);
		chmodSync(list, 0o500);
		try {
			await expect(stopOnDevice(fake.tools, paths, device, agentWindow(agent), SETTING)).rejects.toThrow(
				'Couldn’t take the agent off the list started at login',
			);
		} finally {
			chmodSync(list, 0o700);
		}
		await expect(stopOnDevice(fake.tools, paths, device, agentWindow(agent), SETTING)).resolves.toMatchObject({
			state: 'stopped',
		});
		expect(existsSync(entry)).toBe(false);
		// Several logins and starts: about 4.5 s alone, past vitest's default 5 s beside the other files.
	}, 15_000);

	it('installs the plugin again when the copy claude lists for the main folder lost its files', async () => {
		const {device, config, agent} = await started();
		await stopOnDevice(fake.tools, paths, device, agentWindow(agent), SETTING);
		const copy = path.join(config, 'plugins', 'cache', 'claude-plugins-official', 'discord', '0.0.6');
		rmSync(copy, {recursive: true, force: true});
		await expect(
			startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING),
		).resolves.toMatchObject({problem: null});
		expect(readFileSync(path.join(copy, 'server.ts'), 'utf8')).toContain(FLUXER_ENDPOINT_MARKER);
	});

	it('prepares the legacy state file of a config Claude Code still keeps it in', async () => {
		const device = setDevice();
		const home = deviceHome();
		const config = signedIn(path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'));
		writeFileSync(path.join(config, '.config.json'), JSON.stringify({legacy: true}));
		const main = path.join(home, 'SoloCrew', 'workspace', 'Writer');
		mkdirSync(main, {recursive: true});
		const agent = {...agentOn(device, main, config), extraFolders: []};
		await startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING);
		const legacy = JSON.parse(readFileSync(path.join(config, '.config.json'), 'utf8'));
		expect(legacy).toMatchObject({legacy: true, hasCompletedOnboarding: true});
		expect(legacy.projects[realpathSync(main)]).toEqual({hasTrustDialogAccepted: true});
	});

	it('brings a copy an earlier SoloCrew patched in part up to this patch', async () => {
		const {device, config, agent} = await started();
		await stopOnDevice(fake.tools, paths, device, agentWindow(agent), SETTING);
		const server = path.join(config, 'plugins', 'cache', 'claude-plugins-official', 'discord', '0.0.6', 'server.ts');
		const full = readFileSync(server, 'utf8');
		// The endpoint without the token edit and the thread fields, as a SoloCrew before them left it.
		const older = withoutTokenEdit(full).replace(
			/ {8}chat_id, \/\*thread-metadata\*\/\n.*\n.*\n/,
			'        chat_id,\n',
		);
		expect(older).toContain(FLUXER_ENDPOINT_MARKER);
		expect(older).not.toContain(BOT_TOKEN_MARKER);
		expect(older).not.toContain('thread-metadata');
		writeFileSync(server, older);
		await startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING);
		expect(readFileSync(server, 'utf8')).toBe(full);
	});

	it('refuses a config whose settings add plugin folders there, where its Discord plugin may be unpatched', async () => {
		const device = setDevice();
		const home = deviceHome();
		const config = signedIn(path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'));
		const main = path.join(home, 'SoloCrew', 'workspace', 'Writer');
		mkdirSync(main, {recursive: true});
		const agent = {...agentOn(device, main, config), extraFolders: []};
		writeFileSync(path.join(config, 'settings.json'), JSON.stringify({env: {CLAUDE_CODE_PLUGIN_SEED_DIR: '/seed'}}));
		await expect(startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING)).rejects.toThrow(
			`${path.join(config, 'settings.json')} sets other folders Claude Code loads plugins from`,
		);
		// Nor the main folder's own settings, which claude reads there too.
		rmSync(path.join(config, 'settings.json'));
		const local = path.join(main, '.claude', 'settings.local.json');
		mkdirSync(path.dirname(local), {recursive: true});
		writeFileSync(local, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_DIRS: '/plugins'}}));
		await expect(startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING)).rejects.toThrow(
			`${local} sets other folders Claude Code loads plugins from`,
		);
		expect(existsSync(path.join(home, 'claude-runs.jsonl'))).toBe(false);
	});

	it('says the device is unreachable for its status, Start and Stop, and when the device was removed', async () => {
		const offline = setDevice({offline: true});
		const agent = agentOn(offline, path.join(deviceHome(), 'SoloCrew', 'workspace', 'Writer'), '/nowhere');
		const owner = agentWindow(agent);
		// With why, as Tailscale here sees it, for the window to say in its own words.
		const unreachable: Partial<SoloCrewStatus> = {
			state: 'unreachable',
			problem: 'device-unreachable',
			attachCommand: '',
			outOfReach: {reach: 'offline', lastSeen: LAST_SEEN},
		};
		await expect(deviceAgentStatus(fake.tools, paths, offline, owner, SETTING)).resolves.toMatchObject(unreachable);
		await expect(startOnDevice(fake.tools, paths, offline, owner, startOf(agent), SETTING)).resolves.toMatchObject(
			unreachable,
		);
		await expect(stopOnDevice(fake.tools, paths, offline, owner, SETTING)).resolves.toMatchObject(unreachable);
		const removed = await deviceAgentStatus(fake.tools, paths, null, owner, SETTING);
		expect(removed).toMatchObject({state: 'unreachable', problem: 'device-unreachable', reason: DEVICE_REMOVED});
		expect(removed.outOfReach).toBeUndefined();
	});

	describe.skipIf(GIT === undefined)('in the SoloCrew folder there, whose history is outside it', () => {
		/**
		 * A device with git, a config in its SoloCrew folder whose cache holds the plugin, listed by claude for
		 * `listed` (a folder and whether it is on), and an agent in `main` (workspace/<name> by default).
		 */
		function agentInRepository(listed: ReadonlyArray<{projectPath: string; enabled: boolean}>, main?: string) {
			const device = setDevice({git: true});
			const soloCrew = path.join(deviceHome(), 'SoloCrew');
			const config = signedIn(path.join(soloCrew, 'harness', 'claude', 'steward'));
			const copy = path.join(config, 'plugins', 'cache', 'claude-plugins-official', 'discord', '0.0.6');
			mkdirSync(copy, {recursive: true});
			writeFileSync(path.join(copy, 'server.ts'), PLUGIN_SOURCE);
			writeFileSync(path.join(config, 'plugins', 'test-listed.json'), JSON.stringify(listed));
			const folder = main ?? path.join(soloCrew, 'workspace', 'Writer');
			mkdirSync(folder, {recursive: true});
			const agent = {...agentOn(device, folder, config), extraFolders: []};
			const start = () => startOnDevice(fake.tools, paths, device, agentWindow(agent), startOf(agent), SETTING);
			const installs = path.join(config, 'plugins', 'test-installs.json');
			return {device, soloCrew, config, copy, agent, start, installs};
		}

		it('makes its history first, and shares nothing of the Steward’s with an agent in workspace/', async () => {
			const soloCrew = path.join(deviceHome(), 'SoloCrew');
			// The Steward's, installed for the SoloCrew folder.
			const {config, agent, start, installs} = agentInRepository([{projectPath: soloCrew, enabled: true}]);
			await expect(start()).resolves.toMatchObject({problem: null});
			const history = path.join(deviceHome(), '.solocrew', 'workspace.git');
			expect(readFileSync(path.join(history, 'info', 'exclude'), 'utf8')).toBe(GIT_RULES);
			expect(existsSync(path.join(soloCrew, '.git'))).toBe(false);
			// Not in one checkout with the SoloCrew folder: a copy of its own, and only its folder trusted.
			const main = realpathSync(agent.mainFolder);
			expect(JSON.parse(readFileSync(installs, 'utf8'))).toEqual([{projectPath: main, enabled: true}]);
			const state = JSON.parse(readFileSync(path.join(config, '.claude.json'), 'utf8'));
			expect(Object.keys(state.projects)).toEqual([main]);
		});

		it('takes the copy of the clone an agent’s folder is in, and trusts the clone’s top', async () => {
			const acme = path.join(deviceHome(), 'SoloCrew', 'workspace', 'acme');
			const {config, agent, copy, start, installs} = agentInRepository(
				[{projectPath: acme, enabled: true}],
				path.join(acme, 'app'),
			);
			mkdirSync(path.join(acme, '.git'));
			await expect(start()).resolves.toMatchObject({problem: null});
			// None installed for the agent's folder: claude loads that one there, which is patched.
			expect(existsSync(installs)).toBe(false);
			expect(readFileSync(path.join(copy, 'server.ts'), 'utf8')).toContain(FLUXER_ENDPOINT_MARKER);
			// Its folder trusted, and the repository's top, where Claude Code keys trust in a repository.
			const state = JSON.parse(readFileSync(path.join(config, '.claude.json'), 'utf8'));
			expect(state.projects[realpathSync(agent.mainFolder)]).toEqual({hasTrustDialogAccepted: true});
			expect(state.projects[realpathSync(acme)]).toEqual({hasTrustDialogAccepted: true});
		});

		it('installs the plugin for an agent whose folder is in a clone by a link to a folder outside it', async () => {
			const acme = path.join(deviceHome(), 'SoloCrew', 'workspace', 'acme');
			const app = path.join(acme, 'app');
			const {start, installs} = agentInRepository([{projectPath: acme, enabled: true}], app);
			mkdirSync(path.join(acme, '.git'));
			// Its folder moved out, and linked back.
			const outside = path.join(deviceHome(), 'Work');
			renameSync(app, outside);
			symlinkSync(outside, app);
			await expect(start()).resolves.toMatchObject({problem: null});
			// claude in that folder finds no repository: the clone's copy isn't loaded there.
			const main = realpathSync(outside);
			expect(JSON.parse(readFileSync(installs, 'utf8'))).toEqual([{projectPath: main, enabled: true}]);
		});

		it('installs the plugin for an agent in a repository of its own there, where the Steward’s isn’t loaded', async () => {
			const soloCrew = path.join(deviceHome(), 'SoloCrew');
			const acme = path.join(soloCrew, 'workspace', 'acme');
			const {start, installs} = agentInRepository([{projectPath: soloCrew, enabled: true}], acme);
			mkdirSync(path.join(acme, '.git'));
			await expect(start()).resolves.toMatchObject({problem: null});
			expect(JSON.parse(readFileSync(installs, 'utf8'))).toEqual([{projectPath: acme, enabled: true}]);
		});

		it('trusts the main checkout of an agent’s folder in a linked worktree, where Claude Code keys its trust', async () => {
			const soloCrew = path.join(deviceHome(), 'SoloCrew');
			const worktree = path.join(soloCrew, 'workspace', 'acme-feature');
			const {config, start} = agentInRepository([], worktree);
			// A linked worktree of workspace/acme, as git makes one.
			const repo = path.join(soloCrew, 'workspace', 'acme');
			const linked = path.join(repo, '.git', 'worktrees', 'acme-feature');
			mkdirSync(linked, {recursive: true});
			writeFileSync(path.join(linked, 'commondir'), '../..\n');
			writeFileSync(path.join(linked, 'gitdir'), `${path.join(worktree, '.git')}\n`);
			writeFileSync(path.join(worktree, '.git'), `gitdir: ${linked}\n`);
			await expect(start()).resolves.toMatchObject({problem: null});
			const state = JSON.parse(readFileSync(path.join(config, '.claude.json'), 'utf8'));
			expect(Object.keys(state.projects).sort()).toEqual([realpathSync(repo), realpathSync(worktree)].sort());
		});

		it('turns on another folder’s copy that is off in the agent’s, as claude turns it on for the whole repository', async () => {
			const acme = path.join(deviceHome(), 'SoloCrew', 'workspace', 'acme');
			const ledger = path.join(acme, 'ledger');
			const {config, start, installs} = agentInRepository(
				[{projectPath: ledger, enabled: false}],
				path.join(acme, 'app'),
			);
			mkdirSync(path.join(acme, '.git'));
			mkdirSync(ledger);
			await expect(start()).resolves.toMatchObject({problem: null});
			// Turned on, and none installed.
			expect(existsSync(path.join(config, 'plugins', 'test-enabled'))).toBe(true);
			expect(JSON.parse(readFileSync(installs, 'utf8'))).toEqual([]);
		});

		it('starts an agent at login once the history is made, and leaves it to the app once a clone is made around it', async () => {
			const home = deviceHome();
			const acme = path.join(home, 'SoloCrew', 'workspace', 'acme');
			const {device, start} = agentInRepository([], path.join(acme, 'app'));
			const atLogin = () =>
				new Promise<void>((resolve, reject) =>
					execFile(
						'/bin/sh',
						[path.join(home, '.solocrew', 'start-agents.sh')],
						{env: {HOME: home, SHELL: path.join(world, 'login-shell'), PATH: '/usr/bin:/bin'}},
						(error) => (error === null ? resolve() : reject(error)),
					),
				);
			const up = () => spawnSync(TMUX as string, ['-L', SOCKET, 'has-session']).status === 0;
			// Started before git was there, so before the SoloCrew folder had a history: trusted in its own
			// folder.
			const git = path.join(deviceBin(), 'git');
			renameSync(git, `${git}-later`);
			await expect(start()).resolves.toMatchObject({problem: null});
			await claudeRuns(1);
			tmux('kill-server');
			// The history, kept outside the folder, changes nothing Claude Code keys trust on: started at login.
			renameSync(`${git}-later`, git);
			await expect(repositoryOnDevice(fake.tools, paths, device, SETTING)).resolves.toEqual({state: 'repository'});
			await atLogin();
			expect(up()).toBe(true);
			await claudeRuns(2);
			tmux('kill-server');
			// Its folder in a repository since, where Claude Code keys trust now: not started at login.
			mkdirSync(path.join(acme, '.git'));
			await atLogin();
			expect(up()).toBe(false);
			expect(readFileSync(path.join(home, '.solocrew', 'autostart.log'), 'utf8')).toContain(
				`Claude Code would ask to trust ${realpathSync(acme)} first`,
			);
			// Started from the app, which trusts it there: started at login again.
			await expect(start()).resolves.toMatchObject({problem: null});
			await claudeRuns(3);
			tmux('kill-server');
			await atLogin();
			expect(up()).toBe(true);
		});

		it('refuses an agent in a clone at start and at login once the clone’s local settings add plugin folders', async () => {
			const home = deviceHome();
			const acme = path.join(home, 'SoloCrew', 'workspace', 'acme');
			const {start} = agentInRepository([], path.join(acme, 'app'));
			mkdirSync(path.join(acme, '.git'));
			await expect(start()).resolves.toMatchObject({problem: null});
			await claudeRuns(1);
			tmux('kill-server');
			// Where claude keeps the local settings of every folder in the repository.
			const local = path.join(acme, '.claude', 'settings.local.json');
			mkdirSync(path.dirname(local), {recursive: true});
			writeFileSync(local, JSON.stringify({env: {CLAUDE_CODE_PLUGIN_DIRS: '/plugins'}}));
			await new Promise<void>((resolve, reject) =>
				execFile(
					'/bin/sh',
					[path.join(home, '.solocrew', 'start-agents.sh')],
					{env: {HOME: home, SHELL: path.join(world, 'login-shell'), PATH: '/usr/bin:/bin'}},
					(error) => (error === null ? resolve() : reject(error)),
				),
			);
			expect(spawnSync(TMUX as string, ['-L', SOCKET, 'has-session']).status).not.toBe(0);
			expect(readFileSync(path.join(home, '.solocrew', 'autostart.log'), 'utf8')).toContain(
				`${local} names a folder Claude Code loads plugins from`,
			);
			await expect(start()).rejects.toThrow(`${local} sets other folders Claude Code loads plugins from`);
		});
	});
});

describe.skipIf(!MAC || TMUX === undefined)('a Steward on a device', () => {
	function stewardOn(device: SoloCrewDeviceRecord, config: string): SoloCrewDeviceSteward {
		return {
			id: randomUUID(),
			name: 'studio-steward',
			claudeConfig: config,
			device: device.id,
			applicationId: '7',
			botId: '7',
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			ownerName: USER,
			apiUrl: API_URL,
			skipPermissions: false,
			hasToken: true,
		};
	}

	/** What the IPC's start of a Steward on a device hands startOnDevice. */
	function stewardStart(steward: SoloCrewDeviceSteward): SpriteStart {
		return {
			claudeConfig: steward.claudeConfig,
			workspace: '',
			extraFolders: [],
			stateDir: path.join(paths.home, 'data', 'agents', steward.id),
			paths,
			token: TOKEN,
			apiUrl: API_URL,
			ownerId: '5',
			channelId: '4',
			skipPermissions: false,
			provider: null,
			model: null,
			effort: null,
			instructions: stewardInstructions('studio'),
		};
	}

	it('runs in the device’s SoloCrew folder, made when missing, with its instructions and none of an agent’s settings', async () => {
		const device = setDevice();
		const home = deviceHome();
		// A config outside the SoloCrew folder, so nothing has made that folder yet.
		const config = signedIn(path.join(home, 'configs', 'steward'));
		const folder = path.join(home, 'SoloCrew');
		expect(existsSync(folder)).toBe(false);
		const steward = stewardOn(device, config);
		const status = await startOnDevice(fake.tools, paths, device, agentWindow(steward), stewardStart(steward), SETTING);
		expect(status).toMatchObject({state: 'waiting', problem: null});
		// Made under the device scripts' umask, as their other folders in it are. Without git there, it has
		// no history, which is only logged.
		expect(statSync(folder).mode & 0o777).toBe(0o700);
		expect(existsSync(path.join(folder, '.git'))).toBe(false);
		expect(fake.logs).toContain('SoloCrew keeps no history of a device’s SoloCrew folder {"state":"missing"}');
		const [run] = await claudeRuns();
		expect(run.cwd).toBe(folder);
		expect(after(run.args, '--add-dir')).toEqual([]);
		expect(after(run.args, '--model')).toEqual([]);
		expect(after(run.args, '--append-system-prompt')).toEqual([stewardInstructions('studio')]);
		expect(run.args).not.toContain('--dangerously-skip-permissions');
		// Its plugin state folder there is named as an agent's, by its ID; it keeps the effort it inherits.
		const stateDir = path.join(home, '.solocrew', 'data', 'agents', steward.id);
		expect(run.env).toMatchObject({
			CLAUDE_CONFIG_DIR: config,
			DISCORD_STATE_DIR: stateDir,
			CLAUDE_CODE_EFFORT_LEVEL: null,
		});
		expect(readFileSync(path.join(stateDir, '.env'), 'utf8')).toBe(
			`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${API_URL}\n`,
		);
		expect(JSON.parse(readFileSync(path.join(stateDir, 'access.json'), 'utf8'))).toEqual({
			dmPolicy: 'allowlist',
			allowFrom: ['5'],
			groups: {'4': {requireMention: false, allowFrom: ['5']}},
		});
		expect(existsSync(path.join(stateDir, 'claude-settings.json'))).toBe(false);
		// Its window is named after it and marked as an agent's, which is how the device's scripts find one.
		expect(tmux('list-panes', '-s', '-t', '=solocrew-test:', '-F', '#{window_name}\t#{@solocrew_agent}').trim()).toBe(
			`${steward.name}\t${steward.id}`,
		);
		// The plugin is turned on for that folder alone, and the folder is trusted.
		const installs = JSON.parse(readFileSync(path.join(config, 'plugins', 'test-installs.json'), 'utf8'));
		expect(installs).toEqual([{projectPath: folder, enabled: true}]);
		const state = JSON.parse(readFileSync(path.join(config, '.claude.json'), 'utf8'));
		expect(state.projects[folder]).toEqual({hasTrustDialogAccepted: true});
		// What its instructions name: its entry on the autostart list, which brings it back at login in that
		// folder, and start-agents.sh, run as they say from a shell like its own window's, whose
		// CLAUDE_CONFIG_DIR is its config's.
		const entry = path.join(home, '.solocrew', 'autostart', steward.id);
		expect(execFileSync('/bin/sh', ['-c', '. "$1"; printf "%s" "$main"', 'sh', entry], {encoding: 'utf8'})).toBe(
			folder,
		);
		const rerun = /`(\/usr\/bin\/env -i [^`]*start-agents\.sh)`/.exec(stewardInstructions('studio'))?.[1] ?? '';
		tmux('kill-server');
		execFileSync('/bin/sh', ['-c', rerun], {
			env: {
				HOME: home,
				SHELL: path.join(world, 'login-shell'),
				USER,
				LOGNAME: USER,
				PATH: '/usr/bin:/bin',
				CLAUDE_CONFIG_DIR: path.join(home, 'elsewhere'),
			},
		});
		const runs = await claudeRuns(2);
		expect(runs[1]).toEqual(run);
		expect(tmux('list-panes', '-s', '-t', '=solocrew-test:', '-F', '#{@solocrew_agent}').trim()).toBe(steward.id);
		await expect(stopOnDevice(fake.tools, paths, device, agentWindow(steward), SETTING)).resolves.toMatchObject({
			state: 'stopped',
		});
		expect(existsSync(entry)).toBe(false);
	});

	it.skipIf(GIT === undefined)(
		'keeps the SoloCrew folder’s history outside it, and installs its own copy beside an agent’s in it',
		async () => {
			const device = setDevice({git: true});
			const home = deviceHome();
			const config = signedIn(path.join(home, 'configs', 'steward'));
			const folder = path.join(home, 'SoloCrew');
			const writer = path.join(folder, 'workspace', 'Writer');
			mkdirSync(writer, {recursive: true});
			// An agent's install, for its folder in the SoloCrew folder.
			const copy = path.join(config, 'plugins', 'cache', 'claude-plugins-official', 'discord', '0.0.6');
			mkdirSync(copy, {recursive: true});
			writeFileSync(path.join(copy, 'server.ts'), PLUGIN_SOURCE);
			writeFileSync(
				path.join(config, 'plugins', 'test-listed.json'),
				JSON.stringify([{projectPath: writer, enabled: true}]),
			);
			const steward = stewardOn(device, config);
			await expect(
				startOnDevice(fake.tools, paths, device, agentWindow(steward), stewardStart(steward), SETTING),
			).resolves.toMatchObject({problem: null});
			const history = path.join(home, '.solocrew', 'workspace.git');
			expect(readFileSync(path.join(history, 'info', 'exclude'), 'utf8')).toBe(GIT_RULES);
			expect(existsSync(path.join(folder, '.git'))).toBe(false);
			// Not in one checkout with the agent's folder: one installed for its own.
			const installs = JSON.parse(readFileSync(path.join(config, 'plugins', 'test-installs.json'), 'utf8'));
			expect(installs).toEqual([{projectPath: folder, enabled: true}]);
			expect(readFileSync(path.join(copy, 'server.ts'), 'utf8')).toContain(FLUXER_ENDPOINT_MARKER);
		},
	);

	it('says so when the SoloCrew folder can’t be made there', async () => {
		const device = setDevice();
		const home = deviceHome();
		const steward = stewardOn(device, signedIn(path.join(home, 'configs', 'steward')));
		writeFileSync(path.join(home, 'SoloCrew'), 'a file in the way');
		await expect(
			startOnDevice(fake.tools, paths, device, agentWindow(steward), stewardStart(steward), SETTING),
		).rejects.toThrow(`The SoloCrew folder ${path.join(home, 'SoloCrew')} couldn’t be made`);
		expect(existsSync(path.join(home, 'claude-runs.jsonl'))).toBe(false);
	});
});

describe.skipIf(!MAC)('configs on a device', () => {
	const harness = (name: string) => path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', name);
	// This Mac's SoloCrew folder, with the sources.
	const here = () => path.join(root, 'user', 'SoloCrew');

	function source(file: string, text: string): void {
		const full = path.join(here(), 'configs', file);
		mkdirSync(path.dirname(full), {recursive: true});
		writeFileSync(full, text);
	}

	/** A skill's source here, and with `there`, on the device too, as the SoloCrew folder's sync brings it. */
	function skill(name: string, skillName: string, there = true): void {
		source(path.join(name, 'skills', skillName, 'SKILL.md'), `---\nname: ${skillName}\n---\n`);
		if (!there) return;
		const folder = path.join(deviceHome(), 'SoloCrew', 'configs', name, 'skills', skillName);
		mkdirSync(folder, {recursive: true});
		writeFileSync(path.join(folder, 'SKILL.md'), `---\nname: ${skillName}\n---\n`);
	}

	async function paired(device: SoloCrewDeviceRecord): Promise<SoloCrewConfig> {
		rmSync(here(), {recursive: true, force: true});
		const config: SoloCrewConfig = {workspace: here(), claudeConfigs: [], sprite: null, agents: [], devices: [device]};
		await writeSoloCrewConfig(paths, config);
		return config;
	}

	it('lists its configs with what the app makes of each there, and who uses them', async () => {
		const device = setDevice();
		const config = await paired(device);
		mkdirSync(harness('builder'), {recursive: true});
		mkdirSync(path.join(deviceHome(), '.claude'));
		// A folder that is a link leads to someone's own files: listed, never managed.
		symlinkSync(path.join(deviceHome(), '.claude'), harness('linked'));
		source('INSTRUCTIONS.md', 'Shared.\n');
		skill('builder', 'review');
		skill('builder', 'later', false);
		const agent = agentOn(device, path.join(deviceHome(), 'SoloCrew', 'workspace', 'Writer'), harness('builder'));
		await expect(configsOnDevice(fake.tools, paths, device, {...config, agents: [agent]}, [])).resolves.toEqual({
			outcome: 'listed',
			configs: [
				expect.objectContaining({path: harness('steward'), name: 'steward', exists: false, instructions: 'stale'}),
				expect.objectContaining({path: path.join(deviceHome(), '.claude'), name: null, exists: true, skills: null}),
				{
					path: harness('builder'),
					platform: 'claude',
					name: 'builder',
					exists: true,
					instructions: 'stale',
					skills: [
						{skill: 'later', state: 'not-here'},
						{skill: 'review', state: 'missing'},
					],
					usedBy: [{kind: 'agent', id: agent.id, name: agent.name}],
				},
				expect.objectContaining({path: harness('linked'), name: null, exists: true, instructions: null}),
			],
		});
		expect(sshCalls().map((ssh) => ssh.command)).toEqual([DEVICE_SHELL]);
		await expect(configsOnDevice(fake.tools, paths, setDevice({offline: true}), config, [])).resolves.toEqual({
			outcome: 'unreachable',
			reason: expect.stringContaining('Operation timed out'),
		});
	});

	it('writes CLAUDE.md there exactly, links its skills there, and adopts a file someone else wrote', async () => {
		const device = setDevice();
		const config = await paired(device);
		mkdirSync(harness('builder'), {recursive: true});
		const theirs = `Written there: ${ODD}, 中文 and a\ttab.\n`;
		writeFileSync(path.join(harness('builder'), 'CLAUDE.md'), theirs);
		const shared = `Shared, with "quotes", 'apostrophes' and $HOME.\n`;
		source('INSTRUCTIONS.md', shared);
		skill('builder', 'review');
		const skills = path.join(harness('builder'), 'skills');
		mkdirSync(path.join(skills, 'synced', 'from-claude-ai'), {recursive: true});
		symlinkSync('../../../../configs/builder/skills/gone', path.join(skills, 'gone'));
		const applied = await applyOnDevice(fake.tools, paths, device, config, everyConfig);
		expect(applied).toMatchObject({device: device.id, outcome: 'applied', reason: null});
		expect(applied.configs).toEqual([
			expect.objectContaining({name: 'builder', instructions: 'current', skills: [{skill: 'review', state: 'linked'}]}),
		]);
		// The text it had is the name's own part on this Mac now, and the file there is made from it.
		expect(readFileSync(path.join(here(), 'configs', 'builder', 'INSTRUCTIONS.md'), 'utf8')).toBe(theirs);
		const written = path.join(harness('builder'), 'CLAUDE.md');
		expect(readFileSync(written, 'utf8')).toBe(composeInstructions('builder', shared, theirs));
		expect(statSync(written).mode & 0o777).toBe(0o644);
		expect(readlinkSync(path.join(skills, 'review'))).toBe('../../../../configs/builder/skills/review');
		expect(readFileSync(path.join(skills, 'review', 'SKILL.md'), 'utf8')).toContain('review');
		expect(readdirSync(skills).sort()).toEqual(['review', 'synced']);
		// Only the fixed line ran there; the texts went in the scripts.
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL)).toBe(true);
		expect(JSON.stringify(sshCalls())).not.toContain('Shared');
		// Applied again, nothing is left to change: one read, no write.
		rmSync(path.join(world, 'ssh.jsonl'));
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject({
			outcome: 'applied',
			configs: [{instructions: 'current'}],
		});
		expect(sshCalls()).toHaveLength(1);
	});

	it('changes a file or link there only while it is as it was read', async () => {
		const device = setDevice();
		await paired(device);
		mkdirSync(path.join(harness('builder'), 'skills'), {recursive: true});
		const file = path.join(harness('builder'), 'CLAUDE.md');
		writeFileSync(file, 'As read.\n');
		const sum = execFileSync('/usr/bin/cksum', {input: readFileSync(file)})
			.toString()
			.trim();
		writeFileSync(file, 'Changed since.\n');
		const link = path.join(harness('builder'), 'skills', 'review');
		mkdirSync(link);
		const gone = path.join(harness('builder'), 'skills', 'gone');
		symlinkSync('../somewhere-else', gone);
		const answer = await changeOnDevice(fake.tools, paths, device, [
			{kind: 'put', file, sum, mode: 0o644, text: 'SoloCrew’s.\n'},
			{kind: 'remove', file, sum},
			{kind: 'aside', file, sum, to: `${file}.edited-20261210-120000`},
			{kind: 'link', file: link, target: '../../../../configs/builder/skills/review'},
			{kind: 'unlink', file: gone, target: '../../../../configs/builder/skills/gone'},
		]);
		expect(answer.ok).toBe(true);
		expect(readFileSync(file, 'utf8')).toBe('Changed since.\n');
		expect(existsSync(`${file}.edited-20261210-120000`)).toBe(false);
		expect(statSync(link).isDirectory()).toBe(true);
		expect(readlinkSync(gone)).toBe('../somewhere-else');
		// As it was read, it is written, in its mode, exactly.
		const now = execFileSync('/usr/bin/cksum', {input: readFileSync(file)})
			.toString()
			.trim();
		const text = `SoloCrew’s, with ${ODD}.\n`;
		await changeOnDevice(fake.tools, paths, device, [{kind: 'put', file, sum: now, mode: 0o600, text}]);
		expect(readFileSync(file, 'utf8')).toBe(text);
		expect(statSync(file).mode & 0o777).toBe(0o600);
	});

	it('leaves a CLAUDE.md there changed since it was read, and no temporary file beside it', async () => {
		const device = setDevice();
		await paired(device);
		mkdirSync(harness('builder'), {recursive: true});
		const file = path.join(harness('builder'), 'CLAUDE.md');
		writeFileSync(file, 'Changed since.\n');
		const sum = execFileSync('/usr/bin/cksum', {input: 'As read.\n'}).toString().trim();
		const answer = await changeOnDevice(fake.tools, paths, device, [
			{kind: 'put', file, sum, mode: 0o644, text: 'SoloCrew’s.\n'},
		]);
		expect(answer.ok).toBe(true);
		expect(readFileSync(file, 'utf8')).toBe('Changed since.\n');
		expect(readdirSync(harness('builder')).filter((entry) => entry.startsWith('CLAUDE.md.'))).toEqual([]);
	});

	it('leaves a CLAUDE.md there that is a link or that it can’t read, until SoloCrew’s is asked for', async () => {
		const device = setDevice();
		const config = await paired(device);
		source('INSTRUCTIONS.md', 'Shared.\n');
		source('b/INSTRUCTIONS.md', 'B’s own.\n');
		// a's CLAUDE.md is a link to someone's own file.
		mkdirSync(harness('a'), {recursive: true});
		const elsewhere = path.join(deviceHome(), 'elsewhere.md');
		writeFileSync(elsewhere, 'Theirs.\n');
		symlinkSync(elsewhere, path.join(harness('a'), 'CLAUDE.md'));
		// b's is one the account can't read, and its skills/ a link to a folder others share.
		mkdirSync(harness('b'), {recursive: true});
		const unreadable = path.join(harness('b'), 'CLAUDE.md');
		writeFileSync(unreadable, 'Unreadable.\n');
		const shared = path.join(deviceHome(), 'shared-skills');
		mkdirSync(shared);
		symlinkSync(shared, path.join(harness('b'), 'skills'));
		skill('b', 'review');
		// As root, b's file is read: one someone else wrote all the same, as b has its own part.
		if (!AS_ROOT) chmodSync(unreadable, 0o000);
		const ino = statSync(unreadable).ino;
		const asideIn = (name: string) =>
			readdirSync(harness(name)).filter((entry) => entry.startsWith('CLAUDE.md.edited-'));
		try {
			const applied = await applyOnDevice(fake.tools, paths, device, config, everyConfig);
			expect(applied).toMatchObject({outcome: 'applied', reason: null});
			expect(applied.configs).toEqual([
				expect.objectContaining({name: 'a', instructions: 'edited', skills: []}),
				expect.objectContaining({name: 'b', instructions: 'edited', skills: [{skill: 'review', state: 'conflict'}]}),
			]);
			expect(readlinkSync(path.join(harness('a'), 'CLAUDE.md'))).toBe(elsewhere);
			expect(readFileSync(elsewhere, 'utf8')).toBe('Theirs.\n');
			expect(statSync(unreadable).ino).toBe(ino);
			expect(readdirSync(shared)).toEqual([]);
			// SoloCrew's, asked for: each is put aside as it is, a link as a link, and SoloCrew's written.
			const replaced = await applyOnDevice(fake.tools, paths, device, config, everyConfig, true);
			expect(replaced.configs).toEqual([
				expect.objectContaining({name: 'a', instructions: 'current'}),
				expect.objectContaining({name: 'b', instructions: 'current', skills: [{skill: 'review', state: 'conflict'}]}),
			]);
			const [asideA = ''] = asideIn('a');
			expect(readlinkSync(path.join(harness('a'), asideA))).toBe(elsewhere);
			expect(readFileSync(elsewhere, 'utf8')).toBe('Theirs.\n');
			const [asideB = ''] = asideIn('b');
			expect(statSync(path.join(harness('b'), asideB)).ino).toBe(ino);
			expect(readFileSync(path.join(harness('a'), 'CLAUDE.md'), 'utf8')).toBe(
				composeInstructions('a', 'Shared.\n', ''),
			);
			expect(readFileSync(unreadable, 'utf8')).toBe(composeInstructions('b', 'Shared.\n', 'B’s own.\n'));
		} finally {
			for (const entry of readdirSync(harness('b')).filter((each) => each.startsWith('CLAUDE.md'))) {
				chmodSync(path.join(harness('b'), entry), 0o644);
			}
		}
	});

	it('never writes into, nor adopts from, a config there reached through a harness/claude/ that is a link', async () => {
		const device = setDevice();
		const config = await paired(device);
		source('INSTRUCTIONS.md', 'Shared.\n');
		// Another workspace's configs there: its harness/claude/ leads to them.
		const theirs = path.join(deviceHome(), 'Other', 'harness', 'claude');
		mkdirSync(path.join(theirs, 'writer'), {recursive: true});
		writeFileSync(path.join(theirs, 'writer', 'CLAUDE.md'), 'Theirs, by hand.\n');
		mkdirSync(path.join(deviceHome(), 'SoloCrew', 'harness'), {recursive: true});
		symlinkSync(theirs, path.join(deviceHome(), 'SoloCrew', 'harness', 'claude'));
		await expect(applyOnDevice(fake.tools, paths, device, config, everyConfig)).resolves.toMatchObject({
			outcome: 'applied',
			reason: null,
			configs: [],
		});
		expect(readdirSync(path.join(theirs, 'writer'))).toEqual(['CLAUDE.md']);
		expect(readFileSync(path.join(theirs, 'writer', 'CLAUDE.md'), 'utf8')).toBe('Theirs, by hand.\n');
		expect(existsSync(path.join(here(), 'configs', 'writer'))).toBe(false);
		await expect(configsOnDevice(fake.tools, paths, device, config, [])).resolves.toMatchObject({
			outcome: 'listed',
			configs: expect.arrayContaining([expect.objectContaining({path: harness('writer'), name: null, exists: true})]),
		});
	});

	it('applies before a start only the config there whose path is the start’s', async () => {
		const device = setDevice();
		await paired(device);
		source('INSTRUCTIONS.md', 'Shared.\n');
		mkdirSync(harness('builder'), {recursive: true});
		// A folder of that shape outside the device's ~/SoloCrew is another config of that name.
		await applyBeforeStart(fake.tools, paths, device, '/Volumes/Elsewhere/SoloCrew/harness/claude/builder');
		expect(readdirSync(harness('builder'))).toEqual([]);
		await applyBeforeStart(fake.tools, paths, device, harness('builder'));
		expect(readFileSync(path.join(harness('builder'), 'CLAUDE.md'), 'utf8')).toBe(
			composeInstructions('builder', 'Shared.\n', ''),
		);
	});

	/** Applies config builder there, whose skill review has its source there in configs/Builder/. */
	async function reviewThereInBuilder(): Promise<SoloCrewConfigApplied> {
		const device = setDevice();
		const config = await paired(device);
		mkdirSync(harness('builder'), {recursive: true});
		source('builder/skills/review/SKILL.md', '---\nname: review\n---\n');
		const there = path.join(deviceHome(), 'SoloCrew', 'configs', 'Builder', 'skills', 'review');
		mkdirSync(there, {recursive: true});
		writeFileSync(path.join(there, 'SKILL.md'), '---\nname: review\n---\n');
		return applyOnDevice(fake.tools, paths, device, config, named('builder'));
	}

	it.skipIf(!CASE_INSENSITIVE)('links a source there in another case where the volume ignores case', async () => {
		const applied = await reviewThereInBuilder();
		expect(applied.configs).toEqual([
			expect.objectContaining({name: 'builder', skills: [{skill: 'review', state: 'linked'}]}),
		]);
		expect(readFileSync(path.join(harness('builder'), 'skills', 'review', 'SKILL.md'), 'utf8')).toContain('review');
	});

	it.skipIf(CASE_INSENSITIVE)('takes a source there in another case as not there where case counts', async () => {
		const applied = await reviewThereInBuilder();
		expect(applied.configs).toEqual([
			expect.objectContaining({name: 'builder', skills: [{skill: 'review', state: 'not-here'}]}),
		]);
		// A link to configs/builder/ would lead nowhere there.
		expect(existsSync(path.join(harness('builder'), 'skills'))).toBe(false);
	});
});

/**
 * Codex, Grok and Antigravity on the device as far as SoloCrew asks them, where their installers put them
 * (Codex on the login PATH, Grok in ~/.grok/bin, agy in ~/.local/bin): each prints what the real one
 * printed, signed in while its folder holds what a sign-in leaves there (Codex's and Grok's auth.json, a
 * test file for agy), and notes each run in the world's cli-runs.log, with agy's variables. agy refuses to
 * run without both of them; it says it is .test-agy-version in the device's home when that is there.
 */
function platformClis(address = STUDIO): string {
	const log = path.join(world, 'cli-runs.log');
	rmSync(log, {force: true});
	const home = deviceHome(address);
	const program = (file: string, lines: ReadonlyArray<string>) => executable(file, `${lines.join('\n')}\n`);
	program(path.join(deviceBin(address), 'codex'), [
		'#!/bin/sh',
		`printf 'codex\\t%s\\t%s\\n' "$*" "$CODEX_HOME" >> '${log}'`,
		'case "$*" in',
		"\t--version) echo 'codex-cli 0.174.0' ;;",
		"\t'login status')",
		'\t\tif [ -f "$CODEX_HOME/auth.json" ]; then echo \'Logged in using ChatGPT\' >&2; exit 0; fi',
		"\t\techo 'Not logged in' >&2; exit 1 ;;",
		'\t*) exit 2 ;;',
		'esac',
	]);
	program(path.join(home, '.grok', 'bin', 'grok'), [
		'#!/bin/sh',
		`printf 'grok\\t%s\\t%s\\n' "$*" "$GROK_HOME" >> '${log}'`,
		'case "$*" in',
		"\t--version) echo 'grok 1.0.46 (2765805b9442)' ;;",
		'\tmodels)',
		"\t\tif [ -f \"$GROK_HOME/auth.json\" ]; then echo 'You are logged in with a Grok account.'; else echo 'You are not authenticated.'; fi",
		"\t\tprintf '\\nDefault model: grok-4.6\\n\\nAvailable models:\\n  * grok-4.6 (default)\\n' ;;",
		'\t*) exit 2 ;;',
		'esac',
	]);
	program(path.join(home, '.local', 'bin', 'agy'), [
		'#!/bin/sh',
		`printf 'agy\\t%s\\t%s\\t%s\\t%s\\n' "$*" "$HOME" "\${AGY_CLI_FORCE_FILE_TOKEN_STORAGE-unset}" "\${AGY_CLI_DISABLE_AUTO_UPDATE-unset}" >> '${log}'`,
		'[ "$AGY_CLI_FORCE_FILE_TOKEN_STORAGE" = true ] && [ "$AGY_CLI_DISABLE_AUTO_UPDATE" = true ] || exit 99',
		'case "$*" in',
		`\t--version) cat '${home}/.test-agy-version' 2>/dev/null || echo 1.5.28 ;;`,
		"\t'login --status')",
		'\t\t[ -f "$HOME/.gemini/test-signed-in" ] && exit 0',
		'\t\techo "Error: not signed in; run \'agy login\' to sign in" >&2; exit 1 ;;',
		'\t*) exit 2 ;;',
		'esac',
	]);
	return log;
}

const cliRuns = (log: string) =>
	existsSync(log)
		? readFileSync(log, 'utf8')
				.trim()
				.split('\n')
				.map((line) => line.split('\t'))
		: [];

describe.skipIf(!MAC)('Codex, Grok and Antigravity configs on a device', () => {
	const harness = (platform: string, name: string) => path.join(deviceHome(), 'SoloCrew', 'harness', platform, name);
	const here = () => path.join(root, 'user', 'SoloCrew');

	it('checks a config there: where its CLI is, its version, whether it is signed in, and how to sign it in', async () => {
		const device = setDevice();
		const log = platformClis();
		const codex = harness('codex', 'builder');
		mkdirSync(codex, {recursive: true});
		const checked = await checkConfig(fake.tools, paths, device, 'codex', codex, SETTING);
		expect(checked).toMatchObject({
			cli: path.join(deviceBin(), 'codex'),
			version: '0.174.0',
			signedIn: false,
			problem: null,
		});
		// ssh with a terminal, then the sign-in there with the folder's environment, on the PATH it was found
		// with: the session's shell doesn't read the account's login files.
		const words = terminalWords(terminalWords(checked.loginCommand).at(-1) ?? '');
		expect(words[0]).toBe('/usr/bin/env');
		expect(words[1]).toMatch(new RegExp(`^PATH=${deviceBin()}:`));
		expect(words.slice(2)).toEqual([`CODEX_HOME=${codex}`, path.join(deviceBin(), 'codex'), 'login', '--device-auth']);
		writeFileSync(path.join(codex, 'auth.json'), '{}');
		await expect(checkConfig(fake.tools, paths, device, 'codex', codex, SETTING)).resolves.toMatchObject({
			signedIn: true,
		});
		const grok = harness('grok', 'builder');
		mkdirSync(grok, {recursive: true});
		await expect(checkConfig(fake.tools, paths, device, 'grok', grok, SETTING)).resolves.toMatchObject({
			cli: path.join(deviceHome(), '.grok', 'bin', 'grok'),
			version: '1.0.46',
			signedIn: false,
		});
		writeFileSync(path.join(grok, 'auth.json'), '{}');
		await expect(checkConfig(fake.tools, paths, device, 'grok', grok, SETTING)).resolves.toMatchObject({
			signedIn: true,
		});
		const agy = harness('antigravity', 'builder');
		mkdirSync(agy, {recursive: true});
		await expect(checkConfig(fake.tools, paths, device, 'antigravity', agy, SETTING)).resolves.toMatchObject({
			cli: path.join(deviceHome(), '.local', 'bin', 'agy'),
			version: '1.5.28',
			signedIn: false,
		});
		mkdirSync(path.join(agy, '.gemini'));
		writeFileSync(path.join(agy, '.gemini', 'test-signed-in'), '');
		await expect(checkConfig(fake.tools, paths, device, 'antigravity', agy, SETTING)).resolves.toMatchObject({
			signedIn: true,
		});
		// Its own ~/.gemini, with the account's home; one too old is never asked whether it is signed in.
		mkdirSync(path.join(deviceHome(), '.gemini'));
		await expect(
			checkConfig(fake.tools, paths, device, 'antigravity', path.join(deviceHome(), '.gemini'), SETTING),
		).resolves.toMatchObject({signedIn: false});
		writeFileSync(path.join(deviceHome(), '.test-agy-version'), '1.5.25\n');
		await expect(checkConfig(fake.tools, paths, device, 'antigravity', agy, SETTING)).resolves.toMatchObject({
			version: '1.5.25',
			signedIn: null,
			problem: 'too-old',
		});
		const runs = cliRuns(log);
		const agyRuns = runs.filter(([cli]) => cli === 'agy');
		expect(agyRuns.map(([, args, agyHome]) => [args, agyHome])).toEqual([
			['--version', agy],
			['login --status', agy],
			['--version', agy],
			['login --status', agy],
			['--version', deviceHome()],
			['login --status', deviceHome()],
			['--version', agy],
		]);
		// Every agy there ran with its sign-in kept in the folder and without updating itself.
		expect(agyRuns.every(([, , , file, update]) => file === 'true' && update === 'true')).toBe(true);
		expect(runs.filter(([cli]) => cli === 'codex').every(([, , folder]) => folder === codex)).toBe(true);
		// The folder and its environment went there only in the script on ssh's standard input.
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL)).toBe(true);
	});

	it('reads no version there from an agy whose `--version` fails, and then never asks its status', async () => {
		const device = setDevice();
		const log = platformClis();
		// In place of platformClis' agy: its `--version` prints a version new enough, then fails; anything else
		// would say it is signed in.
		executable(
			path.join(deviceHome(), '.local', 'bin', 'agy'),
			`#!/bin/sh\nprintf 'agy\\t%s\\n' "$*" >> '${log}'\n[ "$*" = --version ] && { echo 1.5.28; exit 1; }\nexit 0\n`,
		);
		const agy = harness('antigravity', 'builder');
		mkdirSync(agy, {recursive: true});
		await expect(checkConfig(fake.tools, paths, device, 'antigravity', agy, SETTING)).resolves.toMatchObject({
			version: null,
			signedIn: null,
			problem: 'unknown',
		});
		expect(cliRuns(log).map(([, args]) => args)).toEqual(['--version']);
	});

	it('refuses a folder the device doesn’t offer for that platform, and says when the CLI isn’t there', async () => {
		const device = setDevice();
		platformClis();
		const inner = path.join(harness('codex', 'builder'), 'inner');
		mkdirSync(inner, {recursive: true});
		mkdirSync(harness('grok', 'builder'), {recursive: true});
		const elsewhere = path.join(deviceHome(), 'elsewhere');
		mkdirSync(elsewhere);
		// The folder the device offers is Writer: writer isn't it, also on a volume that ignores case.
		mkdirSync(harness('codex', 'Writer'));
		for (const folder of [
			inner,
			elsewhere,
			harness('codex', 'later'),
			harness('grok', 'builder'),
			harness('codex', 'writer'),
		]) {
			await expect(checkConfig(fake.tools, paths, device, 'codex', folder, SETTING)).rejects.toThrow('Unknown config');
		}
		expect(cliRuns(path.join(world, 'cli-runs.log'))).toEqual([]);
		const bare = setDevice();
		mkdirSync(harness('codex', 'builder'), {recursive: true});
		await expect(
			checkConfig(fake.tools, paths, bare, 'codex', harness('codex', 'builder'), SETTING),
		).resolves.toMatchObject({
			cli: null,
			signedIn: null,
			problem: 'missing-cli',
		});
		await expect(
			checkConfig(fake.tools, paths, setDevice({offline: true}), 'codex', harness('codex', 'builder'), SETTING),
		).rejects.toThrow(/^Couldn’t reach studio: /);
	});

	it('makes no config there through a harness/<platform> that is a link', async () => {
		const device = setDevice();
		const outside = path.join(deviceHome(), 'outside');
		mkdirSync(outside);
		mkdirSync(path.join(deviceHome(), 'SoloCrew', 'harness'), {recursive: true});
		symlinkSync(outside, path.join(deviceHome(), 'SoloCrew', 'harness', 'codex'));
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [], 'codex')).resolves.toEqual({
			outcome: 'failed',
			reason: `${path.join(deviceHome(), 'SoloCrew', 'harness', 'codex')} isn’t a folder of the SoloCrew folder’s own`,
		});
		expect(readdirSync(outside)).toEqual([]);
	});

	it('makes harness/<platform>/<name> there, and a Grok config’s config.toml only when none is there', async () => {
		const device = setDevice();
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [], 'codex')).resolves.toEqual({
			outcome: 'created',
			config: harness('codex', 'writer'),
			configs: [harness('codex', 'writer')],
		});
		expect(statSync(harness('codex', 'writer')).mode & 0o777).toBe(0o700);
		expect(readdirSync(harness('codex', 'writer'))).toEqual([]);
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [], 'grok')).resolves.toMatchObject({
			outcome: 'created',
			config: harness('grok', 'writer'),
		});
		const toml = path.join(harness('grok', 'writer'), 'config.toml');
		expect(readFileSync(toml, 'utf8')).toBe(GROK_CONFIG);
		expect(statSync(toml).mode & 0o777).toBe(0o644);
		expect(readdirSync(harness('grok', 'writer'))).toEqual(['config.toml']);
		writeFileSync(toml, '[marketplace]\nmine = true\n');
		await expect(newDeviceConfig(fake.tools, paths, device, 'writer', [], 'grok')).resolves.toMatchObject({
			outcome: 'exists',
		});
		expect(readFileSync(toml, 'utf8')).toBe('[marketplace]\nmine = true\n');
		// One made by hand, in another case where the volume ignores it, gets it too.
		mkdirSync(harness('grok', 'Byhand'));
		await expect(newDeviceConfig(fake.tools, paths, device, 'byhand', [], 'grok')).resolves.toMatchObject({
			outcome: CASE_INSENSITIVE ? 'exists' : 'created',
		});
		expect(existsSync(path.join(harness('grok', CASE_INSENSITIVE ? 'Byhand' : 'byhand'), 'config.toml'))).toBe(true);
		// One that leads to the account's own ~/.grok gets none, and that one is offered first.
		mkdirSync(path.join(deviceHome(), '.grok'));
		symlinkSync(path.join(deviceHome(), '.grok'), harness('grok', 'linked'));
		const linked = await newDeviceConfig(fake.tools, paths, device, 'linked', [], 'grok');
		expect(linked).toMatchObject({outcome: 'exists', config: harness('grok', 'linked')});
		expect(linked.outcome === 'exists' ? linked.configs[0] : null).toBe(path.join(deviceHome(), '.grok'));
		expect(readdirSync(path.join(deviceHome(), '.grok'))).toEqual([]);
		// Nor does one that is a link to another folder there, nor that folder.
		mkdirSync(harness('grok', 'other'));
		symlinkSync(harness('grok', 'other'), harness('grok', 'alias'));
		await expect(newDeviceConfig(fake.tools, paths, device, 'alias', [], 'grok')).resolves.toMatchObject({
			outcome: 'exists',
			config: harness('grok', 'alias'),
		});
		expect(readdirSync(harness('grok', 'other'))).toEqual([]);
	});

	it('lists every platform’s configs there and writes AGENTS.md and .gemini/AGENTS.md, skills linked at each depth', async () => {
		const device = setDevice();
		rmSync(here(), {recursive: true, force: true});
		const config: SoloCrewConfig = {workspace: here(), claudeConfigs: [], sprite: null, agents: [], devices: [device]};
		await writeSoloCrewConfig(paths, config);
		mkdirSync(path.join(deviceHome(), '.codex'));
		for (const platform of ['codex', 'antigravity']) mkdirSync(harness(platform, 'builder'), {recursive: true});
		mkdirSync(path.join(here(), 'configs'), {recursive: true});
		writeFileSync(path.join(here(), 'configs', 'INSTRUCTIONS.md'), 'Shared.\n');
		for (const there of [path.join(here(), 'configs'), path.join(deviceHome(), 'SoloCrew', 'configs')]) {
			mkdirSync(path.join(there, 'builder', 'skills', 'review'), {recursive: true});
			writeFileSync(path.join(there, 'builder', 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\n');
		}
		const listed = await configsOnDevice(fake.tools, paths, device, config, []);
		if (listed.outcome !== 'listed') throw new Error(listed.reason);
		const others = listed.configs.filter(({platform}) => platform !== 'claude');
		expect(
			others.map(({path: folder, platform, name, exists, instructions}) => [
				platform,
				folder,
				name,
				exists,
				instructions,
			]),
		).toEqual([
			['codex', path.join(deviceHome(), '.codex'), null, true, null],
			['codex', harness('codex', 'builder'), 'builder', true, 'stale'],
			['antigravity', harness('antigravity', 'builder'), 'builder', true, 'stale'],
		]);
		const applied = await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(applied).toMatchObject({outcome: 'applied', reason: null});
		expect(applied.configs.map(({platform, instructions, skills}) => [platform, instructions, skills])).toEqual([
			['codex', 'current', [{skill: 'review', state: 'linked'}]],
			['antigravity', 'current', [{skill: 'review', state: 'linked'}]],
		]);
		const text = composeInstructions('builder', 'Shared.\n', '');
		expect(readFileSync(path.join(harness('codex', 'builder'), 'AGENTS.md'), 'utf8')).toBe(text);
		expect(readFileSync(path.join(harness('antigravity', 'builder'), '.gemini', 'AGENTS.md'), 'utf8')).toBe(text);
		const deep = path.join(harness('antigravity', 'builder'), '.gemini', 'config', 'skills', 'review');
		expect(readlinkSync(deep)).toBe('../../../../../../configs/builder/skills/review');
		expect(readFileSync(path.join(deep, 'SKILL.md'), 'utf8')).toContain('review');
		expect(readlinkSync(path.join(harness('codex', 'builder'), 'skills', 'review'))).toBe(
			'../../../../configs/builder/skills/review',
		);
		// Applied again, nothing is left to change: one read, no write.
		rmSync(path.join(world, 'ssh.jsonl'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(sshCalls()).toHaveLength(1);
	});

	it('never writes through a .gemini there that is a link, nor makes a folder through it', async () => {
		const device = setDevice();
		rmSync(here(), {recursive: true, force: true});
		const config: SoloCrewConfig = {workspace: here(), claudeConfigs: [], sprite: null, agents: [], devices: [device]};
		await writeSoloCrewConfig(paths, config);
		mkdirSync(path.join(here(), 'configs'), {recursive: true});
		writeFileSync(path.join(here(), 'configs', 'INSTRUCTIONS.md'), 'Shared.\n');
		const theirs = path.join(deviceHome(), '.gemini');
		mkdirSync(theirs);
		writeFileSync(path.join(theirs, 'AGENTS.md'), 'Global, by hand.\n');
		mkdirSync(harness('antigravity', 'builder'), {recursive: true});
		symlinkSync(theirs, path.join(harness('antigravity', 'builder'), '.gemini'));
		for (const replaceEdited of [false, true]) {
			await expect(
				applyOnDevice(fake.tools, paths, device, config, everyConfig, replaceEdited, 'antigravity'),
			).resolves.toMatchObject({
				outcome: 'applied',
				configs: [{platform: 'antigravity', instructions: 'edited'}],
			});
		}
		expect(readdirSync(theirs)).toEqual(['AGENTS.md']);
		// A folder change the app planned before the link came stops the script there.
		const answer = await changeOnDevice(fake.tools, paths, device, [
			{kind: 'folder', file: path.join(harness('antigravity', 'builder'), '.gemini')},
			{kind: 'put', file: path.join(theirs, 'AGENTS.md'), sum: 'missing', mode: 0o644, text: 'SoloCrew’s.\n'},
		]);
		expect(answer).toMatchObject({ok: false, reason: expect.stringContaining('Couldn’t change')});
		expect(readFileSync(path.join(theirs, 'AGENTS.md'), 'utf8')).toBe('Global, by hand.\n');
	});

	it('stops at a config folder there made a link after it was read, before anything is written where it leads', async () => {
		const device = setDevice();
		// Another folder of the SoloCrew folder there takes builder's place: inside it, but not that very folder.
		const other = harness('codex', 'other');
		mkdirSync(other, {recursive: true});
		symlinkSync(other, harness('codex', 'builder'));
		const answer = await changeOnDevice(fake.tools, paths, device, [
			{kind: 'config', file: harness('codex', 'builder')},
			{kind: 'folder', file: path.join(harness('codex', 'builder'), 'skills')},
			{
				kind: 'put',
				file: path.join(harness('codex', 'builder'), 'AGENTS.md'),
				sum: 'missing',
				mode: 0o644,
				text: 'SoloCrew’s.\n',
			},
		]);
		expect(answer).toMatchObject({ok: false, reason: expect.stringContaining('Couldn’t change')});
		expect(readdirSync(other)).toEqual([]);
	});
});

describe.skipIf(!MAC)('connectors on a device', () => {
	const harness = (name: string) => path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', name);
	const here = () => path.join(root, 'user', 'SoloCrew');
	const key = (name: string) => `\${${name}}`;
	const FIGMA = {name: 'figma', transport: 'http', url: 'https://mcp.figma.com/mcp', catalog: 'figma'};
	const SENTRY = {
		name: 'sentry',
		transport: 'http',
		url: 'https://mcp.sentry.dev/mcp',
		headers: {Authorization: `Bearer ${key('SENTRY_TOKEN')}`},
	};

	function list(name: string, connectors: Array<unknown>): void {
		const file = path.join(here(), 'configs', name, 'connectors.json');
		mkdirSync(path.dirname(file), {recursive: true});
		writeFileSync(file, JSON.stringify({version: 1, connectors}));
	}

	/** A managed config there with these servers of the user's own in its Claude state file. */
	function configThere(name: string, servers: Record<string, unknown> = {}): string {
		mkdirSync(harness(name), {recursive: true});
		writeFileSync(path.join(harness(name), '.claude.json'), JSON.stringify({mcpServers: servers}));
		return harness(name);
	}

	async function paired(device: SoloCrewDeviceRecord): Promise<SoloCrewConfig> {
		rmSync(here(), {recursive: true, force: true});
		const config: SoloCrewConfig = {workspace: here(), claudeConfigs: [], sprite: null, agents: [], devices: [device]};
		await writeSoloCrewConfig(paths, config);
		return config;
	}

	const serversThere = (folder: string) =>
		JSON.parse(readFileSync(path.join(folder, '.claude.json'), 'utf8')).mcpServers as Record<string, unknown>;
	const recordFile = (folder: string) => path.join(folder, '.solocrew-connectors.json');
	// The names a config's record there says the app wrote, in order.
	const recordThere = (folder: string) =>
		Object.keys(JSON.parse(readFileSync(recordFile(folder), 'utf8')).written).sort();
	const callsThere = (folder: string): Array<{args: Array<string>; cwd: string; config: string | null}> => {
		const file = path.join(folder, 'test-mcp-calls.jsonl');
		return existsSync(file)
			? readFileSync(file, 'utf8')
					.trim()
					.split('\n')
					.map((line) => JSON.parse(line))
			: [];
	};

	// The names in the record there as each add or removal found it (null: no record).
	const recordsSeen = (folder: string): Array<{name: string; written: Array<string> | null}> =>
		readFileSync(path.join(folder, 'test-mcp-records.jsonl'), 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line))
			.map(({name, record}) => ({name, written: record === null ? null : Object.keys(record.written).sort()}));

	it('writes the list there with claude in an empty folder of its own, records it, and leaves the user’s own', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [FIGMA, SENTRY, {name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp'}]);
		const theirs = {type: 'http', url: 'https://notion.example.com/theirs'};
		const folder = configThere('builder', {notion: theirs});
		const applied = await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(applied).toMatchObject({device: device.id, outcome: 'applied', reason: null});
		expect(serversThere(folder)).toEqual({
			notion: theirs,
			figma: {type: 'http', url: FIGMA.url},
			sentry: {type: 'http', url: SENTRY.url, headers: SENTRY.headers},
		});
		// Each with the fingerprint of what was written, as this Mac's records are.
		expect(JSON.parse(readFileSync(recordFile(folder), 'utf8'))).toEqual({
			version: 1,
			written: {
				figma: fingerprintOf({type: 'http', url: FIGMA.url}),
				sentry: fingerprintOf({type: 'http', url: SENTRY.url, headers: SENTRY.headers}),
			},
		});
		const neutral = path.join(deviceHome(), '.solocrew', 'data', 'connector-check');
		expect(statSync(neutral).mode & 0o777).toBe(0o700);
		expect(callsThere(folder)).toEqual(
			['figma', 'sentry'].map((name) => ({
				args: ['mcp', 'add-json', '-s', 'user', name, expect.any(String)],
				cwd: realpathSync(neutral),
				config: folder,
			})),
		);
		// Recorded there around every step, an add before it runs, as each found it: a script cut short leaves
		// nothing unrecorded.
		expect(recordsSeen(folder)).toEqual([
			{name: 'figma', written: ['figma']},
			{name: 'sentry', written: ['figma', 'sentry']},
		]);
		// The JSON went as one value of the fixed script, ${NAME} left for Claude Code.
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL)).toBe(true);
		expect(readFileSync(path.join(folder, '.claude.json'), 'utf8')).toContain(key('SENTRY_TOKEN'));
		// The list changed: sentry's address replaced, figma taken off; the user's notion stays.
		list('builder', [{...SENTRY, url: 'https://eu.sentry.example.com/mcp'}]);
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		rmSync(path.join(folder, 'test-mcp-records.jsonl'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(callsThere(folder).map((call) => call.args.slice(1, 5))).toEqual([
			['remove', '-s', 'user', 'figma'],
			['remove', '-s', 'user', 'sentry'],
			['add-json', '-s', 'user', 'sentry'],
		]);
		// A removal that worked takes its name away at once; the replacement's add records it again first.
		expect(recordsSeen(folder)).toEqual([
			{name: 'figma', written: ['figma', 'sentry']},
			{name: 'sentry', written: ['sentry']},
			{name: 'sentry', written: ['sentry']},
		]);
		expect(Object.keys(serversThere(folder)).sort()).toEqual(['notion', 'sentry']);
		expect(recordThere(folder)).toEqual(['sentry']);
		// Nothing to do: claude doesn't run, and nothing is written.
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		rmSync(path.join(world, 'ssh.jsonl'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(callsThere(folder)).toEqual([]);
		expect(sshCalls()).toHaveLength(2);
		// The list emptied: the app's server goes, and so does the record, so the name costs nothing again.
		list('builder', []);
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(Object.keys(serversThere(folder))).toEqual(['notion']);
		expect(existsSync(path.join(folder, '.solocrew-connectors.json'))).toBe(false);
		rmSync(path.join(world, 'ssh.jsonl'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(sshCalls()).toHaveLength(1);
	});

	it('leaves a server there the app wrote and the user changed since, and never writes a record through a link', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [FIGMA]);
		const folder = configThere('builder');
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		const theirs = {type: 'http', url: 'https://figma.example.com/theirs'};
		writeFileSync(path.join(folder, '.claude.json'), JSON.stringify({mcpServers: {figma: theirs}}));
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(callsThere(folder)).toEqual([]);
		expect(serversThere(folder)).toEqual({figma: theirs});
		expect(existsSync(recordFile(folder))).toBe(false);
		list('builder', []);
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(serversThere(folder)).toEqual({figma: theirs});
		// A record that is a link is never read or written through: never taken for no record either, so the
		// config is refused, even once its list is emptied, and its listing fails.
		const elsewhere = path.join(deviceHome(), 'elsewhere.json');
		writeFileSync(elsewhere, 'theirs');
		symlinkSync(elsewhere, recordFile(folder));
		list('builder', [SENTRY]);
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'), {force: true});
		const refused = {outcome: 'failed', reason: 'builder: its record can’t be read'};
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject(refused);
		list('builder', []);
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject(refused);
		expect(readFileSync(elsewhere, 'utf8')).toBe('theirs');
		expect(callsThere(folder)).toEqual([]);
		expect(serversThere(folder)).toEqual({figma: theirs});
		await expect(connectorsOnDevice(fake.tools, paths, device, here(), folder, [])).resolves.toEqual({
			outcome: 'failed',
			reason: 'Its record can’t be read',
		});
		// Nor is one whose target is gone, or a folder.
		rmSync(elsewhere);
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject(refused);
		rmSync(recordFile(folder));
		mkdirSync(recordFile(folder));
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject(refused);
	});

	it('writes nothing for a config that isn’t that very managed folder any more, nor runs claude there', async () => {
		const device = setDevice();
		await paired(device);
		// The managed folder became a link to a folder of the user's between the read and the write.
		const elsewhere = path.join(deviceHome(), 'elsewhere');
		mkdirSync(elsewhere, {recursive: true});
		writeFileSync(path.join(elsewhere, '.claude.json'), JSON.stringify({mcpServers: {}}));
		mkdirSync(path.dirname(harness('builder')), {recursive: true});
		symlinkSync(elsewhere, harness('builder'));
		const form = {type: 'http', url: FIGMA.url};
		const add = {op: 'add', name: 'figma', json: JSON.stringify(form), fingerprint: fingerprintOf(form)} as const;
		const values = [PROBE_SCRIPT, DEVICE_SETTING.brewDirs, ...writeValues(harness('builder'), new Map(), [add])];
		const answer = await askDevice(fake.tools, paths, device, WRITE_CONNECTORS, values);
		expect(answer.ok && answer.values.get('failed:0')).toEqual(['\tIt isn’t a config SoloCrew manages there']);
		expect(callsThere(elsewhere)).toEqual([]);
		expect(serversThere(elsewhere)).toEqual({});
		expect(existsSync(recordFile(elsewhere))).toBe(false);
	});

	it('costs no other ssh for a name without a list where the app wrote nothing', async () => {
		const device = setDevice();
		const config = await paired(device);
		configThere('builder', {linear: {type: 'http', url: 'https://mcp.linear.app/mcp'}});
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject({
			outcome: 'applied',
		});
		expect(sshCalls()).toHaveLength(1);
	});

	it('says what claude refused there, without its address, and records only what was written', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [FIGMA, SENTRY]);
		const folder = configThere('builder');
		writeFileSync(path.join(folder, 'test-mcp-refuse.json'), JSON.stringify(['sentry']));
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject({
			outcome: 'failed',
			reason: 'builder: sentry: Couldn’t add sentry: refused by …',
			configs: [expect.objectContaining({name: 'builder'})],
		});
		// Recorded while it ran, taken away once it failed.
		expect(recordsSeen(folder).at(-1)).toEqual({name: 'sentry', written: ['figma', 'sentry']});
		expect(recordThere(folder)).toEqual(['figma']);
	});

	it('keeps a server there claude couldn’t remove the app’s, adds no replacement over it, and tries again next time', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [SENTRY]);
		const folder = configThere('builder');
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		const old = serversThere(folder).sentry;
		const fingerprint = () => JSON.parse(readFileSync(recordFile(folder), 'utf8')).written.sentry;
		const recorded = fingerprint();
		list('builder', [{...SENTRY, url: 'https://eu.sentry.example.com/mcp'}]);
		writeFileSync(path.join(folder, 'test-mcp-refuse-remove.json'), JSON.stringify(['sentry']));
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject({
			outcome: 'failed',
			reason: 'builder: sentry: Couldn’t remove sentry: its config is locked',
		});
		expect(callsThere(folder).map((call) => call.args[1])).toEqual(['remove']);
		expect(serversThere(folder).sentry).toEqual(old);
		expect(fingerprint()).toBe(recorded);
		// Once claude can, the next apply replaces it.
		rmSync(path.join(folder, 'test-mcp-refuse-remove.json'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(serversThere(folder).sentry).toMatchObject({url: 'https://eu.sentry.example.com/mcp'});
	});

	it('adds nothing there whose record can’t be saved first', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [FIGMA]);
		const folder = configThere('builder');
		// A folder it may not write in.
		chmodSync(folder, 0o555);
		try {
			await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject({
				outcome: 'failed',
				reason: 'builder: Couldn’t write its record',
			});
		} finally {
			chmodSync(folder, 0o755);
		}
		expect(callsThere(folder)).toEqual([]);
		expect(serversThere(folder)).toEqual({});
	});

	it('applies the other names there when one name’s list can’t be read', async () => {
		const device = setDevice();
		await paired(device);
		list('builder', [FIGMA]);
		list('writer', [FIGMA]);
		configThere('builder');
		const writer = configThere('writer');
		const file = path.join(here(), 'configs', 'builder', 'connectors.json');
		chmodSync(file, 0o000);
		try {
			await expect(
				applyConnectorsOnDevice(
					fake.tools,
					paths,
					device,
					here(),
					path.dirname(writer),
					['builder', 'writer'],
					new Set(),
				),
			).resolves.toEqual({
				reason: 'builder: configs/builder/connectors.json isn’t a list SoloCrew can read',
				unreachable: false,
			});
		} finally {
			chmodSync(file, 0o644);
		}
		expect(Object.keys(serversThere(writer))).toEqual(['figma']);
		expect(serversThere(harness('builder'))).toEqual({});
	});

	it('changes nothing there for a config whose record can’t be read, and says so', async () => {
		const device = setDevice();
		const config = await paired(device);
		const figma = {type: 'http', url: FIGMA.url};
		list('builder', [FIGMA, {name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp'}]);
		const folder = configThere('builder', {figma});
		// Taken for no record, figma would be the user's and the record written over without it.
		const record = JSON.stringify({version: 1, written: {figma: fingerprintOf(figma)}});
		writeFileSync(recordFile(folder), record);
		chmodSync(recordFile(folder), 0o000);
		try {
			await expect(applyOnDevice(fake.tools, paths, device, config, named('builder'))).resolves.toMatchObject({
				outcome: 'failed',
				reason: 'builder: its record can’t be read',
			});
			expect(callsThere(folder)).toEqual([]);
			await expect(connectorsOnDevice(fake.tools, paths, device, here(), folder, [])).resolves.toEqual({
				outcome: 'failed',
				reason: 'Its record can’t be read',
			});
			await expect(
				call(SOLOCREW_CHANNELS.adoptConnector, {device: device.id, config: folder, server: 'figma'}),
			).resolves.toEqual({outcome: 'refused', reason: 'Its record can’t be read'});
		} finally {
			chmodSync(recordFile(folder), 0o600);
		}
		expect(readFileSync(recordFile(folder), 'utf8')).toBe(record);
		expect(serversThere(folder)).toEqual({figma});
	});

	it('looks at a config this Mac gave a record even when an earlier read there says it has none', async () => {
		const device = setDevice();
		await paired(device);
		list('builder', [FIGMA]);
		const folder = configThere('builder');
		const apply = () =>
			applyConnectorsOnDevice(fake.tools, paths, device, here(), path.dirname(folder), ['builder'], new Set());
		await expect(apply()).resolves.toBeNull();
		expect(recordThere(folder)).toEqual(['figma']);
		// A second apply whose read there came before the first one's record, the list emptied meanwhile.
		list('builder', []);
		await expect(apply()).resolves.toBeNull();
		expect(serversThere(folder)).toEqual({});
		expect(existsSync(recordFile(folder))).toBe(false);
		// Its record gone, the name costs nothing again.
		rmSync(path.join(world, 'ssh.jsonl'));
		await apply();
		expect(sshCalls()).toHaveLength(0);
	});

	it('says a device that stops answering before its connectors are written is unreachable, not failed', async () => {
		const device = setDevice();
		await paired(device);
		list('builder', [FIGMA]);
		const folder = configThere('builder');
		const answers = path.join(world, 'devices', `${STUDIO}.json`);
		const before = readFileSync(answers, 'utf8');
		writeFileSync(answers, JSON.stringify({...JSON.parse(before), offline: true}));
		try {
			await expect(
				applyConnectorsOnDevice(fake.tools, paths, device, here(), path.dirname(folder), ['builder'], new Set()),
			).resolves.toEqual({reason: expect.stringContaining('Operation timed out'), unreachable: true});
		} finally {
			writeFileSync(answers, before);
		}
		expect(serversThere(folder)).toEqual({});
	});

	/** That device's key store, with SENTRY_TOKEN, and FIGMA_TOKEN a link; this Mac holds SENTRY_TOKEN too. */
	async function storeKeys(): Promise<void> {
		const keys = path.join(deviceHome(), '.solocrew', 'data', 'keys');
		mkdirSync(keys, {recursive: true, mode: 0o700});
		writeFileSync(path.join(keys, 'SENTRY_TOKEN'), 'the-sentry-value', {mode: 0o600});
		writeFileSync(path.join(deviceHome(), 'elsewhere'), 'the-figma-value');
		symlinkSync(path.join(deviceHome(), 'elsewhere'), path.join(keys, 'FIGMA_TOKEN'));
		await setKeyHere(paths, 'SENTRY_TOKEN', 'the-sentry-value');
	}
	const seen = (...lines: Array<Record<string, boolean>>) => lines.map((line) => `${JSON.stringify(line)}\n`).join('');

	it('lists a config there with the keys that Mac holds for its connectors, never through a link, never showing one', async () => {
		const device = setDevice();
		await paired(device);
		list('builder', [SENTRY, {...FIGMA, headers: {Authorization: `Bearer ${key('FIGMA_TOKEN')}`}}]);
		const folder = configThere('builder', {sentry: {type: 'http', url: SENTRY.url, headers: SENTRY.headers}});
		await storeKeys();
		writeFileSync(path.join(folder, 'test-mcp-env.json'), JSON.stringify(['SENTRY_TOKEN', 'FIGMA_TOKEN']));
		// A server's error that echoes the key it was given.
		writeFileSync(
			path.join(folder, 'test-mcp-status.json'),
			JSON.stringify({sentry: '✘ Failed to connect — HTTP 401: the-sentry-value was refused'}),
		);
		await expect(connectorsOnDevice(fake.tools, paths, device, here(), folder, [])).resolves.toMatchObject({
			outcome: 'listed',
			servers: [expect.objectContaining({name: 'sentry', status: 'failed', reason: 'HTTP 401: … was refused'})],
		});
		// A link there by a managed config's name, to another config, gets none of its name's keys.
		list('linked', [SENTRY]);
		symlinkSync(folder, harness('linked'));
		await expect(connectorsOnDevice(fake.tools, paths, device, here(), harness('linked'), [])).resolves.toMatchObject({
			outcome: 'listed',
			connectors: null,
		});
		expect(readFileSync(path.join(folder, 'test-mcp-env-seen.jsonl'), 'utf8')).toBe(
			seen({SENTRY_TOKEN: true, FIGMA_TOKEN: false}, {SENTRY_TOKEN: false, FIGMA_TOKEN: false}),
		);
		expect(fake.logs.join('\n')).not.toMatch(/the-sentry-value|the-figma-value/);
	});

	it('takes out of a reason there the key that device gave claude, an old one this Mac no longer has', async () => {
		const device = setDevice();
		await paired(device);
		list('builder', [SENTRY]);
		const folder = configThere('builder', {sentry: {type: 'http', url: SENTRY.url, headers: SENTRY.headers}});
		// Changed on this Mac while that device slept: it still holds the old value.
		const keys = path.join(deviceHome(), '.solocrew', 'data', 'keys');
		mkdirSync(keys, {recursive: true, mode: 0o700});
		writeFileSync(path.join(keys, 'SENTRY_TOKEN'), 'old-sentry-value', {mode: 0o600});
		await setKeyHere(paths, 'SENTRY_TOKEN', 'new-sentry-value');
		writeFileSync(
			path.join(folder, 'test-mcp-status.json'),
			JSON.stringify({sentry: '✘ Failed to connect — HTTP 401: old-sentry-value was refused'}),
		);
		const read = await connectorsOnDevice(fake.tools, paths, device, here(), folder, []);
		expect(read).toMatchObject({
			outcome: 'listed',
			servers: [expect.objectContaining({name: 'sentry', status: 'failed', reason: 'HTTP 401: … was refused'})],
		});
		expect(JSON.stringify(read)).not.toContain('old-sentry-value');
		expect(fake.logs.join('\n')).not.toContain('old-sentry-value');
	});

	it('keeps a server there whose entry has since broken a rule, until the entry is fixed or taken away', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [FIGMA, SENTRY]);
		const folder = configThere('builder');
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		const written = serversThere(folder).sentry;
		// A literal header: the entry is skipped, and its server stays as the app wrote it.
		list('builder', [FIGMA, {...SENTRY, headers: {Authorization: 'Bearer literal'}}]);
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(callsThere(folder)).toEqual([]);
		expect(serversThere(folder).sentry).toEqual(written);
		expect(recordThere(folder)).toEqual(['figma', 'sentry']);
		await expect(connectorsOnDevice(fake.tools, paths, device, here(), folder, [])).resolves.toMatchObject({
			servers: expect.arrayContaining([expect.objectContaining({name: 'sentry', source: 'solocrew'})]),
			problems: [expect.stringContaining('sentry: the header Authorization holds a value of its own')],
		});
		// Taken away, it goes.
		list('builder', [FIGMA]);
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		expect(Object.keys(serversThere(folder))).toEqual(['figma']);
		expect(recordThere(folder)).toEqual(['figma']);
	});

	it('reads a config’s servers there for the window, hosts and states only', async () => {
		const device = setDevice();
		const config = await paired(device);
		list('builder', [FIGMA, {name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp'}]);
		const folder = configThere('builder', {
			notion: {type: 'http', url: 'https://mcp.notion.com/mcp?token=theirs-secret'},
		});
		await applyOnDevice(fake.tools, paths, device, config, named('builder'));
		writeFileSync(path.join(folder, 'test-mcp-status.json'), JSON.stringify({figma: '✔ Connected'}));
		writeFileSync(
			path.join(folder, 'test-mcp-extra.json'),
			JSON.stringify(['plugin:sentry:sentry: https://mcp.sentry.dev/mcp/secret-path (HTTP) - ✔ Connected']),
		);
		const read = await connectorsOnDevice(fake.tools, paths, device, here(), folder, []);
		expect(read).toEqual({
			outcome: 'listed',
			servers: [
				expect.objectContaining({name: 'notion', source: 'user', host: 'https://mcp.notion.com'}),
				expect.objectContaining({name: 'figma', source: 'solocrew', status: 'connected'}),
				expect.objectContaining({name: 'plugin:sentry:sentry', source: 'plugin', plugin: 'sentry'}),
			],
			connectors: [
				expect.objectContaining({name: 'figma', state: 'written'}),
				expect.objectContaining({name: 'notion', state: 'conflict'}),
			],
			problems: [],
		});
		expect(JSON.stringify(read)).not.toMatch(/secret|token/);
		// ~/.claude there is listed with its servers alone, claude run without CLAUDE_CONFIG_DIR.
		const own = path.join(deviceHome(), '.claude');
		mkdirSync(own);
		writeFileSync(
			path.join(deviceHome(), '.claude.json'),
			JSON.stringify({mcpServers: {linear: {type: 'http', url: 'https://mcp.linear.app/mcp'}}}),
		);
		await expect(connectorsOnDevice(fake.tools, paths, device, here(), own, [])).resolves.toMatchObject({
			outcome: 'listed',
			servers: [expect.objectContaining({name: 'linear', source: 'user'})],
			connectors: null,
		});
		expect(callsThere(own).at(-1)).toMatchObject({args: ['mcp', 'list'], config: null});
		await expect(connectorsOnDevice(fake.tools, paths, device, here(), '/Users/elsewhere/.claude', [])).rejects.toThrow(
			'Unknown Claude config',
		);
		await expect(
			connectorsOnDevice(fake.tools, paths, setDevice({offline: true}), here(), folder, []),
		).resolves.toMatchObject({outcome: 'unreachable'});
	});

	it('adds, adopts and removes through the settings API, applying the name on the device each time', async () => {
		const device = setDevice();
		await paired(device);
		const linear = {type: 'http', url: 'https://mcp.linear.app/mcp'};
		const folder = configThere('builder', {linear});
		const applied = expect.arrayContaining([expect.objectContaining({device: device.id, outcome: 'applied'})]);
		await expect(call(SOLOCREW_CHANNELS.addConnector, 'builder', {catalog: 'figma'})).resolves.toEqual({
			outcome: 'saved',
			applied,
		});
		expect(Object.keys(serversThere(folder)).sort()).toEqual(['figma', 'linear']);
		// "Let SoloCrew manage it": the user's own server, into the list as it is and recorded as the app's.
		await expect(
			call(SOLOCREW_CHANNELS.adoptConnector, {device: device.id, config: folder, server: 'linear'}),
		).resolves.toMatchObject({outcome: 'saved', applied});
		expect(recordThere(folder)).toEqual(['figma', 'linear']);
		const listed = JSON.parse(readFileSync(path.join(here(), 'configs', 'builder', 'connectors.json'), 'utf8'));
		expect(listed.connectors).toEqual([FIGMA, {name: 'linear', transport: 'http', url: linear.url}]);
		await expect(call(SOLOCREW_CHANNELS.connectors, device.id, folder)).resolves.toMatchObject({
			connectors: [
				expect.objectContaining({name: 'figma', state: 'written'}),
				expect.objectContaining({name: 'linear', state: 'written'}),
			],
		});
		// It is the app's now: taken off the list, it goes from the config.
		await expect(call(SOLOCREW_CHANNELS.removeConnector, 'builder', 'linear')).resolves.toMatchObject({
			outcome: 'saved',
		});
		expect(Object.keys(serversThere(folder))).toEqual(['figma']);
		await expect(
			call(SOLOCREW_CHANNELS.adoptConnector, {device: device.id, config: harness('steward'), server: 'figma'}),
		).resolves.toMatchObject({outcome: 'refused'});
		rmSync(path.join(world, 'ssh.jsonl'));
		await expect(
			call(SOLOCREW_CHANNELS.adoptConnector, {device: device.id, config: '/Users/elsewhere/.claude', server: 'x'}),
		).resolves.toEqual({outcome: 'refused', reason: 'SoloCrew doesn’t manage that config'});
		expect(existsSync(path.join(world, 'ssh.jsonl'))).toBe(false);
		await expect(call(SOLOCREW_CHANNELS.addConnector, 'not a name', {catalog: 'figma'})).rejects.toThrow(
			'Invalid config name',
		);
		await expect(call(SOLOCREW_CHANNELS.adoptConnector, {device: device.id, config: folder})).rejects.toThrow(
			'Invalid connector',
		);
		await expect(call(SOLOCREW_CHANNELS.connectors, 'local', '/Users/elsewhere/.claude')).rejects.toThrow(
			'Unknown Claude config',
		);
	});

	it('records an adopted server there once it can, the list kept meanwhile', async () => {
		const device = setDevice();
		await paired(device);
		const linear = {type: 'http', url: 'https://mcp.linear.app/mcp'};
		const folder = configThere('builder', {linear});
		// Its record can't be written (a folder it may not write in): the adoption says so, and the list keeps the
		// server.
		const adopt = () => call(SOLOCREW_CHANNELS.adoptConnector, {device: device.id, config: folder, server: 'linear'});
		chmodSync(folder, 0o555);
		try {
			await expect(adopt()).resolves.toEqual({
				outcome: 'refused',
				reason: 'Couldn’t record it as SoloCrew’s there: its record couldn’t be written; try again',
			});
		} finally {
			chmodSync(folder, 0o755);
		}
		const listed = () => JSON.parse(readFileSync(path.join(here(), 'configs', 'builder', 'connectors.json'), 'utf8'));
		expect(listed().connectors).toEqual([{name: 'linear', transport: 'http', url: linear.url}]);
		// Once it can, adopting it again records it.
		await expect(adopt()).resolves.toMatchObject({outcome: 'saved'});
		expect(recordThere(folder)).toEqual(['linear']);
		expect(listed().connectors).toHaveLength(1);
	});

	const ended = (id: string) =>
		vi.waitFor(() => expect(loginStatus(id).state).not.toBe('waiting'), {timeout: 10_000, interval: 100});

	it('signs in there over ssh, handing on the browser’s redirect from this Mac’s port', async () => {
		const device = setDevice();
		await paired(device);
		const folder = configThere('builder');
		const port = await freePort();
		writeFileSync(path.join(folder, 'test-login.json'), JSON.stringify({port, state: 'state-9'}));
		fake.logs.length = 0;
		const started = await startLoginOnDevice(fake.tools, paths, device, folder, 'figma', []);
		expect(started).toEqual({
			loginId: expect.any(String),
			url: expect.stringContaining('state=state-9'),
			port,
			needsPaste: false,
		});
		const get = (target: string) => fetch(`http://127.0.0.1:${port}${target}`);
		expect((await get('/elsewhere?state=state-9')).status).toBe(404);
		expect((await get('/callback?code=c&state=state-8')).status).toBe(404);
		const answered = await get('/callback?code=the-code&state=state-9');
		expect([answered.status, answered.headers.get('cache-control')]).toEqual([200, 'no-store']);
		expect(await answered.text()).toContain('You can close this tab');
		await ended(started.loginId);
		expect(loginStatus(started.loginId)).toEqual({state: 'signed-in', reason: null});
		expect(readFileSync(path.join(folder, 'test-login-lines.txt'), 'utf8')).toBe(
			`http://localhost:${port}/callback?code=the-code&state=state-9\n`,
		);
		expect(callsThere(folder)).toEqual([
			{
				args: ['mcp', 'login', 'figma', '--no-browser'],
				cwd: realpathSync(path.join(deviceHome(), '.solocrew', 'data', 'connector-check')),
				config: folder,
			},
		]);
		// The port is free again, and nothing of the sign-in was logged.
		await expect(get('/callback?code=again&state=state-9')).rejects.toThrow();
		expect(fake.logs.join('\n')).not.toMatch(/state-9|the-code/);
		expect(sshCalls().at(-1)?.argv).toEqual(expect.arrayContaining(['ServerAliveInterval=15']));
	});

	it('signs in there with the keys that device holds for its config’s connectors, never through a link, never showing one', async () => {
		const device = setDevice();
		await paired(device);
		const folder = configThere('builder');
		await storeKeys();
		writeFileSync(path.join(folder, 'test-mcp-env.json'), JSON.stringify(['SENTRY_TOKEN', 'FIGMA_TOKEN']));
		// The server refuses the code, its error echoing the key.
		const port = await freePort();
		writeFileSync(
			path.join(folder, 'test-login.json'),
			JSON.stringify({port, fail: 'The server said the-sentry-value is wrong'}),
		);
		fake.logs.length = 0;
		const signIn = (config: string) =>
			startLoginOnDevice(fake.tools, paths, device, config, 'figma', [], ['SENTRY_TOKEN', 'FIGMA_TOKEN']);
		const started = await signIn(folder);
		pasteLogin(started.loginId, `http://localhost:${port}/callback?code=the-code&state=state-1`);
		await ended(started.loginId);
		expect(loginStatus(started.loginId)).toEqual({state: 'failed', reason: 'The server said … is wrong'});
		// A link there by a managed config's name, to another config, gets none of them.
		symlinkSync(folder, harness('linked'));
		const linked = await signIn(harness('linked'));
		expect(readFileSync(path.join(folder, 'test-mcp-env-seen.jsonl'), 'utf8')).toBe(
			seen({SENTRY_TOKEN: true, FIGMA_TOKEN: false}, {SENTRY_TOKEN: false, FIGMA_TOKEN: false}),
		);
		// Cancelled, claude there ends too, before the test's folders go.
		const pid = Number(readFileSync(path.join(folder, 'test-login.pid'), 'utf8'));
		cancelLogin(linked.loginId);
		await vi.waitFor(
			() =>
				expect(() => {
					process.kill(pid, 0);
				}).toThrow(),
			{timeout: 10_000, interval: 100},
		);
		expect(fake.logs.join('\n')).not.toMatch(/the-sentry-value|the-figma-value/);
	});

	it('signs in with no keys a config shaped like a managed one in another SoloCrew folder inside that device’s', async () => {
		const device = setDevice();
		await paired(device);
		await storeKeys();
		const nested = path.join(deviceHome(), 'SoloCrew', 'x', 'SoloCrew', 'harness', 'claude', 'builder');
		mkdirSync(nested, {recursive: true});
		writeFileSync(path.join(nested, 'test-mcp-env.json'), JSON.stringify(['SENTRY_TOKEN']));
		writeFileSync(path.join(nested, 'test-login.json'), JSON.stringify({port: await freePort()}));
		// One of its agents' configs, so it is signed in there, with the keys of the name its path's shape gives.
		const started = await startLoginOnDevice(fake.tools, paths, device, nested, 'figma', [nested], ['SENTRY_TOKEN']);
		expect(readFileSync(path.join(nested, 'test-mcp-env-seen.jsonl'), 'utf8')).toBe(seen({SENTRY_TOKEN: false}));
		const pid = Number(readFileSync(path.join(nested, 'test-login.pid'), 'utf8'));
		cancelLogin(started.loginId);
		await vi.waitFor(
			() =>
				expect(() => {
					process.kill(pid, 0);
				}).toThrow(),
			{timeout: 10_000, interval: 100},
		);
	});

	it('answers a redirect that carries an error, or no code, as a sign-in that didn’t finish, and claude ends it', async () => {
		const device = setDevice();
		await paired(device);
		const folder = configThere('builder');
		const port = await freePort();
		writeFileSync(path.join(folder, 'test-login.json'), JSON.stringify({port, state: 'state-9'}));
		const started = await startLoginOnDevice(fake.tools, paths, device, folder, 'figma', []);
		const answered = await fetch(`http://127.0.0.1:${port}/callback?error=access_denied&state=state-9`);
		expect(answered.status).toBe(200);
		const page = await answered.text();
		expect(page).toContain('The sign-in didn’t finish');
		expect(page).not.toContain('access_denied');
		await ended(started.loginId);
		expect(loginStatus(started.loginId)).toEqual({
			state: 'failed',
			reason: 'Couldn\'t complete authentication for "figma": the sign-in was declined.',
		});
	});

	it('asks for the redirect to be pasted when this Mac’s port is taken, and ends claude there when cancelled', async () => {
		const device = setDevice();
		await paired(device);
		const folder = configThere('builder');
		const port = await freePort();
		writeFileSync(path.join(folder, 'test-login.json'), JSON.stringify({port}));
		const taken = net.createServer().listen(port, '127.0.0.1');
		try {
			const started = await startLoginOnDevice(fake.tools, paths, device, folder, 'figma', []);
			expect(started).toMatchObject({port, needsPaste: true});
			expect(() => pasteLogin(started.loginId, `http://localhost:${port}/callback?code=c&state=other`)).toThrow(
				/isn’t the address/,
			);
			pasteLogin(started.loginId, `http://localhost:${port}/callback?code=pasted&state=state-1`);
			await ended(started.loginId);
			expect(loginStatus(started.loginId).state).toBe('signed-in');
		} finally {
			taken.close();
		}
		const again = await startLoginOnDevice(fake.tools, paths, device, folder, 'figma', []);
		const pid = Number(readFileSync(path.join(folder, 'test-login.pid'), 'utf8'));
		expect(cancelLogin(again.loginId).state).toBe('cancelled');
		const alive = () => {
			try {
				process.kill(pid, 0);
				return true;
			} catch {
				return false;
			}
		};
		await vi.waitFor(() => expect(alive()).toBe(false), {timeout: 10_000, interval: 100});
		await expect(
			startLoginOnDevice(fake.tools, paths, device, '/Users/elsewhere/.claude', 'figma', []),
		).rejects.toThrow('Unknown Claude config');
	});
});

describe.skipIf(!MAC)('the settings API for devices', () => {
	it('checks a device agent’s config and folders on its device when saving, and keeps it on that device', async () => {
		const device = setDevice();
		const home = deviceHome();
		await writeSoloCrewConfig(paths, {
			workspace: path.join(root, 'user', 'SoloCrew'),
			claudeConfigs: [],
			sprite: null,
			agents: [],
			devices: [device],
		});
		const config = path.join(home, 'SoloCrew', 'harness', 'claude', 'steward');
		const main = path.join(home, 'SoloCrew', 'workspace', 'Writer');
		mkdirSync(main, {recursive: true});
		const first = {name: 'Writer', claudeConfig: config, mainFolder: main, device: device.id};
		const saved = (await call(SOLOCREW_CHANNELS.saveAgent, first)) as SoloCrewAgent;
		expect(saved).toMatchObject({device: device.id, mainFolder: main, claudeConfig: config});
		// A folder that isn't there on the device, a config it doesn't offer, a device not paired.
		await expect(
			call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, extraFolders: [path.join(home, 'gone')]}),
		).rejects.toThrow('An extra folder isn’t there');
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, claudeConfig: path.join(home, 'x')})).rejects.toThrow(
			'Invalid agent update',
		);
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {...first, name: 'Other', device: randomUUID()})).rejects.toThrow(
			'Unknown device',
		);
		// A channel isn't recorded for it while its device is removed, which would tie it there for good.
		const paired = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {...paired, devices: []});
		await expect(
			call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, ownerId: '5', apiUrl: API_URL, channelId: '4'}),
		).rejects.toThrow('Unknown device');
		await writeSoloCrewConfig(paths, paired);
		// Once its channel is made, it stays on its device.
		await call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, ownerId: '5', apiUrl: API_URL, channelId: '4'});
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, device: 'local'})).rejects.toThrow(
			'An agent stays on its device once its channel is made',
		);
		// Its config is the device's: this Mac's own aren't offered it, nor is it offered this Mac's agents.
		const state = (await call(SOLOCREW_CHANNELS.state)) as {claudeConfigs: Array<string>};
		expect(state.claudeConfigs).not.toContain(config);
		// A server on this Mac is one the device can't reach: refused when saved, and by a start of a record
		// that has one.
		const local = 'http://localhost:8088/api/v1';
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, apiUrl: local})).rejects.toThrow(
			'The agent’s server runs on this Mac, which its device can’t reach',
		);
		const written = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {
			...written,
			agents: written.agents.map((agent) => (agent.id === saved.id ? {...agent, apiUrl: local} : agent)),
		});
		await expect(call(SOLOCREW_CHANNELS.startAgent, saved.id)).resolves.toMatchObject({
			state: 'failed',
			problem: 'start-error',
			reason: 'The agent’s server runs on this Mac, which its device can’t reach',
		});
		await writeSoloCrewConfig(paths, written);
		// A change of what it starts with takes it off the device's login list, whose entry has the old
		// values, unless the save is refused; while the device can't be reached, the change is refused.
		const entry = path.join(home, '.solocrew', 'autostart', saved.id);
		mkdirSync(path.dirname(entry), {recursive: true});
		writeFileSync(entry, 'set --\n');
		await expect(
			call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, skipPermissions: true, extraFolders: [path.join(home, 'gone')]}),
		).rejects.toThrow('An extra folder isn’t there');
		expect(readFileSync(entry, 'utf8')).toBe('set --\n');
		await call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, skipPermissions: true});
		expect(existsSync(entry)).toBe(false);
		// A change of model provider alone does it too.
		writeFileSync(entry, 'set --\n');
		await call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, provider: 'lmstudio'});
		expect(existsSync(entry)).toBe(false);
		// And its form lists the models LM Studio has there: none, as the device has no LM Studio.
		await expect(call(SOLOCREW_CHANNELS.lmStudioModels, device.id)).resolves.toEqual({
			installed: false,
			models: [],
			reason: null,
		});
		// Its status comes from the device, which says when it can't be reached; then it may be running
		// there, so it isn't renamed.
		writeFileSync(path.join(world, 'devices', `${STUDIO}.json`), JSON.stringify({offline: true}));
		await expect(call(SOLOCREW_CHANNELS.agentStatus, saved.id)).resolves.toMatchObject({state: 'unreachable'});
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, name: 'Scribe'})).rejects.toThrow(
			'This Mac can’t reach the agent’s device to see that it’s stopped',
		);
		await expect(call(SOLOCREW_CHANNELS.saveAgent, {id: saved.id, skipPermissions: false})).rejects.toThrow(
			'This Mac can’t reach the agent’s device to change what it starts with there at login',
		);
		// Nor restarted: the old window may still run there. Why, for the window to say in its own words.
		const restarted = await call(SOLOCREW_CHANNELS.restartAgent, saved.id).catch((error: unknown) => error);
		expect(outOfReachOf(restarted)).toEqual({reach: 'offline', lastSeen: LAST_SEEN});
		// Out of reach otherwise (its key turned away, say), ssh's own reason.
		writeFileSync(path.join(world, 'devices', `${STUDIO}.json`), JSON.stringify({offline: false}));
		rmSync(deviceKey(paths, device.id));
		await expect(call(SOLOCREW_CHANNELS.restartAgent, saved.id)).rejects.toThrow(
			'This Mac couldn’t reach the agent’s device to stop it: someone@studio.tailnet.example: Permission denied',
		);
		expect((await readSoloCrewConfig(paths)).agents[0]?.device).toBe(device.id);
	});

	it.skipIf(TMUX === undefined)(
		'adds a Steward on a paired device, one each, then starts, holds and stops it there',
		async () => {
			const device = setDevice();
			const home = deviceHome();
			// A bun of the device's own, so its start downloads none.
			executable(path.join(deviceBin(), 'bun'), '#!/bin/sh\necho 1.4.5\n');
			await writeSoloCrewConfig(paths, {
				workspace: path.join(root, 'user', 'SoloCrew'),
				claudeConfigs: [],
				sprite: null,
				agents: [],
				devices: [device],
			});
			// The device's own config, which it offers before it exists; signed in here.
			const config = signedIn(path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'));
			const first = {device: device.id, name: 'studio-steward', claudeConfig: config, ownerId: '5', apiUrl: API_URL};
			const saved = (await call(SOLOCREW_CHANNELS.saveDeviceSteward, first)) as SoloCrewDeviceSteward;
			expect(saved).toMatchObject({device: device.id, claudeConfig: config, hasToken: false});
			await expect(call(SOLOCREW_CHANNELS.saveDeviceSteward, {...first, name: 'other'})).rejects.toThrow(
				'That device has a Steward already',
			);
			await expect(
				call(SOLOCREW_CHANNELS.saveDeviceSteward, {id: saved.id, claudeConfig: path.join(home, 'x')}),
			).rejects.toThrow('Invalid Steward update');
			const bot = {id: saved.id, applicationId: '7', botId: '7', token: TOKEN, guildId: '3', channelId: '4'};
			await call(SOLOCREW_CHANNELS.saveDeviceSteward, bot);
			// The shared instructions on this Mac go into its config there as it starts.
			const shared = path.join(root, 'user', 'SoloCrew', 'configs', 'INSTRUCTIONS.md');
			mkdirSync(path.dirname(shared), {recursive: true});
			writeFileSync(shared, 'Every config reads this.\n');
			await expect(call(SOLOCREW_CHANNELS.startDeviceSteward, saved.id)).resolves.toMatchObject({
				state: 'waiting',
				problem: null,
			});
			expect(readFileSync(path.join(config, 'CLAUDE.md'), 'utf8')).toBe(
				composeInstructions('steward', 'Every config reads this.\n', ''),
			);
			rmSync(path.dirname(shared), {recursive: true});
			const [run] = await claudeRuns();
			expect(run.cwd).toBe(path.join(home, 'SoloCrew'));
			expect(after(run.args, '--append-system-prompt')).toEqual([stewardInstructions('studio')]);
			await expect(call(SOLOCREW_CHANNELS.deviceStewardStatus, saved.id)).resolves.toMatchObject({state: 'waiting'});
			// Its permission choice alone takes it off the list started at login, which has the old one.
			const entry = path.join(home, '.solocrew', 'autostart', saved.id);
			expect(existsSync(entry)).toBe(true);
			await expect(
				call(SOLOCREW_CHANNELS.saveDeviceSteward, {id: saved.id, skipPermissions: true}),
			).resolves.toMatchObject({skipPermissions: true});
			expect(existsSync(entry)).toBe(false);
			await expect(call(SOLOCREW_CHANNELS.stopDeviceSteward, saved.id)).resolves.toMatchObject({state: 'stopped'});
			expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL)).toBe(true);
		},
	);

	it('makes a typed path there with its parents, as one value of the fixed script, and takes back what it made', async () => {
		const device = setDevice();
		await writeSoloCrewConfig(paths, {workspace: root, claudeConfigs: [], sprite: null, agents: [], devices: [device]});
		const workspace = path.join(deviceHome(), 'SoloCrew', 'workspace');
		// A fresh device: its workspace is made too, but only the path's own folders count as made.
		await expect(createDeviceFolder(fake.tools, paths, device, 'first/inner')).resolves.toEqual({
			folder: path.join(workspace, 'first', 'inner'),
			made: [path.join(workspace, 'first', 'inner'), path.join(workspace, 'first')],
		});
		mkdirSync(path.join(workspace, 'acme'), {recursive: true});
		const typed = `acme/${ODD}/notes`;
		await expect(call(SOLOCREW_CHANNELS.createFolder, typed, device.id)).resolves.toBe(path.join(workspace, typed));
		// Each a login running only the fixed line: the path, spaces, quotes, $HOME and all, came as it is.
		expect(sshCalls().map((ssh) => ssh.command)).toEqual([DEVICE_SHELL, DEVICE_SHELL]);
		await call(SOLOCREW_CHANNELS.removeFolder, typed, device.id);
		expect(existsSync(path.join(workspace, 'acme', ODD))).toBe(false);
		expect(existsSync(path.join(workspace, 'acme'))).toBe(true);
		// A path the Mac app doesn't make never reaches the device.
		for (const name of ['../x', '/x', 'a//b', 'a/../b']) {
			await expect(call(SOLOCREW_CHANNELS.createFolder, name, device.id)).rejects.toThrow('Invalid folder name');
		}
		expect(sshCalls()).toHaveLength(3);
		// One an agent there took stays, with those above it.
		await call(SOLOCREW_CHANNELS.createFolder, 'held/inner', device.id);
		await call(SOLOCREW_CHANNELS.saveAgent, {
			name: 'Holder',
			claudeConfig: path.join(deviceHome(), 'SoloCrew', 'harness', 'claude', 'steward'),
			mainFolder: path.join(workspace, 'held'),
			device: device.id,
		});
		await call(SOLOCREW_CHANNELS.removeFolder, 'held/inner', device.id);
		expect(existsSync(path.join(workspace, 'held', 'inner'))).toBe(false);
		expect(existsSync(path.join(workspace, 'held'))).toBe(true);
		// A link changed since leads elsewhere: the folder made goes, never an empty one the link leads to now.
		mkdirSync(path.join(workspace, 'real1'));
		mkdirSync(path.join(workspace, 'real2', 'inner'), {recursive: true});
		symlinkSync(path.join(workspace, 'real1'), path.join(workspace, 'swap'));
		await expect(call(SOLOCREW_CHANNELS.createFolder, 'swap/inner', device.id)).resolves.toBe(
			path.join(workspace, 'real1', 'inner'),
		);
		rmSync(path.join(workspace, 'swap'));
		symlinkSync(path.join(workspace, 'real2'), path.join(workspace, 'swap'));
		await call(SOLOCREW_CHANNELS.removeFolder, 'swap/inner', device.id);
		expect(existsSync(path.join(workspace, 'real1', 'inner'))).toBe(false);
		expect(existsSync(path.join(workspace, 'real2', 'inner'))).toBe(true);
	});

	it('refuses a device that isn’t paired and a tool it doesn’t install', async () => {
		await expect(call(SOLOCREW_CHANNELS.deviceClaudeConfigs, 'studio')).rejects.toThrow('Invalid device');
		await expect(call(SOLOCREW_CHANNELS.deviceClaudeConfigs, randomUUID())).rejects.toThrow('Unknown device');
		const device = setDevice();
		await writeSoloCrewConfig(paths, {workspace: root, claudeConfigs: [], sprite: null, agents: [], devices: [device]});
		await expect(call(SOLOCREW_CHANNELS.installOnDevice, device.id, 'bun')).rejects.toThrow('Invalid tool');
		// A password the device's sudo couldn't take as one line is refused before anything runs there, and
		// the refusal doesn't repeat it.
		for (const password of ['', 'two\nlines', 'x'.repeat(1024), 7]) {
			await expect(call(SOLOCREW_CHANNELS.installHomebrewOnDevice, device.id, password)).rejects.toThrow(
				/^Invalid password$/,
			);
		}
		await expect(call(SOLOCREW_CHANNELS.installHomebrewOnDevice, 'studio', DEVICE_PASSWORD)).rejects.toThrow(
			'Invalid device',
		);
		// Keeping one awake likewise. Only refusals here: the IPC runs the device's real sudo and pmset.
		for (const password of ['', 'two\nlines', 'x'.repeat(1024), 7]) {
			await expect(call(SOLOCREW_CHANNELS.keepDeviceAwake, device.id, password)).rejects.toThrow(/^Invalid password$/);
		}
		await expect(call(SOLOCREW_CHANNELS.keepDeviceAwake, 'studio', DEVICE_PASSWORD)).rejects.toThrow('Invalid device');
		await expect(call(SOLOCREW_CHANNELS.deviceSleep, randomUUID())).rejects.toThrow('Unknown device');
		expect(sshCalls()).toEqual([]);
		await expect(call(SOLOCREW_CHANNELS.isDeviceFolder, device.id, 'relative')).resolves.toBe(false);
		await expect(call(SOLOCREW_CHANNELS.isDeviceFolder, device.id, deviceHome())).resolves.toBe(true);
		await expect(call(SOLOCREW_CHANNELS.listFolders, '', 'local')).resolves.toMatchObject({truncated: false});
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL)).toBe(true);
	});
});

// The pairs the code that hands keys to starts would give every start: none but in the test that sets them.
let startPairs: ReadonlyArray<KeyPair> = [];
addStartKeys(() => startPairs);

describe.skipIf(!MAC)('keys on devices', () => {
	// A value as the user may type one: what a shell would read, a character of three bytes, a space at the end.
	const VALUE = `sk-"live" it's $HOME \`x\` \\ ; * 金 `;
	const ENCODED = Buffer.from(VALUE).toString('base64');
	const LOFT = 'loft.tailnet.example';
	const AWAY = 'away.tailnet.example';
	const keysThere = (address: string) => path.join(deviceHome(address), '.solocrew', 'data', 'keys');
	const mode = (file: string) => statSync(file).mode & 0o777;
	/** What a value may never be in: ssh's arguments, what the app logged and the files the test's world holds. */
	const leaked = () =>
		[JSON.stringify(sshCalls()), fake.logs.join('\n')].some((text) => text.includes(VALUE) || text.includes(ENCODED));

	async function pair(...addresses: Array<string>): Promise<Array<SoloCrewDeviceRecord>> {
		const devices = addresses.map((address) => setDevice({offline: address === AWAY}, address));
		await writeSoloCrewConfig(paths, {workspace: root, claudeConfigs: [], sprite: null, agents: [], devices});
		return devices;
	}

	it('keeps a replaced key on this Mac and on the Macs that hold it, 0600, written beside it and moved over it', async () => {
		const [studio, loft, away] = await pair(STUDIO, LOFT, AWAY);
		// The studio holds the key already; a second name for its file shows whether the file is replaced or
		// written over in place.
		mkdirSync(keysThere(STUDIO), {recursive: true});
		writeFileSync(path.join(keysThere(STUDIO), 'EXAMPLE_KEY'), 'old value');
		const old = path.join(deviceHome(STUDIO), 'old-link');
		linkSync(path.join(keysThere(STUDIO), 'EXAMPLE_KEY'), old);
		fake.logs.length = 0;
		await expect(call(SOLOCREW_CHANNELS.setKey, 'EXAMPLE_KEY', VALUE)).resolves.toEqual([
			{device: 'local', outcome: 'set', reason: null},
			{device: studio.id, outcome: 'set', reason: null},
			// It doesn't hold the key, so the value isn't sent there.
			{device: loft.id, outcome: 'missing', reason: null},
			{device: away.id, outcome: 'unreachable', reason: expect.stringContaining('Operation timed out')},
		]);
		expect(readFileSync(path.join(paths.keysDir, 'EXAMPLE_KEY'), 'utf8')).toBe(VALUE);
		const there = path.join(keysThere(STUDIO), 'EXAMPLE_KEY');
		expect(readFileSync(there, 'utf8')).toBe(VALUE);
		expect(readFileSync(old, 'utf8')).toBe('old value');
		expect([mode(there), mode(keysThere(STUDIO))]).toEqual([0o600, 0o700]);
		expect(readdirSync(keysThere(STUDIO))).toEqual(['EXAMPLE_KEY']);
		expect(existsSync(keysThere(LOFT))).toBe(false);
		await expect(call(SOLOCREW_CHANNELS.keys)).resolves.toEqual(['EXAMPLE_KEY']);
		const asked = ['EXAMPLE_KEY', 'ABSENT_KEY'];
		await expect(call(SOLOCREW_CHANNELS.keysOn, studio.id, asked)).resolves.toEqual({
			outcome: 'listed',
			keys: [
				{key: 'EXAMPLE_KEY', state: 'set'},
				{key: 'ABSENT_KEY', state: 'missing'},
			],
		});
		await expect(call(SOLOCREW_CHANNELS.keysOn, 'local', asked)).resolves.toMatchObject({
			keys: [{state: 'set'}, {state: 'missing'}],
		});
		await expect(call(SOLOCREW_CHANNELS.keysOn, away.id, asked)).resolves.toMatchObject({outcome: 'unreachable'});
		// Every login ran the fixed line, and the value went only in the script on ssh's standard input.
		expect(sshCalls().every((ssh) => ssh.command === DEVICE_SHELL)).toBe(true);
		expect(leaked()).toBe(false);
		await expect(call(SOLOCREW_CHANNELS.removeKey, 'EXAMPLE_KEY')).resolves.toEqual([
			{device: 'local', outcome: 'removed', reason: null},
			{device: studio.id, outcome: 'removed', reason: null},
			{device: loft.id, outcome: 'removed', reason: null},
			{device: away.id, outcome: 'unreachable', reason: expect.stringContaining('Operation timed out')},
		]);
		expect(existsSync(path.join(paths.keysDir, 'EXAMPLE_KEY'))).toBe(false);
		expect(existsSync(there)).toBe(false);
	});

	it('answers failed for a Mac where the key can’t be written, without the value, leaving nothing beside it', async () => {
		const [studio] = await pair(STUDIO);
		// The studio holds the key, so a new value goes there, but its file can't be replaced: macOS's
		// immutable flag (uchg) refuses the move over it, after the value is in a temporary file beside it.
		mkdirSync(keysThere(STUDIO), {recursive: true});
		const there = path.join(keysThere(STUDIO), 'EXAMPLE_KEY');
		writeFileSync(there, 'old value');
		execFileSync('/usr/bin/chflags', ['uchg', there]);
		try {
			await expect(call(SOLOCREW_CHANNELS.setKey, 'EXAMPLE_KEY', VALUE)).resolves.toEqual([
				{device: 'local', outcome: 'set', reason: null},
				{device: studio.id, outcome: 'failed', reason: 'Couldn’t write the key EXAMPLE_KEY'},
			]);
			expect(readFileSync(there, 'utf8')).toBe('old value');
			expect(readdirSync(keysThere(STUDIO))).toEqual(['EXAMPLE_KEY']);
			expect(leaked()).toBe(false);
		} finally {
			execFileSync('/usr/bin/chflags', ['nouchg', there]);
		}
	});

	// Root searches any folder, whatever its mode.
	it.skipIf(AS_ROOT)('answers failed for a Mac whose keys folder its account can’t search, not missing', async () => {
		const [studio] = await pair(STUDIO);
		// The studio holds the key, where the new value must go: a folder it can't look in isn't one without it,
		// nor is one in a ~/.solocrew/data it can't look in, where the keys folder itself looks missing.
		mkdirSync(keysThere(STUDIO), {recursive: true});
		writeFileSync(path.join(keysThere(STUDIO), 'EXAMPLE_KEY'), 'old value');
		for (const folder of [keysThere(STUDIO), path.dirname(keysThere(STUDIO))]) {
			const before = mode(folder);
			chmodSync(folder, 0o000);
			try {
				const failed = {outcome: 'failed', reason: 'Couldn’t read the keys folder'};
				await expect(call(SOLOCREW_CHANNELS.setKey, 'EXAMPLE_KEY', VALUE)).resolves.toEqual([
					{device: 'local', outcome: 'set', reason: null},
					{device: studio.id, ...failed},
				]);
				await expect(call(SOLOCREW_CHANNELS.keysOn, studio.id, ['EXAMPLE_KEY'])).resolves.toEqual(failed);
				expect(leaked()).toBe(false);
			} finally {
				chmodSync(folder, before);
			}
		}
	});

	it('copies no key into a folder by its name on a device, still copies the others, and logs that without the value', async () => {
		const [studio] = await pair(STUDIO);
		mkdirSync(paths.keysDir, {recursive: true});
		writeFileSync(path.join(paths.keysDir, 'EXAMPLE_KEY'), VALUE);
		writeFileSync(path.join(paths.keysDir, 'OTHER_KEY'), 'other value');
		// The device holds neither key, so a start copies both there; mv would move the first into the folder.
		const folder = path.join(keysThere(STUDIO), 'EXAMPLE_KEY');
		mkdirSync(folder, {recursive: true});
		fake.logs.length = 0;
		await copyKeysTo(fake.tools, paths, studio, ['EXAMPLE_KEY', 'OTHER_KEY']);
		expect(readdirSync(folder)).toEqual([]);
		const other = path.join(keysThere(STUDIO), 'OTHER_KEY');
		expect([readFileSync(other, 'utf8'), mode(other)]).toEqual(['other value', 0o600]);
		expect(readdirSync(keysThere(STUDIO)).sort()).toEqual(['EXAMPLE_KEY', 'OTHER_KEY']);
		expect(fake.logs).toContain(
			'Could not copy a start’s keys to its device {"reason":"Couldn’t write the key EXAMPLE_KEY"}',
		);
		expect(leaked()).toBe(false);
	});

	it('refuses a name or value it doesn’t take before anything is written, without repeating the value', async () => {
		await pair(STUDIO);
		for (const [key, value] of [
			['example', VALUE],
			['EXAMPLE/KEY', VALUE],
			['EXAMPLE_KEY', `${VALUE}\nsecond line`],
			['EXAMPLE_KEY', ''],
			['EXAMPLE_KEY', 'x'.repeat(8193)],
		]) {
			const refusal = await call(SOLOCREW_CHANNELS.setKey, key, value).catch((error: Error) => error.message);
			expect(refusal).toMatch(/^A key’s (name|value) is /);
			expect(refusal).not.toContain(VALUE);
		}
		await expect(call(SOLOCREW_CHANNELS.removeKey, '../config.json')).rejects.toThrow('A key’s name is');
		await expect(call(SOLOCREW_CHANNELS.keysOn, 'local', ['lower'])).rejects.toThrow('Invalid keys');
		await expect(call(SOLOCREW_CHANNELS.keysOn, randomUUID(), [])).rejects.toThrow('Unknown device');
		expect(sshCalls()).toEqual([]);
		expect(existsSync(paths.keysDir)).toBe(false);
	});

	it.skipIf(TMUX === undefined)(
		'copies the keys a start names there when missing, and its window exports them, at start and at login',
		async () => {
			const [device] = await pair(STUDIO);
			const home = deviceHome();
			executable(path.join(deviceBin(), 'bun'), '#!/bin/sh\necho 1.4.5\n');
			// A value the account's startup files give a variable a key goes in, where the key isn't there: the
			// window unsets it rather than hand claude a stale one.
			writeFileSync(
				path.join(home, '.profile'),
				`${readFileSync(path.join(home, '.profile'), 'utf8')}GONE_TOKEN=stale; export GONE_TOKEN\n`,
			);
			const config = signedIn(path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'));
			const first = {device: device.id, name: 'studio-steward', claudeConfig: config, ownerId: '5', apiUrl: API_URL};
			const saved = (await call(SOLOCREW_CHANNELS.saveDeviceSteward, first)) as SoloCrewDeviceSteward;
			const bot = {id: saved.id, applicationId: '7', botId: '7', token: TOKEN, guildId: '3', channelId: '4'};
			await call(SOLOCREW_CHANNELS.saveDeviceSteward, bot);
			// This Mac holds the key; the device doesn't yet, and neither holds ABSENT_KEY.
			await expect(call(SOLOCREW_CHANNELS.setKey, 'EXAMPLE_KEY', VALUE)).resolves.toMatchObject([
				{outcome: 'set'},
				{outcome: 'missing'},
			]);
			// HELD_KEY the device holds already, with another value than this Mac's: only missing keys are copied.
			writeFileSync(path.join(paths.keysDir, 'HELD_KEY'), 'this Mac’s value');
			mkdirSync(keysThere(STUDIO), {recursive: true});
			writeFileSync(path.join(keysThere(STUDIO), 'HELD_KEY'), 'the device’s value');
			fake.logs.length = 0;
			startPairs = [
				{env: 'EXAMPLE_TOKEN', key: 'EXAMPLE_KEY'},
				{env: 'GONE_TOKEN', key: 'ABSENT_KEY'},
				{env: 'HELD_TOKEN', key: 'HELD_KEY'},
			];
			try {
				await expect(call(SOLOCREW_CHANNELS.startDeviceSteward, saved.id)).resolves.toMatchObject({
					state: 'waiting',
					problem: null,
				});
			} finally {
				startPairs = [];
			}
			const there = path.join(keysThere(STUDIO), 'EXAMPLE_KEY');
			expect(readFileSync(there, 'utf8')).toBe(VALUE);
			expect(mode(there)).toBe(0o600);
			expect(readFileSync(path.join(keysThere(STUDIO), 'HELD_KEY'), 'utf8')).toBe('the device’s value');
			const [run] = await claudeRuns();
			expect(run.env).toMatchObject({EXAMPLE_TOKEN: VALUE, GONE_TOKEN: null});
			// The key neither Mac holds is logged by name; the value is in no log, no ssh argument and no entry.
			expect(fake.logs.some((line) => line.includes('ABSENT_KEY'))).toBe(true);
			expect(leaked()).toBe(false);
			const entry = readFileSync(path.join(home, '.solocrew', 'autostart', saved.id), 'utf8');
			expect(entry).toContain('SOLOCREW_KEYS=EXAMPLE_TOKEN=EXAMPLE_KEY GONE_TOKEN=ABSENT_KEY HELD_TOKEN=HELD_KEY');
			expect(entry).toContain(`SOLOCREW_KEY_DIR=${keysThere(STUDIO)}`);
			expect(entry).not.toContain(VALUE);
			expect(entry).not.toContain(ENCODED);
			// At the next login, the window opens from the entry and exports the key from the device's file.
			tmux('kill-server');
			await new Promise<void>((resolve, reject) =>
				execFile(
					'/bin/sh',
					[path.join(home, '.solocrew', 'start-agents.sh')],
					{env: {HOME: home, SHELL: path.join(world, 'login-shell'), PATH: '/usr/bin:/bin'}},
					(error) => (error === null ? resolve() : reject(error)),
				),
			);
			const runs = await claudeRuns(2);
			expect(runs[1]?.env).toMatchObject({EXAMPLE_TOKEN: VALUE, GONE_TOKEN: null});
			await call(SOLOCREW_CHANNELS.stopDeviceSteward, saved.id);
		},
		15_000,
	);
});

const SSHD = '/usr/sbin/sshd';

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const {port} = server.address() as net.AddressInfo;
			server.close(() => resolve(port));
		});
	});
}

// The real ssh and the account's own login shell, against an sshd this test starts as the current user
// on 127.0.0.1 with its own host key, authorized_keys and HOME, as the devices' tests do: never the real
// ~/.ssh, nor the real home folder.
describe.skipIf(!MAC || !existsSync(SSHD))('through a real sshd', () => {
	const scratch = path.join(root, 'sshd');
	const home = path.join(scratch, 'home');
	const ownPaths = soloCrewPaths({SOLOCREW_HOME: path.join(scratch, 'solocrew')});
	let sshd: ChildProcess | null = null;
	// The sshd answers every login, so Tailscale's fake is never asked why it didn't.
	const tailscale = () => fake.tools.tailscale();
	let tools = {ssh: '', sshKeygen: '/usr/bin/ssh-keygen', tailscale};
	let device: SoloCrewDeviceRecord;

	beforeAll(async () => {
		mkdirSync(home, {recursive: true});
		const hostKey = path.join(scratch, 'host_key');
		execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'throwaway', '-f', hostKey]);
		const port = await freePort();
		const authorized = path.join(scratch, 'authorized_keys');
		const config = path.join(scratch, 'sshd_config');
		writeFileSync(
			config,
			[
				`Port ${port}`,
				'ListenAddress 127.0.0.1',
				`HostKey ${hostKey}`,
				`AuthorizedKeysFile ${authorized}`,
				`SetEnv HOME=${home}`,
				'PidFile none',
				'PermitUserRC no',
				'UsePAM no',
				'StrictModes no',
				'PasswordAuthentication no',
				'KbdInteractiveAuthentication no',
				'PubkeyAuthentication yes',
			].join('\n'),
		);
		const server = spawn(SSHD, ['-D', '-e', '-f', config], {stdio: ['ignore', 'ignore', 'pipe']});
		sshd = server;
		await new Promise<void>((resolve, reject) => {
			let said = '';
			const timer = setTimeout(() => reject(new Error(`sshd didn’t start: ${said}`)), 10_000);
			server.stderr?.on('data', (chunk: Buffer) => {
				said += chunk.toString();
				if (said.includes('Server listening on')) {
					clearTimeout(timer);
					resolve();
				}
			});
			server.once('exit', (code) => {
				clearTimeout(timer);
				reject(new Error(`sshd exited with ${code}: ${said}`));
			});
		});
		const ssh = path.join(scratch, 'ssh');
		executable(ssh, `#!/bin/sh\nexec /usr/bin/ssh -p ${port} "$@"\n`);
		tools = {ssh, sshKeygen: '/usr/bin/ssh-keygen', tailscale};
		const id = randomUUID();
		writeFileSync(authorized, `${await makeDeviceKey(tools, ownPaths, id)}\n`);
		const hostBlob = readFileSync(`${hostKey}.pub`, 'utf8').split(' ')[1] ?? '';
		writeFileSync(path.join(ownPaths.home, 'ssh', 'known_hosts'), `127.0.0.1 ssh-ed25519 ${hostBlob}\n`);
		const hostKeyFingerprint = createHash('sha256').update(Buffer.from(hostBlob, 'base64')).digest('base64');
		device = {
			id,
			name: 'throwaway',
			address: '127.0.0.1',
			user: os.userInfo().username,
			hostKey: `SHA256:${hostKeyFingerprint.replace(/=+$/, '')}`,
			pairedAt: new Date().toISOString(),
		};
	}, 30_000);

	afterAll(() => {
		sshd?.kill();
	});

	it('hands the scripts their values as they are, whatever the account’s login shell is', async () => {
		await expect(deviceClaudeConfigs(tools, ownPaths, device, [])).resolves.toEqual([
			path.join(home, 'SoloCrew', 'harness', 'claude', 'steward'),
		]);
		await expect(createDeviceFolder(tools, ownPaths, device, ODD)).resolves.toEqual({
			folder: path.join(home, 'SoloCrew', 'workspace', ODD),
			made: [path.join(home, 'SoloCrew', 'workspace', ODD)],
		});
		await expect(listDeviceFolders(tools, ownPaths, device, 'SCOUT')).resolves.toMatchObject({folders: [ODD]});
	});

	it('reads when this Mac goes to sleep, and whether it logs in by itself, with its own tools', async () => {
		// pmset, defaults and fdesetup as a device's are, read only, without an administrator.
		const read = await sleepOnDevice(tools, ownPaths, device, DEVICE_SETTING);
		expect(typeof read.sleepMinutes).toBe('number');
		expect(read.autoLogin === null || typeof read.autoLogin === 'boolean').toBe(true);
		// fdesetup fails on a host that can't inspect its boot volume, where FileVault is unknown.
		expect(read.fileVault === null || typeof read.fileVault === 'boolean').toBe(true);
	});
});
