// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: OpenClaw and Hermes agents SoloCrew takes in where they run. Owners run these gateways on their
// Macs already, each started at login by a user LaunchAgent and serving agents on chat platforms. A scan
// reads, on this Mac or on a paired device, which gateways launchd starts there, their agents, platforms
// and run state, and changes nothing: a fixed /bin/sh script, sent as every device script is
// (SoloCrewRemote), asks `launchctl list <label>` and runs one fixed JavaScript for Automation program,
// which reads plists, env files and configs with Foundation alone (never Apple events, which would ask
// for automation permission) and prints only the fields a scan returns, so no token and no other
// environment value leaves that Mac. A scan never runs openclaw, hermes or node: their CLIs write while they
// read a config, and take seconds to start. Claiming records an agent in this Mac's config.json, from a
// scan the app makes again itself, and nothing on its Mac changes. Adding a claimed OpenClaw agent whose bot
// is on this server to a crew (joinCrewOnDevice) is the one change made there: one setting, written with
// OpenClaw's own CLI, run with its gateway's own command line, never by editing its config here.

import {randomUUID} from 'node:crypto';
import net from 'node:net';
import {isDeepStrictEqual} from 'node:util';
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
import {askDevice, askHere, DEVICE_SETTING, type DeviceAnswer, type DeviceSetting} from '@electron/main/SoloCrewRemote';
import {
	type SoloCrewClaimedAgent,
	type SoloCrewClaimPick,
	type SoloCrewClaimUpdate,
	type SoloCrewCrewJoin,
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
	// What an OpenClaw gateway's environment is read for; nothing else of it is. DISCORD_BOT_TOKEN's value is
	// read here only for whether it is set, the application ID a token of this server's names and whether
	// another account has that token too: the token never leaves this Mac.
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
		// As OpenClaw takes them: the process environment first, then the .env of the folder the gateway runs in,
		// then the state folder's, then the config's env.vars. Only the token is read from the first .env:
		// OpenClaw takes no DISCORD_API_URL from that one, as a workspace's file may not move a server.
		const workspaceEnv = envLines(read(job.cwd.replace(/\/+$/, '') + '/.env'), ['DISCORD_BOT_TOKEN']);
		const dotenv = envLines(read(state + '/.env'), ['DISCORD_API_URL', 'DISCORD_BOT_TOKEN']);
		const fromEnv = (key) =>
			string(env[key]) ||
			string(workspaceEnv[key]) ||
			string(dotenv[key]) ||
			string(record(record(settings.env).vars)[key]);
		const discordApiUrl = fromEnv('DISCORD_API_URL');
		// Set, it gives a Discord channel its default account; its value is read here only for the application ID
		// a token of this server's names and whether another account has that token too (platform), and never
		// leaves this Mac.
		const discordBotToken = fromEnv('DISCORD_BOT_TOKEN');
		const discordToken = discordBotToken !== '';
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
		// The bindings OpenClaw routes by (an ACP one, type acp, routes nothing): the agent each points at, the
		// channel and account it names (none for the default account, * for every one), the account's ID
		// normalized, the community it names and whether it has roles. One scoped to a peer, guild, team or roles
		// gets its agent only some of the account's messages, the owner the rest.
		const routes = (Array.isArray(settings.bindings) ? settings.bindings : [])
			.filter((binding) => record(binding).type !== 'acp')
			.map((binding) => {
				const match = record(record(binding).match);
				const peer = match.peer != null ? record(match.peer) : null;
				// For members with one of its roles only.
				const roles = Array.isArray(match.roles) && match.roles.length > 0;
				// Narrowed to a guild, a team or roles.
				const narrowed = string(match.guildId) !== '' || string(match.teamId) !== '' || roles;
				// For every channel or group chat (peer ID *).
				const allChats =
					peer !== null && string(peer.id) === '*' && ['group', 'channel'].includes(string(peer.kind).toLowerCase());
				return {
					agent: agentId(record(binding).agentId),
					channel: string(match.channel).toLowerCase(),
					account: string(match.accountId) === '*' ? '*' : accountId(match.accountId),
					scoped: peer !== null || narrowed,
					// One for every channel or group chat of the account, which OpenClaw tries before the account's.
					everyChannel: allChats && !narrowed,
					guild: string(match.guildId),
					roles,
					// No peer, or one for every channel or group chat: a channel it names is never one SoloCrew makes.
					anyChannel: peer === null || allChats,
				};
			});
		// The bindings of a channel's account: those naming it (its ID normalized) or every account ('*').
		const routesFor = (channel, account) =>
			routes.filter(
				(route) => route.channel === channel && (route.account === accountId(account) || route.account === '*'),
			);
		// The agent OpenClaw routes a message in a community no binding names to, on a channel's account: the
		// first binding for every channel or group chat, then the first for the account alone, then the first
		// for every account, each of this account or every one ('*'), else the owner (its route tiers after a
		// peer's, a guild's and a team's, which name another community or chat).
		const newGuildAgent = (channel, account) => {
			const mine = routesFor(channel, account);
			const route =
				mine.find((each) => each.everyChannel) ||
				mine.find((each) => !each.scoped && each.account !== '*') ||
				mine.find((each) => !each.scoped);
			return route ? route.agent : owner;
		};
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
		const bound = (channel, account) => routesFor(channel, account).some((route) => !route.scoped);
		// One of a channel's accounts, which inherits its channel's settings, as OpenClaw merges them: its own
		// settings (null without an entry under accounts), and whether it is on (one that isn't there is off).
		const accountOf = (channel, account) => {
			const shared = record(channels[channel]);
			const accounts = record(shared.accounts);
			const own = has(accounts, account) ? record(accounts[account]) : null;
			const on =
				accountsOf(channel).includes(account) && shared.enabled !== false && (own === null || own.enabled !== false);
			return {shared, own, on};
		};
		// A Discord account's token as OpenClaw looks one up (resolveDiscordToken), as it is configured: the
		// account's own key when it has one, alone (an empty one is none, and the channel's isn't taken); else
		// the channel's, when set; else, for the default account, DISCORD_BOT_TOKEN. Text, or a reference, which
		// is never resolved here.
		const configuredToken = (account) => {
			const {shared, own} = accountOf('discord', account);
			if (own !== null && has(own, 'token')) return own.token;
			if (isSet(shared.token)) return shared.token;
			return accountId(account) === 'default' ? discordBotToken : '';
		};
		// That token's text, a 'Bot ' prefix dropped: none ('') for a reference.
		const tokenOf = (account) => string(configuredToken(account)).replace(/^Bot\s+/i, '');
		// One of an agent's accounts on a channel.
		const platform = (channel, account, agent) => {
			const {shared, own, on} = accountOf(channel, account);
			if (channel !== 'discord') return {platform: channel, account, on, state: null, error: null, applicationId: null};
			const id = own !== null && typeof own.applicationId === 'string' ? own.applicationId : shared.applicationId;
			const named = typeof id === 'string' && /^[0-9]{1,20}$/.test(id) ? id : null;
			// A token of this server's, <application ID>.<secret>, names its application: an application ID
			// the config names beside another's token is wrong, and one it doesn't name is the token's. Only the
			// ID is kept, and a token given by reference or file leaves the config's ID as it is.
			const token = tokenOf(account);
			const tokenApp = /^([0-9]{1,20})\.[^.\s]+$/.exec(token);
			let applicationId = named;
			if (tokenApp !== null) applicationId = named === null || named === tokenApp[1] ? tokenApp[1] : null;
			// OpenClaw runs one Discord account for a bot token and turns the others with that token off
			// (duplicate bot token), so this one may not be the one it runs when another that is on has its token.
			// ponytail: both accounts of a shared token are left out, though OpenClaw runs one (the first by
			// account ID of those whose token is the config's, else the environment's); model that order if
			// offering that one matters.
			const shares =
				token !== '' &&
				accountsOf(channel).some((other) => other !== account && accountOf(channel, other).on && tokenOf(other) === token);
			// A binding of the account with roles but no community, for another agent, with no peer or one for
			// every channel or group chat: OpenClaw tries it in every community (with that peer in its tier for
			// every chat, else in the account's or every account's), for members with one of its roles, so it
			// takes the owner's messages from this agent wherever the owner holds one, and the scan can't know the
			// owner's roles.
			// ponytail: such a binding blocks every community, though it reaches only those where the owner holds
			// its roles; checking the owner's roles in the chosen community would lift it.
			const roleBound = routesFor(channel, account).some(
				(route) => route.roles && route.guild === '' && route.agent !== agent && route.anyChannel,
			);
			// Whether a community added to its own settings reaches the agent: it has settings of its own (an
			// entry under accounts) and a token (OpenClaw never starts an account without one), no other account
			// that is on has its token, no binding with roles takes the owner's messages from it, and a community
			// no binding names routes to the agent.
			const newGuilds =
				own !== null &&
				isSet(configuredToken(account)) &&
				!shares &&
				!roleBound &&
				newGuildAgent(channel, account) === agent;
			// The communities whose every channel a binding of the account gives another agent: OpenClaw tries
			// those (a community's, its members' roles' too) before the account's own, so in one of them this
			// agent wouldn't answer, or not to everyone.
			const boundGuilds = [
				...new Set(
					routesFor(channel, account)
						.filter((route) => route.guild !== '' && route.anyChannel && route.agent !== agent)
						.map((route) => route.guild),
				),
			];
			return {platform: channel, account, on, state: null, error: null, applicationId, newGuilds, boundGuilds};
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
			return [...unique.values()].map(([channel, account]) => platform(channel, account, id));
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
			configFile,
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
		// The folder launchd runs the job in: its WorkingDirectory, else /.
		const directory = plist.WorkingDirectory;
		const cwd = typeof directory === 'string' && directory.startsWith('/') ? directory : '/';
		jobs.set(label, {harness, label, args, env: record(plist.EnvironmentVariables), cwd, named});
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
	const {applicationId, state, error, boundGuilds} = value;
	const discord = platform === 'discord';
	return {
		platform,
		account,
		on: typeof value.on === 'boolean' ? value.on : null,
		// Hermes's state and error codes: words, never a message.
		state: typeof state === 'string' && CODE.test(state) ? state : null,
		error: typeof error === 'string' && CODE.test(error) ? error : null,
		onThisServer: onServer && discord,
		applicationId: isSnowflake(applicationId) ? applicationId : null,
		...(discord && typeof value.newGuilds === 'boolean' && {newGuilds: value.newGuilds}),
		// Community IDs only, every one (the device's answer has a size limit of its own): a binding's guildId
		// that isn't one names no community.
		...(discord && Array.isArray(boundGuilds) && {boundGuilds: boundGuilds.filter(isSnowflake)}),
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
		// OpenClaw's alone: the device step holds OpenClaw's CLI to the file the scan read.
		...(harness === 'openclaw' && isAbsolutePathValue(value.configFile) && {configFile: value.configFile}),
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

/**
 * A claimed agent with what adding it to a crew saves, held as an agent's bot is to its owner and server:
 * each save names whose it is, which stays once recorded, so the Mac app never records a result under
 * another account, and a crew is recorded only with the account and bot it is for. Once its channel is
 * made, its crew, account and bot stay: that channel's overwrite and the setting are theirs. One that is in
 * its crew takes no other.
 */
export function withClaimUpdate(record: SoloCrewClaimedAgent, update: SoloCrewClaimUpdate): SoloCrewClaimedAgent {
	if (record.harness !== 'openclaw') throw new Error('Only an OpenClaw agent can be added to a crew yet');
	if (record.joined === true) throw new Error('This agent is in its crew already');
	if (update.ownerId === undefined || update.apiUrl === undefined) {
		throw new Error('A save for adding the agent to a crew names its owner and server');
	}
	const changes = (key: keyof SoloCrewClaimUpdate) =>
		update[key] !== undefined && record[key] !== undefined && update[key] !== record[key];
	if (changes('ownerId') || changes('apiUrl')) {
		throw new Error('This agent is being added to a crew by another account or on another server');
	}
	if (record.channelId !== undefined && (['guildId', 'channelId', 'account', 'botId'] as const).some(changes)) {
		throw new Error('This agent’s channel is made, so its crew, Discord account and bot stay');
	}
	const saved = {...record, ...update};
	const crew = saved.guildId !== undefined || saved.channelId !== undefined;
	if (crew && (saved.account === undefined || saved.botId === undefined)) {
		throw new Error('A crew is saved only with the agent’s Discord account and bot');
	}
	return saved;
}

/** How long the device step may take: OpenClaw's CLI starts node, up to three times, for each of its reads. */
const JOIN_TIMEOUT_MS = 300_000;
/**
 * When the device step's script ends itself, in seconds, before the Mac app gives up: over SSH no signal
 * comes when the session drops (it has no terminal), so nothing else would end the CLI it waits for.
 */
const JOIN_DEADLINE_S = JOIN_TIMEOUT_MS / 1000 - 20;
/**
 * The reload modes under which OpenClaw applies a change of an account's crews without restarting the
 * gateway: unset (OpenClaw's default, hybrid), hybrid and hot.
 */
const LIVE_RELOAD_MODES = ['unset', 'hybrid', 'hot'];
/**
 * A channel the dry run names before the server has made it: OpenClaw's validation doesn't depend on the
 * IDs.
 */
const STAND_IN = '0';
/** The longest text of OpenClaw's kept for one step: its last few lines. */
const MAX_SAID_LENGTH = 1_000;

/** The device step's values, from a record alone: never anything the window sends. */
interface CrewChange {
	readonly label: string;
	/** OpenClaw's paths for the account's settings and this crew among its allowed crews. */
	readonly account: string;
	readonly entry: string;
	/** The crew's setting: written at its entry as standard JSON, the entry absent then, and read back as is. */
	readonly setting: object;
}

/**
 * The record's crew in its OpenClaw account's allowed crews, where only its owner is listened to, the bot
 * answers every message in its own channel and, in the crew's other channels (`*`, as a crew with a channel
 * list answers in no other), when mentioned. Its values are what reading config.json checked: the label,
 * the account (isGatewayAccount, so a quoted bracket key holds it as it is) and snowflakes. A dry run names
 * a stand-in for a channel the server hasn't made yet. The setting goes at the crew's own entry, create-only:
 * OpenClaw refuses the write once that entry is there, so it never replaces settings that appeared after the
 * check, and a build without that option, which the check stops at first (JOIN), would refuse it and change
 * nothing. A quoted bracket key of digits stays an object key, in a parent the write makes too.
 */
function crewChange(record: SoloCrewClaimedAgent, dryRun: boolean): CrewChange {
	const {gateway: label, account, ownerId, guildId} = record;
	const channelId = record.channelId ?? (dryRun ? STAND_IN : undefined);
	if (record.harness !== 'openclaw' || !label.startsWith('ai.openclaw.')) {
		throw new Error('Only an OpenClaw agent can be added to a crew yet');
	}
	if (account === undefined || ownerId === undefined) throw new Error('The agent’s Discord account isn’t saved yet');
	if (guildId === undefined) throw new Error('The agent’s crew isn’t saved yet');
	if (channelId === undefined) throw new Error('The agent’s channel isn’t made yet');
	const setting = {
		users: [ownerId],
		requireMention: true,
		channels: {[channelId]: {requireMention: false}, '*': {requireMention: true}},
	};
	const settings = `channels.discord.accounts["${account}"]`;
	return {label, account: settings, entry: `${settings}.guilds["${guildId}"]`, setting};
}

/**
 * The device step, as a device script ($1 the gateway's label, $2 `dry` or `real`, $3 the account's path,
 * $4 this crew's entry in the account's allowed crews, `guilds`, whose path the script makes from the
 * account's, $5 the crew's setting, $6 the config file the Mac app's scan read for the gateway). The
 * gateway's LaunchAgent is read again here, as the scan takes it: the first plist with that label whose
 * ProgramArguments have the argument `gateway`, `<label>.plist` before the others, by name; refused when it
 * names a `Program` (launchd would run that instead) or has, after `gateway`, an option OpenClaw reads as its
 * own root option (`--profile`, `--container`), whose state the CLI would then miss (`--dev` there is the
 * gateway's own: a dev config at the same path). Its ProgramArguments up to `gateway` are OpenClaw's own
 * command line (for its env wrapper, `/bin/sh <wrapper> <env file> <node> <entry>`), run as launchd runs the
 * gateway: with the plist's EnvironmentVariables and in its WorkingDirectory, else `/` (OpenClaw reads a
 * `.env` there). First OpenClaw's `config file` has to name the file the scan read (the same file, by any
 * path or link to it), else `elsewhere`: the scan picks it by rules of its own, which don't follow every way
 * OpenClaw does (a root `--dev`, `OPENCLAW_HOME`, `OPENCLAW_PROFILE` alone). Then every read is OpenClaw's
 * `config get`, before the dry run and again before the write:
 * - the reload mode: only unset (OpenClaw's default, hybrid), hybrid or hot go on, under which OpenClaw
 *   applies the account's crews without restarting the gateway;
 * - the account's crews, which OpenClaw takes whole from its own settings when it has any (a shallow
 *   merge), else from the ones its gateway's Discord accounts share, and where a list that isn't empty keeps
 *   it from every crew it doesn't name: the change has to only add this crew, so an account with a list of
 *   its own (added to), or with none anywhere and a group policy of allowlist (OpenClaw's default) goes on;
 *   one without settings of its own (a new entry is a new account to OpenClaw), whose own list names a crew
 *   by anything but its ID (`keyed`), with the shared list, with a group policy of open and no list, or of
 *   disabled, stops;
 * - this crew's entry, read only in a list of the account's own (without one it can't be there): written
 *   only when there is none, so the step never changes settings it didn't make, and a try that wrote them
 *   and stopped finds them.
 * Then, for the check, `config set --help`, whose usage has to list `--expect-current-absent` (else `old`: a
 * build without it couldn't make the write), and the dry run; or the write, create-only (see crewChange), and
 * the read-back, which also follows a write that failed: OpenClaw may have applied one it reports failed. What
 * each step printed, every line marked with `|` so none reads as a section or the end, comes back: in full
 * for the reload mode, this crew's entry and the read-back (IDs only), the last lines for the dry run and the
 * write, and only error output for the other reads, whose settings stay on that Mac; with its exit code,
 * what stopped it (`found`), and whether the entry existed.
 * The script ends itself before the Mac app gives up (JOIN_DEADLINE_S), and the CLI it waits for with it.
 */
const JOIN = String.raw`label=$1 kind=$2 acct=$3 entry=$4 value=$5 config=$6; set --
guilds="$acct.guilds"
# A signal ends the script at once and the CLI it waits for: the Mac app's timeout here, or the script's own
# deadline (below), as over SSH none comes when the session drops (it has no terminal). sh runs a trap only
# once a foreground command ends, so each CLI runs in the background and is waited for.
child=
trap '[ -n "$child" ] && kill "$child" 2>/dev/null; exit 3' HUP INT TERM PIPE
case $kind in dry | real) ;; *) echo "That isn’t a step SoloCrew takes" >&2; exit 3 ;; esac
case $label in ai.openclaw.*) ;; *) echo "That isn’t an OpenClaw gateway" >&2; exit 3 ;; esac
plutil=/usr/bin/plutil
dir="$HOME/Library/LaunchAgents"
plist= gw=
for f in "$dir/$label.plist" "$dir"/*.plist; do
	[ -f "$f" ] && [ "$("$plutil" -extract Label raw -o - "$f" 2>/dev/null)" = "$label" ] || continue
	set --
	i=0 gw=
	while a=$("$plutil" -extract "ProgramArguments.$i" raw -expect string -n -o - "$f" 2>/dev/null && echo x); do
		a=${'$'}{a%x}
		if [ -n "$gw" ]; then
			case $a in --profile | --profile=* | --container | --container=*) gw=other ;; esac
		elif [ "$a" = gateway ]; then
			gw=gateway
		else
			set -- "$@" "$a"
		fi
		i=$((i + 1))
	done
	[ -n "$gw" ] && { plist=$f; break; }
done
[ -n "$plist" ] && [ $# -gt 0 ] || { echo "Its LaunchAgent doesn’t run an OpenClaw gateway any more" >&2; exit 3; }
if [ "$gw" != gateway ] || "$plutil" -extract Program raw -o - "$plist" >/dev/null 2>&1; then
	echo "Its LaunchAgent runs the gateway in a way SoloCrew doesn’t follow" >&2; exit 3
fi
keys=$("$plutil" -extract EnvironmentVariables raw -expect dictionary -o - "$plist" 2>/dev/null)
wd=$("$plutil" -extract WorkingDirectory raw -expect string -o - "$plist" 2>/dev/null) && [ -d "$wd" ] || wd=/
# The environment goes to the CLI through env(1), never into this shell, whose own variables a plist's
# could otherwise replace: env's assignments before OpenClaw's command line, the plist's first, then colours
# and OpenClaw's notes off, which env applies last.
set -- NO_COLOR=1 FORCE_COLOR=0 OPENCLAW_SUPPRESS_NOTES=1 "$@"
while IFS= read -r k; do
	case $k in '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;; esac
	v=$("$plutil" -extract "EnvironmentVariables.$k" raw -expect string -n -o - "$plist" 2>/dev/null && echo x) || continue
	set -- "$k=${'$'}{v%x}" "$@"
done <<EOF
$keys
EOF
# Only ever run as run()'s background job, which cd and exec then replace: $child is the CLI itself.
cli() { cd "$wd" || exit 1; exec /usr/bin/env "$@"; }
answers=$(mktemp -d /tmp/solocrew-join.XXXXXX) || { echo "Couldn’t make a folder for OpenClaw’s answers" >&2; exit 3; }
{ sleep ${JOIN_DEADLINE_S} && kill -TERM $$; } </dev/null >/dev/null 2>&1 &
watchdog=$!
# ponytail: killing the watchdog leaves its sleep to run out, holding no file and signalling nothing; a
# pkill -P "$watchdog" here would end it too, if those minutes ever matter.
trap 'kill "$watchdog" 2>/dev/null; rm -rf "$answers"' EXIT
run() {
	step=$1; shift
	"$@" >"$answers/$step.out" 2>"$answers/$step.err" </dev/null &
	child=$!
	wait "$child"
	echo $? >"$answers/$step.code"
	child=
}
# Whether a step's config get found its path set (0), unset (1, in any OpenClaw's words) or failed (2).
got() {
	[ "$(cat "$answers/$1.code")" = 0 ] && return 0
	grep -q -F -e 'valid but unset:' -e 'Config path not found:' "$answers/$1.out" "$answers/$1.err" && return 1
	return 2
}
word() { sed -n 's/^[[:space:]]*"\([A-Za-z]*\)"[[:space:]]*$/\1/p' "$answers/$1.out" | tail -n 1; }
empty() { [ "$(tr -d '[:space:]' <"$answers/$1.out")" = '{}' ]; }
show() { section "$1"; sed 's/^/|/' "$answers/$1.out"; }
steps='file reload own account shared policy root entry check write read'
# Each step's output, in full for the reload mode, this crew's entry, the read-back and a read that failed
# (OpenClaw's error then, not settings), the last lines for the dry run and the write, none for the other
# reads; then each step's last lines of error output, and the values, each step's exit code among them.
report() {
	for step in $steps; do
		[ -f "$answers/$step.code" ] || continue
		case $step in
			reload | entry | read | "$failed") show "$step" ;;
			check | write) section "$step"; sed 's/^/|/' "$answers/$step.out" | tail -n 200 ;;
		esac
	done
	for step in $steps; do
		[ -f "$answers/$step.code" ] && { section "$step-error"; sed 's/^/|/' "$answers/$step.err" | tail -n 5; }
	done
	section values
	say mode "$mode"
	say found "$found"
	say failed "$failed"
	say existed "$existed"
	for step in $steps; do
		[ -f "$answers/$step.code" ] && say "$step" "$(cat "$answers/$step.code")"
	done
}
# Stops before any change: what it found, or the read OpenClaw failed.
stop() { found=$1 failed=$2; report; finish; }
mode= found= failed= existed= listed=
# Every read below is of the config file this command line uses, which has to be the one the scan read: the
# scan picks it by rules of its own. -ef: the same file, by any path or link to it.
run file cli "$@" config file
[ "$(cat "$answers/file.code")" = 0 ] || stop unreadable file
used=$(sed -n '/[^[:space:]]/p' "$answers/file.out" | tail -n 1)
[ "$used" -ef "$config" ] || stop elsewhere
run reload cli "$@" config get gateway.reload.mode --json
got reload
case $? in 0) mode=$(word reload) ;; 1) mode=unset ;; esac
case $mode in ${LIVE_RELOAD_MODES.join(' | ')}) ;; *) report; finish ;; esac
run own cli "$@" config get "$guilds" --json
got own
case $? in
	0)
		if empty own; then :
		elif grep -q '^[[:space:]]*"[^"]*":' "$answers/own.out"; then
			listed=1
			# OpenClaw finds a crew's entry by its ID, then by its name's slug, then "*", and merges a name's entry
			# into the ID's: a new entry for the ID would override those settings for this crew. config get --json
			# indents the list's own keys by two spaces.
			sed -n 's/^  "\([^"]*\)":.*/\1/p' "$answers/own.out" | grep -q '[^0-9]' && stop keyed
		else stop unreadable own
		fi
		;;
	1)
		run account cli "$@" config get "$acct" --json
		got account
		case $? in 1) stop no-entry ;; 2) stop unreadable account ;; esac
		run shared cli "$@" config get channels.discord.guilds --json
		got shared
		case $? in 0) empty shared || stop shared ;; 2) stop unreadable shared ;; esac
		;;
	*) stop unreadable own ;;
esac
# The group policy, and the read it came from.
run policy cli "$@" config get "$acct.groupPolicy" --json
got policy
case $? in
	0) policy=$(word policy) from=policy ;;
	1)
		run root cli "$@" config get channels.discord.groupPolicy --json
		got root
		case $? in 0) policy=$(word root) from=root ;; 1) policy=allowlist ;; *) stop unreadable root ;; esac
		;;
	*) stop unreadable policy ;;
esac
case $policy in
	allowlist) ;;
	open) [ -n "$listed" ] || stop open ;;
	disabled) stop disabled ;;
	*) stop unreadable "$from" ;;
esac
if [ -n "$listed" ]; then
	run entry cli "$@" config get "$entry" --json
	got entry
	case $? in 0) existed=1 ;; 1) ;; *) stop unreadable entry ;; esac
fi
if [ "$kind" = dry ]; then
	# The write is create-only, which a dry run can't try (OpenClaw refuses a condition there): this build's
	# usage of config set, which lists every option, has to name it, so one without it stops here, before the
	# server's steps, not at the write.
	run help cli "$@" config set --help
	grep -q -F -e --expect-current-absent "$answers/help.out" || stop old
	run check cli "$@" config set "$entry" "$value" --strict-json --dry-run
else
	# Nothing ties the write to the rest of the config read above: OpenClaw's conditional write takes one path
	# and no batch, so a shared list added since those reads would be shadowed by the account's new one.
	[ -n "$existed" ] || run write cli "$@" config set "$entry" "$value" --strict-json --expect-current-absent
	run read cli "$@" config get "$entry" --json
fi
report
finish`;

type Answer = Extract<DeviceAnswer, {ok: true}>;

/**
 * What OpenClaw printed: colours and control characters off, anything shaped like a bot token or another
 * secret masked (a validation error can quote a value), its last five non-empty lines.
 */
function said(text: string): string {
	const lines = text
		.split('\n')
		.map((line) =>
			line
				// biome-ignore lint/suspicious/noControlCharactersInRegex: the terminal escapes OpenClaw may colour with.
				.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
				// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters never reach the page.
				.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
				// This server's (<application ID>.<secret>) and Discord's (three parts) bot tokens, and other long
				// secrets: an ID or a config path is never one such run.
				.replace(/\b([0-9]{1,20})\.[A-Za-z0-9_-]{16,}\b/g, '$1.…')
				.replace(/[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}/g, '…')
				.replace(/[A-Za-z0-9_+=-]{32,}/g, '…')
				.trim(),
		)
		.filter((line) => line !== '');
	return lines.slice(-5).join('\n').slice(-MAX_SAID_LENGTH);
}

/** The JSON a step printed: all of it, else from its first line that starts an object. */
function printedJson(text: string): unknown {
	const lines = text.split('\n');
	for (const from of [0, lines.findIndex((line) => line.startsWith('{'))]) {
		if (from < 0) continue;
		try {
			return JSON.parse(lines.slice(from).join('\n'));
		} catch {}
	}
	return undefined;
}

type Stopped = Extract<SoloCrewCrewJoin, {outcome: 'stopped'}>;

/**
 * Why the change wouldn't only add the crew, couldn't be made create-only (`old`), or would go to another
 * config file than the scan read (`elsewhere`), as the script says it.
 */
const FOUND = ['no-entry', 'keyed', 'shared', 'open', 'disabled', 'elsewhere', 'old'];

/** What the device step's answer (JOIN) comes to, every word OpenClaw's own. */
function readJoin(answer: Answer, change: CrewChange, dryRun: boolean): SoloCrewCrewJoin {
	// A value the script said, a step's exit code among them; '' for none.
	const value = (key: string) => answer.values.get(key)?.[0] ?? '';
	// What a step printed in its section, its marks off.
	const printed = (step: string) => (answer.sections.get(step) ?? '').replace(/^\|/gm, '');
	const saidIn = (step: string) => said(printed(step));
	// Why a step failed: its error output, else what it printed (OpenClaw's JSON error's message, from
	// `--json`), else its exit code.
	const why = (step: string) => {
		const failure = printedJson(printed(step));
		const message = isRecord(failure) && isRecord(failure.error) ? failure.error.message : undefined;
		return (
			saidIn(`${step}-error`) ||
			(typeof message === 'string' ? said(message) : '') ||
			saidIn(step) ||
			`OpenClaw’s command exited with ${value(step) || '?'}`
		);
	};
	const stopped = (step: Stopped['step'], text: string, found: string | null = null): Stopped => ({
		outcome: 'stopped',
		step,
		found,
		said: text,
	});
	// What stopped it, the config file's check among them, which comes before the reload mode is read.
	const found = value('found');
	if (FOUND.includes(found)) return stopped('account', '', found);
	if (found !== '') return stopped('account', why(value('failed')));
	const mode = value('mode');
	if (!LIVE_RELOAD_MODES.includes(mode)) {
		// A mode OpenClaw named that the change isn't made under, or none it could read.
		return value('reload') === '0' && mode !== ''
			? stopped('reload-mode', saidIn('reload'), mode)
			: stopped('reload-mode', why('reload'));
	}
	// The crew's entry is SoloCrew's only when it is exactly the setting the write gives: OpenClaw's config get
	// prints an entry as it was written (a crew's settings have no defaults), so another channel's rule, a
	// changed `*`, another user or roles make it someone else's, read back after a write or found before one.
	const holds = (step: string) => isDeepStrictEqual(printedJson(printed(step)), change.setting);
	const existed = value('existed') === '1';
	if (dryRun) {
		// Settings for the crew it didn't write: an earlier try's hold its channel, which a dry run before the
		// channel is made can't name.
		if (existed && !holds('entry')) return stopped('account', '', 'existing');
		return value('check') === '0' ? {outcome: 'checked', said: saidIn('check')} : stopped('dry-run', why('check'));
	}
	// No write ('') when the crew's entry was there already; a write that failed may still have been applied.
	const wrote = value('write');
	const failed = wrote !== '' && wrote !== '0';
	if (value('read') !== '0') return failed ? stopped('write', why('write')) : stopped('read-back', why('read'));
	if (holds('read')) {
		// Written, but not applied until the gateway restarts, which SoloCrew doesn't do.
		if (wrote === '0' && printed('write').includes('Restart the gateway to apply')) {
			return stopped('apply', saidIn('write'));
		}
		// Its words, else the error output of a write it reported failed.
		return {outcome: 'joined', said: wrote === '' ? '' : saidIn('write') || saidIn('write-error')};
	}
	if (existed) return stopped('account', '', 'existing');
	return failed ? stopped('write', why('write')) : stopped('read-back', saidIn('read'));
}

/**
 * Whether a fresh scan of the record's Mac (one the Mac app makes, with the record's server) still lists its
 * account as the window offered it, before the device step's check and again before its write: the
 * window's scan can be out of date, and the bot, the server or the agent a new crew reaches can change
 * behind an account. Its agent's `discord` account has to be on, on this server, reaching this agent from a
 * new crew (`newGuilds`), with the record's bot and a list of the crews bindings give other agents
 * (`boundGuilds`, which a fresh scan always has: without it nothing says the crew isn't one); else
 * `changed`. A binding that gives the record's crew to another agent outranks the account's own (`bound`).
 * When it may go on, the config file the scan read for the gateway, which the device step holds OpenClaw's
 * CLI to (a gateway without one is `changed`); a scan that failed stops it as the device step would, as
 * `device` or `gateway`.
 */
export function recheckJoin(
	scan: SoloCrewScan,
	record: SoloCrewClaimedAgent,
): SoloCrewCrewJoin | {readonly configFile: string} {
	if (scan.outcome !== 'scanned') {
		return {
			outcome: 'stopped',
			step: scan.outcome === 'unreachable' ? 'device' : 'gateway',
			found: null,
			said: said(scan.reason),
		};
	}
	const gateway = scan.gateways.find((each) => each.label === record.gateway);
	const platform = gateway?.agents
		.find((agent) => agent.key === record.agent)
		?.platforms?.find((each) => each.platform === 'discord' && each.account === record.account);
	const configFile = gateway?.configFile;
	const stopped = (found: string): Stopped => ({outcome: 'stopped', step: 'account', found, said: ''});
	if (
		configFile === undefined ||
		platform === undefined ||
		platform.on !== true ||
		!platform.onThisServer ||
		platform.newGuilds !== true ||
		platform.applicationId !== record.botId ||
		platform.boundGuilds === undefined
	) {
		return stopped('changed');
	}
	const {guildId} = record;
	return guildId !== undefined && platform.boundGuilds.includes(guildId) ? stopped('bound') : {configFile};
}

/**
 * The device step for a claimed agent's record on this Mac (`device` null) or a paired device, as every
 * device script runs there: checks, and unless `dryRun` writes and reads back, the record's crew in its
 * OpenClaw account's allowed crews (JOIN), with values from the record (crewChange) and `configFile`, the
 * config file the settings API's scan read for the gateway when it rechecked the account (recheckJoin).
 */
export async function joinCrewOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	record: SoloCrewClaimedAgent,
	dryRun: boolean,
	configFile: string,
): Promise<SoloCrewCrewJoin> {
	const change = crewChange(record, dryRun);
	const values = [
		change.label,
		dryRun ? 'dry' : 'real',
		change.account,
		change.entry,
		JSON.stringify(change.setting),
		configFile,
	];
	const answer =
		device === null
			? await askHere(JOIN, values, JOIN_TIMEOUT_MS)
			: await askDevice(tools, paths, device, JOIN, values, JOIN_TIMEOUT_MS);
	if (!answer.ok) {
		return {
			outcome: 'stopped',
			step: answer.unreachable ? 'device' : 'gateway',
			found: null,
			said: said(answer.reason),
		};
	}
	return readJoin(answer, change, dryRun);
}
