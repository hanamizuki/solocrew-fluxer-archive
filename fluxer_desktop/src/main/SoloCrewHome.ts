// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's files on this Mac. SOLOCREW_HOME (default ~/.solocrew) holds config.json,
// with the workspace folder, the Claude configs the user added, the Steward, the agents, the paired
// devices, the Stewards on them, which Steward is resident and the claimed agents of OpenClaw and Hermes
// gateways, data/steward/, the Discord channel plugin's state folder (.env with the bot token,
// access.json), data/agents/<id>/, each agent's own and each device Steward's, data/keys/, the API keys
// the user typed (SoloCrewKeys), bin/, where SoloCrew keeps the bun it downloads when the Mac has none,
// and ssh/, with a key pair for each device. Agents work in folders under the SoloCrew folder's
// workspace/; a claimed agent's stays where its gateway keeps it.

import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {writeFileAtomically} from '@electron/main/AtomicFile';
import {
	isGatewayAccount,
	isGitHubAccount,
	isPlatform,
	isRepositoryFullName,
	SOLOCREW_CHAT_MODES,
	SOLOCREW_EFFORTS,
	SOLOCREW_GATEWAY_HARNESSES,
	SOLOCREW_MODELS,
	type SoloCrewAgentRecord,
	type SoloCrewAgentUpdate,
	type SoloCrewClaimedAgent,
	type SoloCrewClaimUpdate,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceStewardRecord,
	type SoloCrewDeviceStewardUpdate,
	type SoloCrewFolders,
	type SoloCrewSpriteRecord,
	type SoloCrewSpriteUpdate,
	type SoloCrewWorkspaceRemote,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {defaultMaxSessions, isMaxSessions, isOpenAbHarness} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import {isAgentModel, isProviderId} from '@fluxer/desktop_ipc/src/SoloCrewProviders';
import {isRecord} from '@fluxer/record_utils/src/RecordGuards';

export interface SoloCrewPaths {
	readonly home: string;
	readonly configFile: string;
	readonly spriteStateDir: string;
	readonly binDir: string;
	/** fork: the API keys the user typed, one file each (SoloCrewKeys). */
	readonly keysDir: string;
}

export interface SoloCrewConfig {
	readonly workspace: string;
	readonly claudeConfigs: ReadonlyArray<string>;
	readonly sprite: SoloCrewSpriteRecord | null;
	readonly agents: ReadonlyArray<SoloCrewAgentRecord>;
	/** Read only when there is one, so the many configs written without a device still compare equal. */
	readonly devices?: ReadonlyArray<SoloCrewDeviceRecord>;
	/** The Stewards on devices, likewise read only when there is one. */
	readonly stewards?: ReadonlyArray<SoloCrewDeviceStewardRecord>;
	/** The resident Steward, THIS_MAC or a device Steward's ID; absent while none is. */
	readonly resident?: string;
	/** The claimed agents of OpenClaw and Hermes gateways, likewise read only when there is one. */
	readonly claimed?: ReadonlyArray<SoloCrewClaimedAgent>;
	/** fork: the SoloCrew folder's GitHub repository (SoloCrewSync), likewise read only when there is one. */
	readonly workspaceRemote?: SoloCrewWorkspaceRemote;
}

const MAX_PATH_LENGTH = 1024;
const MAX_NAME_LENGTH = 80;
const SNOWFLAKE = /^[0-9]{1,20}$/;
// The server's public API address plus /v<n>. That address may carry a path (/api) or be a host of
// its own. https anywhere; http only to this Mac, for a server running beside the app.
const API_URL =
	/^(?:https:\/\/[^/\s?#@\\]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?)(?:\/[A-Za-z0-9._~%-]+)*\/v[0-9]+$/;
const BOT_TOKEN = /^[A-Za-z0-9._-]{20,256}$/;
// As crypto.randomUUID makes them, lowercase only: an ID differing in case would name the same
// state folder on a case-insensitive disk.
const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// tmux refuses a command over about 16 KB, and an agent's window gets these in one variable.
const MAX_EXTRA_FOLDER_BYTES = 4096;
// A portable POSIX user name: letters, digits, '.', '_' and '-', with no '-' first, so ssh can't
// read it as an option.
const DEVICE_USER = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,254}$/;
// A DNS name as MagicDNS gives one: dot-separated labels of letters, digits and inner hyphens.
const DNS_NAME =
	/^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
// What OpenSSH prints for a host key: SHA256 of the key, in base64 without padding.
const HOST_KEY_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;
// A gateway's launchd label, and an agent's key in it (OpenClaw's agent ID, Hermes's profile).
const GATEWAY_LABEL = /^[A-Za-z0-9._-]{1,200}$/;
const GATEWAY_AGENT_KEY = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_GATEWAY_AGENT_NAME_LENGTH = 200;

function hasControlCharacter(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
	}
	return false;
}

export function isAbsolutePathValue(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.length <= MAX_PATH_LENGTH &&
		path.isAbsolute(value) &&
		!hasControlCharacter(value)
	);
}

export async function isDirectory(candidate: string): Promise<boolean> {
	return fs.stat(candidate).then(
		(stats) => stats.isDirectory(),
		() => false,
	);
}

export function isSnowflake(value: unknown): value is string {
	return typeof value === 'string' && SNOWFLAKE.test(value);
}

export function isApiUrl(value: unknown): value is string {
	return typeof value === 'string' && API_URL.test(value);
}

export function isBotToken(value: unknown): value is string {
	return typeof value === 'string' && BOT_TOKEN.test(value);
}

export function isSpriteName(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.trim() === value &&
		value.length > 0 &&
		value.length <= MAX_NAME_LENGTH &&
		!hasControlCharacter(value)
	);
}

export function isAgentId(value: unknown): value is string {
	return typeof value === 'string' && AGENT_ID.test(value);
}

export function isGatewayLabel(value: unknown): value is string {
	return typeof value === 'string' && GATEWAY_LABEL.test(value);
}

export function isGatewayAgentKey(value: unknown): value is string {
	return typeof value === 'string' && GATEWAY_AGENT_KEY.test(value);
}

/** Text as a gateway's files give it: not empty, without control characters, `max` long at most. */
export function isPlainText(value: unknown, max: number): value is string {
	return typeof value === 'string' && value !== '' && value.length <= max && !hasControlCharacter(value);
}

/** A gateway agent's name as its gateway's files give it: any text without control characters, 200 at most. */
export function isGatewayAgentName(value: unknown): value is string {
	return isPlainText(value, MAX_GATEWAY_AGENT_NAME_LENGTH);
}

type GatewayAgentKey = Pick<SoloCrewClaimedAgent, 'device' | 'gateway' | 'agent'>;

/** Whether two name one agent: the same key in the same gateway on the same Mac, a claim's unique key. */
export function isSameGatewayAgent(a: GatewayAgentKey, b: GatewayAgentKey): boolean {
	return a.device === b.device && a.gateway === b.gateway && a.agent === b.agent;
}

/**
 * A server's API address in one spelling: a default port, a capital in the host, localhost for
 * 127.0.0.1, a trailing slash (a root address has one once parsed) or another /v<n> still name the
 * same server. One URL can't read stays as written.
 */
export function server(apiUrl: string | null): string | null {
	if (apiUrl === null || !URL.canParse(apiUrl)) return apiUrl;
	const url = new URL(apiUrl);
	if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
	return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/v[0-9]+$/, '')}`;
}

/**
 * A name for what a window is named after, an agent or a Steward on a device: tmux keeps a run of #
 * before [ as written (a style), where it halves any other, so such a name would come back from tmux
 * as another.
 */
function isWindowName(value: unknown): value is string {
	return isSpriteName(value) && !value.includes('#[');
}

export function isDeviceUser(value: unknown): value is string {
	return typeof value === 'string' && DEVICE_USER.test(value);
}

/** An IP address or a DNS name, never anything ssh could read as an option. */
export function isDeviceAddress(value: unknown): value is string {
	return typeof value === 'string' && (net.isIP(value) !== 0 || DNS_NAME.test(value));
}

function isBoolean(value: unknown): value is boolean {
	return typeof value === 'boolean';
}

/** A value from a fixed list, so no string the renderer makes up ever reaches claude's command line. */
function isOneOf<T>(list: ReadonlyArray<T>): (value: unknown) => value is T {
	return (value): value is T => (list as ReadonlyArray<unknown>).includes(value);
}

const isChatMode = isOneOf(SOLOCREW_CHAT_MODES);
const isModel = isOneOf(SOLOCREW_MODELS);
const isEffort = isOneOf(SOLOCREW_EFFORTS);
export const isGatewayHarness = isOneOf(SOLOCREW_GATEWAY_HARNESSES);

export function isExtraFolders(value: unknown): boolean {
	return (
		Array.isArray(value) &&
		value.every(isAbsolutePathValue) &&
		Buffer.byteLength(value.join('\t')) <= MAX_EXTRA_FOLDER_BYTES
	);
}

type Check = (value: unknown) => boolean;

// The name, the config, the bot, where it is, and whose it is: the Steward's and the agents' updates alike.
const SHARED_CHECKS: Readonly<Record<keyof Omit<SoloCrewSpriteUpdate, 'guildCreated'>, Check>> = {
	name: isSpriteName,
	claudeConfig: isAbsolutePathValue,
	applicationId: isSnowflake,
	botId: isSnowflake,
	token: isBotToken,
	guildId: isSnowflake,
	channelId: isSnowflake,
	ownerId: isSnowflake,
	ownerName: isSpriteName,
	apiUrl: isApiUrl,
	skipPermissions: isBoolean,
};

const UPDATE_CHECKS: Readonly<Record<keyof SoloCrewSpriteUpdate, Check>> = {...SHARED_CHECKS, guildCreated: isBoolean};

const AGENT_UPDATE_CHECKS: Readonly<Record<keyof SoloCrewAgentUpdate, Check>> = {
	...SHARED_CHECKS,
	// The window is named after the agent.
	name: isWindowName,
	id: isAgentId,
	mainFolder: isAbsolutePathValue,
	extraFolders: isExtraFolders,
	chatMode: isChatMode,
	// A provider this build knows, or none, and a model of any of them: the IPC handler checks they fit.
	provider: (value) => value === null || isProviderId(value),
	model: (value) => value === null || isAgentModel(value),
	effort: isEffort,
	// This Mac, or a device's ID; the IPC handler checks that device is paired.
	device: (value) => value === THIS_MAC || isAgentId(value),
	// fork: what runs it, and how many conversations OpenAB runs at once, which the IPC handler holds to its
	// harness's range (SoloCrewOpenAb).
	harness: isPlatform,
	maxSessions: (value) => value === null || Number.isSafeInteger(value),
};

const DEVICE_STEWARD_UPDATE_CHECKS: Readonly<Record<keyof SoloCrewDeviceStewardUpdate, Check>> = {
	...SHARED_CHECKS,
	// Its window there is named after it, as an agent's is.
	name: isWindowName,
	id: isAgentId,
	// A device's ID, never this Mac; the IPC handler checks that device is paired.
	device: isAgentId,
};

/** The update, or null when any key is unknown or any value is malformed, or the config isn't offered. */
function readUpdate(
	value: unknown,
	checks: Readonly<Record<string, Check>>,
	claudeConfigs: ReadonlyArray<string>,
): Record<string, unknown> | null {
	if (!isRecord(value)) return null;
	const update: Record<string, unknown> = {};
	for (const [key, field] of Object.entries(value)) {
		if (!Object.hasOwn(checks, key) || !checks[key](field)) return null;
		update[key] = field;
	}
	const {claudeConfig} = update;
	if (typeof claudeConfig === 'string' && !claudeConfigs.includes(claudeConfig)) return null;
	return update;
}

export function readSpriteUpdate(value: unknown, claudeConfigs: ReadonlyArray<string>): SoloCrewSpriteUpdate | null {
	return readUpdate(value, UPDATE_CHECKS, claudeConfigs) as SoloCrewSpriteUpdate | null;
}

/** Checks the shape only: the IPC handler checks the folders on disk. */
export function readAgentUpdate(value: unknown, claudeConfigs: ReadonlyArray<string>): SoloCrewAgentUpdate | null {
	return readUpdate(value, AGENT_UPDATE_CHECKS, claudeConfigs) as SoloCrewAgentUpdate | null;
}

// fork: what adding a claimed OpenClaw agent to a crew saves, checked as an agent's bot fields are.
const CLAIM_UPDATE_CHECKS: Readonly<Record<keyof SoloCrewClaimUpdate, Check>> = {
	account: isGatewayAccount,
	botId: isSnowflake,
	guildId: isSnowflake,
	channelId: isSnowflake,
	ownerId: isSnowflake,
	ownerName: isSpriteName,
	apiUrl: isApiUrl,
};

/** A claimed agent's update, or null when any key is unknown or any value malformed. */
export function readClaimUpdate(value: unknown): SoloCrewClaimUpdate | null {
	return readUpdate(value, CLAIM_UPDATE_CHECKS, []) as SoloCrewClaimUpdate | null;
}

/** Checks the shape only, with the configs its device offers: the IPC handler checks the device. */
export function readDeviceStewardUpdate(
	value: unknown,
	claudeConfigs: ReadonlyArray<string>,
): SoloCrewDeviceStewardUpdate | null {
	return readUpdate(value, DEVICE_STEWARD_UPDATE_CHECKS, claudeConfigs) as SoloCrewDeviceStewardUpdate | null;
}

export function soloCrewPaths(env: NodeJS.ProcessEnv = process.env, homedir: string = os.homedir()): SoloCrewPaths {
	const configured = env.SOLOCREW_HOME;
	const home = configured && isAbsolutePathValue(configured) ? configured : path.join(homedir, '.solocrew');
	return {
		home,
		configFile: path.join(home, 'config.json'),
		spriteStateDir: path.join(home, 'data', 'steward'),
		binDir: path.join(home, 'bin'),
		keysDir: path.join(home, 'data', 'keys'),
	};
}

export function defaultWorkspace(homedir: string = os.homedir()): string {
	return path.join(homedir, 'SoloCrew');
}

/**
 * An agent's own plugin state folder, as data/steward/ is the Steward's; a Steward on a device keeps
 * its token in one too, under its own ID.
 */
export function agentStateDir(paths: SoloCrewPaths, id: string): string {
	return path.join(paths.home, 'data', 'agents', id);
}

function optional<T>(value: unknown, guard: (value: unknown) => value is T): T | null {
	return guard(value) ? value : null;
}

/** A Steward's or agent's bot fields, each null when it doesn't validate. */
function botFields(record: Record<string, unknown>) {
	return {
		applicationId: optional(record.applicationId, isSnowflake),
		botId: optional(record.botId, isSnowflake),
		guildId: optional(record.guildId, isSnowflake),
		channelId: optional(record.channelId, isSnowflake),
		ownerId: optional(record.ownerId, isSnowflake),
		ownerName: optional(record.ownerName, isSpriteName),
		apiUrl: optional(record.apiUrl, isApiUrl),
		skipPermissions: record.skipPermissions === true,
	};
}

function readSpriteRecord(record: unknown): SoloCrewSpriteRecord | null {
	if (!isRecord(record) || !isSpriteName(record.name) || !isAbsolutePathValue(record.claudeConfig)) return null;
	return {
		name: record.name,
		claudeConfig: record.claudeConfig,
		...botFields(record),
		guildCreated: record.guildCreated === true,
	};
}

function readAgentRecord(record: unknown): SoloCrewAgentRecord | null {
	if (!isRecord(record)) return null;
	// Records before devices have none, later ones `local`. Any other string names a device, which may be
	// gone (removed since) or never paired: the agent stays there, unreachable, never this Mac's.
	const {id, name, claudeConfig, mainFolder, device = THIS_MAC, provider = null} = record;
	if (!isAgentId(id) || !isSpriteName(name) || !isAbsolutePathValue(claudeConfig) || !isAbsolutePathValue(mainFolder)) {
		return null;
	}
	if (typeof device !== 'string') return null;
	// Records before model providers have none: the config's own account. Any string is kept as it is, one a
	// later build knows included, so the agent never quietly falls back to the config's account: it can't
	// start here. Anything else isn't a record this build can read, as a device that isn't a string.
	if (provider !== null && typeof provider !== 'string') return null;
	const extraFolders = Array.isArray(record.extraFolders) ? record.extraFolders.filter(isAbsolutePathValue) : [];
	// fork: a record without a harness, or with one this build doesn't know, is Claude Code's, as before; its
	// conversations at once, when it runs through OpenAB, its harness's default unless in range. One through
	// OpenAB is read by its openAbHarness first (writeSoloCrewConfig): a build before agents through OpenAB keeps
	// that field, which it doesn't know, while it writes `harness` as claude, so a save there loses nothing.
	const {openAbHarness} = record;
	const harness =
		isPlatform(openAbHarness) && isOpenAbHarness(openAbHarness)
			? openAbHarness
			: (optional(record.harness, isPlatform) ?? 'claude');
	return {
		id,
		name,
		harness,
		maxSessions: isMaxSessions(harness, record.maxSessions) ? record.maxSessions : defaultMaxSessions(harness),
		claudeConfig,
		mainFolder,
		extraFolders,
		device,
		// An agent saved before these settings, or with a value this build doesn't know, keeps no
		// instructions and the config's own model, and gets max effort rather than whatever the
		// environment it starts in would give it.
		chatMode: optional(record.chatMode, isChatMode) ?? 'direct',
		provider,
		// With a provider, a model is kept as read even when it doesn't fit that provider: an edit of other
		// fields still saves it, and the agent's start is refused until one that fits is saved.
		model: provider === null ? optional(record.model, isModel) : optional(record.model, isAgentModel),
		effort: optional(record.effort, isEffort) ?? 'max',
		...botFields(record),
	};
}

function readDeviceStewardRecord(record: unknown): SoloCrewDeviceStewardRecord | null {
	if (!isRecord(record)) return null;
	// As an agent's, any string but this Mac names its device, which may be gone (removed since): the
	// Steward stays there, unreachable.
	const {id, name, claudeConfig, device} = record;
	if (!isAgentId(id) || !isSpriteName(name) || !isAbsolutePathValue(claudeConfig)) return null;
	if (typeof device !== 'string' || device === THIS_MAC) return null;
	return {id, name, claudeConfig, device, ...botFields(record)};
}

function readClaimedRecord(record: unknown): SoloCrewClaimedAgent | null {
	if (!isRecord(record)) return null;
	// As an agent's, its device may be gone (removed since): the record stays.
	const {id, device, harness, gateway, agent, name, mainFolder, home, claimedAt} = record;
	if (!isAgentId(id) || !(device === THIS_MAC || isAgentId(device))) return null;
	if (!isGatewayHarness(harness) || !isGatewayLabel(gateway) || !isGatewayAgentKey(agent)) return null;
	if (
		!isGatewayAgentName(name) ||
		!(mainFolder === null || isAbsolutePathValue(mainFolder)) ||
		!isAbsolutePathValue(home)
	) {
		return null;
	}
	if (typeof claimedAt !== 'string' || Number.isNaN(Date.parse(claimedAt))) return null;
	// What adding it to a crew saved, each field only when it validates as a save's.
	const saved = Object.fromEntries(
		Object.entries(CLAIM_UPDATE_CHECKS)
			.filter(([key, check]) => check(record[key]))
			.map(([key]) => [key, record[key]]),
	) as SoloCrewClaimUpdate;
	// In its crew only with what that took: its account, bot, crew, channel and whose it is.
	const crewed = (['account', 'botId', 'guildId', 'channelId', 'ownerId', 'apiUrl'] as const).every(
		(key) => saved[key] !== undefined,
	);
	return {
		id,
		device,
		harness,
		gateway,
		agent,
		name,
		mainFolder,
		home,
		claimedAt,
		...saved,
		...(record.joined === true && crewed && {joined: true}),
	};
}

function readDeviceRecord(record: unknown): SoloCrewDeviceRecord | null {
	if (!isRecord(record)) return null;
	const {id, name, address, user, hostKey, pairedAt} = record;
	if (!isAgentId(id) || !isSpriteName(name) || !isDeviceAddress(address) || !isDeviceUser(user)) return null;
	if (typeof hostKey !== 'string' || !HOST_KEY_FINGERPRINT.test(hostKey)) return null;
	if (typeof pairedAt !== 'string' || Number.isNaN(Date.parse(pairedAt))) return null;
	return {id, name, address, user, hostKey, pairedAt};
}

/** config.json as it is on disk; {} when it is missing or isn't a JSON object. */
async function readConfigFile(paths: SoloCrewPaths): Promise<Record<string, unknown>> {
	try {
		const value: unknown = JSON.parse(await fs.readFile(paths.configFile, 'utf8'));
		return isRecord(value) ? value : {};
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
		return {};
	}
}

const REMOTE_STATES = new Set(['repository', 'key', 'connected']);

function readWorkspaceRemote(value: unknown): SoloCrewWorkspaceRemote | null {
	if (!isRecord(value) || !isGitHubAccount(value.account) || !isRepositoryFullName(value.repository)) return null;
	if (typeof value.state !== 'string' || !REMOTE_STATES.has(value.state)) return null;
	return {account: value.account, repository: value.repository, state: value.state as SoloCrewWorkspaceRemote['state']};
}

/** Reads config.json, dropping anything that doesn't validate. A missing file is an empty config. */
export async function readSoloCrewConfig(
	paths: SoloCrewPaths,
	homedir: string = os.homedir(),
): Promise<SoloCrewConfig> {
	const parsed = await readConfigFile(paths);
	const claudeConfigs = Array.isArray(parsed.claudeConfigs) ? parsed.claudeConfigs.filter(isAbsolutePathValue) : [];
	const agents: Array<SoloCrewAgentRecord> = [];
	for (const value of Array.isArray(parsed.agents) ? parsed.agents : []) {
		const agent = readAgentRecord(value);
		// A copy of a record would share the other's state folder, token and window.
		if (agent !== null && !agents.some((other) => other.id === agent.id)) agents.push(agent);
	}
	const devices: Array<SoloCrewDeviceRecord> = [];
	for (const value of Array.isArray(parsed.devices) ? parsed.devices : []) {
		const device = readDeviceRecord(value);
		// One record per address, and one per key pair, which the ID names.
		if (device !== null && !devices.some((other) => other.id === device.id || other.address === device.address)) {
			devices.push(device);
		}
	}
	const stewards: Array<SoloCrewDeviceStewardRecord> = [];
	for (const value of Array.isArray(parsed.stewards) ? parsed.stewards : []) {
		const steward = readDeviceStewardRecord(value);
		if (steward === null) continue;
		// One per device, and an ID no agent or other Steward has: a copy would share its state folder,
		// token and window.
		const repeats =
			[...agents, ...stewards].some((other) => other.id === steward.id) ||
			stewards.some((other) => other.device === steward.device);
		if (!repeats) stewards.push(steward);
	}
	// Kept while that Steward's record is, whatever became of its device.
	const {resident} = parsed;
	const residentKept =
		typeof resident === 'string' && (resident === THIS_MAC || stewards.some((steward) => steward.id === resident));
	const claimed: Array<SoloCrewClaimedAgent> = [];
	for (const value of Array.isArray(parsed.claimed) ? parsed.claimed : []) {
		const record = readClaimedRecord(value);
		if (record === null) continue;
		// One record per agent of a gateway on a Mac, and per ID, which forgetting it names.
		const repeats = claimed.some((other) => other.id === record.id || isSameGatewayAgent(other, record));
		if (!repeats) claimed.push(record);
	}
	const workspaceRemote = readWorkspaceRemote(parsed.workspaceRemote);
	return {
		workspace: isAbsolutePathValue(parsed.workspace) ? parsed.workspace : defaultWorkspace(homedir),
		claudeConfigs: [...new Set(claudeConfigs)],
		// Files written before the rename call the Steward `sprite`.
		sprite: readSpriteRecord(parsed.steward ?? parsed.sprite),
		agents,
		...(devices.length > 0 && {devices}),
		...(stewards.length > 0 && {stewards}),
		...(residentKept && {resident}),
		...(claimed.length > 0 && {claimed}),
		...(workspaceRemote !== null && {workspaceRemote}),
	};
}

// The top-level keys this build reads, each of SoloCrewConfig's (the compiler holds them to it) and the
// Steward's name on disk; any other is a later build's.
const CONFIG_KEYS = new Set(
	Object.keys({
		workspace: true,
		claudeConfigs: true,
		sprite: true,
		steward: true,
		agents: true,
		devices: true,
		stewards: true,
		resident: true,
		claimed: true,
		workspaceRemote: true,
	} satisfies Record<keyof SoloCrewConfig | 'steward', true>),
);

/**
 * `record` with the fields its copy on disk has and it lacks: a later build's, put back unchanged. Every
 * field this build knows is in each record it writes, so none of those comes back from the disk.
 */
function withFieldsKept(record: unknown, onDisk: unknown): unknown {
	return isRecord(record) && isRecord(onDisk) ? {...onDisk, ...record} : record;
}

/** Each record with the fields kept of the one on disk with its ID. */
function recordsKept(records: ReadonlyArray<{readonly id: string}>, onDisk: unknown): Array<unknown> {
	const kept = Array.isArray(onDisk) ? onDisk.filter(isRecord) : [];
	return records.map((record) =>
		withFieldsKept(
			record,
			kept.find((other) => other.id === record.id),
		),
	);
}

/**
 * Writes config.json. What a later build wrote there, top-level keys and fields of the Steward, agent,
 * device and device Steward records this build doesn't know, is put back unchanged, so going back to an
 * older build and saving loses none of it; a whole record this build can't read is dropped, as reading
 * dropped it. A record this build removed, or a key it no longer writes (`resident`, say), stays gone.
 */
export async function writeSoloCrewConfig(paths: SoloCrewPaths, config: SoloCrewConfig): Promise<void> {
	await fs.mkdir(paths.home, {recursive: true, mode: 0o700});
	const onDisk = await readConfigFile(paths);
	const later = Object.fromEntries(Object.entries(onDisk).filter(([key]) => !CONFIG_KEYS.has(key)));
	const {sprite, agents, claimed, ...rest} = config;
	const written = {
		...later,
		...rest,
		...(rest.devices !== undefined && {devices: recordsKept(rest.devices, onDisk.devices)}),
		...(rest.stewards !== undefined && {stewards: recordsKept(rest.stewards, onDisk.stewards)}),
		// Written only when there is one, so forgetting the last one leaves the file as it was before any.
		...(claimed !== undefined && claimed.length > 0 && {claimed: recordsKept(claimed, onDisk.claimed)}),
		...(rest.workspaceRemote !== undefined && {
			workspaceRemote: withFieldsKept(rest.workspaceRemote, onDisk.workspaceRemote),
		}),
		// Files written before the rename call the Steward `sprite`.
		steward: withFieldsKept(sprite, onDisk.steward ?? onDisk.sprite),
		// fork: an agent through OpenAB also has its harness under openAbHarness, on disk only, which a build before
		// such agents keeps while it writes `harness` as claude (readAgentRecord). Any other agent's is undefined,
		// so a stale one on disk isn't kept and JSON leaves the key out.
		agents: recordsKept(
			agents.map((agent) => ({...agent, openAbHarness: isOpenAbHarness(agent.harness) ? agent.harness : undefined})),
			onDisk.agents,
		),
	};
	const contents = `${JSON.stringify(written, null, '\t')}\n`;
	await writeFileAtomically(paths.configFile, contents, 0o600);
}

/** Merges an already validated update. Recorded ids stay, so a retried setup reuses the bot and channel. */
export function mergeSprite(
	current: SoloCrewSpriteRecord | null,
	update: Omit<SoloCrewSpriteUpdate, 'token'>,
): SoloCrewSpriteRecord | null {
	const claudeConfig = update.claudeConfig ?? current?.claudeConfig;
	if (claudeConfig === undefined) return current;
	const base: SoloCrewSpriteRecord = current ?? {
		name: 'Steward',
		claudeConfig,
		applicationId: null,
		botId: null,
		guildId: null,
		guildCreated: false,
		channelId: null,
		ownerId: null,
		ownerName: null,
		apiUrl: null,
		skipPermissions: false,
	};
	return {
		name: update.name ?? base.name,
		claudeConfig,
		applicationId: update.applicationId ?? base.applicationId,
		botId: update.botId ?? base.botId,
		guildId: update.guildId ?? base.guildId,
		guildCreated: update.guildCreated ?? base.guildCreated,
		channelId: update.channelId ?? base.channelId,
		ownerId: update.ownerId ?? base.ownerId,
		ownerName: update.ownerName ?? base.ownerName,
		apiUrl: update.apiUrl ?? base.apiUrl,
		skipPermissions: update.skipPermissions ?? base.skipPermissions,
	};
}

/**
 * Merges an already validated update into an agent, or makes a new one with `id`, which needs a
 * name, a config and a main folder. Recorded ids stay, so a retried setup reuses the bot and channel.
 */
export function mergeAgent(
	current: SoloCrewAgentRecord | null,
	id: string,
	update: Omit<SoloCrewAgentUpdate, 'id' | 'token'>,
): SoloCrewAgentRecord | null {
	return current !== null ? {...current, ...update} : readAgentRecord({...update, id});
}

/**
 * As mergeAgent, for a Steward on a device: a new one with `id` needs its device, a name and a
 * Claude config.
 */
export function mergeDeviceSteward(
	current: SoloCrewDeviceStewardRecord | null,
	id: string,
	update: Omit<SoloCrewDeviceStewardUpdate, 'id' | 'token'>,
): SoloCrewDeviceStewardRecord | null {
	return current !== null ? {...current, ...update} : readDeviceStewardRecord({...update, id});
}

/**
 * Whether the update would hand a recorded bot to another account or server. The bot, its token
 * and its community belong to the account that made them on that server; another account
 * resuming the setup, or the same one on another server, must not take them over. The same goes
 * for an agent's.
 */
export function changesSpriteOwner(
	current: Pick<SoloCrewSpriteRecord, 'applicationId' | 'botId' | 'ownerId' | 'apiUrl'> | null,
	update: SoloCrewSpriteUpdate | SoloCrewAgentUpdate,
): boolean {
	if (current === null || (current.applicationId === null && current.botId === null)) return false;
	return (
		(update.ownerId !== undefined && update.ownerId !== current.ownerId) ||
		(update.apiUrl !== undefined && update.apiUrl !== current.apiUrl)
	);
}

export const ENV_FILE = '.env';
const ACCESS_FILE = 'access.json';

/**
 * The bot token from the state folder's .env, under the name spriteEnvText writes, else under
 * DISCORD_BOT_TOKEN, where builds before that name kept it, until a start on this Mac or a saved token
 * writes the file again. The Steward's, data/steward/, falls back to data/sprite/ beside it, where the
 * build before the rename kept the token; the next start writes it into data/steward/. An agent's has
 * no fallback.
 */
export async function readSpriteToken(stateDir: string): Promise<string | null> {
	const legacy = path.basename(stateDir) === 'steward' ? [path.join(path.dirname(stateDir), 'sprite')] : [];
	for (const dir of [stateDir, ...legacy]) {
		let text: string;
		try {
			text = await fs.readFile(path.join(dir, ENV_FILE), 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
			throw error;
		}
		const token = (/^SOLOCREW_BOT_TOKEN=(.*)$/m.exec(text) ?? /^DISCORD_BOT_TOKEN=(.*)$/m.exec(text))?.[1];
		return isBotToken(token) ? token : null;
	}
	return null;
}

/**
 * What the plugin's .env holds: the bot token and the server's API address. The token goes under a
 * name only SoloCrew's patched plugin reads (SoloCrewPluginPatch): a copy SoloCrew never patched, such
 * as an update a session loads with /reload-plugins, finds no token and stops, rather than send it to
 * Discord.
 */
export function spriteEnvText(token: string, apiUrl: string | null): string {
	const lines = [`SOLOCREW_BOT_TOKEN=${token}`];
	if (apiUrl !== null) lines.push(`DISCORD_API_URL=${apiUrl}`);
	return `${lines.join('\n')}\n`;
}

/** The plugin's .env, readable by the owner only. */
export async function writeSpriteEnv(stateDir: string, token: string, apiUrl: string | null): Promise<void> {
	await fs.mkdir(stateDir, {recursive: true, mode: 0o700});
	await writeFileAtomically(path.join(stateDir, ENV_FILE), spriteEnvText(token, apiUrl), 0o600);
	// The token now lives here; the copy the build before the rename kept would otherwise come back.
	if (path.basename(stateDir) === 'steward')
		await fs.rm(path.join(path.dirname(stateDir), 'sprite', ENV_FILE), {force: true});
}

/** Only the owner gets through: by DM, and in the Sprite's channel without having to mention it. */
export function spriteAccess(ownerId: string, channelId: string): Record<string, unknown> {
	return {
		dmPolicy: 'allowlist',
		allowFrom: [ownerId],
		groups: {[channelId]: {requireMention: false, allowFrom: [ownerId]}},
	};
}

/** access.json as it is written. */
export function spriteAccessText(ownerId: string, channelId: string): string {
	return `${JSON.stringify(spriteAccess(ownerId, channelId), null, 2)}\n`;
}

export async function writeSpriteAccess(stateDir: string, ownerId: string, channelId: string): Promise<void> {
	await fs.mkdir(stateDir, {recursive: true, mode: 0o700});
	await writeFileAtomically(path.join(stateDir, ACCESS_FILE), spriteAccessText(ownerId, channelId), 0o600);
}

/** The SoloCrew folder's workspace/, where agents' main folders are. */
export function agentsWorkspace(soloCrewFolder: string): string {
	return path.join(soloCrewFolder, 'workspace');
}

/** `target` relative to `root` when it is strictly inside it, else null. Paths are compared as written. */
export function relativeInside(root: string, target: string): string | null {
	const inside = path.relative(root, target);
	return inside === '' || inside.split(path.sep)[0] === '..' || path.isAbsolute(inside) ? null : inside;
}

/**
 * When `folder` is a folder strictly inside `root` once symbolic links are resolved, its path under
 * `root` as written (for a link, the folder it leads to), else null. Null too for a path config.json
 * can't keep (too long, say), which would drop the whole record that names it.
 */
export async function folderInside(root: string, folder: string): Promise<string | null> {
	try {
		const [realRoot, realFolder] = await Promise.all([fs.realpath(root), fs.realpath(folder)]);
		const inside = relativeInside(realRoot, realFolder);
		const kept = inside === null ? null : path.join(root, inside);
		return isAbsolutePathValue(kept) && (await isDirectory(realFolder)) ? kept : null;
	} catch {
		return null;
	}
}

/**
 * Removes each folder in turn while it is empty: rmdir leaves one with anything in it, and those after
 * it; one already gone is skipped. With `root`, each only while it is still that folder inside `root`
 * once links are resolved (folderInside): a link changed since would lead elsewhere, even out of it.
 * Without, it goes where the path leads, as for folders mkdir has just made through a link.
 */
export async function removeEmptyFolders(folders: ReadonlyArray<string>, root?: string): Promise<void> {
	for (const folder of folders) {
		if (root !== undefined && (await isDirectory(folder)) && (await folderInside(root, folder)) !== folder) return;
		try {
			await fs.rmdir(folder);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
		}
	}
}

/**
 * Makes workspace/<name>/ (a path, isFolderPath) with its parents, workspace/ too, unless it is there;
 * one that is stays untouched. Returns its path under workspace/, for a link there the folder it leads
 * to, and the folders of the path it made, the deepest first, as a save keeps them. One that isn't a
 * folder inside workspace/ once links are resolved is refused, and the folders made for it go again.
 */
export async function createWorkspaceFolder(
	root: string,
	name: string,
): Promise<{readonly folder: string; readonly made: ReadonlyArray<string>}> {
	const folder = path.join(root, name);
	// Recursive also leaves a folder already there alone, and gives the first folder it made, if any;
	// EEXIST or ENOTDIR means a file is in the way, and nothing was made.
	// ponytail: a recursive mkdir that fails part way (disk full) leaves the parents it made untracked;
	// count the missing ones first, as CREATE_FOLDER does, if that matters.
	const first = await fs.mkdir(folder, {recursive: true}).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'EEXIST' && error.code !== 'ENOTDIR') throw error;
		return undefined;
	});
	const names = name.split('/');
	const asked = names.map((_, index) => path.join(root, ...names.slice(0, index + 1)));
	// mkdir gives the first folder it made; the path's own folders from it down are new (all of them when
	// workspace/ or above was made first), and one it can't place counts as none made, as only those are
	// taken back.
	const made = (
		first === undefined ? [] : asked.filter((each) => each === first || relativeInside(first, each) !== null)
	).reverse();
	// What was there already may be a file, or a link out of workspace/, which mkdir made folders through.
	// ponytail: made, then checked and taken back, so a link out briefly gets empty folders; checking the
	// deepest folder there first would spare that, if a link to a synced folder makes it matter.
	const inside = await folderInside(root, folder);
	if (inside === null) {
		// Without a root: these are the paths mkdir just made, through a link out of workspace/ too.
		await removeEmptyFolders(made);
		throw new Error(`${name} in the workspace folder isn’t a folder inside it`);
	}
	// Folders it made aren't links, so they are the folder inside workspace/ and those above it.
	const kept: Array<string> = [];
	for (let each = inside; kept.length < made.length; each = path.dirname(each)) kept.push(each);
	return {folder: inside, made: kept};
}

export const FOLDER_LIMITS = {folders: 200, visits: 5_000};

/**
 * Folders under workspace/ at any depth, in path order; a list cut short keeps the shallowest ones.
 * Hidden ones and what is under them are left out, and symbolic links are never followed. `filter`
 * matches any part of the path relative to root, in any case.
 */
export async function listWorkspaceFolders(
	root: string,
	filter = '',
	limits: {readonly folders: number; readonly visits: number} = FOLDER_LIMITS,
): Promise<SoloCrewFolders> {
	const needle = filter.normalize('NFC').toLowerCase();
	const folders: Array<string> = [];
	const pending = [''];
	// ponytail: a breadth-first walk with fixed limits, so a huge tree (node_modules, say) can't
	// stall the app; the list says it was cut short. A narrower filter finds more past the folder
	// limit but not past the visit limit, which it doesn't change; there the folder picker reaches
	// any folder, and saving takes any folder inside workspace/ as a main folder.
	for (let index = 0; index < pending.length; index += 1) {
		if (index === limits.visits) return {root, folders: folders.sort(), truncated: true};
		const parent = pending[index];
		// A folder that is gone or unreadable, or a root that isn't made yet, has nothing to list.
		const entries = await fs.readdir(path.join(root, parent), {withFileTypes: true}).catch(() => null);
		if (entries === null) continue;
		for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
			// A symbolic link isn't a directory here, so none is followed out of root.
			if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
			const relative = parent === '' ? entry.name : `${parent}/${entry.name}`;
			// A path a save would refuse (a control character, too long) isn't offered, nor what is under it.
			if (!isAbsolutePathValue(path.join(root, relative))) continue;
			pending.push(relative);
			if (!relative.normalize('NFC').toLowerCase().includes(needle)) continue;
			if (folders.length === limits.folders) return {root, folders: folders.sort(), truncated: true};
			folders.push(relative);
		}
	}
	return {root, folders: folders.sort(), truncated: false};
}
