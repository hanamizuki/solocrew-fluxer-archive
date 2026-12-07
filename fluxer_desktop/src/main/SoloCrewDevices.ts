// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: devices, other Macs this one reaches over SSH through Tailscale. Only this Mac runs
// SoloCrew: a device installs nothing and needs only Remote Login on. Pairing makes an ed25519 key
// pair for the device, and one password login, answered through SSH_ASKPASS, adds the public key to
// the device's authorized_keys; every later connection uses only that key and the host key that
// login recorded. The Mac's own OpenSSH runs with argument lists and without any ssh config, and
// what runs on the device is a fixed /bin/sh script whose one value comes as a quoted argument.

import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {createChildLogger} from '@electron/common/Logger';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import {isDeviceAddress, isDeviceUser, isSpriteName, type SoloCrewPaths} from '@electron/main/SoloCrewHome';
import {findOnPath, type RunResult, recentToolchain, run} from '@electron/main/SoloCrewSprite';
import type {
	SoloCrewDeviceReach,
	SoloCrewDeviceRecord,
	SoloCrewDiscovery,
	SoloCrewPairing,
	SoloCrewPairRequest,
	SoloCrewPeer,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

const logger = createChildLogger('SoloCrewDevices');

export interface DeviceTools {
	readonly ssh: string;
	readonly sshKeygen: string;
}

/** The Mac's own OpenSSH, never one found on PATH. */
export const SYSTEM_OPENSSH: DeviceTools = {ssh: '/usr/bin/ssh', sshKeygen: '/usr/bin/ssh-keygen'};

const TAILSCALE_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const KEY_FILE = 'id_ed25519';
const PASSWORD_VARIABLE = 'SOLOCREW_SSH_PASSWORD';
// ssh runs it with its prompt and reads the answer from its output. Only a password prompt gets the
// password, which only the pairing's ssh has in its environment; one asking for a new password
// ("Enter …'s new password:", PAM's "New password:") gets none.
const ASKPASS_SCRIPT = [
	'#!/bin/sh',
	'case "$1" in',
	'*[Nn]ew[[:space:]][Pp]assword:*) exit 1 ;;',
	`*[Pp]assword:*) printf '%s\\n' "$${PASSWORD_VARIABLE}" ;;`,
	'*) exit 1 ;;',
	'esac',
	'',
].join('\n');
// ssh reads what askpass prints into 1,024 bytes, so a longer password would be cut.
const MAX_PASSWORD_BYTES = 1023;
const MAX_REASON_LENGTH = 300;
// Pairing waits longer: macOS checks a password through PAM, which can take a few seconds.
const LOGINS = {
	password: {connectSeconds: 10, timeoutMs: 60_000},
	key: {connectSeconds: 5, timeoutMs: 20_000},
} as const;
// The line ssh-keygen made for a device: nothing in it a shell reads, so one pair of single quotes
// holds it in any login shell.
const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2} solocrew@[A-Za-z0-9.-]+$/;
// ssh splits these paths at spaces and expands % and ${…} in them; ~/.solocrew has none of them.
const SSH_UNSAFE_PATH = /[\s"'\\%$]/;

// Run by /bin/sh on the device with our key line as $1. Each is one line without a ' or a \ (nor a
// ! for csh), so it stays one quoted word whatever the account's login shell is. Paths start at
// $HOME, never at the folder the session starts in.
const ADD_KEY_SCRIPT = [
	'f="$HOME/.ssh/authorized_keys"',
	'[ -d "$HOME/.ssh" ] || mkdir -m 700 "$HOME/.ssh" || exit 1',
	'[ -e "$f" ] || (umask 077 && : > "$f") || exit 1',
	'grep -qxF -e "$1" "$f" && exit 0',
	// A last line without its newline would run into ours.
	'if [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ]; then echo >> "$f" || exit 1; fi',
	'echo "$1" >> "$f"',
].join('; ');
// The file without our line is written beside it and moved over it, so a failure halfway never
// leaves a cut file. It is 0600 afterwards, and a link there becomes a file of its own.
const REMOVE_KEY_SCRIPT = [
	'f="$HOME/.ssh/authorized_keys"',
	'[ -f "$f" ] && grep -qxF -e "$1" "$f" || exit 0',
	't=$(mktemp "$f.XXXXXX") || exit 1',
	'grep -vxF -e "$1" "$f" > "$t"; [ $? -le 1 ] && mv -f "$t" "$f" || { rm -f "$t"; exit 1; }',
].join('; ');

/** What the device's login shell runs: /bin/sh with `script` and the key line as $1, each one quoted word. */
function deviceCommand(script: string, publicKey: string): string {
	if (!PUBLIC_KEY.test(publicKey)) throw new Error('Not a SoloCrew public key');
	return `/bin/sh -c '${script}' solocrew '${publicKey}'`;
}

/** Adds the key line to the device's authorized_keys unless it is there, making ~/.ssh 0700 and the file 0600 when missing. */
export function addKeyCommand(publicKey: string): string {
	return deviceCommand(ADD_KEY_SCRIPT, publicKey);
}

/** Removes exactly the key line from the device's authorized_keys. */
export function removeKeyCommand(publicKey: string): string {
	return deviceCommand(REMOVE_KEY_SCRIPT, publicKey);
}

function sshFolder(paths: SoloCrewPaths): string {
	return path.join(paths.home, 'ssh');
}

/** The device's own key pair: ssh/<id>/id_ed25519 and its .pub. */
export function deviceKey(paths: SoloCrewPaths, id: string): string {
	return path.join(sshFolder(paths), id, KEY_FILE);
}

function knownHostsFile(paths: SoloCrewPaths): string {
	return path.join(sshFolder(paths), 'known_hosts');
}

export type DeviceLogin = {readonly password: string} | {readonly key: string};

/** Whom to sign in as, and where. With `ip`, ssh connects there, the host key still kept under the address. */
export interface DeviceTarget extends Pick<SoloCrewDeviceRecord, 'address' | 'user'> {
	readonly ip?: string;
}

/**
 * ssh's arguments: no ssh config file, the user's or the system's (no ProxyCommand, shared
 * connection or settings for other hosts), our known_hosts only, and no agent, which could offer
 * other keys or ask the user to approve each use.
 */
export function sshArgs(
	paths: SoloCrewPaths,
	target: DeviceTarget,
	login: DeviceLogin,
	command: string,
): Array<string> {
	if (SSH_UNSAFE_PATH.test(sshFolder(paths))) throw new Error('SOLOCREW_HOME has a space, a quote, % or $ in it');
	const auth =
		'password' in login
			? [
					// The host key ssh records here is the one every later connection requires.
					...['-o', 'StrictHostKeyChecking=accept-new', '-o', 'PubkeyAuthentication=no'],
					...['-o', 'PreferredAuthentications=keyboard-interactive,password', '-o', 'NumberOfPasswordPrompts=1'],
					...['-o', `ConnectTimeout=${LOGINS.password.connectSeconds}`],
				]
			: [
					...['-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-i', login.key],
					...['-o', `ConnectTimeout=${LOGINS.key.connectSeconds}`],
				];
	return [
		...['-F', '/dev/null', '-o', `UserKnownHostsFile=${knownHostsFile(paths)}`, '-o', 'GlobalKnownHostsFile=/dev/null'],
		...['-o', `HostKeyAlias=${target.address}`, '-o', 'IdentityAgent=none', '-o', 'LogLevel=ERROR', ...auth],
		...['-l', target.user, '--', target.ip ?? target.address, command],
	];
}

type SshProblem = Exclude<SoloCrewDeviceReach, 'reachable'>;

/** Why ssh failed, from what it said on its way out; null when it ran the command and that worked. */
export function sshProblem(result: RunResult): SshProblem | null {
	if (result.code === 0) return null;
	// Killed by the timeout: no answer in time.
	if (result.code === null) return 'offline';
	// ssh exits with 255 for its own errors; any other code is the command's, whatever it said.
	if (result.code !== 255) return 'failed';
	const said = result.stderr;
	if (said.includes('Connection refused')) return 'remote-login-off';
	if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/.test(said)) return 'host-key-changed';
	if (said.includes('Permission denied')) return 'denied';
	if (/timed out|No route to host|Could not resolve hostname|Network is unreachable|Host is down/.test(said)) {
		return 'offline';
	}
	return 'failed';
}

interface DeviceRun {
	readonly problem: SshProblem | null;
	/** ssh's or the script's last line on stderr, when it failed. */
	readonly reason: string | null;
}

/** Runs `command` on the device; with a password, ssh gets it from our askpass and nowhere else. */
export async function onDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	target: DeviceTarget,
	login: DeviceLogin,
	command: string,
): Promise<DeviceRun> {
	const env: NodeJS.ProcessEnv = {...process.env};
	for (const name of ['SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE', PASSWORD_VARIABLE]) delete env[name];
	if ('password' in login) {
		const askpass = path.join(sshFolder(paths), 'askpass');
		await writeFileAtomically(askpass, ASKPASS_SCRIPT, 0o700);
		Object.assign(env, {SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', [PASSWORD_VARIABLE]: login.password});
	}
	const timeout = 'password' in login ? LOGINS.password.timeoutMs : LOGINS.key.timeoutMs;
	const result = await run(tools.ssh, sshArgs(paths, target, login, command), env, timeout);
	const problem = sshProblem(result);
	const said = result.stderr.trim().split('\n').at(-1)?.trim();
	return {problem, reason: problem === null || !said ? null : said.slice(0, MAX_REASON_LENGTH)};
}

// Names SoloCrew and this Mac in the device's authorized_keys.
function keyComment(hostname: string = os.hostname()): string {
	return `solocrew@${hostname.replace(/[^A-Za-z0-9.-]+/g, '-').slice(0, 64) || 'mac'}`;
}

/** Makes the device's key pair in ssh/<id>/, a folder for the owner only, and returns its public line. */
export async function makeDeviceKey(tools: DeviceTools, paths: SoloCrewPaths, id: string): Promise<string> {
	const key = deviceKey(paths, id);
	await fs.mkdir(path.dirname(key), {recursive: true, mode: 0o700});
	// ssh-keygen writes the private key 0600 itself.
	const made = await run(
		tools.sshKeygen,
		['-q', '-t', 'ed25519', '-N', '', '-C', keyComment(), '-f', key],
		process.env,
		30_000,
	);
	const publicKey = made.code === 0 ? await fs.readFile(`${key}.pub`, 'utf8').then((text) => text.trim()) : '';
	if (!PUBLIC_KEY.test(publicKey)) throw new Error('ssh-keygen couldn’t make a key for the device');
	return publicKey;
}

async function knownHostLines(paths: SoloCrewPaths): Promise<Array<string>> {
	return (await fs.readFile(knownHostsFile(paths), 'utf8').catch(() => '')).split('\n');
}

// A line as ssh writes it without a config: the address (our HostKeyAlias), the key type and the key.
function namesHost(line: string, address: string): boolean {
	return line.split(/\s/)[0]?.split(',').includes(address) ?? false;
}

/** The fingerprint of the host key known for `address`, as `ssh-keygen -l` prints it. */
export async function hostKeyFingerprint(paths: SoloCrewPaths, address: string): Promise<string | null> {
	const key = (await knownHostLines(paths))
		.find((line) => namesHost(line, address))
		?.trim()
		.split(/\s+/)[2];
	if (key === undefined) return null;
	return `SHA256:${createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '')}`;
}

async function forgetHostKey(paths: SoloCrewPaths, address: string): Promise<void> {
	const lines = await knownHostLines(paths);
	const kept = lines.filter((line) => !namesHost(line, address));
	if (kept.length < lines.length) await writeFileAtomically(knownHostsFile(paths), kept.join('\n'), 0o600);
}

/** Deletes the device's key pair; this Mac can't sign in there again, whatever the device still lists. */
export async function deleteDeviceKey(paths: SoloCrewPaths, id: string): Promise<void> {
	await fs.rm(path.dirname(deviceKey(paths, id)), {recursive: true, force: true});
}

async function pairWithNewKey(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	id: string,
	peer: TailscalePeer,
	user: string,
	password: string,
): Promise<SoloCrewPairing> {
	const publicKey = await makeDeviceKey(tools, paths, id);
	// A host key known for an address no device has is from a pairing that didn't finish or a device
	// removed since: the first login records the device's own.
	await forgetHostKey(paths, peer.address);
	// The password goes over Tailscale to the peer's own IP, so the host key it trusts never comes
	// from a DNS answer. Later logins use the address, and a spoofed answer fails on that key.
	const overTailscale = {address: peer.address, user, ip: peer.ip};
	const added = await onDevice(tools, paths, overTailscale, {password}, addKeyCommand(publicKey));
	if (added.problem !== null) return {outcome: 'failed', problem: added.problem, reason: added.reason};
	const checked = await onDevice(tools, paths, {address: peer.address, user}, {key: deviceKey(paths, id)}, 'true');
	if (checked.problem !== null) {
		// It took the password but not the key (its home folder writable by others, say): the line
		// comes off again while the password is at hand.
		await onDevice(tools, paths, overTailscale, {password}, removeKeyCommand(publicKey));
		const problem = checked.problem === 'denied' ? 'key-refused' : checked.problem;
		return {outcome: 'failed', problem, reason: checked.reason};
	}
	const hostKey = await hostKeyFingerprint(paths, peer.address);
	if (hostKey === null) return {outcome: 'failed', problem: 'failed', reason: 'ssh recorded no host key'};
	const pairedAt = new Date().toISOString();
	return {outcome: 'paired', device: {id, name: peer.name, address: peer.address, user, hostKey, pairedAt}};
}

/**
 * Pairs a Mac no device has the address of: a new key pair, one password login that records the
 * host key and adds the public key, then a login with the key alone to be sure it works. Whatever
 * fails leaves no key pair behind.
 */
export async function pairDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	peer: TailscalePeer,
	user: string,
	password: string,
): Promise<SoloCrewPairing> {
	const id = randomUUID();
	const pairing = await pairWithNewKey(tools, paths, id, peer, user, password).catch(
		(error: unknown): SoloCrewPairing => {
			const reason = error instanceof Error ? error.message : String(error);
			return {outcome: 'failed', problem: 'failed', reason: reason.slice(0, MAX_REASON_LENGTH)};
		},
	);
	if (pairing.outcome === 'failed') {
		logger.info('Pairing a device failed', {problem: pairing.problem});
		await deleteDeviceKey(paths, id);
	}
	return pairing;
}

/** Whether the device takes this Mac's key now. */
export async function reachDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
): Promise<SoloCrewDeviceReach> {
	return (await onDevice(tools, paths, device, {key: deviceKey(paths, device.id)}, 'true')).problem ?? 'reachable';
}

/**
 * Takes this Mac's key line off the device when it answers, then deletes the key pair and the host
 * key known for it. Whether the line came off or not, the device no longer lets this Mac in.
 */
export async function unpairDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
): Promise<void> {
	const key = deviceKey(paths, device.id);
	const publicKey = await fs.readFile(`${key}.pub`, 'utf8').then(
		(text) => text.trim(),
		() => '',
	);
	if (PUBLIC_KEY.test(publicKey)) {
		// Whatever keeps the line there (ssh refusing a SOLOCREW_HOME it would misread, say), the
		// device is still forgotten.
		const {problem} = await onDevice(tools, paths, device, {key}, removeKeyCommand(publicKey)).catch(
			() => ({problem: 'failed'}) as const,
		);
		if (problem !== null) logger.info('Removed a device without taking its key off it', {problem});
	}
	await deleteDeviceKey(paths, device.id);
	await forgetHostKey(paths, device.address);
}

/** Tailscale's CLI on the login shell's PATH, then the one in Tailscale's app: each that is there. */
export async function tailscaleClis(searchPath?: string): Promise<Array<string>> {
	const onPath = await findOnPath('tailscale', searchPath ?? (await recentToolchain()).path);
	const inApp = await findOnPath(path.basename(TAILSCALE_APP_CLI), path.dirname(TAILSCALE_APP_CLI));
	return [...new Set([onPath, inApp])].filter((cli): cli is string => cli !== null);
}

/** A Mac on the tailnet, with the Tailscale IP pairing connects to. */
export interface TailscalePeer extends SoloCrewPeer {
	readonly ip: string;
}

/**
 * The Macs in `tailscale status --json`, or null unless Tailscale is connected. A peer's address is
 * its MagicDNS name while the tailnet has MagicDNS, else its Tailscale IP, IPv4 first; its name is
 * the machine name Tailscale shows, the first part of its DNS name. Another user's Mac that this
 * one is shared with is left out, as `tailscale status` hides it.
 */
export function readTailscalePeers(
	status: unknown,
	devices: ReadonlyArray<SoloCrewDeviceRecord>,
): Array<TailscalePeer> | null {
	if (!isRecord(status) || status.BackendState !== 'Running') return null;
	const magicDns = isRecord(status.CurrentTailnet) && status.CurrentTailnet.MagicDNSEnabled === true;
	const peers: Array<TailscalePeer> = [];
	for (const peer of Object.values(isRecord(status.Peer) ? status.Peer : {})) {
		if (!isRecord(peer) || peer.OS !== 'macOS' || peer.ShareeNode === true) continue;
		const dnsName = typeof peer.DNSName === 'string' ? peer.DNSName.replace(/\.$/, '') : '';
		const ips = (Array.isArray(peer.TailscaleIPs) ? peer.TailscaleIPs : []).filter(
			(ip): ip is string => typeof ip === 'string' && net.isIP(ip) !== 0,
		);
		const ip = ips.find((candidate) => net.isIPv4(candidate)) ?? ips[0];
		if (ip === undefined) continue;
		const hasDnsName = isDeviceAddress(dnsName) && net.isIP(dnsName) === 0;
		const address = magicDns && hasDnsName ? dnsName : ip;
		const hostName = isSpriteName(peer.HostName) ? peer.HostName : address;
		const name = hasDnsName ? dnsName.split('.')[0] : hostName;
		const paired = devices.some((device) => device.address === address);
		peers.push({name, address, ip, online: peer.Online === true, paired});
	}
	return peers.sort((a, b) => a.name.localeCompare(b.name));
}

/** This Mac's tailnet as Tailscale's CLI sees it, trying each CLI until one is connected. */
export async function discoverDevices(
	clis: ReadonlyArray<string>,
	devices: ReadonlyArray<SoloCrewDeviceRecord>,
): Promise<Omit<SoloCrewDiscovery, 'peers'> & {readonly peers: ReadonlyArray<TailscalePeer>}> {
	const account = os.userInfo().username;
	const user = isDeviceUser(account) ? account : '';
	if (clis.length === 0) return {tailscale: 'missing', peers: [], user};
	// The CLI inside Tailscale's app opens the app instead unless it looks run from a terminal, which
	// an app opened from Finder doesn't.
	const env = {...process.env, TAILSCALE_BE_CLI: '1'};
	for (const cli of clis) {
		const result = await run(cli, ['status', '--json'], env, 15_000);
		let status: unknown = null;
		try {
			status = JSON.parse(result.stdout);
		} catch {}
		const peers = result.code === 0 ? readTailscalePeers(status, devices) : null;
		if (peers !== null) return {tailscale: 'connected', peers, user};
	}
	return {tailscale: 'off', peers: [], user};
}

/** A pairing request with exactly its three fields. The address is checked against discovery, not here. */
export function readPairRequest(value: unknown): SoloCrewPairRequest | null {
	if (!isRecord(value) || Object.keys(value).sort().join() !== 'address,password,user') return null;
	const {address, user, password} = value;
	// askpass hands ssh one line, and an environment variable can't carry a NUL.
	const isPassword =
		typeof password === 'string' &&
		password !== '' &&
		Buffer.byteLength(password) <= MAX_PASSWORD_BYTES &&
		!/[\0\n\r]/.test(password);
	return typeof address === 'string' && isDeviceUser(user) && isPassword ? {address, user, password} : null;
}
