// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: connectors, the MCP servers a config name's agents reach (Figma, Notion, Sentry…). Each config name
// has one list, configs/<name>/connectors.json in the SoloCrew folder, which its git sync brings to every
// Mac: names, addresses, commands and the names of keys (`${NAME}`), never a secret. The app writes the
// list into each Claude config of that name it manages with Claude Code's own `claude mcp add-json -s
// user`, and Claude Code signs in itself (`claude mcp login`), keeping its tokens where it keeps them; the
// config's .solocrew-connectors.json, a file of that Mac's alone, names the servers the app wrote there with
// a fingerprint of each, so a server of the user's own, or one changed since, is never changed. No local MCP
// proxy or gateway: a vendor such as Figma lets
// only known clients like Claude Code sign in. claude runs in an empty folder of the app's, never an
// agent's, which Claude Code doesn't trust, so it starts no server's program to check it. On this Mac the
// app runs claude itself; on a device fixed scripts do, with paths and texts only as their values. What a
// sign-in prints, its addresses and the redirect that comes back are never logged.

import {type ChildProcess, spawn} from 'node:child_process';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {isPlainRecord} from '@electron/common/PlainRecord';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import {type DeviceTools, deviceKey, MAX_REASON_LENGTH, sshArgs} from '@electron/main/SoloCrewDevices';
import {isDirectory, isPlainText, type SoloCrewPaths, soloCrewPaths} from '@electron/main/SoloCrewHome';
import {isKeyEnv, type KeyPair, keysVariable, MAX_PAIRS_BYTES, readKeyHere} from '@electron/main/SoloCrewKeys';
import {
	askDevice,
	DEVICE_SETTING,
	DEVICE_SHELL,
	type DeviceAnswer,
	deviceScript,
	KNOWN_CONFIG,
} from '@electron/main/SoloCrewRemote';
import {
	PROBE_SCRIPT,
	type RunResult,
	recentToolchain,
	resolveClaudeStateFile,
	run,
	toolEnvironment,
	writeModePreservingAtomically,
} from '@electron/main/SoloCrewSprite';
import {catalogUrl, SOLOCREW_CONNECTOR_CATALOG} from '@fluxer/desktop_ipc/src/SoloCrewConnectorCatalog';
import {
	isConfigName,
	type SoloCrewConfigApplied,
	type SoloCrewConnectorChange,
	type SoloCrewConnectorEntry,
	type SoloCrewConnectorInput,
	type SoloCrewConnectorLogin,
	type SoloCrewConnectorLoginStatus,
	type SoloCrewConnectorPreview,
	type SoloCrewConnectorServer,
	type SoloCrewConnectorSource,
	type SoloCrewConnectorStatus,
	type SoloCrewConnectors,
	type SoloCrewConnectorTransport,
	type SoloCrewDeviceRecord,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const logger = createChildLogger('SoloCrewConnectors');

const LIST_FILE = 'connectors.json';
/** The servers the app wrote into a config, kept in it: that Mac's alone (the SoloCrew folder's git leaves it out). */
export const CONNECTOR_RECORD = '.solocrew-connectors.json';
// Letters, digits, - and _: never a plugin's `plugin:…` server nor a claude.ai account's `claude.ai …`, and
// safe in a JSON string and a shell value as it is. Not __proto__, which an object's key can't be, and never
// starting with -, which claude would read as an option.
const CONNECTOR_NAME = /^(?!__proto__$)[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
// A record's fingerprint of a server the app wrote: the SHA-256 of its settings as Claude Code reads them.
const FINGERPRINT = /^[0-9a-f]{64}$/;
const CATALOG_ID = /^[a-z0-9-]{1,40}$/;
// `${NAME}`: a key, which Claude Code fills in from its environment, where an agent's start puts the keys the
// user set (SoloCrewKeys); NAME as the key store names one (isKeyName), so every key can be set there.
const REFERENCE = /\$\{([A-Z][A-Z0-9_]{0,63})\}/g;
// What may stand around the keys in a header's or variable's value (`Bearer ${TOKEN}`, `${USER}:${PASS}`):
// a few letters and separators, nothing that could be a secret.
const FIXED_TEXT = /^[A-Za-z :=,;._-]{0,24}$/;
const HEADER_NAME = /^(?!__proto__$)[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
const VARIABLE_NAME = /^(?!__proto__$)[A-Za-z_][A-Za-z0-9_]{0,99}$/;
// A sign-in's whole life, and how long it waits for claude to say where to sign in.
const LOGIN_MS = 10 * 60_000;
const URL_MS = 60_000;
const LIST_MS = 90_000;
const WRITE_MS = 120_000;
const MAX_LOGIN_OUTPUT = 1024 * 1024;

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
// Config and connector names are ASCII and compare ignoring case, as macOS's default volume does.
const fold = (name: string) => name.toLowerCase();
const gone = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
const hasControl = (text: string) => /\p{Cc}/u.test(text);
const shown = (name: string) => `configs/${name}/${LIST_FILE}`;
const unreadable = (name: string) => `${shown(name)} isn’t a list SoloCrew can read`;
const FOLDER_GONE = 'Its folder was made a link or taken away since it was read, so its connectors weren’t written';

// What takes turns here, by key: a list's changes (read, change, write and apply), by its name ignoring case;
// writing a config's connectors and record, here by its folder, on a device by the device, so two applies or
// an apply and an adoption never record over each other. Apart from the settings API's shared queue.
// ponytail: this Mac's turns only; two Macs applying one device's config at the same moment could leave a
// server both added recorded by neither, which then shows as the user's own (a conflict), never removed.
const turns = new Map<string, Promise<unknown>>();

function inTurn<T>(key: string, task: () => Promise<T>): Promise<T> {
	const next = (turns.get(key) ?? Promise.resolve()).then(task, task);
	const tail = next.catch(() => undefined);
	turns.set(key, tail);
	void tail.then(() => {
		if (turns.get(key) === tail) turns.delete(key);
	});
	return next;
}

const listTurn = (name: string) => `list:${fold(name)}`;
// A folder's real path (realpath gives each name the case the disk has), so `steward` and `Steward`, one folder on
// a volume that ignores case, are one; a folder that isn't there yet, the path as given.
const realFolder = (folder: string) => fs.realpath(folder).catch(() => folder);
// By its real path, so one folder spelled two ways takes one turn.
const hereTurn = async (folder: string) => `here:${await realFolder(folder)}`;
const deviceTurn = (device: SoloCrewDeviceRecord) => `device:${device.id}`;

/** A connector of a list, as it is checked: what is written into Claude Code comes from these fields alone. */
export interface Connector {
	readonly name: string;
	readonly transport: SoloCrewConnectorTransport;
	readonly url?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly command?: string;
	readonly args?: ReadonlyArray<string>;
	readonly env?: Readonly<Record<string, string>>;
	readonly catalog?: string;
}

function isServerUrl(value: unknown): value is string {
	if (typeof value !== 'string' || value.length > 2048 || /\s/.test(value) || hasControl(value)) return false;
	try {
		const url = new URL(value);
		if (url.username !== '' || url.password !== '') return false;
		if (url.protocol === 'https:') return url.hostname !== '';
		// With a port given, :80 too, which the parsed address drops as http's own.
		return (
			url.protocol === 'http:' &&
			['localhost', '127.0.0.1'].includes(url.hostname) &&
			(url.port !== '' || /^http:\/\/[^/?#]*:\d+(?:[/?#]|$)/i.test(value))
		);
	} catch {
		return false;
	}
}

/** Why a header's or variable's values aren't each made of keys and fixed text, or null when they are. */
function keyedValues(value: unknown, names: RegExp, what: string): string | null {
	if (!isPlainRecord(value)) return `its ${what}s aren’t names with values`;
	for (const [key, text] of Object.entries(value)) {
		// A name that isn't one, or looks like a secret, may be a whole header or a value put in its place: it is never
		// quoted, as a list's problems reach the window.
		if (!names.test(key)) return `one of its ${what}s has a name that isn’t one`;
		const named = looksSecret(key) ? `one of its ${what}s` : `the ${what} ${key}`;
		if (typeof text !== 'string') return `${named} isn’t a name with a value`;
		const keys = text.match(REFERENCE) ?? [];
		if (keys.length === 0 || !FIXED_TEXT.test(text.replace(REFERENCE, ''))) {
			return `${named} holds a value of its own: it needs a key, written \${NAME}`;
		}
	}
	return null;
}

/**
 * Whether an address or a program's word holds what looks like a secret outside its keys: a password in an
 * address, a UUID, or a run of 20 or more letters and digits with both (an API key, a token in a path).
 * Claude Code fills `${NAME}` in addresses and args too, so such a value can always be a key instead.
 * ponytail: a heuristic; a short password, or a token without digits, passes; a long versioned word is
 * refused. A per-vendor secret scanner if it misses or refuses too much.
 */
function looksSecret(text: string): boolean {
	const rest = text.replace(REFERENCE, '');
	if (/:\/\/[^/@\s]*:[^/@\s]*@/.test(rest)) return true;
	if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(rest)) return true;
	return rest.split(/[^A-Za-z0-9]+/).some((run) => run.length >= 20 && /[0-9]/.test(run) && /[A-Za-z]/.test(run));
}

/** A list's entry as a connector, or why it isn't one. Fields the app doesn't know stay in the file. */
export function readConnector(raw: unknown): Connector | string {
	if (!isPlainRecord(raw)) return 'isn’t an entry';
	const {name, transport, url, headers, command, args, env, catalog} = raw;
	if (typeof name !== 'string' || !CONNECTOR_NAME.test(name)) {
		return 'needs a name of 1 to 64 letters, digits, - and _, not starting with -';
	}
	if (catalog !== undefined && (typeof catalog !== 'string' || !CATALOG_ID.test(catalog))) {
		return `${name}: its catalog ID isn’t one`;
	}
	const from = typeof catalog === 'string' ? {catalog} : {};
	if (transport === 'http' || transport === 'sse') {
		if (command !== undefined || args !== undefined || env !== undefined) {
			return `${name}: a server SoloCrew reaches by its address takes no command, args or env`;
		}
		if (!isServerUrl(url)) {
			return `${name}: needs an https address, or http://localhost or 127.0.0.1 with a port`;
		}
		if (looksSecret(url)) {
			return `${name}: its address holds what looks like a key of its own: write it as a key, \${NAME}`;
		}
		const problem = headers === undefined ? null : keyedValues(headers, HEADER_NAME, 'header');
		if (problem !== null) return `${name}: ${problem}`;
		return {name, transport, url, ...(headers !== undefined && {headers: headers as Record<string, string>}), ...from};
	}
	if (transport === 'stdio') {
		if (url !== undefined || headers !== undefined) return `${name}: a program takes no address or headers`;
		if (typeof command !== 'string' || command === '' || command.length > 1024 || hasControl(command)) {
			return `${name}: needs the command that starts it`;
		}
		// A claude mcp add line without -t http reads an address as a program, as Claude Code does: kept as one, the
		// address would go into the list whole, a key in it too, which looksSecret refuses in an address.
		if (/^\s*[a-z][a-z0-9+.-]*:\/\//i.test(command)) {
			return `${name}: its command is an address: a server reached by its address has the transport http or sse`;
		}
		const words = args ?? [];
		if (!Array.isArray(words) || !words.every((word) => typeof word === 'string' && !word.includes('\0'))) {
			return `${name}: its args aren’t a list of words`;
		}
		// A whole invocation put in `command` (`runner --token=…`) would keep its key in the list too: the words after
		// its first are checked as args are, not the program's own path (a Nix store path holds a hash).
		if (command.trim().split(/\s+/).slice(1).some(looksSecret) || words.some(looksSecret)) {
			return `${name}: its command or an arg holds what looks like a key of its own: write it as a key, \${NAME}`;
		}
		const problem = env === undefined ? null : keyedValues(env, VARIABLE_NAME, 'variable');
		if (problem !== null) return `${name}: ${problem}`;
		return {
			name,
			transport,
			command,
			args: words as Array<string>,
			...(env !== undefined && {env: env as Record<string, string>}),
			...from,
		};
	}
	return `${name}: its transport is http, sse or stdio`;
}

/** A list as read: its connectors, what was skipped and why, and the file's own object and entries to write back. */
interface List {
	readonly connectors: ReadonlyArray<Connector>;
	readonly problems: ReadonlyArray<string>;
	/** The names of entries skipped for what they hold, not their name: what the app wrote for them stays. */
	readonly held: ReadonlyArray<string>;
	readonly raw: Readonly<Record<string, unknown>>;
	readonly entries: ReadonlyArray<unknown>;
}

/**
 * A list file's text read leniently, null for no file: an entry that breaks the rules, or has a name an entry
 * before it has (ignoring case, that one skipped or not), is skipped and said; fields the app doesn't know are
 * kept. Null when it isn't a list SoloCrew can read (not JSON, say, a later version's, or one without its
 * `connectors`), which no change writes over.
 */
export function readList(text: string | null): List | null {
	if (text === null) return {connectors: [], problems: [], held: [], raw: {version: 1}, entries: []};
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	// A file says its list: one without `connectors` (an edit cut short, say) is no list, never an empty one.
	if (!isPlainRecord(raw) || (raw.version !== undefined && raw.version !== 1) || !Array.isArray(raw.connectors)) {
		return null;
	}
	const entries: ReadonlyArray<unknown> = raw.connectors;
	const connectors: Array<Connector> = [];
	const problems: Array<string> = [];
	const held: Array<string> = [];
	// The first entry by a name keeps it, one skipped too: a later one never replaces it, nor its hold.
	const seen = new Set<string>();
	for (const [index, entry] of entries.entries()) {
		const name =
			isPlainRecord(entry) && typeof entry.name === 'string' && CONNECTOR_NAME.test(entry.name) ? entry.name : null;
		if (name !== null && seen.has(fold(name))) {
			problems.push(`Connector ${index + 1}: another has the name ${name}`);
			continue;
		}
		if (name !== null) seen.add(fold(name));
		const connector = readConnector(entry);
		if (typeof connector !== 'string') connectors.push(connector);
		else {
			problems.push(`Connector ${index + 1}: ${connector}`);
			if (name !== null) held.push(name);
		}
	}
	return {connectors, problems, held, raw, entries};
}

/** A config name's list, as a device's apply takes it. */
type NamedList = Pick<List, 'connectors' | 'held'> & {readonly name: string};

function listFile(soloCrewFolder: string, name: string): string {
	// configs/<name>/ in another case serves it, as the volume does (SoloCrewConfigs' readSources).
	return path.join(soloCrewFolder, 'configs', name, LIST_FILE);
}

/**
 * A name's list in this Mac's SoloCrew folder, and the text read (null while it is missing). Only nothing there
 * (its folder missing too) is no list: one that isn't a file, a link whose target is missing now, a path that
 * can't be followed (configs/<name> a file, say), or one behind configs/ or configs/<name>/ as a link that
 * doesn't resolve now, is a list SoloCrew can't read, so an apply never takes it for one emptied.
 */
async function readListFile(
	soloCrewFolder: string,
	name: string,
): Promise<{readonly list: List | null; readonly revision: string | null}> {
	const file = listFile(soloCrewFolder, name);
	// One it may not open (EACCES, say) is a list it can't read, as one that isn't a file is: a change is refused
	// and a reading says so, never an empty list written over it. Its code alone is logged, not its path.
	const text = await readFileText(file).catch((error: unknown) => {
		logger.warn('Couldn’t read a config’s connectors', {config: name, code: (error as NodeJS.ErrnoException).code});
		return undefined;
	});
	const there =
		text === null &&
		(await fs.lstat(file).then(
			() => true,
			(error: unknown) => (error as NodeJS.ErrnoException).code !== 'ENOENT' || behindBrokenLink(soloCrewFolder, name),
		));
	if (text === undefined || there) return {list: null, revision: null};
	return {list: readList(text), revision: text};
}

/** Whether configs/ or configs/<name>/ is a link that doesn't resolve now: lstat finds it, stat doesn't. */
async function behindBrokenLink(soloCrewFolder: string, name: string): Promise<boolean> {
	for (const folder of [path.join(soloCrewFolder, 'configs'), path.join(soloCrewFolder, 'configs', name)]) {
		const found = (await fs.lstat(folder).catch(() => null)) !== null;
		if (found && (await fs.stat(folder).catch(() => null)) === null) return true;
	}
	return false;
}

/** Writes a list beside its file and moves it over it while the file is what was read; false when it changed. */
async function saveList(
	soloCrewFolder: string,
	name: string,
	raw: Readonly<Record<string, unknown>>,
	revision: string | null,
): Promise<boolean> {
	const file = listFile(soloCrewFolder, name);
	await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o755});
	const mode = await fs.stat(file).then(
		(stats) => stats.mode & 0o777,
		() => 0o644,
	);
	const unchanged = async () => (await readFileText(file)) === revision;
	return writeModePreservingAtomically(file, `${JSON.stringify(raw, null, 2)}\n`, mode, unchanged);
}

/** A connector as Claude Code keeps it in mcpServers, `${NAME}` left for it to fill in. */
export function claudeForm(connector: Connector): Record<string, unknown> {
	if (connector.transport === 'stdio') {
		return {
			type: 'stdio',
			command: connector.command,
			args: connector.args ?? [],
			...(connector.env !== undefined && {env: connector.env}),
		};
	}
	return {
		type: connector.transport,
		url: connector.url,
		...(connector.headers !== undefined && {headers: connector.headers}),
	};
}

/** The keys a connector needs: the `${NAME}`s in its address, command, args, headers and variables, in name order. */
export function keysOf(connector: Connector): Array<string> {
	const values = [
		connector.url ?? '',
		connector.command ?? '',
		...(connector.args ?? []),
		...Object.values(connector.headers ?? {}),
		...Object.values(connector.env ?? {}),
	];
	return [...new Set(values.flatMap((value) => [...value.matchAll(REFERENCE)].map((match) => match[1])))].sort();
}

/**
 * A device's config name by its path's shape, `~/SoloCrew/harness/claude/<name>`, null for another (as
 * SoloCrewConfigs' shapedName, which this module can't import): the device checks the rest itself.
 */
export function managedNameThere(folder: string): string | null {
	const name = path.basename(folder);
	return path.dirname(folder).endsWith('/SoloCrew/harness/claude') && isConfigName(name) ? name : null;
}

/**
 * The key pairs connectors need at a start: each `${NAME}` of theirs, in the variable of that name, which is
 * where Claude Code reads it, and only one a start may hand a key in (isKeyEnv): a connector's `${HOME}` is
 * the start's own. Never an ANTHROPIC_ one, which the key store keeps for the code that sets a start's model
 * provider: one variable given two keys would fail the start.
 */
function startPairs(connectors: ReadonlyArray<Connector>): Array<KeyPair> {
	const keys = new Set(connectors.flatMap((connector) => keysOf(connector)));
	return [...keys]
		.filter((key) => isKeyEnv(key) && !key.startsWith('ANTHROPIC_'))
		.sort()
		.map((key) => ({env: key, key}));
}

const TOO_MANY_KEYS = 'Its connectors’ keys are too many for an agent’s start, 1 KB of names at most';

/**
 * Whether connectors' keys go over what a start's window takes (SoloCrewKeys' startKeys refuses more).
 * ponytail: the whole budget, the connectors being its only source; give them a share when another comes.
 */
const overBudget = (connectors: ReadonlyArray<Connector>) =>
	Buffer.byteLength(keysVariable(startPairs(connectors))) > MAX_PAIRS_BYTES;

/**
 * The keys a start's connectors need, for the key store (SoloCrewKeys' addStartKeys): startPairs of its config
 * name's list. None without a name, for a list that can't be read, or for one whose keys go over a start's
 * budget (which the key store would refuse the start for): a start never fails for them.
 */
export async function connectorStartKeys(soloCrewFolder: string, name: string | null): Promise<Array<KeyPair>> {
	if (name === null) return [];
	try {
		const {list} = await readListFile(soloCrewFolder, name);
		const connectors = list?.connectors ?? [];
		if (overBudget(connectors)) {
			logger.warn('Left out a config’s connector keys: too many for a start', {config: name});
			return [];
		}
		return startPairs(connectors);
	} catch (error) {
		logger.warn('Couldn’t read a config’s connectors for its keys', {config: name, reason: errorMessage(error)});
		return [];
	}
}

/** An address's scheme and host alone: its path and query can hold a token. */
function originOf(url: string): string {
	try {
		return new URL(url).origin;
	} catch {
		return '';
	}
}

function hostOf(connector: Connector): string {
	return connector.url === undefined ? path.basename(connector.command ?? '') : originOf(connector.url);
}

/** JSON with every object's keys in order, so two forms of one server compare equal. */
function stable(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
	if (!isPlainRecord(value)) return JSON.stringify(value);
	return `{${Object.keys(value)
		.sort()
		.map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
		.join(',')}}`;
}

/** A server's settings as Claude Code reads them: no type is stdio, no args none, empty headers or env none. */
function canonical(server: unknown): string {
	if (!isPlainRecord(server)) return JSON.stringify(server);
	const type = server.type ?? (server.command !== undefined ? 'stdio' : undefined);
	const full: Record<string, unknown> = {...server, type, ...(type === 'stdio' && {args: server.args ?? []})};
	for (const key of ['headers', 'env']) {
		const value = full[key];
		if (isPlainRecord(value) && Object.keys(value).length === 0) delete full[key];
	}
	return stable(full);
}

/** A server's fingerprint, as a record keeps it: the SHA-256 of its settings as Claude Code reads them. */
export const fingerprintOf = (server: unknown) => sha256(canonical(server));

/** The servers the app wrote into a config, by name, each with the fingerprint of what it wrote. */
export type Written = ReadonlyMap<string, string>;

/** Whether a config's server `name` is the app's: written by it, and still what it wrote. */
const isMine = (record: Written, servers: Readonly<Record<string, unknown>>, name: string) =>
	Object.hasOwn(servers, name) && record.get(name) === fingerprintOf(servers[name]);

/** A step, with the fingerprint the record keeps for it: an add's of what it adds, a removal's of what it removes. */
export type ConnectorStep =
	| {readonly op: 'add'; readonly name: string; readonly json: string; readonly fingerprint: string}
	| {readonly op: 'remove'; readonly name: string; readonly fingerprint: string};

export interface ConnectorPlan {
	/** The app's servers the list no longer has, removed first; then replacements (remove, add) and additions. */
	readonly steps: ReadonlyArray<ConnectorStep>;
	/** The servers the app wrote there that stay as they are, with their fingerprints. */
	readonly kept: Written;
	readonly states: ReadonlyMap<string, SoloCrewConnectorEntry['state']>;
	/** Whether anything changes there: a step, or only the record (a server of the app's gone from it). */
	readonly changed: boolean;
}

/**
 * What makes a config's servers (`servers`, its mcpServers) what the list says, given what the app wrote
 * there (`record`): one that isn't there is added; one of the app's that differs is replaced; one of the
 * app's that the list no longer has is removed. One of the user's own, or one the app wrote that has been
 * changed since, is never touched: by a name in the list it is left (`conflict`); otherwise it only leaves
 * the record. One of the app's whose entry the list holds but skipped (`held`, the list's) stays as it is,
 * and in the record, until the entry is fixed or taken away.
 */
export function planConnectors(
	desired: ReadonlyArray<Connector>,
	servers: Readonly<Record<string, unknown>>,
	record: Written,
	held: ReadonlyArray<string> = [],
): ConnectorPlan {
	const listed = new Set(desired.map((connector) => connector.name));
	const there = (name: string) => Object.hasOwn(servers, name);
	const mine = (name: string) => isMine(record, servers, name);
	// Ignoring case, as the list's names are: an entry renamed SENTRY that broke a rule keeps sentry's server.
	const isHeld = (name: string) => held.some((other) => fold(other) === fold(name));
	const unlisted = [...record].filter(([name]) => !listed.has(name) && mine(name));
	const steps: Array<ConnectorStep> = unlisted
		.filter(([name]) => !isHeld(name))
		.map(([name, fingerprint]) => ({op: 'remove', name, fingerprint}));
	const kept = new Map<string, string>(unlisted.filter(([name]) => isHeld(name)));
	const states = new Map<string, SoloCrewConnectorEntry['state']>();
	for (const connector of desired) {
		const {name} = connector;
		const form = claudeForm(connector);
		const added = {op: 'add', name, json: JSON.stringify(form), fingerprint: fingerprintOf(form)} as const;
		if (!there(name)) {
			steps.push(added);
			states.set(name, 'missing');
		} else if (!mine(name)) {
			states.set(name, 'conflict');
		} else if (record.get(name) === added.fingerprint) {
			kept.set(name, added.fingerprint);
			states.set(name, 'written');
		} else {
			steps.push({op: 'remove', name, fingerprint: record.get(name) ?? ''}, added);
			states.set(name, 'missing');
		}
	}
	return {steps, kept, states, changed: steps.length > 0 || recordText(kept) !== recordText(record)};
}

/** The record a config's steps start from: the servers kept, and each about to be removed (still the app's until it goes). */
function startingRecord(kept: Written, steps: ReadonlyArray<ConnectorStep>): Map<string, string> {
	const start = new Map(kept);
	for (const step of steps) if (step.op === 'remove') start.set(step.name, step.fingerprint);
	return start;
}

/**
 * WRITE_CONNECTORS' values for one config: its folder, the record its steps start from (each server's name and
 * fingerprint), and its steps (`add` name json fingerprint, or `remove` name).
 */
export function writeValues(folder: string, kept: Written, steps: ReadonlyArray<ConnectorStep> = []): Array<string> {
	const start = startingRecord(kept, steps);
	return [
		folder,
		String(start.size),
		...[...start].flat(),
		String(steps.length),
		...steps.flatMap((step) =>
			step.op === 'add' ? ['add', step.name, step.json, step.fingerprint] : ['remove', step.name],
		),
	];
}

function logConflicts(name: string, plan: ConnectorPlan): void {
	const taken = [...plan.states].flatMap(([connector, state]) => (state === 'conflict' ? [connector] : []));
	if (taken.length > 0) {
		logger.warn('Left servers of the user’s own by the names of connectors in a config', {config: name, taken});
	}
}

/** What a record says the app wrote there, `{"version":1,"written":{"<name>":"<fingerprint>"}}`; one that can't be read says nothing. */
export function readRecord(text: string | null): Map<string, string> {
	try {
		const value: unknown = JSON.parse(text ?? '');
		const written = isPlainRecord(value) && isPlainRecord(value.written) ? value.written : {};
		return new Map(
			Object.entries(written).filter(
				(entry): entry is [string, string] =>
					CONNECTOR_NAME.test(entry[0]) && typeof entry[1] === 'string' && FINGERPRINT.test(entry[1]),
			),
		);
	} catch {
		return new Map();
	}
}

/** A record's text, its names in order (the device's script writes the same object, in an order of its own). */
function recordText(written: Written): string {
	const names = [...written.keys()].sort();
	return `${JSON.stringify({version: 1, written: Object.fromEntries(names.map((name) => [name, written.get(name)]))})}\n`;
}

/** The mcpServers of a Claude state file's text; it throws for one that isn't a JSON object. */
function serversIn(text: string): Record<string, unknown> {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		// Never the parser's message: it quotes the file, which can hold a token.
		throw new Error('Its Claude state file isn’t JSON');
	}
	if (!isPlainRecord(data)) throw new Error('Its Claude state file isn’t a JSON object');
	return isPlainRecord(data.mcpServers) ? data.mcpServers : {};
}

// --- Reading `claude mcp list` ---

// Escape sequences (OSC, such as an 8 hyperlink, CSI, such as a color, and the rest), carriage returns, and
// the other control characters but a newline or a tab.
const ESCAPES =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: taking control characters out is what it is for.
	/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-Z\\-_]|[\u0000-\u0008\u000b-\u001f\u007f]/g;

export function stripEscapes(text: string): string {
	return text.replace(ESCAPES, '');
}

/** `text` with each of `held` (secretsOf') taken out, the longest first, so a key that holds another goes whole. */
const masked = (text: string, held: ReadonlyArray<string>) =>
	[...held].sort((a, b) => b.length - a.length).reduce((line, value) => line.split(value).join('…'), text);

/**
 * A line of claude's for the window or a log: each of `held` (secretsOf', keys the line may echo), any
 * address, anything after a `?` or `#`, and what looks like a secret (looksSecret's runs and UUIDs) taken
 * out, 300 characters at most. The keys go first, as claude printed them, so the cut never leaves part of one.
 */
export function cleanReason(text: string, held: ReadonlyArray<string> = []): string {
	return (
		masked(stripEscapes(text), held)
			.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '…')
			.replace(/[?#].*/s, '')
			// What looksSecret calls a secret, as a server's error may echo the token it was given.
			.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '…')
			.replace(/[A-Za-z0-9]{20,}/g, (run) => (/[0-9]/.test(run) && /[A-Za-z]/.test(run) ? '…' : run))
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, MAX_REASON_LENGTH)
	);
}

const lastLine = (text: string) =>
	stripEscapes(text)
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.at(-1) ?? '';

const said = (result: RunResult, held: ReadonlyArray<string> = []) =>
	cleanReason(lastLine(result.stderr) || lastLine(result.stdout), held);

/** The keys this Mac holds of `keys` (readKeyHere: this Mac holds every key the user set), by name. Never logged. */
async function keysHere(paths: SoloCrewPaths, keys: ReadonlyArray<string>): Promise<Record<string, string>> {
	const held: Record<string, string> = {};
	for (const key of keys) {
		const value = await readKeyHere(paths, key);
		if (value !== null) held[key] = value.toString('utf8');
	}
	return held;
}

/**
 * What a reason the window gets never shows of keys' values (keysHere'), as a server's error may echo the key
 * it was given: each of 6 bytes or more, so a short one doesn't take ordinary words out.
 */
const secretsOf = (keys: Readonly<Record<string, string>>) =>
	Object.values(keys).filter((value) => Buffer.byteLength(value) >= 6);

/** A server as `claude mcp list` prints it. Its whole target, which can hold a token, never leaves this module. */
export interface ListedServer {
	readonly name: string;
	readonly transport: SoloCrewConnectorTransport;
	/** An http or sse server's address, else null. */
	readonly url: string | null;
	readonly host: string;
	readonly status: SoloCrewConnectorStatus;
	readonly reason: string | null;
}

const SERVER_LINE =
	/^(.+?): (.*?) - (✔ Connected|! Needs authentication|✘ Failed to connect(?: — (.*))?|- Not checked\b.*|⏸ Pending approval\b.*)$/u;
// A status SoloCrew doesn't know (`⊘ Disabled for this project`, `! Connected · tools fetch failed`): the
// server is still listed, as failed, with its status as the reason.
const OTHER_LINE = /^(.+?): (.*) - ([!✔✘⏸⊘-] \S.*)$/u;

function statusOf(text: string): SoloCrewConnectorStatus {
	if (text.startsWith('✔')) return 'connected';
	if (text.startsWith('!')) return 'needs-sign-in';
	if (text.startsWith('✘')) return 'failed';
	return text.startsWith('⏸') ? 'pending-approval' : 'not-checked';
}

/**
 * The servers in what `claude mcp list` printed (Claude Code 2.1.341): one line each, `<name>: <target> -
 * <status>`, before its diagnostics. An http server's target is `<url> (HTTP)`, an sse one's `<url> (SSE)`,
 * a claude.ai connector's its address, a program's its command and arguments. `held` (secretsOf', the keys
 * claude was given) goes out of all of it first, so a key claude filled into an address or a command never
 * reaches a host or a reason.
 */
export function parseMcpList(stdout: string, held: ReadonlyArray<string> = []): Array<ListedServer> {
	const servers: Array<ListedServer> = [];
	for (const line of masked(stripEscapes(stdout), held).split('\n')) {
		if (line.startsWith('MCP config diagnostics')) break;
		const known = SERVER_LINE.exec(line.trimEnd());
		const match = known ?? OTHER_LINE.exec(line.trimEnd());
		if (match === null) continue;
		const [, name, target, text] = match;
		const status = known === null ? 'failed' : statusOf(text);
		const reason = known === null ? text.replace(/^\S+ /u, '') : known[4];
		const typed = /^(.*) \((HTTP|SSE)\)$/.exec(target);
		const url = typed?.[1] ?? (/^https?:\/\//i.test(target) ? target : null);
		let transport: SoloCrewConnectorTransport = typed?.[2] === 'SSE' ? 'sse' : 'http';
		if (url === null) transport = 'stdio';
		servers.push({
			name,
			transport,
			url,
			// A program's command's file name; one whose path has a space shows its first part.
			host: url === null ? path.basename(target.split(' ')[0] ?? '') : originOf(url),
			status,
			reason: status === 'failed' ? cleanReason(reason ?? '') || null : null,
		});
	}
	return servers;
}

/** A server's source: the app's while it is what the app wrote (in the list, or taken off it and not yet removed). */
function sourceOf(name: string, mine: boolean): SoloCrewConnectorSource {
	if (name.startsWith('plugin:')) return 'plugin';
	if (name.startsWith('claude.ai ')) return 'claude.ai';
	return mine ? 'solocrew' : 'user';
}

const sameAddress = (url: string) => {
	try {
		return new URL(url).href.replace(/\/+$/, '');
	} catch {
		return url.replace(/\/+$/, '');
	}
};

// The addresses of the plugin and claude.ai servers each managed config reached when it was last read, by its
// Mac and folder, for addConnector's refusal of one a config of that name reaches already.
// ponytail: the last reading, which the Connectors section makes before anything is added, rather than
// `claude mcp list` on every Mac at each add; in memory, as long as the app runs.
const reached = new Map<
	string,
	{
		readonly mac: string;
		readonly soloCrew: string;
		readonly name: string;
		readonly from: ReadonlyArray<readonly [string, string]>;
	}
>();

/** What a config reaches (on Mac `mac`, in `folder`), as the window gets it, and for a managed one its name's list there. */
async function connectorsFrom(
	mac: string,
	folder: string,
	soloCrewFolder: string,
	managed: string | null,
	listed: ReadonlyArray<ListedServer>,
	record: Written,
	servers: Readonly<Record<string, unknown>>,
): Promise<SoloCrewConnectors> {
	const list = managed === null ? null : (await readListFile(soloCrewFolder, managed)).list;
	const shownServers = listed.map((server): SoloCrewConnectorServer => {
		const source = sourceOf(server.name, isMine(record, servers, server.name));
		return {
			name: server.name,
			source,
			plugin: source === 'plugin' ? (server.name.split(':')[1] ?? '') : null,
			transport: server.transport,
			host: server.host,
			status: server.status,
			reason: server.reason,
		};
	});
	if (managed === null) return {outcome: 'listed', servers: shownServers, connectors: null, problems: []};
	const from = listed.flatMap((server, index): Array<readonly [string, string]> => {
		const source = shownServers[index].source;
		if (server.url === null || (source !== 'plugin' && source !== 'claude.ai')) return [];
		return [[sameAddress(server.url), source === 'plugin' ? `the plugin ${shownServers[index].plugin}` : 'claude.ai']];
	});
	reached.set(`${mac}\n${folder}`, {mac, soloCrew: soloCrewFolder, name: managed, from});
	if (list === null) {
		return {outcome: 'listed', servers: shownServers, connectors: [], problems: [unreadable(managed)]};
	}
	const plan = planConnectors(list.connectors, servers, record, list.held);
	const connectors = list.connectors.map(
		(connector): SoloCrewConnectorEntry => ({
			name: connector.name,
			transport: connector.transport,
			host: hostOf(connector),
			catalog: connector.catalog ?? null,
			state: plan.states.get(connector.name) ?? 'missing',
			keys: keysOf(connector),
		}),
	);
	// A list that came over by sync may hold more keys than a start takes: its keys then reach none (connectorStartKeys).
	const problems = overBudget(list.connectors) ? [...list.problems, TOO_MANY_KEYS] : list.problems;
	return {outcome: 'listed', servers: shownServers, connectors, problems};
}

// --- On this Mac ---

/** The empty folder claude runs in for connectors, 0700, made in SoloCrew's own folder. */
async function neutralFolder(paths: SoloCrewPaths): Promise<string> {
	const folder = path.join(paths.home, 'data', 'connector-check');
	await fs.mkdir(folder, {recursive: true, mode: 0o700});
	await fs.chmod(folder, 0o700);
	return folder;
}

type Mcp = (args: ReadonlyArray<string>, timeoutMs?: number) => Promise<RunResult>;

/**
 * `env` with connectors' keys as an agent's start sets them (SoloCrewSprite's launch): each of `names` unset,
 * then those this Mac holds (`keys`, keysHere') set, so a variable the app inherited never stands in for a key
 * the store lacks.
 */
function withKeys(
	env: NodeJS.ProcessEnv,
	names: ReadonlyArray<string>,
	keys: Readonly<Record<string, string>>,
): NodeJS.ProcessEnv {
	const cleared = {...env};
	for (const name of names) delete cleared[name];
	return {...cleared, ...keys};
}

/**
 * `claude mcp …` for a config of this Mac, as the app's other claude calls run it, with its connectors' keys
 * (`names`, those held in `keys`, for a reading) as withKeys sets them; null without claude.
 */
async function mcpHere(
	paths: SoloCrewPaths,
	config: string,
	names: ReadonlyArray<string> = [],
	keys: Readonly<Record<string, string>> = {},
): Promise<Mcp | null> {
	const toolchain = await recentToolchain();
	const claude = toolchain.tools.claude;
	if (claude === null) return null;
	const env = withKeys(toolEnvironment(toolchain, config, paths.binDir), names, keys);
	const cwd = await neutralFolder(paths);
	return (args, timeoutMs = 30_000) => run(claude, ['mcp', ...args], env, timeoutMs, cwd);
}

/**
 * A file's text, null while it is missing, undefined when it is there but not a file: opened without waiting
 * (a named pipe would wait for a writer, and an apply runs before a start), as SoloCrewKeys' readKeyHere
 * reads a key.
 */
async function readFileText(file: string): Promise<string | null | undefined> {
	const handle = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK).catch((error: unknown) => {
		if (gone(error)) return null;
		throw error;
	});
	if (handle === null) return null;
	try {
		return (await handle.stat()).isFile() ? await handle.readFile('utf8') : undefined;
	} finally {
		await handle.close();
	}
}

/** The servers in a config's Claude state file here (none while it is missing). */
async function serversHere(config: string): Promise<Record<string, unknown>> {
	const text = await readFileText(await resolveClaudeStateFile(config, os.homedir()));
	if (text === undefined) throw new Error('Its Claude state file can’t be read');
	return text === null ? {} : serversIn(text);
}

/** A config's record here, none while it is missing; one that is a link, or not a file, is never read or written through. */
async function recordHere(file: string): Promise<Map<string, string>> {
	const stats = await fs.lstat(file).catch((error: unknown) => {
		if (gone(error)) return null;
		throw error;
	});
	if (stats === null) return new Map();
	if (stats.isSymbolicLink()) throw new Error('Its record is a link');
	if (!stats.isFile()) throw new Error('Its record isn’t a file');
	const text = await readFileText(file);
	if (text === undefined) throw new Error('Its record isn’t a file');
	return readRecord(text);
}

/**
 * Writes config `name`'s list into its config `folder` here, the app's managed one, which exists: one step of
 * applying a config. Nothing is read beyond the list and the record, and nothing runs, for a name with no
 * list where the app wrote nothing. It throws the first failure, naming the connector; what worked is recorded.
 */
export async function applyConnectorsHere(soloCrewFolder: string, folder: string, name: string): Promise<void> {
	return inTurn(await hereTurn(folder), () => writeConnectorsHere(soloCrewFolder, folder, name));
}

async function writeConnectorsHere(soloCrewFolder: string, folder: string, name: string): Promise<void> {
	const {list} = await readListFile(soloCrewFolder, name);
	if (list === null) throw new Error(unreadable(name));
	// The configs' apply checked the folder before its own changes, and this turn may have waited since: it is
	// checked again here, and right before each write (a record saved, a claude command), to be a folder still
	// and not a link, so neither the record nor claude's write goes where a link made since leads. Reading
	// through one writes nothing.
	const stillThere = async () => {
		if (!(await fs.lstat(folder).catch(() => null))?.isDirectory()) throw new Error(FOLDER_GONE);
	};
	await stillThere();
	const recordFile = path.join(folder, CONNECTOR_RECORD);
	const record = await recordHere(recordFile);
	if (list.connectors.length === 0 && record.size === 0) return;
	const plan = planConnectors(list.connectors, await serversHere(folder), record, list.held);
	logConflicts(name, plan);
	if (!plan.changed) return;
	// Written again around every step, so a server is never there without its record however the apply ends;
	// with none left, no record, so the name costs nothing again (the configs' read looks for one).
	const written = startingRecord(plan.kept, plan.steps);
	const save = async () => {
		await stillThere();
		await (written.size === 0
			? fs.rm(recordFile, {force: true})
			: writeFileAtomically(recordFile, recordText(written), 0o600));
	};
	let failure: string | null = null;
	if (plan.steps.length > 0) {
		const mcp = await mcpHere(soloCrewPaths(), folder);
		if (mcp === null) throw new Error('Claude Code isn’t installed, so its connectors weren’t written');
		// Names whose later steps don't run: a server the user changed meanwhile (theirs now, so a replacement
		// isn't added either), or one claude couldn't remove (still the app's, its fingerprint kept: adding its
		// replacement would fail as a duplicate and take that away).
		const skipped = new Set<string>();
		for (const step of plan.steps) {
			if (skipped.has(step.name)) continue;
			if (step.op === 'remove') {
				// As it is now, not as planned: one the user changed meanwhile is theirs, left as it is.
				const now = await serversHere(folder);
				if (!Object.hasOwn(now, step.name) || fingerprintOf(now[step.name]) !== step.fingerprint) {
					skipped.add(step.name);
					written.delete(step.name);
					logger.warn('Left a server the user changed while its config was applied', {config: name, server: step.name});
					await save();
					continue;
				}
			}
			// An add is recorded before it runs: one that lands however the apply ends is the app's already, and the
			// fingerprint keeps it from claiming a server of the user's by that name.
			if (step.op === 'add') {
				written.set(step.name, step.fingerprint);
				await save();
			}
			const args =
				step.op === 'add' ? ['add-json', '-s', 'user', step.name, step.json] : ['remove', '-s', 'user', step.name];
			await stillThere();
			const result = await mcp(args);
			// An add that failed or timed out may still have landed (claude killed after it wrote): one there with
			// the add's fingerprint is the app's, the step done. Not one claude refused as there already: the user
			// added it meanwhile, so it is theirs, however like the app's it is. claude says so with the server's
			// name or without it (`MCP server already exists in user config`, Claude Code 2.1.341).
			const refusedAsThere = /MCP server (?:\S+ )?already exists/.test(`${result.stderr}\n${result.stdout}`);
			const landed =
				step.op === 'add' &&
				result.code !== 0 &&
				!refusedAsThere &&
				(await serversHere(folder).then(
					(now) => Object.hasOwn(now, step.name) && fingerprintOf(now[step.name]) === step.fingerprint,
					() => false,
				));
			if (landed)
				logger.warn('Kept a server claude said it couldn’t add: it is there as written', {
					config: name,
					server: step.name,
				});
			if (result.code !== 0 && !landed) {
				failure ??= `${step.name}: ${said(result) || `claude mcp ${step.op} failed`}`;
				// An add that failed leaves nothing of the app's by that name; a server the app couldn't remove is
				// still the app's, to remove next time.
				if (step.op === 'add') {
					written.delete(step.name);
					await save();
				} else skipped.add(step.name);
				continue;
			}
			if (step.op === 'remove') {
				written.delete(step.name);
				await save();
			}
		}
	}
	await save();
	if (failure !== null) throw new Error(failure);
}

/** The servers a config here reaches, and for one this Mac manages (`managed`, its name) its list there. */
export async function connectorsHere(
	paths: SoloCrewPaths,
	soloCrewFolder: string,
	folder: string,
	managed: string | null,
): Promise<SoloCrewConnectors> {
	try {
		// Read before claude runs: a record that is a link, or not a file, fails with nothing probed.
		const record = managed === null ? new Map() : await recordHere(path.join(folder, CONNECTOR_RECORD));
		const servers = managed === null ? {} : await serversHere(folder);
		// claude would make a config folder that isn't there yet.
		let listed: Array<ListedServer> = [];
		if (await isDirectory(folder)) {
			// With the keys its connectors need, as an agent's start has them: a server that works with its key
			// isn't one that failed. Never logged, nor shown in a reason.
			const names = (await connectorStartKeys(soloCrewFolder, managed)).map((pair) => pair.key);
			const keys = await keysHere(paths, names);
			const mcp = await mcpHere(paths, folder, names, keys);
			if (mcp === null) return {outcome: 'failed', reason: 'Claude Code isn’t installed on this Mac'};
			const result = await mcp(['list'], LIST_MS);
			const held = secretsOf(keys);
			if (result.code !== 0) return {outcome: 'failed', reason: said(result, held) || 'claude mcp list failed'};
			listed = parseMcpList(result.stdout, held);
		}
		return await connectorsFrom(THIS_MAC, folder, soloCrewFolder, managed, listed, record, servers);
	} catch (error) {
		return {outcome: 'failed', reason: errorMessage(error)};
	}
}

// --- On a device ---

// The neutral folder claude runs in there, 0700: never an agent's folder.
const NEUTRAL = `d="$HOME/.solocrew/data/connector-check"
mkdir -p "$d" && chmod 700 "$d" || exit 3`;

// `claude mcp …` for $config, with the config's environment as the scripts run claude, in the neutral
// folder, its output in $o: never the script's own, so its status is claude's (see PRELUDE's claude_run).
const MCP = `mcp() {
	if [ "$config" = "$HOME/.claude" ]; then (cd "$d" && PATH=$search "$claude" mcp "$@")
	else (cd "$d" && PATH=$search CLAUDE_CONFIG_DIR=$config "$claude" mcp "$@"); fi </dev/null >"$o" 2>&1
}`;

// $config's record and Claude's state file (state_path's), for index $1: in the values pass ($pass) whether
// each is there and what it is, in the texts pass each in base64. The state file is read only when $want is
// 1 or anything is at the record's path. Each is read only while it is a file, never through a link at the
// record.
const FILES = `files() {
	r="$config/${CONNECTOR_RECORD}" w=$want
	{ [ -e "$r" ] || [ -L "$r" ]; } && w=1
	[ "$w" = 1 ] || return 0
	state_path
	if [ "$pass" = values ]; then
		# Anything there but a file it can read (a link, a folder, one it may not read) is said so: never taken
		# for no record, which would make the app's servers the user's and a write put one in its place.
		if [ -f "$r" ] && [ ! -L "$r" ] && [ -r "$r" ]; then say "record:$1" 1
		elif [ -e "$r" ] || [ -L "$r" ]; then say "record:$1" unreadable; fi
		if [ ! -e "$state" ] && [ ! -L "$state" ]; then say "state:$1" missing
		elif [ -f "$s" ] && [ ! -L "$s" ]; then say "state:$1" file
		else say "state:$1" other; fi
	else
		[ -f "$r" ] && [ ! -L "$r" ] && [ -r "$r" ] && { section "record:$1"; /usr/bin/base64 < "$r"; }
		[ -f "$s" ] && [ ! -L "$s" ] && { section "state:$1"; /usr/bin/base64 < "$s"; }
	fi
}`;

// Each config given (pairs: its folder, and 1 when its name's list has connectors): for one that is that very
// folder of the SoloCrew folder there (PRELUDE's inside), managed:<index> and its files; for another, nothing.
const READ_CONNECTORS = `root="$HOME/SoloCrew"
${FILES}
each() {
	i=0
	while [ $# -gt 1 ]; do
		config=$1 want=$2; shift 2
		if inside "$config" && [ "$kept" = "$config" ]; then
			[ "$pass" = values ] && say "managed:$i" 1
			files "$i"
		fi
		i=$((i + 1))
	done
}
section values
say home "$HOME"
pass=values; each "$@"
pass=texts; each "$@"
finish`;

// Each config's steps, claude mcp remove or add-json in the neutral folder, its record written again around
// each one, so a server is never there without it however the script ends: the record starts with the servers
// kept and those about to be removed (still the app's until they go), each with its fingerprint; a removal
// that worked takes its name away; an add sets its fingerprint before it runs, and takes it away again when
// it fails, and runs only once that record is saved; a removal that fails keeps its server the app's and its
// replacement isn't added (it would fail as a duplicate and take that away); with none left, no record. A
// config that isn't that very managed folder any more, or whose record is a link, has none of its steps run
// and nothing written. Values (writeValues): the tool search's, then per config its folder, the count of the
// record's servers and each one's name and fingerprint, the count of steps and each step (`add` name json
// fingerprint, or `remove` name). A step that fails says so (`failed:<index>`, the server and claude's last
// line); the others still run. claude is looked for only once a step needs it; claude's output file goes
// however the script ends.
// ponytail: a removal runs on what this Mac read moments before (the script can't recompute Claude Code's
// fingerprint), so a server the user changes there between that read and its removal, seconds apart, is
// still removed; and an add claude reports failed after it wrote (dying then) leaves that server the user's
// own. This Mac's own writes look again first in both cases. A fingerprint in sh if that ever bites.
export const WRITE_CONNECTORS = String.raw`probe=$1 brew_dirs=$2; shift 2
root="$HOME/SoloCrew"
${MCP}
${NEUTRAL}
o=$(mktemp) || exit 3
trap 'rm -f "$o"' EXIT
trap 'exit 3' HUP PIPE TERM
nl='
'
claude=
need() { [ -n "$claude" ] || { search=$(tools_path); claude=$(find_tool claude); } || { echo 'Claude Code isn’t installed there' >&2; exit 3; }; }
# The record as its lines say, a later line for a name winning and "-" taking it away; none: no record.
# Its status is whether it saved.
save() {
	j=$(printf '%s' "$w" | awk 'NF == 2 { if ($2 == "-") delete f[$1]; else f[$1] = $2 } END { for (n in f) printf "%s\"%s\":\"%s\"", (c++ ? "," : ""), n, f[n] }')
	if [ -z "$j" ]; then rm -f "$rec" || { say "failed:$i" "$tab""Couldn’t take its record away"; return 1; }
	else put "$rec" 600 "{\"version\":1,\"written\":{$j}}$nl" || { say "failed:$i" "$tab""Couldn’t write its record"; return 1; }; fi
}
section values
i=0
while [ $# -gt 0 ]; do
	config=$1 k=$2; shift 2
	rec="$config/${CONNECTOR_RECORD}"
	run=1
	if ! { inside "$config" && [ "$kept" = "$config" ]; }; then run=0; say "failed:$i" "$tab""It isn’t a config SoloCrew manages there"
	elif [ -L "$rec" ]; then run=0; say "failed:$i" "$tab""Its record is a link"; fi
	w= stuck=
	while [ "$k" -gt 0 ]; do w="$w$1 $2$nl"; shift 2; k=$((k - 1)); done
	k=$1; shift
	while [ "$k" -gt 0 ]; do
		if [ "$1" = add ]; then
			case " $stuck " in *" $2 "*) ;; *)
				[ $run = 0 ] || {
					need; w="$w$2 $4$nl"
					if save; then mcp add-json -s user "$2" "$3" || { w="$w$2 -$nl"; save; say "failed:$i" "$2$tab$(tail -n 1 "$o")"; }
					else w="$w$2 -$nl"; fi
				} ;;
			esac
			shift 4
		else
			[ $run = 0 ] || { need; if mcp remove -s user "$2"; then w="$w$2 -$nl"; save; else stuck="$stuck $2"; say "failed:$i" "$2$tab$(tail -n 1 "$o")"; fi; }
			shift 2
		fi
		k=$((k - 1))
	done
	[ $run = 0 ] || save
	i=$((i + 1))
done
finish`;

// One config's servers (`claude mcp list` in the neutral folder, in base64, with its status), for one the
// device offers or one of its agents uses (the values after the fourth); whether it is a config the app
// manages there (harness/claude/<name>, that very folder or not there yet), and for one, its files. claude
// lists a managed one with the keys its connectors need ($keys, their names), from the key store's files
// there, as an agent's start has them: never printed, and never for another config, a link by a managed
// config's name among them. What claude printed leaves the device with each key it was given taken out (6
// bytes or more, the longest first, as this Mac takes its own out): read from the environment, never an
// argument, and replaced as text, never as a pattern.
const LIST_CONNECTORS = `config=$1 probe=$2 brew_dirs=$3 keys=$4; shift 4
h="$HOME/SoloCrew/harness/claude" root="$HOME/SoloCrew"
${KNOWN_CONFIG}
${FILES}
${MCP}
section values
[ $known = 1 ] || { say unknown 1; finish; }
want=0 sent= n=${'$'}{config##*/}
case $config in "$h"/*/* | "$h"/.*) ;; "$h"/?*)
	case $n in -* | *[!A-Za-z0-9_-]*) ;; *)
		if { [ ! -e "$config" ] && [ ! -L "$config" ]; } || { inside "$config" && [ "$kept" = "$config" ]; }; then
			say managed "$n"; want=1
		fi ;;
	esac ;;
esac
search=$(tools_path); claude=$(find_tool claude)
say claude "$claude"
o=
if [ -n "$claude" ] && [ -d "$config" ]; then
	${NEUTRAL}
	o=$(mktemp) || exit 3
	# Every server's whole address is in it: it goes however the script ends.
	trap 'rm -f "$o"' EXIT
	trap 'exit 3' HUP PIPE TERM
	[ "$want" = 1 ] && for k in $keys; do
		f="$HOME/.solocrew/data/keys/$k"
		[ -f "$f" ] && [ ! -L "$f" ] && v=$(cat "$f") && export "$k=$v" && sent="$sent $k"
	done
	mcp list; say listed "$?"
fi
pass=values; [ "$want" = 0 ] || files 0
# Bytes, not characters (LC_ALL=C), so a key is matched as it is stored.
[ -z "$o" ] || { section list; LC_ALL=C /usr/bin/awk -v names="$sent" '
BEGIN {
	n = split(names, k, " ")
	for (i = 1; i <= n; i++) if (length(ENVIRON[k[i]]) >= 6) s[++c] = ENVIRON[k[i]]
	for (i = 2; i <= c; i++) { v = s[i]; for (j = i - 1; j > 0 && length(s[j]) < length(v); j--) s[j + 1] = s[j]; s[j + 1] = v }
}
{
	t = $0
	for (i = 1; i <= c; i++) { u = ""; while ((p = index(t, s[i])) > 0) { u = u substr(t, 1, p - 1) "…"; t = substr(t, p + length(s[i])) } t = u t }
	print t
}' "$o" | /usr/bin/base64; rm -f "$o"; }
pass=texts; [ "$want" = 0 ] || files 0
finish`;

type Answered = Extract<DeviceAnswer, {ok: true}>;

const firstOf = (answer: Answered, name: string) => answer.values.get(name)?.[0] ?? '';
const decoded = (answer: Answered, section: string) =>
	Buffer.from(answer.sections.get(section) ?? '', 'base64').toString('utf8');

/**
 * A config's record and servers there as FILES said them: `record` null when anything but a file it can read
 * is at its path (a link, say), `servers` null when its state file can't be read.
 */
function filesThere(
	answer: Answered,
	index: number,
): {readonly record: Map<string, string> | null; readonly servers: Record<string, unknown> | null} {
	const record =
		firstOf(answer, `record:${index}`) === 'unreadable'
			? null
			: readRecord(answer.values.has(`record:${index}`) ? decoded(answer, `record:${index}`) : null);
	const kind = firstOf(answer, `state:${index}`);
	if (kind === 'other') return {record, servers: null};
	if (kind !== 'file' || !answer.sections.has(`state:${index}`)) return {record, servers: {}};
	try {
		return {record, servers: serversIn(decoded(answer, `state:${index}`))};
	} catch {
		return {record, servers: null};
	}
}

/**
 * Writes each config name's list into its config there, the device's managed `harness/claude/<name>`: one
 * step of applying the configs there, in the device's turn. Only names whose list has connectors, or where
 * the app wrote some (`recorded`, as the configs' read script said), are looked at, so the rest cost nothing:
 * one script reads their records and state files, this Mac decides, and a second makes the changes. Says the
 * first failure, naming its config, and whether it was ssh not reaching the device; or null.
 */
// The device configs (`<device id>\n<name>`) this Mac ran the write script for, so may have given a record: an
// apply looks at them however old the configs' read is that says which have one (it was read before the turn).
// ponytail: this Mac's hint only; another Mac's apply there between this one's read and its turn still goes
// unseen until the next. The device's own word, read in the turn, if two Macs ever apply one device at once.
const gaveRecord = new Set<string>();
const recordKey = (device: SoloCrewDeviceRecord, name: string) => `${device.id}\n${name}`;

/** A device's connector step that didn't finish: the first reason, and whether ssh didn't reach the device. */
export interface Unwritten {
	readonly reason: string;
	readonly unreachable: boolean;
}
const failedThere = (reason: string | null): Unwritten | null =>
	reason === null ? null : {reason, unreachable: false};

export function applyConnectorsOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	soloCrewFolder: string,
	harness: string,
	names: ReadonlyArray<string>,
	recorded: ReadonlySet<string>,
): Promise<Unwritten | null> {
	// The lists read in the device's turn too: an apply that waited for it writes them as they are then.
	return inTurn(deviceTurn(device), async () => {
		let reason: string | null = null;
		const lists: Array<NamedList> = [];
		for (const name of names) {
			// A list that can't be read (one it may not open, say) is that name's failure alone: the rest apply.
			const {list} = await readListFile(soloCrewFolder, name);
			if (list === null) reason ??= `${name}: ${unreadable(name)}`;
			else if (list.connectors.length > 0 || recorded.has(name) || gaveRecord.has(recordKey(device, name))) {
				lists.push({name, ...list});
			}
		}
		if (lists.length === 0) return failedThere(reason);
		const unwritten = await writeConnectorsOnDevice(tools, paths, device, harness, lists);
		return failedThere(reason) ?? unwritten;
	});
}

async function writeConnectorsOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	harness: string,
	lists: ReadonlyArray<NamedList>,
): Promise<Unwritten | null> {
	let reason: string | null = null;
	const pairs = lists.flatMap(({name, connectors}) => [path.join(harness, name), connectors.length > 0 ? '1' : '0']);
	const read = await askDevice(tools, paths, device, READ_CONNECTORS, pairs);
	if (!read.ok) return {reason: read.reason, unreachable: read.unreachable};
	const values: Array<string> = [];
	const changed: Array<string> = [];
	// Per changed config, whether its record ends empty when every step works: none kept and nothing added.
	const emptied: Array<boolean> = [];
	for (const [index, {name, connectors, held}] of lists.entries()) {
		if (!read.values.has(`managed:${index}`)) {
			reason ??= `${name}: it isn’t a config SoloCrew manages there`;
			continue;
		}
		const {record, servers} = filesThere(read, index);
		if (record === null) {
			reason ??= `${name}: its record can’t be read`;
			continue;
		}
		if (record.size === 0) gaveRecord.delete(recordKey(device, name));
		if (connectors.length === 0 && record.size === 0) continue;
		if (servers === null) {
			reason ??= `${name}: its Claude state file can’t be read`;
			continue;
		}
		const plan = planConnectors(connectors, servers, record, held);
		logConflicts(name, plan);
		if (!plan.changed) continue;
		changed.push(name);
		emptied.push(plan.kept.size === 0 && plan.steps.every((step) => step.op === 'remove'));
		// Before the script runs: one cut short may still have left a record.
		gaveRecord.add(recordKey(device, name));
		values.push(...writeValues(path.join(harness, name), plan.kept, plan.steps));
	}
	if (changed.length === 0) return failedThere(reason);
	const setting = [PROBE_SCRIPT, DEVICE_SETTING.brewDirs];
	const written = await askDevice(tools, paths, device, WRITE_CONNECTORS, [...setting, ...values], WRITE_MS);
	if (!written.ok) {
		return failedThere(reason) ?? {reason: `${changed[0]}: ${written.reason}`, unreachable: written.unreachable};
	}
	for (const [index, name] of changed.entries()) {
		const [server = '', line = ''] = firstOf(written, `failed:${index}`).split('\t');
		if (written.values.has(`failed:${index}`)) {
			reason ??= `${name}: ${[server, cleanReason(line) || 'claude mcp failed'].filter(Boolean).join(': ')}`;
		} else if (emptied[index]) {
			// Its record is gone: the name costs nothing again.
			gaveRecord.delete(recordKey(device, name));
		}
	}
	return failedThere(reason);
}

/** The servers a config on a device reaches, as connectorsHere reads this Mac's. `recorded`: its agents' configs there. */
export async function connectorsOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	soloCrewFolder: string,
	folder: string,
	recorded: ReadonlyArray<string>,
): Promise<SoloCrewConnectors> {
	const keys = (await connectorStartKeys(soloCrewFolder, managedNameThere(folder))).map((pair) => pair.key);
	// The device holds copies of this Mac's keys, and takes out of claude's output what it gave claude (an old
	// value, for one changed while it slept); this Mac takes out what it holds.
	const held = secretsOf(await keysHere(paths, keys));
	const values = [folder, PROBE_SCRIPT, DEVICE_SETTING.brewDirs, keys.join(' '), ...recorded];
	const answer = await askDevice(tools, paths, device, LIST_CONNECTORS, values, LIST_MS);
	if (!answer.ok) {
		return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: masked(answer.reason, held)};
	}
	if (answer.values.has('unknown')) throw new Error('Unknown Claude config');
	if (firstOf(answer, 'claude') === '')
		return {outcome: 'failed', reason: `Claude Code isn’t installed on ${device.name}`};
	const output = decoded(answer, 'list');
	if (answer.values.has('listed') && firstOf(answer, 'listed') !== '0') {
		return {outcome: 'failed', reason: cleanReason(lastLine(output), held) || 'claude mcp list failed'};
	}
	const managed = firstOf(answer, 'managed');
	const name = isConfigName(managed) ? managed : null;
	const {record, servers} = name === null ? {record: new Map<string, string>(), servers: {}} : filesThere(answer, 0);
	if (record === null) return {outcome: 'failed', reason: 'Its record can’t be read'};
	if (servers === null) return {outcome: 'failed', reason: 'Its Claude state file can’t be read'};
	const listed = parseMcpList(output, held);
	return connectorsFrom(device.id, folder, soloCrewFolder, name, listed, record, servers);
}

// --- Changing a list ---

const refused = (reason: string): SoloCrewConnectorChange => ({outcome: 'refused', reason});
// Why no change of a name's list is made while its file can't be read.
const cantChange = (name: string) => `${unreadable(name)}; fix it or take it away first`;

/** Applies the configs of a name (the IPC's apply on every Mac). */
type Apply = (name: string) => Promise<ReadonlyArray<SoloCrewConfigApplied>>;

/**
 * Changes a name's list (`edit` gives its new entries, or why not), written over the file only while it is
 * what was read, then `recorded` (an adopted server, recorded as the app's there), then `apply`. A record that
 * couldn't be written leaves the list changed: adopting the same server again then records it.
 */
async function changeList(
	soloCrewFolder: string,
	name: string,
	edit: (list: List) => ReadonlyArray<unknown> | string,
	apply: Apply,
	recorded?: () => Promise<void>,
): Promise<SoloCrewConnectorChange> {
	const {list, revision} = await readListFile(soloCrewFolder, name);
	if (list === null) return refused(cantChange(name));
	const entries = edit(list);
	if (typeof entries === 'string') return refused(entries);
	const raw = {...list.raw, version: list.raw.version ?? 1, connectors: entries};
	if (!(await saveList(soloCrewFolder, name, raw, revision))) {
		return refused(`${shown(name)} changed meanwhile (another Mac’s sync, say); try again`);
	}
	try {
		await recorded?.();
	} catch (error) {
		return refused(`Couldn’t record it as SoloCrew’s there: ${errorMessage(error)}; try again`);
	}
	return {outcome: 'saved', applied: await apply(name)};
}

/** Whether a list file's entry, one the list takes or one it skips, has the name `name` (ignoring case). */
const isNamed = (entry: unknown, name: string): entry is {readonly name: string} =>
	isPlainRecord(entry) && typeof entry.name === 'string' && fold(entry.name) === fold(name);
// An entry skipped (for breaking a rule) has its name still: a second entry by it is never added.
const hasName = (list: List, name: string) => list.entries.some((entry) => isNamed(entry, name));

/** Claude Code's entry for a server (as mcpServers or a pasted JSON holds it) as a list's entry, or why not. */
function fromClaudeEntry(name: string, entry: unknown): Record<string, unknown> | string {
	if (!isPlainRecord(entry)) return `${name} isn’t a server entry`;
	const type = entry.type ?? (entry.url !== undefined ? 'http' : 'stdio');
	const known = type === 'stdio' ? ['type', 'command', 'args', 'env'] : ['type', 'url', 'headers'];
	const other = Object.keys(entry).filter((key) => !known.includes(key));
	// Settings a list doesn't hold would be lost when the app writes the server again.
	// Only a plain name is quoted: one read from the config's file (an adoption) may be a value put in a key's place.
	const named = other.map((key) =>
		/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key) && !looksSecret(key) ? key : 'one not named here',
	);
	if (other.length > 0) return `${name} has settings a connector doesn’t keep: ${named.join(', ').slice(0, 200)}`;
	const {url, headers, command, args, env} = entry;
	if (type === 'stdio') return {name, transport: 'stdio', command, args: args ?? [], ...(env !== undefined && {env})};
	return {name, transport: type, url, ...(headers !== undefined && {headers})};
}

/** A bare server entry: its `type`, `url` or `command` a string (a server may be named `type`). */
const isEntry = (value: unknown): boolean =>
	isPlainRecord(value) && ['type', 'url', 'command'].some((key) => typeof value[key] === 'string');

/**
 * A JSON server entry: one `{"name": {…}}`, `{"mcpServers": {"name": {…}}}`, or a bare entry and `name`.
 */
function fromJson(value: unknown, name: string | undefined): Record<string, unknown> | string {
	if (!isPlainRecord(value)) return 'That JSON isn’t a server entry';
	const keys = Object.keys(value);
	if (isEntry(value)) {
		return name === undefined ? 'A server entry without its name needs one' : fromClaudeEntry(name, value);
	}
	// `{"mcpServers": {"type": …}}` is one server named mcpServers, not the wrapper around none.
	const wrapped = keys.length === 1 && keys[0] === 'mcpServers' && !isEntry(value.mcpServers);
	const servers = wrapped ? value.mcpServers : value;
	if (!isPlainRecord(servers) || Object.keys(servers).length !== 1) return 'Add one server at a time';
	const [[named, entry]] = Object.entries(servers);
	return fromClaudeEntry(named, entry);
}

/**
 * A line's words as a POSIX shell splits them (quotes, backslashes, line continuations), or null for more than
 * words: a substitution, a redirection, or another command, on that line or a later one (only blank lines and
 * comments may follow it).
 */
export function shellWords(line: string): Array<string> | null {
	const words: Array<string> = [];
	let word = '';
	let started = false;
	const onlyComments = (rest: string) => rest.split('\n').every((each) => /^\s*(?:#.*)?$/.test(each));
	for (let at = 0; at < line.length; at += 1) {
		const c = line[at];
		if (c === "'") {
			const end = line.indexOf("'", at + 1);
			if (end === -1) return null;
			word += line.slice(at + 1, end);
			started = true;
			at = end;
		} else if (c === '"') {
			started = true;
			for (at += 1; at < line.length && line[at] !== '"'; at += 1) {
				// A substitution runs something even in double quotes.
				if (line[at] === '`' || (line[at] === '$' && line[at + 1] === '(')) return null;
				if (line[at] === '\\' && '"\\$`\n'.includes(line[at + 1] ?? '')) {
					at += 1;
					if (line[at] !== '\n') word += line[at];
				} else word += line[at];
			}
			if (at >= line.length) return null;
		} else if (c === '\\') {
			if (at + 1 >= line.length) return null;
			at += 1;
			if (line[at] !== '\n') {
				word += line[at];
				started = true;
			}
		} else if (c === '\n') {
			// An unquoted line break ends the command.
			if (!onlyComments(line.slice(at + 1))) return null;
			break;
		} else if (/\s/.test(c)) {
			if (started) words.push(word);
			word = '';
			started = false;
		} else if (c === '#' && !started) {
			// A comment runs to its line's end.
			const end = line.indexOf('\n', at);
			if (end !== -1 && !onlyComments(line.slice(end + 1))) return null;
			break;
		} else if (';&|<>()`'.includes(c)) {
			// Another command, a redirection or a substitution: not one claude mcp add.
			return null;
		} else {
			word += c;
			started = true;
		}
	}
	if (started) words.push(word);
	return words;
}

/**
 * One `claude mcp add [options] <name> <commandOrUrl> [args…]` line, read as Claude Code reads it, as a
 * list's entry, or why not: -t/--transport, -e/--env KEY=value, -H/--header "Name: value", -s/--scope
 * (ignored: the app writes user scope), and -- before a program and its own flags. -e and -H, given their
 * value as the next word, take each word after it up to the next option or --, as Claude Code 2.1.341's do,
 * each refused unless it is KEY=value or "Name: value": `-e A=1 one -- npx x` gives one as a variable.
 */
function fromAddLine(text: string): Record<string, unknown> | string {
	const words = shellWords(text);
	if (words === null || words[0] !== 'claude' || words[1] !== 'mcp' || words[2] !== 'add') {
		return 'That isn’t one claude mcp add line';
	}
	let transport = 'stdio';
	const env: Array<[string, string]> = [];
	const headers: Array<[string, string]> = [];
	const positional: Array<string> = [];
	let rest: Array<string> = [];
	// What -e and -H take, or why not.
	const variable = (pair: string) => {
		const split = pair.indexOf('=');
		if (split < 1) return `${pair.slice(0, 100) || '-e'} isn’t KEY=value`;
		env.push([pair.slice(0, split), pair.slice(split + 1)]);
		return null;
	};
	const header = (line: string) => {
		const split = line.indexOf(':');
		if (split < 1) return `${line.slice(0, 100) || '-H'} isn’t "Name: value"`;
		headers.push([line.slice(0, split).trim(), line.slice(split + 1).trim()]);
		return null;
	};
	// The -e or -H whose words are still being taken.
	let taking: typeof variable | null = null;
	for (let at = 3; at < words.length; at += 1) {
		const word = words[at];
		if (word === '--') {
			rest = words.slice(at + 1);
			break;
		}
		if (taking !== null && !word.startsWith('-')) {
			const refused = taking(word);
			if (refused !== null) return refused;
			continue;
		}
		taking = null;
		const equals = word.startsWith('--') ? word.indexOf('=') : -1;
		const flag = equals === -1 ? word : word.slice(0, equals);
		const value = () => (equals === -1 ? words[(at += 1)] : word.slice(equals + 1));
		if (flag === '-t' || flag === '--transport') {
			transport = value() ?? '';
			if (!['stdio', 'sse', 'http'].includes(transport))
				return `${transport || 'That'} isn’t a transport Claude Code takes`;
		} else if (flag === '-s' || flag === '--scope') {
			value();
		} else if (flag === '-e' || flag === '--env' || flag === '-H' || flag === '--header') {
			const take = flag === '-e' || flag === '--env' ? variable : header;
			const refused = take(value() ?? '');
			if (refused !== null) return refused;
			// --env=A=1 is one value, as Claude Code takes it.
			if (equals === -1) taking = take;
		} else if (word.startsWith('-')) {
			return `SoloCrew doesn’t take ${flag.replace(/=.*/s, '').slice(0, 40)} in a claude mcp add line`;
		} else {
			positional.push(word);
		}
	}
	const [name, ...program] = [...positional, ...rest];
	if (name === undefined || positional.length === 0) return 'The line needs a name';
	if (transport !== 'stdio') {
		if (program.length !== 1) return 'An http or sse server needs one address after its name';
		if (env.length > 0) return 'An http or sse server takes no -e';
		return {name, transport, url: program[0], ...(headers.length > 0 && {headers: Object.fromEntries(headers)})};
	}
	if (program.length === 0) return 'A program needs its command after its name';
	if (headers.length > 0) return 'A program takes no -H';
	const variables = env.length > 0 && {env: Object.fromEntries(env)};
	return {name, transport, command: program[0], args: program.slice(1), ...variables};
}

/** A connector's name from its address's host (mcp.linear.app: linear), or '' when it has none to give. */
function nameFromUrl(url: string): string {
	try {
		const {hostname} = new URL(url);
		if (hostname === 'localhost' || net.isIP(hostname) !== 0) return '';
		const labels = hostname.split('.').slice(0, -1);
		const named = labels.filter((label) => !['mcp', 'www', 'api', 'ai', 'app'].includes(label)).at(-1) ?? '';
		return named.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
	} catch {
		return '';
	}
}

/** What the window sends to add, checked before any file is touched. */
export function readConnectorInput(value: unknown): SoloCrewConnectorInput {
	const fields = isPlainRecord(value) ? Object.keys(value) : null;
	const only = (allowed: ReadonlyArray<string>) => fields?.every((key) => allowed.includes(key)) === true;
	const text = (field: unknown, max: number) =>
		field === undefined || (typeof field === 'string' && field.length <= max);
	if (isPlainRecord(value) && typeof value.catalog === 'string' && only(['catalog', 'variable'])) {
		if (value.catalog.length <= 40 && text(value.variable, 256)) return value as SoloCrewConnectorInput;
	}
	if (isPlainRecord(value) && typeof value.text === 'string' && only(['text', 'name'])) {
		if (value.text.length <= 64 * 1024 && text(value.name, 64)) return value as SoloCrewConnectorInput;
	}
	throw new Error('Invalid connector');
}

/** An add's input as a connector, never run: a catalog pick, an https address, a JSON entry or a claude mcp add line. */
export function parseConnectorInput(input: SoloCrewConnectorInput): Connector | string {
	let entry: Record<string, unknown> | string;
	if ('catalog' in input) {
		const pick = SOLOCREW_CONNECTOR_CATALOG.find((each) => each.id === input.catalog);
		if (pick === undefined) return 'That isn’t a connector SoloCrew offers';
		const url = catalogUrl(pick, input.variable);
		if (url === null) return `That isn’t a site or address ${pick.name} is added at`;
		entry = {name: pick.id, transport: 'http', url, catalog: pick.id};
	} else {
		// Line breaks as a shell reads them, wherever the text was pasted from.
		const text = input.text.replace(/\r\n?/g, '\n').trim();
		const name = input.name?.trim() || undefined;
		if (text.startsWith('{')) {
			let value: unknown;
			try {
				value = JSON.parse(text);
			} catch {
				return 'That isn’t JSON';
			}
			entry = fromJson(value, name);
		} else if (/^claude\s/.test(text)) {
			entry = fromAddLine(text);
		} else if (/^https?:\/\/\S+$/i.test(text)) {
			entry = {name: name ?? nameFromUrl(text), transport: 'http', url: text};
		} else {
			return 'Give an https address, a JSON server entry or a claude mcp add line';
		}
	}
	return typeof entry === 'string' ? entry : readConnector(entry);
}

/**
 * Why a config of that name reaches the connector's address already, from a plugin or claude.ai, or null.
 * `macs`: this Mac's and its paired devices' ids.
 */
function reachedAlready(
	soloCrewFolder: string,
	macs: ReadonlyArray<string>,
	name: string,
	connector: Connector,
): string | null {
	if (connector.url === undefined) return null;
	const address = sameAddress(connector.url);
	for (const each of reached.values()) {
		// Only a config of this SoloCrew folder's on a Mac still paired: one read before a switch to another
		// folder, or on a device since unpaired, says nothing here.
		const same = each.soloCrew === soloCrewFolder && macs.includes(each.mac) && fold(each.name) === fold(name);
		const found = same ? each.from.find(([url]) => url === address) : undefined;
		if (found !== undefined) return `A config named ${each.name} reaches that server already, from ${found[1]}`;
	}
	return null;
}

/** Why a connector added can't join a list as read: a name an entry has (one the list skips too), or too many keys. */
function joinProblem(list: List, connector: Connector): string | null {
	if (hasName(list, connector.name)) return `The list has ${connector.name} already`;
	return overBudget([...list.connectors, connector]) ? TOO_MANY_KEYS : null;
}

/**
 * Adds a connector to a name's list, then applies the name's configs; refused as SoloCrewConnectorChange says.
 * `macs`: this Mac's and its paired devices' ids.
 */
export function addConnector(
	soloCrewFolder: string,
	name: string,
	input: SoloCrewConnectorInput,
	apply: Apply,
	macs: ReadonlyArray<string>,
): Promise<SoloCrewConnectorChange> {
	return inTurn(listTurn(name), async () => {
		const connector = parseConnectorInput(input);
		if (typeof connector === 'string') return refused(connector);
		const elsewhere = reachedAlready(soloCrewFolder, macs, name, connector);
		if (elsewhere !== null) return refused(elsewhere);
		return changeList(
			soloCrewFolder,
			name,
			(list) => joinProblem(list, connector) ?? [...list.entries, connector],
			apply,
		);
	});
}

/**
 * What addConnector would add for `input`, refused as it refuses it and in the same order (what can't be read, an
 * address a config of that name reaches already, a list that can't be read, then the list's own reasons), with
 * nothing written: for the window to show before Add, so never the whole address or a value. Outside the list's
 * turn: it only reads.
 */
export async function previewConnector(
	soloCrewFolder: string,
	name: string,
	input: SoloCrewConnectorInput,
	macs: ReadonlyArray<string>,
): Promise<SoloCrewConnectorPreview> {
	const connector = parseConnectorInput(input);
	if (typeof connector === 'string') return {outcome: 'refused', reason: connector};
	const {list} = await readListFile(soloCrewFolder, name);
	const reason =
		reachedAlready(soloCrewFolder, macs, name, connector) ??
		(list === null ? cantChange(name) : joinProblem(list, connector));
	if (reason !== null) return {outcome: 'refused', reason};
	return {
		outcome: 'understood',
		name: connector.name,
		transport: connector.transport,
		host: hostOf(connector),
		keys: keysOf(connector),
	};
}

/** Takes a connector off a name's list, then applies the name's configs, so the app's server goes from each. */
export function removeConnector(
	soloCrewFolder: string,
	name: string,
	connector: string,
	apply: Apply,
): Promise<SoloCrewConnectorChange> {
	return inTurn(listTurn(name), () =>
		changeList(
			soloCrewFolder,
			name,
			(list) => {
				// Among the file's entries, so one skipped for breaking a rule (its server held as it is) can go too.
				return hasName(list, connector)
					? list.entries.filter((entry) => !isNamed(entry, connector))
					: 'That connector isn’t in the list';
			},
			apply,
		),
	);
}

/** A config's server of the user's own as a list's connector, or why it can't be adopted. */
function adoptable(server: string, servers: Readonly<Record<string, unknown>>, record: Written): Connector | string {
	if (!Object.hasOwn(servers, server)) return 'That config has no server of its own by that name';
	if (isMine(record, servers, server)) return 'SoloCrew manages that server there already';
	const entry = fromClaudeEntry(server, servers[server]);
	return typeof entry === 'string' ? entry : readConnector(entry);
}

/** Where an adopted server is: a managed config's folder here, or one on a device, with its name. */
export type AdoptFrom =
	| {readonly device: null; readonly folder: string; readonly name: string}
	| {
			readonly device: SoloCrewDeviceRecord;
			readonly tools: DeviceTools;
			readonly paths: SoloCrewPaths;
			readonly folder: string;
	  };

/**
 * "Let SoloCrew manage it": a server of the user's own in a managed config, copied into its name's list as
 * it is, then recorded as the app's on that Mac, with the fingerprint of what is there, then applied. Refused
 * for a value of its own (synced with the list, it would be a secret in git) and for a name an entry of the
 * list has (one the list skips too) with another server; with this very server (adopted before, its record
 * not written then) it is recorded now.
 */
export async function adoptConnector(
	soloCrewFolder: string,
	from: AdoptFrom,
	server: string,
	apply: Apply,
): Promise<SoloCrewConnectorChange> {
	let name: string;
	let servers: Record<string, unknown>;
	let record: Written;
	// Each records the server in its turn, the record read again there: an apply may have written it since.
	let recordThere: (fingerprint: string) => Promise<void>;
	if (from.device === null) {
		name = from.name;
		const file = path.join(from.folder, CONNECTOR_RECORD);
		servers = await serversHere(from.folder);
		const read = await recordHere(file).catch((error: unknown) => errorMessage(error));
		if (typeof read === 'string') return refused(read);
		record = read;
		recordThere = async (fingerprint) =>
			inTurn(await hereTurn(from.folder), async () => {
				const written = (await recordHere(file)).set(server, fingerprint);
				await writeFileAtomically(file, recordText(written), 0o600);
			});
	} else {
		const {device, tools, paths, folder} = from;
		// Nothing of a folder that isn't a managed config's is read there.
		if (managedNameThere(folder) === null) return refused('SoloCrew doesn’t manage that config');
		const read = await askDevice(tools, paths, device, READ_CONNECTORS, [folder, '1']);
		if (!read.ok) return refused(read.reason);
		const shape = `${firstOf(read, 'home')}/SoloCrew/harness/claude/${path.basename(folder)}`;
		if (shape !== folder || !read.values.has('managed:0')) return refused('SoloCrew doesn’t manage that config');
		name = path.basename(folder);
		const files = filesThere(read, 0);
		if (files.record === null) return refused('Its record can’t be read');
		if (files.servers === null) return refused('Its Claude state file can’t be read');
		servers = files.servers;
		record = files.record;
		recordThere = (fingerprint) =>
			inTurn(deviceTurn(device), async () => {
				const again = await askDevice(tools, paths, device, READ_CONNECTORS, [folder, '0']);
				if (!again.ok) throw new Error(again.reason);
				const kept = filesThere(again, 0).record;
				if (kept === null) throw new Error('its record can’t be read');
				const written = kept.set(server, fingerprint);
				const values = [PROBE_SCRIPT, DEVICE_SETTING.brewDirs, ...writeValues(folder, written)];
				const answer = await askDevice(tools, paths, device, WRITE_CONNECTORS, values, WRITE_MS);
				if (!answer.ok) throw new Error(answer.reason);
				if (answer.values.has('failed:0')) throw new Error('its record couldn’t be written');
			});
	}
	return inTurn(listTurn(name), async () => {
		const connector = adoptable(server, servers, record);
		if (typeof connector === 'string') return refused(connector);
		const form = canonical(claudeForm(connector));
		return changeList(
			soloCrewFolder,
			name,
			(list) => {
				const same = list.connectors.find((other) => fold(other.name) === fold(server));
				// This very server, by its very name (another case is another server to Claude Code), adopted
				// before and its record not written then: recorded now.
				if (same !== undefined && same.name === server && canonical(claudeForm(same)) === form) return list.entries;
				// Any other entry by that name, one the list skips too.
				const taken = list.entries.find((entry) => isNamed(entry, server));
				if (isNamed(taken, server)) return `The list has ${taken.name} already`;
				return overBudget([...list.connectors, connector]) ? TOO_MANY_KEYS : [...list.entries, connector];
			},
			apply,
			() => recordThere(fingerprintOf(servers[server])),
		);
	});
}

// --- Signing in ---

/** Where a sign-in's browser goes, and the redirect it comes back to: http://localhost:<port>/callback. */
export interface Authorization {
	readonly url: string;
	readonly state: string;
	readonly port: number;
}

/**
 * The address `claude mcp login --no-browser` prints after "Visit this URL to authorize:" (an OSC 8 link and
 * its text, in color), once its line is whole: null until then, `invalid` for one SoloCrew doesn't open (not
 * https, no state, or a redirect other than http://localhost:<port>/callback).
 */
export function readAuthorization(output: string): Authorization | 'invalid' | null {
	const text = stripEscapes(output);
	const at = text.indexOf('Visit this URL to authorize:');
	if (at === -1) return null;
	// Anchored: an unanchored match would try again from every character of a long line not whole yet.
	const printed = /^\s*(\S+)\s/.exec(text.slice(at + 'Visit this URL to authorize:'.length))?.[1];
	if (printed === undefined) return null;
	try {
		const url = new URL(printed);
		const state = url.searchParams.get('state') ?? '';
		const redirect = /^http:\/\/localhost:([0-9]{1,5})\/callback$/.exec(url.searchParams.get('redirect_uri') ?? '');
		const port = Number(redirect?.[1] ?? 0);
		if (url.protocol !== 'https:' || state === '' || port < 1 || port > 65535) return 'invalid';
		return {url: printed, state, port};
	} catch {
		return 'invalid';
	}
}

/** Whether `url` is the sign-in's redirect, as claude gave it: http://localhost, that port, /callback, that state. */
export function isCallback(url: URL, authorization: Authorization): boolean {
	return (
		url.protocol === 'http:' &&
		url.hostname === 'localhost' &&
		Number(url.port) === authorization.port &&
		url.pathname === '/callback' &&
		url.searchParams.get('state') === authorization.state
	);
}

// One body for both Macs, run with its input kept (deviceScript): claude mcp login under a pseudo-terminal of
// its own (script), in the neutral folder, with the config's environment. Everything but cat reads /dev/null;
// what comes on standard input after the script is the login's (a redirect address, then a newline), which
// cat hands script through a pipe (script refuses a socket, which ssh's standard input and Node's are, and a
// fifo, which is one on macOS); when it ends (this Mac closed it, or the connection dropped), the login is
// ended. Prints `@@solocrew:ended:<nonce>=<status>` when it ends, the nonce being this sign-in's, so nothing
// claude prints passes for it. claude's terminal reads without the line discipline's limit (-icanon), or a
// redirect line of over 1024 bytes would wait there for good. With the keys its config's connectors need, as
// an agent's start has them (an address can name its tenant with one): on this Mac in the environment it is
// given, on a device from the key store's files there ($keys, their names), never printed, and only for that
// very managed folder there, a child of its harness/claude whose real path is itself (PRELUDE's inside: a link
// by a managed config's name, or a config in another SoloCrew folder inside that one, gets none). Values: the config,
// the server, the nonce, then on this Mac its claude, PATH and neutral folder (empty on a device, which finds
// them as its other scripts do), the tool search's, the keys' names, and the configs its agents use.
const LOGIN = String.raw`config=$1 name=$2 nonce=$3 claude=$4 search=$5 d=$6 probe=$7 brew_dirs=$8 keys=$9; shift 9
{
	h="$HOME/SoloCrew/harness/claude" root="$HOME/SoloCrew"
	${KNOWN_CONFIG}
	[ $known = 1 ] || { echo 'Unknown Claude config' >&2; exit 3; }
	[ -d "$config" ] || { echo 'That Claude config isn’t there yet' >&2; exit 3; }
	if [ -z "$claude" ]; then
		search=$(tools_path); claude=$(find_tool claude) || { echo 'Claude Code isn’t installed there' >&2; exit 3; }
	fi
	[ -n "$d" ] || { ${NEUTRAL}; }
	# Only that very managed folder: a child of this device's harness/claude, its real path itself. inside sets
	# r, f and kept, all set again before they are read.
	[ "${'$'}{config%/*}" = "$h" ] && inside "$config" && [ "$kept" = "$config" ] && for k in $keys; do
		f="$HOME/.solocrew/data/keys/$k"
		[ -f "$f" ] && [ ! -L "$f" ] && v=$(cat "$f") && export "$k=$v"
	done
	w=$(mktemp -d "${'$'}{d%/*}/.connector-login-XXXXXX") || exit 3
	trap 'rm -rf "$w"' EXIT
	if [ "$config" = "$HOME/.claude" ]; then set -- /usr/bin/env -u CLAUDE_CONFIG_DIR "PATH=$search"
	else set -- /usr/bin/env "PATH=$search" "CLAUDE_CONFIG_DIR=$config"; fi
} </dev/null
login() {
	cd "$d" || exit 3
	# The pipe, said outright: an asynchronous command's input would be /dev/null.
	"$@" <&0 &
	s=$!
	echo "$s" > "$w/pid"
	# Its own end, as this Mac's: a connection that dropped leaves standard input open there until sshd
	# notices, maybe hours later. It looks each second, so it ends within one of the login, and it holds none
	# of the session's descriptors, so it never keeps ssh waiting.
	{ i=0; while [ -f "$w/pid" ] && [ $i -lt ${LOGIN_MS / 1000} ]; do sleep 1; i=$((i + 1)); done; [ -f "$w/pid" ] && kill "$s"; } </dev/null >/dev/null 2>&1 &
	wait "$s"; r=$?
	rm -f "$w/pid"
	printf '\n@@solocrew:ended:%s=%s\n' "$nonce" "$r"
}
{ cat; kill "$(cat "$w/pid" 2>/dev/null)" 2>/dev/null; } | login "$@" /usr/bin/script -q /dev/null /bin/sh -c 'stty -icanon 2>/dev/null; exec "$0" "$@"' "$claude" mcp login "$name" --no-browser
finish`;

interface Login {
	readonly id: string;
	/** Its Mac and config: one waiting sign-in each. */
	readonly key: string;
	readonly child: ChildProcess;
	authorization: Authorization | null;
	status: SoloCrewConnectorLoginStatus;
	/** On a device, where this Mac listens for the browser's redirect, to hand it on. */
	listeners: Array<http.Server>;
	delivered: boolean;
	expiry: NodeJS.Timeout | null;
}

const logins = new Map<string, Login>();

const SIGNED_IN_PAGE =
	'<!doctype html><meta charset="utf-8"><title>Signed in</title><p>Sign-in finished. You can close this tab and go back to SoloCrew.</p>\n';
// For a redirect that carries an error (access denied, say) or no code: never its own words, which the
// provider, or anyone, could have put there.
const NOT_SIGNED_IN_PAGE =
	'<!doctype html><meta charset="utf-8"><title>Not signed in</title><p>The sign-in didn’t finish. You can close this tab and go back to SoloCrew.</p>\n';

/**
 * Ends a waiting sign-in: listeners closed, its input ended (the script ends the login), killed if it lingers.
 * Its status can be asked for 10 minutes more; then it is forgotten.
 */
function end(login: Login, state: SoloCrewConnectorLoginStatus['state'], reason: string | null): void {
	if (login.status.state !== 'waiting') return;
	login.status = {state, reason};
	if (login.expiry !== null) clearTimeout(login.expiry);
	for (const listener of login.listeners) listener.close();
	login.listeners = [];
	login.child.stdin?.end();
	setTimeout(() => {
		if (login.child.exitCode === null && login.child.signalCode === null) login.child.kill();
	}, 2_000).unref();
	setTimeout(() => logins.delete(login.id), LOGIN_MS).unref();
}

/** Listens for the browser's redirect on 127.0.0.1 and ::1 at the sign-in's port; false when it can't. */
async function listenFor(login: Login, authorization: Authorization): Promise<boolean> {
	const answer = (request: http.IncomingMessage, response: http.ServerResponse) => {
		const target = request.url ?? '';
		let url: URL | null = null;
		try {
			url = target.startsWith('/') ? new URL(target, `http://localhost:${authorization.port}`) : null;
		} catch {}
		const ok =
			request.method === 'GET' &&
			login.status.state === 'waiting' &&
			!login.delivered &&
			!hasControl(target) &&
			url !== null &&
			isCallback(url, authorization);
		if (!ok) {
			response.writeHead(404, {'content-type': 'text/plain; charset=utf-8'});
			response.end('Not found\n');
			return;
		}
		login.delivered = true;
		response.writeHead(200, {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-store',
			connection: 'close',
		});
		// Handed on either way: claude ends with its own reason for one that carries an error.
		const code = url?.searchParams.get('code') ?? '';
		response.end(code !== '' && !url?.searchParams.has('error') ? SIGNED_IN_PAGE : NOT_SIGNED_IN_PAGE);
		login.child.stdin?.write(`http://localhost:${authorization.port}${target}\n`);
		// One redirect is all it takes: the port is the device's again.
		for (const listener of login.listeners) listener.close();
		login.listeners = [];
	};
	const bind = (host: string) =>
		new Promise<http.Server | 'unavailable' | 'taken'>((resolve) => {
			const server = http.createServer(answer);
			server.once('error', (error: NodeJS.ErrnoException) =>
				resolve(['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code ?? '') ? 'unavailable' : 'taken'),
			);
			server.listen({port: authorization.port, host, exclusive: true}, () => resolve(server));
		});
	const [v4, v6] = await Promise.all([bind('127.0.0.1'), bind('::1')]);
	const bound = [v4, v6].filter((server): server is http.Server => typeof server !== 'string');
	// A port another program has there could take the redirect: the window asks for it instead. A Mac
	// without IPv6 has no ::1 to listen on.
	if (typeof v4 === 'string' || v6 === 'taken' || login.status.state !== 'waiting') {
		for (const server of bound) server.close();
		return false;
	}
	login.listeners = bound;
	return true;
}

/**
 * Starts a sign-in: its script on `child`'s standard input, kept open; answers once claude says where to sign
 * in. On a device (`remote`) this Mac listens for the browser's redirect, to hand it on. Why it failed never
 * shows `held` (secretsOf', the keys it was given).
 */
function begin(
	key: string,
	remote: boolean,
	start: () => ChildProcess,
	values: (nonce: string) => Array<string>,
	held: ReadonlyArray<string>,
) {
	if ([...logins.values()].some((login) => login.key === key && login.status.state === 'waiting')) {
		return Promise.reject(new Error('A sign-in for this config is under way; cancel it first'));
	}
	const nonce = randomBytes(8).toString('hex');
	const child = start();
	const login: Login = {
		id: randomUUID(),
		key,
		child,
		authorization: null,
		status: {state: 'waiting', reason: null},
		listeners: [],
		delivered: false,
		expiry: null,
	};
	logins.set(login.id, login);
	login.expiry = setTimeout(() => end(login, 'expired', null), LOGIN_MS);
	login.expiry.unref();
	child.stdin?.on('error', () => undefined);
	child.stdin?.write(deviceScript(LOGIN, values(nonce), true));
	const marker = new RegExp(`\\n@@solocrew:ended:${nonce}=([0-9]+)\\n`);
	// What claude printed (once its address is read, only the last of it, enough for the marker and a reason),
	// how much it printed in all, and what ssh or the script's shell said.
	let output = '';
	let printed = 0;
	let errors = '';
	return new Promise<SoloCrewConnectorLogin>((resolve, reject) => {
		// Once answered, a settled promise ignores the rest.
		const fail = (reason: string) => {
			end(login, 'failed', reason);
			reject(new Error(reason));
		};
		const waited = setTimeout(() => fail('Claude Code didn’t say where to sign in within a minute'), URL_MS);
		child.stdout?.setEncoding('utf8');
		child.stdout?.on('data', (chunk: string) => {
			if (login.status.state !== 'waiting') return;
			printed += chunk.length;
			if (printed > MAX_LOGIN_OUTPUT) return fail('Claude Code printed more than a sign-in does');
			output = login.authorization === null ? output + chunk : (output + chunk).slice(-8192);
			if (login.authorization === null) {
				const found = readAuthorization(output);
				if (found === 'invalid') return fail('Claude Code gave an address SoloCrew doesn’t open');
				if (found !== null) {
					login.authorization = found;
					clearTimeout(waited);
					void (remote ? listenFor(login, found) : Promise.resolve(true)).then((listening) => {
						if (login.status.state !== 'waiting') return;
						resolve({loginId: login.id, url: found.url, port: found.port, needsPaste: !listening});
					});
				}
			}
			const ended = marker.exec(output);
			if (ended !== null) {
				clearTimeout(waited);
				const code = Number(ended[1]);
				if (code === 0 && login.authorization !== null) end(login, 'signed-in', null);
				else fail(cleanReason(lastLine(output.slice(0, ended.index)), held) || `claude ended with ${code}`);
			}
		});
		child.stderr?.setEncoding('utf8');
		child.stderr?.on('data', (chunk: string) => {
			errors = (errors + chunk).slice(-8192);
		});
		child.on('error', (error) => fail(errorMessage(error)));
		child.on('close', () => {
			clearTimeout(waited);
			output = '';
			fail(cleanReason(lastLine(errors), held) || 'The sign-in ended before Claude Code finished it');
		});
	});
}

/**
 * A sign-in to `server` of a config here, as the app's other claude calls run claude, with `keys` (its
 * connectors', connectorStartKeys) as withKeys sets them: never logged.
 */
export async function startLoginHere(
	paths: SoloCrewPaths,
	config: string,
	server: string,
	keys: ReadonlyArray<string> = [],
): Promise<SoloCrewConnectorLogin> {
	const toolchain = await recentToolchain();
	const claude = toolchain.tools.claude;
	if (claude === null) throw new Error('Claude Code isn’t installed on this Mac');
	const neutral = await neutralFolder(paths);
	const env = toolEnvironment(toolchain, config, paths.binDir);
	// Never the app's exported shell functions or shell settings, which would change how the script runs.
	const shell = ['SHELLOPTS', 'BASHOPTS', 'BASH_ENV', 'ENV'];
	const scriptEnv: NodeJS.ProcessEnv = Object.fromEntries(
		Object.entries(env).filter(([key]) => !key.startsWith('BASH_FUNC_') && !shell.includes(key)),
	);
	const held = await keysHere(paths, keys);
	return begin(
		// By its real path, so `steward` and `Steward`, one folder on a volume that ignores case, can't start two.
		`${THIS_MAC}\n${await realFolder(config)}`,
		false,
		() => spawn('/bin/sh', ['-s'], {env: withKeys(scriptEnv, keys, held), stdio: 'pipe'}),
		(nonce) => [config, server, nonce, claude, env.PATH ?? '', neutral, '', '', '', config],
		secretsOf(held),
	);
}

/**
 * A sign-in to `server` of a config on a device, over a long ssh. `recorded`: its agents' configs there;
 * `keys`: its connectors' keys (connectorStartKeys), exported there from the key store's files the device holds.
 */
export async function startLoginOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	config: string,
	server: string,
	recorded: ReadonlyArray<string>,
	keys: ReadonlyArray<string> = [],
): Promise<SoloCrewConnectorLogin> {
	// Minutes long: a connection that dropped ends it within a minute, rather than when the sign-in expires.
	const alive = ['-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'];
	const args = [...alive, ...sshArgs(paths, device, {key: deviceKey(paths, device.id)}, DEVICE_SHELL)];
	// The device holds copies of this Mac's keys: what this Mac holds is what a reason never shows.
	// ponytail: a sign-in's output is a live stream, read here as it comes, so only this Mac's values are taken
	// out: a key the device holds that this Mac no longer has (changed while the device slept), echoed by
	// claude while signing in, isn't. A masking filter between script and ssh there if that ever bites.
	const held = secretsOf(await keysHere(paths, keys));
	return begin(
		`${device.id}\n${config}`,
		true,
		() => spawn(tools.ssh, args, {stdio: 'pipe'}),
		(nonce) => [config, server, nonce, '', '', '', PROBE_SCRIPT, DEVICE_SETTING.brewDirs, keys.join(' '), ...recorded],
		held,
	);
}

function loginNamed(id: unknown): Login {
	const login = typeof id === 'string' ? logins.get(id) : undefined;
	if (login === undefined) throw new Error('Unknown sign-in');
	return login;
}

/** A waiting sign-in's address, the only one the main process opens for it. */
export function loginUrl(id: unknown): string {
	const login = loginNamed(id);
	if (login.status.state !== 'waiting' || login.authorization === null) throw new Error('That sign-in has ended');
	return login.authorization.url;
}

/** Hands a waiting sign-in the address the browser showed after authorizing, once it is that sign-in's redirect. */
export function pasteLogin(id: unknown, text: unknown): SoloCrewConnectorLoginStatus {
	const login = loginNamed(id);
	const authorization = login.authorization;
	if (login.status.state !== 'waiting' || authorization === null) return login.status;
	const pasted = typeof text === 'string' ? text.trim() : '';
	let url: URL | null = null;
	try {
		url = pasted.length <= 8192 && !hasControl(pasted) ? new URL(pasted) : null;
	} catch {}
	if (url === null || !isCallback(url, authorization)) {
		throw new Error('That isn’t the address this sign-in comes back to');
	}
	login.child.stdin?.write(`${pasted}\n`);
	return login.status;
}

export function loginStatus(id: unknown): SoloCrewConnectorLoginStatus {
	return loginNamed(id).status;
}

export function cancelLogin(id: unknown): SoloCrewConnectorLoginStatus {
	const login = loginNamed(id);
	end(login, 'cancelled', null);
	return login.status;
}

/** A server's name as `claude mcp list` gives it, to sign in to: one claude reads as a name, never a flag. */
export function isServerName(value: unknown): value is string {
	return isPlainText(value, 200) && !value.startsWith('-');
}
