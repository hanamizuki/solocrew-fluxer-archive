// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: scanning a Mac for OpenClaw and Hermes agents, claiming them in place, and adding a claimed OpenClaw
// agent to a crew. The real scan and device-step scripts and the scan's JavaScript for Automation program
// run on this Mac against fixture homes: plists written with plutil, a fake launchctl, a fake OpenClaw CLI
// that the fixture gateways' command lines run, and for a device a fake ssh that runs the device's script
// with a home of its own. Nothing reads or touches the real home folder, its LaunchAgents, launchd, a real
// OpenClaw CLI or a real gateway.

import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {joinCrewOnDevice, readScan, recheckJoin} from '@electron/main/SoloCrewClaim';
import {readSoloCrewConfig, soloCrewPaths, writeSoloCrewConfig} from '@electron/main/SoloCrewHome';
import {readAnswer} from '@electron/main/SoloCrewRemote';
import {
	SOLOCREW_CHANNELS,
	type SoloCrewClaimedAgent,
	type SoloCrewCrewJoin,
	type SoloCrewDeviceRecord,
	type SoloCrewGateway,
	type SoloCrewGatewayPlatform,
	type SoloCrewScan,
	type SoloCrewState,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({
	// A scan's outcome doesn't say why a device didn't answer: a failed one asks Tailscale all the same, which
	// does no harm, and with no CLI here hears that Tailscale isn't on this Mac (tailscale-off).
	tools: {ssh: '', sshKeygen: '/usr/bin/false', tailscale: async (): Promise<ReadonlyArray<string>> => []},
	setting: {launchctl: ''},
	handlers: new Map<string, (event: unknown, value?: unknown, other?: unknown) => Promise<unknown>>(),
	// Everything every script printed, on this Mac or through the fake ssh.
	outputs: [] as Array<string>,
}));

vi.mock('electron', () => ({
	BrowserWindow: {fromWebContents: () => null},
	dialog: {showOpenDialog: vi.fn()},
	ipcMain: {
		handle: (channel: string, handler: (event: unknown, value?: unknown, other?: unknown) => Promise<unknown>) =>
			fake.handlers.set(channel, handler),
	},
}));
vi.mock('@electron/main/PrivilegedRendererDocuments', () => ({requirePrivilegedRendererDocumentSender: () => {}}));
// The folder's sync, which SoloCrewSync's own tests run: never launchctl from here.
vi.mock('@electron/main/SoloCrewSync', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSync')>()),
	startSync: vi.fn(async () => undefined),
}));
vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => ({info() {}, warn() {}, error() {}, debug() {}}),
}));
vi.mock('@electron/main/SoloCrewDevices', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewDevices')>()),
	SYSTEM_OPENSSH: fake.tools,
}));
vi.mock('@electron/main/SoloCrewRemote', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewRemote')>()),
	DEVICE_SETTING: fake.setting,
}));
vi.mock('@electron/main/SoloCrewSprite', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@electron/main/SoloCrewSprite')>();
	return {
		...actual,
		run: async (...args: Parameters<typeof actual.run>) => {
			const result = await actual.run(...args);
			fake.outputs.push(result.stdout, result.stderr);
			return result;
		},
	};
});

// The scan reads plists with plutil and osascript, so it runs only on macOS.
const MAC = process.platform === 'darwin';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'solocrew-claim-')));
const realHome = process.env.HOME;
// The home until a case makes its own (freshHome): a folder of the test's, never the real one.
const NO_HOME = path.join(root, 'no-home');
process.env.HOME = NO_HOME;
process.env.SOLOCREW_HOME = path.join(root, 'solocrew');
const paths = soloCrewPaths();
const world = path.join(root, 'world');
const API_URL = 'https://chat.example.com/api/v10';
const STUDIO: SoloCrewDeviceRecord = {
	id: randomUUID(),
	name: 'studio',
	address: 'studio.tailnet.example',
	user: 'someone',
	hostKey: `SHA256:${'A'.repeat(43)}`,
	pairedAt: '2026-12-01T00:00:00.000Z',
};

// launchctl list <label> as launchd answers it: a dictionary, with "PID" while the job runs, or an error
// for a label it doesn't know. world/jobs/<label> holds the PID or `stopped`. A program argument that
// looks like the PID line, a level deeper, mustn't be taken for it. Each call is logged.
const FAKE_LAUNCHCTL = `#!/bin/sh
echo "$*" >> '${world}/launchctl.log'
[ "$1" = list ] && [ $# -eq 2 ] || exit 64
f='${world}/jobs/'"$2"
[ -f "$f" ] || { echo "Could not find service \\"$2\\" in domain for port" >&2; exit 113; }
s=$(cat "$f")
printf '{\\n\\t"LimitLoadToSessionType" = "Aqua";\\n\\t"Label" = "%s";\\n\\t"LastExitStatus" = 0;\\n' "$2"
[ "$s" = stopped ] || printf '\\t"PID" = %s;\\n' "$s"
printf '\\t"ProgramArguments" = (\\n\\t\\t"/bin/sh";\\n\\t\\t"\\\\"PID\\\\" = 999;";\\n\\t);\\n};\\n'
`;

// The device's ssh login: the last two arguments are the host and the command, run with /bin/sh in the
// host's own home there; a host without one doesn't answer. While world/hold is there, the first login
// waits before it runs anything, saying so with world/held; any other runs meanwhile, as another call's would.
const FAKE_SSH = `#!/bin/sh
while [ $# -gt 2 ]; do shift; done
[ -f '${world}/hold' ] && [ ! -f '${world}/held' ] && { : > '${world}/held'; while [ -f '${world}/hold' ]; do sleep 0.05; done; }
home='${world}/devices/'"$1"
[ -d "$home" ] || { echo "ssh: connect to host $1 port 22: Operation timed out" >&2; exit 255; }
cd "$home" && HOME="$home" SHELL=/bin/sh USER=someone LOGNAME=someone exec /bin/sh -c "$2"
`;

function put(file: string, text: string): void {
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, text);
}

function executable(file: string, text: string): void {
	put(file, text);
	chmodSync(file, 0o755);
}

/** A home of its own for a case: this Mac's scan reads the home folder os.homedir() gives, which follows HOME. */
function freshHome(): string {
	const home = path.join(root, 'homes', randomUUID());
	mkdirSync(path.join(home, 'Library', 'LaunchAgents'), {recursive: true});
	process.env.HOME = home;
	return home;
}

/** A user LaunchAgent, written by plutil from JSON, as XML unless binary is asked for. */
function launchAgent(home: string, file: string, plist: Record<string, unknown>, format = 'xml1'): void {
	const target = path.join(home, 'Library', 'LaunchAgents', file);
	execFileSync('/usr/bin/plutil', ['-convert', format, '-o', target, '-'], {input: JSON.stringify(plist)});
}

/** What launchd says of a label: a PID while it runs, `stopped`, or null for a job it doesn't know. */
function job(label: string, state: number | 'stopped' | null): void {
	const file = path.join(world, 'jobs', label);
	if (state === null) rmSync(file, {force: true});
	else put(file, String(state));
}

/**
 * OpenClaw's LaunchAgent as its installer writes it: its env wrapper, then the env file (`env`), then the
 * gateway; `plistEnv` is the plist's own EnvironmentVariables.
 */
function openclawAgent(
	home: string,
	label: string,
	state: string,
	env: Record<string, string> = {},
	plistEnv: Record<string, string> = {},
): void {
	const folder = path.join(state, 'service-env');
	put(path.join(folder, `${label}-env-wrapper.sh`), '#!/bin/sh\nset -eu\nenv_file="$1"\nshift\nexec "$@"\n');
	const lines = Object.entries({OPENCLAW_STATE_DIR: state, ...env}).map(([key, value]) => `export ${key}='${value}'`);
	put(path.join(folder, `${label}.env`), `# Generated by OpenClaw.\n${lines.join('\n')}\n`);
	const program = ['/usr/local/bin/node', '/opt/openclaw/dist/index.js', 'gateway', '--port', '18789'];
	const args = ['/bin/sh', path.join(folder, `${label}-env-wrapper.sh`), path.join(folder, `${label}.env`), ...program];
	launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: args, EnvironmentVariables: plistEnv});
}

/** An OpenClaw gateway's LaunchAgent without the env wrapper: its environment is the plist's alone. */
function plainGateway(home: string, label: string, env: Record<string, string>, args: Array<string> = []): void {
	const program = ['/usr/local/bin/node', '/opt/openclaw/dist/index.js', 'gateway', ...args];
	launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: program, EnvironmentVariables: env});
}

/** Hermes's LaunchAgent: its whole command line inside one osascript -e string. */
function hermesAgent(home: string, label: string, profile: string | null, env: Record<string, string> = {}): void {
	const command = `exec /opt/hermes/bin/hermes ${profile === null ? '' : `--profile ${profile} `}gateway run --external-supervisor`;
	const script = `ObjC.import("stdlib"); const status=$.system("${command} >> /tmp/gateway.log 2>&1"); $.exit(status);`;
	const args = ['/usr/bin/osascript', '-l', 'JavaScript', '-e', script];
	launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: args, EnvironmentVariables: env}, 'binary1');
}

/** An OpenClaw gateway (openclawAgent) whose state folder, `<home>/<label>`, holds the config; returns that folder. */
function openclawGateway(
	home: string,
	label: string,
	config: unknown,
	env: Record<string, string> = {},
	plistEnv: Record<string, string> = {},
): string {
	const state = path.join(home, label);
	openclawAgent(home, label, state, env, plistEnv);
	put(path.join(state, 'openclaw.json'), JSON.stringify(config));
	return state;
}

/** A Hermes profile's gateway, `ai.hermes.gateway-<profile>`, with its config.yaml and, when given, its .env. */
function hermesProfile(home: string, profile: string, yaml: string, dotenv?: string): void {
	hermesAgent(home, `ai.hermes.gateway-${profile}`, profile);
	const folder = path.join(home, '.hermes', 'profiles', profile);
	put(path.join(folder, 'config.yaml'), yaml);
	if (dotenv !== undefined) put(path.join(folder, '.env'), dotenv);
}

const call = (channel: string, value?: unknown, other?: unknown) => {
	const handler = fake.handlers.get(channel);
	if (handler === undefined) throw new Error(`No handler for ${channel}`);
	return handler({}, value, other);
};
const scan = (device = 'local', apiUrl: string | null = API_URL) =>
	call(SOLOCREW_CHANNELS.scanAgents, device, apiUrl) as Promise<SoloCrewScan>;
const claim = (device: string, picks: unknown) =>
	call(SOLOCREW_CHANNELS.claimAgents, device, picks) as Promise<SoloCrewState>;
const unclaim = (id: unknown) => call(SOLOCREW_CHANNELS.unclaimAgent, id) as Promise<SoloCrewState>;

async function gateways(device = 'local', apiUrl: string | null = API_URL): Promise<ReadonlyArray<SoloCrewGateway>> {
	const scanned = await scan(device, apiUrl);
	if (scanned.outcome !== 'scanned') throw new Error(`Not scanned: ${scanned.reason}`);
	return scanned.gateways;
}

const gateway = async (label: string) => (await gateways()).find((each) => each.label === label);

/** Every file under the folder with its mode, size and modification time, to show a scan changed nothing. */
function tree(folder: string): Array<string> {
	return (readdirSync(folder, {recursive: true}) as Array<string>).sort().map((file) => {
		const stats = lstatSync(path.join(folder, file));
		return `${file} ${stats.mode} ${stats.size} ${stats.mtimeMs}`;
	});
}

beforeAll(async () => {
	executable(path.join(world, 'launchctl'), FAKE_LAUNCHCTL);
	executable(path.join(world, 'ssh'), FAKE_SSH);
	fake.setting.launchctl = path.join(world, 'launchctl');
	fake.tools.ssh = path.join(world, 'ssh');
	const {registerSoloCrewHandlers} = await import('@electron/main/SoloCrewIpc');
	registerSoloCrewHandlers();
});

afterAll(() => {
	process.env.HOME = realHome;
	delete process.env.SOLOCREW_HOME;
	rmSync(root, {recursive: true, force: true});
});

beforeEach(async () => {
	// A case that forgets freshHome scans a home of the test's without LaunchAgents.
	process.env.HOME = NO_HOME;
	for (const each of ['jobs', 'launchctl.log', 'devices', 'hold', 'held']) {
		rmSync(path.join(world, each), {recursive: true, force: true});
	}
	fake.outputs.length = 0;
	const workspace = path.join(root, 'SoloCrew');
	await writeSoloCrewConfig(paths, {workspace, claudeConfigs: [], sprite: null, agents: [], devices: [STUDIO]});
});

describe.skipIf(!MAC)('scanning for OpenClaw gateways', () => {
	it('lists agents.entries with their folders, bindings and platforms, and the Discord server of the gateway', async () => {
		const home = freshHome();
		const state = path.join(home, 'oc-state');
		openclawAgent(home, 'ai.openclaw.gateway', state);
		// A trailing slash is dropped, as OpenClaw drops it.
		put(path.join(state, '.env'), 'DISCORD_API_URL=https://chat.example.com/api/v1/\n');
		const config = {
			agents: {
				defaults: {workspace: path.join(home, 'default-workspace')},
				entries: {writer: {name: 'Writer 名 🤖', workspace: '~/agents/writer'}, scout: {name: 'Scout'}},
			},
			bindings: [
				// The agent ID compared in any case; an account the channel doesn't have is listed off.
				{agentId: 'WRITER', match: {channel: 'discord', accountId: 'a-bot'}},
				{agentId: 'writer', match: {channel: 'discord', accountId: 'gone'}},
				// No account: the default one. `*`: every account of the channel.
				{agentId: 'scout', match: {channel: 'slack'}},
				{agentId: 'scout', match: {channel: 'telegram', accountId: '*'}},
			],
			channels: {
				discord: {
					enabled: true,
					accounts: {
						default: {commands: {}},
						old: {token: 'old-token', enabled: false},
						'a-bot': {token: 'a-token', applicationId: '1576247699278135296'},
					},
				},
				// An account turned off, and a channel turned off whose own token makes its default account.
				telegram: {accounts: {x: {botToken: 'x-token'}, y: {botToken: 'y-token', enabled: false}}},
				slack: {enabled: false, botToken: 'b-token', appToken: 'app-token'},
			},
		};
		put(path.join(state, 'openclaw.json'), JSON.stringify(config));
		job('ai.openclaw.gateway', 4242);
		const off = {state: null, error: null, onThisServer: false, applicationId: null};
		expect(await gateways()).toEqual([
			{
				harness: 'openclaw',
				label: 'ai.openclaw.gateway',
				state: 'running',
				pid: 4242,
				home: state,
				configFile: path.join(state, 'openclaw.json'),
				problem: null,
				reason: null,
				discordApiUrl: 'https://chat.example.com/api/v1',
				agents: [
					{
						key: 'writer',
						name: 'Writer 名 🤖',
						mainFolder: path.join(home, 'agents', 'writer'),
						platforms: [
							// Another /v<n> of the same server is that server.
							{
								...off,
								platform: 'discord',
								account: 'a-bot',
								on: true,
								onThisServer: true,
								applicationId: '1576247699278135296',
								newGuilds: true,
								boundGuilds: [],
							},
							// No entry of its own, so no community can be added to its settings.
							{
								...off,
								platform: 'discord',
								account: 'gone',
								on: false,
								onThisServer: true,
								newGuilds: false,
								boundGuilds: [],
							},
						],
						claimed: null,
					},
					{
						key: 'scout',
						name: 'Scout',
						mainFolder: null,
						platforms: [
							{...off, platform: 'slack', account: 'default', on: false},
							{...off, platform: 'telegram', account: 'x', on: true},
							{...off, platform: 'telegram', account: 'y', on: false},
						],
						claimed: null,
					},
				],
			},
		]);
		// Another server's window sees none of them on its server.
		const elsewhere = await gateways('local', 'https://elsewhere.example.com/api/v10');
		expect(elsewhere[0]?.agents[0]?.platforms?.map((each) => each.onThisServer)).toEqual([false, false]);
	});

	it('lists an older agents.list, and finds a profile’s state folder from --profile in either form', async () => {
		const home = freshHome();
		// --profile wins over the environment's profile, as OpenClaw's CLI sets it.
		const args = ['/usr/local/bin/node', '/opt/openclaw/dist/index.js', '--profile', 'work', 'gateway'];
		launchAgent(home, 'ai.openclaw.work.plist', {
			Label: 'ai.openclaw.work',
			ProgramArguments: args,
			EnvironmentVariables: {OPENCLAW_PROFILE: 'other'},
		});
		const list = {
			agents: {list: [{id: 'main', name: 'Main', workspace: '/srv/main'}, {id: 'helper'}, {name: 'no id'}]},
		};
		put(path.join(home, '.openclaw-work', 'openclaw.json'), JSON.stringify(list));
		const lab = ['/usr/local/bin/node', '/opt/openclaw/dist/index.js', 'gateway', '--profile=lab'];
		launchAgent(home, 'ai.openclaw.lab.plist', {Label: 'ai.openclaw.lab', ProgramArguments: lab});
		job('ai.openclaw.work', 'stopped');
		const found = await gateways();
		expect(found.find((each) => each.label === 'ai.openclaw.work')).toMatchObject({
			state: 'stopped',
			pid: null,
			home: path.join(home, '.openclaw-work'),
			problem: null,
			discordApiUrl: null,
			// Several entries, none marked default, have no owner: without bindings, none of them gets a platform.
			agents: [
				{key: 'main', name: 'Main', mainFolder: '/srv/main', platforms: []},
				{key: 'helper', name: 'helper', mainFolder: null, platforms: []},
			],
		});
		// A config that isn't there: the gateway is listed, its agents can't be.
		expect(found.find((each) => each.label === 'ai.openclaw.lab')).toMatchObject({
			state: 'not-loaded',
			home: path.join(home, '.openclaw-lab'),
			problem: 'config-unreadable',
			reason: 'Its config file isn’t there',
			agents: [],
		});
	});

	it('gives the implicit main agent each of its main-folder fallbacks', async () => {
		const home = freshHome();
		const config = (state: string, value: unknown = {}) =>
			put(path.join(state, 'openclaw.json'), JSON.stringify(value));
		// agents.defaults.workspace first, then OPENCLAW_WORKSPACE_DIR, then the state folder's workspace.
		plainGateway(home, 'ai.openclaw.defaults', {
			OPENCLAW_STATE_DIR: path.join(home, 's1'),
			OPENCLAW_WORKSPACE_DIR: '/srv/w',
		});
		config(path.join(home, 's1'), {agents: {defaults: {workspace: '~/from-defaults'}}});
		plainGateway(home, 'ai.openclaw.workspace', {
			OPENCLAW_STATE_DIR: path.join(home, 's2'),
			OPENCLAW_WORKSPACE_DIR: '/srv/w',
		});
		config(path.join(home, 's2'));
		// ~/ in the environment is the home folder.
		plainGateway(home, 'ai.openclaw.state', {OPENCLAW_STATE_DIR: '~/s3'});
		config(path.join(home, 's3'));
		plainGateway(home, 'ai.openclaw.profiled', {}, ['--profile', 'p']);
		config(path.join(home, '.openclaw-p'));
		// The default profile, in any case, is no profile.
		plainGateway(home, 'ai.openclaw.gateway', {}, ['--profile=Default']);
		config(path.join(home, '.openclaw'));
		const mains = Object.fromEntries(
			(await gateways()).map((each) => [
				each.label,
				[each.home, each.agents.map((agent) => [agent.key, agent.mainFolder])],
			]),
		);
		expect(mains).toEqual({
			'ai.openclaw.defaults': [path.join(home, 's1'), [['main', path.join(home, 'from-defaults')]]],
			'ai.openclaw.workspace': [path.join(home, 's2'), [['main', '/srv/w']]],
			'ai.openclaw.state': [path.join(home, 's3'), [['main', path.join(home, 's3', 'workspace')]]],
			'ai.openclaw.profiled': [path.join(home, '.openclaw-p'), [['main', path.join(home, '.openclaw-p', 'workspace')]]],
			'ai.openclaw.gateway': [path.join(home, '.openclaw'), [['main', path.join(home, '.openclaw', 'workspace')]]],
		});
	});

	it('reads the environment from the plist, then the env wrapper’s file, and the server address in OpenClaw’s order', async () => {
		const home = freshHome();
		const named = (label: string) => path.join(home, label);
		// The plist's environment, overridden by the env file the wrapper sources (quoted as OpenClaw quotes).
		openclawAgent(
			home,
			'ai.openclaw.file',
			path.join(home, "Bob's state"),
			{DISCORD_API_URL: 'https://from-file.example.com/api/v1'},
			{OPENCLAW_STATE_DIR: named('plist-state'), DISCORD_API_URL: 'https://plist.example.com/api/v1'},
		);
		const envFile = path.join(home, "Bob's state", 'service-env', 'ai.openclaw.file.env');
		const quoted = readFileSync(envFile, 'utf8').replace(
			`'${path.join(home, "Bob's state")}'`,
			`'${home}/Bob'\\''s state'`,
		);
		put(envFile, quoted);
		put(path.join(home, "Bob's state", 'openclaw.json'), '{}');
		put(path.join(home, "Bob's state", '.env'), 'DISCORD_API_URL=https://dotenv.example.com/api/v1\n');
		// Without it in the environment: the state folder's .env, then the config's env.vars, else none.
		const vars = {env: {vars: {DISCORD_API_URL: 'https://vars.example.com/api/v1'}}};
		plainGateway(home, 'ai.openclaw.dotenv', {OPENCLAW_STATE_DIR: named('dotenv')});
		put(path.join(named('dotenv'), '.env'), "export DISCORD_API_URL='https://dotenv.example.com/api/v1'\n");
		put(path.join(named('dotenv'), 'openclaw.json'), JSON.stringify(vars));
		plainGateway(home, 'ai.openclaw.vars', {OPENCLAW_STATE_DIR: named('vars')});
		put(path.join(named('vars'), 'openclaw.json'), JSON.stringify(vars));
		plainGateway(home, 'ai.openclaw.none', {
			OPENCLAW_STATE_DIR: named('none'),
			OPENCLAW_CONFIG_PATH: named('none.json'),
		});
		put(named('none.json'), '{}');
		const found = Object.fromEntries((await gateways()).map((each) => [each.label, [each.home, each.discordApiUrl]]));
		expect(found).toEqual({
			'ai.openclaw.file': [path.join(home, "Bob's state"), 'https://from-file.example.com/api/v1'],
			'ai.openclaw.dotenv': [named('dotenv'), 'https://dotenv.example.com/api/v1'],
			'ai.openclaw.vars': [named('vars'), 'https://vars.example.com/api/v1'],
			'ai.openclaw.none': [named('none'), null],
		});
		// The config OPENCLAW_CONFIG_PATH names was read: its implicit main agent is listed.
		expect((await gateway('ai.openclaw.none'))?.agents.map((agent) => agent.key)).toEqual(['main']);
	});

	it('takes DISCORD_BOT_TOKEN from the .env of the folder the gateway runs in before the state folder’s, but not its server', async () => {
		const home = freshHome();
		const token = (id: string) => `${id}.AbCdEfGhIjKlMnOpQrStUvWxYz012345`;
		const state = path.join(home, 'state');
		const work = path.join(home, 'work');
		launchAgent(home, 'ai.openclaw.gateway.plist', {
			Label: 'ai.openclaw.gateway',
			ProgramArguments: ['/usr/local/bin/node', '/opt/openclaw/dist/index.js', 'gateway'],
			EnvironmentVariables: {OPENCLAW_STATE_DIR: state},
			WorkingDirectory: work,
		});
		put(path.join(state, 'openclaw.json'), JSON.stringify({channels: {discord: {}}}));
		put(path.join(state, '.env'), `DISCORD_BOT_TOKEN=${token('1576000000000000001')}\nDISCORD_API_URL=${API_URL}\n`);
		// OpenClaw loads the working folder's first: it may give the token, never move the server.
		const elsewhere = 'DISCORD_API_URL=https://elsewhere.example.com/api/v10\n';
		put(path.join(work, '.env'), `DISCORD_BOT_TOKEN=${token('1576000000000000002')}\n${elsewhere}`);
		const bot = async () => {
			const found = await gateway('ai.openclaw.gateway');
			return [
				found?.discordApiUrl,
				found?.agents[0]?.platforms?.map(({account, applicationId}) => [account, applicationId]),
			];
		};
		expect(await bot()).toEqual([API_URL, [['default', '1576000000000000002']]]);
		// Without a token there, the state folder's.
		put(path.join(work, '.env'), elsewhere);
		expect(await bot()).toEqual([API_URL, [['default', '1576000000000000001']]]);
	});

	it('reads a comment after a value, quoted or not, and Windows line endings in env files, as dotenv and sh do', async () => {
		const home = freshHome();
		// The state folder's .env with Windows line endings, an unquoted address followed by a comment.
		const crlf = path.join(home, 'crlf');
		plainGateway(home, 'ai.openclaw.crlf', {OPENCLAW_STATE_DIR: crlf});
		put(path.join(crlf, 'openclaw.json'), '{}');
		put(path.join(crlf, '.env'), '# The server\r\nDISCORD_API_URL=https://chat.example.com/api/v1 # the server\r\n');
		// The env wrapper's file, a double-quoted address followed by a comment.
		const wrapped = path.join(home, 'wrapped');
		openclawAgent(home, 'ai.openclaw.wrapped', wrapped);
		const envFile = path.join(wrapped, 'service-env', 'ai.openclaw.wrapped.env');
		const line = 'export DISCORD_API_URL="https://wrapped.example.com/api/v1" # the server\n';
		put(envFile, readFileSync(envFile, 'utf8') + line);
		put(path.join(wrapped, 'openclaw.json'), '{}');
		// Spaces around the = in the state folder's .env, as dotenv allows; not in the env wrapper's file,
		// which sh sources, where such a line assigns nothing: the plist's address stays.
		const spaced = path.join(home, 'spaced');
		plainGateway(home, 'ai.openclaw.spaced', {OPENCLAW_STATE_DIR: spaced});
		put(path.join(spaced, 'openclaw.json'), '{}');
		put(path.join(spaced, '.env'), 'DISCORD_API_URL = https://chat.example.com/api/v1\n');
		const sourced = path.join(home, 'sourced');
		openclawAgent(home, 'ai.openclaw.sourced', sourced, {}, {DISCORD_API_URL: 'https://plist.example.com/api/v1'});
		const sourcedFile = path.join(sourced, 'service-env', 'ai.openclaw.sourced.env');
		put(sourcedFile, `${readFileSync(sourcedFile, 'utf8')}DISCORD_API_URL = https://wrapped.example.com/api/v1\n`);
		put(path.join(sourced, 'openclaw.json'), '{}');
		const found = Object.fromEntries((await gateways()).map((each) => [each.label, [each.home, each.discordApiUrl]]));
		expect(found).toEqual({
			'ai.openclaw.crlf': [crlf, 'https://chat.example.com/api/v1'],
			'ai.openclaw.wrapped': [wrapped, 'https://wrapped.example.com/api/v1'],
			'ai.openclaw.spaced': [spaced, 'https://chat.example.com/api/v1'],
			'ai.openclaw.sourced': [sourced, 'https://plist.example.com/api/v1'],
		});
	});

	it('takes a loopback server for the window’s on this Mac only: on a paired device it is that device', async () => {
		const loopback = 'http://127.0.0.1:8088/api/v1';
		for (const home of [freshHome(), path.join(world, 'devices', STUDIO.address)]) {
			mkdirSync(path.join(home, 'Library', 'LaunchAgents'), {recursive: true});
			const state = path.join(home, '.openclaw');
			plainGateway(home, 'ai.openclaw.gateway', {OPENCLAW_STATE_DIR: state, DISCORD_API_URL: loopback});
			put(path.join(state, 'openclaw.json'), JSON.stringify({channels: {discord: {token: 'x'}}}));
		}
		const onThisServer = async (device: string) =>
			(await gateways(device, loopback))[0]?.agents[0]?.platforms?.map((each) => each.onThisServer);
		expect(await onThisServer('local')).toEqual([true]);
		expect(await onThisServer(STUDIO.id)).toEqual([false]);
	});

	it('gives the implicit main agent every account of every channel when there are no bindings', async () => {
		const home = freshHome();
		const state = path.join(home, '.openclaw');
		openclawAgent(home, 'ai.openclaw.gateway', state);
		const channels = {
			// The channel's own token makes its default account; its own applicationId is that account's.
			discord: {
				token: 'main-token',
				applicationId: '123',
				accounts: {second: {token: 's-token', applicationId: '456'}},
			},
			telegram: {accounts: {t: {botToken: 't-token'}}},
		};
		put(path.join(state, 'openclaw.json'), JSON.stringify({channels}));
		const [found] = await gateways('local', null);
		const none = {state: null, error: null, onThisServer: false};
		expect(found?.agents).toEqual([
			{
				key: 'main',
				name: 'main',
				mainFolder: path.join(state, 'workspace'),
				platforms: [
					{
						...none,
						platform: 'discord',
						account: 'second',
						on: true,
						applicationId: '456',
						newGuilds: true,
						boundGuilds: [],
					},
					{
						...none,
						platform: 'discord',
						account: 'default',
						on: true,
						applicationId: '123',
						newGuilds: false,
						boundGuilds: [],
					},
					{...none, platform: 'telegram', account: 't', on: true, applicationId: null},
				],
				claimed: null,
			},
		]);
	});

	it('says of each Discord account whether a community no binding names reaches the agent, as OpenClaw routes one', async () => {
		const home = freshHome();
		const agents = {entries: {main: {default: true}, writer: {}, coder: {}}};
		const accounts = (ids: Array<string>) => Object.fromEntries(ids.map((id) => [id, {token: id}]));
		openclawGateway(home, 'ai.openclaw.gateway', {
			agents,
			bindings: [
				// a: only a community and a channel are the writer's, so a new community is the owner's.
				{agentId: 'writer', match: {channel: 'discord', accountId: 'a', guildId: '1'}},
				{agentId: 'writer', match: {channel: 'discord', accountId: 'a', peer: {kind: 'channel', id: '2'}}},
				// b: a binding for every channel goes before the account's own.
				{agentId: 'writer', match: {channel: 'discord', accountId: 'b'}},
				{agentId: 'coder', match: {channel: 'discord', accountId: 'b', peer: {kind: 'group', id: '*'}}},
				// d: one for every direct chat reaches no community's channel (for one with roles, see the next case).
				{agentId: 'coder', match: {channel: 'discord', accountId: 'd', peer: {kind: 'direct', id: '*'}}},
				{agentId: 'writer', match: {channel: 'discord', accountId: 'd'}},
			],
			// e: no binding, so the owner's.
			channels: {discord: {accounts: accounts(['a', 'b', 'd', 'e'])}},
		});
		openclawGateway(home, 'ai.openclaw.other', {
			agents,
			// The account's own binding goes before one for every account, wherever it is.
			bindings: [
				{agentId: 'coder', match: {channel: 'discord', accountId: '*'}},
				{agentId: 'writer', match: {channel: 'discord', accountId: 'c'}},
			],
			channels: {discord: {accounts: accounts(['c', 'f'])}},
		});
		const found = await gateways('local', null);
		const reach = (label: string) =>
			Object.fromEntries(
				(found.find((each) => each.label === label)?.agents ?? []).map(({key, platforms}) => [
					key,
					Object.fromEntries((platforms ?? []).map(({account, newGuilds}) => [account, newGuilds])),
				]),
			);
		expect(reach('ai.openclaw.gateway')).toEqual({
			main: {a: true, e: true},
			writer: {a: false, b: false, d: true},
			coder: {b: true, d: false},
		});
		expect(reach('ai.openclaw.other')).toEqual({main: {}, writer: {c: true}, coder: {c: false, f: true}});
	});

	it('offers no Discord account where another agent’s binding with roles but no community may take the owner', async () => {
		const home = freshHome();
		const discord = (accountId: string, scope: object) => ({channel: 'discord', accountId, ...scope});
		const roles = {roles: ['9']};
		openclawGateway(home, 'ai.openclaw.gateway', {
			agents: {entries: {main: {default: true}, writer: {}}},
			bindings: [
				// Another agent's for members with a role, in no community, with no peer or for every channel:
				// OpenClaw tries it in every community, and the owner may hold that role in the one chosen.
				{agentId: 'writer', match: discord('a', roles)},
				{agentId: 'writer', match: discord('b', {peer: {kind: 'channel', id: '*'}, ...roles})},
				// The same for this agent, or in one community: as before.
				{agentId: 'main', match: discord('c', roles)},
				{agentId: 'writer', match: discord('d', {guildId: '1', ...roles})},
			],
			channels: {discord: {accounts: Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, {token: id}]))}},
		});
		const [found] = await gateways('local', null);
		const main = found?.agents.find((agent) => agent.key === 'main');
		expect(Object.fromEntries((main?.platforms ?? []).map(({account, newGuilds}) => [account, newGuilds]))).toEqual({
			a: false,
			b: false,
			c: true,
			d: true,
		});
	});

	it('offers no Discord account without a bot token, which OpenClaw never starts', async () => {
		const home = freshHome();
		const reach = async (discord: object, env: Record<string, string> = {}) => {
			openclawGateway(home, 'ai.openclaw.gateway', {channels: {discord}}, env);
			const [found] = await gateways('local', null);
			return Object.fromEntries(
				(found?.agents[0]?.platforms ?? []).map(({account, newGuilds}) => [account, newGuilds]),
			);
		};
		// No token of its own or the channel's: DISCORD_BOT_TOKEN gives one to the default account alone.
		const named = {applicationId: '1576000000000000001'};
		expect(await reach({accounts: {bot: named, default: named}}, {DISCORD_BOT_TOKEN: 'x'})).toEqual({
			bot: false,
			default: true,
		});
		// Its own key decides alone: an empty one is none, though the channel has one.
		expect(await reach({token: 'shared', accounts: {bot: {token: ''}}})).toEqual({bot: false, default: false});
		// A reference is one, which the scan never resolves.
		const reference = {source: 'env', provider: 'default', id: 'BOT_TOKEN'};
		expect(await reach({accounts: {bot: {token: reference}}})).toEqual({bot: true});
	});

	it('offers no Discord account whose token another account that is on has, as OpenClaw runs one account per token', async () => {
		const home = freshHome();
		const reach = async (discord: object) => {
			openclawGateway(home, 'ai.openclaw.gateway', {channels: {discord}});
			const [found] = await gateways('local', null);
			return Object.fromEntries(
				(found?.agents[0]?.platforms ?? []).map(({account, newGuilds}) => [account, newGuilds]),
			);
		};
		// Two that inherit the channel's token, which its default account has too.
		expect(await reach({token: 'shared', accounts: {a: {}, b: {}}})).toEqual({a: false, b: false, default: false});
		// One token as OpenClaw takes it, a `Bot ` prefix and spaces dropped.
		expect(await reach({accounts: {a: {token: 'same'}, b: {token: ' Bot same '}}})).toEqual({a: false, b: false});
		// Tokens of their own that differ, or another with the token that is off.
		expect(await reach({token: 'shared', accounts: {a: {token: 'a'}, b: {token: 'b'}}})).toEqual({
			a: true,
			b: true,
			default: false,
		});
		expect(await reach({accounts: {a: {token: 'same'}, b: {token: 'same', enabled: false}}})).toEqual({
			a: true,
			b: false,
		});
	});

	it('lists the communities a binding of a Discord account gives another agent, which OpenClaw routes by first', async () => {
		const home = freshHome();
		const discord = (accountId: string, scope: object) => ({channel: 'discord', accountId, ...scope});
		openclawGateway(home, 'ai.openclaw.gateway', {
			agents: {entries: {main: {default: true}, writer: {}}},
			bindings: [
				// Another agent's for a community, for its members with a role, or for every channel there.
				{agentId: 'writer', match: discord('a', {guildId: '1'})},
				{agentId: 'writer', match: discord('a', {guildId: '2', roles: ['9']})},
				{agentId: 'writer', match: discord('*', {guildId: '3', peer: {kind: 'channel', id: '*'}})},
				// Not the agent's own, one for a channel it names or for every direct chat, nor another account's.
				{agentId: 'main', match: discord('a', {guildId: '4'})},
				{agentId: 'writer', match: discord('a', {guildId: '5', peer: {kind: 'channel', id: '6'}})},
				{agentId: 'writer', match: discord('a', {guildId: '7', peer: {kind: 'direct', id: '*'}})},
				{agentId: 'writer', match: discord('b', {guildId: '8'})},
				// A community named again is listed once.
				{agentId: 'writer', match: discord('a', {guildId: '1', roles: ['9']})},
			],
			channels: {discord: {accounts: {a: {token: 'a'}, b: {token: 'b'}}}},
		});
		const [found] = await gateways('local', null);
		const main = found?.agents.find((agent) => agent.key === 'main');
		expect(Object.fromEntries((main?.platforms ?? []).map(({account, boundGuilds}) => [account, boundGuilds]))).toEqual(
			{
				a: ['1', '2', '3'],
				b: ['3', '8'],
			},
		);
	});

	it('takes a Discord account’s application ID from its token of this server’s, and none beside another’s', async () => {
		const home = freshHome();
		const token = (id: string) => `${id}.AbCdEfGhIjKlMnOpQrStUvWxYz012345`;
		openclawGateway(
			home,
			'ai.openclaw.gateway',
			{
				channels: {
					discord: {
						accounts: {
							named: {token: token('1576000000000000001')},
							same: {token: token('1576000000000000002'), applicationId: '1576000000000000002'},
							wrong: {token: token('1576000000000000003'), applicationId: '1576000000000000099'},
							// A reference or another platform's token: the config's ID stands.
							// biome-ignore lint/suspicious/noTemplateCurlyInString: OpenClaw's reference to a variable, not a template
							reference: {token: '${WRITER_TOKEN}', applicationId: '1576000000000000004'},
							discord: {token: 'MTA.Gx.long-discord-token', applicationId: '1576000000000000005'},
						},
					},
				},
			},
			// The default account's token from the environment.
			{DISCORD_BOT_TOKEN: token('1576000000000000006')},
		);
		const [found] = await gateways('local', null);
		const ids = Object.fromEntries(
			(found?.agents[0]?.platforms ?? []).map(({account, applicationId}) => [account, applicationId]),
		);
		expect(ids).toEqual({
			named: '1576000000000000001',
			same: '1576000000000000002',
			wrong: null,
			reference: '1576000000000000004',
			discord: '1576000000000000005',
			default: '1576000000000000006',
		});
		// Only the ID leaves that Mac.
		expect(JSON.stringify(found)).not.toContain('AbCdEfGh');
		// As OpenClaw takes it: an account without a token of its own has the channel's, `Bot ` dropped; one
		// whose own is a reference never falls back to DISCORD_BOT_TOKEN.
		openclawGateway(
			home,
			'ai.openclaw.other',
			{
				channels: {
					discord: {
						token: `Bot ${token('1576000000000000007')}`,
						accounts: {
							inherits: {},
							default: {
								token: {source: 'env', provider: 'default', id: 'REF_TOKEN'},
								applicationId: '1576000000000000008',
							},
						},
					},
				},
			},
			{DISCORD_BOT_TOKEN: token('1576000000000000009')},
		);
		const other = (await gateways('local', null)).find((each) => each.label === 'ai.openclaw.other');
		expect(
			Object.fromEntries(
				(other?.agents[0]?.platforms ?? []).map(({account, applicationId}) => [account, applicationId]),
			),
		).toEqual({inherits: '1576000000000000007', default: '1576000000000000008'});
	});

	it('gives the owner, the entry marked default or the only one, the default folder and the accounts no binding names', async () => {
		const home = freshHome();
		const channels = {
			discord: {token: 'x', accounts: {a: {token: 'a'}, b: {token: 'b'}}},
			telegram: {accounts: {t: {botToken: 't'}}},
		};
		const gatewayIn = (label: string, config: object) => openclawGateway(home, label, {...config, channels});
		// An account named, and the default one for a binding that names none.
		const scout = [
			{agentId: 'scout', match: {channel: 'discord', accountId: 'a'}},
			{agentId: 'scout', match: {channel: 'discord'}},
		];
		gatewayIn('ai.openclaw.sole', {agents: {entries: {writer: {}}}});
		gatewayIn('ai.openclaw.marked', {
			agents: {defaults: {workspace: '~/shared'}, entries: {writer: {default: true}, scout: {}, idle: {}}},
			bindings: scout,
		});
		// No owner: none marked (the string 'true' is no mark), ownership explicit, or two marked.
		gatewayIn('ai.openclaw.unmarked', {agents: {entries: {writer: {default: 'true'}, scout: {}}}, bindings: scout});
		gatewayIn('ai.openclaw.explicit', {
			agents: {ownership: 'explicit', entries: {writer: {default: true}, scout: {}}},
			bindings: scout,
		});
		// Ownership explicit still leaves the only entry the owner.
		gatewayIn('ai.openclaw.explicit-sole', {agents: {ownership: 'explicit', entries: {writer: {}}}, bindings: scout});
		gatewayIn('ai.openclaw.twice', {
			agents: {entries: {writer: {default: true}, scout: {default: true}, idle: {}}},
			bindings: scout,
		});
		// A * binding names every account of its channel, even one for an agent the roster doesn't have.
		gatewayIn('ai.openclaw.star', {
			agents: {list: [{id: 'writer', default: true}, {id: 'scout'}]},
			bindings: [{agentId: 'ghost', match: {channel: 'discord', accountId: '*'}}],
		});
		// The implicit main agent is the owner: its own bindings' accounts, then those no binding names.
		gatewayIn('ai.openclaw.implicit', {
			bindings: [
				{agentId: 'main', match: {channel: 'telegram', accountId: 't'}},
				{agentId: 'ghost', match: {channel: 'discord', accountId: 'a'}},
			],
		});
		const rosters = Object.fromEntries(
			(await gateways()).map((each) => [
				each.label,
				each.agents.map((agent) => [
					agent.key,
					agent.mainFolder,
					agent.platforms?.map((p) => `${p.platform}/${p.account}`),
				]),
			]),
		);
		const folder = (label: string) => path.join(home, label, 'workspace');
		const scoutOnly = ['scout', null, ['discord/a', 'discord/default']];
		expect(rosters).toEqual({
			'ai.openclaw.sole': [
				['writer', folder('ai.openclaw.sole'), ['discord/a', 'discord/b', 'discord/default', 'telegram/t']],
			],
			'ai.openclaw.marked': [
				['writer', path.join(home, 'shared'), ['discord/b', 'telegram/t']],
				scoutOnly,
				['idle', null, []],
			],
			'ai.openclaw.unmarked': [['writer', null, []], scoutOnly],
			'ai.openclaw.explicit': [['writer', null, []], scoutOnly],
			'ai.openclaw.explicit-sole': [['writer', folder('ai.openclaw.explicit-sole'), ['discord/b', 'telegram/t']]],
			'ai.openclaw.twice': [['writer', null, []], scoutOnly, ['idle', null, []]],
			'ai.openclaw.star': [
				['writer', folder('ai.openclaw.star'), ['telegram/t']],
				['scout', null, []],
			],
			'ai.openclaw.implicit': [
				['main', folder('ai.openclaw.implicit'), ['telegram/t', 'discord/b', 'discord/default']],
			],
		});
	});

	it('reads bindings as OpenClaw routes by them: an ACP one names nothing, a scoped one leaves its account to the owner too', async () => {
		const home = freshHome();
		const accounts = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => [id, {token: id}]));
		const discord = (accountId: string, scope: object = {}) => ({channel: 'discord', accountId, ...scope});
		openclawGateway(home, 'ai.openclaw.gateway', {
			agents: {entries: {writer: {default: true}, scout: {}}},
			bindings: [
				// An ACP binding routes nothing: no platform for its agent, and the owner keeps the account.
				{type: 'acp', agentId: 'scout', match: discord('a')},
				// Scoped to a peer, a guild, a team or roles: its agent gets some of the account's messages, the
				// owner the rest.
				{agentId: 'scout', match: discord('b', {peer: {kind: 'direct', id: '7'}})},
				{agentId: 'scout', match: discord('c', {guildId: '123'})},
				{agentId: 'scout', match: discord('d', {teamId: 'T1'})},
				{agentId: 'scout', match: discord('e', {roles: ['456']})},
				// Unscoped, empty scopes being none: the whole account is its agent's.
				{agentId: 'scout', match: discord('f')},
				{agentId: 'scout', match: discord('g', {peer: null, guildId: ' ', teamId: '', roles: []})},
			],
			channels: {discord: {accounts}},
		});
		const found = await gateway('ai.openclaw.gateway');
		expect(found?.agents.map((agent) => [agent.key, agent.platforms?.map((p) => p.account)])).toEqual([
			['writer', ['a', 'b', 'c', 'd', 'e']],
			['scout', ['b', 'c', 'd', 'e', 'f', 'g']],
		]);
	});

	it('compares account IDs as OpenClaw normalizes them, listing an account as the channel spells it', async () => {
		const home = freshHome();
		openclawGateway(home, 'ai.openclaw.gateway', {
			agents: {entries: {writer: {default: true}, scout: {}}},
			bindings: [
				// Case and spaces around it don't count: these name desk, Ops and the channel's default account.
				{agentId: 'scout', match: {channel: 'discord', accountId: ' DESK '}},
				{agentId: 'scout', match: {channel: 'discord', accountId: 'ops'}},
				{agentId: 'scout', match: {channel: 'discord', accountId: 'Default'}},
				// One the channel doesn't have is still off.
				{agentId: 'scout', match: {channel: 'discord', accountId: 'Gone'}},
			],
			channels: {discord: {token: 'x', accounts: {desk: {token: 'd'}, Ops: {token: 'o'}, idle: {token: 'i'}}}},
		});
		const found = await gateway('ai.openclaw.gateway');
		expect(found?.agents.map((agent) => [agent.key, agent.platforms?.map((p) => [p.account, p.on])])).toEqual([
			['writer', [['idle', true]]],
			[
				'scout',
				[
					['desk', true],
					['Ops', true],
					['default', true],
					['gone', false],
				],
			],
		]);
		// An account of exactly that ID first, as OpenClaw looks one up: ops, not the Ops before it.
		openclawGateway(home, 'ai.openclaw.exact', {
			agents: {entries: {writer: {default: true}, scout: {}}},
			bindings: [{agentId: 'scout', match: {channel: 'discord', accountId: 'ops'}}],
			channels: {discord: {accounts: {Ops: {token: 'o', enabled: false}, ops: {token: 'p'}}}},
		});
		const exact = await gateway('ai.openclaw.exact');
		expect(exact?.agents.map((agent) => [agent.key, agent.platforms?.map((p) => [p.account, p.on])])).toEqual([
			['writer', []],
			['scout', [['ops', true]]],
		]);
	});

	it('gives a channel with a tokenFile its default account, and Discord one for DISCORD_BOT_TOKEN where OpenClaw reads it', async () => {
		const home = freshHome();
		const discord = {channels: {discord: {}}};
		openclawGateway(home, 'ai.openclaw.file', {channels: {telegram: {tokenFile: '/srv/telegram.token'}}});
		// Each place alone: the plist's environment, the env wrapper's file, the state folder's .env, env.vars.
		openclawGateway(home, 'ai.openclaw.plist', discord, {}, {DISCORD_BOT_TOKEN: 'x'});
		openclawGateway(home, 'ai.openclaw.wrapper', discord, {DISCORD_BOT_TOKEN: 'x'});
		put(path.join(openclawGateway(home, 'ai.openclaw.dotenv', discord), '.env'), 'DISCORD_BOT_TOKEN="x" # the bot\n');
		openclawGateway(home, 'ai.openclaw.vars', {...discord, env: {vars: {DISCORD_BOT_TOKEN: 'x'}}});
		// Set to nothing, or for a Discord the config doesn't have, even one a binding names: no account.
		put(path.join(openclawGateway(home, 'ai.openclaw.empty', discord), '.env'), 'DISCORD_BOT_TOKEN= # none\n');
		openclawGateway(
			home,
			'ai.openclaw.unconfigured',
			{channels: {telegram: {}}, bindings: [{agentId: 'main', match: {channel: 'discord', accountId: '*'}}]},
			{DISCORD_BOT_TOKEN: 'x'},
		);
		const platforms = Object.fromEntries(
			(await gateways()).map((each) => [
				each.label,
				each.agents[0]?.platforms?.map((p) => [p.platform, p.account, p.on]),
			]),
		);
		const discordDefault = [['discord', 'default', true]];
		expect(platforms).toEqual({
			'ai.openclaw.file': [['telegram', 'default', true]],
			'ai.openclaw.plist': discordDefault,
			'ai.openclaw.wrapper': discordDefault,
			'ai.openclaw.dotenv': discordDefault,
			'ai.openclaw.vars': discordDefault,
			'ai.openclaw.empty': [],
			'ai.openclaw.unconfigured': [],
		});
	});

	it('counts a channel’s token for its default account only when it is set, as OpenClaw does', async () => {
		const home = freshHome();
		// Blank text or null is no token: no default account beside the named ones.
		openclawGateway(home, 'ai.openclaw.blank', {
			channels: {
				telegram: {tokenFile: '', botToken: null, accounts: {t: {botToken: 't'}}},
				discord: {token: '  ', accounts: {d: {token: 'd'}}},
			},
		});
		// A value that isn't text, such as a secret reference, is one.
		openclawGateway(home, 'ai.openclaw.reference', {
			channels: {discord: {token: {source: 'env', provider: 'default', id: 'BOT_TOKEN'}, accounts: {d: {token: 'd'}}}},
		});
		const platforms = Object.fromEntries(
			(await gateways()).map((each) => [
				each.label,
				each.agents[0]?.platforms?.map((p) => `${p.platform}/${p.account}`),
			]),
		);
		expect(platforms).toEqual({
			'ai.openclaw.blank': ['telegram/t', 'discord/d'],
			'ai.openclaw.reference': ['discord/d', 'discord/default'],
		});
	});

	it('gives a Discord the config doesn’t have its default account for DISCORD_BOT_TOKEN only with --ambient-channels', async () => {
		const home = freshHome();
		const gatewayWith = (label: string, config: object, env: Record<string, string>, args = ['--ambient-channels']) => {
			const state = path.join(home, label);
			plainGateway(home, label, {OPENCLAW_STATE_DIR: state, ...env}, args);
			put(path.join(state, 'openclaw.json'), JSON.stringify(config));
		};
		const token = {DISCORD_BOT_TOKEN: 'x'};
		// OpenClaw's gateway starts a channel from its environment alone only when run with --ambient-channels
		// (or its deprecated alias): the owner has it, or the agent a binding gives it to.
		gatewayWith('ai.openclaw.owner', {}, token);
		gatewayWith(
			'ai.openclaw.bound',
			{
				agents: {entries: {writer: {default: true}, scout: {}}},
				bindings: [{agentId: 'scout', match: {channel: 'discord'}}],
			},
			token,
			['--dev-ambient-channels'],
		);
		// Without the flag, or without a token: nothing.
		gatewayWith('ai.openclaw.plain', {}, token, []);
		gatewayWith('ai.openclaw.none', {}, {});
		const rosters = Object.fromEntries(
			(await gateways()).map((each) => [
				each.label,
				each.agents.map((agent) => [agent.key, agent.platforms?.map((p) => [p.platform, p.account, p.on])]),
			]),
		);
		expect(rosters).toEqual({
			'ai.openclaw.owner': [['main', [['discord', 'default', true]]]],
			'ai.openclaw.bound': [
				['writer', []],
				['scout', [['discord', 'default', true]]],
			],
			'ai.openclaw.plain': [['main', []]],
			'ai.openclaw.none': [['main', []]],
		});
	});

	it('takes the roster as OpenClaw does: an explicit empty one has no agent, and IDs are normalized', async () => {
		const home = freshHome();
		openclawGateway(home, 'ai.openclaw.empty', {agents: {entries: {}}, channels: {discord: {token: 'x'}}});
		openclawGateway(home, 'ai.openclaw.list', {agents: {list: []}});
		// entries before list; each ID as OpenClaw normalizes it, the first of each kept; an entry that
		// isn't an object is none; bindings name agents, and channels, as OpenClaw normalizes them.
		openclawGateway(home, 'ai.openclaw.ids', {
			agents: {
				entries: {Writer: {name: 'First'}, writer: {name: 'Second'}, ' My Agent! ': {}, broken: 'not an entry'},
				list: [{id: 'listed'}],
			},
			bindings: [{agentId: ' WRITER ', match: {channel: 'Telegram', accountId: 'x'}}],
			channels: {telegram: {accounts: {x: {botToken: 'x'}}}},
		});
		const rosters = Object.fromEntries(
			(await gateways()).map((each) => [
				each.label,
				each.agents.map((agent) => [agent.key, agent.name, agent.platforms?.map((p) => `${p.platform}/${p.account}`)]),
			]),
		);
		expect(rosters).toEqual({
			'ai.openclaw.empty': [],
			'ai.openclaw.list': [],
			'ai.openclaw.ids': [
				['writer', 'First', ['telegram/x']],
				['my-agent', 'my-agent', []],
			],
		});
	});

	it('says a config it can’t read as plain JSON can’t be read, and lists none of its agents', async () => {
		const home = freshHome();
		const each = (label: string, text: string | null) => {
			const state = path.join(home, label);
			openclawAgent(home, label, state);
			if (text !== null) put(path.join(state, 'openclaw.json'), text);
			return path.join(state, 'openclaw.json');
		};
		each(
			'ai.openclaw.json5',
			"{\n  // OpenClaw reads JSON5\n  agents: {entries: {a: {}}},\n  token: 'json5-token',\n}\n",
		);
		each('ai.openclaw.include', JSON.stringify({$include: './more.json', agents: {entries: {a: {}}}}));
		// OpenClaw follows one at any depth: without it, the agents read here wouldn't be all of them.
		each('ai.openclaw.deep', JSON.stringify({agents: {defaults: {}, entries: {$include: './agents.json5'}}}));
		each('ai.openclaw.array', '[]');
		chmodSync(each('ai.openclaw.locked', '{}'), 0o000);
		const reasons = Object.fromEntries(
			(await gateways()).map((found) => [found.label, [found.problem, found.reason, found.agents]]),
		);
		expect(reasons).toEqual({
			'ai.openclaw.json5': [
				'config-unreadable',
				'Its config isn’t plain JSON (JSON5, say), which SoloCrew doesn’t read yet',
				[],
			],
			'ai.openclaw.include': ['config-unreadable', 'Its config uses $include, which SoloCrew doesn’t follow yet', []],
			'ai.openclaw.deep': ['config-unreadable', 'Its config uses $include, which SoloCrew doesn’t follow yet', []],
			'ai.openclaw.array': [
				'config-unreadable',
				'Its config isn’t plain JSON (JSON5, say), which SoloCrew doesn’t read yet',
				[],
			],
			'ai.openclaw.locked': ['config-unreadable', 'Its config file can’t be read there', []],
		});
	});
});

describe.skipIf(!MAC)('scanning for Hermes gateways', () => {
	it('finds each home: HERMES_HOME, a --profile inside the osascript line, or ~/.hermes', async () => {
		const home = freshHome();
		const scout = path.join(home, 'elsewhere', 'profiles', 'scout');
		hermesAgent(home, 'ai.hermes.gateway-scout', 'scout', {HERMES_HOME: scout, HERMES_SUPERVISED_CHILD: '1'});
		// terminal.cwd: the cwd key right under the top-level terminal block, comment and quotes taken off.
		put(
			path.join(scout, 'config.yaml'),
			`model: x\nterminal:\n  backend: local\n  docker:\n    cwd: /nested\n  cwd: "${home}/work/scout" # main folder\nother:\n  cwd: /other\n`,
		);
		put(path.join(scout, '.env'), "TERMINAL_CWD='/from-env'\n");
		const platforms = {
			discord: {state: 'connected', error_code: null, error_message: null},
			// Hermes keeps an exception's text as the message, which can quote a token: only the code is read.
			telegram: {
				state: 'retrying',
				error_code: 'telegram_conflict',
				error_message: 'The token `123456:hermes-message-secret` was rejected',
			},
			api_server: {state: 'connected', listener_base: 'http://127.0.0.1:8642'},
			webhook: {state: 'connected'},
			msgraph_webhook: {state: 'connected'},
			'mini:discord': {state: 'connected'},
		};
		put(path.join(scout, 'gateway_state.json'), JSON.stringify({pid: 77, gateway_state: 'running', platforms}));
		job('ai.hermes.gateway-scout', 77);
		// No HERMES_HOME: the --profile Hermes's plist names; placeholders skipped down to MESSAGING_CWD.
		hermesAgent(home, 'ai.hermes.gateway-mini', 'mini');
		const mini = path.join(home, '.hermes', 'profiles', 'mini');
		put(path.join(mini, 'config.yaml'), 'terminal:\n  backend: local\n  cwd: .\nother:\n  cwd: /other\n');
		put(path.join(mini, '.env'), 'TERMINAL_CWD=auto\nMESSAGING_CWD="~/mini work"\n');
		job('ai.hermes.gateway-mini', 'stopped');
		// Neither: ~/.hermes, the profile Hermes calls default.
		hermesAgent(home, 'ai.hermes.gateway', null);
		put(path.join(home, '.hermes', 'config.yaml'), 'terminal:\n  cwd: cwd\n');
		const hermesAgents = Object.fromEntries((await gateways()).map((each) => [each.label, each]));
		const none = {account: null, on: null, onThisServer: false, applicationId: null};
		expect(hermesAgents['ai.hermes.gateway-scout']).toEqual({
			harness: 'hermes',
			label: 'ai.hermes.gateway-scout',
			state: 'running',
			pid: 77,
			home: scout,
			problem: null,
			reason: null,
			discordApiUrl: null,
			agents: [
				{
					key: 'scout',
					name: 'scout',
					mainFolder: path.join(home, 'work', 'scout'),
					// Hermes talks to Discord itself: none is on this server.
					platforms: [
						{...none, platform: 'discord', state: 'connected', error: null},
						{...none, platform: 'telegram', state: 'retrying', error: 'telegram_conflict'},
					],
					claimed: null,
				},
			],
		});
		expect(hermesAgents['ai.hermes.gateway-mini']).toMatchObject({
			state: 'stopped',
			home: mini,
			// No status file: its platforms aren't known.
			agents: [{key: 'mini', name: 'mini', mainFolder: path.join(home, 'mini work'), platforms: null}],
		});
		expect(hermesAgents['ai.hermes.gateway']).toMatchObject({
			state: 'not-loaded',
			home: path.join(home, '.hermes'),
			agents: [{key: 'default', name: 'hermes', mainFolder: null, platforms: null}],
		});
	});

	it('calls the bare label’s profile default, wherever HERMES_HOME puts its home', async () => {
		const home = freshHome();
		// What Hermes writes for a ~/.hermes that links to another folder: that folder, symlinks resolved.
		const data = path.join(home, 'hermes-data');
		hermesAgent(home, 'ai.hermes.gateway', null, {HERMES_HOME: data});
		expect(await gateway('ai.hermes.gateway')).toMatchObject({
			home: data,
			agents: [{key: 'default', name: 'hermes'}],
		});
	});

	it('reads terminal.cwd quoted or not, a comment after it, and Windows line endings', async () => {
		const home = freshHome();
		// A # inside the quotes is the folder's; one after whitespace outside them starts a comment.
		hermesProfile(home, 'quoted', 'terminal:\n  cwd: "/srv/Project # 1" # where it works\n');
		hermesProfile(home, 'crlf', 'terminal:\r\n  cwd: /srv/work # where it works\r\n');
		const folders = Object.fromEntries((await gateways()).map((each) => [each.label, each.agents[0]?.mainFolder]));
		expect(folders).toEqual({
			'ai.hermes.gateway-crlf': '/srv/work',
			'ai.hermes.gateway-quoted': '/srv/Project # 1',
		});
	});

	it('maps a docker backend’s cwd in the container to the Mac through its volumes; other backends have none', async () => {
		const home = freshHome();
		const docker = (cwd: string) =>
			[
				'terminal:',
				'  backend: docker',
				`  cwd: ${cwd}`,
				'  docker_mount_cwd_to_workspace: false',
				'  docker_volumes:',
				'    - /srv/agent:/workspace:rw',
				'    - /srv/gog:/workspace/.config/gogcli:rw',
				'    - /srv/cache:/output',
				'    - /srv/skills:/srv/skills:ro',
				'other: x',
				'',
			].join('\n');
		// The cwd is a path in the container: the host side of the volume holding it, the innermost one.
		// terminal.backend wins over TERMINAL_ENV, and terminal.cwd over TERMINAL_CWD.
		hermesProfile(home, 'first', docker('/workspace'), 'TERMINAL_ENV=ssh\n');
		hermesProfile(home, 'nested', docker('/workspace/.config/gogcli/x'), 'TERMINAL_CWD=/output\n');
		// The longest container path wins wherever it is in the list.
		hermesProfile(
			home,
			'inner-first',
			'terminal:\n  backend: docker\n  cwd: /workspace/.config/gogcli/x\n  docker_volumes:\n  - /srv/gog:/workspace/.config/gogcli\n  - /srv/agent:/workspace\n',
		);
		// No volume holds it (/workspace-old isn't under /workspace). MESSAGING_CWD is a folder on the Mac,
		// never the cwd.
		hermesProfile(home, 'unmapped', docker('/workspace-old'), 'MESSAGING_CWD=/srv/project\n');
		// A list at its key's indent, as PyYAML writes one, its items quoted or not, a comment after one, and
		// Windows line endings. A named volume that doesn't hold the cwd, and an item of four parts, which is
		// no volume, change nothing.
		hermesProfile(
			home,
			'indentless',
			[
				'terminal:',
				'  backend: docker',
				'  docker_volumes:',
				'  - "/srv/My Agent/:/workspace/:rw" # its folder',
				'  - gogcache:/workspace/cache',
				"  - '/srv/wrong:/workspace/sub:rw:x'",
				'  cwd: /workspace/sub',
				'',
			].join('\r\n'),
		);
		// A flow-style list reads as none, and with the mount off MESSAGING_CWD doesn't stand for the cwd.
		hermesProfile(
			home,
			'flow',
			'terminal:\n  backend: docker\n  cwd: /workspace\n  docker_volumes: [/srv/agent:/workspace]\n',
			'MESSAGING_CWD=/srv/project\n',
		);
		// A named volume (a host side that isn't an absolute path) inside a bind mount hides it there: what it
		// holds is in Docker's storage, no folder on this Mac. An item that is only a container path is none:
		// Hermes skips an item without a colon.
		hermesProfile(
			home,
			'named',
			'terminal:\n  backend: docker\n  cwd: /workspace/sub/x\n  docker_volumes:\n    - /srv/agent:/workspace\n    - cache:/workspace/sub\n',
		);
		hermesProfile(
			home,
			'colonless',
			'terminal:\n  backend: docker\n  cwd: /workspace/tmp/x\n  docker_volumes:\n    - /srv/agent:/workspace\n    - /workspace/tmp\n',
		);
		// A trailing slash is no part of the folder, nor does a host side of / double one.
		hermesProfile(
			home,
			'trailing',
			'terminal:\n  backend: docker\n  cwd: /workspace/sub/\n  docker_volumes:\n    - /srv/agent:/workspace\n',
		);
		hermesProfile(
			home,
			'root-host',
			'terminal:\n  backend: docker\n  cwd: /host/x\n  docker_volumes:\n    - /:/host:ro\n',
		);
		// Keys spelled as YAML allows: a space before the colon, or quoted.
		hermesProfile(
			home,
			'spaced',
			'terminal :\n  backend : docker\n  cwd : /workspace\n  docker_volumes :\n    - /srv/agent:/workspace\n',
		);
		hermesProfile(
			home,
			'quoted-keys',
			`"terminal":\n  "backend": docker\n  'cwd': /workspace/q\n  "docker_volumes":\n  - /srv/agent:/workspace\n`,
		);
		// Without the mount, Hermes drops a cwd under /Users/ or /home/ and a relative one, as no container has
		// them: none, though a volume would map it.
		hermesProfile(
			home,
			'host-path',
			'terminal:\n  backend: docker\n  cwd: /home/someone/skills\n  docker_volumes:\n    - /home/someone/skills:/home/someone/skills:ro\n',
		);
		hermesProfile(
			home,
			'relative',
			'terminal:\n  backend: docker\n  cwd: workspace/sub\n  docker_volumes:\n    - /srv/agent:/workspace\n',
		);
		// The backend from TERMINAL_ENV and the cwd from TERMINAL_CWD in .env when config.yaml has neither; a
		// host side's leading ~/ is the home folder.
		hermesProfile(
			home,
			'env',
			'terminal:\n  docker_volumes:\n    - ~/agent:/workspace\n',
			'TERMINAL_ENV=Docker\nTERMINAL_CWD=/workspace/env\n',
		);
		// Another backend runs elsewhere: its cwd is no folder on this Mac. .env as python-dotenv reads it,
		// spaces around the = allowed.
		hermesProfile(home, 'ssh', 'terminal:\n  backend: ssh\n  cwd: /srv/remote\n');
		hermesProfile(home, 'spaced-env', 'model: x\n', 'TERMINAL_ENV = ssh\nTERMINAL_CWD=/srv/project\n');
		const folders = Object.fromEntries((await gateways()).map((each) => [each.label, each.agents[0]?.mainFolder]));
		expect(folders).toEqual({
			'ai.hermes.gateway-colonless': '/srv/agent/tmp/x',
			'ai.hermes.gateway-env': path.join(home, 'agent', 'env'),
			'ai.hermes.gateway-first': '/srv/agent',
			'ai.hermes.gateway-flow': null,
			'ai.hermes.gateway-host-path': null,
			'ai.hermes.gateway-indentless': '/srv/My Agent/sub',
			'ai.hermes.gateway-inner-first': '/srv/gog/x',
			'ai.hermes.gateway-named': null,
			'ai.hermes.gateway-nested': '/srv/gog/x',
			'ai.hermes.gateway-quoted-keys': '/srv/agent/q',
			'ai.hermes.gateway-relative': null,
			'ai.hermes.gateway-root-host': '/x',
			'ai.hermes.gateway-spaced': '/srv/agent',
			'ai.hermes.gateway-spaced-env': null,
			'ai.hermes.gateway-ssh': null,
			'ai.hermes.gateway-trailing': '/srv/agent/sub',
			'ai.hermes.gateway-unmapped': null,
		});
	});

	it('takes the folder a docker backend mounts at /workspace as Hermes does: a host path, or MESSAGING_CWD for no cwd', async () => {
		const home = freshHome();
		// A folder on this Mac outside /workspace and /root, which Hermes takes for a host path too.
		const project = path.join(home, 'project');
		mkdirSync(project);
		const mounted = (on: string, cwd: string, volumes = '') =>
			`terminal:\n  backend: docker\n  cwd: ${cwd}\n  docker_mount_cwd_to_workspace: ${on}\n${volumes}`;
		// A host path is that folder, though a volume's container path holds it; its ~/ expanded, its . and ..
		// resolved, its trailing slash dropped.
		hermesProfile(home, 'host', mounted('true', '~/project', `  docker_volumes:\n    - /srv/elsewhere:${home}\n`));
		hermesProfile(home, 'dots', mounted('True', '/home/someone/./work//x/../'));
		// No cwd (a placeholder): MESSAGING_CWD, when it is a host path itself, under /home/ or an existing
		// folder. The mount is on for YAML's true values, y and 1 among them.
		hermesProfile(home, 'placeholder', mounted('y', '.'), 'MESSAGING_CWD=/home/someone/project/\n');
		hermesProfile(home, 'folder', mounted('1', 'cwd'), `MESSAGING_CWD=${project}\n`);
		hermesProfile(home, 'nowhere', mounted('Yes', 'auto'), 'MESSAGING_CWD=/srv/nowhere\n');
		// A path in the container gets no mount: the host side of a volume holding it, else none.
		hermesProfile(home, 'container', mounted('on', '/workspace/sub'), 'MESSAGING_CWD=/home/someone/project\n');
		hermesProfile(home, 'mapped', mounted('ON', '/workspace/sub', '  docker_volumes:\n    - /srv/agent:/workspace\n'));
		// The mount off: MESSAGING_CWD stands for nothing.
		hermesProfile(home, 'unmounted', mounted('no', 'auto'), 'MESSAGING_CWD=/home/someone/project\n');
		const folders = Object.fromEntries((await gateways()).map((each) => [each.label, each.agents[0]?.mainFolder]));
		expect(folders).toEqual({
			'ai.hermes.gateway-container': null,
			'ai.hermes.gateway-dots': '/home/someone/work',
			'ai.hermes.gateway-folder': project,
			'ai.hermes.gateway-host': project,
			'ai.hermes.gateway-mapped': '/srv/agent/sub',
			'ai.hermes.gateway-nowhere': null,
			'ai.hermes.gateway-placeholder': '/home/someone/project',
			'ai.hermes.gateway-unmounted': null,
		});
	});
});

describe.skipIf(!MAC)('which LaunchAgents are gateways', () => {
	it('takes OpenClaw’s jobs that run its gateway and Hermes’s gateways, one per label, as launchd knows them', async () => {
		const home = freshHome();
		const hermes = (file: string, label: string, hermesHome: string) =>
			launchAgent(home, file, {
				Label: label,
				ProgramArguments: ['/bin/sh'],
				EnvironmentVariables: {HERMES_HOME: hermesHome},
			});
		// OpenClaw's node host, and a job of its that doesn't run the gateway, aren't gateways.
		launchAgent(home, 'ai.openclaw.node.plist', {
			Label: 'ai.openclaw.node',
			ProgramArguments: ['node', 'index.js', 'node'],
		});
		launchAgent(home, 'ai.openclaw.tool.plist', {Label: 'ai.openclaw.tool', ProgramArguments: ['node', 'gateways']});
		launchAgent(home, 'com.example.other.plist', {Label: 'com.example.other', ProgramArguments: ['gateway']});
		// A backup isn't a plist the scan reads.
		hermes('ai.hermes.gateway-bak.plist.bak-2026-12-01', 'ai.hermes.gateway-bak', '/srv/bak');
		// Two files with one label: the one named after it wins over one listed before it; else the first.
		hermes('a-copy.plist', 'ai.hermes.gateway-dup', '/srv/copy');
		hermes('ai.hermes.gateway-dup.plist', 'ai.hermes.gateway-dup', '/srv/named');
		hermes('b1.plist', 'ai.hermes.gateway-pair', '/srv/first');
		hermes('b2.plist', 'ai.hermes.gateway-pair', '/srv/second');
		// Not a property list at all.
		put(path.join(home, 'Library', 'LaunchAgents', 'ai.hermes.gateway-broken.plist'), 'not a plist');
		job('ai.hermes.gateway-dup', 501);
		job('ai.hermes.gateway-pair', 'stopped');
		job('ai.openclaw.node', 9);
		const found = (await gateways()).map((each) => [each.label, each.home, each.state, each.pid]);
		expect(found).toEqual([
			['ai.hermes.gateway-dup', '/srv/named', 'running', 501],
			['ai.hermes.gateway-pair', '/srv/first', 'stopped', null],
		]);
		// launchd was only asked about labels a gateway may have, and only with `list`.
		const asked = readFileSync(path.join(world, 'launchctl.log'), 'utf8').trim().split('\n').sort();
		expect(asked).toEqual([
			'list ai.hermes.gateway-dup',
			'list ai.hermes.gateway-dup',
			'list ai.hermes.gateway-pair',
			'list ai.hermes.gateway-pair',
			'list ai.openclaw.node',
			'list ai.openclaw.tool',
		]);
	});

	it('finds no gateway on a Mac without LaunchAgents', async () => {
		const home = freshHome();
		rmSync(path.join(home, 'Library'), {recursive: true});
		await expect(scan()).resolves.toEqual({outcome: 'scanned', gateways: []});
	});
});

describe.skipIf(!MAC)('what leaves the Mac', () => {
	it('prints no token or other environment value, from any file it reads, and changes no file', async () => {
		const home = freshHome();
		const secrets = [
			'plist-env-secret',
			'env-file-secret',
			'dotenv-secret',
			'account-token-secret',
			'channel-token-secret',
			'env-vars-secret',
			'sandbox-secret',
			'json5-secret',
			'hermes-plist-secret',
			'hermes-dotenv-secret',
			'hermes-state-secret',
			'hermes-message-secret',
			'platform-state-secret',
			'url-user',
			'url-password-secret',
			'url-query-secret',
			'url space-secret',
			'slash-secret',
			'discord-plist-secret',
			'discord-file-secret',
			'discord-dotenv-secret',
			'discord-vars-secret',
		];
		const state = path.join(home, '.openclaw');
		openclawAgent(
			home,
			'ai.openclaw.gateway',
			state,
			{OPENCLAW_GATEWAY_TOKEN: 'env-file-secret', DISCORD_BOT_TOKEN: 'discord-file-secret'},
			{OPENAI_API_KEY: 'plist-env-secret', DISCORD_BOT_TOKEN: 'discord-plist-secret'},
		);
		// A server address with credentials, a query and a fragment: only its scheme, host and path are printed.
		const address =
			'https://url-user:url-password-secret@chat.example.com/api/v1?key=url-query-secret#url-query-secret';
		put(
			path.join(state, '.env'),
			`ANTHROPIC_API_KEY=dotenv-secret\nDISCORD_BOT_TOKEN=discord-dotenv-secret\nDISCORD_API_URL=${address}\n`,
		);
		// A password with a space or a slash in it: such an address doesn't read cleanly, and none is printed.
		for (const [label, password] of [
			['ai.openclaw.slashed', 'url/slash-secret'],
			['ai.openclaw.spaced', 'url space-secret'],
		]) {
			openclawAgent(home, label, path.join(home, label), {
				DISCORD_API_URL: `https://url-user:${password}@chat.example.com/api/v1`,
			});
		}
		const config = {
			agents: {entries: {writer: {name: 'Writer', sandbox: {env: {KEY: 'sandbox-secret'}}}}},
			bindings: [{agentId: 'writer', match: {channel: 'discord', accountId: '*'}}],
			channels: {discord: {token: 'channel-token-secret', accounts: {bot: {token: 'account-token-secret'}}}},
			env: {vars: {OTHER_KEY: 'env-vars-secret', DISCORD_BOT_TOKEN: 'discord-vars-secret'}},
		};
		put(path.join(state, 'openclaw.json'), JSON.stringify(config));
		const json5 = path.join(home, 'json5-state');
		openclawAgent(home, 'ai.openclaw.json5', json5);
		put(path.join(json5, 'openclaw.json'), "{token: 'json5-secret', other: json5-secret}\n");
		const scout = path.join(home, '.hermes', 'profiles', 'scout');
		hermesAgent(home, 'ai.hermes.gateway-scout', 'scout', {DISCORD_BOT_TOKEN: 'hermes-plist-secret'});
		put(path.join(scout, '.env'), 'DISCORD_BOT_TOKEN=hermes-dotenv-secret\nTERMINAL_CWD=/srv/scout\n');
		put(path.join(scout, 'config.yaml'), 'terminal:\n  cwd: /srv/scout\n');
		const status = {
			pid: 1,
			argv: ['hermes', '--token', 'hermes-state-secret'],
			platforms: {
				discord: {state: 'connected', error_message: 'The token `1:hermes-message-secret` was rejected'},
				// A state is a code too: no other text of the file is printed.
				telegram: {state: 'Rejected platform-state-secret'},
			},
		};
		put(path.join(scout, 'gateway_state.json'), JSON.stringify(status));
		job('ai.openclaw.gateway', 31);
		const before = tree(home);
		const found = await gateways();
		expect(found.map((each) => [each.label, each.discordApiUrl])).toEqual([
			['ai.hermes.gateway-scout', null],
			['ai.openclaw.gateway', 'https://chat.example.com/api/v1'],
			['ai.openclaw.json5', null],
			['ai.openclaw.slashed', null],
			['ai.openclaw.spaced', null],
		]);
		expect(found[0]?.agents[0]?.platforms?.map((each) => [each.platform, each.state])).toEqual([
			['discord', 'connected'],
			['telegram', null],
		]);
		const printed = fake.outputs.join('\n');
		expect(printed).toContain('ai.openclaw.gateway');
		for (const secret of secrets) expect(printed).not.toContain(secret);
		expect(tree(home)).toEqual(before);
	});
});

describe('reading what a device sent', () => {
	const MARK = '@@solocrew:';
	const answer = (jobs: string, body: unknown) => {
		const text = typeof body === 'string' ? body : JSON.stringify(body);
		const read = readAnswer(`\n${MARK}jobs\n${jobs}\n${MARK}scan\n${text}\n\nsolocrew-done\n`);
		if (read === null) throw new Error('No answer');
		return read;
	};
	const context = {apiUrl: API_URL, claimed: [], device: 'local'};
	const openclaw = {
		harness: 'openclaw',
		label: 'ai.openclaw.gateway',
		home: '/Users/someone/.openclaw',
		problem: null,
		reason: null,
		discordApiUrl: 'https://chat.example.com/api/v1',
		agents: [] as Array<unknown>,
	};
	const platform = {platform: 'discord', account: 'bot', on: true, state: null, error: null, applicationId: '42'};

	it('says a scan it can’t read failed', () => {
		for (const body of ['not json', '[]', {gateways: 'many'}, '']) {
			expect(readScan(answer('', body), context)).toEqual({
				outcome: 'failed',
				reason: 'The scan’s answer couldn’t be read',
			});
		}
	});

	it('drops gateways, agents and platforms that don’t validate, and fields that don’t', () => {
		const agents = [
			{key: 'ok', name: 'Fine', mainFolder: '/Users/someone/work', platforms: [platform]},
			// Another agent with that key, a key out of pattern, a name and a folder that don't validate.
			{key: 'ok', name: 'Again', mainFolder: null, platforms: []},
			{key: 'not ok', name: 'Spaced', mainFolder: null, platforms: []},
			{key: 'named', name: 'Line\nbreak', mainFolder: 'relative/folder', platforms: 'some'},
			{
				key: 'platforms',
				name: 'x'.repeat(201),
				mainFolder: '/Users/someone/p',
				platforms: [
					{...platform, platform: 'tele\u0007gram'},
					{...platform, account: 'a'.repeat(129)},
					{...platform, account: null, on: 'yes', state: 'Connected as bot', error: 'A message', applicationId: '12a'},
					{...platform, error: 'telegram_conflict', applicationId: '1'.repeat(21)},
					'not a platform',
				],
			},
		];
		const gateways = [
			{...openclaw, agents},
			{...openclaw, home: '/elsewhere'},
			{...openclaw, label: 'ai.openclaw.spaced label'},
			{...openclaw, label: 'ai.openclaw.relative', home: 'relative'},
			{...openclaw, label: 'ai.other.harness', harness: 'other'},
			// A config file that isn't an absolute path is none.
			{...openclaw, label: 'ai.openclaw.url', discordApiUrl: 'javascript:alert(1)', configFile: 'openclaw.json'},
			{...openclaw, label: 'ai.openclaw.nourl', discordApiUrl: 'not a url'},
			{...openclaw, label: 'ai.openclaw.secret', discordApiUrl: 'https://user:secret@chat.example.com/api/v1'},
		];
		const jobs =
			'ai.openclaw.gateway\t12x\nai.openclaw.url\t12345678901\nai.openclaw.nourl\t77\nai.openclaw.nourl\tstopped';
		const read = readScan(answer(jobs, {gateways}), context);
		const off = {state: null, error: null, onThisServer: true, applicationId: '42'};
		expect(read).toEqual({
			outcome: 'scanned',
			gateways: [
				{
					...openclaw,
					// A PID that isn't digits leaves the job unknown to launchd.
					state: 'not-loaded',
					pid: null,
					agents: [
						{
							key: 'ok',
							name: 'Fine',
							mainFolder: '/Users/someone/work',
							platforms: [{...platform, ...off}],
							claimed: null,
						},
						{key: 'named', name: 'named', mainFolder: null, platforms: null, claimed: null},
						{
							key: 'platforms',
							name: 'platforms',
							mainFolder: '/Users/someone/p',
							platforms: [
								{
									platform: 'discord',
									account: null,
									on: null,
									state: null,
									error: null,
									onThisServer: true,
									applicationId: null,
								},
								// An error is a code, never text: a message could quote a token.
								{...platform, ...off, error: 'telegram_conflict', applicationId: null},
							],
							claimed: null,
						},
					],
				},
				{...openclaw, label: 'ai.openclaw.url', discordApiUrl: null, state: 'not-loaded', pid: null},
				{...openclaw, label: 'ai.openclaw.nourl', discordApiUrl: null, state: 'running', pid: 77},
				{...openclaw, label: 'ai.openclaw.secret', discordApiUrl: null, state: 'not-loaded', pid: null},
			],
		});
	});

	it('takes the communities bound to other agents for a Discord account only, as community IDs, every one', () => {
		const many = Array.from({length: 201}, (_, index) => `1575000000000${String(index).padStart(6, '0')}`);
		const platforms = [
			{...platform, boundGuilds: ['1575000000000000002', 'my-crew', 7, '1'.repeat(21)]},
			// However many the answer lists, or no list.
			{...platform, boundGuilds: many},
			{...platform, boundGuilds: '1575000000000000002'},
			{...platform, platform: 'telegram', boundGuilds: ['1575000000000000002']},
		];
		const read = readScan(answer('', {gateways: [{...openclaw, agents: [{key: 'a', name: 'A', platforms}]}]}), context);
		expect(
			read.outcome === 'scanned' && read.gateways[0]?.agents[0]?.platforms?.map((each) => each.boundGuilds),
		).toEqual([['1575000000000000002'], many, undefined, undefined]);
	});

	it('words a config’s problem from the code the device sent, and lists no agent for it', () => {
		const agents = [{key: 'a', name: 'A', mainFolder: null, platforms: []}];
		const gateways = [
			{...openclaw, problem: 'config-unreadable', reason: 'missing', agents},
			// Any other text, even the device's own sentence, isn't shown.
			{...openclaw, label: 'ai.openclaw.b', problem: 'config-unreadable', reason: 'Its config holds abc123', agents},
			{...openclaw, label: 'ai.openclaw.c', problem: 'config-unreadable', reason: 'constructor', agents},
			{...openclaw, label: 'ai.openclaw.d', problem: 'something-else', reason: 'ignored', agents},
		];
		const read = readScan(answer('', {gateways}), context);
		expect(
			read.outcome === 'scanned' && read.gateways.map((each) => [each.problem, each.reason, each.agents.length]),
		).toEqual([
			['config-unreadable', 'Its config file isn’t there', 0],
			['config-unreadable', 'Its config can’t be read', 0],
			['config-unreadable', 'Its config can’t be read', 0],
			[null, null, 1],
		]);
	});

	it('says which Discord accounts are on the server the window asked about, and which agents are claimed', () => {
		const agents = [
			{key: 'a', name: 'A', mainFolder: null, platforms: [platform, {...platform, platform: 'telegram'}]},
		];
		const at = (discordApiUrl: string | null, harness = 'openclaw') => ({
			...openclaw,
			harness,
			label: `ai.openclaw.${randomUUID()}`,
			discordApiUrl,
			agents,
		});
		const servers = [
			at('https://chat.example.com/api/v1'),
			// The same server in another spelling: a capital, the default port, another version.
			at('https://CHAT.example.com:443/api/v9'),
			at('https://other.example.com/api/v10'),
			at('https://chat.example.com/v10'),
			at(null),
			at('https://chat.example.com/api/v1', 'hermes'),
			// A server whose API is at its root, without a version: the root's slash doesn't count.
			at('https://chat.example.com'),
		];
		const onThisServer = (apiUrl: string | null) => {
			const read = readScan(answer('', {gateways: servers}), {...context, apiUrl});
			return read.outcome === 'scanned'
				? read.gateways.map((each) => each.agents[0]?.platforms?.map((p) => p.onThisServer))
				: null;
		};
		const no = [false, false];
		expect(onThisServer(API_URL)).toEqual([[true, false], [true, false], no, no, no, no, no]);
		expect(onThisServer('https://chat.example.com/v10')).toEqual([no, no, no, [true, false], no, no, [true, false]]);
		expect(onThisServer(null)).toEqual([no, no, no, no, no, no, no]);
		// This Mac's records name the agent of that gateway on that Mac only.
		const record = (device: string): SoloCrewClaimedAgent => ({
			id: randomUUID(),
			device,
			harness: 'openclaw',
			gateway: 'ai.openclaw.gateway',
			agent: 'a',
			name: 'A',
			mainFolder: null,
			home: '/Users/someone/.openclaw',
			claimedAt: '2026-12-10T00:00:00.000Z',
		});
		const here = record('local');
		const there = record(STUDIO.id);
		const claimedIn = (device: string) => {
			const read = readScan(answer('', {gateways: [{...openclaw, agents}]}), {
				apiUrl: null,
				claimed: [there, here],
				device,
			});
			return read.outcome === 'scanned' ? read.gateways[0]?.agents[0]?.claimed : undefined;
		};
		expect(claimedIn('local')).toBe(here.id);
		expect(claimedIn(STUDIO.id)).toBe(there.id);
		expect(claimedIn(randomUUID())).toBeNull();
	});
});

describe('rechecking a claimed agent’s account before the device step', () => {
	const record: SoloCrewClaimedAgent = {
		id: randomUUID(),
		device: 'local',
		harness: 'openclaw',
		gateway: 'ai.openclaw.gateway',
		agent: 'writer',
		name: 'Writer',
		mainFolder: null,
		home: '/Users/someone/.openclaw',
		claimedAt: '2026-12-11T00:00:00.000Z',
		account: 'writer-bot',
		botId: '1576000000000000001',
		guildId: '1575000000000000002',
		ownerId: '1575000000000000001',
		apiUrl: API_URL,
	};
	const discord: SoloCrewGatewayPlatform = {
		platform: 'discord',
		account: 'writer-bot',
		on: true,
		state: null,
		error: null,
		onThisServer: true,
		applicationId: '1576000000000000001',
		newGuilds: true,
		boundGuilds: ['1575000000000000009'],
	};
	// The agent's other platforms don't count, even one of that account's ID that says the same.
	const telegram: SoloCrewGatewayPlatform = {...discord, platform: 'telegram'};
	const configFile = '/Users/someone/.openclaw/openclaw.json';
	// The record's gateway with the config file the scan read (`file`), its agent with these platforms.
	const scannedWith = (file: string | undefined, platforms: Array<SoloCrewGatewayPlatform>): SoloCrewScan => ({
		outcome: 'scanned',
		gateways: [
			{
				harness: 'openclaw',
				label: 'ai.openclaw.gateway',
				state: 'running',
				pid: 12,
				home: '/Users/someone/.openclaw',
				configFile: file,
				problem: null,
				reason: null,
				discordApiUrl: 'https://chat.example.com/api/v1',
				agents: [
					{key: 'writer', name: 'Writer', mainFolder: null, platforms: [telegram, ...platforms], claimed: record.id},
				],
			},
		],
	});
	const scanned = (...platforms: Array<SoloCrewGatewayPlatform>) => scannedWith(configFile, platforms);
	const stopped = (found: string) => ({outcome: 'stopped', step: 'account', found, said: ''});

	it('stops as the device step does when its Mac can’t be scanned', () => {
		const reason = 'ssh: connect to host studio.tailnet.example port 22: Operation timed out';
		expect(recheckJoin({outcome: 'unreachable', reason}, record)).toEqual({
			outcome: 'stopped',
			step: 'device',
			found: null,
			said: reason,
		});
		expect(recheckJoin({outcome: 'failed', reason: 'The scan’s answer couldn’t be read'}, record)).toEqual({
			outcome: 'stopped',
			step: 'gateway',
			found: null,
			said: 'The scan’s answer couldn’t be read',
		});
	});

	it('goes on only for the account the window offered, and not where a binding gives the crew to another agent', () => {
		// With the config file the scan read, which the device step holds OpenClaw's CLI to.
		expect(recheckJoin(scanned(discord), record)).toEqual({configFile});
		// Without the list of crews its bindings give other agents, which a fresh scan always has, nothing says
		// the crew isn't one; without the config file the scan read, nothing holds the CLI to it.
		const {boundGuilds: _, ...unlisted} = discord;
		for (const scan of [
			scanned(unlisted),
			scannedWith(undefined, [discord]),
			{outcome: 'scanned', gateways: []} as const,
			scanned(),
			scanned({...discord, account: 'other-bot'}),
			scanned({...discord, on: false}),
			scanned({...discord, onThisServer: false}),
			scanned({...discord, newGuilds: false}),
			scanned({...discord, applicationId: '1576000000000000099'}),
		]) {
			expect(recheckJoin(scan, record)).toEqual(stopped('changed'));
		}
		expect(
			recheckJoin(scanned({...discord, boundGuilds: ['1575000000000000009', record.guildId ?? '']}), record),
		).toEqual(stopped('bound'));
	});
});

describe.skipIf(!MAC)('claiming agents', () => {
	/** An OpenClaw gateway with two agents in this case's home, or in the home given (a device's). */
	function twoAgents(home = freshHome()): {home: string; state: string} {
		const state = path.join(home, '.openclaw');
		openclawAgent(home, 'ai.openclaw.gateway', state);
		const entries = {writer: {name: 'Writer', workspace: '/srv/writer'}, scout: {name: 'Scout'}};
		put(path.join(state, 'openclaw.json'), JSON.stringify({agents: {entries}}));
		job('ai.openclaw.gateway', 12);
		return {home, state};
	}

	it('records a pick from a scan of its own, all or nothing, and keeps one already claimed', async () => {
		const {state} = twoAgents();
		const writer = {gateway: 'ai.openclaw.gateway', agent: 'writer'};
		const scout = {gateway: 'ai.openclaw.gateway', agent: 'scout'};
		// The window's scan is already out of date: the claim records what the app's own scan says now.
		expect((await gateway('ai.openclaw.gateway'))?.agents[0]).toMatchObject({
			name: 'Writer',
			mainFolder: '/srv/writer',
		});
		const entries = {writer: {name: 'Writer Renamed', workspace: '/srv/writer-2'}, scout: {name: 'Scout'}};
		put(path.join(state, 'openclaw.json'), JSON.stringify({agents: {entries}}));
		const first = await claim('local', [writer]);
		expect(first.claimed).toEqual([
			{
				id: expect.stringMatching(/^[0-9a-f-]{36}$/),
				device: 'local',
				harness: 'openclaw',
				gateway: 'ai.openclaw.gateway',
				agent: 'writer',
				name: 'Writer Renamed',
				mainFolder: '/srv/writer-2',
				home: state,
				claimedAt: expect.any(String),
			},
		]);
		const [record] = first.claimed;
		expect(Number.isNaN(Date.parse(record?.claimedAt ?? ''))).toBe(false);
		// The scan marks it.
		expect((await gateway('ai.openclaw.gateway'))?.agents.map((agent) => agent.claimed)).toEqual([record?.id, null]);
		// A pick the scan doesn't list refuses them all, and nothing is recorded.
		await expect(claim('local', [scout, {gateway: 'ai.openclaw.gateway', agent: 'gone'}])).rejects.toThrow(
			'ai.openclaw.gateway on this Mac doesn’t list gone now; scan it again',
		);
		await expect(claim('local', [{gateway: 'ai.openclaw.other', agent: 'writer'}])).rejects.toThrow(
			'ai.openclaw.other on this Mac doesn’t list writer now; scan it again',
		);
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([record]);
		// One already claimed stays as it was; a pick twice in one call is recorded once.
		const second = await claim('local', [writer, scout, scout]);
		expect(second.claimed).toEqual([
			record,
			expect.objectContaining({agent: 'scout', name: 'Scout', mainFolder: null}),
		]);
		// The state carries them, and the next read of config.json has them.
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).claimed).toEqual(second.claimed);
	});

	it('takes only well-formed picks, never values besides their names, and a device that is paired', async () => {
		twoAgents();
		const writer = {gateway: 'ai.openclaw.gateway', agent: 'writer'};
		for (const picks of [
			[],
			Array.from({length: 51}, () => writer),
			[{...writer, name: 'Someone else', mainFolder: '/elsewhere'}],
			[{gateway: 'ai.openclaw.gateway'}],
			[{gateway: 'ai.openclaw.gate way', agent: 'writer'}],
			[{gateway: 'ai.openclaw.gateway', agent: 'a/b'}],
			writer,
			'writer',
		]) {
			await expect(claim('local', picks)).rejects.toThrow('Invalid agents to claim');
		}
		await expect(claim('studio', [writer])).rejects.toThrow('Invalid device');
		await expect(claim(randomUUID(), [writer])).rejects.toThrow('Unknown device');
		await expect(scan(randomUUID())).rejects.toThrow('Unknown device');
		for (const apiUrl of ['ftp://chat.example.com/api/v1', 'https://chat.example.com/api', undefined, 7]) {
			await expect(call(SOLOCREW_CHANNELS.scanAgents, 'local', apiUrl)).rejects.toThrow('Invalid server address');
		}
		expect((await readSoloCrewConfig(paths)).claimed).toBeUndefined();
	});

	it('forgets a record and nothing else, leaving no `claimed` in config.json once none is left', async () => {
		const {home} = twoAgents();
		const state = await claim('local', [
			{gateway: 'ai.openclaw.gateway', agent: 'writer'},
			{gateway: 'ai.openclaw.gateway', agent: 'scout'},
		]);
		const [writer, scout] = state.claimed;
		const before = tree(home);
		await expect(unclaim('writer')).rejects.toThrow('Invalid claimed agent');
		await expect(unclaim(randomUUID())).rejects.toThrow('Unknown claimed agent');
		expect((await unclaim(writer?.id)).claimed).toEqual([scout]);
		expect((await unclaim(scout?.id)).claimed).toEqual([]);
		expect(JSON.parse(readFileSync(paths.configFile, 'utf8'))).not.toHaveProperty('claimed');
		// Nothing on the Mac changed, whatever was claimed or forgotten.
		expect(tree(home)).toEqual(before);
	});

	it('reads records as they are, dropping those that don’t validate and repeats of one agent or ID', async () => {
		const valid: SoloCrewClaimedAgent = {
			id: randomUUID(),
			device: STUDIO.id,
			harness: 'hermes',
			gateway: 'ai.hermes.gateway-scout',
			agent: 'scout',
			name: 'Scout 名',
			mainFolder: null,
			home: '/Users/someone/.hermes/profiles/scout',
			claimedAt: '2026-12-10T08:00:00.000Z',
		};
		const other = {...valid, id: randomUUID(), device: 'local', mainFolder: '/Users/someone/work'};
		const raw = {
			workspace: path.join(root, 'SoloCrew'),
			agents: [],
			claimed: [
				valid,
				other,
				// The same agent of that gateway on that Mac again, and the same ID again.
				{...valid, id: randomUUID()},
				{...other, agent: 'another'},
				{...valid, id: 'not-an-id'},
				{...valid, id: randomUUID(), device: 'studio'},
				{...valid, id: randomUUID(), harness: 'claude'},
				{...valid, id: randomUUID(), gateway: 'ai hermes'},
				{...valid, id: randomUUID(), agent: ''},
				{...valid, id: randomUUID(), name: 'Line\nbreak'},
				{...valid, id: randomUUID(), mainFolder: 'relative'},
				{...valid, id: randomUUID(), home: null},
				{...valid, id: randomUUID(), claimedAt: 'yesterday'},
				'not a record',
			],
		};
		writeFileSync(paths.configFile, JSON.stringify(raw));
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([valid, other]);
		// A record stays when its device is removed.
		await writeSoloCrewConfig(paths, {...(await readSoloCrewConfig(paths)), devices: []});
		expect(((await call(SOLOCREW_CHANNELS.state)) as SoloCrewState).claimed).toEqual([valid, other]);
		// None at all: no `claimed`, as before any was.
		writeFileSync(paths.configFile, JSON.stringify({...raw, claimed: []}));
		expect(await readSoloCrewConfig(paths)).not.toHaveProperty('claimed');
	});

	it('scans and claims on a paired device over SSH, and refuses a claim while it can’t be reached', async () => {
		freshHome();
		const device = path.join(world, 'devices', STUDIO.address);
		mkdirSync(path.join(device, 'Library', 'LaunchAgents'), {recursive: true});
		const profile = path.join(device, '.hermes', 'profiles', 'scout');
		hermesAgent(device, 'ai.hermes.gateway-scout', 'scout');
		put(path.join(profile, 'config.yaml'), `terminal:\n  cwd: ${device}/work\n`);
		job('ai.hermes.gateway-scout', 88);
		expect(await gateways(STUDIO.id)).toEqual([
			expect.objectContaining({label: 'ai.hermes.gateway-scout', state: 'running', pid: 88, home: profile}),
		]);
		// This Mac has none: the device's were read there.
		expect(await gateways()).toEqual([]);
		const state = await claim(STUDIO.id, [{gateway: 'ai.hermes.gateway-scout', agent: 'scout'}]);
		expect(state.claimed).toEqual([
			expect.objectContaining({
				device: STUDIO.id,
				harness: 'hermes',
				agent: 'scout',
				mainFolder: path.join(device, 'work'),
			}),
		]);
		// The same agent on this Mac would be another record; on the device it is claimed.
		expect((await gateways(STUDIO.id))[0]?.agents[0]?.claimed).toBe(state.claimed[0]?.id);
		rmSync(device, {recursive: true});
		const unreachable = await scan(STUDIO.id);
		expect(unreachable).toEqual({
			outcome: 'unreachable',
			reason: `ssh: connect to host ${STUDIO.address} port 22: Operation timed out`,
		});
		await expect(claim(STUDIO.id, [{gateway: 'ai.hermes.gateway-scout', agent: 'scout'}])).rejects.toThrow(
			`Couldn’t scan studio: ssh: connect to host ${STUDIO.address} port 22: Operation timed out`,
		);
		expect((await readSoloCrewConfig(paths)).claimed).toEqual(state.claimed);
		expect(existsSync(device)).toBe(false);
	});

	describe('while a claim scans its device', () => {
		const writer = {gateway: 'ai.openclaw.gateway', agent: 'writer'};
		const scout = {gateway: 'ai.openclaw.gateway', agent: 'scout'};

		/** twoAgents on the paired device. */
		function twoAgentsOnDevice(): void {
			const device = path.join(world, 'devices', STUDIO.address);
			mkdirSync(path.join(device, 'Library', 'LaunchAgents'), {recursive: true});
			twoAgents(device);
		}

		/** Once a login on the device waits (world/hold is there), does `task`, then lets the login go on. */
		async function meanwhile(task: () => Promise<unknown>): Promise<void> {
			try {
				await vi.waitFor(() => expect(existsSync(path.join(world, 'held'))).toBe(true), {timeout: 10_000});
				await task();
			} finally {
				rmSync(path.join(world, 'hold'), {force: true});
			}
		}

		it('refuses it when the device is removed meanwhile, and records nothing', async () => {
			twoAgentsOnDevice();
			put(path.join(world, 'hold'), '');
			const refused = expect(claim(STUDIO.id, [writer])).rejects.toThrow('Unknown device');
			await meanwhile(async () => writeSoloCrewConfig(paths, {...(await readSoloCrewConfig(paths)), devices: []}));
			await refused;
			expect((await readSoloCrewConfig(paths)).claimed).toBeUndefined();
		});

		it('never claims again an agent forgotten meanwhile', async () => {
			twoAgentsOnDevice();
			const [first] = (await claim(STUDIO.id, [writer])).claimed;
			put(path.join(world, 'hold'), '');
			const claiming = claim(STUDIO.id, [writer, scout]);
			await meanwhile(() => unclaim(first?.id));
			expect((await claiming).claimed).toEqual([expect.objectContaining({device: STUDIO.id, agent: 'scout'})]);
		});

		it('never claims again an agent another call claimed after it came, once forgotten meanwhile', async () => {
			twoAgentsOnDevice();
			put(path.join(world, 'hold'), '');
			// Writer isn't claimed when this call comes, so nothing it read then says it was.
			const claiming = claim(STUDIO.id, [writer, scout]);
			await meanwhile(async () => {
				const [other] = (await claim(STUDIO.id, [writer])).claimed;
				await unclaim(other?.id);
			});
			expect((await claiming).claimed).toEqual([expect.objectContaining({device: STUDIO.id, agent: 'scout'})]);
		});
	});
});

describe.skipIf(!MAC)('adding a claimed agent to a crew', () => {
	const OWNER = '1575000000000000001';
	const CREW = '1575000000000000002';
	const OTHER = '1575000000000000003';
	const CHANNEL = '1576000000000000010';
	const BOT = '1576000000000000001';
	const cli = path.join(world, 'openclaw');
	const log = path.join(world, 'openclaw.log');
	const config = path.join(cli, 'config.json');
	const entry = path.join(cli, 'index.js');
	// Where a scan of a fixture gateway finds the fake's config, and this server: in the gateway's environment.
	const toScan = {OPENCLAW_CONFIG_PATH: config, DISCORD_API_URL: API_URL};
	// What OpenClaw says when a create-only write finds its path set.
	const DECLINED =
		'Config change declined (conditional config set expectation did not match the authored config). No settings were saved. Review the current config and any conditional expectations before retrying.';
	// OpenClaw's CLI as a gateway's command line runs it (the entry, then what to do), over a config of its
	// own in world/openclaw/config.json, its paths as OpenClaw's: a write sets its path, making missing
	// parents, and one with --expect-current-absent is refused, as OpenClaw refuses it, while the path is set;
	// config set --help prints its usage, and config file that config's path. Each call is logged with the
	// environment and folder it got. Files beside it change its answers: `elsewhere` (what config file prints
	// instead), `older` (an unset path in an older OpenClaw's words), `no-absent` (a usage without
	// --expect-current-absent, as a build without it prints), `get-fail` (the reload mode unreadable),
	// `fail` (a path whose read fails), `dry-fail`, `write-fail` (refused, nothing written), `write-applied`
	// (written, then reported failed), `race` (another writer's settings for the path, there before a write
	// checks it), `hint` (the line after a write), `readback` (what a read of a crew's entry prints once it is
	// there) and `hang` (a write that waits a minute, once it has written `hung`: its PID and its parent's).
	const FAKE_OPENCLAW = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const dir = ${JSON.stringify(cli)};
const [entry, ...args] = process.argv.slice(2);
const env = (key) => process.env[key] ?? '';
fs.appendFileSync(${JSON.stringify(log)}, [entry, ...args].join(' ') + ' STATE=' + env('OPENCLAW_STATE_DIR') + ' COLOR=' + env('NO_COLOR') + ' FORCE=' + env('FORCE_COLOR') + ' NOTES=' + env('OPENCLAW_SUPPRESS_NOTES') + ' ZED=' + env('ZED') + ' CWD=' + process.cwd() + '\\n');
const has = (name) => fs.existsSync(path.join(dir, name));
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const file = path.join(dir, 'config.json');
const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const segments = (p) => [...p.matchAll(/([^.[\\]"]+)|\\["([^"]*)"\\]/g)].map((m) => m[1] ?? m[2]);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const at = (p) => segments(p).reduce((o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined), store);
const setAt = (p, v) => {
	const segs = segments(p);
	const parent = segs.slice(0, -1).reduce((o, k) => (o[k] = isObject(o[k]) ? o[k] : {}), store);
	parent[segs.at(-1)] = v;
	fs.writeFileSync(file, JSON.stringify(store));
};
const fail = (message) => { process.stdout.write(JSON.stringify({ok: false, error: {type: 'cli_error', message}}) + '\\n'); process.exit(1); };
// A profile is OpenClaw's root option, before the command.
const [command, sub, p, value] = args[0] === '--profile' ? args.slice(2) : args;
if (command === 'config' && sub === 'file') { process.stdout.write((has('elsewhere') ? read('elsewhere') : file) + '\\n'); process.exit(0); }
if (command === 'config' && sub === 'get') {
	if (p === 'gateway.reload.mode' && has('get-fail')) { process.stderr.write('Error: Config validation failed: gateway.port: Expected number\\n'); process.exit(1); }
	if (has('fail') && read('fail').split('\\n').includes(p)) fail('Config validation failed: gateway.port: Expected number');
	const found = at(p);
	if (found === undefined) {
		if (has('older')) { process.stderr.write('Config path not found: ' + p + '. Run openclaw config validate to inspect config shape.\\n'); process.exit(1); }
		fail('Config path is valid but unset: ' + p + '. The runtime default applies until you set an authored value.');
	}
	if (p.includes('.guilds["') && has('readback')) { process.stdout.write(read('readback')); process.exit(0); }
	process.stdout.write(JSON.stringify(found, null, 2) + '\\n');
	process.exit(0);
}
if (command === 'config' && sub === 'set') {
	if (p === '--help') {
		const absent = has('no-absent') ? '' : '  --expect-current-absent  Write only when the authored path is absent\\n';
		process.stdout.write('Usage: openclaw config set [options] [path] [value]\\n\\nOptions:\\n  --strict-json            Strict JSON parsing\\n' + absent + '  --dry-run                Validate changes without writing openclaw.json\\n  -h, --help               Display help for command\\n');
		process.exit(0);
	}
	if (args.includes('--dry-run')) {
		if (has('dry-fail')) {
			process.stderr.write('Error: Dry run failed: config schema validation failed.\\n- channels.discord.accounts.writer-bot: Unrecognized key "tokn": 1576000000000000001.AbCdEfGhIjKlMnOpQrStUvWx\\n');
			process.exit(1);
		}
		process.stdout.write('Dry run successful: 1 update(s) validated against ~/.openclaw/openclaw.json.\\n');
		process.exit(0);
	}
	if (has('write-fail')) { process.stderr.write('Cannot admit config set: the Gateway refused it. No local mutation was attempted.\\n'); process.exit(1); }
	if (has('hang')) {
		fs.writeFileSync(path.join(dir, 'hung'), JSON.stringify({pid: process.pid, ppid: process.ppid}));
		setTimeout(() => process.exit(0), 60_000);
		return;
	}
	if (has('race')) setAt(p, {users: ['42']});
	if (args.includes('--expect-current-absent') && at(p) !== undefined) {
		process.stderr.write('${DECLINED}\\n');
		process.exit(1);
	}
	setAt(p, JSON.parse(value));
	if (has('write-applied')) { process.stderr.write('The Gateway closed the connection after applying the patch.\\n'); process.exit(1); }
	process.stdout.write('\\u001b[32mUpdated ' + p + '. ' + (has('hint') ? read('hint').trim() : 'No gateway restart needed.') + '\\u001b[0m\\n');
	process.exit(0);
}
process.exit(64);
`;

	/** A claimed agent of `label` on `device`, with `fields` saved for its crew. */
	async function claimed(
		fields: Partial<SoloCrewClaimedAgent> = {},
		device = 'local',
		label = 'ai.openclaw.gateway',
	): Promise<SoloCrewClaimedAgent> {
		const record: SoloCrewClaimedAgent = {
			id: randomUUID(),
			device,
			harness: 'openclaw',
			gateway: label,
			agent: 'writer',
			name: 'Writer',
			mainFolder: null,
			home: '/Users/someone/.openclaw',
			claimedAt: '2026-12-11T00:00:00.000Z',
			...fields,
		};
		await writeSoloCrewConfig(paths, {...(await readSoloCrewConfig(paths)), claimed: [record]});
		return record;
	}

	/**
	 * OpenClaw's gateway LaunchAgent in `home`, its env wrapper sourcing the env file, running the fake CLI;
	 * the env file points a scan at the fake's config too, and at this server.
	 */
	function gatewayAgent(home: string, label = 'ai.openclaw.gateway'): string {
		const state = path.join(home, `${label}-state`);
		const folder = path.join(state, 'service-env');
		const wrapper = path.join(folder, `${label}-env-wrapper.sh`);
		const envFile = path.join(folder, `${label}.env`);
		put(wrapper, '#!/bin/sh\nset -eu\nenv_file="$1"\nshift\n. "$env_file"\nexec "$@"\n');
		const lines = Object.entries({OPENCLAW_STATE_DIR: state, ...toScan}).map(
			([key, value]) => `export ${key}='${value}'`,
		);
		put(envFile, `# Generated by OpenClaw.\n${lines.join('\n')}\n`);
		const args = ['/bin/sh', wrapper, envFile, path.join(cli, 'node'), entry, 'gateway'];
		launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: [...args, '--port', '18789']});
		return state;
	}

	/**
	 * The fake OpenClaw's config: the account writer-bot's settings, and the Discord channel's other ones, with
	 * the bot's application ID, which the account inherits; the writer the only agent, so its owner; and `top`
	 * beside them. A scan reads it as the account the window offered.
	 */
	function settings(
		account: object = {token: 'kept', guilds: {[OTHER]: {requireMention: true}}},
		discord = {},
		top = {},
	) {
		put(
			config,
			JSON.stringify({
				agents: {entries: {writer: {}}},
				...top,
				channels: {discord: {applicationId: BOT, ...discord, accounts: {'writer-bot': account}}},
			}),
		);
	}
	const stored = () => JSON.parse(readFileSync(config, 'utf8'));

	const save = (id: unknown, update: unknown) =>
		call(SOLOCREW_CHANNELS.saveClaim, id, update) as Promise<SoloCrewState>;
	const join = (id: unknown, options: unknown = {dryRun: true}) =>
		call(SOLOCREW_CHANNELS.joinCrewOnDevice, id, options) as Promise<SoloCrewCrewJoin>;
	// The device step on this Mac alone, without the scan the settings API makes first, for what the step
	// refuses by itself where that scan would stop it already.
	const step = (record: SoloCrewClaimedAgent, dryRun = true) =>
		joinCrewOnDevice(fake.tools, paths, null, record, dryRun, config);
	const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
	// Each call's command and path (config file has none).
	const commands = () => calls().map((each) => each.split(' STATE=')[0].split(' ').slice(1, 4).join(' '));
	const owned = {ownerId: OWNER, apiUrl: API_URL};
	const first = {
		account: 'writer-bot',
		botId: BOT,
		guildId: CREW,
		ownerId: OWNER,
		ownerName: 'someone',
		apiUrl: API_URL,
	};
	const acct = 'channels.discord.accounts["writer-bot"]';
	const guilds = `${acct}.guilds`;
	const crewEntry = `${guilds}["${CREW}"]`;
	const setting = (channel = CHANNEL) => ({
		users: [OWNER],
		requireMention: true,
		channels: {[channel]: {requireMention: false}, '*': {requireMention: true}},
	});
	const reads = [
		'config get gateway.reload.mode',
		`config get ${guilds}`,
		`config get ${acct}.groupPolicy`,
		'config get channels.discord.groupPolicy',
		`config get ${crewEntry}`,
	];

	beforeEach(() => {
		rmSync(cli, {recursive: true, force: true});
		rmSync(log, {force: true});
		executable(path.join(cli, 'node'), FAKE_OPENCLAW);
		settings();
	});

	it('checks with the gateway’s own command line, environment and folder, for its crew and a stand-in channel', async () => {
		const state = gatewayAgent(freshHome());
		const record = await claimed();
		// Its account and owner, then its crew, aren't saved yet: nothing runs.
		await expect(step(record)).rejects.toThrow('The agent’s Discord account isn’t saved yet');
		const {guildId: _, ...noCrew} = first;
		await save(record.id, noCrew);
		await expect(step({...record, ...noCrew})).rejects.toThrow('The agent’s crew isn’t saved yet');
		expect(calls()).toEqual([]);
		await save(record.id, first);
		const before = stored();
		expect(await join(record.id)).toEqual({
			outcome: 'checked',
			said: 'Dry run successful: 1 update(s) validated against ~/.openclaw/openclaw.json.',
		});
		const env = `STATE=${state} COLOR=1 FORCE=0 NOTES=1 ZED= CWD=/`;
		// Its usage first: whether this build can make the write create-only.
		expect(calls()).toEqual([
			`${entry} config file ${env}`,
			...reads.map((each) => `${entry} ${each} --json ${env}`),
			`${entry} config set --help ${env}`,
			`${entry} config set ${crewEntry} ${JSON.stringify(setting('0'))} --strict-json --dry-run ${env}`,
		]);
		expect(stored()).toEqual(before);
		// A real step needs the channel the server made.
		await expect(join(record.id, {dryRun: false})).rejects.toThrow('The agent’s channel isn’t made yet');
	});

	it('adds the crew to the account’s own for real, reads it back, records it, and then takes no other save', async () => {
		const state = gatewayAgent(freshHome());
		const record = await claimed();
		await save(record.id, first);
		const saved = await save(record.id, {channelId: CHANNEL, ...owned});
		expect(saved.claimed).toEqual([{...record, ...first, channelId: CHANNEL}]);
		// The write's own words, colours off.
		expect(await join(record.id, {dryRun: false})).toEqual({
			outcome: 'joined',
			said: `Updated ${crewEntry}. No gateway restart needed.`,
		});
		expect(commands()).toEqual(['config file', ...reads, `config set ${crewEntry}`, `config get ${crewEntry}`]);
		// The setting alone at the crew's own entry, written only where none is.
		expect(calls()[reads.length + 1]).toBe(
			`${entry} config set ${crewEntry} ${JSON.stringify(setting())} --strict-json --expect-current-absent STATE=${state} COLOR=1 FORCE=0 NOTES=1 ZED= CWD=/`,
		);
		// Beside the account's other crew, which stays as it was.
		expect(stored().channels.discord.accounts['writer-bot']).toEqual({
			token: 'kept',
			guilds: {[OTHER]: {requireMention: true}, [CREW]: setting()},
		});
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([
			{...record, ...first, channelId: CHANNEL, joined: true},
		]);
		await expect(save(record.id, {guildId: CREW, ...owned})).rejects.toThrow('This agent is in its crew already');
	});

	it('runs a gateway without the env wrapper with its plist’s environment, in its folder', async () => {
		const home = freshHome();
		const state = path.join(home, 'plain-state');
		const folder = path.join(home, 'work');
		mkdirSync(folder);
		const program = [path.join(cli, 'node'), entry, 'gateway', '--port', '18789'];
		// Its PATH, without plutil, doesn't keep the variables after it from the CLI, nor do ones named as the
		// script's own; colours stay off.
		const env = {
			OPENCLAW_STATE_DIR: state,
			...toScan,
			PATH: '/nowhere',
			FORCE_COLOR: '1',
			ZED: 'last',
			plutil: '/nowhere/plutil',
			plist: '/nowhere.plist',
			wd: '/nowhere',
			'NOT A NAME': 'skipped',
		};
		launchAgent(home, 'ai.openclaw.gateway.plist', {
			Label: 'ai.openclaw.gateway',
			ProgramArguments: program,
			EnvironmentVariables: env,
			WorkingDirectory: folder,
		});
		const record = await claimed(first);
		expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		expect(calls()[1]).toBe(
			`${entry} config get gateway.reload.mode --json STATE=${state} COLOR=1 FORCE=0 NOTES=1 ZED=last CWD=${realpathSync(folder)}`,
		);
	});

	it('goes on under hybrid, hot or no reload mode, and stops under another before any change', async () => {
		gatewayAgent(freshHome());
		const record = await claimed(first);
		const account = {token: 'kept', guilds: {[OTHER]: {}}};
		for (const mode of ['hybrid', 'hot']) {
			settings(account, {}, {gateway: {reload: {mode}}});
			expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		}
		settings();
		// Unset, as an older OpenClaw says it.
		put(path.join(cli, 'older'), '');
		expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		rmSync(log);
		for (const mode of ['off', 'restart']) {
			settings(account, {}, {gateway: {reload: {mode}}});
			expect(await join(record.id)).toEqual({outcome: 'stopped', step: 'reload-mode', found: mode, said: `"${mode}"`});
		}
		// One it can't read stops it too, with OpenClaw's words.
		put(path.join(cli, 'get-fail'), '');
		expect(await join(record.id)).toEqual({
			outcome: 'stopped',
			step: 'reload-mode',
			found: null,
			said: 'Error: Config validation failed: gateway.port: Expected number',
		});
		expect(commands()).toEqual(Array(3).fill(['config file', 'config get gateway.reload.mode']).flat());
	}, 30_000);

	it('changes only an account with settings of its own, and only by adding the crew', async () => {
		gatewayAgent(freshHome());
		const record = await claimed(first);
		const stopped = (found: string) => ({outcome: 'stopped', step: 'account', found, said: ''});
		// The default account of the channel's own token, which has no entry of its own: a new one would be a
		// new account to OpenClaw. (The settings API's scan doesn't offer such an account: the step alone.)
		put(config, JSON.stringify({channels: {discord: {token: 'x', accounts: {other: {token: 'y'}}}}}));
		expect(await step(record)).toEqual(stopped('no-entry'));
		// It takes the crews its gateway's accounts share, which a list of its own would replace.
		settings({token: 'kept'}, {guilds: {[OTHER]: {}}});
		expect(await join(record.id)).toEqual(stopped('shared'));
		// Under open, with no list, it answers in every crew, which a list would end.
		settings({token: 'kept'}, {groupPolicy: 'open'});
		expect(await join(record.id)).toEqual(stopped('open'));
		settings({token: 'kept', guilds: {}}, {groupPolicy: 'open'});
		expect(await join(record.id)).toEqual(stopped('open'));
		settings({token: 'kept', groupPolicy: 'disabled', guilds: {[OTHER]: {}}});
		expect(await join(record.id)).toEqual(stopped('disabled'));
		// A list of its own naming a crew by its name or with *, whose settings a new entry for the crew's ID
		// would override there.
		for (const list of [{'*': {}}, {[OTHER]: {}, 'my-crew': {}}]) {
			settings({token: 'kept', guilds: list});
			expect(await join(record.id)).toEqual(stopped('keyed'));
		}
		expect(commands().filter((each) => each.startsWith('config set'))).toEqual([]);
		// With no list anywhere, under allowlist (OpenClaw's default) it answers in no crew yet: only added to.
		for (const [account, discord] of [
			[{token: 'kept'}, {}],
			[{token: 'kept'}, {guilds: {}}],
			[{token: 'kept', guilds: {}}, {}],
			// The account's own policy is the one that counts, and a list of its own is added to under open.
			[{token: 'kept', groupPolicy: 'allowlist'}, {groupPolicy: 'open'}],
			[{token: 'kept', guilds: {[OTHER]: {}}}, {groupPolicy: 'open'}],
		]) {
			settings(account, discord);
			expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		}
		// Without a list of its own the crew's entry can't be there, so it isn't read.
		settings({token: 'kept', guilds: {}});
		rmSync(log);
		expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		expect(commands()).toEqual([
			'config file',
			'config get gateway.reload.mode',
			`config get ${guilds}`,
			`config get ${acct}.groupPolicy`,
			'config get channels.discord.groupPolicy',
			'config set --help',
			`config set ${crewEntry}`,
		]);
		// An answer that isn't a list of crews is no list.
		settings({token: 'kept', guilds: []}, {groupPolicy: 'open'});
		expect(await join(record.id)).toEqual({outcome: 'stopped', step: 'account', found: null, said: '[]'});
		// A read OpenClaw fails stops it, with OpenClaw's words from its JSON error.
		settings();
		put(path.join(cli, 'fail'), `${acct}.groupPolicy\n`);
		expect(await join(record.id)).toEqual({
			outcome: 'stopped',
			step: 'account',
			found: null,
			said: 'Config validation failed: gateway.port: Expected number',
		});
	}, 30_000);

	it('leaves settings for its crew it didn’t make, and finds its own from a try that stopped', async () => {
		gatewayAgent(freshHome());
		settings({token: 'kept', guilds: {[CREW]: {users: ['42']}}});
		const record = await claimed(first);
		const existing = {outcome: 'stopped', step: 'account', found: 'existing', said: ''};
		expect(await join(record.id)).toEqual(existing);
		await save(record.id, {channelId: CHANNEL, ...owned});
		expect(await join(record.id, {dryRun: false})).toEqual(existing);
		expect(stored().channels.discord.accounts['writer-bot'].guilds).toEqual({[CREW]: {users: ['42']}});
		// Nor one that says more than the write gives: another user, roles, or its channel answered only when
		// mentioned, turned off, or with a list of its own; or another channel's rule, or `*` changed.
		const ours = setting();
		for (const theirs of [
			{...ours, users: [OWNER, '42']},
			{...ours, roles: ['7']},
			{...ours, channels: {...ours.channels, [CHANNEL]: {requireMention: true}}},
			{...ours, channels: {...ours.channels, [CHANNEL]: {requireMention: false, enabled: false}}},
			{...ours, channels: {...ours.channels, [CHANNEL]: {requireMention: false, roles: ['7']}}},
			{...ours, channels: {...ours.channels, '1576000000000000011': {users: ['42']}}},
			{...ours, channels: {...ours.channels, '*': {requireMention: false}}},
		]) {
			settings({token: 'kept', guilds: {[CREW]: theirs}});
			expect(await join(record.id, {dryRun: false})).toEqual(existing);
			expect(stored().channels.discord.accounts['writer-bot'].guilds).toEqual({[CREW]: theirs});
		}
		// Its own, which a try wrote before its read-back failed: in its crew without another write.
		settings({token: 'kept', guilds: {[CREW]: setting()}});
		rmSync(log);
		expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		expect(await join(record.id, {dryRun: false})).toEqual({outcome: 'joined', said: ''});
		// No write: the check's usage and dry run write nothing.
		const writes = calls().filter(
			(each) => each.includes(' config set ') && !each.includes(' --dry-run ') && !each.includes(' --help '),
		);
		expect(writes).toEqual([]);
		expect((await readSoloCrewConfig(paths)).claimed?.[0]?.joined).toBe(true);
	}, 30_000);

	it('writes its crew’s entry only while there is none, making the list it goes in', async () => {
		gatewayAgent(freshHome());
		// No list of the account's own yet: the write makes it, holding the crew's entry.
		settings({token: 'kept'});
		let record = await claimed({...first, channelId: CHANNEL});
		expect(await join(record.id, {dryRun: false})).toMatchObject({outcome: 'joined'});
		expect(stored().channels.discord.accounts['writer-bot']).toEqual({token: 'kept', guilds: {[CREW]: setting()}});
		// Settings for the crew someone else writes between the check and the write: OpenClaw refuses the write,
		// and theirs stay as they are.
		settings();
		record = await claimed({...first, channelId: CHANNEL});
		put(path.join(cli, 'race'), '');
		expect(await join(record.id, {dryRun: false})).toEqual({
			outcome: 'stopped',
			step: 'write',
			found: null,
			said: DECLINED,
		});
		expect(stored().channels.discord.accounts['writer-bot'].guilds).toEqual({
			[OTHER]: {requireMention: true},
			[CREW]: {users: ['42']},
		});
		expect((await readSoloCrewConfig(paths)).claimed?.[0]?.joined).toBeUndefined();
	}, 30_000);

	it('stops the check, before the server’s steps, when this OpenClaw can’t write create-only', async () => {
		gatewayAgent(freshHome());
		const record = await claimed({...first, channelId: CHANNEL});
		// A build whose config set has no --expect-current-absent: its usage doesn't list it.
		put(path.join(cli, 'no-absent'), '');
		expect(await join(record.id)).toEqual({outcome: 'stopped', step: 'account', found: 'old', said: ''});
		expect(commands().filter((each) => each.startsWith('config set'))).toEqual(['config set --help']);
		// The real step doesn't ask again (the check before the server's steps did): it goes on to the write.
		rmSync(log);
		expect(await join(record.id, {dryRun: false})).toMatchObject({outcome: 'joined'});
		expect(commands()).not.toContain('config set --help');
	}, 30_000);

	it('changes nothing when OpenClaw’s command line uses another config file than the scan read', async () => {
		gatewayAgent(freshHome());
		const record = await claimed({...first, channelId: CHANNEL});
		// Another file, though it holds the same, as a root --dev, OPENCLAW_HOME or OPENCLAW_PROFILE alone can give
		// the CLI and the gateway, which the scan doesn't follow: nothing else runs, in the check or for real.
		const other = path.join(cli, 'dev', 'openclaw.json');
		put(other, readFileSync(config, 'utf8'));
		put(path.join(cli, 'elsewhere'), other);
		const elsewhere = {outcome: 'stopped', step: 'account', found: 'elsewhere', said: ''};
		expect(await join(record.id)).toEqual(elsewhere);
		expect(await join(record.id, {dryRun: false})).toEqual(elsewhere);
		expect(commands()).toEqual(['config file', 'config file']);
		// The same file by another path is the one the scan read, the last line config file printed.
		put(path.join(cli, 'elsewhere'), `Config warnings: none\n${cli}/./config.json\n`);
		expect(await join(record.id)).toMatchObject({outcome: 'checked'});
		// A command line that can't say which file it uses says why, not that it is another file.
		rmSync(path.join(cli, 'node'));
		expect(await join(record.id)).toMatchObject({
			outcome: 'stopped',
			step: 'account',
			found: null,
			said: expect.stringContaining('No such file or directory'),
		});
	}, 30_000);

	it('scans its Mac first, and stops before anything runs there when the account changed or a binding takes the crew', async () => {
		gatewayAgent(freshHome());
		const record = await claimed({...first, channelId: CHANNEL});
		const stopped = (found: string) => ({outcome: 'stopped', step: 'account', found, said: ''});
		// Another bot behind the account since the page read it: before the check, and again before the write.
		settings({token: 'kept', applicationId: '1576000000000000099', guilds: {[OTHER]: {}}});
		expect(await join(record.id)).toEqual(stopped('changed'));
		expect(await join(record.id, {dryRun: false})).toEqual(stopped('changed'));
		// A binding of the account that gives the crew to another agent, which OpenClaw routes by first.
		const bindings = [{agentId: 'coder', match: {channel: 'discord', accountId: 'writer-bot', guildId: CREW}}];
		settings(undefined, {}, {bindings});
		expect(await join(record.id)).toEqual(stopped('bound'));
		expect(calls()).toEqual([]);
		expect(stored().channels.discord.accounts['writer-bot'].guilds).toEqual({[OTHER]: {requireMention: true}});
	}, 30_000);

	it('says what OpenClaw said when its dry run, the write or the read-back fails, secrets masked', async () => {
		gatewayAgent(freshHome());
		let record = await claimed({...first, channelId: CHANNEL});
		put(path.join(cli, 'dry-fail'), '');
		expect(await join(record.id)).toEqual({
			outcome: 'stopped',
			step: 'dry-run',
			found: null,
			said: 'Error: Dry run failed: config schema validation failed.\n- channels.discord.accounts.writer-bot: Unrecognized key "tokn": 1576000000000000001.…',
		});
		put(path.join(cli, 'write-fail'), '');
		const before = stored();
		expect(await join(record.id, {dryRun: false})).toEqual({
			outcome: 'stopped',
			step: 'write',
			found: null,
			said: 'Cannot admit config set: the Gateway refused it. No local mutation was attempted.',
		});
		expect(stored()).toEqual(before);
		rmSync(path.join(cli, 'write-fail'));
		// Written, though OpenClaw said it failed: the read-back says it is in.
		put(path.join(cli, 'write-applied'), '');
		expect(await join(record.id, {dryRun: false})).toEqual({
			outcome: 'joined',
			said: 'The Gateway closed the connection after applying the patch.',
		});
		rmSync(path.join(cli, 'write-applied'));
		// Written, but OpenClaw says it applies only once the gateway restarts: not in its crew yet.
		settings();
		record = await claimed({...first, channelId: CHANNEL});
		put(path.join(cli, 'hint'), 'Restart the gateway to apply.');
		expect(await join(record.id, {dryRun: false})).toEqual({
			outcome: 'stopped',
			step: 'apply',
			found: null,
			said: `Updated ${crewEntry}. Restart the gateway to apply.`,
		});
		expect((await readSoloCrewConfig(paths)).claimed?.[0]?.joined).toBeUndefined();
		rmSync(path.join(cli, 'hint'));
		// A crew's entry that doesn't hold the owner and the channel isn't it.
		settings();
		put(path.join(cli, 'readback'), '{\n  "users": ["42"]\n}\n');
		expect(await join(record.id, {dryRun: false})).toEqual({
			outcome: 'stopped',
			step: 'read-back',
			found: null,
			said: '{\n"users": ["42"]\n}',
		});
		// Pretty-printed after a line of its own, as OpenClaw may print JSON, it holds them.
		put(path.join(cli, 'readback'), `Config warnings: none\n${JSON.stringify(setting(), null, 2)}\n`);
		expect(await join(record.id, {dryRun: false})).toMatchObject({outcome: 'joined'});
	}, 30_000);

	it('ends the CLI it waits for when the script is ended, as its time running out does', async () => {
		gatewayAgent(freshHome());
		const record = await claimed({...first, channelId: CHANNEL});
		put(path.join(cli, 'hang'), '');
		const joining = join(record.id, {dryRun: false});
		const hung = path.join(cli, 'hung');
		const {pid, ppid} = await vi.waitFor(
			() => JSON.parse(readFileSync(hung, 'utf8')) as {readonly pid: number; readonly ppid: number},
			{timeout: 20_000, interval: 50},
		);
		// Its parent is the script, never this test's process.
		expect(ppid).not.toBe(process.pid);
		process.kill(ppid, 'SIGTERM');
		expect(await joining).toMatchObject({outcome: 'stopped', step: 'gateway'});
		await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
	}, 30_000);

	it('refuses a LaunchAgent that doesn’t run that OpenClaw gateway as a scan finds it, running nothing', async () => {
		const home = freshHome();
		const record = await claimed(first);
		const stopped = (said: string) => ({outcome: 'stopped', step: 'gateway', found: null, said});
		const gone = 'Its LaunchAgent doesn’t run an OpenClaw gateway any more';
		const unfollowed = 'Its LaunchAgent runs the gateway in a way SoloCrew doesn’t follow';
		const label = 'ai.openclaw.gateway';
		// The device step alone: the settings API's scan, which reads a LaunchAgent the same way, stops most of
		// these first, and the step reads it again as it runs.
		expect(await step(record)).toEqual(stopped(gone));
		// Another label in the file named after this one; no argument `gateway`, or nothing before it.
		launchAgent(home, `${label}.plist`, {Label: 'ai.openclaw.node', ProgramArguments: ['/bin/sh']});
		expect(await step(record)).toEqual(stopped(gone));
		for (const args of [
			[path.join(cli, 'node'), entry, 'node', 'run'],
			['gateway', '--port', '1'],
		]) {
			launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: args});
			expect(await step(record)).toEqual(stopped(gone));
		}
		// A Program launchd would run instead, or a profile or container after `gateway` that the CLI would miss.
		const program = [path.join(cli, 'node'), entry, 'gateway'];
		for (const plist of [
			{ProgramArguments: [...program, '--profile', 'work']},
			{ProgramArguments: [...program, '--profile=work']},
			{ProgramArguments: [...program, '--container', 'box']},
			{ProgramArguments: program, Program: '/bin/sh'},
		]) {
			launchAgent(home, `${label}.plist`, {Label: label, ...plist});
			expect(await step(record)).toEqual(stopped(unfollowed));
		}
		expect(calls()).toEqual([]);
		// The one the scan takes: a gateway's, in a file of another name when the one named after it isn't.
		launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: [path.join(cli, 'node'), entry, 'node']});
		launchAgent(home, 'openclaw.plist', {Label: label, ProgramArguments: program});
		expect(await step(record)).toMatchObject({outcome: 'checked'});
		// A profile before `gateway` is part of OpenClaw's command line.
		rmSync(log);
		launchAgent(home, `${label}.plist`, {
			Label: label,
			ProgramArguments: [path.join(cli, 'node'), entry, '--profile', 'work', 'gateway'],
		});
		expect(await step(record)).toMatchObject({outcome: 'checked'});
		expect(calls()[1]).toMatch(new RegExp(`^${entry} --profile work config get gateway.reload.mode `));
		// --dev after `gateway` is the gateway's own option (a dev config at the same path), not a profile's.
		rmSync(log);
		launchAgent(home, `${label}.plist`, {Label: label, ProgramArguments: [...program, '--dev']});
		expect(await step(record)).toMatchObject({outcome: 'checked'});
		expect(calls()[1]).toMatch(new RegExp(`^${entry} config get gateway.reload.mode `));
		// A Hermes record is no OpenClaw agent.
		const hermes = await claimed({...first, harness: 'hermes'}, 'local', 'ai.hermes.gateway');
		await expect(step(hermes)).rejects.toThrow('Only an OpenClaw agent can be added to a crew yet');
	}, 30_000);

	it('changes the setting on a paired device over SSH, and says so when it can’t be reached', async () => {
		freshHome();
		const device = path.join(world, 'devices', STUDIO.address);
		mkdirSync(path.join(device, 'Library', 'LaunchAgents'), {recursive: true});
		gatewayAgent(device);
		const record = await claimed({...first, channelId: CHANNEL}, STUDIO.id);
		expect(await join(record.id, {dryRun: false})).toMatchObject({outcome: 'joined'});
		expect(stored().channels.discord.accounts['writer-bot'].guilds[CREW]).toEqual(setting());
		rmSync(device, {recursive: true});
		expect(await join(record.id)).toEqual({
			outcome: 'stopped',
			step: 'device',
			found: null,
			said: `ssh: connect to host ${STUDIO.address} port 22: Operation timed out`,
		});
	});

	it('holds a crew’s saves to their owner and server, and its channel to its crew, account and bot', async () => {
		const record = await claimed();
		await expect(save(record.id, {guildId: CREW})).rejects.toThrow(
			'A save for adding the agent to a crew names its owner and server',
		);
		await expect(save(record.id, {guildId: CREW, ...owned})).rejects.toThrow(
			'A crew is saved only with the agent’s Discord account and bot',
		);
		await save(record.id, first);
		// Another account, or the same one on another server.
		for (const other of [{ownerId: '42'}, {apiUrl: 'https://other.example.com/api/v10'}]) {
			await expect(save(record.id, {...first, ...other})).rejects.toThrow(
				'This agent is being added to a crew by another account or on another server',
			);
		}
		// Until its channel is made, its crew, account and bot may change.
		await save(record.id, {guildId: '1575000000000000099', account: 'other-bot', ...owned});
		await save(record.id, {...first, channelId: CHANNEL});
		for (const change of [{guildId: '7'}, {channelId: '8'}, {account: 'other-bot'}, {botId: '9'}]) {
			await expect(save(record.id, {...change, ...owned})).rejects.toThrow(
				'This agent’s channel is made, so its crew, Discord account and bot stay',
			);
		}
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([{...record, ...first, channelId: CHANNEL}]);
	});

	it('takes only well-formed updates and options, for a claimed OpenClaw agent on a paired device or this Mac', async () => {
		const record = await claimed();
		for (const update of [
			{...first, token: 'x'},
			{...first, joined: true},
			{...first, account: 'writer "bot"'},
			{...first, account: 'a]b'},
			// One OpenClaw would read as another account.
			{...first, account: 'writer.bot'},
			{...first, account: '__proto__'},
			{...first, account: '-bot'},
			{...first, account: 'bot-'},
			// One whose settings OpenClaw redacts, so its read-back would never show the owner.
			{...first, account: 'api-key-bot'},
			{...first, account: 'my-secret'},
			{...first, botId: 'bot'},
			{...first, apiUrl: 'ftp://chat.example.com/api/v10'},
			'first',
		]) {
			await expect(save(record.id, update)).rejects.toThrow(/Invalid claimed agent update|server’s address/);
		}
		await expect(save('writer', first)).rejects.toThrow('Invalid claimed agent');
		await expect(save(randomUUID(), first)).rejects.toThrow('Unknown claimed agent');
		for (const options of [undefined, {}, {dryRun: 'yes'}, {dryRun: true, account: 'x'}, true]) {
			await expect(call(SOLOCREW_CHANNELS.joinCrewOnDevice, record.id, options)).rejects.toThrow('Invalid options');
		}
		const hermes = await claimed({harness: 'hermes'}, 'local', 'ai.hermes.gateway');
		await expect(save(hermes.id, first)).rejects.toThrow('Only an OpenClaw agent can be added to a crew yet');
		// Its device removed since, the change can't be made there.
		const there = await claimed(first, STUDIO.id);
		await writeSoloCrewConfig(paths, {...(await readSoloCrewConfig(paths)), devices: []});
		await expect(save(there.id, first)).rejects.toThrow('Unknown device');
		await expect(join(there.id)).rejects.toThrow('Unknown device');
	});

	it('reads what a crew’s setup saved, each field only when it validates, and in its crew only with all of it', async () => {
		const record = await claimed();
		const raw = JSON.parse(readFileSync(paths.configFile, 'utf8'));
		const fields = {...first, channelId: CHANNEL, joined: true};
		raw.claimed = [{...record, ...fields}];
		writeFileSync(paths.configFile, JSON.stringify(raw));
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([{...record, ...fields}]);
		raw.claimed = [{...record, ...first, joined: true}];
		writeFileSync(paths.configFile, JSON.stringify(raw));
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([{...record, ...first}]);
		raw.claimed = [{...record, account: 'a b', botId: 1, guildId: 'x', channelId: null, joined: 'yes', apiUrl: 'nope'}];
		writeFileSync(paths.configFile, JSON.stringify(raw));
		expect((await readSoloCrewConfig(paths)).claimed).toEqual([record]);
	});
});
