// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the half of the Steward's and the agents' setup that needs the user's sign-in. It creates
// the bot, adds it to a community and gives it a channel, handing each result to the Mac app before
// the next call, so a setup that stops part way resumes where it stopped instead of making a second
// bot or channel. Once the bot exists the Steward or agent belongs to the account and server that
// made it: the Mac app refuses to hand it to another, and a result it couldn't save is kept with its
// owner.

import {Endpoints} from '@app/features/app/constants/Endpoints';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {failureCode, failureMessage, failureValidationErrors} from '@app/features/platform/utils/ResponseInspection';
import {newBots} from '@app/features/solocrew/NewBots';
import {APIErrorCodes} from '@fluxer/constants/src/ApiErrorCodes';
import {canAuthorizeBotInvite} from '@fluxer/constants/src/BotPermissionUtils';
import {ChannelOverwriteTypes, ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import {THREAD_AUTO_ARCHIVE_DURATIONS} from '@fluxer/constants/src/ThreadConstants';
import {
	THREAD_AWARE_ALL_PERMISSIONS,
	ThreadPermissionFlags,
	withImplicitThreadBits,
} from '@fluxer/constants/src/ThreadPermissionUtils';
import {
	ipcErrorMessage,
	isFolderPath,
	outOfReachOf,
	SOLOCREW_CHAT_MODES,
	type SoloCrewAgent,
	type SoloCrewAgentModel,
	type SoloCrewAgentUpdate,
	type SoloCrewChatMode,
	type SoloCrewClaimUpdate,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceReach,
	type SoloCrewDeviceRecord,
	type SoloCrewEffort,
	type SoloCrewHarness,
	type SoloCrewSprite,
	type SoloCrewSpriteUpdate,
	type SoloCrewState,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isOpenAbHarness} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import {ChannelNameType, GeneralChannelNameType} from '@fluxer/schema/src/primitives/ChannelValidators';
import {normalizeString} from '@fluxer/schema/src/primitives/SchemaPrimitives';
import {UsernameType} from '@fluxer/schema/src/primitives/UserValidators';

export const SPRITE_CHANNEL_NAME = 'steward';

/** The longest crew nickname the server takes, in UTF-16 units. */
const NICKNAME_MAX = 32;

/** What the plugin needs in its channel: read, write, react and attach. */
export const SPRITE_PERMISSIONS = (
	Permissions.VIEW_CHANNEL |
	Permissions.SEND_MESSAGES |
	Permissions.READ_MESSAGE_HISTORY |
	Permissions.ADD_REACTIONS |
	Permissions.ATTACH_FILES |
	Permissions.EMBED_LINKS
).toString();

/** What a thread agent needs to start a thread on a message, and any agent to reply in a thread or forum post. */
export const AGENT_THREAD_PERMISSIONS: bigint =
	ThreadPermissionFlags.CREATE_PUBLIC_THREADS | ThreadPermissionFlags.SEND_MESSAGES_IN_THREADS;

/** The bot's member overwrite on an agent's channel, whatever its chat mode, so switching modes needs none. */
export const AGENT_CHANNEL_ALLOW: string = (BigInt(SPRITE_PERMISSIONS) | AGENT_THREAD_PERMISSIONS).toString();

/** A Forum agent's posts archive after a week without messages, the longest the server allows. */
export const FORUM_AUTO_ARCHIVE_MINUTES = Math.max(...THREAD_AUTO_ARCHIVE_DURATIONS);

/**
 * Besides adding the bot, the setup takes these: making the agent's channel with the bot's overwrite,
 * as the server refuses an overwrite that allows what its maker lacks, the thread permissions
 * included, and giving the bot the agent's name as its nickname in the crew.
 */
const AGENT_CREW_PERMISSIONS =
	Permissions.MANAGE_CHANNELS | Permissions.MANAGE_ROLES | AGENT_THREAD_PERMISSIONS | Permissions.MANAGE_NICKNAMES;

/**
 * Every permission canAddAgent needs in a crew without Administrator, one by one in the order the
 * user reads them: adding the bot (Manage Crew and each permission the bot gets), then its channel,
 * then its nickname.
 */
export const AGENT_PERMISSIONS: ReadonlyArray<bigint> = [
	Permissions.MANAGE_GUILD,
	Permissions.MANAGE_CHANNELS,
	Permissions.MANAGE_ROLES,
	Permissions.VIEW_CHANNEL,
	Permissions.SEND_MESSAGES,
	Permissions.READ_MESSAGE_HISTORY,
	Permissions.ADD_REACTIONS,
	Permissions.ATTACH_FILES,
	Permissions.EMBED_LINKS,
	ThreadPermissionFlags.CREATE_PUBLIC_THREADS,
	ThreadPermissionFlags.SEND_MESSAGES_IN_THREADS,
	Permissions.MANAGE_NICKNAMES,
];

/**
 * The body of the call that makes an agent's channel: a forum for a Forum agent, else a text
 * channel, with the bot's member overwrite, so clients can tell the channel is the bot's whatever it
 * is called.
 */
export function agentChannelBody(name: string, chatMode: SoloCrewChatMode, botId: string): Record<string, unknown> {
	return {
		name,
		...(chatMode === 'forum'
			? {type: ChannelTypes.GUILD_FORUM, default_auto_archive_duration: FORUM_AUTO_ARCHIVE_MINUTES}
			: {type: ChannelTypes.GUILD_TEXT}),
		permission_overwrites: [{id: botId, type: ChannelOverwriteTypes.MEMBER, allow: AGENT_CHANNEL_ALLOW}],
	};
}

/**
 * The body of the call that makes a Steward's channel, this Mac's or one on a device: a text channel
 * kept from the crew but for its owner and its bot (the crew's owner and its administrators see every
 * channel), as its replies may hold the owner's paths and settings. The everyone role, whose ID is the
 * crew's, is denied View Channel; the owner, the signed-in user making it, is allowed what the bot reads
 * and writes there with, and may let others in later in the channel's settings; the bot gets the
 * overwrite an agent's channel gives it, so clients can tell the channel is its own whatever it is
 * called. The server takes these from someone canAddAgent lets add an agent: it checks only what an
 * overwrite allows, and each allow here is the bot's.
 */
export function stewardChannelBody(
	name: string,
	guildId: string,
	ownerId: string,
	botId: string,
): Record<string, unknown> {
	return {
		name,
		type: ChannelTypes.GUILD_TEXT,
		permission_overwrites: [
			{id: guildId, type: ChannelOverwriteTypes.ROLE, deny: Permissions.VIEW_CHANNEL.toString()},
			{id: ownerId, type: ChannelOverwriteTypes.MEMBER, allow: SPRITE_PERMISSIONS},
			{id: botId, type: ChannelOverwriteTypes.MEMBER, allow: AGENT_CHANNEL_ALLOW},
		],
	};
}

/**
 * Whether a Claude plan counts Fable toward the plan, up to half of its weekly limit: Max and Ultra.
 * Pro bills it as extra usage from the first message, and a Team or Enterprise seat may be either
 * (`claude auth status` doesn't tell a standard seat from a premium one), so they don't count.
 */
export function fableIncluded(subscription: string | null): boolean {
	return subscription === 'max' || subscription === 'ultra';
}

/** Why an agent can't run on this model with a config on this plan, or null. */
export function modelProblem(
	model: SoloCrewAgentModel | null,
	subscription: string | null,
): 'fable-not-included' | null {
	return model === 'fable' && !fableIncluded(subscription) ? 'fable-not-included' : null;
}

/**
 * The chat modes an agent may take: any while it has no channel. A channel is a text channel or a
 * forum for good, so once one is recorded only the modes of its kind; an agent's edit may still move
 * a text-channel agent to a new forum (ForumConversion).
 */
export function chatModeChoices(
	agent: Pick<SoloCrewAgent, 'channelId' | 'chatMode'> | undefined,
): ReadonlyArray<SoloCrewChatMode> {
	if (agent?.channelId == null) return SOLOCREW_CHAT_MODES;
	return agent.chatMode === 'forum' ? ['forum'] : ['direct', 'thread'];
}

export type SpriteCommunity =
	| {readonly kind: 'existing'; readonly guildId: string}
	| {readonly kind: 'new'; readonly name: string};

export interface SpriteSetupRequest {
	readonly claudeConfig: string;
	readonly name: string;
	/** The username its bot gets, which its channel and direct messages show. */
	readonly username: string;
	/** Whether the user typed the username: one they didn't follows the name when a retry changes it. */
	readonly usernameTyped?: boolean;
	readonly ownerId: string;
	/** The owner's tag, shown when another account opens the settings. */
	readonly ownerName: string;
	readonly apiUrl: string;
	readonly community: SpriteCommunity;
	readonly skipPermissions: boolean;
}

/**
 * What Create an Agent asks for. The agent joins an existing community, its crew. It holds the
 * settings after the name, so a kept try gives the form back its own.
 */
export interface AgentSetupRequest extends AgentSettings {
	readonly name: string;
	/** The username its bot gets, which its direct messages show; in its crew it shows the name. */
	readonly username: string;
	/** Whether the user typed the username: one they didn't follows the name when a retry changes it. */
	readonly usernameTyped?: boolean;
	readonly claudeConfig: string;
	readonly guildId: string;
	readonly ownerId: string;
	readonly ownerName: string;
	readonly apiUrl: string;
}

export type SpritePost = <T>(path: string, body: Record<string, unknown>) => Promise<T>;
/** A PATCH, sent like a post and behind the same guard. */
export type SpritePatch = SpritePost;
/** A PUT, sent like a post and behind the same guard. */
export type SpritePut = SpritePost;
/** A DELETE, behind the same guard as a post. */
export type SpriteRemove = (path: string) => Promise<unknown>;

/** What a setup reads from the Steward's or an agent's record. */
interface BotRecord {
	/** An agent's or a Steward on a device's; this Mac's Steward has none, THIS_MAC names it. */
	readonly id?: string;
	readonly applicationId: string | null;
	readonly botId: string | null;
	readonly guildId: string | null;
	/** Only the Steward makes a community, so only its record says whether it did. */
	readonly guildCreated?: boolean;
	readonly channelId: string | null;
	/**
	 * The account it belongs to. Each save of a setup gives it and the Mac app keeps it once there is a
	 * bot, so it is the signed-in user who makes the channel: a Steward's is kept to them.
	 */
	readonly ownerId: string | null;
	readonly hasToken: boolean;
}

/** A server call's result, as the Steward's and an agent's record take it. */
type BotResult = Pick<
	SoloCrewSpriteUpdate,
	'applicationId' | 'botId' | 'token' | 'guildId' | 'guildCreated' | 'channelId'
>;

/**
 * An error's message, without the channel Electron prefixes to the main process's errors; a device out of
 * reach (outOfReachOf) in short English, for where a reason is shown as it came.
 */
export function errorReason(cause: unknown): string {
	const why = outOfReachOf(cause);
	if (why !== null)
		return why.reach === 'tailscale-off' ? 'Tailscale isn’t connected on this Mac' : 'The device is offline';
	return ipcErrorMessage(cause);
}

/**
 * Why a setup or an edit stopped, as the server says it when it answered: the reasons it gives for
 * the fields it refused, its body's message being a generic one then, else that message.
 */
export function describeSetupError(error: unknown): string {
	const reasons = failureValidationErrors(error)?.map((fault) => fault.message);
	if (reasons !== undefined) return [...new Set(reasons)].join(' ');
	return failureMessage(error) ?? errorReason(error);
}

/**
 * The server refused the username a setup asked for its bot, when it made the bot or set the username
 * after: the form says why under its Username field while the field holds that username.
 */
export class UsernameRefused extends Error {
	/** The username refused. */
	readonly username: string;
	/**
	 * Whether the server may have refused the name instead, as it answers a blocked application name and a
	 * blocked username alike when the bot is made.
	 */
	readonly nameToo: boolean;

	constructor(refusal: HttpError, username: string, nameToo = false) {
		super(describeSetupError(refusal), {cause: refusal});
		this.name = 'UsernameRefused';
		this.username = username;
		this.nameToo = nameToo;
	}
}

/**
 * Whether the server refused the username a call sent rather than the call: one taken, blocked, against
 * its rules or changed too often. When the bot is made, a blocked application name gets the same answer as
 * a blocked username, which the setup can't tell apart, so the Username field says that one too, naming
 * the name as well (UsernameRefused.nameToo).
 */
function refusesUsername(error: unknown): error is HttpError {
	if (!(error instanceof HttpError)) return false;
	const code = failureCode(error);
	return (
		code === APIErrorCodes.CONTENT_BLOCKED ||
		code === APIErrorCodes.USERNAME_NOT_AVAILABLE ||
		(failureValidationErrors(error)?.some((fault) => fault.path === 'username') ?? false)
	);
}

/** What a setup saves after a server call: the Steward's, an agent's, or a claimed agent's adding it to a crew. */
export type SetupUpdate = SoloCrewSpriteUpdate | SoloCrewAgentUpdate | SoloCrewClaimUpdate;

/**
 * The Mac app couldn't record something. When it was a server call's result, `update` holds it, with
 * the owner and server it belongs to, and retrying sends it again first.
 */
export class SpriteSaveError extends Error {
	readonly update: SetupUpdate | undefined;

	/** `action` says what failed, as in "Could not save the Steward on this Mac". */
	constructor(update: SetupUpdate | undefined, cause: unknown, action: string) {
		super(`Could not ${action} on this Mac: ${errorReason(cause)}.`, {cause});
		this.name = 'SpriteSaveError';
		this.update = update;
	}
}

/** The API address the plugin connects to, from the instance's public API endpoint. */
export function spriteApiUrl(apiPublicEndpoint: string): string {
	return `${apiPublicEndpoint.replace(/\/+$/, '')}/v10`;
}

const SIGNED_OUT = 'The signed-in account or server changed during the setup; switch back to finish it.';

/**
 * A post that refuses to send once `current` says the account or server the setup began with is no
 * longer signed in. Results already received are still saved, under the setup's own owner.
 */
export function postWhile(post: SpritePost, current: () => boolean): SpritePost {
	return async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		if (!current()) throw new Error(SIGNED_OUT);
		return post<T>(path, body);
	};
}

/** A DELETE that refuses to send as `postWhile` does. */
export function removeWhile(remove: SpriteRemove, current: () => boolean): SpriteRemove {
	return async (path) => {
		if (!current()) throw new Error(SIGNED_OUT);
		return remove(path);
	};
}

/**
 * The Claude config shown as chosen: the user's pick while it is still offered (changing the
 * SoloCrew folder takes the old folder's own config off the list), else the recorded Steward's,
 * which the Mac app always offers, else the first offered, the SoloCrew folder's own.
 */
export function chosenClaudeConfig(
	picked: string | null,
	state: Pick<SoloCrewState, 'claudeConfigs' | 'sprite'>,
): string | null {
	if (picked !== null && state.claudeConfigs.includes(picked)) return picked;
	return state.sprite?.claudeConfig ?? state.claudeConfigs[0] ?? null;
}

/**
 * Whether the Steward or an agent was made by another account, or on another server: the Steward
 * once it has a bot, as another account may take over its setup before that, and an agent from its
 * first save (it has an `id`), as only the account that made it continues it by name.
 */
export function belongsElsewhere(
	record: (Pick<SoloCrewSprite, 'applicationId' | 'botId' | 'ownerId' | 'apiUrl'> & {readonly id?: string}) | null,
	ownerId: string | null,
	apiUrl: string,
): boolean {
	if (record === null) return false;
	const bound =
		record.id === undefined ? record.applicationId !== null || record.botId !== null : record.ownerId !== null;
	return bound && (record.ownerId !== ownerId || record.apiUrl !== apiUrl);
}

/**
 * Whether the Steward or an agent has its bot token, community and channel, and isn't one whose bot a
 * try has yet to have in its crew with its username once its channel exists (newBots).
 */
export function isSetUp<R extends BotRecord>(record: R | null): record is R & {guildId: string; channelId: string} {
	return (
		record?.hasToken === true &&
		record.guildId !== null &&
		record.channelId !== null &&
		!newBots.botsToAdd.includes(record.id ?? THIS_MAC) &&
		!newBots.botsToFinish.includes(record.id ?? THIS_MAC)
	);
}

/**
 * Whether someone with these permissions in a community may create an agent there: add a bot with
 * the Steward's permissions, as the server checks it (the same function and mask as its consent
 * handler: Manage Community or Administrator, and every permission the bot gets), make the bot's
 * channel with its overwrite, which takes Manage Channels, Manage Roles and, since the server refuses
 * an overwrite allowing what its maker lacks, Create Public Threads and Send Messages in Threads, and
 * give the bot its nickname there, which takes Manage Nicknames. A Steward's channel takes nothing more
 * (stewardChannelBody): the server doesn't check a deny, and what its overwrites allow is the bot's.
 */
export function canAddAgent(guildPermissions: bigint): boolean {
	// Administrator implies every permission, as it does for the server.
	const permissions = withImplicitThreadBits(guildPermissions);
	return (
		canAuthorizeBotInvite({
			userPermissions: permissions,
			requestedPermissions: BigInt(SPRITE_PERMISSIONS),
			mask: THREAD_AWARE_ALL_PERMISSIONS,
		}) && (permissions & AGENT_CREW_PERMISSIONS) === AGENT_CREW_PERMISSIONS
	);
}

/**
 * Whether the server makes a text channel called `name` in a crew, with or without its flexible
 * channel names: the same rules as the server, which lowercases the name without them. The bot is
 * made first and keeps its name, so a name its channel can't have would stop the setup for good.
 */
export function isChannelName(name: string, flexible: boolean): boolean {
	const general = GeneralChannelNameType.safeParse(name);
	return general.success && (flexible || ChannelNameType.safeParse(general.data).success);
}

/**
 * Whether the Mac app takes this as an agent's name: trimmed, 1 to 80 characters, no control
 * character, and no `#[`, which tmux would read as a style in the window's name.
 */
export function isAgentName(name: string): boolean {
	return name === name.trim() && name.length > 0 && name.length <= 80 && !/\p{Cc}/u.test(name) && !name.includes('#[');
}

/** Whether the Mac app can make workspace/<name>/ for an agent called this: no '/', not hidden. */
export function canMakeFolder(name: string): boolean {
	return name !== '' && !name.includes('/') && !name.startsWith('.');
}

/** How the Mac's disk compares names: case and Unicode form ignored. */
export const foldName = (value: string) => value.normalize('NFC').toLowerCase();

/**
 * Whether the Mac app refuses `name` for an agent or a Steward on a device: the Steward window's name,
 * `steward`, compared exactly as tmux compares it, or, ignoring case and Unicode form, the name of one of
 * `others`. The caller says whose those are: a Steward's are every agent, every other device Steward and
 * this Mac's Steward; an agent's are the other agents and the device Stewards.
 */
export function isNameTaken(name: string, others: ReadonlyArray<{readonly name: string}>): boolean {
	return name === 'steward' || others.some((other) => foldName(other.name) === foldName(name));
}

/**
 * The text of Search or make a folder as a path under workspace/: trimmed and in NFC, with the first of `roots`
 * it starts with, else a leading workspace/, and a trailing / dropped, so a path typed either way finds the
 * folder it names. `roots` are workspace/'s own path once a list gave it, and on a device also
 * ~/SoloCrew/workspace, how the form names it there. Each is matched ignoring case and Unicode form, as the
 * Mac's disk names the same folder either way; what follows keeps its case.
 */
export function folderSearch(filter: string, roots: ReadonlyArray<string>): string {
	let search = filter.trim().normalize('NFC');
	const leads = (prefix: string) => search.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase();
	// A root in NFC too, so the length compared and sliced off below is the one in the search.
	const root = roots.map((each) => each.normalize('NFC')).find((each) => leads(`${each}/`));
	if (root !== undefined) search = search.slice(root.length + 1);
	else if (leads('workspace/')) search = search.slice('workspace/'.length);
	return search.endsWith('/') ? search.slice(0, -1) : search;
}

/**
 * The new folder Search or make a folder offers for `search`: the path itself, when the Mac app makes it and no
 * folder `listed` is it, ignoring case and Unicode form as the Mac's disk does; else null. Never a path
 * starting with ~ (once folderSearch dropped workspace/'s own): ~ and ~user name home folders, never a
 * folder inside workspace/.
 */
export function typedFolder(search: string, listed: ReadonlyArray<string>): string | null {
	if (search.startsWith('~')) return null;
	return isFolderPath(search) && !listed.some((folder) => foldName(folder) === foldName(search)) ? search : null;
}

/** A new main folder at a path under workspace/ typed in Search or make a folder. */
export interface TypedFolder {
	readonly typed: string;
}

/**
 * The new folders the main folder field offers after the one named after the agent: `typed`, unless it is
 * that folder (while `name` can have one) or the typed folder chosen already, compared as the Mac's disk
 * compares names; then the typed folder chosen before, which stays on offer while the search names another.
 */
export function typedFolderOptions(
	typed: string | null,
	chosen: AgentSettings['mainFolder'],
	name: string,
): Array<string> {
	const before = typeof chosen === 'string' ? null : (chosen?.typed ?? null);
	const same = (path: string, other: string | null) => other !== null && foldName(path) === foldName(other);
	const offered: Array<string> = [];
	if (typed !== null && !(canMakeFolder(name) && same(typed, name)) && !same(typed, before)) offered.push(typed);
	if (before !== null) offered.push(before);
	return offered;
}

/**
 * The username a new bot's Username field takes from its name: the name with each space, `-` and `.` as
 * `_`, only when that passes the server's username rule as it is. Otherwise (a name in Chinese, or with
 * emoji or other symbols) null, and the field waits for one typed: nothing is transliterated, dropped or
 * cut.
 */
export function botUsername(name: string): string | null {
	const username = name.replace(/[\s.-]/g, '_');
	return UsernameType.safeParse(username).success ? username : null;
}

/**
 * The username a new bot's Username field holds as typed, or null while it follows the name. In order: what was
 * typed in the form, even an empty one; else a try of this window's (`kept`), when its username was typed
 * there; else the one typed for the bot of the record the form continues (newBots), kept until a try finishes
 * its setup, while that record isn't set up and is this account's on this server, as canEdit checks one. A try
 * sends any of them as typed, so the next one keeps it too.
 */
export function typedUsername(
	typed: string | null,
	kept: {readonly username: string; readonly usernameTyped?: boolean} | null,
	continued: (BotRecord & {readonly apiUrl: string | null}) | null | undefined,
	account: {readonly ownerId: string | null; readonly apiUrl: string},
): string | null {
	if (typed !== null) return typed;
	if (kept?.usernameTyped) return kept.username;
	if (continued == null || isSetUp(continued)) return null;
	const mine = account.ownerId !== null && continued.ownerId === account.ownerId && continued.apiUrl === account.apiUrl;
	return mine ? (newBots.typedUsernames[continued.id ?? THIS_MAC] ?? null) : null;
}

/**
 * What a new bot's Username field shows: the username it holds as typed (typedUsername), even an empty one,
 * else the name's, else nothing.
 */
export function shownUsername(typed: string | null, name: string): string {
	return typed ?? botUsername(name) ?? '';
}

/** `text` cut to `max` UTF-16 units, as the server counts them, without splitting a character. */
export function cutUtf16(text: string, max: number): string {
	return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/**
 * The nickname an agent's bot gets in its crew, where the client shows it in place of the username:
 * the agent's name as the server reads a nickname (normalizeString strips some invisible characters
 * and trims), cut to its limit, and without a space the cut leaves at its end, which it would trim.
 */
export function agentNickname(name: string): string {
	return cutUtf16(normalizeString(name), NICKNAME_MAX).trimEnd();
}

/** The settings Create an Agent asks for besides the crew and the name. */
export interface AgentSettings {
	/** This Mac, or a paired device the agent runs on; its config and folders are that device's. */
	readonly device: SoloCrewDevice;
	readonly chatMode: SoloCrewChatMode;
	readonly claudeConfig: string | null;
	/**
	 * null: the Claude config's own model. An agent's on a model provider is that provider's (the form's
	 * provider fields come later), kept as it is through an edit.
	 */
	readonly model: SoloCrewAgentModel | null;
	readonly effort: SoloCrewEffort;
	/** A folder inside workspace/, null for a new one named after the agent, or a new one at a typed path. */
	readonly mainFolder: string | null | TypedFolder;
	readonly extraFolders: ReadonlyArray<string>;
	readonly skipPermissions: boolean;
	/** fork: what runs it: Claude Code, or Antigravity, Grok or Codex through OpenAB (OpenAbSetup). */
	readonly harness: SoloCrewHarness;
	/** fork: how many conversations OpenAB runs at once; null for a Claude Code agent. */
	readonly maxSessions: number | null;
}

/**
 * A new agent's settings: a forum, as most agents work on long-running things, the config's own
 * model, the most effort, nothing chosen yet, and asking before each action.
 */
export const NEW_AGENT_SETTINGS: AgentSettings = {
	device: THIS_MAC,
	chatMode: 'forum',
	claudeConfig: null,
	model: null,
	effort: 'max',
	mainFolder: null,
	extraFolders: [],
	skipPermissions: false,
	harness: 'claude',
	maxSessions: null,
};

/**
 * Create an Agent's settings after the name belong to the agent the name picks: `''` for a new one,
 * else the unfinished agent's ID. Going from `from` to `to` keeps what `from` showed in `drafts` and
 * gives what `to` showed before, else its saved settings, else a new agent's, so a new agent never
 * gets an old one's folders or its choice not to ask before acting.
 */
export function switchSettings(
	drafts: Map<string, AgentSettings>,
	from: string,
	shown: AgentSettings,
	to: string,
	saved: AgentSettings | undefined,
): AgentSettings {
	drafts.set(from, shown);
	return drafts.get(to) ?? saved ?? NEW_AGENT_SETTINGS;
}

/** The main folder Create an Agent shows and saves: the chosen one, or the new one, typed or named after it. */
export function agentMainFolder(request: Pick<AgentSetupRequest, 'mainFolder' | 'name'>, workspace: string): string {
	const {mainFolder} = request;
	return typeof mainFolder === 'string' ? mainFolder : `${workspace}/${mainFolder?.typed ?? request.name}`;
}

/**
 * The main folder to save: a chosen one as it is, else the new one, typed or named after the agent,
 * made on `device` now. `asked` is the path it was made with, which removeFolder takes it back by; null
 * for a chosen one.
 */
export async function mainFolderFor(
	desktop: Pick<SoloCrewDesktopAPI, 'createFolder'>,
	mainFolder: AgentSettings['mainFolder'],
	name: string,
	device: SoloCrewDevice,
): Promise<{readonly folder: string; readonly asked: string | null}> {
	if (typeof mainFolder === 'string') return {folder: mainFolder, asked: null};
	const asked = mainFolder?.typed ?? name;
	return {folder: await desktop.createFolder(asked, device), asked};
}

/** A paired device as the Device field offers it: chosen only while this Mac reaches it now. */
export interface DeviceChoice {
	readonly device: SoloCrewDeviceRecord;
	/** null while it is being checked. */
	readonly reach: SoloCrewDeviceReach | null;
	readonly available: boolean;
}

/** The paired devices for the Device field, after This Mac: each that this Mac reaches now can be chosen. */
export function deviceChoices(
	devices: ReadonlyArray<SoloCrewDeviceRecord>,
	reach: ReadonlyMap<string, SoloCrewDeviceReach>,
): Array<DeviceChoice> {
	return devices.map((device) => {
		const found = reach.get(device.id) ?? null;
		return {device, reach: found, available: found === 'reachable'};
	});
}

/** Whether the signed-in account may edit the agent: one it set up, on the server signed in now. */
export function canEdit(
	agent: SoloCrewAgent,
	account: {readonly ownerId: string | null; readonly apiUrl: string},
): boolean {
	return (
		isSetUp(agent) && account.ownerId !== null && agent.ownerId === account.ownerId && agent.apiUrl === account.apiUrl
	);
}

/**
 * The save of an edit: the agent's ID and every setting the form can change, the permission choice
 * only when it changed, since the agent's status may be saving another one meanwhile, which this save
 * would put back. Never its crew, name, bot or channel, which the bot and channel already made fix; a
 * move to a forum adds the new channel itself (moveToForum). Field by field, as `settings` may be an
 * agent, whose other fields the Mac app would refuse in an update.
 */
export function agentEdit(
	agent: SoloCrewAgent,
	settings: Omit<AgentSettings, 'mainFolder'> & {readonly mainFolder: string},
): SoloCrewAgentUpdate {
	const {chatMode, model, effort, mainFolder, extraFolders, skipPermissions, maxSessions} = settings;
	return {
		id: agent.id,
		claudeConfig: settings.claudeConfig ?? agent.claudeConfig,
		mainFolder,
		// fork: none for an agent through OpenAB, whose form shows none: ones an older build gave it, which read
		// it as Claude Code's, would otherwise come back with every save, and each be refused.
		extraFolders: isOpenAbHarness(agent.harness) ? [] : extraFolders,
		...(skipPermissions === agent.skipPermissions ? {} : {skipPermissions}),
		chatMode,
		model,
		effort,
		// fork: an agent through OpenAB's conversations at once; a Claude Code agent has none.
		...(isOpenAbHarness(agent.harness) ? {maxSessions} : {}),
	};
}

/**
 * What an agent's window starts with, besides its extra folders. Not its permission choice: the
 * status reads what the running window was started with, and its own note follows that.
 */
const START_SETTINGS = [
	'claudeConfig',
	'mainFolder',
	'chatMode',
	'provider',
	'model',
	'effort',
	'harness',
	'maxSessions',
] as const;

/** Whether `after` starts differently from `before`, so a window started before takes a restart. */
export function needsRestart(before: SoloCrewAgent, after: SoloCrewAgent): boolean {
	const folders = (agent: SoloCrewAgent) => JSON.stringify(agent.extraFolders);
	return START_SETTINGS.some((key) => before[key] !== after[key]) || folders(before) !== folders(after);
}

/** An agent's bot's username, and its nickname in the agent's crew, as the server has them. */
export interface BotNames {
	readonly username: string;
	readonly nick: string | null;
}

/** What an edit couldn't change: the username it tried, with the server's reason, and why the nickname failed. */
export interface BotNameProblems {
	readonly username: {readonly tried: string; readonly reason: string} | null;
	readonly nickname: string | null;
}

/**
 * Saves an edit; no server call. A new main folder, typed or named after the agent, is made first,
 * as the setup makes it, and taken back when the Mac app then refuses the save, if it made it just
 * now and it is still empty.
 * The server half of an agent's edit, sent before its save: the bot's username when `username` isn't
 * the one it has, and its crew nickname, the agent's name, when the member's isn't that, as for an
 * agent set up before the setup gave one, or the username changed. A call that fails stops neither the
 * other nor the save:
 * its reason comes back, with the names as the server has them after.
 */
export async function editBotNames(
	patch: SpritePatch,
	agent: Pick<SoloCrewAgent, 'name' | 'applicationId' | 'botId' | 'guildId'>,
	current: BotNames,
	username: string,
): Promise<{names: BotNames; problems: BotNameProblems}> {
	const {applicationId, botId, guildId} = agent;
	const nick = agentNickname(agent.name);
	// The username first: the member update the nickname makes carries the bot's user, which clients
	// take as its latest, so it goes out once the username is settled. Neither's failure stops the other.
	const [renamed] = await Promise.allSettled([
		applicationId !== null && username !== current.username
			? patch<{username: string}>(Endpoints.OAUTH_APPLICATION_BOT_PROFILE(applicationId), {username})
			: null,
	]);
	// A new username sends the nickname too, even one the crew shows already: the server publishes it only
	// through the bot's own connection, which a stopped agent hasn't, while that member update takes it
	// to the crew's clients, its owner's included, whose direct messages with the bot show it.
	const sendNick = current.nick !== nick || (renamed.status === 'fulfilled' && renamed.value !== null);
	const [nicknamed] = await Promise.allSettled([
		botId !== null && guildId !== null && sendNick
			? patch(Endpoints.GUILD_MEMBER(guildId, botId), {nick}).then(() => nick)
			: null,
	]);
	return {
		names: {
			username: renamed.status === 'fulfilled' && renamed.value !== null ? renamed.value.username : current.username,
			nick: nicknamed.status === 'fulfilled' && nicknamed.value !== null ? nicknamed.value : current.nick,
		},
		problems: {
			username: renamed.status === 'rejected' ? {tried: username, reason: describeSetupError(renamed.reason)} : null,
			nickname: nicknamed.status === 'rejected' ? describeSetupError(nicknamed.reason) : null,
		},
	};
}

/**
 * Saves an edit; no server call (editBotNames comes first). A main folder left as a new one named
 * after the agent is made first, as the setup makes it, and taken back when the Mac app then refuses
 * the save, if it made it just now and it is still empty.
 */
export async function saveAgentEdit(
	desktop: Pick<SoloCrewDesktopAPI, 'saveAgent' | 'createFolder' | 'removeFolder'>,
	agent: SoloCrewAgent,
	settings: AgentSettings,
): Promise<SoloCrewAgent> {
	// On the agent's own device: an edit never moves it.
	const {folder, asked} = await mainFolderFor(desktop, settings.mainFolder, agent.name, agent.device);
	try {
		return await desktop.saveAgent(agentEdit(agent, {...settings, mainFolder: folder}));
	} catch (error) {
		if (asked !== null) await desktop.removeFolder(asked, agent.device).catch(() => undefined);
		throw error;
	}
}

function requireSprite(sprite: SoloCrewSprite | null): SoloCrewSprite {
	if (sprite === null) throw new Error('The Mac app has no Steward to continue');
	return sprite;
}

function isBotAlreadyInGuild(error: unknown): boolean {
	return (
		error instanceof HttpError && (error.body as {code?: unknown} | null)?.code === APIErrorCodes.BOT_ALREADY_IN_GUILD
	);
}

/**
 * Whether saving `update` gives `agent`, or a Steward on a device, a bot in place of its own, as the
 * Mac app judges it.
 */
export function givesAnotherBot(
	agent: Pick<SoloCrewAgent, 'applicationId' | 'botId'> | undefined,
	update: SoloCrewAgentUpdate,
): boolean {
	const replaced = (own: string | null | undefined, next: string | undefined) =>
		own != null && next !== undefined && next !== own;
	return replaced(agent?.applicationId, update.applicationId) || replaced(agent?.botId, update.botId);
}

/**
 * Whether saving a kept `update` without the setup that adds its bot to the crew would leave
 * `agent` looking set up with that bot outside the crew: a new bot for an agent that already has
 * its channel. Let go instead, it leaves the agent unfinished, for its name to finish with another
 * bot, whatever newBots remembers of it.
 * A bot for an agent the caller doesn't know counts too; anything else only completes the agent.
 * A Steward on a device is judged the same way.
 */
export function strandsBot(
	agent: Pick<SoloCrewAgent, 'applicationId' | 'botId' | 'channelId'> | undefined,
	update: SoloCrewAgentUpdate,
): boolean {
	if (update.token === undefined) return false;
	return agent === undefined || (agent.channelId !== null && givesAnotherBot(agent, update));
}

/** `save`, with a failure as a SpriteSaveError; `keep`: the update holds a server result, to send again. */
export function recorder<U extends SetupUpdate, R>(
	save: (update: U) => Promise<R>,
	action: string,
): (update: U, keep: boolean) => Promise<R> {
	return async (update, keep) => {
		try {
			return await save(update);
		} catch (error) {
			throw new SpriteSaveError(keep ? update : undefined, error, action);
		}
	};
}

type BotPlan = {
	/** The bot application's name. */
	readonly name: string;
	/**
	 * The bot's username, which the server makes it with, and which every try gives it again. null for a bot
	 * SoloCrew didn't make (a claimed OpenClaw agent's), whose username is its owner's and stays as it is.
	 */
	readonly username: string | null;
	/** Whether the user typed it, which keeps it (newBots) until a try finishes the setup. */
	readonly usernameTyped?: boolean;
	readonly community: SpriteCommunity;
	readonly channelName: string;
} & (
	| {
			/**
			 * An agent's chat mode, which makes its channel with agentChannelBody: a forum or a text
			 * channel, with the bot's member overwrite.
			 */
			readonly chatMode: SoloCrewChatMode;
	  }
	| {
			/** None for a Steward, this Mac's or one on a device, whose channel stewardChannelBody makes. */
			readonly chatMode: null;
			/** Lets a bot made to replace a lost token into the Steward's channel, which it can't see otherwise. */
			readonly put: SpritePut;
	  }
);

/**
 * The server calls the Steward, agents and Stewards on devices share: their bot, its community, its
 * username and its channel, from `recorded` as just saved. Once the channel exists, the record is
 * remembered (newBots) until a try has its bot in the crew with its username and, a Steward's bot made
 * because the token was lost, let into its channel. A username the user typed is remembered there too,
 * from before the bot is made until a try finishes the setup.
 */
export async function setUpBot<R extends BotRecord>(
	post: SpritePost,
	patch: SpritePatch,
	recorded: R,
	save: (result: BotResult) => Promise<R>,
	plan: BotPlan,
): Promise<R> {
	const key = recorded.id ?? THIS_MAC;
	// The first place every setup passes that knows the record's key, which a new agent's or device Steward's
	// first save gives it, and before any request: the username typed is kept, one that wasn't forgotten, so a
	// try that stops at any later step, the app quitting included, leaves the form continuing it that username.
	newBots.keepUsername(key, plan.usernameTyped ? plan.username : null);
	// The server refusing the username itself is the Username field's to say; anything else, such as a
	// signed-out session, the setup's. `botMade`: the call comes once the bot is made. Before that, a block
	// may be of the name instead (refusesUsername), so the field names both.
	const refuse =
		(botMade: boolean) =>
		(error: unknown): never => {
			throw refusesUsername(error) && plan.username !== null
				? new UsernameRefused(error, plan.username, !botMade && failureCode(error) === APIErrorCodes.CONTENT_BLOCKED)
				: error;
		};
	// Once its channel exists, the record counts as unfinished (newBots) until this try has the bot in its
	// crew with its username: a bot made because the token was lost is saved before it joins the crew, and a
	// channel an earlier try made but couldn't save is saved before this try gives the username; either
	// would otherwise look set up.
	if (recorded.channelId !== null) newBots.markToFinish(key, true);
	// Its channel made and its token lost, it gets a new bot that is saved before it joins the crew:
	// remembered until a try has added it and, a Steward's, let it into its channel, as it then looks set up.
	if (recorded.channelId !== null && !recorded.hasToken) newBots.mark(key, true);
	let record = recorded;
	if (record.applicationId === null || !record.hasToken) {
		if (plan.username === null) throw new Error('The setup has no bot to make');
		// Made with the username asked for, so what the server would make of the name doesn't matter.
		const application = await post<{id: string; bot?: {id: string; token?: string}}>(Endpoints.OAUTH_APPLICATIONS, {
			name: plan.name,
			redirect_uris: [],
			username: plan.username,
		}).catch(refuse(false));
		if (application.bot?.token == null) throw new Error('The server did not return a bot token');
		record = await save({applicationId: application.id, botId: application.bot.id, token: application.bot.token});
	}
	const {community} = plan;
	// Until the channel exists the user may pick another community. A new one is made once: a retry
	// reuses the one this setup made, but not a community the user picked before.
	const switching = community.kind === 'existing' ? community.guildId !== record.guildId : !record.guildCreated;
	if (record.guildId === null || (record.channelId === null && switching)) {
		const guildId =
			community.kind === 'existing'
				? community.guildId
				: (await post<{id: string}>(Endpoints.GUILDS, {name: community.name})).id;
		record = await save({guildId, guildCreated: community.kind === 'new'});
	}
	// The bot joins its crew, a bot already there counting as added, then takes its username.
	const joinCrew = async (applicationId: string, guildId: string): Promise<void> => {
		try {
			await post(Endpoints.OAUTH_CONSENT, {
				client_id: applicationId,
				scope: 'bot',
				guild_id: guildId,
				permissions: SPRITE_PERMISSIONS,
			});
		} catch (error) {
			// A retry after the bot joined but before its channel existed.
			if (!isBotAlreadyInGuild(error)) throw error;
		}
		// Its username on every try, so a retry after any failure ends as the first try does, with the username
		// the form shows then. Given here, before the channel or newBots' release makes the record look set up,
		// so a try that stops at it is continued; the server keeps a username the bot has already as it is,
		// without counting a change. A bot SoloCrew didn't make keeps its own.
		if (plan.username === null) return;
		await patch(Endpoints.OAUTH_APPLICATION_BOT_PROFILE(applicationId), {username: plan.username}).catch(refuse(true));
	};
	// A recorded channel is kept whatever the chat mode says now: the Mac app refuses a mode of the
	// other kind for it, and the form doesn't offer one.
	if (record.channelId === null) {
		const {applicationId, botId, guildId, ownerId} = record;
		if (applicationId === null || botId === null || guildId === null || ownerId === null) {
			throw new Error('The setup has no bot or community yet');
		}
		await joinCrew(applicationId, guildId);
		const channel = await post<{id: string}>(
			Endpoints.GUILD_CHANNELS(guildId),
			plan.chatMode === null
				? stewardChannelBody(plan.channelName, guildId, ownerId, botId)
				: agentChannelBody(plan.channelName, plan.chatMode, botId),
		);
		record = await save({channelId: channel.id});
	} else if (record.applicationId !== null && record.guildId !== null) {
		// Every try adds the bot to the community again once its channel exists, a bot already there counting
		// as added, and gives it its username: a bot made because the token was lost is saved before it is
		// added, and a channel saved late before this try's username, so the try after that add or username
		// failed has to do them, maybe after a restart (newBots). For any other try, which only finishes a
		// start or an agent's nickname, the invite is one call more.
		await joinCrew(record.applicationId, record.guildId);
		// A Steward's channel is kept from the crew, so a bot made because the token was lost also gets the
		// bot's overwrite there, on each try until one has given it. An agent's channel the crew sees, so its
		// new bot sees it without one.
		// ponytail: the lost bot keeps its overwrite, and an agent's new bot gets none; add a DELETE and a PUT if it matters.
		if (plan.chatMode === null && record.botId !== null && newBots.botsToAdd.includes(key)) {
			await plan.put(`${Endpoints.CHANNEL(record.channelId)}/permissions/${record.botId}`, {
				type: ChannelOverwriteTypes.MEMBER,
				allow: AGENT_CHANNEL_ALLOW,
			});
		}
	}
	// The bot is in the crew now, added or found there, with its username, and a Steward's sees its channel.
	newBots.mark(key, false);
	newBots.markToFinish(key, false);
	// Set up, with the username typed, so it isn't kept any more. Last: a crash before this leaves only an
	// entry no form reads, as forms read it only for a record that isn't set up (typedUsername).
	newBots.keepUsername(key, null);
	return record;
}

export async function setUpSprite(
	post: SpritePost,
	patch: SpritePatch,
	put: SpritePut,
	desktop: Pick<SoloCrewDesktopAPI, 'saveSprite'>,
	request: SpriteSetupRequest,
	options: {readonly unsaved?: SoloCrewSpriteUpdate} = {},
): Promise<SoloCrewSprite> {
	const record = recorder(
		async (update: SoloCrewSpriteUpdate) => requireSprite((await desktop.saveSprite(update)).sprite),
		'save the Steward',
	);
	// Its kept channel is saved before the settings, so the Steward is marked unfinished (newBots) first:
	// otherwise it would look set up if this try stopped before giving the bot its username.
	if (options.unsaved?.channelId !== undefined) newBots.markToFinish(THIS_MAC, true);
	if (options.unsaved !== undefined) await record(options.unsaved, true);
	const sprite = await record(
		{
			claudeConfig: request.claudeConfig,
			name: request.name,
			ownerId: request.ownerId,
			ownerName: request.ownerName,
			apiUrl: request.apiUrl,
			skipPermissions: request.skipPermissions,
		},
		false,
	);
	// A server result goes with its owner, so the Mac app never records it under another account.
	return setUpBot(
		post,
		patch,
		sprite,
		(result) => record({...result, ownerId: request.ownerId, apiUrl: request.apiUrl}, true),
		{
			name: request.name,
			username: request.username,
			usernameTyped: request.usernameTyped,
			community: request.community,
			channelName: SPRITE_CHANNEL_NAME,
			chatMode: null,
			put,
		},
	);
}

/**
 * Saves the agent, then makes its bot, adds it to its crew and gives it its username, then gives the
 * agent a channel named after it and the bot, in the crew, the agent's name as its nickname. With `id`
 * it continues that agent, whose saved bot, community and channel it keeps.
 */
export async function setUpAgent(
	post: SpritePost,
	patch: SpritePatch,
	desktop: Pick<SoloCrewDesktopAPI, 'saveAgent' | 'createFolder' | 'removeFolder' | 'stopAgent'>,
	request: AgentSetupRequest,
	options: {
		readonly id?: string;
		readonly unsaved?: SoloCrewAgentUpdate;
		/** The agents as the Mac app last gave them, to tell when a save gives one of them another bot. */
		readonly agents?: ReadonlyArray<SoloCrewAgent>;
		/** Once `unsaved` is saved, so it isn't kept for the next try any more. */
		readonly onReplayed?: () => void;
		/** After each save, with the agent as saved. */
		readonly onSaved?: (agent: SoloCrewAgent) => void;
		/** Why the server refused the bot's nickname in the crew, which the setup went on without. */
		readonly onNicknameRefused?: (reason: string) => void;
	} = {},
): Promise<SoloCrewAgent> {
	// The Mac app won't give a running agent another bot, so the save that does stops the agent's
	// window first, the one still open on the bot whose token was lost. Only then: a failure before
	// the server made the new bot leaves the agent running, and a stop that fails keeps the new bot
	// to save on the next try, as a failed save does.
	const known = new Map((options.agents ?? []).map((agent) => [agent.id, agent]));
	const save = recorder(async (update: SoloCrewAgentUpdate) => {
		if (update.id !== undefined && givesAnotherBot(known.get(update.id), update)) await desktop.stopAgent(update.id);
		const agent = await desktop.saveAgent(update);
		known.set(agent.id, agent);
		return agent;
	}, 'save the agent');
	const record = async (update: SoloCrewAgentUpdate, keep: boolean): Promise<SoloCrewAgent> => {
		const agent = await save(update, keep);
		options.onSaved?.(agent);
		return agent;
	};
	// What an earlier try couldn't save goes to its own agent first, which doesn't make it this try's.
	// Except a bot this try won't add to another agent's crew, which strandsBot says is let go: the
	// agent stays unfinished for its name to finish.
	const {unsaved} = options;
	if (unsaved !== undefined) {
		const other = unsaved.id !== undefined && unsaved.id !== options.id;
		// Its kept channel is saved before the settings, so the agent is marked unfinished (newBots) first:
		// otherwise it would look set up if this try stopped before giving the bot its username.
		if (!other && unsaved.id !== undefined && unsaved.channelId !== undefined) newBots.markToFinish(unsaved.id, true);
		if (!other || !strandsBot(known.get(unsaved.id ?? ''), unsaved)) await save(unsaved, true);
		options.onReplayed?.();
	}
	// Nothing is made for a name the Mac app would refuse.
	if (!isAgentName(request.name)) throw new Error('The Mac app doesn’t take that name for an agent.');
	const main = await mainFolderFor(desktop, request.mainFolder, request.name, request.device).catch(
		(error: unknown) => {
			throw new SpriteSaveError(undefined, error, 'make the agent’s folder');
		},
	);
	let agent: SoloCrewAgent;
	try {
		agent = await record(
			{
				...(options.id === undefined ? {} : {id: options.id}),
				name: request.name,
				claudeConfig: request.claudeConfig,
				// The folder the Mac app made or found, as it keeps it.
				mainFolder: main.folder,
				extraFolders: request.extraFolders,
				ownerId: request.ownerId,
				ownerName: request.ownerName,
				apiUrl: request.apiUrl,
				skipPermissions: request.skipPermissions,
				device: request.device,
				chatMode: request.chatMode,
				model: request.model,
				effort: request.effort,
				// fork: what runs it, and how many conversations at once through OpenAB.
				harness: request.harness,
				maxSessions: request.maxSessions,
			},
			false,
		);
	} catch (error) {
		// The Mac app takes back the folders made for an agent it then refused, if it just made them
		// and they are still empty.
		if (main.asked !== null) await desktop.removeFolder(main.asked, request.device).catch(() => undefined);
		throw error;
	}
	const made = await setUpBot(
		post,
		patch,
		agent,
		// An agent never makes its community, and the Mac app refuses a key an agent doesn't have.
		({guildCreated: _made, ...result}) =>
			record({...result, id: agent.id, ownerId: request.ownerId, apiUrl: request.apiUrl}, true),
		{
			name: request.name,
			username: request.username,
			usernameTyped: request.usernameTyped,
			community: {kind: 'existing', guildId: request.guildId},
			channelName: request.name,
			chatMode: request.chatMode,
		},
	);
	// Its nickname in the crew, the agent's name, on every run too, as setUpBot gives its username.
	// setUpBot has just added the bot to the crew, or found it there, and given it its username, so it has
	// a nickname to give there, and the agent no longer counts as unfinished (newBots): a try that stops at
	// the nickname leaves it to Edit.
	const {botId, guildId} = made;
	if (botId === null || guildId === null) throw new Error('The setup has no bot or community yet');
	// A nickname the server refuses (one it blocks, or one the user may not give) would stop every
	// retry too, the agent's name being its bot's for good: the setup goes on without it, its crew
	// showing the bot's username, and says why. Edit's Save gives the nickname again.
	try {
		await patch(Endpoints.GUILD_MEMBER(guildId, botId), {nick: agentNickname(request.name)});
	} catch (error) {
		if (!(error instanceof HttpError && (error.status === 400 || error.status === 403))) throw error;
		options.onNicknameRefused?.(describeSetupError(error));
	}
	return made;
}
