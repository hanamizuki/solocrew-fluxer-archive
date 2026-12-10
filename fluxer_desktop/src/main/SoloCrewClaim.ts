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
import net from 'node:net';
import {readExactPlainRecord} from '@electron/common/PlainRecord';
import type {DeviceTools} from '@electron/main/SoloCrewDevices';
import {
	isAbsolutePathValue,
	isGatewayAgentKey,
	isGatewayAgentName,
	isGatewayHarness,
	isGatewayLabel,
	isPlainText,
	isSameGatewayAgent,
	isSnowflake,
	type SoloCrewPaths,
	server,
} from '@electron/main/SoloCrewHome';
import {askDevice, askHere, DEVICE_SETTING, type DeviceSetting} from '@electron/main/SoloCrewRemote';
import {
	type SoloCrewClaimedAgent,
	type SoloCrewClaimPick,
	type SoloCrewDevice,
	type SoloCrewDeviceRecord,
	type SoloCrewGateway,
	type SoloCrewGatewayAgent,
	type SoloCrewGatewayPlatform,
	type SoloCrewScan,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

const MAX_PICKS = 50;
const MAX_ID_LENGTH = 128;
const MAX_URL_LENGTH = 1024;
// Hermes's code for a platform's state or last error: a word, never a message. The program checks it too.
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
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
	const CODE = ${CODE};
	// What an OpenClaw gateway's environment is read for (DISCORD_BOT_TOKEN only for whether it is set);
	// nothing else of it is.
	const OPENCLAW_ENV = ['OPENCLAW_STATE_DIR', 'OPENCLAW_CONFIG_PATH', 'OPENCLAW_PROFILE', 'OPENCLAW_WORKSPACE_DIR', 'DISCORD_API_URL', 'DISCORD_BOT_TOKEN'];
	// A channel with one of these keys of its own set has OpenClaw's implicit default account. Set as OpenClaw
	// counts it: text that isn't blank, or any other value but null (a secret reference, say).
	const TOKEN_KEYS = ['token', 'botToken', 'appToken', 'tokenFile'];
	const isSet = (value) => (typeof value === 'string' ? value.trim() !== '' : value !== undefined && value !== null);
	const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
	const record = (value) => (isObject(value) ? value : {});
	const string = (value) => (typeof value === 'string' ? value.trim() : '');
	// An ID as OpenClaw normalizes an agent's or an account's: trimmed, lowercase, any other run of characters
	// made '-', 64 at most; when nothing is left, main for an agent and default for an account.
	// ponytail: OpenClaw also takes an account ID of __proto__, prototype or constructor for default, which
	// no account is named; add it when one is.
	const normalId = (value, none) => {
		const id = string(value).toLowerCase();
		if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) return id;
		return id.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+/, '').replace(/-+$/, '').slice(0, 64) || none;
	};
	const agentId = (value) => normalId(value, 'main');
	const accountId = (value) => normalId(value, 'default');
	// OpenClaw follows $include at any depth, so a config with one anywhere isn't all there.
	const includes = (value) =>
		value !== null && typeof value === 'object' && (has(value, '$include') || Object.keys(value).some((key) => includes(value[key])));
	// A server's address as its scheme, host, port and path alone, trailing slashes dropped as OpenClaw drops
	// them: never a user name, password, query or fragment, which could hold a secret. One that doesn't read
	// as such an address throughout (a password with a space or a slash in it, say) is none.
	const serverAddress = (value) => {
		const match =
			/^(https?:\/\/)(?:[^\/?#\s\\@]*@)?([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?(\/[^?#\s\\@]*)?(?:[?#][^\s@]*)?$/i.exec(value);
		return match === null ? null : match[1] + match[2] + (match[3] || '') + (match[4] || '').replace(/\/+$/, '');
	};
	const userPath = (value) => (value.startsWith('~/') ? home + value.slice(1) : value);
	const read = (file) => {
		const body = $.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, null);
		return body.isNil() ? null : ObjC.unwrap(body);
	};
	const object = (body) => {
		try {
			const value = JSON.parse(body);
			return isObject(value) ? value : null;
		} catch (error) {
			return null;
		}
	};
	// A value as sh, dotenv, python-dotenv and YAML read one (after an env file's =, a YAML key's colon or a
	// list item's -): the text inside one pair of quotes, which a # comment may follow (in single quotes, '\''
	// is a quote, as OpenClaw writes one); else the text before a # that follows whitespace, which starts a
	// comment, trimmed.
	// ponytail: no escape inside quotes is undone (\" in double quotes, YAML's '' in single ones), and an
	// unquoted # without whitespace before it stays, where dotenv ends the value; undo them when a gateway's
	// files need it.
	const lineValue = (text) => {
		const quoted = /^\s*(["'])(.*?)\1\s*(?:#.*)?$/.exec(text);
		if (quoted === null) return text.replace(/\s+#.*$/, '').trim();
		return quoted[1] === "'" ? quoted[2].split("'\\''").join("'") : quoted[2];
	};
	// The KEY=value and export KEY=value lines of an env file, for these keys only; a line may end in \r\n.
	// dotenv and python-dotenv allow spaces around the =; a file sh sources (sourced) doesn't, as there such
	// a line assigns nothing.
	const envLines = (body, keys, sourced) => {
		const found = {};
		for (const line of (body || '').split(/\r?\n/)) {
			const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)(\s*)=(.*)$/.exec(line);
			if (match !== null && keys.includes(match[1]) && !(sourced && match[2] !== '')) {
				found[match[1]] = lineValue(match[3]);
			}
		}
		return found;
	};
	// Hermes's terminal settings in config.yaml: backend, cwd, docker_mount_cwd_to_workspace and
	// docker_volumes at the first indent under the top-level terminal block, the first of each, read as
	// values; and the items of docker_volumes as a block list (volumes), the - lines at its key's indent (as
	// PyYAML writes them) or deeper (as Hermes writes them), until a line indented less or the next key, each
	// read as a value. A flow-style list ([a, b]) is a value, so no volumes. A key may be quoted and have
	// spaces before its colon, as YAML allows.
	const terminal = (body) => {
		const found = {volumes: []};
		const lines = (body || '').split(/\r?\n/);
		const start = lines.findIndex((line) => /^(["']?)terminal\1\s*:\s*(#.*)?$/.test(line));
		if (start === -1) return found;
		let indent = -1;
		let list = false;
		for (const line of lines.slice(start + 1)) {
			if (/^\s*(#.*)?$/.test(line)) continue;
			const lead = /^\s*/.exec(line)[0].length;
			if (lead === 0) break;
			if (indent === -1) indent = lead;
			const item = list && lead >= indent ? /^\s*-(\s.*)?$/.exec(line) : null;
			if (item !== null) {
				found.volumes.push(lineValue(item[1] || ''));
				continue;
			}
			if (lead <= indent) list = false;
			const match =
				lead === indent
					? /^\s*(["']?)(backend|cwd|docker_mount_cwd_to_workspace|docker_volumes)\1\s*:(.*)$/.exec(line)
					: null;
			if (match === null || has(found, match[2])) continue;
			found[match[2]] = lineValue(match[3]);
			list = match[2] === 'docker_volumes' && found.docker_volumes === '';
		}
		return found;
	};
	// ., auto and cwd are Hermes's placeholders, not folders.
	const isFolder = (value) => value !== '' && value !== '.' && value !== 'auto' && value !== 'cwd';
	// An absolute path as Python's os.path.abspath writes one, and docker reads a mount's: no empty or .
	// part, each .. taking the part before it away, so no trailing slash but for / itself.
	const normal = (value) => {
		const parts = [];
		for (const part of value.split('/')) {
			if (part === '..') parts.pop();
			else if (part !== '' && part !== '.') parts.push(part);
		}
		return '/' + parts.join('/');
	};
	// Whether a folder is there, a link followed, as os.path.isdir says; not when this Mac won't say.
	const isDirectory = (file) => {
		const flag = Ref();
		return $.NSFileManager.defaultManager.fileExistsAtPathIsDirectory(file, flag) && flag[0] === true;
	};
	// A docker backend's folder on this Mac, as Hermes finds it. Its cwd is terminal.cwd, else TERMINAL_CWD,
	// else, with docker_mount_cwd_to_workspace on, MESSAGING_CWD; a relative one is none. With that mount on,
	// Hermes mounts at /workspace a cwd it takes for a host path, one under /Users/ or /home/ or an existing
	// folder whose path doesn't start with /workspace or /root: that folder. Without it, Hermes drops a cwd
	// under /Users/ or /home/. Any other is a path in the container: the host side of the volume holding it,
	// the innermost one, none when that one is a named volume (its host side no absolute path), which Docker
	// keeps in its own storage.
	// ponytail: with the mount on and no cwd at all, Hermes works in the folder it runs in, which isn't read
	// here: none.
	const dockerFolder = (cwd, settings, dotenv) => {
		// On as Hermes reads it: true in YAML 1.1 (true, yes, on or y, in any case), or 1.
		const mounted = /^(true|yes|on|y|1)$/i.test(string(settings.docker_mount_cwd_to_workspace));
		const messaging = string(dotenv.MESSAGING_CWD);
		const value = userPath(cwd || (mounted && isFolder(messaging) ? messaging : ''));
		if (!value.startsWith('/')) return null;
		const folder = normal(value);
		const user = folder.startsWith('/Users/') || folder.startsWith('/home/');
		if (mounted && (user || (isDirectory(folder) && !folder.startsWith('/workspace') && !folder.startsWith('/root')))) {
			return folder;
		}
		if (user) return null;
		let volume = null;
		for (const item of settings.volumes) {
			// host:container or host:container:mode, the container path absolute. Hermes skips an item without a
			// colon, so none is an anonymous volume.
			const parts = item.split(':');
			if ((parts.length !== 2 && parts.length !== 3) || !parts[1].startsWith('/')) continue;
			const container = normal(parts[1]);
			const holds = folder === container || folder.startsWith(container + '/');
			if (holds && (volume === null || container.length > volume.container.length)) {
				volume = {host: userPath(parts[0]), container};
			}
		}
		if (volume === null || !volume.host.startsWith('/')) return null;
		return normal(volume.host + folder.slice(volume.container.length));
	};

	const openclaw = (job) => {
		const env = {};
		for (const key of OPENCLAW_ENV) if (typeof job.env[key] === 'string') env[key] = job.env[key];
		// OpenClaw's env wrapper (/bin/sh <name>-env-wrapper.sh <env file> …, or without /bin/sh as older
		// versions wrote it) sources the env file before it execs the gateway, so that file's values win.
		const at = job.args[0] === '/bin/sh' ? 1 : 0;
		const envFile = job.args[at + 1] || '';
		if ((job.args[at] || '').endsWith('-env-wrapper.sh') && envFile.startsWith('/')) {
			Object.assign(env, envLines(read(envFile), OPENCLAW_ENV, true));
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
		let config = object(body);
		// Why it can't be read, as a code the Mac app words.
		let reason = null;
		if (body === null) reason = $.NSFileManager.defaultManager.fileExistsAtPath(configFile) ? 'unreadable' : 'missing';
		else if (config === null) reason = 'not-json';
		else if (includes(config)) reason = 'include';
		if (reason !== null) config = null;
		const settings = record(config);
		// The process environment first, then the state folder's .env, then the config's env.vars.
		const dotenv = envLines(read(state + '/.env'), ['DISCORD_API_URL', 'DISCORD_BOT_TOKEN']);
		const fromEnv = (key) =>
			string(env[key]) || string(dotenv[key]) || string(record(record(settings.env).vars)[key]);
		const discordApiUrl = fromEnv('DISCORD_API_URL');
		// Whether it is set, never its value: it gives a Discord channel its default account.
		const discordToken = fromEnv('DISCORD_BOT_TOKEN') !== '';
		// The roster is agents.entries (current OpenClaw), else agents.list, even an empty one; with neither,
		// one implicit agent main. Each entry is an object, its ID normalized, the first of each ID kept.
		const agents = record(settings.agents);
		const implicit = !has(agents, 'entries') && !has(agents, 'list');
		const entries = record(agents.entries);
		const listed = has(agents, 'entries')
			? Object.keys(entries).filter((id) => isObject(entries[id])).map((id) => ({id, entry: entries[id]}))
			: (Array.isArray(agents.list) ? agents.list : []).filter(isObject).map((entry) => ({id: entry.id, entry}));
		const roster = [];
		for (const {id, entry} of implicit ? [{id: 'main', entry: {}}] : listed) {
			const key = agentId(id);
			if (!roster.some((other) => other.id === key)) roster.push({id: key, entry});
		}
		// The owner, OpenClaw's default agent: the one entry marked default: true (unless agents.ownership is
		// explicit), else the only entry, else the implicit main; none for several entries without one marked,
		// or an explicit empty roster.
		const marked = agents.ownership === 'explicit' ? [] : listed.filter(({entry}) => entry.default === true);
		let owner = implicit ? 'main' : null;
		if (marked.length === 1) owner = agentId(marked[0].id);
		else if (listed.length === 1) owner = agentId(listed[0].id);
		// The gateway starts a channel the config doesn't have, from its environment alone, only when run with
		// --ambient-channels (or its deprecated alias, --dev-ambient-channels), which a service install never
		// writes: then DISCORD_BOT_TOKEN, the one channel variable read here, gives it Discord as though the
		// config had that channel.
		const channels = {...record(settings.channels)};
		const ambient = job.args.includes('--ambient-channels') || job.args.includes('--dev-ambient-channels');
		if (ambient && discordToken && !has(channels, 'discord')) channels.discord = {};
		// The bindings OpenClaw routes by (an ACP one, type acp, routes nothing): the agent each points at, and
		// the channel and account it names (none for the default account, * for every one), the account's ID
		// normalized. One scoped to a peer, guild, team or roles gets its agent only some of the account's
		// messages, the owner the rest.
		const routes = (Array.isArray(settings.bindings) ? settings.bindings : [])
			.filter((binding) => record(binding).type !== 'acp')
			.map((binding) => {
				const match = record(record(binding).match);
				return {
					agent: agentId(record(binding).agentId),
					channel: string(match.channel).toLowerCase(),
					account: string(match.accountId) === '*' ? '*' : accountId(match.accountId),
					scoped:
						(has(match, 'peer') && match.peer !== null) ||
						string(match.guildId) !== '' ||
						string(match.teamId) !== '' ||
						(Array.isArray(match.roles) && match.roles.length > 0),
				};
			});
		const accountsOf = (channel) => {
			// A channel the config doesn't have has no accounts.
			if (!has(channels, channel)) return [];
			const shared = record(channels[channel]);
			const ids = Object.keys(record(shared.accounts));
			const token = TOKEN_KEYS.some((key) => isSet(shared[key])) || (channel === 'discord' && discordToken);
			if (token && !ids.includes('default')) ids.push('default');
			return ids;
		};
		// Whether an unscoped binding names a channel's account, whatever agent it points at.
		const bound = (channel, account) =>
			routes.some(
				(route) =>
					!route.scoped && route.channel === channel && (route.account === accountId(account) || route.account === '*'),
			);
		// An account inherits its channel's settings, as OpenClaw merges them; one that isn't there is off.
		const platform = (channel, account) => {
			const shared = record(channels[channel]);
			const accounts = record(shared.accounts);
			const own = has(accounts, account) ? record(accounts[account]) : null;
			const id = own !== null && typeof own.applicationId === 'string' ? own.applicationId : shared.applicationId;
			return {
				platform: channel,
				account,
				on: accountsOf(channel).includes(account) && shared.enabled !== false && (own === null || own.enabled !== false),
				state: null,
				error: null,
				applicationId: channel === 'discord' && typeof id === 'string' && /^[0-9]{1,20}$/.test(id) ? id : null,
			};
		};
		const platformsOf = (id) => {
			const pairs = [];
			for (const {agent, channel, account} of routes) {
				if (agent !== id || channel === '') continue;
				const accounts = accountsOf(channel);
				// Every account for *; else the one named, as OpenClaw looks one up: the channel's account of exactly
				// that ID, else the first whose ID is that once normalized, as the channel spells it; else that ID.
				const keys = Object.keys(record(record(channels[channel]).accounts));
				const named = keys.includes(account) ? account : keys.find((each) => accountId(each) === account);
				if (account === '*') for (const each of accounts) pairs.push([channel, each]);
				else pairs.push([channel, named || account]);
			}
			// The owner gets every account no unscoped binding names too: without bindings, every account of every
			// channel.
			if (id === owner) {
				for (const channel of Object.keys(channels)) {
					for (const account of accountsOf(channel)) if (!bound(channel, account)) pairs.push([channel, account]);
				}
			}
			// Each channel and account once, where it is first named.
			const unique = new Map(pairs.map(([channel, account]) => [channel + '\n' + account, [channel, account]]));
			return [...unique.values()].map(([channel, account]) => platform(channel, account));
		};
		// The owner's folder, without one of its own: OpenClaw's default workspace, <state folder>/workspace
		// whichever way the state folder was found. Another entry without its own gets none: OpenClaw derives
		// it from rules that depend on the config's history, and a wrong folder is worse than none.
		const mainOf = (id, entry) =>
			userPath(string(entry.workspace)) ||
			(id === owner
				? userPath(string(record(agents.defaults).workspace)) || value('OPENCLAW_WORKSPACE_DIR') || state + '/workspace'
				: '');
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
							mainFolder: mainOf(id, entry) || null,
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
		// The profile Hermes calls default: the one in ~/.hermes, whose gateway has the bare label wherever
		// HERMES_HOME says it is (Hermes writes it with symlinks resolved, so a linked ~/.hermes isn't named).
		const isDefault = job.label === 'ai.hermes.gateway' || hermesHome === home + '/.hermes';
		const folder = hermesHome.split('/').pop();
		const dotenv = envLines(read(hermesHome + '/.env'), ['TERMINAL_ENV', 'TERMINAL_CWD', 'MESSAGING_CWD']);
		const settings = terminal(read(hermesHome + '/config.yaml'));
		const backend = (string(settings.backend) || string(dotenv.TERMINAL_ENV) || 'local').toLowerCase();
		// A local backend works in a folder here: terminal.cwd, else TERMINAL_CWD, else MESSAGING_CWD. Any other
		// but docker (ssh, modal, ...) works elsewhere: none here.
		const cwds = [settings.cwd || '', string(dotenv.TERMINAL_CWD)];
		let mainFolder = null;
		if (backend === 'local') {
			const cwd = [...cwds, string(dotenv.MESSAGING_CWD)].find(isFolder);
			if (cwd !== undefined) mainFolder = userPath(cwd);
		} else if (backend === 'docker') mainFolder = dockerFolder(cwds.find(isFolder), settings, dotenv);
		// The status file a running gateway keeps. api_server and the webhooks are local endpoints, not chats,
		// and a profile:platform key is another profile's, in a gateway that serves several. Each platform's
		// state and error as codes, never its error message: Hermes keeps an exception's text there, which can
		// quote a token.
		const status = object(read(hermesHome + '/gateway_state.json'));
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
								state: typeof each.state === 'string' && CODE.test(each.state) ? each.state : null,
								error: typeof each.error_code === 'string' && CODE.test(each.error_code) ? each.error_code : null,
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
			agents: [
				{
					key: isDefault ? 'default' : folder,
					name: isDefault ? 'hermes' : folder,
					mainFolder,
					platforms,
				},
			],
		};
	};

	// One gateway per label: the file named after it, else the first that has it.
	const jobs = new Map();
	for (const file of argv.slice(1)) {
		const plist = record(ObjC.deepUnwrap($.NSDictionary.dictionaryWithContentsOfFile(file)));
		// The script took only plists whose label a gateway may have; the Mac app checks it again.
		const label = plist.Label;
		if (typeof label !== 'string') continue;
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
	return JSON.stringify({gateways}).replace(/[^ -~]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}`;

/**
 * The scan, as a device script ($1 launchctl, $2 the program above). Each user LaunchAgent whose label a
 * gateway may have (a backup such as *.plist.bak-* isn't one) gets launchctl's word on its job, of which
 * only the PID is printed: `<label><tab><PID>` or `stopped` (known, not running); a job launchd doesn't
 * know gets no line. Then the program reads those plists only, its error output dropped, as it could
 * quote a file.
 */
const SCAN = String.raw`launchctl=$1 jxa=$2; set --
section jobs
for f in "$HOME"/Library/LaunchAgents/*.plist; do
	l=$(plutil -extract Label raw -o - "$f" 2>/dev/null) || continue
	case $l in *[!A-Za-z0-9._-]*) continue ;; ai.hermes.gateway | ai.hermes.gateway-* | ai.openclaw.*) ;; *) continue ;; esac
	set -- "$@" "$f"
	o=$("$launchctl" list "$l" 2>/dev/null) || continue
	p=$(printf '%s\n' "$o" | sed -n "s/^$tab\"PID\" = \([0-9][0-9]*\);\$/\1/p" | head -n 1)
	printf '%s\t%s\n' "$l" "${'$'}{p:-stopped}"
done
section scan
/usr/bin/osascript -l JavaScript -e "$jxa" "$HOME" "$@" 2>/dev/null || { echo 'Reading the gateways’ files failed' >&2; exit 3; }
finish`;

/** An identifier the device sent: text without control characters, `max` long at most; else null. */
function identifier(value: unknown, max = MAX_ID_LENGTH): string | null {
	return isPlainText(value, max) ? value : null;
}

/** A server's address the device sent: http or https, without a user name or password. */
function webAddress(value: unknown): string | null {
	const text = identifier(value, MAX_URL_LENGTH);
	const url = text === null ? null : URL.parse(text);
	if (url === null) return null;
	const {protocol, username, password} = url;
	return (protocol === 'https:' || protocol === 'http:') && username === '' && password === '' ? text : null;
}

/** Whether an address webAddress took names the Mac it is used on: localhost, 127.0.0.0/8 or ::1. */
function isLoopback(address: string): boolean {
	const {hostname} = new URL(address);
	return hostname === 'localhost' || hostname === '[::1]' || (net.isIPv4(hostname) && hostname.startsWith('127.'));
}

type Job = Pick<SoloCrewGateway, 'state' | 'pid'>;

/** launchctl's word on each job: `<label><tab><PID>` or `stopped`, the first for a label. */
function readJobs(text: string): Map<string, Job> {
	const jobs = new Map<string, Job>();
	for (const line of text.split('\n')) {
		const [label, said = ''] = line.split('\t');
		if (!isGatewayLabel(label) || jobs.has(label)) continue;
		if (/^[0-9]{1,10}$/.test(said)) jobs.set(label, {state: 'running', pid: Number(said)});
		else if (said === 'stopped') jobs.set(label, {state: said, pid: null});
	}
	return jobs;
}

/** What a scan is read for: the server the window asked about and this Mac's claim records for that Mac. */
interface ScanContext {
	readonly apiUrl: string | null;
	readonly claimed: ReadonlyArray<SoloCrewClaimedAgent>;
	readonly device: SoloCrewDevice;
}

/** A platform the device sent; `onServer`: its gateway's Discord server is the one the window asked about. */
function readPlatform(value: unknown, onServer: boolean): SoloCrewGatewayPlatform | null {
	if (!isRecord(value)) return null;
	const platform = identifier(value.platform);
	const account = identifier(value.account);
	if (platform === null || (account === null && value.account !== null)) return null;
	const {applicationId, state, error} = value;
	return {
		platform,
		account,
		on: typeof value.on === 'boolean' ? value.on : null,
		// Hermes's state and error codes: words, never a message.
		state: typeof state === 'string' && CODE.test(state) ? state : null,
		error: typeof error === 'string' && CODE.test(error) ? error : null,
		onThisServer: onServer && platform === 'discord',
		applicationId: isSnowflake(applicationId) ? applicationId : null,
	};
}

function readAgent(
	value: unknown,
	label: string,
	onServer: boolean,
	context: ScanContext,
): SoloCrewGatewayAgent | null {
	if (!isRecord(value) || !isGatewayAgentKey(value.key)) return null;
	const {key} = value;
	const platforms = Array.isArray(value.platforms)
		? value.platforms.flatMap((platform) => readPlatform(platform, onServer) ?? [])
		: null;
	const claimed = context.claimed.find((record) =>
		isSameGatewayAgent(record, {device: context.device, gateway: label, agent: key}),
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
	if (!isGatewayHarness(harness) || !isGatewayLabel(label) || !isAbsolutePathValue(home)) return null;
	const discordApiUrl = harness === 'openclaw' ? webAddress(value.discordApiUrl) : null;
	// OpenClaw has one Discord server address for all its Discord accounts; Hermes talks to Discord itself.
	// A loopback address on a paired device is that device, never a server on this Mac the window may use.
	const onServer =
		discordApiUrl !== null &&
		context.apiUrl !== null &&
		server(discordApiUrl) === server(context.apiUrl) &&
		(context.device === THIS_MAC || !isLoopback(discordApiUrl));
	const unreadable = value.problem === 'config-unreadable';
	const agents = new Map<string, SoloCrewGatewayAgent>();
	for (const each of !unreadable && Array.isArray(value.agents) ? value.agents : []) {
		const agent = readAgent(each, label, onServer, context);
		if (agent !== null && !agents.has(agent.key)) agents.set(agent.key, agent);
	}
	// No line for its label: launchd doesn't know the job, or launchctl wasn't asked about it (a label the
	// program found but the script didn't).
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
		agents: [...agents.values()],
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
	const gateways = new Map<string, SoloCrewGateway>();
	for (const value of parsed.gateways) {
		const gateway = readGateway(value, jobs, context);
		if (gateway !== null && !gateways.has(gateway.label)) gateways.set(gateway.label, gateway);
	}
	return {outcome: 'scanned', gateways: [...gateways.values()]};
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
	setting: DeviceSetting = DEVICE_SETTING,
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
	setting: DeviceSetting = DEVICE_SETTING,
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
		return {
			device: device?.id ?? THIS_MAC,
			harness: found.harness,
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
		const known = claimed.some((record) => isSameGatewayAgent(record, draft));
		if (!known) claimed.push({id: randomUUID(), ...draft, claimedAt});
	}
	return claimed;
}
