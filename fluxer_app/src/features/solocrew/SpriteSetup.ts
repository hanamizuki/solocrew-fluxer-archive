// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the half of the Steward's setup that needs the user's sign-in. It creates the bot, adds it
// to a community and gives it a channel, handing each result to the Mac app before the next call,
// so a setup that stops part way resumes where it stopped instead of making a second bot or channel.
// Once the bot exists the Sprite belongs to the account and server that made it: the Mac app
// refuses to hand it to another, and a result it couldn't save is kept with its owner.

import {Endpoints} from '@app/features/app/constants/Endpoints';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {APIErrorCodes} from '@fluxer/constants/src/ApiErrorCodes';
import {ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import type {
	SoloCrewDesktopAPI,
	SoloCrewSprite,
	SoloCrewSpriteUpdate,
	SoloCrewState,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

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

export type SpritePost = <T>(path: string, body: Record<string, unknown>) => Promise<T>;
export type SpriteSetupStep = 'bot' | 'community' | 'channel';

/**
 * The Mac app couldn't record something. When it was a server call's result, `update` holds it, with
 * the owner and server it belongs to, and retrying sends it again first.
 */
export class SpriteSaveError extends Error {
	readonly update: SoloCrewSpriteUpdate | undefined;

	constructor(update: SoloCrewSpriteUpdate | undefined, cause: unknown) {
		// Electron prefixes the main process's error with the channel it came through.
		const reason = (cause instanceof Error ? cause.message : String(cause)).replace(
			/^Error invoking remote method '[^']+': (Error: )?/,
			'',
		);
		super(`Could not save the Steward on this Mac: ${reason}.`, {cause});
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
 * The Claude config shown as chosen: the user's pick, else the recorded one, else the first
 * offered, the SoloCrew folder's own. Until a Steward is recorded, a pick that is no longer offered
 * (the SoloCrew folder changed, taking its own config with it) gives way to the first.
 */
export function chosenClaudeConfig(
	picked: string | null,
	state: Pick<SoloCrewState, 'claudeConfigs' | 'sprite'>,
): string | null {
	if (picked !== null && (state.sprite !== null || state.claudeConfigs.includes(picked))) return picked;
	return state.sprite?.claudeConfig ?? state.claudeConfigs[0] ?? null;
}

/** Whether a Sprite with a bot was made by another account, or on another server. */
export function belongsElsewhere(sprite: SoloCrewSprite | null, ownerId: string | null, apiUrl: string): boolean {
	if (sprite === null || (sprite.applicationId === null && sprite.botId === null)) return false;
	return sprite.ownerId !== ownerId || sprite.apiUrl !== apiUrl;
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

export async function setUpSprite(
	post: SpritePost,
	desktop: Pick<SoloCrewDesktopAPI, 'saveSprite'>,
	request: SpriteSetupRequest,
	options: {readonly unsaved?: SoloCrewSpriteUpdate; readonly onStep?: (step: SpriteSetupStep) => void} = {},
): Promise<SoloCrewSprite> {
	// `keep`: the update holds a server result, to send again if the Mac app can't record it now.
	const record = async (update: SoloCrewSpriteUpdate, keep: boolean): Promise<SoloCrewSprite> => {
		try {
			return requireSprite((await desktop.saveSprite(update)).sprite);
		} catch (error) {
			throw new SpriteSaveError(keep ? update : undefined, error);
		}
	};
	// A server result goes with its owner, so the Mac app never records it under another account.
	const save = (update: SoloCrewSpriteUpdate) =>
		record({...update, ownerId: request.ownerId, apiUrl: request.apiUrl}, true);
	if (options.unsaved !== undefined) await record(options.unsaved, true);
	let sprite = await record(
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
	let madeBot = false;
	if (sprite.applicationId === null || !sprite.hasToken) {
		madeBot = true;
		options.onStep?.('bot');
		const application = await post<{id: string; bot?: {id: string; token?: string}}>(Endpoints.OAUTH_APPLICATIONS, {
			name: request.name,
			redirect_uris: [],
		});
		if (application.bot?.token == null) throw new Error('The server did not return a bot token');
		sprite = await save({applicationId: application.id, botId: application.bot.id, token: application.bot.token});
	}
	const {community} = request;
	// Until the channel exists the user may pick another community. A new one is made once: a retry
	// reuses the one this setup made, but not a community the user picked before.
	const switching = community.kind === 'existing' ? community.guildId !== sprite.guildId : !sprite.guildCreated;
	if (sprite.guildId === null || (sprite.channelId === null && switching)) {
		options.onStep?.('community');
		const guildId =
			community.kind === 'existing'
				? community.guildId
				: (await post<{id: string}>(Endpoints.GUILDS, {name: community.name})).id;
		sprite = await save({guildId, guildCreated: community.kind === 'new'});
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
	if (sprite.channelId === null) {
		const {applicationId, guildId} = sprite;
		if (applicationId === null || guildId === null) throw new Error('The Steward has no bot or community yet');
		options.onStep?.('channel');
		await addBot(applicationId, guildId);
		const channel = await post<{id: string}>(Endpoints.GUILD_CHANNELS(guildId), {
			name: SPRITE_CHANNEL_NAME,
			type: ChannelTypes.GUILD_TEXT,
		});
		sprite = await save({channelId: channel.id});
	} else if (madeBot && sprite.applicationId !== null && sprite.guildId !== null) {
		// A new bot for a recorded channel, made because the token was lost, has to join the community too.
		options.onStep?.('channel');
		await addBot(sprite.applicationId, sprite.guildId);
	}
	return sprite;
}
