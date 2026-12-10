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
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {readExactPlainRecord} from '@electron/common/PlainRecord';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import {isDeviceAddress, isDeviceUser, isSpriteName, type SoloCrewPaths} from '@electron/main/SoloCrewHome';
import {findOnPath, type RunResult, recentPath, recentToolchain, run} from '@electron/main/SoloCrewSprite';
import type {
	SoloCrewDeviceCheck,
	SoloCrewDeviceReach,
	SoloCrewDeviceRecord,
	SoloCrewDiscovery,
	SoloCrewKeyLeft,
	SoloCrewOutOfReach,
	SoloCrewPairing,
	SoloCrewPairRequest,
	SoloCrewPeer,
	SoloCrewRemoval,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

const logger = createChildLogger('SoloCrewDevices');

export interface DeviceTools {
	readonly ssh: string;
	readonly sshKeygen: string;
	/** Tailscale's CLIs on this Mac (tailscaleClis), asked why a device that didn't answer is out of reach. */
	readonly tailscale: () => Promise<ReadonlyArray<string>>;
}

/**
 * The Mac's own OpenSSH, never one found on PATH, and Tailscale's CLIs as discovery finds them, with the
 * login shell's PATH a recent probe read: a status polled while a device is offline starts no login shell
 * each time, also on a Mac without tmux.
 */
export const SYSTEM_OPENSSH: DeviceTools = {
	ssh: '/usr/bin/ssh',
	sshKeygen: '/usr/bin/ssh-keygen',
	tailscale: async () => tailscaleClis(await recentPath()),
};

const TAILSCALE_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const KEY_FILE = 'id_ed25519';
const PASSWORD_VARIABLE = 'SOLOCREW_SSH_PASSWORD';
// A file only each password login has: askpass takes it away with its one answer.
const ONCE_VARIABLE = 'SOLOCREW_ASKPASS_ONCE';
// ssh runs it with its prompt and reads the answer from its output. Only the account's password
// prompt, as OpenSSH words it for keyboard-interactive ("(user@host) Password:") and for password
// ("user@host's password: "), gets the password, which only the pairing's ssh has in its
// environment. One asking for a new password ("Enter …'s new password:", PAM's "New password:" or
// "Retype new UNIX password:"), or anything else a second check asks in the same exchange
// ("One-time password:", say), gets none, and so does any prompt after the login's first answer,
// whatever it says: the answer takes the login's ONCE_VARIABLE file away, and without it there is none.
const ASKPASS_SCRIPT = [
	'#!/bin/sh',
	'case "$1" in',
	'*[Nn]ew[[:space:]]*[Pp]assword:*) exit 1 ;;',
	`"("*"@"*") Password:" | "("*"@"*") Password: " | *"@"*"'s password:" | *"@"*"'s password: ")`,
	`\t/bin/rm "$${ONCE_VARIABLE}" 2>/dev/null || exit 1; printf '%s\\n' "$${PASSWORD_VARIABLE}" ;;`,
	'*) exit 1 ;;',
	'esac',
	'',
].join('\n');
// ssh reads what askpass prints into 1,024 bytes, so a longer password would be cut.
const MAX_PASSWORD_BYTES = 1023;
export const MAX_REASON_LENGTH = 300;
// Pairing waits longer: macOS checks a password through PAM, which can take a few seconds.
const LOGINS = {
	password: {connectSeconds: 10, timeoutMs: 60_000},
	key: {connectSeconds: 5, timeoutMs: 20_000},
} as const;
// The line ssh-keygen made for a device: nothing in it a shell reads, so one pair of single quotes
// holds it in any login shell.
const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2} solocrew@[A-Za-z0-9.-]+$/;
// ssh splits these paths at spaces and expands % and ${…} in them; ~/.solocrew has none of them.
export const SSH_UNSAFE_PATH = /[\s"'\\%$]/;
// A network interface's name (lo0, utun4), as it goes into the ProxyCommand line.
const INTERFACE_NAME = /^[A-Za-z0-9]+$/;
const TAILSCALE_DOWN = 'Tailscale isn’t up on this Mac';

/**
 * What runs on the device: /bin/sh runs `prepare`, then `steps` while holding ~/.ssh/.solocrew-lock,
 * so another Mac editing the same account's file at the same moment waits its turn (10 seconds at
 * most). lockf holds a flock, which ends with its process, so an edit cut short never leaves the
 * file locked. `prepare` gets the steps as $1 and our key line as $2; the steps get the key line as
 * $1. Each part is one line without a ' or a \ (nor a ! for csh), so it stays one quoted word
 * whatever the account's login shell is, and paths start at $HOME, never at the folder the session
 * starts in.
 */
interface DeviceScript {
	readonly prepare: string;
	readonly steps: string;
}

function deviceScript(prepare: ReadonlyArray<string>, steps: ReadonlyArray<string>): DeviceScript {
	const locked = '/usr/bin/lockf -k -t 10 "$HOME/.ssh/.solocrew-lock" /bin/sh -c "$1" solocrew "$2"';
	// The system's own tools (another grep can read a file with a NUL byte in it differently): the
	// environment deviceCommand starts /bin/sh with has no PATH.
	const tools = 'PATH=/usr/bin:/bin:/usr/sbin:/sbin; export PATH';
	// The lock file, and an authorized_keys a step makes, are for the owner only.
	return {prepare: [tools, ...prepare, 'umask 077', `exec ${locked}`].join('; '), steps: steps.join('; ')};
}

// What each script prints, on a line of its own, once it has done its part: an account whose logins
// run another command (sshd's ForceCommand, say) can end ssh with 0 without running it.
export const DONE = 'solocrew-done';
// After an empty line, so what the account's shell files print without a newline can't run into it.
const SAY_DONE = `echo; echo ${DONE}`;

const ADD_KEY_SCRIPT = deviceScript(
	// -p: another Mac making the same folder at the same moment isn't an error, so both reach the lock.
	['mkdir -p -m 700 "$HOME/.ssh" || exit 1'],
	[
		'f="$HOME/.ssh/authorized_keys"',
		// Made by appending, which never cuts a line another program adds meanwhile.
		// Not over a link, even one to nothing: grep fails on that below, as a removal would.
		'[ -e "$f" ] || [ -L "$f" ] || : >> "$f" || exit 1',
		// -a: a NUL byte anywhere makes grep take the file for binary and stop printing its lines.
		// In it already: nothing to add. A file grep can't read is an error, never "not in it".
		`grep -a -qxF -e "$1" "$f"; r=$?; [ $r -eq 0 ] && { ${SAY_DONE}; exit 0; }; [ $r -eq 1 ] || exit 1`,
		// A last line without its newline would run into ours.
		// Read as a number: $(…) would drop a last byte that is a NUL.
		'if [ -s "$f" ]; then [ "$(tail -c 1 "$f" | od -An -tu1 | tr -d " ")" = 10 ] || echo >> "$f" || exit 1; fi',
		`echo "$1" >> "$f" && { ${SAY_DONE}; }`,
	],
);
// The file without our line is written beside it and moved over it, so a failure halfway never
// leaves a cut file, and it is 0600 afterwards. A link is followed to its file (a relative one from
// the link's folder), and that file is replaced the same way, so the link stays.
// ponytail: no lock that other programs honor exists, so one editing authorized_keys in the few
// milliseconds between our read and our rename could lose its change; comparing the file again
// before the rename would only move that window.
const REMOVE_KEY_SCRIPT = deviceScript(
	// Made as the add makes it, for the lock: the file is looked at only while it is held, so an add
	// still running (its connection dropped, say) is waited for, never raced.
	['mkdir -p -m 700 "$HOME/.ssh" || exit 1'],
	[
		'f="$HOME/.ssh/authorized_keys"',
		// Nothing there, not even a link: nothing to take off. A link that can't be followed goes on to
		// grep, whose error it is.
		`[ -e "$f" ] || [ -L "$f" ] || { ${SAY_DONE}; exit 0; }`,
		// Not in it: nothing to take off. A file grep can't read is an error, never "not in it".
		`grep -a -qxF -e "$1" "$f"; r=$?; [ $r -eq 1 ] && { ${SAY_DONE}; exit 0; }; [ $r -eq 0 ] || exit 1`,
		'n=0; while [ -L "$f" ] && [ $n -lt 8 ]; do l=$(readlink "$f") || exit 1; case "$l" in /*) f="$l" ;; *) f="$(dirname "$f")/$l" ;; esac; n=$((n+1)); done',
		// Still a link after eight, a loop most likely: give up rather than replace a link.
		'[ -L "$f" ] && exit 1',
		't=$(mktemp "$f.XXXXXX") || exit 1',
		// Without -a, a NUL byte in any line would make grep write "Binary file … matches" instead.
		// The temp file is opened apart from grep's status: one the shell can't open isn't "no lines".
		'{ grep -a -vxF -e "$1" "$f"; r=$?; } > "$t" || { rm -f "$t"; exit 1; }',
		'[ $r -le 1 ] || { rm -f "$t"; exit 1; }',
		'mv -f "$t" "$f" || { rm -f "$t"; exit 1; }',
		SAY_DONE,
	],
);

/**
 * What the device's login shell runs: /bin/sh with the script and our key line, each one quoted word,
 * and nothing from the account's environment but HOME. What its shell files export never reaches
 * the scripts: a function bash exports (macOS /bin/sh is bash, which takes it in, so a grep that adds
 * -n would number the lines a removal keeps), GREP_OPTIONS, which macOS grep still reads, and the like.
 */
function deviceCommand(script: DeviceScript, publicKey: string): string {
	if (!PUBLIC_KEY.test(publicKey)) throw new Error('Not a SoloCrew public key');
	return `/usr/bin/env -i HOME="$HOME" /bin/sh -c '${script.prepare}' solocrew '${script.steps}' '${publicKey}'`;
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

/** Whether ssh can add a host key: known_hosts opens to be read and added to (a folder by that name doesn't). */
async function canRecordHostKeys(paths: SoloCrewPaths): Promise<boolean> {
	return fs.open(knownHostsFile(paths), 'a+', 0o600).then(
		(handle) => handle.close().then(() => true),
		() => false,
	);
}

/** A password login records the device's host key, unless it is `pinned`: then it requires the one recorded. */
type DeviceLogin = {readonly password: string; readonly pinned?: boolean} | {readonly key: string};

const limitsOf = (login: DeviceLogin) => ('password' in login ? LOGINS.password : LOGINS.key);

/**
 * Whom to sign in as, and where: the address, or with `tailnet` the Tailscale IP behind it, reached
 * only from `ownIp`, this Mac's own Tailscale address, and through the interface that has it. The
 * host key is kept under the address either way.
 */
interface DeviceTarget extends Pick<SoloCrewDeviceRecord, 'address' | 'user'> {
	readonly tailnet?: {readonly ip: string; readonly ownIp: string};
}

/**
 * ssh's arguments: no ssh config file, the user's or the system's (no ProxyCommand of theirs, shared
 * connection or settings for other hosts), our known_hosts only, and no agent, which could offer
 * other keys or ask the user to approve each use. With `tailnet`, `via` is the interface found with
 * its `ownIp`.
 */
export function sshArgs(
	paths: SoloCrewPaths,
	target: DeviceTarget,
	login: DeviceLogin,
	command: string,
	via?: string,
): Array<string> {
	if (SSH_UNSAFE_PATH.test(sshFolder(paths))) throw new Error('SOLOCREW_HOME has a space, a quote, % or $ in it');
	const {connectSeconds} = limitsOf(login);
	const auth =
		'password' in login
			? [
					// The host key ssh records here is the one every later connection requires.
					...['-o', `StrictHostKeyChecking=${login.pinned === true ? 'yes' : 'accept-new'}`],
					...['-o', 'PubkeyAuthentication=no'],
					...['-o', 'PreferredAuthentications=keyboard-interactive,password', '-o', 'NumberOfPasswordPrompts=1'],
				]
			: [
					...['-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes'],
					// Not -i: ssh skips a missing -i file and then tries ~/.ssh/id_* instead.
					...['-o', `IdentityFile=${login.key}`],
				];
	return [
		...['-F', '/dev/null', '-o', `UserKnownHostsFile=${knownHostsFile(paths)}`, '-o', 'GlobalKnownHostsFile=/dev/null'],
		...['-o', `HostKeyAlias=${target.address}`, '-o', 'IdentityAgent=none', '-o', 'LogLevel=ERROR', ...auth],
		...['-o', `ConnectTimeout=${connectSeconds}`, ...throughTailscale(target, via, connectSeconds)],
		...['-l', target.user, '--', target.tailnet?.ip ?? target.address, command],
	];
}

/**
 * With `tailnet`, ssh connects through nc bound to the interface `via` (IP_BOUND_IF) and to this
 * Mac's own Tailscale address as its source, so its bytes leave only through Tailscale: while
 * Tailscale is down, even with another tunnel under its interface's name, or while another route
 * claims the address, nothing is sent. ssh runs a ProxyCommand with $SHELL, which onDevice sets to
 * /bin/sh.
 */
function throughTailscale(target: DeviceTarget, via: string | undefined, connectSeconds: number): Array<string> {
	if (target.tailnet === undefined) return [];
	if (via === undefined || !INTERFACE_NAME.test(via)) throw new Error('Not a network interface');
	// Read as an IP from Tailscale's status already, but nothing goes into this line unchecked.
	if (net.isIP(target.tailnet.ownIp) === 0) throw new Error('Not an IP address');
	// nc would get ssh's environment, the password with it; env -u leaves it with askpass alone.
	const nc = `/usr/bin/nc -v -b ${via} -s ${target.tailnet.ownIp} -G ${connectSeconds} %h %p`;
	return ['-o', `ProxyCommand=/usr/bin/env -u ${PASSWORD_VARIABLE} ${nc}`];
}

type SshProblem = Exclude<SoloCrewDeviceReach, 'reachable'>;

/** Why ssh failed, from what it, or nc for it, said on its way out; null when the command worked. */
function sshProblem(result: RunResult, refusal: string): SshProblem | null {
	if (result.code === 0) return null;
	// Killed by the timeout: no answer in time.
	if (result.code === null) return 'offline';
	// ssh exits with 255 for its own errors; any other code is the command's, whatever it said.
	if (result.code !== 255) return 'failed';
	const said = result.stderr;
	if (said.includes('Connection refused')) return 'remote-login-off';
	if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/.test(said)) return 'host-key-changed';
	// ssh's own refusal names the account and host it was given; the account's shell files can say
	// "Permission denied (publickey)" for another login (a git fetch, say).
	if (said.toLowerCase().includes(refusal.toLowerCase())) return 'denied';
	// The last two are nc's when Tailscale's interface is gone or doesn't reach the address.
	const unreachable =
		/timed out|No route to host|Could not resolve hostname|Network is unreachable|Host is down|bad interface name|Can't assign requested address/;
	return unreachable.test(said) ? 'offline' : 'failed';
}

interface DeviceRun {
	readonly problem: SshProblem | null;
	/** ssh's or the script's last line on stderr, when it failed. */
	readonly reason: string | null;
	/** The command printed DONE on a line of its own: a script ran to its end. */
	readonly done: boolean;
}

// A script that ended well without saying so never ran: something else answered the login.
export const NOT_RUN = 'The Mac ran another command instead of SoloCrew’s (a forced command, say)';
// Why a command failed when its time ran out and ssh was ended.
export const NO_ANSWER = 'No answer in time';

/** A script for ssh's standard input, and how long and how much it may answer with. */
export interface DeviceInput {
	readonly script: string;
	readonly timeoutMs: number;
	readonly maxBuffer: number;
}

/** What a command on the device came to: ssh's exit code (null when killed or never run) and output. */
export interface DeviceOutput {
	readonly problem: SshProblem | null;
	/** ssh's or the command's last line on stderr, when it failed. */
	readonly reason: string | null;
	readonly code: number | null;
	readonly stdout: string;
}

/** Runs `command` on the device; with a password, ssh gets it from our askpass and nowhere else. */
export async function onDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	target: DeviceTarget,
	login: DeviceLogin,
	command: string,
): Promise<DeviceRun> {
	const {problem, reason, stdout} = await runOnDevice(tools, paths, target, login, command);
	return {problem, reason, done: stdout.split('\n').some((line) => line.trim() === DONE)};
}

/** Runs `command` on the device, `input` on its standard input when given; what it came to. */
export async function runOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	target: DeviceTarget,
	login: DeviceLogin,
	command: string,
	input?: DeviceInput,
): Promise<DeviceOutput> {
	const env: NodeJS.ProcessEnv = {...process.env};
	for (const name of ['SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE', PASSWORD_VARIABLE, ONCE_VARIABLE]) delete env[name];
	// The user's shell could read the ProxyCommand line differently.
	if (target.tailnet !== undefined) env.SHELL = '/bin/sh';
	let result: RunResult;
	let once: string | null = null;
	try {
		if ('password' in login) {
			const askpass = path.join(sshFolder(paths), 'askpass');
			await writeFileAtomically(askpass, ASKPASS_SCRIPT, 0o700);
			once = path.join(sshFolder(paths), `askpass-${randomUUID()}`);
			await fs.writeFile(once, '', {mode: 0o600, flag: 'wx'});
			const password = {[PASSWORD_VARIABLE]: login.password, [ONCE_VARIABLE]: once};
			Object.assign(env, {SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', ...password});
		}
		// Looked up right before each login, so a later one (taking our line off again, say) never goes
		// out of an interface found earlier.
		// ponytail: nothing checks which program's tunnel the interface is, so one that has this Mac's
		// Tailscale address alone after Tailscale drops, or takes Tailscale's interface name between this
		// lookup and nc's connect, would carry the login; a transport through Tailscale's own daemon
		// would close that if it ever matters.
		const via = target.tailnet === undefined ? undefined : tailscaleInterface(target.tailnet.ownIp);
		if (via === null) return {problem: 'tailscale-off', reason: TAILSCALE_DOWN, code: null, stdout: ''};
		const timeoutMs = input?.timeoutMs ?? limitsOf(login).timeoutMs;
		const args = sshArgs(paths, target, login, command, via);
		result = await run(tools.ssh, args, env, timeoutMs, undefined, input?.script, input?.maxBuffer);
	} catch (error) {
		// ssh couldn't be run: a SOLOCREW_HOME it would misread, say, no askpass written, or this Mac's
		// Tailscale address on two interfaces.
		return {problem: 'failed', reason: errorMessage(error).slice(0, MAX_REASON_LENGTH), code: null, stdout: ''};
	} finally {
		// Its answer took it away already unless no prompt came; failing to, it must not cost ssh's result.
		if (once !== null) {
			await fs
				.rm(once, {force: true})
				.catch((error: unknown) =>
					logger.warn('Could not remove an askpass marker', {code: (error as NodeJS.ErrnoException).code}),
				);
		}
	}
	const problem = sshProblem(result, `${target.user}@${target.tailnet?.ip ?? target.address}: Permission denied (`);
	// Killed by the timeout, its last line can be nc's word that it connected.
	const said = result.code === null ? NO_ANSWER : result.stderr.trim().split('\n').at(-1)?.trim();
	const reason = problem === null || !said ? null : said.slice(0, MAX_REASON_LENGTH);
	return {problem, reason, code: result.code, stdout: result.stdout};
}

// Names SoloCrew and this Mac in the device's authorized_keys.
function keyComment(): string {
	const hostname = os
		.hostname()
		.replace(/[^A-Za-z0-9.-]+/g, '-')
		.slice(0, 64);
	return `solocrew@${hostname || 'mac'}`;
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
async function hostKeyFingerprint(paths: SoloCrewPaths, address: string): Promise<string | null> {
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
async function deleteDeviceKey(paths: SoloCrewPaths, id: string): Promise<void> {
	await fs.rm(path.dirname(deviceKey(paths, id)), {recursive: true, force: true});
}

/**
 * The one network interface with this Mac's own Tailscale address on it; null while Tailscale isn't
 * up. With two there's no telling which is Tailscale's, and the other would take the password out
 * another way, so it throws, and pairing fails before it makes or sends anything.
 */
function tailscaleInterface(ownIp: string): string | null {
	const interfaces = os.networkInterfaces();
	const [name, ...others] = Object.keys(interfaces).filter((candidate) =>
		interfaces[candidate]?.some((entry) => entry.address === ownIp),
	);
	if (others.length > 0) throw new Error('This Mac’s Tailscale address is on more than one network interface');
	if (name !== undefined && !INTERFACE_NAME.test(name)) throw new Error('Not a network interface');
	return name ?? null;
}

async function pairWithNewKey(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	id: string,
	peer: TailscalePeer,
	user: string,
	password: string,
): Promise<SoloCrewPairing> {
	// The password goes to the peer's own Tailscale IP, so the host key it trusts never comes from a
	// DNS answer, and only through Tailscale's interface, so it never takes another route there.
	// Later logins use the address, and a spoofed answer fails on that host key. Each password login
	// looks that interface up again; looked up here first, nothing is made without one. The problem says it
	// all, so no reason repeats it.
	if (tailscaleInterface(peer.ownIp) === null) return {outcome: 'failed', problem: 'tailscale-off', reason: null};
	const publicKey = await makeDeviceKey(tools, paths, id);
	// A host key known for an address no device has is from a pairing that didn't finish or a device
	// removed since: the first login records the device's own.
	await forgetHostKey(paths, peer.address);
	// ssh goes on without recording it when it can't write the file, and then nothing could check the
	// key or take the line off again: nothing is sent.
	if (!(await canRecordHostKeys(paths))) {
		return {outcome: 'failed', problem: 'failed', reason: 'This Mac can’t write its known_hosts file'};
	}
	const overTailscale = {address: peer.address, user, tailnet: {ip: peer.ip, ownIp: peer.ownIp}};
	const added = await onDevice(tools, paths, overTailscale, {password}, addKeyCommand(publicKey));
	if (added.problem !== null || !added.done) {
		// The line can be there although the add didn't end well: it said so before ssh ended badly, or
		// its word got lost, in a login that ended well (the account's shell files swallowing what it
		// printed, say) or when the connection dropped after the login (a host key recorded). Unless
		// the login failed outright, it is taken off again to be sure.
		const ranMaybe =
			added.done ||
			added.problem === null ||
			((added.problem === 'failed' || added.problem === 'offline') &&
				(await hostKeyFingerprint(paths, peer.address)) !== null);
		const keyLeft = ranMaybe ? await takeOffAgain(tools, paths, overTailscale, password, publicKey) : null;
		const reason = added.problem === null ? NOT_RUN : added.reason;
		return {outcome: 'failed', problem: added.problem ?? 'failed', reason, ...(keyLeft !== null && {keyLeft})};
	}
	const checked = await onDevice(tools, paths, {address: peer.address, user}, {key: deviceKey(paths, id)}, 'true');
	if (checked.problem !== null) {
		// It took the password but not the key (its home folder writable by others, say): the line
		// comes off again while the password is at hand, over a login that requires the host key the
		// first one recorded. With none recorded it stays, and opens nothing once the key pair is deleted.
		const problem = checked.problem === 'denied' ? 'key-refused' : checked.problem;
		const keyLeft = await takeOffAgain(tools, paths, overTailscale, password, publicKey);
		if (keyLeft !== null) logger.info('Left the new key line on a device', {problem: keyLeft.problem});
		return {outcome: 'failed', problem, reason: checked.reason, ...(keyLeft !== null && {keyLeft})};
	}
	const hostKey = await hostKeyFingerprint(paths, peer.address);
	if (hostKey === null) return {outcome: 'failed', problem: 'failed', reason: 'ssh recorded no host key'};
	const pairedAt = new Date().toISOString();
	return {outcome: 'paired', device: {id, name: peer.name, address: peer.address, user, hostKey, pairedAt}};
}

/**
 * Whether a removal script took the line off: once it said so it did, however ssh ended (the
 * connection can drop after that); an ssh that ended well without its word never ran it.
 */
function keyLeftAfter(ran: DeviceRun): SoloCrewKeyLeft | null {
	if (ran.done) return null;
	return ran.problem === null ? {problem: 'failed', reason: NOT_RUN} : {problem: ran.problem, reason: ran.reason};
}

/** Takes a new key's line off again over the password login; why it stays there when it does. */
async function takeOffAgain(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	target: DeviceTarget,
	password: string,
	publicKey: string,
): Promise<SoloCrewKeyLeft | null> {
	if ((await hostKeyFingerprint(paths, target.address)) === null) {
		return {problem: 'failed', reason: 'No host key was recorded to take the line off again'};
	}
	const ran = await onDevice(tools, paths, target, {password, pinned: true}, removeKeyCommand(publicKey));
	return keyLeftAfter(ran);
}

/**
 * Pairs a Mac no device has the address of: a new key pair, one password login that records the
 * host key and adds the public key, then a login with the key alone to be sure it works. Whatever
 * fails leaves no key pair behind; only quitting the app halfway can leave one that no record names.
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
		(error: unknown): SoloCrewPairing => ({
			outcome: 'failed',
			problem: 'failed',
			reason: errorMessage(error).slice(0, MAX_REASON_LENGTH),
		}),
	);
	if (pairing.outcome === 'failed') {
		logger.info('Pairing a device failed', {problem: pairing.problem});
		await deleteDeviceKey(paths, id);
	}
	return pairing;
}

/**
 * Whether the device takes this Mac's key now, and when it doesn't answer, why (outOfReach). Tailscale not
 * connected here is why, whatever ssh said. With it connected, a name that doesn't resolve is a check that
 * failed, not a device asleep, as whyOutOfReach keeps ssh's reason for it: MagicDNS answers for an offline
 * device too, so this Mac doesn't use Tailscale's DNS, or the device was renamed since pairing.
 */
export async function reachDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
): Promise<SoloCrewDeviceCheck> {
	const {problem, reason} = await onDevice(tools, paths, device, {key: deviceKey(paths, device.id)}, 'true');
	if (problem !== 'offline') return {reach: problem ?? 'reachable', lastSeen: null};
	const why = await outOfReach(tools, device.address);
	const unresolved = why.reach === 'offline' && reason?.includes('Could not resolve hostname') === true;
	return unresolved ? {reach: 'failed', lastSeen: null} : why;
}

/**
 * Why a device at `address` didn't answer, as Tailscale on this Mac sees it, asked only once ssh has failed:
 * Tailscale's flag can lag, so it never skips or cuts a connection short. Tailscale not there, or its CLI
 * saying that it isn't connected here (a status that isn't Running, or that it can't reach a local Tailscale
 * service), is `tailscale-off`; otherwise the device is `offline`, with when Tailscale last saw it while it
 * lists the device offline. It is found by its recorded address, which pairing took from the same listing, or
 * by its Tailscale IP: a device paired while the tailnet had no MagicDNS is recorded under that IP, and listed
 * by its name once MagicDNS is on. No CLI answering in time, or anything else one says (another error,
 * something that isn't a status), says nothing of Tailscale, nor does a lookup that fails: the device is only
 * said offline, as ssh found it.
 */
export async function outOfReach(tools: DeviceTools, address: string): Promise<SoloCrewOutOfReach> {
	try {
		// Asked after every failed call, so each CLI gets 5 seconds, not discovery's 15: `tailscale status`
		// answers in well under one.
		const {tailscale, peers} = await readTailscale(await tools.tailscale(), [], 5_000);
		if (tailscale === 'missing' || tailscale === 'off') return {reach: 'tailscale-off', lastSeen: null};
		const peer = peers.find((candidate) => candidate.address === address || candidate.ip === address);
		return {reach: 'offline', lastSeen: peer?.online === false ? (peer.lastSeen ?? null) : null};
	} catch (error) {
		logger.warn('Could not ask Tailscale why a device didn’t answer', {code: (error as NodeJS.ErrnoException).code});
		return {reach: 'offline', lastSeen: null};
	}
}

/**
 * Takes this Mac's key line off the device when it answers, then deletes the key pair and the host
 * key known for it. Whether the line came off or not, the device no longer lets this Mac in; the
 * result says why the line stayed, null when it came off or wasn't there.
 */
export async function unpairDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
): Promise<SoloCrewRemoval['keyLeft']> {
	const key = deviceKey(paths, device.id);
	const publicKey = await fs.readFile(`${key}.pub`, 'utf8').then(
		(text) => text.trim(),
		() => '',
	);
	// Without the public half, the line can't be named, so it stays and nothing is sent.
	const ran: DeviceRun = PUBLIC_KEY.test(publicKey)
		? await onDevice(tools, paths, device, {key}, removeKeyCommand(publicKey))
		: {problem: 'failed', reason: 'This Mac no longer has the key’s public half', done: false};
	const keyLeft = keyLeftAfter(ran);
	if (keyLeft !== null) logger.info('Removed a device without taking its key off it', {problem: keyLeft.problem});
	await deleteDeviceKey(paths, device.id);
	// The key is gone, so the record goes too: a host key left for an address no device has is dropped
	// before that address is paired again.
	await forgetHostKey(paths, device.address).catch((error: unknown) =>
		logger.warn('Could not forget a removed device’s host key', {code: (error as NodeJS.ErrnoException).code}),
	);
	return keyLeft;
}

/** Tailscale's CLI on the login shell's PATH, then the one in Tailscale's app: each that is there. */
export async function tailscaleClis(searchPath?: string): Promise<Array<string>> {
	const onPath = await findOnPath('tailscale', searchPath ?? (await recentToolchain()).path);
	const inApp = await findOnPath(path.basename(TAILSCALE_APP_CLI), path.dirname(TAILSCALE_APP_CLI));
	return [...new Set([onPath, inApp])].filter((cli): cli is string => cli !== null);
}

/**
 * A Mac on the tailnet, with the Tailscale IP pairing connects to and `ownIp`, this Mac's own
 * Tailscale address of the same family, which that connection goes from, out of the interface that
 * has it.
 */
interface TailscalePeer extends SoloCrewPeer {
	readonly ip: string;
	readonly ownIp: string;
	/** When Tailscale last saw it (ISO 8601), when it says: an offline peer's `LastSeen`. */
	readonly lastSeen?: string;
}

const ipsIn = (value: unknown): Array<string> =>
	(Array.isArray(value) ? value : []).filter((ip): ip is string => typeof ip === 'string' && net.isIP(ip) !== 0);

/** Tailscale's stable ID for a node, the `ID` in `tailscale status --json`: letters and digits. */
function isNodeId(value: unknown): value is string {
	return typeof value === 'string' && /^[A-Za-z0-9]{1,64}$/.test(value);
}

/**
 * The Macs in `tailscale status --json`, or null unless Tailscale is connected. Of a peer's Tailscale
 * IPs, pairing connects to one of a family this Mac has a Tailscale address of, IPv4 first, and a
 * peer with none is left out. Its address is its MagicDNS name while the tailnet has MagicDNS, else
 * that IP; its name is the machine name Tailscale shows, the first part of its DNS name; its node is
 * its stable ID, which stays with that Mac when another one takes its name, and a peer without one
 * is left out. Another user's Mac that this one is shared with is left out too, as `tailscale
 * status` hides it.
 */
export function readTailscalePeers(
	status: unknown,
	devices: ReadonlyArray<SoloCrewDeviceRecord>,
): Array<TailscalePeer> | null {
	if (!isRecord(status) || status.BackendState !== 'Running') return null;
	const magicDns = isRecord(status.CurrentTailnet) && status.CurrentTailnet.MagicDNSEnabled === true;
	const own = ipsIn(status.TailscaleIPs);
	const peers: Array<TailscalePeer> = [];
	for (const peer of Object.values(isRecord(status.Peer) ? status.Peer : {})) {
		if (!isRecord(peer) || peer.OS !== 'macOS' || peer.ShareeNode === true || !isNodeId(peer.ID)) continue;
		const dnsName = typeof peer.DNSName === 'string' ? peer.DNSName.replace(/\.$/, '') : '';
		const ips = ipsIn(peer.TailscaleIPs).filter((theirs) => own.some((mine) => net.isIP(mine) === net.isIP(theirs)));
		const ip = ips.find((candidate) => net.isIPv4(candidate)) ?? ips[0];
		const ownIp = own.find((candidate) => ip !== undefined && net.isIP(candidate) === net.isIP(ip));
		if (ip === undefined || ownIp === undefined) continue;
		const hasDnsName = isDeviceAddress(dnsName) && net.isIP(dnsName) === 0;
		const address = magicDns && hasDnsName ? dnsName : ip;
		const hostName = isSpriteName(peer.HostName) ? peer.HostName : address;
		const name = hasDnsName ? dnsName.split('.')[0] : hostName;
		const paired = devices.some((device) => device.address === address);
		// An online peer's LastSeen is Go's zero time, year 1; one ahead of this Mac's clock is said as now.
		const seen = typeof peer.LastSeen === 'string' ? Date.parse(peer.LastSeen) : Number.NaN;
		const lastSeen = seen > 0 ? {lastSeen: new Date(Math.min(seen, Date.now())).toISOString()} : {};
		peers.push({name, address, node: peer.ID, ip, ownIp, online: peer.Online === true, paired, ...lastSeen});
	}
	return peers.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * This Mac's tailnet as Tailscale's CLI sees it, trying each CLI until one is connected. When none says
 * whether Tailscale is, that is `off` too: there is no Mac to offer or pair with either way.
 */
export async function discoverDevices(
	clis: ReadonlyArray<string>,
	devices: ReadonlyArray<SoloCrewDeviceRecord>,
): Promise<Omit<SoloCrewDiscovery, 'peers'> & {readonly peers: ReadonlyArray<TailscalePeer>}> {
	const account = os.userInfo().username;
	const user = isDeviceUser(account) ? account : '';
	const {tailscale, peers} = await readTailscale(clis, devices, 15_000);
	return {tailscale: tailscale === 'unknown' ? 'off' : tailscale, peers, user};
}

/**
 * What Tailscale's CLIs say, each tried for `timeoutMs` at most until one is connected: `missing` without
 * a CLI, `off` when one said that Tailscale isn't running or connected here, and `unknown` when none said
 * either.
 */
async function readTailscale(
	clis: ReadonlyArray<string>,
	devices: ReadonlyArray<SoloCrewDeviceRecord>,
	timeoutMs: number,
): Promise<{
	readonly tailscale: SoloCrewDiscovery['tailscale'] | 'unknown';
	readonly peers: ReadonlyArray<TailscalePeer>;
}> {
	if (clis.length === 0) return {tailscale: 'missing', peers: []};
	// The CLI inside Tailscale's app opens the app instead unless it looks run from a terminal, which
	// an app opened from Finder doesn't.
	const env = {...process.env, TAILSCALE_BE_CLI: '1'};
	let off = false;
	for (const cli of clis) {
		const result = await run(cli, ['status', '--json'], env, timeoutMs);
		// Undefined unless it printed JSON, which never parses to that.
		let status: unknown;
		try {
			status = JSON.parse(result.stdout);
		} catch {}
		const peers = result.code === 0 ? readTailscalePeers(status, devices) : null;
		if (peers !== null) return {tailscale: 'connected', peers};
		// Off only when it says so: a status whose state isn't Running (Stopped, NeedsLogin…), or its error for
		// finding no Tailscale service here to talk to ("failed to connect to local Tailscale service" on macOS,
		// "… local tailscaled" elsewhere). A CLI killed at its time limit (or never started), failing with
		// another error, or printing something that isn't a status said nothing of Tailscale.
		const stopped = result.code === 0 && isRecord(status) && typeof status.BackendState === 'string';
		const noService = result.code !== null && result.code !== 0 && /failed to connect to local/i.test(result.stderr);
		if (stopped || noService) off = true;
	}
	return {tailscale: off ? 'off' : 'unknown', peers: []};
}

/**
 * A device account's password as the app takes it, for pairing's ssh or sudo there: an askpass helper
 * hands either one line, and an environment variable can't carry a NUL.
 */
export function isDevicePassword(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value !== '' &&
		Buffer.byteLength(value) <= MAX_PASSWORD_BYTES &&
		!/[\0\n\r]/.test(value)
	);
}

/** A pairing request with exactly its four fields. The address and node are checked against discovery, not here. */
export function readPairRequest(value: unknown): SoloCrewPairRequest | null {
	const request = readExactPlainRecord({value, expectedKeys: ['address', 'node', 'user', 'password']});
	if (request === null) return null;
	const {address, node, user, password} = request;
	return typeof address === 'string' && isNodeId(node) && isDeviceUser(user) && isDevicePassword(password)
		? {address, node, user, password}
		: null;
}
