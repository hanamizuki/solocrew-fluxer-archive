// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: devices. Fake ssh, ssh-keygen and tailscale programs play the other Macs, and a throwaway
// sshd started here checks the key-only path for real. Nothing reaches a real device or the real
// ~/.ssh: HOME and SOLOCREW_HOME are scratch folders, and each device's home is one too.

import {type ChildProcess, execFileSync, spawn} from 'node:child_process';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import fsPromises from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
	addKeyCommand,
	type DeviceTools,
	deviceKey,
	discoverDevices,
	makeDeviceKey,
	onDevice,
	reachDevice,
	readTailscalePeers,
	removeKeyCommand,
	sshArgs,
	unpairDevice,
} from '@electron/main/SoloCrewDevices';
import {
	isDeviceUser,
	readSoloCrewConfig,
	type SoloCrewPaths,
	soloCrewPaths,
	writeSoloCrewConfig,
} from '@electron/main/SoloCrewHome';
import {repositoryOnDevice} from '@electron/main/SoloCrewRemote';
import {
	SOLOCREW_CHANNELS,
	type SoloCrewDeviceRecord,
	type SoloCrewDiscovery,
	type SoloCrewPairing,
	type SoloCrewState,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {dialog} from 'electron';
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({
	// Tailscale's CLIs are the fake's, set before the tests run.
	tools: {ssh: '', sshKeygen: '', tailscale: async (): Promise<ReadonlyArray<string>> => []},
	tailscale: [] as Array<string>,
	logs: [] as Array<string>,
	handlers: new Map<string, (event: unknown, value?: unknown) => Promise<unknown>>(),
}));

vi.mock('electron', () => ({
	BrowserWindow: {fromWebContents: () => null},
	dialog: {showOpenDialog: vi.fn()},
	ipcMain: {
		handle: (channel: string, handler: (event: unknown, value?: unknown) => Promise<unknown>) =>
			fake.handlers.set(channel, handler),
	},
}));
vi.mock('@electron/main/PrivilegedRendererDocuments', () => ({requirePrivilegedRendererDocumentSender: () => {}}));
vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => {
		const log = (message: string, meta?: unknown) => fake.logs.push(`${message} ${JSON.stringify(meta ?? null)}`);
		return {info: log, warn: log, error: log, debug: log};
	},
}));
// The IPC runs the fakes instead of the Mac's OpenSSH and Tailscale.
vi.mock('@electron/main/SoloCrewDevices', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewDevices')>()),
	SYSTEM_OPENSSH: fake.tools,
	tailscaleClis: async () => fake.tailscale,
}));
// Keeping a device's SoloCrew folder's history, and this Mac's, which their own tests run for real:
// here only the calls.
vi.mock('@electron/main/SoloCrewRemote', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewRemote')>()),
	repositoryOnDevice: vi.fn(async () => ({state: 'repository'})),
}));
// The folder's sync, which SoloCrewSync's own tests run: never launchctl from here.
vi.mock('@electron/main/SoloCrewSync', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSync')>()),
	startSync: vi.fn(async () => undefined),
}));
vi.mock('@electron/main/SoloCrewGit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewGit')>()),
	makeRepository: async () => ({state: 'repository'}),
}));

// The device scripts run here as on a device, so they need macOS's /usr/bin/lockf. Read at import,
// before beforeAll makes process.platform darwin for the IPC.
const DEVICE_SCRIPTS = process.platform === 'darwin' && existsSync('/usr/bin/lockf');

const root = mkdtempSync(path.join(os.tmpdir(), 'solocrew-devices-'));
const realHome = process.env.HOME;
process.env.HOME = path.join(root, 'user');
process.env.SOLOCREW_HOME = path.join(root, 'solocrew');
const paths = soloCrewPaths();
const world = path.join(root, 'world');
const PASSWORD = 'correct horse ‘battery’ $HOME "staple" \\ ;';
const USER = 'someone';
const STUDIO = 'studio.tailnet.example';
const LAPTOP = 'laptop.tailnet.example';
const MINI = 'mini.tailnet.example';
const OTHER_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBzSXK2u0bWbOSq8Bd5Q0jPZ7G7l0cN4n7t0YJ0rXq3W other@laptop';
// The fakes' tailnet gives this Mac loopback addresses, so pairing finds an interface with one.
const LOOPBACK = Object.entries(os.networkInterfaces()).find(([, addresses]) =>
	addresses?.some((entry) => entry.address === '127.0.0.1'),
)?.[0];

// One program for the three fakes, told which it plays. Each call is logged with its arguments and
// whether the password was in its environment, never the password itself.
const FAKE_PROGRAM = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync, spawnSync} = require('node:child_process');
const [world, tool, ...args] = process.argv.slice(2);
const env = process.env;
fs.appendFileSync(path.join(world, 'calls.jsonl'), JSON.stringify({
	tool,
	args,
	askpass: env.SSH_ASKPASS ?? null,
	beCli: env.TAILSCALE_BE_CLI ?? null,
	askpassRequire: env.SSH_ASKPASS_REQUIRE ?? null,
	passwordInEnvironment: 'SOLOCREW_SSH_PASSWORD' in env,
	shell: env.SHELL ?? null,
}) + '\n');
const value = (flag) => args[args.indexOf(flag) + 1];
if (tool === 'tailscale') {
	const status = path.join(world, 'tailscale.json');
	if (!fs.existsSync(status)) {
		process.stderr.write('failed to connect to local Tailscale service; is Tailscale running?\n');
		process.exit(1);
	}
	process.stdout.write(fs.readFileSync(status, 'utf8'));
	process.exit(0);
}
if (tool === 'ssh-keygen') {
	const file = value('-f');
	if (fs.existsSync(file)) process.exit(1);
	const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), crypto.randomBytes(32)]);
	fs.writeFileSync(file, 'fake private key\n', {mode: 0o600});
	fs.writeFileSync(file + '.pub', 'ssh-ed25519 ' + blob.toString('base64') + ' ' + value('-C') + '\n', {mode: 0o644});
	process.exit(0);
}
const options = {};
let user = null;
let index = 0;
for (; index < args.length; index += 1) {
	const arg = args[index];
	if (arg === '--') {
		index += 1;
		break;
	}
	if (arg === '-o') {
		const [key, ...rest] = args[++index].split('=');
		options[key] = rest.join('=');
	} else if (arg === '-l') user = args[++index];
	else if (arg === '-F') index += 1;
	else break;
}
// The device is the one the host key is kept under, wherever ssh connects.
const host = options.HostKeyAlias ?? args[index];
const command = args.slice(index + 1).join(' ');
const fail = (message) => {
	process.stderr.write(message + '\n');
	process.exit(255);
};
const deviceFile = path.join(world, 'devices', host + '.json');
if (!fs.existsSync(deviceFile)) fail('ssh: Could not resolve hostname ' + host + ': nodename nor servname provided, or not known');
const device = JSON.parse(fs.readFileSync(deviceFile, 'utf8'));
if (device.offline) fail('ssh: connect to host ' + host + ' port 22: Operation timed out');
if (device.remoteLoginOff) fail('ssh: connect to host ' + host + ' port 22: Connection refused');
const knownHosts = options.UserKnownHostsFile;
const lines = fs.existsSync(knownHosts) ? fs.readFileSync(knownHosts, 'utf8').split('\n') : [];
const known = lines.find((line) => line.split(' ')[0] === host);
if (known === undefined && options.StrictHostKeyChecking === 'accept-new') {
	// Like ssh, it goes on without recording the key when known_hosts can't be written.
	try {
		if (!device.hostKeyUnrecorded) fs.appendFileSync(knownHosts, host + ' ' + device.hostKey + '\n');
	} catch {}
} else if (known !== host + ' ' + device.hostKey) {
	fail('Host key verification failed.');
}
// ssh names the host as it was given, not its HostKeyAlias.
const denied = () => fail(user + '@' + args[index] + ': Permission denied (publickey,password,keyboard-interactive).');
if (user !== device.user) denied();
const home = path.join(world, 'devices', host);
if (options.BatchMode === 'yes') {
	const pub = options.IdentityFile === undefined ? null : options.IdentityFile + '.pub';
	const key = pub !== null && fs.existsSync(pub) ? fs.readFileSync(pub, 'utf8').split(' ').slice(0, 2).join(' ') : null;
	const authorized = path.join(home, '.ssh', 'authorized_keys');
	const keys = fs.existsSync(authorized) ? fs.readFileSync(authorized, 'utf8').split('\n') : [];
	if (device.refusesKeys || key === null || options.IdentitiesOnly !== 'yes') denied();
	if (!keys.some((line) => line.includes(key))) denied();
} else {
	if (env.SSH_ASKPASS_REQUIRE !== 'force' || !env.SSH_ASKPASS) denied();
	const answer = execFileSync(env.SSH_ASKPASS, ['(' + user + '@' + host + ') Password:'], {encoding: 'utf8'});
	if (answer !== device.password + '\n') denied();
}
fs.mkdirSync(home, {recursive: true});
if (device.greeting) fs.writeSync(1, device.greeting);
if (device.complaint) fs.writeSync(2, device.complaint + '\n');
if (device.forcedCommand) process.exit(0);
const stdio = device.losesOutput || device.swallowsOutput ? ['inherit', 'ignore', 'inherit'] : 'inherit';
const ran = spawnSync('/bin/sh', ['-c', command], {cwd: home, env: {HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'}, stdio});
if (device.dropsAfter || device.losesOutput) fail('Connection to ' + host + ' closed by remote host.');
process.exit(ran.status ?? 255);
`;

function fakeProgram(tool: string): string {
	const file = path.join(world, 'bin', tool);
	const node = process.execPath;
	writeFileSync(file, `#!/bin/sh\nexec '${node}' '${path.join(world, 'fake.cjs')}' '${world}' '${tool}' "$@"\n`);
	chmodSync(file, 0o755);
	return file;
}

/** An ed25519 public key's blob, random. */
function keyBlob(): string {
	const header = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32])]);
	return Buffer.concat([header, randomBytes(32)]).toString('base64');
}

const fingerprint = (blob: string) =>
	`SHA256:${createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64').replace(/=+$/, '')}`;

interface FakeDevice {
	readonly user: string;
	readonly password: string;
	readonly hostKey: string;
	readonly offline?: boolean;
	readonly remoteLoginOff?: boolean;
	readonly refusesKeys?: boolean;
	/** Logins run another command (sshd's ForceCommand), which ends well without running ours. */
	readonly forcedCommand?: boolean;
	/** ssh can't record its host key though known_hosts could be written (the disk filled up, say). */
	readonly hostKeyUnrecorded?: boolean;
	/** The connection drops once the command has run, before ssh gets its exit status. */
	readonly dropsAfter?: boolean;
	/** As dropsAfter, and what the command printed is lost too. */
	readonly losesOutput?: boolean;
	/** What the account's shell files print before the command, a newline or not. */
	readonly greeting?: string;
	/** What they print on stderr before it. */
	readonly complaint?: string;
	/** The account's shell files send what commands print nowhere. */
	readonly swallowsOutput?: boolean;
}

const hostBlobs = new Map<string, string>();

/** A Mac at `address`, its home folder empty or with `authorizedKeys`. */
function setDevice(address: string, changes: Partial<FakeDevice> = {}, authorizedKeys?: string): void {
	const file = path.join(world, 'devices', `${address}.json`);
	if (!hostBlobs.has(address)) hostBlobs.set(address, keyBlob());
	const current: FakeDevice = existsSync(file)
		? JSON.parse(readFileSync(file, 'utf8'))
		: {user: USER, password: PASSWORD, hostKey: `ssh-ed25519 ${hostBlobs.get(address)}`};
	writeFileSync(file, JSON.stringify({...current, ...changes}));
	if (authorizedKeys !== undefined) {
		mkdirSync(path.join(world, 'devices', address, '.ssh'), {recursive: true});
		writeFileSync(authorizedKeysOf(address), authorizedKeys);
	}
}

const authorizedKeysOf = (address: string) => path.join(world, 'devices', address, '.ssh', 'authorized_keys');

const peer = (name: string, ip: string, system: string, online: boolean) => ({
	ID: `n${ip.split('.').at(-1)}`,
	HostName: `${name}-host`,
	DNSName: `${name}.tailnet.example.`,
	OS: system,
	TailscaleIPs: [ip, `2001:db8::${ip.split('.').at(-1)}`],
	Online: online,
});

function tailscaleStatus(changes: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		BackendState: 'Running',
		CurrentTailnet: {Name: 'example', MagicDNSSuffix: 'tailnet.example', MagicDNSEnabled: true},
		// This Mac's own addresses, which pairing finds on a network interface here.
		TailscaleIPs: ['127.0.0.1', '::1'],
		Self: peer('this-mac', '192.0.2.1', 'macOS', true),
		Peer: {
			'nodekey:01': peer('studio', '192.0.2.10', 'macOS', true),
			'nodekey:02': peer('laptop', '192.0.2.11', 'macOS', false),
			'nodekey:03': peer('mini', '192.0.2.12', 'macOS', true),
			'nodekey:04': peer('phone', '192.0.2.13', 'iOS', true),
			'nodekey:05': peer('server', '192.0.2.14', 'linux', true),
			// Another user's Mac this one is shared with, which `tailscale status` hides.
			'nodekey:06': {...peer('friend', '192.0.2.15', 'macOS', true), ShareeNode: true},
		},
		...changes,
	};
}

function setTailscale(status: Record<string, unknown> | null): void {
	const file = path.join(world, 'tailscale.json');
	if (status === null) rmSync(file, {force: true});
	else writeFileSync(file, JSON.stringify(status));
}

interface Call {
	readonly tool: string;
	readonly args: ReadonlyArray<string>;
	readonly askpass: string | null;
	readonly askpassRequire: string | null;
	readonly passwordInEnvironment: boolean;
	readonly beCli: string | null;
	readonly shell: string | null;
}

function calls(tool: string): Array<Call> {
	const log = path.join(world, 'calls.jsonl');
	if (!existsSync(log)) return [];
	return readFileSync(log, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line) as Call)
		.filter((call) => call.tool === tool);
}

const option = (call: Call, name: string) =>
	call.args.find((arg, index) => call.args[index - 1] === '-o' && arg.startsWith(`${name}=`))?.slice(name.length + 1);

const call = (channel: string, value?: unknown) => {
	const handler = fake.handlers.get(channel);
	if (handler === undefined) throw new Error(`No handler for ${channel}`);
	return handler({}, value);
};

// The node each fake Mac is listed with, which the window sends back with its address.
const NODES = new Map([
	[STUDIO, 'n10'],
	[LAPTOP, 'n11'],
	[MINI, 'n12'],
]);

const pair = (address: string, password = PASSWORD, user = USER, node = NODES.get(address) ?? 'n99') =>
	call(SOLOCREW_CHANNELS.pairDevice, {address, node, user, password}) as Promise<SoloCrewPairing>;

const devices = async () => (await readSoloCrewConfig(paths)).devices ?? [];

const platform = Object.getOwnPropertyDescriptor(process, 'platform');

beforeAll(async () => {
	mkdirSync(path.join(world, 'bin'), {recursive: true});
	mkdirSync(path.join(world, 'devices'), {recursive: true});
	writeFileSync(path.join(world, 'fake.cjs'), FAKE_PROGRAM);
	fake.tools.ssh = fakeProgram('ssh');
	fake.tools.sshKeygen = fakeProgram('ssh-keygen');
	fake.tailscale = [fakeProgram('tailscale')];
	fake.tools.tailscale = async () => fake.tailscale;
	Object.defineProperty(process, 'platform', {value: 'darwin'});
	const {registerSoloCrewHandlers} = await import('@electron/main/SoloCrewIpc');
	registerSoloCrewHandlers();
});

afterAll(() => {
	if (platform) Object.defineProperty(process, 'platform', platform);
	process.env.HOME = realHome;
	delete process.env.SOLOCREW_HOME;
	rmSync(root, {recursive: true, force: true});
});

beforeEach(async () => {
	rmSync(paths.home, {recursive: true, force: true});
	rmSync(path.join(world, 'devices'), {recursive: true, force: true});
	mkdirSync(path.join(world, 'devices'));
	rmSync(path.join(world, 'calls.jsonl'), {force: true});
	hostBlobs.clear();
	fake.logs.length = 0;
	setTailscale(tailscaleStatus());
	for (const address of [STUDIO, LAPTOP, MINI]) setDevice(address);
	setDevice(LAPTOP, {offline: true});
	setDevice(MINI, {remoteLoginOff: true});
});

// The fakes are /bin/sh scripts, which Windows doesn't run. Read at import, as DEVICE_SCRIPTS is.
describe.skipIf(process.platform === 'win32')('discovery', () => {
	it('offers the Macs on the tailnet, online or not, and says which are paired', () => {
		const paired: SoloCrewDeviceRecord = {
			id: randomUUID(),
			name: 'mini',
			address: MINI,
			user: USER,
			hostKey: fingerprint(keyBlob()),
			pairedAt: new Date().toISOString(),
		};
		const ownIp = '127.0.0.1';
		expect(readTailscalePeers(tailscaleStatus(), [paired])).toEqual([
			{name: 'laptop', address: LAPTOP, node: 'n11', ip: '192.0.2.11', ownIp, online: false, paired: false},
			{name: 'mini', address: MINI, node: 'n12', ip: '192.0.2.12', ownIp, online: true, paired: true},
			{name: 'studio', address: STUDIO, node: 'n10', ip: '192.0.2.10', ownIp, online: true, paired: false},
		]);
	});

	it('leaves out a Mac without a node ID of letters and digits', () => {
		const odd = (ID: unknown) => ({...peer('odd', '192.0.2.20', 'macOS', true), ID});
		const status = tailscaleStatus({
			Peer: {
				a: peer('studio', '192.0.2.10', 'macOS', true),
				b: odd(undefined),
				c: odd(7),
				d: odd(''),
				e: odd('n-1'),
				f: odd('n'.repeat(65)),
			},
		});
		expect(readTailscalePeers(status, [])?.map(({name}) => name)).toEqual(['studio']);
	});

	it('leaves out a Mac whose IP is of a family this Mac has no Tailscale address of', () => {
		const status = tailscaleStatus({
			TailscaleIPs: ['127.0.0.1'],
			Peer: {
				a: peer('studio', '192.0.2.10', 'macOS', true),
				b: {...peer('v6', '192.0.2.30', 'macOS', true), TailscaleIPs: ['2001:db8::30']},
			},
		});
		expect(readTailscalePeers(status, [])?.map(({name}) => name)).toEqual(['studio']);
		expect(readTailscalePeers(tailscaleStatus({TailscaleIPs: undefined}), [])).toEqual([]);
	});

	it('offers a Mac with both families at its IPv6 IP when this Mac has an IPv6 Tailscale address only', () => {
		const status = tailscaleStatus({TailscaleIPs: ['::1'], Peer: {a: peer('studio', '192.0.2.10', 'macOS', true)}});
		expect(readTailscalePeers(status, [])).toEqual([
			{name: 'studio', address: STUDIO, node: 'n10', ip: '2001:db8::10', ownIp: '::1', online: true, paired: false},
		]);
	});

	it('uses the Tailscale IP without MagicDNS, IPv4 first, and the host name without a DNS name', () => {
		const status = tailscaleStatus({
			CurrentTailnet: {MagicDNSEnabled: false},
			Peer: {
				a: peer('studio', '192.0.2.10', 'macOS', true),
				b: {...peer('nameless', '192.0.2.20', 'macOS', true), DNSName: '', HostName: 'Old iMac'},
				c: {...peer('v6', '192.0.2.30', 'macOS', true), TailscaleIPs: ['2001:db8::30']},
				d: {...peer('odd', '192.0.2.40', 'macOS', true), DNSName: '-x.example.', TailscaleIPs: ['not an ip']},
			},
		});
		const ownIp = '127.0.0.1';
		expect(readTailscalePeers(status, [])).toEqual([
			{name: 'Old iMac', address: '192.0.2.20', node: 'n20', ip: '192.0.2.20', ownIp, online: true, paired: false},
			{name: 'studio', address: '192.0.2.10', node: 'n10', ip: '192.0.2.10', ownIp, online: true, paired: false},
			{name: 'v6', address: '2001:db8::30', node: 'n30', ip: '2001:db8::30', ownIp: '::1', online: true, paired: false},
		]);
	});

	it('says when Tailscale last saw a Mac, never with Go’s zero time, nor later than now', () => {
		const status = tailscaleStatus({
			Peer: {
				a: {...peer('studio', '192.0.2.10', 'macOS', false), LastSeen: '2026-12-08T10:21:41.1Z'},
				b: {...peer('mini', '192.0.2.12', 'macOS', true), LastSeen: '0001-01-01T00:00:00Z'},
				c: {...peer('laptop', '192.0.2.11', 'macOS', false), LastSeen: '2999-01-01T00:00:00Z'},
			},
		});
		const seen = new Map((readTailscalePeers(status, []) ?? []).map(({name, lastSeen}) => [name, lastSeen]));
		expect(seen.get('studio')).toBe('2026-12-08T10:21:41.100Z');
		expect(seen.get('mini')).toBeUndefined();
		// A clock ahead of this Mac's says now, never a time to come.
		expect(Date.parse(seen.get('laptop') ?? '')).toBeLessThanOrEqual(Date.now());
	});

	it('says when Tailscale is missing or not connected, and tries the next CLI', async () => {
		const user = os.userInfo().username;
		await expect(discoverDevices([], [])).resolves.toMatchObject({tailscale: 'missing', peers: []});
		setTailscale(null);
		await expect(discoverDevices(fake.tailscale, [])).resolves.toMatchObject({tailscale: 'off', peers: []});
		for (const BackendState of ['Stopped', 'NeedsLogin', 'Starting']) {
			setTailscale(tailscaleStatus({BackendState}));
			await expect(discoverDevices(fake.tailscale, [])).resolves.toMatchObject({tailscale: 'off'});
		}
		setTailscale(tailscaleStatus());
		const broken = path.join(world, 'bin', 'broken-tailscale');
		writeFileSync(broken, '#!/bin/sh\nexit 1\n');
		chmodSync(broken, 0o755);
		const found = await discoverDevices([broken, ...fake.tailscale], []);
		// Run as a CLI even from an app opened in Finder, which Tailscale's app would take for itself.
		expect(calls('tailscale').map((ran) => ran.beCli)).toEqual(calls('tailscale').map(() => '1'));
		expect(found).toMatchObject({tailscale: 'connected', user: isDeviceUser(user) ? user : ''});
		expect(found.peers.map((candidate) => candidate.name)).toEqual(['laptop', 'mini', 'studio']);
	});

	it('finds the CLI on the login shell’s PATH first', async () => {
		const actual = await vi.importActual<typeof import('@electron/main/SoloCrewDevices')>(
			'@electron/main/SoloCrewDevices',
		);
		const clis = await actual.tailscaleClis(`/nowhere:${path.join(world, 'bin')}`);
		expect(clis[0]).toBe(fake.tailscale[0]);
	});

	it.skipIf(!DEVICE_SCRIPTS)('lists them through the IPC, with the paired ones marked and no IPs', async () => {
		expect((await pair(STUDIO)).outcome).toBe('paired');
		const found = (await call(SOLOCREW_CHANNELS.discoverDevices)) as SoloCrewDiscovery;
		expect(found.peers.map(({name, node, paired}) => [name, node, paired])).toEqual([
			['laptop', 'n11', false],
			['mini', 'n12', false],
			['studio', 'n10', true],
		]);
		for (const offered of found.peers)
			expect(Object.keys(offered).sort()).toEqual(['address', 'name', 'node', 'online', 'paired']);
	});
});

describe.skipIf(!DEVICE_SCRIPTS)('pairing', () => {
	it('adds a new key with one password login, then uses only that key and the host key it recorded', async () => {
		// What config.json holds when the device's SoloCrew folder's history is made.
		const recorded: Array<ReadonlyArray<SoloCrewDeviceRecord>> = [];
		vi.mocked(repositoryOnDevice)
			.mockClear()
			.mockImplementationOnce(async () => {
				recorded.push(await devices());
				return {state: 'repository'};
			});
		const pairing = await pair(STUDIO);
		expect(pairing).toMatchObject({
			outcome: 'paired',
			device: {name: 'studio', address: STUDIO, user: USER, hostKey: fingerprint(hostBlobs.get(STUDIO) ?? '')},
		});
		if (pairing.outcome === 'failed') return;
		const {device} = pairing;
		expect(Date.parse(device.pairedAt)).not.toBeNaN();
		expect(await devices()).toEqual([device]);
		// Right after pairing, with its key, once its record is written.
		await vi.waitFor(() => expect(recorded).toEqual([[device]]));
		expect(vi.mocked(repositoryOnDevice).mock.calls).toEqual([[fake.tools, paths, device]]);
		// The key pair: the folder for the owner only, the private key 0600.
		const key = deviceKey(paths, device.id);
		expect(statSync(path.dirname(key)).mode & 0o777).toBe(0o700);
		expect(statSync(key).mode & 0o777).toBe(0o600);
		const publicKey = readFileSync(`${key}.pub`, 'utf8').trim();
		expect(publicKey).toMatch(/^ssh-ed25519 \S+ solocrew@[A-Za-z0-9.-]+$/);
		expect(calls('ssh-keygen')[0]?.args).toEqual([
			'-q',
			'-t',
			'ed25519',
			'-N',
			'',
			'-C',
			publicKey.split(' ')[2],
			'-f',
			key,
		]);
		// On the device: one line, in a ~/.ssh and file made for the owner only.
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${publicKey}\n`);
		expect(statSync(path.dirname(authorizedKeysOf(STUDIO))).mode & 0o777).toBe(0o700);
		expect(statSync(authorizedKeysOf(STUDIO)).mode & 0o777).toBe(0o600);
		expect(readFileSync(path.join(paths.home, 'ssh', 'known_hosts'), 'utf8')).toBe(
			`${STUDIO} ssh-ed25519 ${hostBlobs.get(STUDIO)}\n`,
		);
		const [login, check, ...rest] = calls('ssh');
		expect(rest).toEqual([]);
		for (const ran of [login, check]) {
			expect(ran.args.slice(0, 2)).toEqual(['-F', '/dev/null']);
			expect(option(ran, 'UserKnownHostsFile')).toBe(path.join(paths.home, 'ssh', 'known_hosts'));
			expect(option(ran, 'GlobalKnownHostsFile')).toBe('/dev/null');
			expect(option(ran, 'IdentityAgent')).toBe('none');
			expect(option(ran, 'HostKeyAlias')).toBe(STUDIO);
			expect(ran.args.slice(-5, -3)).toEqual(['-l', USER]);
		}
		// The password login: askpass only, the host key recorded, no key tried.
		expect(login).toMatchObject({
			askpass: path.join(paths.home, 'ssh', 'askpass'),
			askpassRequire: 'force',
			passwordInEnvironment: true,
		});
		expect(option(login, 'StrictHostKeyChecking')).toBe('accept-new');
		expect(option(login, 'PubkeyAuthentication')).toBe('no');
		expect(option(login, 'NumberOfPasswordPrompts')).toBe('1');
		// To the peer's own Tailscale IP, so the host key trusted with the password isn't a DNS
		// answer's, and only out of the interface with this Mac's Tailscale address and from that
		// address, run by /bin/sh.
		expect(login.args.slice(-3, -1)).toEqual(['--', '192.0.2.10']);
		expect(option(login, 'ProxyCommand')).toBe(
			`/usr/bin/env -u SOLOCREW_SSH_PASSWORD /usr/bin/nc -v -b ${LOOPBACK} -s 127.0.0.1 -G 10 %h %p`,
		);
		expect(login.shell).toBe('/bin/sh');
		expect(login.args.at(-1)).toMatch(
			/^\/usr\/bin\/env -i HOME="\$HOME" \/bin\/sh -c '[^']+' solocrew '[^']+' '[^']+'$/,
		);
		// Afterwards: the key alone, the recorded host key required.
		expect(check).toMatchObject({askpass: null, askpassRequire: null, passwordInEnvironment: false});
		expect(option(check, 'StrictHostKeyChecking')).toBe('yes');
		expect(option(check, 'BatchMode')).toBe('yes');
		expect(option(check, 'IdentitiesOnly')).toBe('yes');
		expect(option(check, 'IdentityFile')).toBe(key);
		expect(check.args).not.toContain('-i');
		expect(option(check, 'ProxyCommand')).toBeUndefined();
		expect(check.args.slice(-3)).toEqual(['--', STUDIO, 'true']);
	});

	it('never puts the password in an argument, config.json, a file or a log', async () => {
		expect((await pair(STUDIO)).outcome).toBe('paired');
		expect((await pair(MINI)).outcome).toBe('failed');
		setDevice(LAPTOP, {offline: false});
		expect((await pair(LAPTOP, 'wrong')).outcome).toBe('failed');
		const written = (folder: string): Array<string> =>
			readdirSync(folder, {withFileTypes: true}).flatMap((entry) =>
				entry.isDirectory()
					? written(path.join(folder, entry.name))
					: [readFileSync(path.join(folder, entry.name), 'utf8')],
			);
		// The calls and the logs are JSON, where the password's quote and backslash would be escaped.
		const escaped = JSON.stringify(PASSWORD).slice(1, -1);
		for (const text of [...written(paths.home), readFileSync(path.join(world, 'calls.jsonl'), 'utf8'), ...fake.logs]) {
			expect(text).not.toContain(PASSWORD);
			expect(text).not.toContain(escaped);
		}
		// The password reaches ssh only for a password prompt, never for a new password.
		const askpass = path.join(paths.home, 'ssh', 'askpass');
		const once = path.join(world, 'once');
		const again = (prompt: string) =>
			execFileSync(askpass, [prompt], {
				encoding: 'utf8',
				env: {SOLOCREW_SSH_PASSWORD: PASSWORD, SOLOCREW_ASKPASS_ONCE: once},
			});
		// Each answer here stands for a login of its own.
		const answer = (prompt: string) => {
			writeFileSync(once, '');
			return again(prompt);
		};
		expect(answer('(someone@studio) Password:')).toBe(`${PASSWORD}\n`);
		expect(answer("someone@studio's password: ")).toBe(`${PASSWORD}\n`);
		expect(answer('(newton@192.0.2.10) Password:')).toBe(`${PASSWORD}\n`);
		expect(answer('(someone@newhost) Password:')).toBe(`${PASSWORD}\n`);
		expect(() => answer("Enter someone@studio's new password: ")).toThrow();
		expect(() => answer('New password:')).toThrow();
		expect(() => answer('Enter new UNIX password:')).toThrow();
		expect(() => answer('Retype new UNIX password:')).toThrow();
		expect(() => answer('Verification code:')).toThrow();
		// A second check in the same exchange doesn't get the account's password.
		expect(() => answer('(someone@studio) One-time password:')).toThrow();
		expect(() => answer('Password:')).toThrow();
		// One answer per login: the next prompt gets none, whatever it says.
		expect(answer('(someone@studio) Password:')).toBe(`${PASSWORD}\n`);
		expect(() => again('(someone@studio) Password:')).toThrow();
		expect(() => again("someone@studio's password: ")).toThrow();
		expect(readFileSync(askpass, 'utf8')).not.toContain(PASSWORD);
	});

	it('gives a paired address its device back, with no second login, so there is one record', async () => {
		const first = await pair(STUDIO);
		const logins = calls('ssh').length;
		await expect(pair(STUDIO, 'not even the password')).resolves.toEqual({...first, outcome: 'already-paired'});
		expect(calls('ssh')).toHaveLength(logins);
		expect(await devices()).toHaveLength(1);
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8').trim().split('\n')).toHaveLength(1);
	});

	it('says why it failed and leaves no key or record behind', async () => {
		vi.mocked(repositoryOnDevice).mockClear();
		await expect(pair(MINI)).resolves.toMatchObject({outcome: 'failed', problem: 'remote-login-off'});
		await expect(pair(LAPTOP)).resolves.toMatchObject({outcome: 'failed', problem: 'offline'});
		await expect(pair(STUDIO, 'wrong')).resolves.toMatchObject({outcome: 'failed', problem: 'denied'});
		await expect(pair(STUDIO, PASSWORD, 'nobody')).resolves.toMatchObject({outcome: 'failed', problem: 'denied'});
		// The script failing on the device is its own error, even one that says permission denied.
		mkdirSync(path.join(world, 'devices', STUDIO), {recursive: true});
		mkdirSync(path.join(world, 'devices', STUDIO, '.ssh'), {mode: 0o500});
		const blocked = await pair(STUDIO);
		expect(blocked).toMatchObject({outcome: 'failed', problem: 'failed'});
		// Here the lock file is the first thing it can't write in ~/.ssh.
		expect(blocked.outcome === 'failed' && blocked.reason).toMatch(/\.solocrew-lock: Permission denied$/);
		chmodSync(path.join(world, 'devices', STUDIO, '.ssh'), 0o700);
		expect(readdirSync(path.join(paths.home, 'ssh')).sort()).toEqual(['askpass', 'known_hosts']);
		expect(await devices()).toEqual([]);
		expect(fake.logs.join('\n')).toContain('"problem":"remote-login-off"');
		// Nothing is made on a device that isn't paired.
		expect(repositoryOnDevice).not.toHaveBeenCalled();
		// Remote Login turned on: trying again works.
		setDevice(MINI, {remoteLoginOff: false});
		await expect(pair(MINI)).resolves.toMatchObject({outcome: 'paired'});
		expect(repositoryOnDevice).toHaveBeenCalledTimes(1);
	});

	it('sends nothing unless Tailscale is connected and one interface here has this Mac’s address', async () => {
		// Said as a problem of its own, which needs no reason.
		setTailscale(null);
		await expect(pair(STUDIO)).resolves.toEqual({outcome: 'failed', problem: 'tailscale-off', reason: null});
		setTailscale(tailscaleStatus({TailscaleIPs: ['192.0.2.1']}));
		await expect(pair(STUDIO)).resolves.toEqual({outcome: 'failed', problem: 'tailscale-off', reason: null});
		// Two with it: either could be the one that isn't Tailscale's.
		setTailscale(tailscaleStatus());
		const own = {
			address: '127.0.0.1',
			netmask: '255.0.0.0',
			family: 'IPv4',
			mac: '00:00:00:00:00:00',
			internal: true,
			cidr: '127.0.0.1/8',
		} as const;
		const interfaces = vi.spyOn(os, 'networkInterfaces').mockReturnValue({lo0: [own], utun4: [own]});
		try {
			await expect(pair(STUDIO)).resolves.toEqual({
				outcome: 'failed',
				problem: 'failed',
				reason: 'This Mac’s Tailscale address is on more than one network interface',
			});
		} finally {
			interfaces.mockRestore();
		}
		expect(calls('ssh')).toEqual([]);
		expect(calls('ssh-keygen')).toEqual([]);
		expect(existsSync(path.join(paths.home, 'ssh'))).toBe(false);
		// Each password login, once pairing has made the ssh folder, looks the interface up again: gone
		// by then, ssh doesn't run.
		mkdirSync(path.join(paths.home, 'ssh'), {recursive: true});
		const target = {address: STUDIO, user: USER, tailnet: {ip: '192.0.2.10', ownIp: '192.0.2.1'}};
		await expect(onDevice(fake.tools, paths, target, {password: PASSWORD}, 'true')).resolves.toEqual({
			problem: 'tailscale-off',
			reason: 'Tailscale isn’t up on this Mac',
			done: false,
		});
		expect(calls('ssh')).toEqual([]);
	});

	it('sends nothing when another Mac has the listed address now', async () => {
		// The window listed studio's node; since then another node took its name.
		setTailscale(tailscaleStatus({Peer: {a: peer('studio', '192.0.2.21', 'macOS', true)}}));
		await expect(pair(STUDIO)).resolves.toEqual({
			outcome: 'failed',
			problem: 'failed',
			reason: 'That Mac changed since it was listed; look for Macs again',
		});
		expect(calls('ssh')).toEqual([]);
		expect(calls('ssh-keygen')).toEqual([]);
		expect(existsSync(path.join(paths.home, 'ssh'))).toBe(false);
		expect(await devices()).toEqual([]);
	});

	it('keeps the new key only when config.json names it, if writing the record fails', async () => {
		const realRename = fsPromises.rename.bind(fsPromises);
		const rename = vi.spyOn(fsPromises, 'rename');
		try {
			// config.json not replaced: no record points to the new key, so its line comes off the device
			// with it, and then it goes.
			rename.mockImplementation(async (from, to) => {
				if (to === paths.configFile) throw new Error('disk full');
				return realRename(from, to);
			});
			const unsaved = await pair(STUDIO);
			expect(unsaved).toEqual({outcome: 'failed', problem: 'failed', reason: 'This Mac couldn’t save the device'});
			expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe('');
			expect(readdirSync(path.join(paths.home, 'ssh')).sort()).toEqual(['askpass', 'known_hosts']);
			expect(await devices()).toEqual([]);
			// Replaced, then failing (syncing its folder, say): the record names the key, so it stays.
			rename.mockImplementation(async (from, to) => {
				await realRename(from, to);
				if (to === paths.configFile) throw new Error('sync failed');
			});
			await expect(pair(STUDIO)).rejects.toThrow('failed to publish');
		} finally {
			rename.mockRestore();
		}
		const [device] = await devices();
		expect(existsSync(deviceKey(paths, device?.id ?? 'none'))).toBe(true);
	});

	it('takes the line off again when the device takes the password but not the key', async () => {
		setDevice(STUDIO, {refusesKeys: true}, `${OTHER_KEY}\n`);
		// Taken off again, so nothing is left to say.
		const pairing = await pair(STUDIO);
		expect(pairing).toMatchObject({outcome: 'failed', problem: 'key-refused'});
		expect(pairing).not.toHaveProperty('keyLeft');
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\n`);
		expect(readdirSync(path.join(paths.home, 'ssh')).sort()).toEqual(['askpass', 'known_hosts']);
		// The second password login goes the way the first did, but requires the host key that one recorded.
		const [login, check, rollback, ...rest] = calls('ssh');
		expect(rest).toEqual([]);
		expect(check.passwordInEnvironment).toBe(false);
		expect(rollback).toMatchObject({askpassRequire: 'force', passwordInEnvironment: true, shell: '/bin/sh'});
		expect(option(login, 'StrictHostKeyChecking')).toBe('accept-new');
		expect(option(rollback, 'StrictHostKeyChecking')).toBe('yes');
		expect(option(rollback, 'ProxyCommand')).toBe(option(login, 'ProxyCommand'));
		expect(rollback.args.slice(-3, -1)).toEqual(['--', '192.0.2.10']);
	});

	it('sends nothing when ssh couldn’t record the host key', async () => {
		mkdirSync(path.join(paths.home, 'ssh'), {recursive: true});
		writeFileSync(path.join(paths.home, 'ssh', 'known_hosts'), '', {mode: 0o400});
		await expect(pair(STUDIO)).resolves.toEqual({
			outcome: 'failed',
			problem: 'failed',
			reason: 'This Mac can’t write its known_hosts file',
		});
		expect(calls('ssh')).toEqual([]);
		expect(readdirSync(path.join(paths.home, 'ssh'))).toEqual(['known_hosts']);
		// Nor when a folder has its name.
		rmSync(path.join(paths.home, 'ssh', 'known_hosts'));
		mkdirSync(path.join(paths.home, 'ssh', 'known_hosts'));
		await expect(pair(STUDIO)).resolves.toMatchObject({reason: 'This Mac can’t write its known_hosts file'});
		expect(calls('ssh')).toEqual([]);
	});

	it('leaves the line rather than send the password again when the first login recorded no host key', async () => {
		// ssh goes on without recording the key, here though known_hosts could be written.
		setDevice(STUDIO, {hostKeyUnrecorded: true});
		// So the key login fails on the host key, and the line would come off over the password.
		await expect(pair(STUDIO)).resolves.toMatchObject({
			outcome: 'failed',
			problem: 'host-key-changed',
			keyLeft: {problem: 'failed', reason: 'No host key was recorded to take the line off again'},
		});
		expect(calls('ssh').map((ran) => ran.passwordInEnvironment)).toEqual([true, false]);
		expect(fake.logs.join('\n')).toContain('Left the new key line on a device');
		// The line stays on the device, but no key pair here opens it.
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toMatch(/^ssh-ed25519 \S+ solocrew@\S+\n$/);
		expect(readdirSync(path.join(paths.home, 'ssh')).sort()).toEqual(['askpass', 'known_hosts']);
		expect(await devices()).toEqual([]);
	});

	it('says when the line it added can’t be taken off again', async () => {
		// The add appends to the file there; taking the line off needs a temp file beside it, which a
		// folder that can't be written to refuses.
		setDevice(STUDIO, {refusesKeys: true}, `${OTHER_KEY}\n`);
		const ssh = path.dirname(authorizedKeysOf(STUDIO));
		writeFileSync(path.join(ssh, '.solocrew-lock'), '');
		chmodSync(ssh, 0o500);
		const pairing = pair(STUDIO).finally(() => chmodSync(ssh, 0o700));
		await expect(pairing).resolves.toMatchObject({
			outcome: 'failed',
			problem: 'key-refused',
			keyLeft: {problem: 'failed', reason: expect.stringContaining('Permission denied')},
		});
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toMatch(/solocrew@/);
		expect(readdirSync(path.join(paths.home, 'ssh')).sort()).toEqual(['askpass', 'known_hosts']);
		expect(await devices()).toEqual([]);
	});

	it('takes a line it added off again when ssh ends badly after the script said it was done', async () => {
		// The connection drops once each command has run: the add and the take-off both happened.
		setDevice(STUDIO, {dropsAfter: true}, `${OTHER_KEY}\n`);
		const pairing = await pair(STUDIO);
		expect(pairing).toMatchObject({outcome: 'failed', problem: 'failed'});
		expect(pairing).not.toHaveProperty('keyLeft');
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\n`);
		const [login, rollback, ...rest] = calls('ssh');
		expect(rest).toEqual([]);
		expect(option(login, 'StrictHostKeyChecking')).toBe('accept-new');
		expect(option(rollback, 'StrictHostKeyChecking')).toBe('yes');
		expect(await devices()).toEqual([]);
	});

	it('takes the line off again when the add’s word may have been lost, and says so when that isn’t confirmed', async () => {
		// Each command runs, but the connection drops before what it printed comes back.
		setDevice(STUDIO, {losesOutput: true}, `${OTHER_KEY}\n`);
		await expect(pair(STUDIO)).resolves.toMatchObject({
			outcome: 'failed',
			problem: 'failed',
			keyLeft: {problem: 'failed', reason: expect.stringContaining('closed by remote host')},
		});
		// The take-off did run: only its word was lost.
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\n`);
		expect(calls('ssh').map((ran) => option(ran, 'StrictHostKeyChecking'))).toEqual(['accept-new', 'yes']);
		expect(await devices()).toEqual([]);
	});

	it('takes the line off again when the account’s shell files said “Permission denied” before the drop', async () => {
		setDevice(
			STUDIO,
			{complaint: 'git@github.com: Permission denied (publickey).', losesOutput: true},
			`${OTHER_KEY}\n`,
		);
		await expect(pair(STUDIO)).resolves.toMatchObject({
			outcome: 'failed',
			problem: 'failed',
			keyLeft: {problem: 'failed'},
		});
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\n`);
		expect(calls('ssh')).toHaveLength(2);
	});

	it('takes the line off again when a login that ended well lost the add’s word', async () => {
		setDevice(STUDIO, {swallowsOutput: true}, `${OTHER_KEY}\n`);
		await expect(pair(STUDIO)).resolves.toMatchObject({
			outcome: 'failed',
			problem: 'failed',
			keyLeft: {problem: 'failed', reason: expect.stringContaining('another command')},
		});
		// The take-off ran over the recorded host key; only its word was lost too.
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\n`);
		expect(calls('ssh').map((ran) => option(ran, 'StrictHostKeyChecking'))).toEqual(['accept-new', 'yes']);
		expect(readdirSync(path.join(paths.home, 'ssh')).sort()).toEqual(['askpass', 'known_hosts']);
	});

	it('finds a script’s word after what the account’s shell files print without a newline', async () => {
		setDevice(STUDIO, {greeting: 'Welcome back'});
		await expect(pair(STUDIO)).resolves.toMatchObject({outcome: 'paired'});
	});

	it('tries a refused password once, though the host key is recorded', async () => {
		await expect(pair(STUDIO, 'wrong')).resolves.toMatchObject({outcome: 'failed', problem: 'denied'});
		expect(readFileSync(path.join(paths.home, 'ssh', 'known_hosts'), 'utf8')).toContain(STUDIO);
		expect(calls('ssh')).toHaveLength(1);
	});

	it('records the host key afresh for an address no device has', async () => {
		mkdirSync(path.join(paths.home, 'ssh'), {recursive: true});
		const stale = `${STUDIO} ssh-ed25519 ${keyBlob()}`;
		writeFileSync(path.join(paths.home, 'ssh', 'known_hosts'), `${LAPTOP} ssh-ed25519 ${keyBlob()}\n${stale}\n`);
		await expect(pair(STUDIO)).resolves.toMatchObject({outcome: 'paired'});
		const known = readFileSync(path.join(paths.home, 'ssh', 'known_hosts'), 'utf8');
		expect(known).not.toContain(stale);
		expect(known).toContain(`${STUDIO} ssh-ed25519 ${hostBlobs.get(STUDIO)}`);
		expect(known).toContain(`${LAPTOP} ssh-ed25519`);
	});

	it('adds its line once, after a last line without its newline', async () => {
		setDevice(STUDIO, {}, `${OTHER_KEY}\nno newline at the end`);
		const key = await makeDeviceKey(fake.tools, paths, randomUUID());
		for (let time = 0; time < 2; time += 1) {
			const ran = await onDevice(
				fake.tools,
				paths,
				{address: STUDIO, user: USER},
				{password: PASSWORD},
				addKeyCommand(key),
			);
			// The script says it ran to its end.
			expect(ran).toEqual({problem: null, reason: null, done: true});
		}
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\nno newline at the end\n${key}\n`);
		// A last byte that is a NUL still needs its newline.
		setDevice(STUDIO, {}, `${OTHER_KEY}\nends in a NUL\0`);
		await onDevice(fake.tools, paths, {address: STUDIO, user: USER}, {password: PASSWORD}, addKeyCommand(key));
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${OTHER_KEY}\nends in a NUL\0\n${key}\n`);
	});

	it('refuses what doesn’t validate', async () => {
		const valid = {address: STUDIO, node: NODES.get(STUDIO), user: USER, password: PASSWORD};
		const rejected = [
			null,
			'x',
			{address: STUDIO, node: valid.node, user: USER},
			{...valid, extra: 1},
			// No node, or not one as Tailscale gives it.
			{address: STUDIO, user: USER, password: PASSWORD},
			...[null, 7, '', 'n-1', 'n10\n', 'n'.repeat(65)].map((node) => ({...valid, node})),
			{...valid, user: '-oProxyCommand=touch /tmp/x'},
			{...valid, user: 'some one'},
			{...valid, user: ''},
			{...valid, password: ''},
			{...valid, password: 'two\nlines'},
			{...valid, password: 7},
			// More than ssh reads from askpass.
			{...valid, password: 'x'.repeat(1024)},
			{...valid, password: 'é'.repeat(512)},
			{...valid, address: 7},
		];
		for (const value of rejected) {
			await expect(call(SOLOCREW_CHANNELS.pairDevice, value)).rejects.toThrow('Invalid pairing request');
		}
		// Only a Mac Tailscale lists now: not an iPhone, not an address the window made up.
		for (const address of ['phone.tailnet.example', '127.0.0.1', '-oProxyCommand=x', 'elsewhere.example']) {
			await expect(pair(address)).resolves.toEqual({
				outcome: 'failed',
				problem: 'failed',
				reason: 'That Mac isn’t on this Mac’s tailnet now',
			});
		}
		expect(calls('ssh')).toEqual([]);
		for (const id of ['x', 7, null, randomUUID().toUpperCase()]) {
			await expect(call(SOLOCREW_CHANNELS.checkDevice, id)).rejects.toThrow('Invalid device');
			await expect(call(SOLOCREW_CHANNELS.removeDevice, id)).rejects.toThrow('Invalid device');
		}
		await expect(call(SOLOCREW_CHANNELS.checkDevice, randomUUID())).rejects.toThrow('Unknown device');
		await expect(call(SOLOCREW_CHANNELS.removeDevice, randomUUID())).rejects.toThrow('Unknown device');
	});
});

describe.skipIf(!DEVICE_SCRIPTS)('paired devices', () => {
	async function paired(address = STUDIO): Promise<SoloCrewDeviceRecord> {
		const pairing = await pair(address);
		if (pairing.outcome === 'failed') throw new Error(`Pairing failed: ${pairing.problem}`);
		return pairing.device;
	}

	it('checks each with its key alone, and refuses a host key that changed', async () => {
		const {id} = await paired();
		const check = () => call(SOLOCREW_CHANNELS.checkDevice, id);
		await expect(check()).resolves.toEqual({reach: 'reachable', lastSeen: null});
		expect(option(calls('ssh').at(-1) as Call, 'ConnectTimeout')).toBe('5');
		setDevice(STUDIO, {hostKey: `ssh-ed25519 ${keyBlob()}`});
		await expect(check()).resolves.toEqual({reach: 'host-key-changed', lastSeen: null});
		setDevice(STUDIO, {hostKey: `ssh-ed25519 ${hostBlobs.get(STUDIO)}`, offline: true});
		await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		setDevice(STUDIO, {offline: false, remoteLoginOff: true});
		await expect(check()).resolves.toEqual({reach: 'remote-login-off', lastSeen: null});
		setDevice(STUDIO, {remoteLoginOff: false}, `${OTHER_KEY}\n`);
		await expect(check()).resolves.toEqual({reach: 'denied', lastSeen: null});
		await expect(call(SOLOCREW_CHANNELS.devices)).resolves.toHaveLength(1);
	});

	it('says why one doesn’t answer as Tailscale here sees it, asking only once ssh has failed', async () => {
		const {id} = await paired();
		const check = () => call(SOLOCREW_CHANNELS.checkDevice, id);
		// Studio as Tailscale lists it now: offline, unless said otherwise.
		const listed = (changes: Record<string, unknown>) =>
			tailscaleStatus({Peer: {a: {...peer('studio', '192.0.2.10', 'macOS', false), ...changes}}});
		setDevice(STUDIO, {offline: true});
		const tried = calls('ssh').length;
		// Listed offline, with when Tailscale last saw it, as Tailscale writes it (Go's time).
		setTailscale(listed({LastSeen: '2026-12-08T10:21:41.123456789Z'}));
		await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: '2026-12-08T10:21:41.123Z'});
		// Listed offline without a time: Go's zero time, nothing, or something that isn't one.
		for (const LastSeen of ['0001-01-01T00:00:00Z', undefined, 'yesterday']) {
			setTailscale(listed({LastSeen}));
			await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		}
		// Not listed.
		setTailscale(tailscaleStatus({Peer: {}}));
		await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		// Listed online, yet ssh got no answer: its flag can lag.
		setTailscale(listed({Online: true, LastSeen: '2026-12-08T10:21:41.1Z'}));
		await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		// Tailscale down on this Mac: its service isn't there, or it isn't connected.
		setTailscale(null);
		await expect(check()).resolves.toEqual({reach: 'tailscale-off', lastSeen: null});
		setTailscale(tailscaleStatus({BackendState: 'Stopped'}));
		await expect(check()).resolves.toEqual({reach: 'tailscale-off', lastSeen: null});
		// Every one of those eight checks tried ssh, whatever Tailscale said; and listed offline, a device
		// that answers is reachable, without Tailscale being asked.
		expect(calls('ssh').length).toBe(tried + 8);
		// No CLI here answered: one ended well printing something that isn't a status, or was killed before it
		// said anything, as its time limit ends one that hangs. That isn't Tailscale off: ssh's diagnosis stands.
		writeFileSync(path.join(world, 'tailscale.json'), 'not json');
		await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		setTailscale({});
		await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		const killed = path.join(world, 'bin', 'killed-tailscale');
		writeFileSync(killed, '#!/bin/sh\nkill -KILL $$\n');
		chmodSync(killed, 0o755);
		fake.tools.tailscale = async () => [killed];
		try {
			await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		} finally {
			fake.tools.tailscale = async () => fake.tailscale;
		}
		// Nor is an error other than finding no Tailscale service here to talk to.
		const failing = path.join(world, 'bin', 'failing-tailscale');
		writeFileSync(failing, '#!/bin/sh\necho some other error >&2\nexit 1\n');
		chmodSync(failing, 0o755);
		fake.tools.tailscale = async () => [failing];
		try {
			await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		} finally {
			fake.tools.tailscale = async () => fake.tailscale;
		}
		// Tailscale here can't be asked at all: the device is only said offline, and the check still answers.
		fake.tools.tailscale = () => Promise.reject(new Error('Tailscale’s CLIs couldn’t be looked for'));
		try {
			await expect(check()).resolves.toEqual({reach: 'offline', lastSeen: null});
		} finally {
			fake.tools.tailscale = async () => fake.tailscale;
		}
		setDevice(STUDIO, {offline: false});
		setTailscale(listed({LastSeen: '2026-12-08T10:21:41.1Z'}));
		const before = {ssh: calls('ssh').length, tailscale: calls('tailscale').length};
		await expect(check()).resolves.toEqual({reach: 'reachable', lastSeen: null});
		expect({ssh: calls('ssh').length, tailscale: calls('tailscale').length}).toEqual({
			ssh: before.ssh + 1,
			tailscale: before.tailscale,
		});
		expect(calls('tailscale').every((ran) => ran.args.join(' ') === 'status --json' && ran.beCli === '1')).toBe(true);
	});

	it('says a name that doesn’t resolve while Tailscale is connected here is a check that failed, not a Mac asleep', async () => {
		const {id} = await paired();
		const check = () => call(SOLOCREW_CHANNELS.checkDevice, id);
		// MagicDNS answers for an offline Mac too: this Mac doesn't use Tailscale's DNS, or the device was renamed
		// since pairing. So it isn't said offline, whether Tailscale lists it online or offline since a time.
		rmSync(path.join(world, 'devices', `${STUDIO}.json`));
		await expect(check()).resolves.toEqual({reach: 'failed', lastSeen: null});
		const studio = {...peer('studio', '192.0.2.10', 'macOS', false), LastSeen: '2026-12-08T10:21:41.1Z'};
		setTailscale(tailscaleStatus({Peer: {a: studio}}));
		await expect(check()).resolves.toEqual({reach: 'failed', lastSeen: null});
		// With Tailscale off here, that is why.
		setTailscale(null);
		await expect(check()).resolves.toEqual({reach: 'tailscale-off', lastSeen: null});
	});

	it('finds one paired by its Tailscale IP once Tailscale lists it by its name', async () => {
		// Paired while the tailnet had no MagicDNS, it is recorded under the IP pairing connected to.
		const ip = '192.0.2.10';
		setTailscale(tailscaleStatus({CurrentTailnet: {MagicDNSEnabled: false}}));
		setDevice(ip);
		const pairing = await pair(ip, PASSWORD, USER, 'n10');
		if (pairing.outcome === 'failed') throw new Error(`Pairing failed: ${pairing.problem}`);
		expect(pairing.device.address).toBe(ip);
		// MagicDNS on since: Tailscale lists it offline under its name, with when it last saw it.
		const studio = {...peer('studio', ip, 'macOS', false), LastSeen: '2026-12-08T10:21:41.1Z'};
		setTailscale(tailscaleStatus({Peer: {a: studio}}));
		setDevice(ip, {offline: true});
		await expect(call(SOLOCREW_CHANNELS.checkDevice, pairing.device.id)).resolves.toEqual({
			reach: 'offline',
			lastSeen: '2026-12-08T10:21:41.100Z',
		});
	});

	it('removes exactly its own line from the device, then its key, host key and record', async () => {
		const device = await paired();
		const ours = readFileSync(authorizedKeysOf(STUDIO), 'utf8').trim();
		const others = [
			OTHER_KEY,
			`from="192.0.2.1" ${ours}`,
			`${ours} and more`,
			`# ${ours}`,
			ours.replace('solocrew@', 'someone@'),
			// A NUL byte makes grep take the file for binary unless told otherwise.
			'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAA a comment with \0 in it',
		];
		writeFileSync(authorizedKeysOf(STUDIO), `${others[0]}\n${ours}\n${others.slice(1).join('\n')}`);
		await expect(call(SOLOCREW_CHANNELS.removeDevice, device.id)).resolves.toEqual({devices: [], keyLeft: null});
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(`${others.join('\n')}\n`);
		expect(existsSync(path.dirname(deviceKey(paths, device.id)))).toBe(false);
		expect(readFileSync(path.join(paths.home, 'ssh', 'known_hosts'), 'utf8')).not.toContain(STUDIO);
		expect(await devices()).toEqual([]);
		// Pairing it again works, with a new key.
		expect((await paired()).id).not.toBe(device.id);
	});

	it('doesn’t take an ssh that ended well for a script that ran', async () => {
		const device = await paired();
		const line = readFileSync(authorizedKeysOf(STUDIO), 'utf8');
		// The account's logins now run another command, which ends with 0 and never runs ours.
		setDevice(STUDIO, {forcedCommand: true});
		await expect(call(SOLOCREW_CHANNELS.removeDevice, device.id)).resolves.toMatchObject({
			devices: [],
			keyLeft: {problem: 'failed', reason: expect.stringContaining('another command')},
		});
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(line);
		expect(existsSync(path.dirname(deviceKey(paths, device.id)))).toBe(false);
		// Pairing there says so too, keeps nothing, and can't say the line didn't go on.
		await expect(pair(STUDIO)).resolves.toMatchObject({
			outcome: 'failed',
			problem: 'failed',
			keyLeft: {problem: 'failed', reason: expect.stringContaining('another command')},
		});
		expect(await devices()).toEqual([]);
	});

	it('removing a device it can’t reach still deletes its key and record', async () => {
		const device = await paired();
		const line = readFileSync(authorizedKeysOf(STUDIO), 'utf8');
		setDevice(STUDIO, {offline: true});
		await expect(call(SOLOCREW_CHANNELS.removeDevice, device.id)).resolves.toEqual({
			devices: [],
			keyLeft: {problem: 'offline', reason: `ssh: connect to host ${STUDIO} port 22: Operation timed out`},
		});
		expect(existsSync(path.dirname(deviceKey(paths, device.id)))).toBe(false);
		expect(await devices()).toEqual([]);
		// The device still lists it, but nothing on this Mac can sign in with it any more.
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(line);
		expect(fake.logs.join('\n')).toContain('"problem":"offline"');
	});

	it('says why the line stayed when the device answers but can’t take it off, and still forgets it', async () => {
		const device = await paired();
		const line = readFileSync(authorizedKeysOf(STUDIO), 'utf8');
		// No new file can be made in ~/.ssh, so the one without our line can't be written beside it.
		const folder = path.dirname(authorizedKeysOf(STUDIO));
		chmodSync(folder, 0o500);
		const removal = await call(SOLOCREW_CHANNELS.removeDevice, device.id).finally(() => chmodSync(folder, 0o700));
		expect(removal).toEqual({
			devices: [],
			keyLeft: {problem: 'failed', reason: expect.stringMatching(/authorized_keys\.\w+: Permission denied$/)},
		});
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(line);
		expect(existsSync(path.dirname(deviceKey(paths, device.id)))).toBe(false);
		expect(await devices()).toEqual([]);
	});

	it('says the line stayed when this Mac no longer has the key’s public half, and signs in nowhere', async () => {
		const device = await paired();
		const line = readFileSync(authorizedKeysOf(STUDIO), 'utf8');
		rmSync(`${deviceKey(paths, device.id)}.pub`);
		const logins = calls('ssh').length;
		await expect(call(SOLOCREW_CHANNELS.removeDevice, device.id)).resolves.toEqual({
			devices: [],
			keyLeft: {problem: 'failed', reason: 'This Mac no longer has the key’s public half'},
		});
		expect(calls('ssh')).toHaveLength(logins);
		expect(readFileSync(authorizedKeysOf(STUDIO), 'utf8')).toBe(line);
		expect(existsSync(path.dirname(deviceKey(paths, device.id)))).toBe(false);
		expect(await devices()).toEqual([]);
	});

	it('keeps one record per address in config.json, and keeps the devices when settings save', async () => {
		const device = await paired();
		const copy = {...device, id: randomUUID()};
		const config = await readSoloCrewConfig(paths);
		await writeSoloCrewConfig(paths, {...config, devices: [device, copy, {...device, address: 'bad address'}]});
		expect(await devices()).toEqual([device]);
		const added = path.join(root, 'another-config');
		mkdirSync(added, {recursive: true});
		vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({canceled: false, filePaths: [added]});
		const state = (await call(SOLOCREW_CHANNELS.addClaudeConfig)) as SoloCrewState;
		expect(state.claudeConfigs).toContain(added);
		expect(await devices()).toEqual([device]);
	});
});

describe.skipIf(!DEVICE_SCRIPTS)('commands run on a device', () => {
	it('are fixed scripts with the key line as one quoted word', () => {
		const key = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		for (const command of [addKeyCommand(key), removeKeyCommand(key)]) {
			const script = /^\/usr\/bin\/env -i HOME="\$HOME" \/bin\/sh -c '([^']*)' solocrew '([^']*)' '([^']*)'$/.exec(
				command,
			);
			expect(script?.[3]).toBe(key);
			expect(script?.[1]).not.toMatch(/[\\!\n]/);
			expect(script?.[2]).not.toMatch(/[\\!\n]/);
		}
		for (const bad of [`${key}'; rm -rf ~; '`, `${key} $(id)`, `ssh-rsa ${keyBlob()} solocrew@x`, `${key}\n`]) {
			expect(() => addKeyCommand(bad)).toThrow('Not a SoloCrew public key');
		}
	});

	it('add one line and remove only it, whatever the account’s login shell is', () => {
		const shells = ['/bin/sh', '/bin/bash', '/bin/zsh', '/bin/dash', '/bin/ksh', '/bin/csh', '/bin/tcsh']
			.concat(['/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'])
			.filter((shell) => existsSync(shell));
		const key = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		for (const shell of shells) {
			const home = mkdtempSync(path.join(root, 'shell-'));
			const file = path.join(home, '.ssh', 'authorized_keys');
			// sshd starts the session in the real home folder, so the scripts mustn't use the current one.
			const run = (command: string) =>
				execFileSync(shell, ['-c', command], {cwd: root, env: {HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'}});
			run(addKeyCommand(key));
			run(addKeyCommand(key));
			expect(readFileSync(file, 'utf8'), shell).toBe(`${key}\n`);
			expect(statSync(path.dirname(file)).mode & 0o777, shell).toBe(0o700);
			expect(statSync(file).mode & 0o777, shell).toBe(0o600);
			writeFileSync(file, `${OTHER_KEY}\n${key}\n${key} copied\n`);
			run(removeKeyCommand(key));
			expect(readFileSync(file, 'utf8'), shell).toBe(`${OTHER_KEY}\n${key} copied\n`);
		}
	});

	it('keep the other lines whatever the account’s shell files export, and fail on a file grep can’t read', () => {
		const key = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		const home = mkdtempSync(path.join(root, 'grep-'));
		const file = path.join(home, '.ssh', 'authorized_keys');
		// Its shell files can export either, and macOS grep reads the one, /bin/sh (bash) takes in the
		// other: -n would number the lines kept.
		const exported = {GREP_OPTIONS: '-n', 'BASH_FUNC_grep%%': '() { command grep -n "$@"; }'};
		const run = (command: string) =>
			execFileSync('/bin/sh', ['-c', command], {
				cwd: root,
				env: {HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...exported},
			});
		run(addKeyCommand(key));
		run(addKeyCommand(key));
		expect(readFileSync(file, 'utf8')).toBe(`${key}\n`);
		writeFileSync(file, `${OTHER_KEY}\n${key}\n`);
		run(removeKeyCommand(key));
		expect(readFileSync(file, 'utf8')).toBe(`${OTHER_KEY}\n`);
		// A file grep can't read isn't one without our line: the removal fails and leaves it alone.
		writeFileSync(file, `${OTHER_KEY}\n${key}\n`);
		chmodSync(file, 0o000);
		try {
			expect(() => run(removeKeyCommand(key))).toThrow();
		} finally {
			chmodSync(file, 0o600);
		}
		expect(readFileSync(file, 'utf8')).toBe(`${OTHER_KEY}\n${key}\n`);
		// Nor is one it can write but not read: the add fails rather than append blind.
		const other = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		chmodSync(file, 0o200);
		try {
			expect(() => run(addKeyCommand(other))).toThrow();
		} finally {
			chmodSync(file, 0o600);
		}
		expect(readFileSync(file, 'utf8')).toBe(`${OTHER_KEY}\n${key}\n`);
	});

	it('keep a linked authorized_keys a link, replacing the file it points to', () => {
		const key = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		const home = mkdtempSync(path.join(root, 'linked-'));
		const target = path.join(home, 'keys', 'authorized_keys');
		const file = path.join(home, '.ssh', 'authorized_keys');
		mkdirSync(path.dirname(target));
		mkdirSync(path.dirname(file), {mode: 0o700});
		const run = (command: string) =>
			execFileSync('/bin/sh', ['-c', command], {env: {HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'}});
		for (const link of [target, '../keys/authorized_keys']) {
			rmSync(file, {force: true});
			symlinkSync(link, file);
			writeFileSync(target, `${OTHER_KEY}\n`);
			chmodSync(target, 0o644);
			run(addKeyCommand(key));
			expect(readFileSync(target, 'utf8'), link).toBe(`${OTHER_KEY}\n${key}\n`);
			run(removeKeyCommand(key));
			// Still the same link, to a file that lost only our line and is the owner's only now.
			expect(readlinkSync(file), link).toBe(link);
			expect(readFileSync(target, 'utf8'), link).toBe(`${OTHER_KEY}\n`);
			expect(statSync(target).mode & 0o777, link).toBe(0o600);
			// No copy left beside either, and the lock file, which stays, is the owner's only.
			expect(readdirSync(path.dirname(file)).sort(), link).toEqual(['.solocrew-lock', 'authorized_keys']);
			expect(readdirSync(path.dirname(target)), link).toEqual(['authorized_keys']);
			expect(statSync(path.join(home, '.ssh', '.solocrew-lock')).mode & 0o777, link).toBe(0o600);
		}
		// A link to a file that can't be reached isn't a file without our line: the removal fails.
		chmodSync(path.dirname(target), 0o000);
		try {
			expect(() => run(removeKeyCommand(key))).toThrow();
		} finally {
			chmodSync(path.dirname(target), 0o700);
		}
		// Nor is a link to nothing one to make: the add fails, and makes no file where it points.
		rmSync(target);
		expect(() => run(addKeyCommand(key))).toThrow();
		expect(existsSync(target)).toBe(false);
	});

	it('wait while another Mac edits the file, and not for a lock file left behind', async () => {
		const home = mkdtempSync(path.join(root, 'locked-'));
		const file = path.join(home, '.ssh', 'authorized_keys');
		const lock = path.join(home, '.ssh', '.solocrew-lock');
		mkdirSync(path.dirname(file), {mode: 0o700});
		const env = {HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'};
		const key = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		const order: Array<string> = [];
		// The other edit holds the lock for a second.
		const other = spawn('/usr/bin/lockf', ['-k', lock, '/bin/sh', '-c', 'echo held; sleep 1'], {
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		other.once('exit', () => order.push('other'));
		await new Promise<void>((resolve) => other.stdout?.once('data', () => resolve()));
		const ours = spawn('/bin/sh', ['-c', addKeyCommand(key)], {env, stdio: 'ignore'});
		const ourCode = new Promise<number | null>((resolve) =>
			ours.once('exit', (code) => {
				order.push('ours');
				resolve(code);
			}),
		);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(existsSync(file) ? readFileSync(file, 'utf8') : '').not.toContain(key);
		expect(await ourCode).toBe(0);
		expect(order).toEqual(['other', 'ours']);
		expect(readFileSync(file, 'utf8')).toBe(`${key}\n`);
		// The lock file stays; nobody holding it, it holds nothing up.
		execFileSync('/bin/sh', ['-c', removeKeyCommand(key)], {env, timeout: 5_000});
		expect(readFileSync(file, 'utf8')).toBe('');
	});

	it('take a line off only once an add still running is done', async () => {
		const home = mkdtempSync(path.join(root, 'racing-'));
		const file = path.join(home, '.ssh', 'authorized_keys');
		mkdirSync(path.dirname(file), {mode: 0o700});
		const key = `ssh-ed25519 ${keyBlob()} solocrew@this-mac.local`;
		// An add whose connection dropped holds the lock, and appends its line a second later.
		const lock = path.join(home, '.ssh', '.solocrew-lock');
		const add = spawn('/usr/bin/lockf', ['-k', lock, '/bin/sh', '-c', 'echo held; sleep 1; echo "$K" >> "$F"'], {
			env: {K: key, F: file},
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		const added = new Promise((resolve) => add.once('exit', resolve));
		await new Promise<void>((resolve) => add.stdout?.once('data', () => resolve()));
		const env = {HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'};
		execFileSync('/bin/sh', ['-c', removeKeyCommand(key)], {env, timeout: 5_000});
		await added;
		expect(readFileSync(file, 'utf8')).toBe('');
	});

	it('refuses an ssh folder whose path ssh would split or expand', () => {
		const target = {address: STUDIO, user: USER};
		expect(() =>
			sshArgs(soloCrewPaths({SOLOCREW_HOME: '/Users/some one/.solocrew'}), target, {key: '/k'}, 'true'),
		).toThrow('SOLOCREW_HOME');
		expect(() => sshArgs(soloCrewPaths({SOLOCREW_HOME: '/tmp/100%'}), target, {key: '/k'}, 'true')).toThrow(
			'SOLOCREW_HOME',
		);
	});
});

/** A free port on 127.0.0.1, for a moment. */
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

const SSHD = '/usr/sbin/sshd';

// The key-only path for real: OpenSSH's ssh against an sshd this test starts as the current user on
// 127.0.0.1, with its own host key, authorized_keys and HOME, so the scripts never see the real ~/.ssh.
// Going out of an interface takes the Mac's /usr/bin/nc too.
describe.skipIf(!DEVICE_SCRIPTS || !existsSync(SSHD) || !existsSync('/usr/bin/nc'))('against a throwaway sshd', () => {
	const scratch = path.join(root, 'sshd');
	const home = path.join(scratch, 'home');
	const authorized = path.join(home, '.ssh', 'authorized_keys');
	let sshd: ChildProcess | null = null;
	let tools: DeviceTools;
	let device: SoloCrewDeviceRecord;
	let ownPaths: SoloCrewPaths;

	beforeAll(async () => {
		mkdirSync(path.join(home, '.ssh'), {recursive: true, mode: 0o700});
		const hostKey = path.join(scratch, 'host_key');
		execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'throwaway', '-f', hostKey]);
		const port = await freePort();
		const config = path.join(scratch, 'sshd_config');
		writeFileSync(
			config,
			[
				`Port ${port}`,
				'ListenAddress 127.0.0.1',
				`HostKey ${hostKey}`,
				`AuthorizedKeysFile ${authorized}`,
				// Sessions get the scratch home, where the scripts work, whatever the account's real one is.
				`SetEnv HOME=${home}`,
				'PidFile none',
				// sshd would run ~/.ssh/rc from the account's real home folder.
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
		// ssh with the port this sshd listens on; the arguments of the last run are kept to check.
		const ssh = path.join(scratch, 'ssh');
		writeFileSync(ssh, `#!/bin/sh\nprintf '%s\\n' "$@" > '${scratch}/last-args'\nexec /usr/bin/ssh -p ${port} "$@"\n`);
		chmodSync(ssh, 0o755);
		// The sshd answers every login, so Tailscale is never asked why it didn't.
		tools = {ssh, sshKeygen: '/usr/bin/ssh-keygen', tailscale: async () => fake.tailscale};
		ownPaths = soloCrewPaths({SOLOCREW_HOME: path.join(scratch, 'solocrew')});
		const id = randomUUID();
		const publicKey = await makeDeviceKey(tools, ownPaths, id);
		// What pairing's password login would have left: our line on the device, its host key here.
		writeFileSync(authorized, `${OTHER_KEY}\n${publicKey}\n`);
		const hostBlob = readFileSync(`${hostKey}.pub`, 'utf8').split(' ')[1];
		// Kept under the address, as HostKeyAlias says, whatever the port.
		writeFileSync(path.join(ownPaths.home, 'ssh', 'known_hosts'), `127.0.0.1 ssh-ed25519 ${hostBlob}\n`);
		const user = os.userInfo().username;
		device = {id, name: 'throwaway', address: '127.0.0.1', user, hostKey: fingerprint(hostBlob), pairedAt: ''};
		// Before any script runs: sessions really get the scratch home.
		const args = sshArgs(ownPaths, device, {key: deviceKey(ownPaths, id)}, 'printf %s "$HOME"');
		expect(execFileSync(ssh, args, {encoding: 'utf8'})).toBe(home);
	}, 30_000);

	afterAll(() => {
		sshd?.kill();
	});

	it('goes out of the given interface and from the given address only, and never tries another key', async () => {
		const key = deviceKey(ownPaths, device.id);
		// onDevice looks the interface up right before it runs ssh: here it finds `ownIp` on `via`.
		const through = async (via: string, ownIp: string) => {
			const own = {
				address: ownIp,
				netmask: '255.0.0.0',
				family: 'IPv4',
				mac: '00:00:00:00:00:00',
				internal: true,
				cidr: null,
			} as const;
			const interfaces = vi.spyOn(os, 'networkInterfaces').mockReturnValue({[via]: [own]});
			try {
				return await onDevice(tools, ownPaths, {...device, tailnet: {ip: '127.0.0.1', ownIp}}, {key}, 'true');
			} finally {
				interfaces.mockRestore();
			}
		};
		const proxy = () =>
			readFileSync(path.join(scratch, 'last-args'), 'utf8')
				.split('\n')
				.find((arg) => arg.startsWith('ProxyCommand='));
		// The real ssh through the real nc, bound to the loopback interface and its address.
		// `true` prints nothing, so it isn't `done`, which only the scripts say.
		await expect(through('lo0', '127.0.0.1')).resolves.toEqual({problem: null, reason: null, done: false});
		expect(proxy()).toBe(
			'ProxyCommand=/usr/bin/env -u SOLOCREW_SSH_PASSWORD /usr/bin/nc -v -b lo0 -s 127.0.0.1 -G 5 %h %p',
		);
		// An interface that isn't there, as when Tailscale is down: nothing is sent.
		await expect(through('utun999', '127.0.0.1')).resolves.toMatchObject({problem: 'offline'});
		// An address this Mac doesn't have, as when Tailscale is down and another tunnel took its
		// interface's name: nc can't send from it, so nothing is sent.
		await expect(through('lo0', '192.0.2.1')).resolves.toMatchObject({problem: 'offline'});
		expect(proxy()).toBe(
			'ProxyCommand=/usr/bin/env -u SOLOCREW_SSH_PASSWORD /usr/bin/nc -v -b lo0 -s 192.0.2.1 -G 5 %h %p',
		);
		// ssh -G only prints its settings: with the key file missing, it still offers that file alone.
		const missing = path.join(scratch, 'missing', 'id_ed25519');
		const settings = execFileSync('/usr/bin/ssh', ['-G', ...sshArgs(ownPaths, device, {key: missing}, 'true')], {
			encoding: 'utf8',
		});
		expect(settings.split('\n').filter((line) => line.startsWith('identityfile '))).toEqual([
			`identityfile ${missing}`,
		]);
	});

	it('reaches it with the key alone, adds its line once and removes only that line', async () => {
		const key = deviceKey(ownPaths, device.id);
		expect(statSync(path.dirname(key)).mode & 0o777).toBe(0o700);
		expect(statSync(key).mode & 0o777).toBe(0o600);
		await expect(reachDevice(tools, ownPaths, device)).resolves.toEqual({reach: 'reachable', lastSeen: null});
		const lastArgs = readFileSync(path.join(scratch, 'last-args'), 'utf8').split('\n');
		for (const expected of [
			'BatchMode=yes',
			'IdentitiesOnly=yes',
			'StrictHostKeyChecking=yes',
			`IdentityFile=${key}`,
		]) {
			expect(lastArgs).toContain(expected);
		}
		expect(lastArgs).toContain(`UserKnownHostsFile=${path.join(ownPaths.home, 'ssh', 'known_hosts')}`);
		const publicKey = readFileSync(`${key}.pub`, 'utf8').trim();
		for (let time = 0; time < 2; time += 1) {
			await expect(onDevice(tools, ownPaths, device, {key}, addKeyCommand(publicKey))).resolves.toEqual({
				problem: null,
				reason: null,
				done: true,
			});
		}
		expect(readFileSync(authorized, 'utf8')).toBe(`${OTHER_KEY}\n${publicKey}\n`);
		// Without its line there, the key is turned away.
		writeFileSync(authorized, `${OTHER_KEY}\n`);
		await expect(reachDevice(tools, ownPaths, device)).resolves.toEqual({reach: 'denied', lastSeen: null});
		writeFileSync(authorized, `${OTHER_KEY}\n${publicKey}\n`);
		// A host key that changed is refused.
		const knownHosts = path.join(ownPaths.home, 'ssh', 'known_hosts');
		const known = readFileSync(knownHosts, 'utf8');
		writeFileSync(knownHosts, known.replace(/ssh-ed25519 \S+/, `ssh-ed25519 ${keyBlob()}`));
		await expect(reachDevice(tools, ownPaths, device)).resolves.toEqual({reach: 'host-key-changed', lastSeen: null});
		writeFileSync(knownHosts, known);
		await expect(unpairDevice(tools, ownPaths, device)).resolves.toBeNull();
		expect(readFileSync(authorized, 'utf8')).toBe(`${OTHER_KEY}\n`);
		expect(existsSync(path.dirname(key))).toBe(false);
		expect(readFileSync(knownHosts, 'utf8')).not.toContain('127.0.0.1');
	});
});
