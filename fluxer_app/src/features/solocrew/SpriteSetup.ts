// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the half of the Steward's and the agents' setup that needs the user's sign-in. It creates
// the bot, adds it to a community and gives it a channel, handing each result to the Mac app before
// the next call, so a setup that stops part way resumes where it stopped instead of making a second
// bot or channel. Once the bot exists the Steward or agent belongs to the account and server that
// made it: the Mac app refuses to hand it to another, and a result it couldn't save is kept with its
// owner.

import {Endpoints} from '@app/features/app/constants/Endpoints';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {APIErrorCodes} from '@fluxer/constants/src/ApiErrorCodes';
import {canAuthorizeBotInvite} from '@fluxer/constants/src/BotPermissionUtils';
import {ChannelOverwriteTypes, ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import {THREAD_AWARE_ALL_PERMISSIONS, withImplicitThreadBits} from '@fluxer/constants/src/ThreadPermissionUtils';
import type {
	SoloCrewAgent,
	SoloCrewAgentUpdate,
	SoloCrewDesktopAPI,
	SoloCrewSprite,
	SoloCrewSpriteUpdate,
	SoloCrewState,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {ChannelNameType, GeneralChannelNameType} from '@fluxer/schema/src/primitives/ChannelValidators';

export const SPRITE_CHANNEL_NAME = 'steward';

/** What the plugin needs in its channel: read, write, react and attach. */
export const SPRITE_PERMISSIONS = (
	Permissions.VIEW_CHANNEL |
	Permissions.SEND_MESSAGES |
	Permissions.READ_MESSAGE_HISTORY |
	Permissions.ADD_REACTIONS |
	Permissions.ATTACH_FILES |
	Permissions.EMBED_LINKS
).toString();

/** Making the agent's channel with the bot's overwrite takes these, besides adding the bot. */
const AGENT_CHANNEL_PERMISSIONS = Permissions.MANAGE_CHANNELS | Permissions.MANAGE_ROLES;

/**
 * Every permission canAddAgent needs in a crew without Administrator, one by one in the order the
 * user reads them: adding the bot (Manage Crew and each permission the bot gets), then its channel.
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
];

export type SpriteCommunity =
	| {readonly kind: 'existing'; readonly guildId: string}
	| {readonly kind: 'new'; readonly name: string};

export interface SpriteSetupRequest {
	readonly claudeConfig: string;
	readonly name: string;
	readonly ownerId: string;
	/** The owner's tag, shown when another account opens the settings. */
	readonly ownerName: string;
	readonly apiUrl: string;
	readonly community: SpriteCommunity;
	readonly skipPermissions: boolean;
}

/** What Create an Agent asks for. The agent joins an existing community, its crew. */
export interface AgentSetupRequest {
	readonly name: string;
	readonly claudeConfig: string;
	/** A folder inside workspace/, or null for a new one named after the agent. */
	readonly mainFolder: string | null;
	readonly extraFolders: ReadonlyArray<string>;
	readonly guildId: string;
	readonly ownerId: string;
	readonly ownerName: string;
	readonly apiUrl: string;
	readonly skipPermissions: boolean;
}

export type SpritePost = <T>(path: string, body: Record<string, unknown>) => Promise<T>;

/** What a setup reads from the Steward's or an agent's record. */
interface BotRecord {
	readonly applicationId: string | null;
	readonly botId: string | null;
	readonly guildId: string | null;
	/** Only the Steward makes a community, so only its record says whether it did. */
	readonly guildCreated?: boolean;
	readonly channelId: string | null;
	readonly hasToken: boolean;
}

/** A server call's result, as the Steward's and an agent's record take it. */
type BotResult = Pick<
	SoloCrewSpriteUpdate,
	'applicationId' | 'botId' | 'token' | 'guildId' | 'guildCreated' | 'channelId'
>;

/** An error's message, without the channel Electron prefixes to the main process's errors. */
export function errorReason(cause: unknown): string {
	return (cause instanceof Error ? cause.message : String(cause)).replace(
		/^Error invoking remote method '[^']+': (Error: )?/,
		'',
	);
}

/**
 * The Mac app couldn't record something. When it was a server call's result, `update` holds it, with
 * the owner and server it belongs to, and retrying sends it again first.
 */
export class SpriteSaveError extends Error {
	readonly update: SoloCrewSpriteUpdate | SoloCrewAgentUpdate | undefined;

	/** `action` says what failed, as in "Could not save the Steward on this Mac". */
	constructor(update: SoloCrewSpriteUpdate | SoloCrewAgentUpdate | undefined, cause: unknown, action: string) {
		super(`Could not ${action} on this Mac: ${errorReason(cause)}.`, {cause});
		this.name = 'SpriteSaveError';
		this.update = update;
	}
}

/** The API address the plugin connects to, from the instance's public API endpoint. */
export function spriteApiUrl(apiPublicEndpoint: string): string {
	return `${apiPublicEndpoint.replace(/\/+$/, '')}/v10`;
}

/**
 * A post that refuses to send once `current` says the account or server the setup began with is no
 * longer signed in. Results already received are still saved, under the setup's own owner.
 */
export function postWhile(post: SpritePost, current: () => boolean): SpritePost {
	return async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		if (!current())
			throw new Error('The signed-in account or server changed during the setup; switch back to finish it.');
		return post<T>(path, body);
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

/** Whether the Steward or an agent has its bot token, community and channel. */
export function isSetUp<R extends BotRecord>(record: R | null): record is R & {guildId: string; channelId: string} {
	return record?.hasToken === true && record.guildId !== null && record.channelId !== null;
}

/**
 * Whether someone with these permissions in a community may create an agent there: add a bot with
 * the Steward's permissions, as the server checks it (the same function and mask as its consent
 * handler: Manage Community or Administrator, and every permission the bot gets), and make the bot's
 * channel with its overwrite, which takes Manage Channels and Manage Roles.
 */
export function canAddAgent(guildPermissions: bigint): boolean {
	// Administrator implies every permission, as it does for the server.
	const permissions = withImplicitThreadBits(guildPermissions);
	return (
		canAuthorizeBotInvite({
			userPermissions: permissions,
			requestedPermissions: BigInt(SPRITE_PERMISSIONS),
			mask: THREAD_AWARE_ALL_PERMISSIONS,
		}) && (permissions & AGENT_CHANNEL_PERMISSIONS) === AGENT_CHANNEL_PERMISSIONS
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

/** The settings Create an Agent asks for after the name. */
export interface AgentSettings {
	readonly claudeConfig: string | null;
	readonly mainFolder: string | null;
	readonly extraFolders: ReadonlyArray<string>;
	readonly skipPermissions: boolean;
}

/** A new agent's settings: nothing chosen yet, and asking before each action. */
export const NEW_AGENT_SETTINGS: AgentSettings = {
	claudeConfig: null,
	mainFolder: null,
	extraFolders: [],
	skipPermissions: false,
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

/** The main folder Create an Agent shows and saves: the chosen one, or the new one named after it. */
export function agentMainFolder(request: Pick<AgentSetupRequest, 'mainFolder' | 'name'>, workspace: string): string {
	return request.mainFolder ?? `${workspace}/${request.name}`;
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

/** Whether saving `update` gives `agent` a bot in place of its own, as the Mac app judges it. */
function givesAnotherBot(agent: SoloCrewAgent | undefined, update: SoloCrewAgentUpdate): boolean {
	const replaced = (own: string | null | undefined, next: string | undefined) =>
		own != null && next !== undefined && next !== own;
	return replaced(agent?.applicationId, update.applicationId) || replaced(agent?.botId, update.botId);
}

/**
 * Whether saving a kept `update` without the setup that adds its bot to the crew would leave
 * `agent` looking set up with that bot outside the crew, where nothing adds it, as an agent that
 * looks set up isn't continued by its name: a new bot for an agent that already has its channel.
 * A bot for an agent the caller doesn't know counts too; anything else only completes the agent.
 */
export function strandsBot(agent: SoloCrewAgent | undefined, update: SoloCrewAgentUpdate): boolean {
	if (update.token === undefined) return false;
	return agent === undefined || (agent.channelId !== null && givesAnotherBot(agent, update));
}

/** `save`, with a failure as a SpriteSaveError; `keep`: the update holds a server result, to send again. */
function recorder<U extends SoloCrewSpriteUpdate | SoloCrewAgentUpdate, R>(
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

interface BotPlan {
	/** The bot application's name. */
	readonly name: string;
	readonly community: SpriteCommunity;
	readonly channelName: string;
	/**
	 * Also gives the bot a member overwrite on the channel it makes, so clients can tell the channel
	 * is the bot's whatever it is called.
	 */
	readonly ownOverwrite: boolean;
	/**
	 * Adds the bot to the community again whenever its channel already exists, a bot already there
	 * counting as added: a bot made because the token was lost is saved before it is added, so a
	 * retry after that add failed would otherwise leave it outside. The Steward's page runs no setup
	 * once the Steward is set up, so only agents retry there.
	 */
	readonly addAgain: boolean;
}

/** The server calls the Steward and agents share: their bot, its community and its channel. */
async function setUpBot<R extends BotRecord>(
	post: SpritePost,
	recorded: R,
	save: (result: BotResult) => Promise<R>,
	plan: BotPlan,
): Promise<R> {
	let record = recorded;
	let madeBot = false;
	if (record.applicationId === null || !record.hasToken) {
		madeBot = true;
		const application = await post<{id: string; bot?: {id: string; token?: string}}>(Endpoints.OAUTH_APPLICATIONS, {
			name: plan.name,
			redirect_uris: [],
		});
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
	const addBot = async (applicationId: string, guildId: string): Promise<void> => {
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
	};
	if (record.channelId === null) {
		const {applicationId, botId, guildId} = record;
		if (applicationId === null || guildId === null || (plan.ownOverwrite && botId === null)) {
			throw new Error('The setup has no bot or community yet');
		}
		await addBot(applicationId, guildId);
		const channel = await post<{id: string}>(Endpoints.GUILD_CHANNELS(guildId), {
			name: plan.channelName,
			type: ChannelTypes.GUILD_TEXT,
			...(plan.ownOverwrite
				? {permission_overwrites: [{id: botId, type: ChannelOverwriteTypes.MEMBER, allow: SPRITE_PERMISSIONS}]}
				: {}),
		});
		record = await save({channelId: channel.id});
	} else if ((madeBot || plan.addAgain) && record.applicationId !== null && record.guildId !== null) {
		// A new bot for a recorded channel, made because the token was lost, has to join the community too.
		// ponytail: an agent's channel keeps the lost bot's overwrite; the new one's would need a PUT, add it if it matters.
		await addBot(record.applicationId, record.guildId);
	}
	return record;
}

export async function setUpSprite(
	post: SpritePost,
	desktop: Pick<SoloCrewDesktopAPI, 'saveSprite'>,
	request: SpriteSetupRequest,
	options: {readonly unsaved?: SoloCrewSpriteUpdate} = {},
): Promise<SoloCrewSprite> {
	const record = recorder(
		async (update: SoloCrewSpriteUpdate) => requireSprite((await desktop.saveSprite(update)).sprite),
		'save the Steward',
	);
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
		sprite,
		(result) => record({...result, ownerId: request.ownerId, apiUrl: request.apiUrl}, true),
		{
			name: request.name,
			community: request.community,
			channelName: SPRITE_CHANNEL_NAME,
			ownOverwrite: false,
			addAgain: false,
		},
	);
}

/**
 * Saves the agent, then makes its bot, adds it to its crew and gives it a channel named after it.
 * With `id` it continues that agent, whose saved bot, community and channel it keeps.
 */
export async function setUpAgent(
	post: SpritePost,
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
		if (!other || !strandsBot(known.get(unsaved.id ?? ''), unsaved)) await save(unsaved, true);
		options.onReplayed?.();
	}
	// Nothing is made for a name the Mac app would refuse.
	if (!isAgentName(request.name)) throw new Error('The Mac app doesn’t take that name for an agent.');
	let mainFolder = request.mainFolder;
	if (mainFolder === null) {
		try {
			mainFolder = await desktop.createFolder(request.name);
		} catch (error) {
			throw new SpriteSaveError(undefined, error, 'make the agent’s folder');
		}
	}
	let agent: SoloCrewAgent;
	try {
		agent = await record(
			{
				...(options.id === undefined ? {} : {id: options.id}),
				name: request.name,
				claudeConfig: request.claudeConfig,
				mainFolder,
				extraFolders: request.extraFolders,
				ownerId: request.ownerId,
				ownerName: request.ownerName,
				apiUrl: request.apiUrl,
				skipPermissions: request.skipPermissions,
			},
			false,
		);
	} catch (error) {
		// The Mac app takes back the folder made for an agent it then refused, if it just made it
		// and it is still empty.
		if (request.mainFolder === null) await desktop.removeFolder(request.name).catch(() => undefined);
		throw error;
	}
	return setUpBot(
		post,
		agent,
		// An agent never makes its community, and the Mac app refuses a key an agent doesn't have.
		({guildCreated: _made, ...result}) =>
			record({...result, id: agent.id, ownerId: request.ownerId, apiUrl: request.apiUrl}, true),
		{
			name: request.name,
			community: {kind: 'existing', guildId: request.guildId},
			channelName: request.name,
			ownOverwrite: true,
			addAgain: true,
		},
	);
}
