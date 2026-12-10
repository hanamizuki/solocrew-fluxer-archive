// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: OpenClaw and Hermes agents SoloCrew takes in where they run. Owners run these gateways on their
// Macs already, each started at login by a user LaunchAgent and serving agents on chat platforms. A scan
// reads, on this Mac or on a paired device, which gateways launchd starts there, their agents, platforms
// and run state, and changes nothing: a fixed /bin/sh script, sent as every device script is
// (SoloCrewRemote), asks `launchctl list <label>` and runs one fixed JavaScript for Automation program,
// which reads plists, env files and configs with Foundation alone (never Apple events, which would ask
// for automation permission) and prints only the fields a scan returns, so no token and no other
// environment value leaves that Mac. It never runs openclaw, hermes or node: their CLIs write while they
// read a config, and take seconds to start. Claiming records an agent in this Mac's config.json, from a
// scan the app makes again itself, and nothing on its Mac changes.

import {randomUUID} from 'node:crypto';
import os from 'node:os';
import {readExactPlainRecord} from '@electron/common/PlainRecord';
import {type DeviceTools, NO_ANSWER} from '@electron/main/SoloCrewDevices';
import {
	isAbsolutePathValue,
	isGatewayAgentKey,
	isGatewayAgentName,
	isGatewayLabel,
	type SoloCrewPaths,
	server,
} from '@electron/main/SoloCrewHome';
import {askDevice, type DeviceAnswer, deviceScript, readAnswer} from '@electron/main/SoloCrewRemote';
import {loginShell, run} from '@electron/main/SoloCrewSprite';
import {
	type SoloCrewClaimedAgent,
	type SoloCrewClaimPick,
	type SoloCrewDevice,
	type SoloCrewDeviceRecord,
	type SoloCrewGateway,
	type SoloCrewGatewayAgent,
	type SoloCrewGatewayHarness,
	type SoloCrewGatewayPlatform,
	type SoloCrewScan,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

/** Where a scan finds launchctl; tests point it at a fake. */
interface ClaimSetting {
	readonly launchctl: string;
}

export const CLAIM_SETTING: ClaimSetting = {launchctl: '/bin/launchctl'};

const MAX_PICKS = 50;
const MAX_ID_LENGTH = 128;
const MAX_URL_LENGTH = 1024;
// This Mac answers in the time a device has for a quick script (SoloCrewRemote's TIMEOUTS.quick).
const LOCAL_TIMEOUT_MS = 30_000;
// Why an OpenClaw config can't be read, by the code the program sends.
const UNREADABLE: ReadonlyMap<unknown, string> = new Map([
	['missing', 'Its config file isn’t there'],
	['unreadable', 'Its config file can’t be read there'],
	['not-json', 'Its config isn’t plain JSON (JSON5, say), which SoloCrew doesn’t read yet'],
	['include', 'Its config uses $include, which SoloCrew doesn’t follow yet'],
]);

/**
 * The program `osascript -l JavaScript` runs with the home folder and the LaunchAgents' plists a gateway
 * may be in as its arguments. It prints one JSON document, `{gateways}`, with the fields SoloCrewScan lists,
 * every character past printable ASCII escaped (\uXXXX), so its encoding never matters and it stays one
 * line. Why a config can't be read is a code, never a parser's message, which can quote the file.
 */
const JXA = String.raw`function run(argv) {
	ObjC.import('Foundation');
	const home = argv[0];
	const LABEL = /^[A-Za-z0-9._-]{1,200}$/;
	// What an OpenClaw gateway's environment is read for; nothing else of it is.
	const OPENCLAW_ENV = ['OPENCLAW_STATE_DIR', 'OPENCLAW_CONFIG_PATH', 'OPENCLAW_PROFILE', 'OPENCLAW_WORKSPACE_DIR', 'DISCORD_API_URL'];
	// A channel with one of these keys of its own has OpenClaw's implicit default account.
	const TOKEN_KEYS = ['token', 'botToken', 'appToken'];
	const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
	const record = (value) => (isObject(value) ? value : {});
	const string = (value) => (typeof value === 'string' ? value.trim() : '');
	// An agent ID as OpenClaw normalizes one: trimmed, lowercase, any other run of characters made '-',
	// 64 at most, main when nothing is left.
	const agentId = (value) => {
		const id = string(value).toLowerCase();
		if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) return id;
		return id.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+/, '').replace(/-+$/, '').slice(0, 64) || 'main';
	};
	// OpenClaw follows $include at any depth, so a config with one anywhere isn't all there.
	const includes = (value) =>
		value !== null && typeof value === 'object' && (has(value, '$include') || Object.keys(value).some((key) => includes(value[key])));
	// A server's address without a user name, password, query or fragment, which could hold a secret.
	const serverAddress = (value) => {
		const match = /^(https?:\/\/)([^\/?#\s]*)([^?#\s]*)/i.exec(value);
		const host = match === null ? '' : match[2].slice(match[2].lastIndexOf('@') + 1);
		return host === '' ? null : match[1] + host + match[3];
	};
	const userPath = (value) => (value.startsWith('~/') ? home + value.slice(1) : value);
	const read = (file) => {
		const body = $.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, null);
		return body.isNil() ? null : ObjC.unwrap(body);
	};
	const object = (body) => {
		try {
			const value = JSON.parse(body);
			return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
		} catch (error) {
			return null;
		}
	};
	// One pair of surrounding quotes off; in single quotes, '\'' is a quote, as OpenClaw writes one.
	const unquote = (value) => {
		const quote = value[0];
		if (value.length < 2 || (quote !== '"' && quote !== "'") || value[value.length - 1] !== quote) return value;
		const inner = value.slice(1, -1);
		return quote === "'" ? inner.split("'\\''").join("'") : inner;
	};
	// The KEY=value and export KEY=value lines of an env file, for these keys only.
	const envLines = (body, keys) => {
		const found = {};
		for (const line of (body || '').split('\n')) {
			const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
			if (match !== null && keys.includes(match[1])) found[match[1]] = unquote(match[2].trim());
		}
		return found;
	};
	// terminal.cwd: the cwd key at the first indent under the top-level terminal block.
	const terminalCwd = (body) => {
		const lines = (body || '').split('\n');
		const start = lines.findIndex((line) => /^terminal:\s*(#.*)?$/.test(line));
		if (start === -1) return '';
		let indent = -1;
		for (const line of lines.slice(start + 1)) {
			if (/^\s*(#.*)?$/.test(line)) continue;
			const lead = /^\s*/.exec(line)[0].length;
			if (lead === 0) break;
			if (indent === -1) indent = lead;
			const match = lead === indent ? /^\s*cwd:(.*)$/.exec(line) : null;
			if (match !== null) return unquote(match[1].replace(/\s+#.*$/, '').trim());
		}
		return '';
	};

	const openclaw = (job) => {
		const env = {};
		for (const key of OPENCLAW_ENV) if (typeof job.env[key] === 'string') env[key] = job.env[key];
		// OpenClaw's env wrapper (/bin/sh <name>-env-wrapper.sh <env file> …, or without /bin/sh as older
		// versions wrote it) sources the env file before it execs the gateway, so that file's values win.
		const at = job.args[0] === '/bin/sh' ? 1 : 0;
		const envFile = job.args[at + 1] || '';
		if ((job.args[at] || '').endsWith('-env-wrapper.sh') && envFile.startsWith('/')) {
			Object.assign(env, envLines(read(envFile), OPENCLAW_ENV));
		}
		const value = (key) => userPath(string(env[key]));
		// --profile sets the profile over the environment's, as OpenClaw's CLI does.
		let profile = string(env.OPENCLAW_PROFILE);
		job.args.forEach((arg, index) => {
			if (arg === '--profile') profile = string(job.args[index + 1]);
			else if (arg.startsWith('--profile=')) profile = string(arg.slice('--profile='.length));
		});
		const named = profile !== '' && profile.toLowerCase() !== 'default';
		const state = value('OPENCLAW_STATE_DIR') || home + (named ? '/.openclaw-' + profile : '/.openclaw');
		const configFile = value('OPENCLAW_CONFIG_PATH') || state + '/openclaw.json';
		const body = read(configFile);
		let config = body === null ? null : object(body);
		// Why it can't be read, as a code the Mac app words.
		let reason = null;
		if (body === null) reason = $.NSFileManager.defaultManager.fileExistsAtPath(configFile) ? 'unreadable' : 'missing';
		else if (config === null) reason = 'not-json';
		else if (includes(config)) reason = 'include';
		if (reason !== null) config = null;
		const settings = record(config);
		// The process environment first, then the state folder's .env, then the config's env.vars.
		const discordApiUrl =
			string(env.DISCORD_API_URL) ||
			string(envLines(read(state + '/.env'), ['DISCORD_API_URL']).DISCORD_API_URL) ||
			string(record(record(settings.env).vars).DISCORD_API_URL);
		// The roster is agents.entries (current OpenClaw), else agents.list, even an empty one; with neither,
		// one implicit agent main. Each entry is an object, its ID normalized, the first of each ID kept.
		const agents = record(settings.agents);
		const implicit = !has(agents, 'entries') && !has(agents, 'list');
		const entries = record(agents.entries);
		let listed = (Array.isArray(agents.list) ? agents.list : []).filter(isObject).map((entry) => ({id: entry.id, entry}));
		if (has(agents, 'entries')) listed = Object.keys(entries).filter((id) => isObject(entries[id])).map((id) => ({id, entry: entries[id]}));
		const roster = [];
		for (const {id, entry} of implicit ? [{id: 'main', entry: {}}] : listed) {
			const key = agentId(id);
			if (!roster.some((other) => other.id === key)) roster.push({id: key, entry});
		}
		const channels = record(settings.channels);
		const bindings = Array.isArray(settings.bindings) ? settings.bindings : [];
		const accountsOf = (channel) => {
			const ids = Object.keys(record(record(channels[channel]).accounts));
			if (TOKEN_KEYS.some((key) => has(record(channels[channel]), key)) && !ids.includes('default')) ids.push('default');
			return ids;
		};
		// An account inherits its channel's settings, as OpenClaw merges them; one that isn't there is off.
		const platform = (channel, account) => {
			const shared = record(channels[channel]);
			const accounts = record(shared.accounts);
			const own = has(accounts, account) ? record(accounts[account]) : null;
			const there = own !== null || (account === 'default' && TOKEN_KEYS.some((key) => has(shared, key)));
			const id = own !== null && typeof own.applicationId === 'string' ? own.applicationId : shared.applicationId;
			return {
				platform: channel,
				account,
				on: there && shared.enabled !== false && (own === null || own.enabled !== false),
				state: null,
				error: null,
				applicationId: channel === 'discord' && typeof id === 'string' && /^[0-9]{1,20}$/.test(id) ? id : null,
			};
		};
		const platformsOf = (id) => {
			const pairs = [];
			// Without bindings, the implicit main agent gets every account of every channel.
			if (bindings.length === 0 && implicit) {
				for (const channel of Object.keys(channels)) for (const account of accountsOf(channel)) pairs.push([channel, account]);
			}
			for (const binding of bindings) {
				if (agentId(record(binding).agentId) !== id) continue;
				const match = record(record(binding).match);
				const channel = string(match.channel).toLowerCase();
				const account = string(match.accountId) || 'default';
				if (channel === '') continue;
				for (const each of account === '*' ? accountsOf(channel) : [account]) pairs.push([channel, each]);
			}
			const seen = new Set();
			return pairs
				.filter(([channel, account]) => !seen.has(channel + '\n' + account) && seen.add(channel + '\n' + account))
				.map(([channel, account]) => platform(channel, account));
		};
		// The implicit main agent's folder: OpenClaw's default workspace, <state folder>/workspace whichever
		// way the state folder was found. A roster entry without its own gets none: OpenClaw derives it from
		// rules that depend on the config's history, and a wrong folder is worse than none.
		const mainOf = (entry) =>
			userPath(string(entry.workspace)) ||
			(implicit ? userPath(string(record(agents.defaults).workspace)) || value('OPENCLAW_WORKSPACE_DIR') || state + '/workspace' : '');
		return {
			harness: 'openclaw',
			label: job.label,
			home: state,
			problem: reason === null ? null : 'config-unreadable',
			reason,
			discordApiUrl: serverAddress(discordApiUrl),
			agents:
				config === null
					? []
					: roster.map(({id, entry}) => ({
							key: id,
							name: string(entry.name) || id,
							mainFolder: mainOf(entry) || null,
							platforms: platformsOf(id),
						})),
		};
	};

	const hermes = (job) => {
		// Hermes's plist wraps its whole command line in one osascript -e string: --profile is looked for inside.
		const profile = /(?:^|\s)--profile(?:=|\s+)([A-Za-z0-9._-]+)/.exec(job.args.join(' '));
		const hermesHome = (
			userPath(string(job.env.HERMES_HOME)) || home + (profile === null ? '/.hermes' : '/.hermes/profiles/' + profile[1])
		).replace(/\/+$/, '');
		const isDefault = hermesHome === home + '/.hermes';
		const folder = hermesHome.split('/').pop();
		const dotenv = envLines(read(hermesHome + '/.env'), ['TERMINAL_CWD', 'MESSAGING_CWD']);
		// ., auto and cwd are Hermes's placeholders, not folders.
		const cwd = [terminalCwd(read(hermesHome + '/config.yaml')), string(dotenv.TERMINAL_CWD), string(dotenv.MESSAGING_CWD)].find(
			(value) => value !== '' && value !== '.' && value !== 'auto' && value !== 'cwd',
		);
		// The status file a running gateway keeps. api_server and the webhooks are local endpoints, not chats,
		// and a profile:platform key is another profile's, in a gateway that serves several. Each platform's
		// error code, never its error message: Hermes keeps an exception's text there, which can quote a token.
		const status = object(read(hermesHome + '/gateway_state.json') || '');
		const platforms =
			status === null
				? null
				: Object.keys(record(status.platforms))
						.filter((name) => !['api_server', 'webhook', 'msgraph_webhook'].includes(name) && !name.includes(':'))
						.map((name) => {
							const each = record(status.platforms[name]);
							return {
								platform: name,
								account: null,
								on: null,
								state: typeof each.state === 'string' ? each.state : null,
								error: typeof each.error_code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(each.error_code) ? each.error_code : null,
								applicationId: null,
							};
						});
		return {
			harness: 'hermes',
			label: job.label,
			home: hermesHome,
			problem: null,
			reason: null,
			discordApiUrl: null,
			// Its profile: Hermes calls the one in ~/.hermes default.
			agents: [
				{
					key: isDefault ? 'default' : folder,
					name: isDefault ? 'hermes' : folder,
					mainFolder: cwd === undefined ? null : userPath(cwd),
					platforms,
				},
			],
		};
	};

	// One gateway per label: the file named after it, else the first that has it.
	const jobs = new Map();
	for (const file of argv.slice(1)) {
		const plist = record(ObjC.deepUnwrap($.NSDictionary.dictionaryWithContentsOfFile(file)) || null);
		const label = plist.Label;
		if (typeof label !== 'string' || !LABEL.test(label)) continue;
		const args = (Array.isArray(plist.ProgramArguments) ? plist.ProgramArguments : []).map((arg) =>
			typeof arg === 'string' ? arg : '',
		);
		let harness = null;
		if (label === 'ai.hermes.gateway' || label.startsWith('ai.hermes.gateway-')) harness = 'hermes';
		else if (label.startsWith('ai.openclaw.') && args.includes('gateway')) harness = 'openclaw';
		if (harness === null) continue;
		const named = file.endsWith('/' + label + '.plist');
		if (jobs.has(label) && (!named || jobs.get(label).named)) continue;
		jobs.set(label, {harness, label, args, env: record(plist.EnvironmentVariables), named});
	}
	// Files this program didn't expect, which it then fails on, leave out that gateway, not the scan.
	const gateways = [];
	for (const job of jobs.values()) {
		try {
			gateways.push(job.harness === 'openclaw' ? openclaw(job) : hermes(job));
		} catch (error) {}
	}
	// JSON.stringify escapes control characters; everything else past printable ASCII is escaped here.
	return JSON.stringify({gateways}).replace(/[^ -~]/g, (c) => '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4));
}`;

/**
 * The scan, as a device script ($1 launchctl, $2 the program above). Each user LaunchAgent whose label a
 * gateway may have (a backup such as *.plist.bak-* isn't one) gets launchctl's word on its job, of which
 * only the PID is printed: `<label><tab><PID>`, `stopped` (known, not running) or `not-loaded`. Then the
 * program reads those plists only, its error output dropped, as it could quote a file.
 */
const SCAN = String.raw`launchctl=$1 jxa=$2; set --
section jobs
for f in "$HOME"/Library/LaunchAgents/*.plist; do
	l=$(plutil -extract Label raw -o - "$f" 2>/dev/null) || continue
	case $l in *[!A-Za-z0-9._-]*) continue ;; ai.hermes.gateway | ai.hermes.gateway-* | ai.openclaw.*) ;; *) continue ;; esac
	set -- "$@" "$f"
	if o=$("$launchctl" list "$l" 2>/dev/null); then
		p=$(printf '%s\n' "$o" | sed -n "s/^$tab\"PID\" = \([0-9][0-9]*\);\$/\1/p" | head -n 1)
		printf '%s\t%s\n' "$l" "${'$'}{p:-stopped}"
	else
		printf '%s\tnot-loaded\n' "$l"
	fi
done
section scan
/usr/bin/osascript -l JavaScript -e "$jxa" "$HOME" "$@" 2>/dev/null || { echo 'Reading the gateways’ files failed' >&2; exit 3; }
finish`;

/**
 * Runs a device script on this Mac as a device runs it: /bin/sh with the script on its standard input,
 * in the clean environment DEVICE_SHELL gives one there, started as a fixed program and argument list.
 */
async function askHere(body: string, values: ReadonlyArray<string>): Promise<DeviceAnswer> {
	const user = os.userInfo().username;
	const env = [`HOME=${os.homedir()}`, `SHELL=${loginShell()}`, `USER=${user}`, `LOGNAME=${user}`];
	const script = deviceScript(body, values);
	const result = await run('/usr/bin/env', ['-i', ...env, '/bin/sh', '-s'], {}, LOCAL_TIMEOUT_MS, undefined, script);
	const answer = result.code === 0 ? readAnswer(result.stdout) : null;
	if (answer !== null) return {ok: true, ...answer};
	// Killed (its time or its output's size ran out), it gave no answer, as a device's ssh that was ended.
	const said = result.stderr.trim().split('\n').at(-1)?.trim();
	return {
		ok: false,
		unreachable: false,
		reason: result.code === null ? NO_ANSWER : said || 'The scan stopped before its end',
	};
}

/** An identifier the device sent: text without control characters, `max` long at most; else null. */
function identifier(value: unknown, max = MAX_ID_LENGTH): string | null {
	return typeof value === 'string' && value !== '' && value.length <= max && !/\p{Cc}/u.test(value) ? value : null;
}

/** A server's address the device sent: http or https, without a user name or password. */
function webAddress(value: unknown): string | null {
	const text = identifier(value, MAX_URL_LENGTH);
	if (text === null || !URL.canParse(text)) return null;
	const {protocol, username, password} = new URL(text);
	return (protocol === 'https:' || protocol === 'http:') && username === '' && password === '' ? text : null;
}

type Job = Pick<SoloCrewGateway, 'state' | 'pid'>;

/** launchctl's word on each job: `<label><tab><PID>`, `stopped` or `not-loaded`, the first for a label. */
function readJobs(text: string): Map<string, Job> {
	const jobs = new Map<string, Job>();
	for (const line of text.split('\n')) {
		const [label, said = ''] = line.split('\t');
		if (!isGatewayLabel(label) || jobs.has(label)) continue;
		if (/^[0-9]{1,10}$/.test(said)) jobs.set(label, {state: 'running', pid: Number(said)});
		else if (said === 'stopped' || said === 'not-loaded') jobs.set(label, {state: said, pid: null});
	}
	return jobs;
}

/** What a scan is read for: the server the window asked about and this Mac's claim records for that Mac. */
interface ScanContext {
	readonly apiUrl: string | null;
	readonly claimed: ReadonlyArray<SoloCrewClaimedAgent>;
	readonly device: SoloCrewDevice;
}

function readPlatform(
	value: unknown,
	gateway: Pick<SoloCrewGateway, 'harness' | 'discordApiUrl'>,
	apiUrl: string | null,
): SoloCrewGatewayPlatform | null {
	if (!isRecord(value)) return null;
	const platform = identifier(value.platform);
	const account = value.account === null ? null : identifier(value.account);
	if (platform === null || (account === null && value.account !== null)) return null;
	const {applicationId, error} = value;
	// OpenClaw has one Discord server address for all its Discord accounts; Hermes talks to Discord itself.
	const onThisServer =
		gateway.harness === 'openclaw' &&
		platform === 'discord' &&
		gateway.discordApiUrl !== null &&
		apiUrl !== null &&
		server(gateway.discordApiUrl) === server(apiUrl);
	return {
		platform,
		account,
		on: typeof value.on === 'boolean' ? value.on : null,
		state: identifier(value.state),
		// Hermes's error code: a word, never a message.
		error: typeof error === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(error) ? error : null,
		onThisServer,
		applicationId: typeof applicationId === 'string' && /^[0-9]{1,20}$/.test(applicationId) ? applicationId : null,
	};
}

function readAgent(
	value: unknown,
	gateway: Pick<SoloCrewGateway, 'harness' | 'label' | 'discordApiUrl'>,
	context: ScanContext,
): SoloCrewGatewayAgent | null {
	if (!isRecord(value) || !isGatewayAgentKey(value.key)) return null;
	const {key} = value;
	const platforms = Array.isArray(value.platforms)
		? value.platforms.flatMap((platform) => readPlatform(platform, gateway, context.apiUrl) ?? [])
		: null;
	const claimed = context.claimed.find(
		(record) => record.device === context.device && record.gateway === gateway.label && record.agent === key,
	);
	return {
		key,
		name: isGatewayAgentName(value.name) ? value.name : key,
		mainFolder: isAbsolutePathValue(value.mainFolder) ? value.mainFolder : null,
		platforms,
		claimed: claimed?.id ?? null,
	};
}

function readGateway(value: unknown, jobs: ReadonlyMap<string, Job>, context: ScanContext): SoloCrewGateway | null {
	if (!isRecord(value)) return null;
	const {harness, label, home} = value;
	if ((harness !== 'openclaw' && harness !== 'hermes') || !isGatewayLabel(label) || !isAbsolutePathValue(home)) {
		return null;
	}
	const discordApiUrl = harness === 'openclaw' ? webAddress(value.discordApiUrl) : null;
	const unreadable = value.problem === 'config-unreadable';
	const agents: Array<SoloCrewGatewayAgent> = [];
	for (const each of !unreadable && Array.isArray(value.agents) ? value.agents : []) {
		const agent = readAgent(each, {harness, label, discordApiUrl}, context);
		if (agent !== null && !agents.some((other) => other.key === agent.key)) agents.push(agent);
	}
	// launchctl wasn't asked about a label the program found but the script didn't: it isn't known there.
	const {state, pid} = jobs.get(label) ?? {state: 'not-loaded', pid: null};
	return {
		harness,
		label,
		state,
		pid,
		home,
		problem: unreadable ? 'config-unreadable' : null,
		reason: unreadable ? (UNREADABLE.get(value.reason) ?? 'Its config can’t be read') : null,
		discordApiUrl,
		agents,
	};
}

/**
 * A scan's answer, everything in it checked before use and what fails dropped: labels and keys by
 * pattern, paths absolute without control characters, names and IDs without them and capped, PIDs
 * digits, addresses parsed; one gateway per label, one agent per key.
 */
export function readScan(answer: {readonly sections: ReadonlyMap<string, string>}, context: ScanContext): SoloCrewScan {
	let parsed: unknown = null;
	try {
		parsed = JSON.parse(answer.sections.get('scan') ?? '');
	} catch {}
	if (!isRecord(parsed) || !Array.isArray(parsed.gateways)) {
		return {outcome: 'failed', reason: 'The scan’s answer couldn’t be read'};
	}
	const jobs = readJobs(answer.sections.get('jobs') ?? '');
	const gateways: Array<SoloCrewGateway> = [];
	for (const value of parsed.gateways) {
		const gateway = readGateway(value, jobs, context);
		if (gateway !== null && !gateways.some((other) => other.label === gateway.label)) gateways.push(gateway);
	}
	return {outcome: 'scanned', gateways};
}

/**
 * The gateways user LaunchAgents start on this Mac (`device` null) or a paired device, and their agents,
 * read there without changing anything; over SSH as every device script runs, or here in the same clean
 * environment. A device that can't be reached, or a script that fails, says why, as other device calls do.
 */
export async function scanAgents(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	apiUrl: string | null,
	claimed: ReadonlyArray<SoloCrewClaimedAgent>,
	setting: ClaimSetting,
): Promise<SoloCrewScan> {
	const values = [setting.launchctl, JXA];
	const answer = device === null ? await askHere(SCAN, values) : await askDevice(tools, paths, device, SCAN, values);
	if (!answer.ok) return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: answer.reason};
	return readScan(answer, {apiUrl, claimed, device: device?.id ?? THIS_MAC});
}

/** The window's picks, 1 to 50 exact {gateway, agent} records by pattern; null when any isn't one. */
export function readPicks(value: unknown): Array<SoloCrewClaimPick> | null {
	if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PICKS) return null;
	const picks: Array<SoloCrewClaimPick> = [];
	for (const each of value) {
		const pick = readExactPlainRecord({value: each, expectedKeys: ['gateway', 'agent']});
		if (pick === null || !isGatewayLabel(pick.gateway) || !isGatewayAgentKey(pick.agent)) return null;
		picks.push({gateway: pick.gateway, agent: pick.agent});
	}
	return picks;
}

/** A claim record before it is saved: what this Mac's own scan said of the agent. */
type ClaimDraft = Omit<SoloCrewClaimedAgent, 'id' | 'claimedAt'>;

/**
 * Scans the Mac again and reads each pick from that scan, never from what the window sent besides its
 * names. A Mac that can't be scanned, or a pick the scan doesn't list (its gateway or agent changed
 * since), refuses them all, saying why.
 */
export async function claimsFromScan(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	picks: ReadonlyArray<SoloCrewClaimPick>,
	setting: ClaimSetting,
): Promise<Array<ClaimDraft>> {
	const where = device === null ? 'this Mac' : device.name;
	const scan = await scanAgents(tools, paths, device, null, [], setting);
	if (scan.outcome !== 'scanned') throw new Error(`Couldn’t scan ${where}: ${scan.reason}`);
	return picks.map(({gateway, agent}): ClaimDraft => {
		const found = scan.gateways.find((each) => each.label === gateway);
		const named = found?.agents.find((each) => each.key === agent);
		if (found === undefined || named === undefined) {
			throw new Error(`${gateway} on ${where} doesn’t list ${agent} now; scan it again`);
		}
		const harness: SoloCrewGatewayHarness = found.harness;
		return {
			device: device?.id ?? THIS_MAC,
			harness,
			gateway,
			agent,
			name: named.name,
			mainFolder: named.mainFolder,
			home: found.home,
		};
	});
}

/** The records with the drafts added, each with a new ID and the time; one already claimed stays as it is. */
export function withClaims(
	records: ReadonlyArray<SoloCrewClaimedAgent>,
	drafts: ReadonlyArray<ClaimDraft>,
): Array<SoloCrewClaimedAgent> {
	const claimed = [...records];
	const claimedAt = new Date().toISOString();
	for (const draft of drafts) {
		const known = claimed.some(
			(record) => record.device === draft.device && record.gateway === draft.gateway && record.agent === draft.agent,
		);
		if (!known) claimed.push({id: randomUUID(), ...draft, claimedAt});
	}
	return claimed;
}
