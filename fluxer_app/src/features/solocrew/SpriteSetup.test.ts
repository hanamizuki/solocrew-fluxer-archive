// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {newBots} from '@app/features/solocrew/NewBots';
import {
	AGENT_CHANNEL_ALLOW,
	AGENT_PERMISSIONS,
	agentEdit,
	agentNickname,
	belongsElsewhere,
	botUsername,
	canAddAgent,
	canEdit,
	chatModeChoices,
	chosenClaudeConfig,
	describeSetupError,
	editBotNames,
	fableIncluded,
	isSetUp,
	modelProblem,
	needsRestart,
	postWhile,
	SPRITE_PERMISSIONS,
	type SpritePatch,
	type SpritePost,
	type SpritePut,
	SpriteSaveError,
	type SpriteSetupRequest,
	saveAgentEdit,
	setUpBot,
	setUpSprite,
	shownUsername,
	spriteApiUrl,
	stewardChannelBody,
	typedUsername,
	UsernameRefused,
} from '@app/features/solocrew/SpriteSetup';
import {SetupState} from '@app/features/solocrew/SpriteSetupState';
import {Permissions} from '@fluxer/constants/src/ChannelConstants';
import {ThreadPermissionFlags} from '@fluxer/constants/src/ThreadPermissionUtils';
import {
	type SoloCrewAgent,
	type SoloCrewAgentUpdate,
	type SoloCrewSprite,
	type SoloCrewSpriteUpdate,
	type SoloCrewState,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const request: SpriteSetupRequest = {
	claudeConfig: '/Users/someone/.claude',
	name: 'Sprite',
	username: 'Sprite',
	ownerId: '100',
	ownerName: 'someone',
	apiUrl: 'https://chat.example.com/api/v10',
	community: {kind: 'new', name: 'SoloCrew'},
	skipPermissions: false,
};

// The bots to add (newBots) are the app's, shared by every test here: each starts without any.
beforeEach(() => {
	newBots.botsToAdd = [];
	newBots.botsToFinish = [];
	newBots.typedUsernames = {};
});

/** Records each update the way the Mac app merges it; the token only flips hasToken. */
function fakeDesktop(failOn?: (update: SoloCrewSpriteUpdate) => boolean) {
	let sprite: SoloCrewSprite | null = null;
	const saved: Array<SoloCrewSpriteUpdate> = [];
	let starts = 0;
	return {
		saved,
		get starts() {
			return starts;
		},
		start: async () => {
			starts += 1;
			return {
				state: 'running' as const,
				lastLines: null,
				attachCommand: 'tmux attach -t solocrew:sprite',
				problem: null,
				reason: null,
				runningWithoutAsking: false,
				loginCommand: null,
			};
		},
		get sprite() {
			return sprite;
		},
		saveSprite: async (update: SoloCrewSpriteUpdate): Promise<SoloCrewState> => {
			// The Mac app gets a copy, as IPC makes one; a MobX proxy can't be copied.
			structuredClone(update);
			if (failOn?.(update)) throw new Error('disk full');
			saved.push(update);
			const {token, ...fields} = update;
			const base: SoloCrewSprite = sprite ?? {
				name: 'Sprite',
				claudeConfig: fields.claudeConfig ?? '',
				applicationId: null,
				botId: null,
				guildId: null,
				guildCreated: false,
				channelId: null,
				ownerId: null,
				ownerName: null,
				apiUrl: null,
				skipPermissions: false,
				hasToken: false,
			};
			sprite = {...base, ...fields, hasToken: base.hasToken || token !== undefined};
			return {
				workspace: '/Users/someone/SoloCrew',
				claudeConfigs: [],
				sprite,
				agents: [],
				stewards: [],
				resident: null,
				claimed: [],
				git: {state: 'repository'},
				openAbHere: true,
			};
		},
	};
}

/** A refusal the fake server answers a request to `path` with. */
interface Refusal {
	readonly path: string;
	readonly status: number;
	readonly body: {readonly code: string; readonly message: string; readonly errors?: ReadonlyArray<unknown>};
}

/**
 * Answers like the API, recording each request, a PUT with the posts: shapes as in fluxer_api's
 * BotTestUtils. The bot's user ID isn't its application's, so an overwrite given the wrong one shows.
 * PATCHes, the bot's username, are kept apart from the other requests, and `log` has all in order;
 * `refuse` answers its path, posted or patched, with its refusal.
 */
function fakeServer(
	options: {
		botAlreadyInGuild?: boolean;
		failChannelOnce?: boolean;
		failConsent?: boolean;
		failPutOnce?: boolean;
		refuse?: Refusal;
	} = {},
) {
	const requests: Array<{path: string; body: Record<string, unknown>}> = [];
	const patches: Array<{path: string; body: Record<string, unknown>}> = [];
	const log: Array<string> = [];
	let failChannel = options.failChannelOnce ?? false;
	let failPut = options.failPutOnce ?? false;
	let guilds = 300;
	const put: SpritePut = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		requests.push({path, body});
		log.push(`PUT ${path}`);
		if (failPut) {
			failPut = false;
			throw new HttpError({method: 'PUT', path, status: 500});
		}
		return undefined as T;
	};
	const refuse = (method: 'POST' | 'PATCH', path: string) => {
		if (options.refuse?.path === path) {
			throw new HttpError({method, path, status: options.refuse.status, body: options.refuse.body});
		}
	};
	const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		requests.push({path, body});
		log.push(`POST ${path}`);
		refuse('POST', path);
		if (path === '/oauth2/applications') {
			return {id: '200', bot: {id: '201', token: 'MjAx.bot-token.for-tests-only'}} as T;
		}
		if (path === '/guilds') return {id: String(guilds++)} as T;
		if (path === '/oauth2/authorize/consent') {
			if (options.failConsent)
				throw new HttpError({method: 'POST', path, status: 403, body: {code: 'MISSING_PERMISSIONS'}});
			if (options.botAlreadyInGuild) {
				throw new HttpError({method: 'POST', path, status: 400, body: {code: 'BOT_ALREADY_IN_GUILD'}});
			}
			return {redirect_to: 'https://chat.example.com/oauth2/authorized'} as T;
		}
		if (path === '/guilds/300/channels' || path === '/guilds/301/channels') {
			if (failChannel) {
				failChannel = false;
				throw new HttpError({method: 'POST', path, status: 500});
			}
			return {id: '400'} as T;
		}
		throw new Error(`unexpected request ${path}`);
	};
	const patch: SpritePatch = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		patches.push({path, body});
		log.push(`PATCH ${path}`);
		refuse('PATCH', path);
		const bot = /^\/oauth2\/applications\/(\d+)\/bot$/.exec(path);
		if (bot !== null) return {id: bot[1], username: body.username} as T;
		throw new Error(`unexpected request ${path}`);
	};
	return {post, patch, put, calls: [post, patch, put] as const, requests, patches, log};
}

/** For a try that never lets a new bot into a channel: one that does fails the test. */
const noPut: SpritePut = async () => assert.fail('unexpected PUT');

describe('setUpSprite', () => {
	it('creates the bot, a community and its channel, with the API’s request shapes', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		const sprite = await setUpSprite(server.post, server.patch, server.put, desktop, request);
		assert.deepStrictEqual(server.requests, [
			{path: '/oauth2/applications', body: {name: 'Sprite', redirect_uris: [], username: 'Sprite'}},
			{path: '/guilds', body: {name: 'SoloCrew'}},
			{
				path: '/oauth2/authorize/consent',
				body: {client_id: '200', scope: 'bot', guild_id: '300', permissions: '117824'},
			},
			// Kept from the crew (its everyone role, the crew's ID, can't view it) but for its owner and its bot.
			{
				path: '/guilds/300/channels',
				body: {
					name: 'steward',
					type: 0,
					permission_overwrites: [
						{id: '300', type: 0, deny: '1024'},
						{id: '100', type: 1, allow: SPRITE_PERMISSIONS},
						{id: '201', type: 1, allow: AGENT_CHANNEL_ALLOW},
					],
				},
			},
		]);
		// And the username the form asked for, which the bot already has, once it is in its crew and before
		// its channel.
		assert.deepStrictEqual(server.patches, [{path: '/oauth2/applications/200/bot', body: {username: 'Sprite'}}]);
		assert.deepStrictEqual(server.log, [
			'POST /oauth2/applications',
			'POST /guilds',
			'POST /oauth2/authorize/consent',
			'PATCH /oauth2/applications/200/bot',
			'POST /guilds/300/channels',
		]);
		assert.partialDeepStrictEqual(sprite, {
			applicationId: '200',
			botId: '201',
			guildId: '300',
			channelId: '400',
			hasToken: true,
		});
		assert.deepStrictEqual(desktop.saved[1], {
			applicationId: '200',
			botId: '201',
			token: 'MjAx.bot-token.for-tests-only',
			ownerId: '100',
			apiUrl: 'https://chat.example.com/api/v10',
		});
		assert.partialDeepStrictEqual(desktop.saved[0], {ownerId: '100', ownerName: 'someone'});
		assert.partialDeepStrictEqual(desktop.saved[2], {guildId: '300', guildCreated: true});
	});

	it('uses an existing community without creating one', async () => {
		const server = fakeServer();
		await setUpSprite(server.post, server.patch, server.put, fakeDesktop(), {
			...request,
			community: {kind: 'existing', guildId: '300'},
		});
		assert.ok(!server.requests.some((entry) => entry.path === '/guilds'));
	});

	it('resumes after a failed channel without a second bot or community', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({failChannelOnce: true});
		await assert.rejects(setUpSprite(server.post, server.patch, server.put, desktop, request), HttpError);
		const retry = fakeServer({botAlreadyInGuild: true});
		const sprite = await setUpSprite(retry.post, retry.patch, retry.put, desktop, request);
		assert.deepStrictEqual(
			retry.requests.map((entry) => entry.path),
			['/oauth2/authorize/consent', '/guilds/300/channels'],
		);
		assert.strictEqual(sprite.channelId, '400');
	});

	it('moves to another existing community the user picks before the channel exists', async () => {
		const desktop = fakeDesktop();
		await assert.rejects(setUpSprite(...fakeServer({failChannelOnce: true}).calls, desktop, request));
		const retry = fakeServer();
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, {
			...request,
			community: {kind: 'existing', guildId: '301'},
		});
		assert.deepStrictEqual(
			retry.requests.map((entry) => entry.path),
			['/oauth2/authorize/consent', '/guilds/301/channels'],
		);
		assert.strictEqual(desktop.sprite?.guildId, '301');
	});

	it('makes a new community when the user switches to one after an existing one failed', async () => {
		const desktop = fakeDesktop();
		const existing = {...request, community: {kind: 'existing', guildId: '350'}} as const;
		await assert.rejects(setUpSprite(...fakeServer({failConsent: true}).calls, desktop, existing), HttpError);
		assert.partialDeepStrictEqual(desktop.sprite, {guildId: '350', guildCreated: false, channelId: null});
		const retry = fakeServer();
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, request);
		assert.deepStrictEqual(
			retry.requests.map((entry) => entry.path),
			['/guilds', '/oauth2/authorize/consent', '/guilds/300/channels'],
		);
		assert.partialDeepStrictEqual(desktop.sprite, {guildId: '300', guildCreated: true, channelId: '400'});
	});

	it('reuses the community it made when the user keeps a new one', async () => {
		const desktop = fakeDesktop();
		await assert.rejects(setUpSprite(...fakeServer({failChannelOnce: true}).calls, desktop, request));
		const retry = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, request);
		assert.ok(!retry.requests.some((entry) => entry.path === '/guilds'));
		assert.strictEqual(desktop.sprite?.guildId, '300');
	});

	it('keeps nothing when the first save fails, since no server result is at stake', async () => {
		const desktop = fakeDesktop((update) => update.claudeConfig !== undefined);
		const failure = await setUpSprite(...fakeServer().calls, desktop, request).catch((error: unknown) => error);
		assert.ok(failure instanceof SpriteSaveError);
		assert.strictEqual(failure.update, undefined);
	});

	it('hands back what the Mac app could not save, and saves it first on the retry', async () => {
		let failing = true;
		const desktop = fakeDesktop((update) => failing && update.token !== undefined);
		const server = fakeServer();
		const failure = await setUpSprite(server.post, server.patch, server.put, desktop, request).catch(
			(error: unknown) => error,
		);
		assert.ok(failure instanceof SpriteSaveError);
		assert.strictEqual(failure.message, 'Could not save the Steward on this Mac: disk full.');
		// Kept with the account and server it was made for, so the Mac app can refuse another's retry.
		assert.partialDeepStrictEqual(failure.update, {applicationId: '200', ownerId: '100'});
		failing = false;
		const retry = fakeServer();
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, request, {
			unsaved: (failure as SpriteSaveError).update,
		});
		assert.ok(!retry.requests.some((entry) => entry.path === '/oauth2/applications'));
		assert.partialDeepStrictEqual(desktop.sprite, {applicationId: '200', hasToken: true, channelId: '400'});
	});

	it('stops before the next request once the account changes, keeping what it got for the first owner', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		let signedIn = true;
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			const answer = await server.post<T>(path, body);
			signedIn = false; // The user switched accounts while this answer was on its way.
			return answer;
		};
		await assert.rejects(
			setUpSprite(
				postWhile(post, () => signedIn),
				postWhile(server.patch, () => signedIn),
				server.put,
				desktop,
				request,
			),
			/account or server changed/,
		);
		assert.deepStrictEqual(
			server.requests.map((entry) => entry.path),
			['/oauth2/applications'],
		);
		assert.partialDeepStrictEqual(desktop.sprite, {applicationId: '200', ownerId: '100', hasToken: true});
	});

	it('adds a bot made to replace a lost token to the community already recorded, and into its channel', async () => {
		const desktop = fakeDesktop();
		await desktop.saveSprite({
			claudeConfig: request.claudeConfig,
			applicationId: '199',
			botId: '199',
			guildId: '300',
			channelId: '400',
			ownerId: '100',
			apiUrl: request.apiUrl,
		});
		const server = fakeServer();
		await setUpSprite(server.post, server.patch, server.put, desktop, request);
		assert.deepStrictEqual(server.requests.slice(1), [
			{
				path: '/oauth2/authorize/consent',
				body: {client_id: '200', scope: 'bot', guild_id: '300', permissions: '117824'},
			},
			// The channel is kept from the crew: the new bot, not the lost 199, gets the bot's overwrite there.
			{path: '/channels/400/permissions/201', body: {type: 1, allow: AGENT_CHANNEL_ALLOW}},
		]);
		assert.partialDeepStrictEqual(desktop.sprite, {applicationId: '200', hasToken: true, channelId: '400'});
	});

	it('remembers a bot made to replace a lost token until a try adds it to the community and its channel', async () => {
		const desktop = fakeDesktop();
		await desktop.saveSprite({
			claudeConfig: request.claudeConfig,
			applicationId: '199',
			botId: '199',
			guildId: '300',
			channelId: '400',
			ownerId: '100',
			apiUrl: request.apiUrl,
		});
		await assert.rejects(setUpSprite(...fakeServer({failConsent: true}).calls, desktop, request), HttpError);
		// Saved with its new bot, it looks set up, but the bot isn't in the community yet.
		assert.partialDeepStrictEqual(desktop.sprite, {applicationId: '200', hasToken: true, channelId: '400'});
		assert.deepStrictEqual(newBots.botsToAdd, [THIS_MAC]);
		assert.strictEqual(isSetUp(desktop.sprite), false);
		// In the community now, but not let into its channel: still unfinished.
		const failing = fakeServer({failPutOnce: true});
		await assert.rejects(setUpSprite(failing.post, failing.patch, failing.put, desktop, request), HttpError);
		assert.deepStrictEqual(newBots.botsToAdd, [THIS_MAC]);
		assert.strictEqual(isSetUp(desktop.sprite), false);
		const retry = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, request);
		assert.deepStrictEqual(
			retry.requests.map(({path, body}) => `${path} ${body.client_id ?? body.allow}`),
			['/oauth2/authorize/consent 200', `/channels/400/permissions/201 ${AGENT_CHANNEL_ALLOW}`],
		);
		assert.deepStrictEqual(newBots.botsToAdd, []);
		assert.strictEqual(isSetUp(desktop.sprite), true);
	});

	it('only adds its bot to the community again once the Steward has its channel', async () => {
		const desktop = fakeDesktop();
		await setUpSprite(...fakeServer().calls, desktop, request);
		// A bot already there counts as added.
		const again = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(again.post, again.patch, again.put, desktop, request);
		assert.deepStrictEqual(
			again.requests.map(({path}) => path),
			['/oauth2/authorize/consent'],
		);
	});
});

describe('setUpBot', () => {
	it('adds the bot to its crew again on every try once its channel exists, for every caller', async () => {
		const recorded = {
			applicationId: '200',
			botId: '200',
			guildId: '300',
			channelId: '400',
			ownerId: '100',
			hasToken: true,
		};
		// This Mac's Steward or one on a device, whose bot is in its channel already; a direct agent; a forum agent.
		for (const kind of [{chatMode: null, put: noPut}, {chatMode: 'direct'}, {chatMode: 'forum'}] as const) {
			const server = fakeServer();
			const made = await setUpBot(server.post, server.patch, recorded, () => assert.fail('nothing to save'), {
				name: 'Sprite',
				username: 'Sprite',
				community: {kind: 'existing', guildId: '300'},
				channelName: 'steward',
				...kind,
			});
			assert.strictEqual(made, recorded);
			assert.deepStrictEqual(server.requests, [
				{
					path: '/oauth2/authorize/consent',
					body: {client_id: '200', scope: 'bot', guild_id: '300', permissions: SPRITE_PERMISSIONS},
				},
			]);
			assert.deepStrictEqual(server.patches, [{path: '/oauth2/applications/200/bot', body: {username: 'Sprite'}}]);
		}
	});

	const taken: Refusal = {
		path: '/oauth2/applications/200/bot',
		status: 400,
		body: {code: 'USERNAME_NOT_AVAILABLE', message: 'Taken.'},
	};

	it('gives the username before the channel, so a try that stops at a refused one is continued', async () => {
		const desktop = fakeDesktop();
		// The first try made the bot and added it to its crew, then stopped at the channel.
		await assert.rejects(setUpSprite(...fakeServer({failChannelOnce: true}).calls, desktop, request), HttpError);
		const retry = fakeServer({botAlreadyInGuild: true, refuse: taken});
		const typed = {...request, username: 'Sprite_2', usernameTyped: true};
		const failure = await setUpSprite(...retry.calls, desktop, typed).catch((error: unknown) => error);
		assert.ok(failure instanceof UsernameRefused);
		assert.strictEqual(failure.username, 'Sprite_2');
		assert.deepStrictEqual(retry.log, ['POST /oauth2/authorize/consent', 'PATCH /oauth2/applications/200/bot']);
		// Without its channel it isn't set up, so the Steward tab keeps its setup, which says why.
		assert.strictEqual(desktop.sprite?.channelId, null);
		assert.strictEqual(isSetUp(desktop.sprite), false);
	});

	it('remembers a bot made for a lost token until a try has also given it its username', async () => {
		const desktop = fakeDesktop();
		await desktop.saveSprite({
			claudeConfig: request.claudeConfig,
			applicationId: '199',
			botId: '199',
			guildId: '300',
			channelId: '400',
			ownerId: '100',
			apiUrl: request.apiUrl,
		});
		const failure = await setUpSprite(...fakeServer({refuse: taken}).calls, desktop, request).catch(
			(error: unknown) => error,
		);
		assert.ok(failure instanceof UsernameRefused);
		// In its crew without its username, it still isn't set up, so the next try continues it.
		assert.deepStrictEqual(newBots.botsToAdd, [THIS_MAC]);
		assert.strictEqual(isSetUp(desktop.sprite), false);
		const retry = fakeServer();
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, request);
		assert.deepStrictEqual(retry.log, [
			'POST /oauth2/authorize/consent',
			'PATCH /oauth2/applications/200/bot',
			'PUT /channels/400/permissions/201',
		]);
		assert.deepStrictEqual(newBots.botsToAdd, []);
		assert.strictEqual(isSetUp(desktop.sprite), true);
	});

	it('keeps a Steward whose channel was saved late unfinished until a try has given its bot its username', async () => {
		let failing = true;
		const desktop = fakeDesktop((update) => failing && update.channelId !== undefined);
		// The server made the channel, but the Mac app couldn't save it.
		const failure = await setUpSprite(...fakeServer().calls, desktop, request).catch((error: unknown) => error);
		assert.ok(failure instanceof SpriteSaveError);
		assert.partialDeepStrictEqual(failure.update, {channelId: '400'});
		failing = false;
		// The next try saves it first, then the server refuses the username typed before it.
		const typed = {...request, username: 'Sprite_2', usernameTyped: true};
		const retry = fakeServer({botAlreadyInGuild: true, refuse: taken});
		const refused = await setUpSprite(...retry.calls, desktop, typed, {unsaved: failure.update}).catch(
			(error: unknown) => error,
		);
		assert.ok(refused instanceof UsernameRefused);
		assert.strictEqual(refused.username, 'Sprite_2');
		assert.strictEqual(desktop.sprite?.channelId, '400');
		// No second channel, and with its channel saved it still isn't set up, so the tab keeps its setup.
		assert.deepStrictEqual(retry.log, ['POST /oauth2/authorize/consent', 'PATCH /oauth2/applications/200/bot']);
		assert.deepStrictEqual(newBots.botsToFinish, [THIS_MAC]);
		assert.strictEqual(isSetUp(desktop.sprite), false);
		const last = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(...last.calls, desktop, {...typed, username: 'Sprite_3'});
		assert.deepStrictEqual(last.log, ['POST /oauth2/authorize/consent', 'PATCH /oauth2/applications/200/bot']);
		assert.deepStrictEqual(last.patches[0]?.body, {username: 'Sprite_3'});
		assert.deepStrictEqual(newBots.botsToFinish, []);
		assert.strictEqual(isSetUp(desktop.sprite), true);
		assert.strictEqual(desktop.sprite?.channelId, '400');
	});

	it('keeps it unfinished too when the try that saves the late channel stops before the username', async () => {
		// The Mac app refuses each update carrying this field.
		let refused: keyof SoloCrewSpriteUpdate | null = 'channelId';
		const desktop = fakeDesktop((update) => refused !== null && update[refused] !== undefined);
		const failure = await setUpSprite(...fakeServer().calls, desktop, request).catch((error: unknown) => error);
		assert.ok(failure instanceof SpriteSaveError);
		// The next try saves the channel first, then the Mac app refuses the settings, before any request.
		refused = 'name';
		const retry = fakeServer({botAlreadyInGuild: true});
		const stopped = await setUpSprite(...retry.calls, desktop, request, {unsaved: failure.update}).catch(
			(error: unknown) => error,
		);
		assert.ok(stopped instanceof SpriteSaveError);
		assert.strictEqual(stopped.update, undefined);
		assert.deepStrictEqual(retry.log, []);
		assert.strictEqual(desktop.sprite?.channelId, '400');
		assert.deepStrictEqual(newBots.botsToFinish, [THIS_MAC]);
		assert.strictEqual(isSetUp(desktop.sprite), false);
		// With nothing kept, the next try only adds the bot again and gives its username: no second channel.
		refused = null;
		const last = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(...last.calls, desktop, request);
		assert.deepStrictEqual(last.log, ['POST /oauth2/authorize/consent', 'PATCH /oauth2/applications/200/bot']);
		assert.deepStrictEqual(newBots.botsToFinish, []);
		assert.strictEqual(isSetUp(desktop.sprite), true);
		assert.strictEqual(desktop.sprite?.channelId, '400');
	});

	it('keeps a username typed from before the bot is made until a try finishes the setup', async () => {
		const desktop = fakeDesktop();
		const typed = {...request, username: 'Sprite_2', usernameTyped: true};
		// What the app's storage keeps (newBots) as the server is asked to make the bot.
		let asMade: unknown = null;
		const failing = fakeServer({failChannelOnce: true});
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			if (path === '/oauth2/applications') asMade = newBots.typedUsernames;
			return failing.post<T>(path, body);
		};
		await assert.rejects(setUpSprite(post, failing.patch, failing.put, desktop, typed), HttpError);
		assert.deepStrictEqual(asMade, {[THIS_MAC]: 'Sprite_2'});
		// Stopped at the channel, it stays for the next try, maybe after a restart.
		assert.deepStrictEqual(newBots.typedUsernames, {[THIS_MAC]: 'Sprite_2'});
		// A try whose username wasn't typed, one that followed the name, lets it go, even one that stops.
		const untyped = fakeServer({botAlreadyInGuild: true, failChannelOnce: true});
		await assert.rejects(setUpSprite(...untyped.calls, desktop, request), HttpError);
		assert.deepStrictEqual(newBots.typedUsernames, {});
		// One typed again is kept again, until the try that finishes the setup lets it go.
		const last = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(...last.calls, desktop, {...typed, username: 'Sprite_3'});
		assert.deepStrictEqual(last.patches[0]?.body, {username: 'Sprite_3'});
		assert.strictEqual(isSetUp(desktop.sprite), true);
		assert.deepStrictEqual(newBots.typedUsernames, {});
	});

	it('shows the form after a restart the username typed for the Steward’s bot, which Try again sends', async () => {
		const desktop = fakeDesktop();
		const typed = {...request, username: 'Sprite_2', usernameTyped: true};
		await assert.rejects(setUpSprite(...fakeServer({failChannelOnce: true}).calls, desktop, typed), HttpError);
		// A restart forgets the window's last try (keptSprite), not what the app's storage kept (newBots).
		const held = typedUsername(null, null, desktop.sprite, request);
		assert.strictEqual(held, 'Sprite_2');
		assert.notStrictEqual(shownUsername(held, request.name), botUsername(request.name));
		const retry = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(...retry.calls, desktop, {
			...request,
			username: shownUsername(held, request.name),
			usernameTyped: held !== null,
		});
		assert.deepStrictEqual(retry.patches, [{path: '/oauth2/applications/200/bot', body: {username: 'Sprite_2'}}]);
		assert.deepStrictEqual(newBots.typedUsernames, {});
	});

	it('makes the bot with the username asked for, and gives it the one asked for then on a retry', async () => {
		const desktop = fakeDesktop();
		const failing = fakeServer({failChannelOnce: true});
		await assert.rejects(setUpSprite(failing.post, failing.patch, failing.put, desktop, request), HttpError);
		assert.deepStrictEqual(failing.requests[0], {
			path: '/oauth2/applications',
			body: {name: 'Sprite', redirect_uris: [], username: 'Sprite'},
		});
		// Given again once the bot is in its crew, before the channel that failed.
		assert.deepStrictEqual(failing.patches, [{path: '/oauth2/applications/200/bot', body: {username: 'Sprite'}}]);
		// Another username typed before Try again: the bot already made gets it.
		const retry = fakeServer({botAlreadyInGuild: true});
		await setUpSprite(retry.post, retry.patch, retry.put, desktop, {
			...request,
			username: 'Sprite_2',
			usernameTyped: true,
		});
		assert.ok(!retry.requests.some(({path}) => path === '/oauth2/applications'));
		assert.deepStrictEqual(retry.patches, [{path: '/oauth2/applications/200/bot', body: {username: 'Sprite_2'}}]);
	});

	it('takes the server refusing the username, as it makes the bot or sets the username, as the field’s to say', async () => {
		// Each with the server's reason, and whether the field names the name too.
		const refusals: ReadonlyArray<[Refusal, string, boolean]> = [
			[
				{path: '/oauth2/applications', status: 400, body: {code: 'USERNAME_NOT_AVAILABLE', message: 'Taken.'}},
				'Taken.',
				false,
			],
			// Blocked as the bot is made, it may be the application's name instead: the server answers both alike.
			[
				{path: '/oauth2/applications', status: 403, body: {code: 'CONTENT_BLOCKED', message: 'Blocked.'}},
				'Blocked.',
				true,
			],
			[
				{
					path: '/oauth2/applications/200/bot',
					status: 400,
					body: {
						code: 'INVALID_FORM_BODY',
						message: 'Input Validation Error',
						errors: [{path: 'username', code: 'USERNAME_CHANGED_TOO_MANY_TIMES', message: 'Too many changes.'}],
					},
				},
				'Too many changes.',
				false,
			],
			// Blocked once the bot is made, it is the username, not the application's name.
			[
				{path: '/oauth2/applications/200/bot', status: 403, body: {code: 'CONTENT_BLOCKED', message: 'Blocked.'}},
				'Blocked.',
				false,
			],
		];
		for (const [refuse, reason, nameToo] of refusals) {
			const desktop = fakeDesktop();
			const failure = await setUpSprite(...fakeServer({refuse}).calls, desktop, request).catch(
				(error: unknown) => error,
			);
			assert.ok(failure instanceof UsernameRefused, refuse.body.code);
			assert.deepStrictEqual([failure.username, failure.message, failure.nameToo], ['Sprite', reason, nameToo]);
			// Refused as it was made, there is no bot; refused after, it has no channel yet either.
			assert.strictEqual(desktop.sprite?.applicationId, refuse.path === '/oauth2/applications' ? null : '200');
			assert.strictEqual(desktop.sprite?.channelId, null);
		}
		// Anything else stops the setup as before: too many applications, say.
		const limit = {path: '/oauth2/applications', status: 400, body: {code: 'MAX_APPLICATIONS', message: 'Too many.'}};
		const failure = await setUpSprite(...fakeServer({refuse: limit}).calls, fakeDesktop(), request).catch(
			(error: unknown) => error,
		);
		assert.ok(failure instanceof HttpError);
	});
});

describe('spriteApiUrl', () => {
	it('adds the Discord API version the plugin speaks', () => {
		assert.strictEqual(spriteApiUrl('https://chat.example.com/api'), 'https://chat.example.com/api/v10');
		assert.strictEqual(spriteApiUrl('https://chat.example.com/api/'), 'https://chat.example.com/api/v10');
		assert.strictEqual(spriteApiUrl('https://api.example.com'), 'https://api.example.com/v10');
	});
});

describe('belongsElsewhere', () => {
	const sprite = {
		name: 'Sprite',
		claudeConfig: '/Users/someone/.claude',
		applicationId: '200',
		botId: '200',
		guildId: null,
		guildCreated: false,
		channelId: null,
		ownerId: '100',
		ownerName: 'someone',
		apiUrl: 'https://chat.example.com/api/v10',
		skipPermissions: false,
		hasToken: true,
	};

	it('tells another account or server apart once the bot exists', () => {
		assert.strictEqual(belongsElsewhere(sprite, '100', 'https://chat.example.com/api/v10'), false);
		assert.strictEqual(belongsElsewhere(sprite, '101', 'https://chat.example.com/api/v10'), true);
		assert.strictEqual(belongsElsewhere(sprite, '100', 'https://other.example.com/api/v10'), true);
		assert.strictEqual(belongsElsewhere({...sprite, applicationId: null, botId: null}, '101', 'x'), false);
		assert.strictEqual(belongsElsewhere(null, '101', 'x'), false);
	});

	it('tells another account’s agent apart from its first save', () => {
		const agent = {...sprite, id: 'agent-1', applicationId: null, botId: null};
		assert.strictEqual(belongsElsewhere(agent, '101', 'https://chat.example.com/api/v10'), true);
		assert.strictEqual(belongsElsewhere(agent, '100', 'https://chat.example.com/api/v10'), false);
	});
});

describe('chosenClaudeConfig', () => {
	const own = '/Users/someone/SoloCrew/harness/claude/steward';
	const moved = '/Users/someone/Work/harness/claude/steward';
	const home = '/Users/someone/.claude';
	const recorded: SoloCrewSprite = {
		name: 'Steward',
		claudeConfig: home,
		applicationId: null,
		botId: null,
		guildId: null,
		guildCreated: false,
		channelId: null,
		ownerId: '100',
		ownerName: 'someone',
		apiUrl: 'https://chat.example.com/api/v10',
		skipPermissions: false,
		hasToken: false,
	};

	it('starts on the recorded config, else the first offered, the SoloCrew folder’s own', () => {
		assert.strictEqual(chosenClaudeConfig(null, {claudeConfigs: [own, home], sprite: null}), own);
		assert.strictEqual(chosenClaudeConfig(null, {claudeConfigs: [own, home], sprite: recorded}), home);
		assert.strictEqual(chosenClaudeConfig(null, {claudeConfigs: [], sprite: null}), null);
	});

	it('keeps a pick that is still offered', () => {
		assert.strictEqual(chosenClaudeConfig(home, {claudeConfigs: [moved, home], sprite: null}), home);
	});

	it('moves a pick that is no longer offered to the recorded config, else to the new folder’s own', () => {
		assert.strictEqual(chosenClaudeConfig(own, {claudeConfigs: [moved, home], sprite: null}), moved);
		assert.strictEqual(chosenClaudeConfig(own, {claudeConfigs: [moved, home], sprite: recorded}), home);
	});
});

/** The Steward's setup as its settings page runs it. */
function runSprite(
	state: SetupState<SoloCrewSpriteUpdate>,
	post: SpritePost,
	desktop: ReturnType<typeof fakeDesktop>,
): Promise<boolean> {
	return state.run(
		(unsaved) => setUpSprite(post, fakeServer().patch, noPut, desktop, request, {unsaved}),
		desktop.start,
	);
}

describe('SetupState', () => {
	it('runs one setup at a time', async () => {
		const state = new SetupState<SoloCrewSpriteUpdate>();
		const desktop = fakeDesktop();
		const server = fakeServer();
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const slow: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			await gate;
			return server.post<T>(path, body);
		};
		const first = runSprite(state, slow, desktop);
		assert.strictEqual(state.running, true);
		assert.strictEqual(await runSprite(state, server.post, desktop), false);
		release();
		assert.strictEqual(await first, true);
		assert.strictEqual(state.running, false);
		assert.strictEqual(server.requests.filter((entry) => entry.path === '/oauth2/applications').length, 1);
		assert.strictEqual(desktop.starts, 1);
	});

	it('keeps what the Mac app could not save for the next try, whichever window starts it', async () => {
		const state = new SetupState<SoloCrewSpriteUpdate>();
		let failing = true;
		const desktop = fakeDesktop((update) => failing && update.token !== undefined);
		assert.strictEqual(await runSprite(state, fakeServer().post, desktop), false);
		assert.match(state.error ?? '', /Could not save the Steward on this Mac/);
		failing = false;
		const retry = fakeServer();
		assert.strictEqual(await runSprite(state, retry.post, desktop), true);
		assert.ok(!retry.requests.some((entry) => entry.path === '/oauth2/applications'));
		assert.strictEqual(state.error, null);
		assert.partialDeepStrictEqual(desktop.sprite, {applicationId: '200', hasToken: true, channelId: '400'});
	});
});

describe('canAddAgent', () => {
	it('needs Create Public Threads and Send Messages in Threads besides the bot’s permissions', () => {
		const {CREATE_PUBLIC_THREADS, SEND_MESSAGES_IN_THREADS} = ThreadPermissionFlags;
		const rest =
			Permissions.MANAGE_GUILD |
			BigInt(SPRITE_PERMISSIONS) |
			Permissions.MANAGE_CHANNELS |
			Permissions.MANAGE_ROLES |
			Permissions.MANAGE_NICKNAMES;
		assert.strictEqual(canAddAgent(rest | SEND_MESSAGES_IN_THREADS), false, 'without Create Public Threads');
		assert.strictEqual(canAddAgent(rest | CREATE_PUBLIC_THREADS), false, 'without Send Messages in Threads');
		assert.strictEqual(canAddAgent(rest | CREATE_PUBLIC_THREADS | SEND_MESSAGES_IN_THREADS), true);
		assert.strictEqual(canAddAgent(Permissions.ADMINISTRATOR), true, 'Administrator implies both');
	});

	it('asks for all a Steward’s channel takes: the server refuses an overwrite allowing what its maker lacks', () => {
		// The least it accepts without Administrator.
		const least = AGENT_PERMISSIONS.reduce((all, permission) => all | permission, 0n);
		assert.strictEqual(canAddAgent(least), true);
		const {permission_overwrites: overwrites} = stewardChannelBody('steward', '300', '100', '201') as {
			permission_overwrites: Array<{allow?: string}>;
		};
		for (const {allow = '0'} of overwrites) assert.strictEqual(BigInt(allow) & ~least, 0n, allow);
	});
});

describe('fableIncluded', () => {
	it('counts Fable toward the plan only on Max and Ultra', () => {
		for (const plan of ['max', 'ultra']) assert.strictEqual(fableIncluded(plan), true, plan);
		// Pro bills it as extra usage; a Team or Enterprise seat may, and the check can't tell which.
		for (const plan of ['pro', 'team', 'enterprise', null])
			assert.strictEqual(fableIncluded(plan), false, String(plan));
	});
});

describe('modelProblem', () => {
	it('refuses Fable on a plan that doesn’t include it, and nothing else', () => {
		assert.strictEqual(modelProblem('fable', 'pro'), 'fable-not-included');
		assert.strictEqual(modelProblem('fable', null), 'fable-not-included', 'a plan not known yet');
		assert.strictEqual(modelProblem('fable', 'max'), null);
		for (const model of [null, 'opus', 'sonnet', 'haiku'] as const) assert.strictEqual(modelProblem(model, null), null);
	});
});

describe('chatModeChoices', () => {
	it('offers every mode until a channel is made, then only the modes of its kind', () => {
		assert.deepStrictEqual(chatModeChoices(undefined), ['direct', 'thread', 'forum'], 'a new agent');
		assert.deepStrictEqual(chatModeChoices({channelId: null, chatMode: 'forum'}), ['direct', 'thread', 'forum']);
		for (const chatMode of ['direct', 'thread'] as const) {
			assert.deepStrictEqual(chatModeChoices({channelId: '400', chatMode}), ['direct', 'thread'], chatMode);
		}
		assert.deepStrictEqual(chatModeChoices({channelId: '400', chatMode: 'forum'}), ['forum']);
	});
});

/** A set-up agent of account 100 on chat.example.com, in a text channel. */
const writer: SoloCrewAgent = {
	id: 'agent-1',
	name: 'Writer',
	harness: 'claude',
	maxSessions: null,
	claudeConfig: '/Users/someone/.claude',
	mainFolder: '/Users/someone/SoloCrew/workspace/Writer',
	extraFolders: ['/Users/someone/Notes'],
	device: 'local',
	chatMode: 'direct',
	provider: null,
	model: null,
	effort: 'max',
	applicationId: '200',
	botId: '200',
	guildId: '300',
	channelId: '400',
	ownerId: '100',
	ownerName: 'someone',
	apiUrl: 'https://chat.example.com/api/v10',
	skipPermissions: false,
	hasToken: true,
};

describe('canEdit', () => {
	it('only for this account’s set-up agents on this server', () => {
		const account = {ownerId: '100', apiUrl: 'https://chat.example.com/api/v10'};
		assert.strictEqual(canEdit(writer, account), true);
		assert.strictEqual(canEdit(writer, {...account, ownerId: '101'}), false, 'another account’s');
		assert.strictEqual(canEdit(writer, {...account, apiUrl: 'https://other.example.com/api/v10'}), false, 'elsewhere');
		assert.strictEqual(canEdit(writer, {...account, ownerId: null}), false, 'signed out');
		assert.strictEqual(canEdit({...writer, channelId: null}, account), false, 'unfinished: no channel');
		assert.strictEqual(canEdit({...writer, hasToken: false}, account), false, 'unfinished: no token');
		newBots.mark(writer.id, true);
		assert.strictEqual(canEdit(writer, account), false, 'unfinished: its new bot isn’t in its crew yet');
	});
});

describe('agentEdit', () => {
	it('sends the ID and every editable field, never the crew, name, bot or channel', () => {
		// The form's settings start as the agent itself, so its other fields must stay behind.
		const settings = {
			...writer,
			claudeConfig: '/Users/someone/work',
			chatMode: 'thread' as const,
			model: 'opus' as const,
		};
		assert.deepStrictEqual(agentEdit(writer, settings), {
			id: 'agent-1',
			claudeConfig: '/Users/someone/work',
			mainFolder: '/Users/someone/SoloCrew/workspace/Writer',
			extraFolders: ['/Users/someone/Notes'],
			chatMode: 'thread',
			model: 'opus',
			effort: 'max',
		});
		// No config chosen keeps the agent's own.
		assert.strictEqual(agentEdit(writer, {...writer, claudeConfig: null}).claudeConfig, '/Users/someone/.claude');
	});

	it('sends the permission choice only when it changed, so one the status saves meanwhile stays', () => {
		assert.strictEqual('skipPermissions' in agentEdit(writer, writer), false);
		assert.strictEqual(agentEdit(writer, {...writer, skipPermissions: true}).skipPermissions, true);
	});
});

describe('needsRestart', () => {
	it('is false for an unchanged save and true for each editable field but the permission choice', () => {
		assert.strictEqual(needsRestart(writer, {...writer}), false);
		assert.strictEqual(
			needsRestart(writer, {...writer, extraFolders: [...writer.extraFolders]}),
			false,
			'same folders',
		);
		const changes: ReadonlyArray<Partial<SoloCrewAgent>> = [
			{claudeConfig: '/Users/someone/work'},
			{mainFolder: '/Users/someone/SoloCrew/workspace/Other'},
			{extraFolders: []},
			{extraFolders: ['/Users/someone/Notes', '/Users/someone/Docs']},
			{chatMode: 'thread'},
			{provider: 'lmstudio'},
			{model: 'sonnet'},
			{effort: 'high'},
		];
		for (const change of changes)
			assert.strictEqual(needsRestart(writer, {...writer, ...change}), true, JSON.stringify(change));
		// What the window doesn't start with, such as the owner's tag, takes no restart.
		assert.strictEqual(needsRestart(writer, {...writer, ownerName: 'renamed'}), false);
		// The permission choice has its own note, from what the running window was started with.
		assert.strictEqual(needsRestart(writer, {...writer, skipPermissions: true}), false);
	});
});

describe('saveAgentEdit', () => {
	/** Records the Mac app's folder and save calls; `refuse` makes the save fail. */
	function editDesktop(refuse = false) {
		const calls: Array<string> = [];
		const saved: Array<SoloCrewAgentUpdate> = [];
		return {
			calls,
			saved,
			createFolder: async (name: string) => {
				calls.push(`create ${name}`);
				return `/Users/someone/SoloCrew/workspace/${name}`;
			},
			removeFolder: async (name: string) => {
				calls.push(`remove ${name}`);
			},
			saveAgent: async (update: SoloCrewAgentUpdate): Promise<SoloCrewAgent> => {
				calls.push('save');
				if (refuse) throw new Error('An extra folder isn’t there');
				saved.push(update);
				return {...writer, ...update} as SoloCrewAgent;
			},
		};
	}

	it('makes the new folder named after the agent before the save, and none for a chosen folder', async () => {
		const desktop = editDesktop();
		const saved = await saveAgentEdit(desktop, writer, {...writer, mainFolder: null, effort: 'high'});
		assert.deepStrictEqual(desktop.calls, ['create Writer', 'save']);
		assert.strictEqual(desktop.saved[0]?.mainFolder, '/Users/someone/SoloCrew/workspace/Writer');
		assert.strictEqual(saved.effort, 'high');
		const chosen = editDesktop();
		await saveAgentEdit(chosen, writer, writer);
		assert.deepStrictEqual(chosen.calls, ['save']);
	});

	it('makes a typed folder before the save and takes it back when the Mac app refuses it', async () => {
		const desktop = editDesktop();
		await saveAgentEdit(desktop, writer, {...writer, mainFolder: {typed: 'nana/slides'}});
		assert.deepStrictEqual(desktop.calls, ['create nana/slides', 'save']);
		assert.strictEqual(desktop.saved[0]?.mainFolder, '/Users/someone/SoloCrew/workspace/nana/slides');
		const refusing = editDesktop(true);
		await assert.rejects(saveAgentEdit(refusing, writer, {...writer, mainFolder: {typed: 'nana/slides'}}));
		assert.deepStrictEqual(refusing.calls, ['create nana/slides', 'save', 'remove nana/slides']);
	});

	it('takes the new folder back when the Mac app refuses the save, and keeps the refusal', async () => {
		const desktop = editDesktop(true);
		await assert.rejects(saveAgentEdit(desktop, writer, {...writer, mainFolder: null}), /An extra folder isn’t there/);
		assert.deepStrictEqual(desktop.calls, ['create Writer', 'save', 'remove Writer']);
		const chosen = editDesktop(true);
		await assert.rejects(saveAgentEdit(chosen, writer, writer));
		assert.deepStrictEqual(chosen.calls, ['save'], 'a folder it didn’t make stays');
	});
});

describe('editBotNames', () => {
	/** Records each PATCH; `refuse` makes the calls to paths ending with it fail as the server says. */
	function namesServer(refuse?: string) {
		const patches: Array<{path: string; body: Record<string, unknown>}> = [];
		const patch: SpritePatch = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			patches.push({path, body});
			if (refuse !== undefined && path.endsWith(refuse)) {
				throw new HttpError({
					method: 'PATCH',
					path,
					status: 400,
					body: {
						code: 'INVALID_FORM_BODY',
						message: 'Input Validation Error',
						errors: [{path: 'username', code: 'USERNAME_CHANGED_TOO_MANY_TIMES', message: 'Too many changes.'}],
					},
				});
			}
			return (path.endsWith('/bot') ? {id: '200', username: body.username} : {nick: body.nick}) as T;
		};
		return {patch, patches};
	}
	const named = {username: 'Writer', nick: 'Writer'};

	it('sends nothing when the username is the bot’s and the crew shows the agent’s name', async () => {
		const server = namesServer();
		const result = await editBotNames(server.patch, writer, named, 'Writer');
		assert.deepStrictEqual(server.patches, []);
		assert.deepStrictEqual(result, {names: named, problems: {username: null, nickname: null}});
	});

	it('sends a username only when it changed, then the nickname, whose member update takes it to the crew', async () => {
		const server = namesServer();
		const result = await editBotNames(server.patch, writer, named, 'Writer_Bot');
		assert.deepStrictEqual(server.patches, [
			{path: '/oauth2/applications/200/bot', body: {username: 'Writer_Bot'}},
			{path: '/guilds/300/members/200', body: {nick: 'Writer'}},
		]);
		assert.deepStrictEqual(result.names, {username: 'Writer_Bot', nick: 'Writer'});
		const refused = namesServer('/bot');
		await editBotNames(refused.patch, writer, named, 'Writer_Bot');
		assert.strictEqual(refused.patches.length, 1, 'a refused username sends no nickname the crew shows already');
	});

	it('gives an agent set up before nicknames the agent’s name in its crew', async () => {
		for (const nick of [null, 'Someone else']) {
			const server = namesServer();
			const result = await editBotNames(server.patch, writer, {username: 'Writer', nick}, 'Writer');
			assert.deepStrictEqual(server.patches, [{path: '/guilds/300/members/200', body: {nick: 'Writer'}}]);
			assert.deepStrictEqual(result.names, named);
		}
	});

	it('sends the nickname once the username is settled, as its member update carries the bot’s user', async () => {
		const order: Array<string> = [];
		const patch: SpritePatch = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			order.push(`start ${path}`);
			await new Promise((resolve) => setTimeout(resolve, 1));
			order.push(`end ${path}`);
			return (path.endsWith('/bot') ? {id: '200', username: body.username} : {nick: body.nick}) as T;
		};
		await editBotNames(patch, writer, {username: 'Writer', nick: null}, 'Writer_Bot');
		assert.deepStrictEqual(order, [
			'start /oauth2/applications/200/bot',
			'end /oauth2/applications/200/bot',
			'start /guilds/300/members/200',
			'end /guilds/300/members/200',
		]);
	});

	// It resolves whatever fails, so the form's local save, which comes next, always runs.
	it('returns why a call failed without stopping the other', async () => {
		const server = namesServer('/bot');
		const result = await editBotNames(server.patch, writer, {username: 'Writer', nick: null}, 'Writer_Bot');
		assert.deepStrictEqual(result, {
			names: {username: 'Writer', nick: 'Writer'},
			problems: {username: {tried: 'Writer_Bot', reason: 'Too many changes.'}, nickname: null},
		});
		assert.strictEqual(server.patches.length, 2, 'the nickname is still sent');
		const nickname = await editBotNames(namesServer('/members/200').patch, writer, {...named, nick: null}, 'Writer');
		assert.deepStrictEqual(nickname.problems, {username: null, nickname: 'Too many changes.'});
	});
});

describe('describeSetupError', () => {
	it('says the reasons the server gives for the fields it refused, once each, else its message', () => {
		const refused = (body: unknown) =>
			new HttpError({method: 'PATCH', path: '/oauth2/applications/200/bot', status: 400, body});
		assert.strictEqual(
			describeSetupError(
				refused({
					code: 'INVALID_FORM_BODY',
					message: 'Input Validation Error',
					errors: [
						{path: 'username', message: 'Too long.'},
						{path: 'username', message: 'Taken.'},
						{path: 'username', message: 'Too long.'},
					],
				}),
			),
			'Too long. Taken.',
		);
		assert.strictEqual(
			describeSetupError(refused({code: 'MISSING_PERMISSIONS', message: 'Missing Permissions'})),
			'Missing Permissions',
		);
		assert.strictEqual(describeSetupError(refused(null)), '[400] PATCH /oauth2/applications/200/bot');
		assert.strictEqual(describeSetupError(new Error('disk full')), 'disk full');
	});
});

describe('botUsername', () => {
	it('takes the name, with spaces, - and . as _, only when that passes the username rule as it is', () => {
		const names: ReadonlyArray<[string, string | null]> = [
			['Scout', 'Scout'],
			['my agent-1', 'my_agent_1'],
			['mini-steward', 'mini_steward'],
			['v1.2 helper', 'v1_2_helper'],
			// Nothing is transliterated, dropped or cut.
			['簡報師', null],
			['Café', null],
			['Sam’s Mac-steward', null],
			['🎨 painter', null],
			['a'.repeat(33), null],
			// Nor is a word the server refuses taken out.
			['everyone', null],
			['fluxer helper', null],
		];
		for (const [name, username] of names) assert.strictEqual(botUsername(name), username, name);
	});
});

describe('shownUsername', () => {
	it('shows a username typed, even an empty one, else the one the name gives, else nothing', () => {
		assert.strictEqual(shownUsername('Scout_Bot', 'Scout'), 'Scout_Bot');
		assert.strictEqual(shownUsername('', 'Scout'), '');
		assert.strictEqual(shownUsername(null, 'my agent-1'), 'my_agent_1');
		assert.strictEqual(shownUsername(null, '簡報師'), '');
	});
});

describe('typedUsername', () => {
	const account = {ownerId: '100', apiUrl: request.apiUrl};
	// This Mac's Steward whose bot is made, short of its channel.
	const unfinished: SoloCrewSprite = {
		name: 'Scout',
		claudeConfig: request.claudeConfig,
		applicationId: '200',
		botId: '201',
		guildId: '300',
		guildCreated: true,
		channelId: null,
		ownerId: '100',
		ownerName: 'someone',
		apiUrl: request.apiUrl,
		skipPermissions: false,
		hasToken: true,
	};
	const kept = {username: 'Tried_Bot', usernameTyped: true};
	/** What the field shows for a Steward called Scout, whose name gives Scout. */
	const shown = (...sources: Parameters<typeof typedUsername>) => shownUsername(typedUsername(...sources), 'Scout');

	it('holds what was typed here, else the window’s try typed there, else the one kept for the record continued', () => {
		newBots.keepUsername(THIS_MAC, 'Kept_Bot');
		assert.strictEqual(shown('Typed_Bot', kept, unfinished, account), 'Typed_Bot');
		assert.strictEqual(shown('', kept, unfinished, account), '', 'even an empty one');
		assert.strictEqual(shown(null, kept, unfinished, account), 'Tried_Bot');
		assert.strictEqual(shown(null, {...kept, usernameTyped: false}, unfinished, account), 'Kept_Bot');
		assert.strictEqual(shown(null, null, unfinished, account), 'Kept_Bot');
		// Else the name's, which isn't typed, else nothing.
		newBots.keepUsername(THIS_MAC, null);
		assert.strictEqual(typedUsername(null, null, unfinished, account), null);
		assert.strictEqual(shown(null, null, unfinished, account), 'Scout');
		assert.strictEqual(shownUsername(typedUsername(null, null, unfinished, account), '簡報師'), '');
		// An agent's, or a Steward on a device's, is kept by its ID.
		newBots.keepUsername(writer.id, 'Writer_Bot');
		assert.strictEqual(typedUsername(null, null, {...writer, channelId: null}, account), 'Writer_Bot');
	});

	it('takes none kept for a set-up record, or one of another account’s or server’s', () => {
		newBots.keepUsername(THIS_MAC, 'Kept_Bot');
		newBots.keepUsername(writer.id, 'Writer_Bot');
		type Sources = Parameters<typeof typedUsername>;
		const others: ReadonlyArray<[Sources[2], Sources[3], string]> = [
			[{...unfinished, channelId: '400'}, account, 'set up'],
			[writer, account, 'a set-up agent'],
			[{...unfinished, ownerId: '101'}, account, 'another account’s'],
			[{...unfinished, apiUrl: 'https://other.example.com/api/v10'}, account, 'on another server'],
			[unfinished, {...account, ownerId: null}, 'signed out'],
			[undefined, account, 'a new one'],
		];
		for (const [record, signedIn, why] of others) {
			assert.strictEqual(typedUsername(null, null, record, signedIn), null, why);
			assert.strictEqual(shown(null, null, record, signedIn), 'Scout', why);
		}
		// One whose channel exists counts as unfinished again while a try has yet to finish it (newBots).
		newBots.markToFinish(THIS_MAC, true);
		assert.strictEqual(typedUsername(null, null, {...unfinished, channelId: '400'}, account), 'Kept_Bot');
	});
});

describe('agentNickname', () => {
	it('cuts the name to the server’s 32 characters without splitting one', () => {
		assert.strictEqual(agentNickname('簡報師'), '簡報師');
		assert.strictEqual(agentNickname('A forty character name for one agent ok'.padEnd(40, '.')).length, 32);
		assert.strictEqual(agentNickname(`${'a'.repeat(31)}🎨 and more`), 'a'.repeat(31));
		assert.strictEqual(agentNickname(`${'a'.repeat(31)} more`), 'a'.repeat(31), 'no space left at the end');
		// The server strips U+202E from a nickname before it counts it.
		assert.strictEqual(agentNickname(`${'\u202E'.repeat(32)}Agent`), 'Agent');
	});
});
