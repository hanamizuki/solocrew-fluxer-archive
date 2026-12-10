// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {failureCode} from '@app/features/platform/utils/ResponseInspection';
import {type CrewJoinRequest, CrewJoinState, CrewJoinStopped, joinCrew} from '@app/features/solocrew/AgentClaims';
import {newBots} from '@app/features/solocrew/NewBots';
import {soloCrewDesktop} from '@app/features/solocrew/SoloCrewDesktop';
import {
	AGENT_CHANNEL_ALLOW,
	AGENT_PERMISSIONS,
	AGENT_THREAD_PERMISSIONS,
	type AgentSettings,
	type AgentSetupRequest,
	agentChannelBody,
	agentMainFolder,
	botUsername,
	canAddAgent,
	canMakeFolder,
	deviceChoices,
	folderSearch,
	isAgentName,
	isChannelName,
	NEW_AGENT_SETTINGS,
	postWhile,
	SPRITE_PERMISSIONS,
	type SpritePatch,
	type SpritePost,
	SpriteSaveError,
	setUpAgent,
	shownUsername,
	strandsBot,
	switchSettings,
	typedFolder,
	typedFolderOptions,
	typedUsername,
	UsernameRefused,
} from '@app/features/solocrew/SpriteSetup';
import {AgentSetupState} from '@app/features/solocrew/SpriteSetupState';
import {APIErrorCodes} from '@fluxer/constants/src/ApiErrorCodes';
import {Permissions} from '@fluxer/constants/src/ChannelConstants';
import {ThreadPermissionFlags} from '@fluxer/constants/src/ThreadPermissionUtils';
import {
	isFolderPath,
	type SoloCrewAgent,
	type SoloCrewAgentUpdate,
	type SoloCrewClaimedAgent,
	type SoloCrewClaimUpdate,
	type SoloCrewCrewJoin,
	type SoloCrewDesktopAPI,
	type SoloCrewDeviceRecord,
	type SoloCrewState,
	type SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const WORKSPACE = '/Users/someone/SoloCrew/workspace';
// What the Mac app accepts in an agent update; any other key, or one set to undefined, fails it.
const AGENT_UPDATE_KEYS: Readonly<Record<keyof SoloCrewAgentUpdate, true>> = {
	id: true,
	name: true,
	claudeConfig: true,
	mainFolder: true,
	extraFolders: true,
	applicationId: true,
	botId: true,
	token: true,
	guildId: true,
	channelId: true,
	ownerId: true,
	ownerName: true,
	apiUrl: true,
	skipPermissions: true,
	chatMode: true,
	provider: true,
	model: true,
	effort: true,
	device: true,
	harness: true,
	maxSessions: true,
};
const API_URL = 'https://chat.example.com/api/v10';
const USERNAME_REFUSAL = 'You’ve changed your username too many times. Try again in 42 minutes.';
const NICKNAME_REFUSAL = 'This content was blocked by safety systems.';

const request: AgentSetupRequest = {
	name: 'Writer',
	username: 'Writer',
	claudeConfig: '/Users/someone/.claude',
	mainFolder: null,
	extraFolders: ['/Users/someone/Notes'],
	guildId: '300',
	ownerId: '100',
	ownerName: 'someone',
	apiUrl: API_URL,
	skipPermissions: true,
	device: 'local',
	chatMode: 'direct',
	model: null,
	effort: 'max',
	harness: 'claude',
	maxSessions: null,
};

// The bots to add (newBots) are the app's, shared by every test here, whose fakes reuse IDs: each starts
// without any.
beforeEach(() => {
	newBots.botsToAdd = [];
	newBots.botsToFinish = [];
	newBots.typedUsernames = {};
});

/**
 * Records agents the way the Mac app merges them: a token only flips hasToken, and an unknown key, an
 * unknown ID, another agent's name, or another owner or server for a recorded bot is refused.
 */
function fakeDesktop(
	options: {
		failSave?: (update: SoloCrewAgentUpdate) => boolean;
		failStart?: () => boolean;
		failStop?: () => boolean;
	} = {},
) {
	const agents = new Map<string, SoloCrewAgent>();
	const saved: Array<SoloCrewAgentUpdate> = [];
	const started: Array<string> = [];
	const created: Array<string> = [];
	const removed: Array<string> = [];
	// Windows the fake has started and not stopped: the Mac app won't give their agents another bot.
	const running = new Set<string>();
	let ids = 0;
	const desktop = {
		agents,
		saved,
		started,
		created,
		removed,
		running,
		state: async (): Promise<SoloCrewState> => ({
			workspace: '/Users/someone/SoloCrew',
			claudeConfigs: [],
			sprite: null,
			agents: [...agents.values()],
			stewards: [],
			resident: null,
			claimed: [],
			git: {state: 'repository'},
			openAbHere: true,
		}),
		// A device's folder is noted with its ID; this Mac's by its name alone.
		createFolder: async (name: string, device?: string): Promise<string> => {
			created.push(device === undefined || device === 'local' ? name : `${device}:${name}`);
			return `${WORKSPACE}/${name}`;
		},
		removeFolder: async (name: string, device?: string): Promise<void> => {
			removed.push(device === undefined || device === 'local' ? name : `${device}:${name}`);
		},
		saveAgent: async (update: SoloCrewAgentUpdate): Promise<SoloCrewAgent> => {
			// The Mac app gets a copy, as IPC makes one; a MobX proxy can't be copied.
			structuredClone(update);
			for (const [key, value] of Object.entries(update)) {
				if (!Object.hasOwn(AGENT_UPDATE_KEYS, key) || value === undefined) throw new Error('Invalid agent update');
			}
			if (options.failSave?.(update)) throw new Error('disk full');
			const {id = `agent-${++ids}`, token, ...fields} = update;
			const current = agents.get(id);
			if (update.id !== undefined && current === undefined) throw new Error('Unknown agent');
			const hasBot = current !== undefined && (current.applicationId !== null || current.botId !== null);
			const otherOwner =
				(update.ownerId !== undefined && update.ownerId !== current?.ownerId) ||
				(update.apiUrl !== undefined && update.apiUrl !== current?.apiUrl);
			if (hasBot && otherOwner) throw new Error('This agent was set up by another account or on another server');
			const name = fields.name ?? current?.name;
			if ([...agents.values()].some((other) => other.id !== id && other.name === name)) {
				throw new Error('Another agent, or the Steward’s window, already has that name');
			}
			// A channel is a text channel or a forum for good, as the Mac app holds it.
			const forum = (mode: string | undefined) => mode === 'forum';
			const keepsChannel = current?.channelId != null && (fields.channelId ?? current.channelId) === current.channelId;
			if (keepsChannel && forum(current?.chatMode) !== forum(fields.chatMode ?? current?.chatMode)) {
				throw new Error('Switching to or from Forum needs a new channel');
			}
			const newBot =
				current?.applicationId != null &&
				fields.applicationId !== undefined &&
				fields.applicationId !== current.applicationId;
			if (newBot && running.has(id)) throw new Error('Stop the agent before giving it another bot');
			saved.push(update);
			const base: SoloCrewAgent = current ?? {
				id,
				name: '',
				harness: 'claude',
				maxSessions: null,
				claudeConfig: '',
				mainFolder: '',
				extraFolders: [],
				device: 'local',
				chatMode: 'direct',
				provider: null,
				model: null,
				effort: 'max',
				applicationId: null,
				botId: null,
				guildId: null,
				channelId: null,
				ownerId: null,
				ownerName: null,
				apiUrl: null,
				skipPermissions: false,
				hasToken: false,
			};
			const agent: SoloCrewAgent = {...base, ...fields, id, hasToken: base.hasToken || token !== undefined};
			agents.set(id, agent);
			return agent;
		},
		startAgent: async (id: string): Promise<SoloCrewStatus> => {
			if (options.failStart?.()) throw new Error('Unknown agent');
			started.push(id);
			running.add(id);
			return {
				state: 'running',
				lastLines: null,
				attachCommand: 'tmux attach -t solocrew:@1',
				problem: null,
				reason: null,
				runningWithoutAsking: true,
				loginCommand: null,
			};
		},
		stopAgent: async (id: string): Promise<SoloCrewStatus> => {
			if (options.failStop?.()) throw new Error('tmux failed');
			running.delete(id);
			return {
				state: 'stopped',
				lastLines: null,
				attachCommand: 'tmux attach -t solocrew:',
				problem: null,
				reason: null,
				runningWithoutAsking: null,
				loginCommand: null,
			};
		},
	};
	return desktop;
}

/**
 * Answers like the API and remembers what it made: a bot already in a community can't be added
 * again, and only a bot in it has a nickname there. `failOnce` fails the first request to that path;
 * `refuseNick` blocks every nickname, as the server's blocklist would.
 * PATCHes, the bot's username and its crew nickname, are kept apart from the other requests.
 */
function fakeServer(options: {failOnce?: string; refuseUsername?: string; refuseNick?: boolean} = {}) {
	const requests: Array<{path: string; body: Record<string, unknown>}> = [];
	const patches: Array<{path: string; body: Record<string, unknown>}> = [];
	const members = new Set<string>();
	let failing = options.failOnce;
	let bots = 0;
	let channels = 0;
	const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		requests.push({path, body});
		if (path === failing) {
			failing = undefined;
			throw new HttpError({method: 'POST', path, status: 500});
		}
		if (path === '/oauth2/applications') {
			const id = String(200 + bots++);
			return {id, bot: {id, token: `${id}.bot-token.for-tests-only`}} as T;
		}
		if (path === '/oauth2/authorize/consent') {
			const member = `${body.client_id}@${body.guild_id}`;
			if (members.has(member)) {
				throw new HttpError({method: 'POST', path, status: 400, body: {code: 'BOT_ALREADY_IN_GUILD'}});
			}
			members.add(member);
			return {redirect_to: 'https://chat.example.com/oauth2/authorized'} as T;
		}
		if (path === '/guilds/300/channels' || path === '/guilds/301/channels') {
			return {id: String(400 + channels++)} as T;
		}
		throw new Error(`unexpected request ${path}`);
	};
	const patch: SpritePatch = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		patches.push({path, body});
		if (path === failing) {
			failing = undefined;
			throw new HttpError({method: 'PATCH', path, status: 500});
		}
		const bot = /^\/oauth2\/applications\/(\d+)\/bot$/.exec(path);
		if (bot !== null && body.username === options.refuseUsername) {
			throw new HttpError({
				method: 'PATCH',
				path,
				status: 400,
				body: {
					code: 'INVALID_FORM_BODY',
					message: 'Input Validation Error',
					errors: [{path: 'username', code: 'USERNAME_CHANGED_TOO_MANY_TIMES', message: USERNAME_REFUSAL}],
				},
			});
		}
		if (bot !== null) return {id: bot[1], username: body.username} as T;
		const member = /^\/guilds\/(\d+)\/members\/(\d+)$/.exec(path);
		if (member !== null && options.refuseNick) {
			throw new HttpError({
				method: 'PATCH',
				path,
				status: 403,
				body: {code: 'CONTENT_BLOCKED', message: NICKNAME_REFUSAL},
			});
		}
		if (member !== null && members.has(`${member[2]}@${member[1]}`)) return {nick: body.nick} as T;
		if (member !== null) throw new HttpError({method: 'PATCH', path, status: 404, body: {code: 'UNKNOWN_MEMBER'}});
		throw new Error(`unexpected request ${path}`);
	};
	return {
		post,
		patch,
		/** The post and the patch, in the order the setup takes them. */
		calls: [post, patch] as const,
		requests,
		patches,
		get bots() {
			return bots;
		},
		get channels() {
			return channels;
		},
	};
}

describe('setUpAgent', () => {
	it('makes the bot, adds it to the crew and gives it a channel with its own overwrite', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		const agent = await setUpAgent(server.post, server.patch, desktop, request);
		assert.deepStrictEqual(server.requests, [
			{path: '/oauth2/applications', body: {name: 'Writer', redirect_uris: [], username: 'Writer'}},
			{
				path: '/oauth2/authorize/consent',
				body: {client_id: '200', scope: 'bot', guild_id: '300', permissions: SPRITE_PERMISSIONS},
			},
			{
				path: '/guilds/300/channels',
				body: {
					name: 'Writer',
					type: 0,
					permission_overwrites: [{id: '200', type: 1, allow: AGENT_CHANNEL_ALLOW}],
				},
			},
		]);
		assert.partialDeepStrictEqual(agent, {applicationId: '200', botId: '200', guildId: '300', channelId: '400'});
		assert.strictEqual(agent.hasToken, true);
		// Each server result is saved to this agent with its owner, before the next request.
		assert.deepStrictEqual(desktop.saved.slice(1), [
			{
				id: agent.id,
				applicationId: '200',
				botId: '200',
				token: '200.bot-token.for-tests-only',
				ownerId: '100',
				apiUrl: API_URL,
			},
			{id: agent.id, guildId: '300', ownerId: '100', apiUrl: API_URL},
			{id: agent.id, channelId: '400', ownerId: '100', apiUrl: API_URL},
		]);
		// And the bot's username from the form, before its channel, and in the crew the agent's name as its nickname.
		assert.deepStrictEqual(server.patches, [
			{path: '/oauth2/applications/200/bot', body: {username: 'Writer'}},
			{path: '/guilds/300/members/200', body: {nick: 'Writer'}},
		]);
	});

	it('gives the bot the username asked for, and a 40-character name cut to a 32-character nickname', async () => {
		const server = fakeServer();
		const name = 'A tavern crew builder with a long name 1';
		const nick = 'A tavern crew builder with a lon';
		assert.deepStrictEqual([name.length, nick.length], [40, 32]);
		await setUpAgent(server.post, server.patch, fakeDesktop(), {...request, name, username: 'Builder'});
		// Made with it, then given it again, as every try does.
		assert.deepStrictEqual(server.requests[0]?.body, {name, redirect_uris: [], username: 'Builder'});
		assert.deepStrictEqual(server.patches, [
			{path: '/oauth2/applications/200/bot', body: {username: 'Builder'}},
			{path: '/guilds/300/members/200', body: {nick}},
		]);
	});

	it('makes a forum that archives after a week for a Forum agent', async () => {
		const server = fakeServer();
		await setUpAgent(server.post, server.patch, fakeDesktop(), {...request, chatMode: 'forum'});
		const channel = server.requests.find(({path}) => path === '/guilds/300/channels');
		// The crew sees it, unlike a Steward's channel: only the bot's own overwrite.
		assert.deepStrictEqual(channel?.body, {
			name: 'Writer',
			type: 15,
			default_auto_archive_duration: 10080,
			permission_overwrites: [{id: '200', type: 1, allow: AGENT_CHANNEL_ALLOW}],
		});
	});

	it('makes a text channel for a direct or thread agent, with the thread permissions in the bot’s overwrite', async () => {
		for (const chatMode of ['direct', 'thread'] as const) {
			const server = fakeServer();
			await setUpAgent(server.post, server.patch, fakeDesktop(), {...request, chatMode});
			const channel = server.requests.find(({path}) => path === '/guilds/300/channels');
			assert.deepStrictEqual(channel?.body, {
				name: 'Writer',
				type: 0,
				permission_overwrites: [{id: '200', type: 1, allow: AGENT_CHANNEL_ALLOW}],
			});
		}
		const {CREATE_PUBLIC_THREADS, SEND_MESSAGES_IN_THREADS} = ThreadPermissionFlags;
		assert.strictEqual(
			BigInt(AGENT_CHANNEL_ALLOW),
			BigInt(SPRITE_PERMISSIONS) | CREATE_PUBLIC_THREADS | SEND_MESSAGES_IN_THREADS,
		);
	});

	it('saves the chat mode, model and effort before any server call', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		let before: ReadonlyArray<SoloCrewAgentUpdate> = [];
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			if (server.requests.length === 0) before = [...desktop.saved];
			return server.post<T>(path, body);
		};
		const asked = {...request, chatMode: 'thread', model: 'sonnet', effort: 'high'} as const;
		const agent = await setUpAgent(post, server.patch, desktop, asked);
		assert.strictEqual(before.length, 1);
		assert.partialDeepStrictEqual(before[0], {chatMode: 'thread', model: 'sonnet', effort: 'high'});
		assert.partialDeepStrictEqual(agent, {chatMode: 'thread', model: 'sonnet', effort: 'high', channelId: '400'});
	});

	it('saves the values the form shows', async () => {
		for (const mainFolder of [null, `${WORKSPACE}/projects/blog`]) {
			const desktop = fakeDesktop();
			const asked = {...request, mainFolder};
			const agent = await setUpAgent(...fakeServer().calls, desktop, asked);
			assert.deepStrictEqual(desktop.saved[0], {
				name: asked.name,
				claudeConfig: asked.claudeConfig,
				mainFolder: agentMainFolder(asked, WORKSPACE),
				extraFolders: asked.extraFolders,
				ownerId: asked.ownerId,
				ownerName: asked.ownerName,
				apiUrl: asked.apiUrl,
				skipPermissions: asked.skipPermissions,
				device: asked.device,
				chatMode: asked.chatMode,
				model: asked.model,
				effort: asked.effort,
				harness: asked.harness,
				maxSessions: asked.maxSessions,
			});
			assert.strictEqual(agent.guildId, asked.guildId);
			assert.deepStrictEqual(desktop.created, mainFolder === null ? ['Writer'] : []);
		}
	});

	it('puts an agent on the device chosen, makes its folder there, and takes it back there when refused', async () => {
		const device = '9b2f6a5e-3c1d-4e8f-a7b6-5d4c3b2a1f0e';
		const desktop = fakeDesktop();
		const agent = await setUpAgent(...fakeServer().calls, desktop, {...request, device});
		assert.strictEqual(desktop.saved[0]?.device, device);
		assert.strictEqual(agent.device, device);
		assert.deepStrictEqual(desktop.created, [`${device}:Writer`]);
		const refusing = fakeDesktop({failSave: (update) => update.name !== undefined && update.id === undefined});
		await assert.rejects(setUpAgent(...fakeServer().calls, refusing, {...request, device}), /disk full/);
		assert.deepStrictEqual([refusing.created, refusing.removed], [[`${device}:Writer`], [`${device}:Writer`]]);
	});

	it('makes a folder typed in Search or make a folder and saves the folder that came back, taking it back when refused', async () => {
		const desktop = fakeDesktop();
		// What the Mac app gives back, a link there resolved, say, is what is saved.
		desktop.createFolder = async (name: string) => {
			desktop.created.push(name);
			return `${WORKSPACE}/resolved/slides`;
		};
		await setUpAgent(...fakeServer().calls, desktop, {...request, mainFolder: {typed: 'nana/slides'}});
		assert.deepStrictEqual(desktop.created, ['nana/slides']);
		assert.strictEqual(desktop.saved[0]?.mainFolder, `${WORKSPACE}/resolved/slides`);
		const refusing = fakeDesktop({failSave: (update) => update.name !== undefined && update.id === undefined});
		const device = '9b2f6a5e-3c1d-4e8f-a7b6-5d4c3b2a1f0e';
		await assert.rejects(
			setUpAgent(...fakeServer().calls, refusing, {...request, device, mainFolder: {typed: 'nana/slides'}}),
			/disk full/,
		);
		assert.deepStrictEqual(
			[refusing.created, refusing.removed],
			[[`${device}:nana/slides`], [`${device}:nana/slides`]],
		);
		assert.strictEqual(
			agentMainFolder({mainFolder: {typed: 'nana/slides'}, name: 'Writer'}, WORKSPACE),
			`${WORKSPACE}/nana/slides`,
		);
	});

	it('takes back the folder it made when the Mac app refuses the agent, and makes nothing for a bad name', async () => {
		const desktop = fakeDesktop({failSave: (update) => update.name !== undefined && update.id === undefined});
		const server = fakeServer();
		await assert.rejects(setUpAgent(server.post, server.patch, desktop, request), /disk full/);
		assert.deepStrictEqual([desktop.created, desktop.removed], [['Writer'], ['Writer']]);
		// A folder the user chose is theirs.
		await assert.rejects(
			setUpAgent(server.post, server.patch, desktop, {...request, mainFolder: `${WORKSPACE}/notes`}),
			/disk full/,
		);
		assert.deepStrictEqual(desktop.removed, ['Writer']);
		await assert.rejects(
			setUpAgent(server.post, server.patch, desktop, {...request, name: '#[x]a'}),
			/doesn’t take that name/,
		);
		assert.deepStrictEqual(desktop.created, ['Writer']);
		assert.strictEqual(server.requests.length, 0);
	});

	it('stops before the next request once the account changes, keeping the bot for the first owner', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		let signedIn = true;
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			const answer = await server.post<T>(path, body);
			signedIn = false; // The user switched accounts while this answer was on its way.
			return answer;
		};
		await assert.rejects(
			setUpAgent(
				postWhile(post, () => signedIn),
				server.patch,
				desktop,
				request,
			),
			/account or server changed/,
		);
		assert.deepStrictEqual(
			server.requests.map((entry) => entry.path),
			['/oauth2/applications'],
		);
		const [agent] = desktop.agents.values();
		assert.partialDeepStrictEqual(agent, {applicationId: '200', ownerId: '100', apiUrl: API_URL, channelId: null});
		assert.strictEqual(agent.hasToken, true);
	});
});

describe('AgentSetupState', () => {
	for (const chatMode of ['direct', 'forum'] as const) {
		for (const path of ['/oauth2/applications', '/oauth2/authorize/consent', '/guilds/300/channels']) {
			it(`continues a ${chatMode} agent after ${path} failed without a second bot, channel or agent`, async () => {
				const creation = new AgentSetupState();
				const desktop = fakeDesktop();
				const server = fakeServer({failOnce: path});
				const asked = {...request, chatMode};
				assert.strictEqual(await creation.create(server.post, server.patch, desktop, asked), false);
				assert.notStrictEqual(creation.setup.error, null);
				assert.strictEqual(creation.created, null);
				assert.strictEqual(await creation.create(server.post, server.patch, desktop, asked), true);
				assert.strictEqual(server.bots, 1);
				assert.strictEqual(server.channels, 1);
				assert.strictEqual(desktop.agents.size, 1);
				const [agent] = desktop.agents.values();
				assert.deepStrictEqual(desktop.started, [agent.id]);
				assert.partialDeepStrictEqual(creation.created, {id: agent.id, channelId: '400', chatMode});
				const made = server.requests.filter((entry) => entry.path === '/guilds/300/channels').at(-1);
				assert.deepStrictEqual(made?.body, agentChannelBody('Writer', chatMode, '200'));
			});
		}
	}

	it('a retry keeps the channel already made, forum or not', async () => {
		for (const chatMode of ['forum', 'direct'] as const) {
			// The Mac app first can't save the channel, then can't start the agent: each retry finds it made.
			const failing = {save: true, start: true};
			const creation = new AgentSetupState();
			const desktop = fakeDesktop({
				failSave: (update) => failing.save && update.channelId !== undefined,
				failStart: () => failing.start,
			});
			const server = fakeServer();
			const asked = {...request, chatMode};
			assert.strictEqual(await creation.create(server.post, server.patch, desktop, asked), false);
			assert.partialDeepStrictEqual(creation.continued((await desktop.state()).agents, asked), {channelId: '400'});
			failing.save = false;
			assert.strictEqual(await creation.create(server.post, server.patch, desktop, asked), false);
			// The other kind is refused before any request; a mode of the channel's kind is taken.
			const requests = server.requests.length;
			const other = {...asked, chatMode: chatMode === 'forum' ? 'direct' : 'forum'} as const;
			assert.strictEqual(await creation.create(server.post, server.patch, desktop, other), false);
			assert.match(creation.setup.error ?? '', /needs a new channel/);
			assert.strictEqual(server.requests.length, requests);
			failing.start = false;
			const same = {...asked, chatMode: chatMode === 'forum' ? 'forum' : 'thread'} as const;
			assert.strictEqual(await creation.create(server.post, server.patch, desktop, same), true);
			assert.strictEqual(server.channels, 1);
			assert.partialDeepStrictEqual(creation.created, {channelId: '400', chatMode: same.chatMode});
		}
	});

	it('gives the bot its username and nickname on a first run, and again on each retry after a failure', async () => {
		const names = [
			{path: '/oauth2/applications/200/bot', body: {username: 'Writer'}},
			{path: '/guilds/300/members/200', body: {nick: 'Writer'}},
		];
		let failing = true;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failStart: () => failing});
		// The first run's nickname fails, then the start of the run that sets it does.
		const server = fakeServer({failOnce: '/guilds/300/members/200'});
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.deepStrictEqual(server.patches, names);
		assert.ok(!(creation.setup.failure instanceof UsernameRefused));
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.deepStrictEqual(server.patches, [...names, ...names]);
		failing = false;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		assert.deepStrictEqual(server.patches, [...names, ...names, ...names]);
		assert.strictEqual(server.bots, 1);
		assert.strictEqual(server.channels, 1);
	});

	it('stops on a username the server refuses, says why for its field, and takes another on retry', async () => {
		const creation = new AgentSetupState();
		const desktop = fakeDesktop();
		const server = fakeServer({refuseUsername: 'Writer'});
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.strictEqual(server.channels, 0); // Refused before its channel is made.
		assert.ok(creation.setup.failure instanceof UsernameRefused);
		assert.strictEqual(creation.setup.error, USERNAME_REFUSAL);
		assert.strictEqual(creation.created, null);
		const asked = {...request, username: 'Writer2'};
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, asked), true);
		assert.strictEqual(creation.setup.failure, null);
		assert.deepStrictEqual(
			server.patches.map(({body}) => body),
			[{username: 'Writer'}, {username: 'Writer2'}, {nick: 'Writer'}],
		);
		assert.strictEqual(server.bots, 1);
		assert.strictEqual(server.channels, 1);
		// A failure that isn't the server refusing the name is the setup's, said at the page's top.
		const failing = new AgentSetupState();
		const down = fakeServer({failOnce: '/oauth2/applications/200/bot'});
		assert.strictEqual(await failing.create(down.post, down.patch, fakeDesktop(), request), false);
		assert.ok(!(failing.setup.failure instanceof UsernameRefused));
	});

	it('goes on without a nickname the server refuses, which no retry would change, and says why', async () => {
		const creation = new AgentSetupState();
		const server = fakeServer({refuseNick: true});
		assert.strictEqual(await creation.create(server.post, server.patch, fakeDesktop(), request), true);
		assert.partialDeepStrictEqual(creation.created, {name: 'Writer'});
		assert.strictEqual(creation.nicknameRefused, NICKNAME_REFUSAL);
		assert.deepStrictEqual(
			server.patches.map(({body}) => body),
			[{username: 'Writer'}, {nick: 'Writer'}],
		);
		// The next try starts without it.
		assert.strictEqual(await creation.create(...fakeServer().calls, fakeDesktop(), request), true);
		assert.strictEqual(creation.nicknameRefused, null);
	});

	it('starts again what a failed start left set up, only adding its bot again', async () => {
		let failing = true;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failStart: () => failing});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		const requests = server.requests.length;
		failing = false;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		assert.deepStrictEqual(
			server.requests.slice(requests).map((entry) => entry.path),
			['/oauth2/authorize/consent'],
		);
		assert.strictEqual(server.bots, 1);
		assert.strictEqual(server.channels, 1);
		assert.strictEqual(desktop.agents.size, 1);
		assert.strictEqual(desktop.started.length, 1);
	});

	it('stops a running agent whose token was lost before giving it another bot', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, request), true);
		const [made] = desktop.agents.values();
		desktop.agents.set(made.id, {...made, hasToken: false}); // Its .env went missing while it ran.
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, request), true);
		assert.partialDeepStrictEqual(desktop.agents.get(made.id), {applicationId: '201', hasToken: true});
		assert.strictEqual(server.channels, 1);
	});

	it('leaves an agent whose token was lost running when its new bot isn’t made', async () => {
		const desktop = fakeDesktop();
		assert.strictEqual(await new AgentSetupState().create(...fakeServer().calls, desktop, request), true);
		const [made] = desktop.agents.values();
		desktop.agents.set(made.id, {...made, hasToken: false});
		const server = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, request), false);
		assert.ok(desktop.running.has(made.id));
	});

	it('doesn’t stop an agent for a kept result whose bot it already has', async () => {
		const desktop = fakeDesktop();
		const creation = new AgentSetupState();
		assert.strictEqual(await creation.create(...fakeServer().calls, desktop, request), true);
		const [made] = desktop.agents.values();
		// The Mac app saved the bot but answered with an error, and the agent was started since.
		creation.setup.unsaved = {
			id: made.id,
			applicationId: '200',
			botId: '200',
			token: '200.bot-token.for-tests-only',
			ownerId: request.ownerId,
			apiUrl: request.apiUrl,
		};
		assert.strictEqual(await creation.create(...fakeServer().calls, desktop, {...request, name: 'Editor'}), true);
		assert.ok(desktop.running.has(made.id));
		assert.strictEqual(creation.setup.unsaved, undefined);
	});

	it('adds a bot made for a lost token to the crew on a retry after adding it failed, by its name', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, request), true);
		const [made] = desktop.agents.values();
		desktop.agents.set(made.id, {...made, hasToken: false}); // Its .env went missing.
		let failing = true;
		let markedFirst: ReadonlyArray<string> = [];
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			if (path === '/oauth2/applications') markedFirst = newBots.botsToAdd;
			if (failing && path === '/oauth2/authorize/consent' && body.client_id === '201') {
				failing = false;
				throw new HttpError({method: 'POST', path, status: 500});
			}
			return server.post<T>(path, body);
		};
		assert.strictEqual(await new AgentSetupState().create(post, server.patch, desktop, request), false);
		// Remembered before the new bot was made; saved with it, the agent looks set up, but isn't.
		assert.deepStrictEqual(markedFirst, [made.id]);
		assert.partialDeepStrictEqual(desktop.agents.get(made.id), {applicationId: '201', hasToken: true});
		assert.deepStrictEqual(newBots.botsToAdd, [made.id]);
		// A try that knows nothing of that one, as after a restart, signing out or Create a different agent,
		// continues it by its name and only adds its bot to the crew again.
		const forgotten = new AgentSetupState();
		assert.partialDeepStrictEqual(forgotten.continued((await desktop.state()).agents, request), {id: made.id});
		const requests = server.requests.length;
		assert.strictEqual(await forgotten.create(post, server.patch, desktop, request), true);
		assert.deepStrictEqual(
			server.requests.slice(requests).map(({path, body}) => `${path} ${body.client_id}`),
			['/oauth2/authorize/consent 201'],
		);
		assert.strictEqual(server.bots, 2);
		assert.strictEqual(server.channels, 1);
		assert.deepStrictEqual(newBots.botsToAdd, []);
		assert.partialDeepStrictEqual(desktop.agents.get(made.id), {applicationId: '201', hasToken: true});
	});

	it('shows the form after a restart the username typed for the agent’s bot, which Try again sends', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/guilds/300/channels'});
		const typed = {...request, username: 'Writer_Bot', usernameTyped: true};
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, typed), false);
		// A restart forgets the window's memory, its last try included, not what the app's storage kept (newBots).
		const restarted = new AgentSetupState();
		const continued = restarted.continued((await desktop.state()).agents, request);
		const held = typedUsername(null, restarted.request, continued, request);
		assert.strictEqual(held, 'Writer_Bot');
		assert.notStrictEqual(shownUsername(held, request.name), botUsername(request.name));
		const asked = {...request, username: shownUsername(held, request.name), usernameTyped: held !== null};
		assert.strictEqual(await restarted.create(server.post, server.patch, desktop, asked), true);
		assert.deepStrictEqual(
			server.patches.map(({body}) => body),
			[{username: 'Writer_Bot'}, {username: 'Writer_Bot'}, {nick: 'Writer'}],
		);
		assert.strictEqual(server.bots, 1);
		// Set up, it isn't kept any more.
		assert.deepStrictEqual(newBots.typedUsernames, {});
	});

	it('keeps the last try’s username for its own agent, not another unfinished one the name continues', async () => {
		const desktop = fakeDesktop();
		// Writer's bot is made with a typed username, then its channel fails.
		const server = fakeServer({failOnce: '/guilds/300/channels'});
		const writerTry = {...request, username: 'Writer_Bot', usernameTyped: true};
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, writerTry), false);
		// Then Editor's try, typed too, stops before its bot is made, so its name can still change.
		const creation = new AgentSetupState();
		const editor = {...request, name: 'Editor', username: 'Editor_Bot', usernameTyped: true};
		const failing = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(await creation.create(failing.post, failing.patch, desktop, editor), false);
		const {agents} = await desktop.state();
		// Writer's name continues Writer, which shows the username typed for its own bot, not Editor's.
		const writer = creation.continued(agents, request);
		assert.partialDeepStrictEqual(writer, {name: 'Writer'});
		assert.strictEqual(creation.requestFor(writer), null);
		assert.strictEqual(typedUsername(null, creation.requestFor(writer), writer, request), 'Writer_Bot');
		// Editor's own name, a new one (Editor renamed before its bot is made) or none keep the last try's.
		assert.strictEqual(creation.requestFor(creation.continued(agents, editor)), creation.request);
		assert.strictEqual(creation.requestFor(creation.continued(agents, {...request, name: 'Reader'})), creation.request);
		assert.strictEqual(creation.requestFor(undefined), creation.request);
	});

	it('ties the last try’s username to the agent it was for, not one an earlier try saved', async () => {
		let refuseWriter = false;
		const desktop = fakeDesktop({failSave: (update) => refuseWriter && update.name === 'Writer'});
		// Writer's bot is made with a typed username, then its channel fails.
		const writerTry = {...request, username: 'Writer_Bot', usernameTyped: true};
		const first = fakeServer({failOnce: '/guilds/300/channels'});
		assert.strictEqual(await new AgentSetupState().create(first.post, first.patch, desktop, writerTry), false);
		// Editor's try saves Editor, then stops before its bot is made.
		const creation = new AgentSetupState();
		const editor = {...request, name: 'Editor', username: 'Editor_Bot', usernameTyped: true};
		const failing = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(await creation.create(failing.post, failing.patch, desktop, editor), false);
		// Writer's next try, typed again, stops at its first save: the agent the last try saved is still Editor.
		refuseWriter = true;
		const writerAgain = {...writerTry, username: 'Writer_New'};
		assert.strictEqual(await creation.create(...fakeServer().calls, desktop, writerAgain), false);
		const {agents} = await desktop.state();
		// Editor's name shows the username typed for Editor's own bot, not the last try's.
		const editorAgent = creation.continued(agents, editor);
		assert.partialDeepStrictEqual(editorAgent, {name: 'Editor'});
		assert.strictEqual(creation.requestFor(editorAgent), null);
		assert.strictEqual(typedUsername(null, creation.requestFor(editorAgent), editorAgent, request), 'Editor_Bot');
		// Writer's name shows the last try's.
		assert.strictEqual(creation.requestFor(creation.continued(agents, request))?.username, 'Writer_New');
	});

	it('saves first what the Mac app could not save, then goes on without another bot', async () => {
		let failing = true;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failSave: (update) => failing && update.token !== undefined});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.match(creation.setup.error ?? '', /^Could not save the agent on this Mac: disk full\.$/);
		// Nothing more was asked of the server once its answer couldn't be saved.
		assert.deepStrictEqual(
			server.requests.map(({path}) => path),
			['/oauth2/applications'],
		);
		failing = false;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		assert.strictEqual(server.bots, 1);
		assert.partialDeepStrictEqual(creation.created, {applicationId: '200', hasToken: true, channelId: '400'});
	});

	it('continues the agent it saved after the user changed its name before its bot was made', async () => {
		const creation = new AgentSetupState();
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, {...request, name: 'Editor'}), true);
		assert.strictEqual(server.bots, 1);
		assert.strictEqual(desktop.agents.size, 1);
		assert.partialDeepStrictEqual(creation.created, {name: 'Editor', channelId: '400'});
	});

	it('keeps the name a try made the bot with, saved or not', async () => {
		let failing = true;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failSave: (update) => failing && update.token !== undefined});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		// What the name field locks the name to.
		const {agents} = await desktop.state();
		assert.partialDeepStrictEqual(creation.saved(agents, request), {name: 'Writer', applicationId: '200'});
		assert.strictEqual(creation.saved(agents, {...request, ownerId: '101'}), undefined);
		failing = false;
		// A form that hadn't seen the bot yet is refused before any request.
		const requests = server.requests.length;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, {...request, name: 'Editor'}), false);
		assert.match(creation.setup.error ?? '', /already made as Writer/u);
		assert.strictEqual(server.requests.length, requests);
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		assert.strictEqual(server.bots, 1);
		assert.partialDeepStrictEqual(creation.created, {name: 'Writer', applicationId: '200'});
	});

	it('reports the crew of the channel the agent continued has, saved or not, for the form', async () => {
		const failing = {save: true, start: true};
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({
			failSave: (update) => failing.save && update.channelId !== undefined,
			failStart: () => failing.start,
		});
		const server = fakeServer();
		// After each failure the user picks another crew; the channel keeps the agent in its own.
		const picked = {...request, guildId: '301'};
		const pinned = {guildId: '300', channelId: '400'};
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.partialDeepStrictEqual(creation.continued((await desktop.state()).agents, picked), pinned);
		failing.save = false;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.partialDeepStrictEqual(creation.continued((await desktop.state()).agents, picked), pinned);
		failing.start = false;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		// After the app quit, an agent whose token went missing is found by its name.
		const [agent] = desktop.agents.values();
		desktop.agents.set(agent.id, {...agent, hasToken: false});
		assert.partialDeepStrictEqual(new AgentSetupState().continued((await desktop.state()).agents, picked), pinned);
		assert.strictEqual(server.channels, 1);
	});

	it('leaves the agent another account saved to it', async () => {
		const creation = new AgentSetupState();
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/oauth2/authorize/consent'});
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		const other = {...request, name: 'Editor', ownerId: '101', ownerName: 'someone-else'};
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, other), true);
		assert.deepStrictEqual(
			[...desktop.agents.values()].map((agent) => [agent.name, agent.ownerId, agent.channelId]),
			[
				['Writer', '100', null],
				['Editor', '101', '400'],
			],
		);
	});

	it('saves a result kept from another account for that account, then makes this one its own agent', async () => {
		const creation = new AgentSetupState();
		let failing: ((update: SoloCrewAgentUpdate) => boolean) | null = (update) => update.token !== undefined;
		const desktop = fakeDesktop({failSave: (update) => failing?.(update) ?? false});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		// The other account's first save fails, after the kept result was saved for its owner.
		failing = (update) => update.ownerId === '101' && update.id === undefined;
		const other = {...request, name: 'Editor', ownerId: '101', ownerName: 'someone-else'};
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, other), false);
		failing = null;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, other), true);
		assert.deepStrictEqual(
			[...desktop.agents.values()].map((agent) => [agent.name, agent.ownerId, agent.hasToken, agent.channelId]),
			[
				['Writer', '100', true, null],
				['Editor', '101', true, '400'],
			],
		);
	});

	it('continues, by its name, an agent whose setup stopped before the app quit', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/guilds/300/channels'});
		const asked = {...request, chatMode: 'thread', model: 'haiku', effort: 'low'} as const;
		const creation = new AgentSetupState();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, asked), false);
		// A form opened again on the failed try starts from what it asked for.
		assert.partialDeepStrictEqual(creation.request, {chatMode: 'thread', model: 'haiku', effort: 'low'});
		const restarted = new AgentSetupState();
		// What the form starts from when the name is asked for again.
		assert.partialDeepStrictEqual(restarted.continued((await desktop.state()).agents, asked), {
			chatMode: 'thread',
			claudeConfig: request.claudeConfig,
			model: 'haiku',
			effort: 'low',
			mainFolder: `${WORKSPACE}/Writer`,
			extraFolders: request.extraFolders,
			skipPermissions: true,
		});
		assert.strictEqual(await restarted.create(server.post, server.patch, desktop, asked), true);
		assert.strictEqual(server.bots, 1);
		assert.strictEqual(desktop.agents.size, 1);
	});

	it('leaves another account’s unfinished agent of the same name alone', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, request), false);
		const other = new AgentSetupState();
		const asked = {...request, ownerId: '101', ownerName: 'someone-else'};
		assert.strictEqual(await other.create(server.post, server.patch, desktop, asked), false);
		assert.match(other.setup.error ?? '', /already has that name/);
		assert.partialDeepStrictEqual([...desktop.agents.values()], [{name: 'Writer', ownerId: '100'}]);
		assert.strictEqual(server.bots, 0);
	});

	it('leaves a set-up agent of the same name alone', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		assert.strictEqual(await new AgentSetupState().create(server.post, server.patch, desktop, request), true);
		const again = new AgentSetupState();
		assert.strictEqual(await again.create(server.post, server.patch, desktop, {...request, guildId: '301'}), false);
		assert.match(again.setup.error ?? '', /already has that name/);
		assert.strictEqual(server.bots, 1);
		assert.partialDeepStrictEqual([...desktop.agents.values()], [{guildId: '300', channelId: '400'}]);
	});

	it('starts over without continuing the agent that failed, which its name still finishes', async () => {
		const failing = {token: true, editor: true};
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({
			failSave: (update) =>
				(failing.token && update.token !== undefined) || (failing.editor && update.name === 'Editor'),
		});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		creation.reset(); // Create a different agent.
		failing.token = false;
		// The Writer's bot is saved to the Writer, then the Editor's first save fails.
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, {...request, name: 'Editor'}), false);
		failing.editor = false;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, {...request, name: 'Editor'}), true);
		assert.deepStrictEqual(
			[...desktop.agents.values()].map((agent) => [agent.name, agent.applicationId, agent.channelId]),
			[
				['Writer', '200', null],
				['Editor', '201', '400'],
			],
		);
		assert.partialDeepStrictEqual(creation.continued((await desktop.state()).agents, request), {name: 'Writer'});
	});

	it('keeps a result the Mac app couldn’t save only until it is saved, or its agent is gone', async () => {
		let failing = true;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failSave: (update) => failing && update.token !== undefined});
		const server = fakeServer({failOnce: '/oauth2/authorize/consent'});
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.notStrictEqual(creation.setup.unsaved, undefined);
		failing = false;
		// Saved on the retry, it isn't kept any more although the retry then fails on the server.
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		assert.strictEqual(creation.setup.unsaved, undefined);
		// A result kept for an agent removed since is let go rather than refused on every try.
		failing = true;
		const other = new AgentSetupState();
		assert.strictEqual(await other.create(server.post, server.patch, desktop, {...request, name: 'Editor'}), false);
		const editor = [...desktop.agents.values()].find((agent) => agent.name === 'Editor');
		desktop.agents.delete(editor?.id ?? '');
		failing = false;
		assert.strictEqual(await other.create(server.post, server.patch, desktop, {...request, name: 'Reader'}), true);
	});

	it('lets a kept result go on starting over once the Mac app still refuses it', async () => {
		// Writer's bot is the first one the server makes; the Mac app keeps refusing to save it.
		const refused: Array<string | undefined> = [];
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({
			failSave: (update) => update.applicationId === '200' && refused.push(update.id) > 0,
		});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		creation.startOver(desktop);
		assert.strictEqual(creation.setup.unsaved, undefined);
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, {...request, name: 'Reader'}), true);
		const writer = [...desktop.agents.values()].find((agent) => agent.name === 'Writer');
		assert.deepStrictEqual(refused, [writer?.id, writer?.id], 'tried by the failed try, then by starting over');
		assert.partialDeepStrictEqual(
			[...desktop.agents.values()].map((agent) => ({name: agent.name, hasToken: agent.hasToken})),
			[
				{name: 'Writer', hasToken: false},
				{name: 'Reader', hasToken: true},
			],
		);
	});

	it('lets go, on starting over, a kept bot that replaces its agent’s lost one', async () => {
		let stopFails = false;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failStop: () => stopFails});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		const [made] = desktop.agents.values();
		desktop.agents.set(made.id, {...made, hasToken: false});
		stopFails = true;
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		stopFails = false;
		desktop.running.delete(made.id); // Its window has closed since, so nothing would refuse the save.
		creation.startOver(desktop);
		assert.strictEqual(creation.setup.unsaved, undefined);
		// Saved alone it would look set up with its bot outside the crew; it stays unfinished instead.
		assert.partialDeepStrictEqual(desktop.agents.get(made.id), {applicationId: '200', hasToken: false});
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		assert.partialDeepStrictEqual(desktop.agents.get(made.id), {applicationId: '202', hasToken: true});
		assert.ok(server.requests.some(({path, body}) => path === '/oauth2/authorize/consent' && body.client_id === '202'));
	});

	it('saves a kept channel on starting over', async () => {
		let failing = true;
		const creation = new AgentSetupState();
		const desktop = fakeDesktop({failSave: (update) => failing && update.channelId !== undefined});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		failing = false;
		creation.startOver(desktop);
		const [made] = desktop.agents.values();
		assert.partialDeepStrictEqual(made, {channelId: '400', hasToken: true});
		assert.strictEqual(server.channels, 1);
	});

	it('lets go a kept bot that would replace the bot of an agent another try is for', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		const creation = new AgentSetupState();
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), true);
		const [made] = desktop.agents.values();
		creation.setup.unsaved = {
			id: made.id,
			applicationId: '299',
			botId: '299',
			token: '299.bot-token.for-tests-only',
			ownerId: request.ownerId,
			apiUrl: request.apiUrl,
		};
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, {...request, name: 'Editor'}), true);
		assert.partialDeepStrictEqual(desktop.agents.get(made.id), {applicationId: '200', hasToken: true});
		assert.ok(desktop.running.has(made.id));
		assert.strictEqual(creation.setup.unsaved, undefined);
	});

	it('creates one agent at a time', async () => {
		const creation = new AgentSetupState();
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
		const first = creation.create(slow, server.patch, desktop, request);
		assert.strictEqual(creation.setup.running, true);
		assert.strictEqual(await creation.create(server.post, server.patch, desktop, request), false);
		release();
		assert.strictEqual(await first, true);
		assert.strictEqual(server.bots, 1);
		assert.strictEqual(desktop.agents.size, 1);
	});
});

describe('strandsBot', () => {
	const bot = {applicationId: '201', botId: '201', token: '201.bot-token.for-tests-only'};
	const agent = (channelId: string | null) => ({applicationId: '200', botId: '200', channelId}) as SoloCrewAgent;

	it('lets go only a new bot that would be left outside the crew', () => {
		assert.strictEqual(strandsBot(agent('400'), bot), true, 'another bot for an agent with its channel');
		assert.strictEqual(strandsBot(undefined, bot), true, 'a bot for an agent the caller doesn’t know');
		assert.strictEqual(strandsBot(agent(null), bot), false, 'its next setup adds it, then makes the channel');
		assert.strictEqual(strandsBot(agent('400'), {...bot, applicationId: '200', botId: '200'}), false, 'its own bot');
		assert.strictEqual(strandsBot(undefined, {channelId: '400'}), false, 'not a bot');
	});
});

describe('canAddAgent', () => {
	const bot = BigInt(SPRITE_PERMISSIONS);
	// Making its channel, and giving the bot its nickname there.
	const channel =
		Permissions.MANAGE_CHANNELS | Permissions.MANAGE_ROLES | AGENT_THREAD_PERMISSIONS | Permissions.MANAGE_NICKNAMES;

	it('offers a crew where the server lets the user add the bot, make its channel and name it there', () => {
		assert.strictEqual(canAddAgent(Permissions.ADMINISTRATOR), true);
		assert.strictEqual(canAddAgent(Permissions.MANAGE_GUILD | bot | channel), true);
	});

	it('leaves out a crew where adding the bot, making its channel or naming it there would be refused', () => {
		assert.strictEqual(canAddAgent(bot | channel), false, 'no Manage Community');
		assert.strictEqual(
			canAddAgent((Permissions.MANAGE_GUILD | bot | channel) & ~Permissions.ATTACH_FILES),
			false,
			'a permission the bot gets that the user lacks',
		);
		assert.strictEqual(canAddAgent(Permissions.MANAGE_GUILD | bot | Permissions.MANAGE_CHANNELS), false);
		assert.strictEqual(canAddAgent(Permissions.MANAGE_GUILD | bot | Permissions.MANAGE_ROLES), false);
		assert.strictEqual(
			canAddAgent((Permissions.MANAGE_GUILD | bot | channel) & ~Permissions.MANAGE_NICKNAMES),
			false,
			'the bot’s nickname would be refused',
		);
		assert.strictEqual(canAddAgent(0n), false);
	});

	it('names, for the messages, exactly the permissions it needs', () => {
		const all = AGENT_PERMISSIONS.reduce((mask, permission) => mask | permission, 0n);
		assert.strictEqual(canAddAgent(all), true);
		for (const permission of AGENT_PERMISSIONS) assert.strictEqual(canAddAgent(all & ~permission), false);
	});
});

describe('deviceChoices', () => {
	const device = (id: string): SoloCrewDeviceRecord => ({
		id,
		name: id,
		address: `${id}.tailnet.example`,
		user: 'someone',
		hostKey: `SHA256:${'A'.repeat(43)}`,
		pairedAt: '2026-12-08T00:00:00.000Z',
	});

	it('offers only a device this Mac reaches now, and none while it is being checked', () => {
		const devices = ['studio', 'mini', 'air', 'old'].map(device);
		const reach = new Map([
			['studio', 'reachable'],
			['mini', 'offline'],
			['air', 'denied'],
		] as const);
		assert.deepStrictEqual(
			deviceChoices(devices, reach).map(({device: {id}, reach, available}) => ({id, reach, available})),
			[
				{id: 'studio', reach: 'reachable', available: true},
				{id: 'mini', reach: 'offline', available: false},
				{id: 'air', reach: 'denied', available: false},
				{id: 'old', reach: null, available: false},
			],
		);
	});
});

describe('switchSettings', () => {
	it('keeps the settings after the name with the agent the name picks', () => {
		const own: AgentSettings = {...NEW_AGENT_SETTINGS, claudeConfig: '/Users/someone/.claude-work'};
		const writer: AgentSettings = {
			device: 'local',
			chatMode: 'thread',
			claudeConfig: '/Users/someone/.claude',
			model: 'opus',
			effort: 'high',
			mainFolder: `${WORKSPACE}/Writer`,
			extraFolders: ['/Users/someone/Notes'],
			skipPermissions: true,
			harness: 'claude',
			maxSessions: null,
		};
		const drafts = new Map();
		// A new agent's, then an unfinished agent's saved ones, changed, then the new agent's again.
		assert.deepStrictEqual(switchSettings(drafts, '', own, 'writer', writer), writer);
		const changed: AgentSettings = {...writer, chatMode: 'direct', model: null, effort: 'low', skipPermissions: false};
		assert.deepStrictEqual(switchSettings(drafts, 'writer', changed, '', undefined), own);
		assert.deepStrictEqual(switchSettings(drafts, '', own, 'writer', writer), changed);
		// A form opened on a kept try for the Writer gives a new name a new agent's settings.
		assert.deepStrictEqual(switchSettings(new Map(), 'writer', writer, '', undefined), NEW_AGENT_SETTINGS);
	});
});

describe('isAgentName', () => {
	it('takes what the Mac app takes as an agent’s name', () => {
		assert.strictEqual(isAgentName('Writer'), true);
		assert.strictEqual(isAgentName('x'.repeat(80)), true);
		for (const name of ['', ' Writer', 'x'.repeat(81), 'Wri\tter', '#[x]a']) {
			assert.strictEqual(isAgentName(name), false, name);
		}
	});
});

describe('isChannelName', () => {
	it('accepts what the server makes a channel of, by the crew’s rules', () => {
		assert.strictEqual(isChannelName('Writer', false), true);
		// Lowercased, 51 of these are 102 UTF-16 units, over the server's 100.
		assert.strictEqual(isChannelName('İ'.repeat(51), false), false);
		assert.strictEqual(isChannelName('İ'.repeat(51), true), true);
		// Nothing is left once invisible characters go.
		assert.strictEqual(isChannelName('\u2060', true), false);
	});
});

describe('canMakeFolder', () => {
	it('allows a name the Mac app accepts as a folder under workspace/', () => {
		assert.strictEqual(canMakeFolder('Writer'), true);
		assert.strictEqual(canMakeFolder('寫手 2'), true);
		assert.strictEqual(canMakeFolder('a/b'), false);
		assert.strictEqual(canMakeFolder('.hidden'), false);
		assert.strictEqual(canMakeFolder(''), false);
	});
});

describe('Search or make a folder', () => {
	const ROOT = '/Users/someone/SoloCrew/workspace';

	it('trims it and drops a leading workspace/, workspace/’s own path and a trailing /', () => {
		assert.strictEqual(folderSearch('workspace/nana/slides', [ROOT]), 'nana/slides');
		assert.strictEqual(folderSearch(`${ROOT}/nana/slides/`, [ROOT]), 'nana/slides');
		assert.strictEqual(folderSearch('nana/slides/', []), 'nana/slides');
		assert.strictEqual(folderSearch('workspace/', [ROOT]), '');
		assert.strictEqual(folderSearch('  workspace/nana/slides/ ', [ROOT]), 'nana/slides');
		// On a device, also the path the form names its workspace/ by.
		assert.strictEqual(folderSearch('~/SoloCrew/workspace/nana/', [ROOT, '~/SoloCrew/workspace']), 'nana');
		// Only one of them, and only where it leads: a folder called workspace stays.
		assert.strictEqual(folderSearch('workspace/workspace/notes', [ROOT]), 'workspace/notes');
		assert.strictEqual(folderSearch('notes/workspace/', [ROOT]), 'notes/workspace');
		// Either ignoring case, as the Mac's disk names the same folder either way.
		assert.strictEqual(folderSearch('Workspace/nana', [ROOT]), 'nana');
		assert.strictEqual(folderSearch(`${ROOT.replace('workspace', 'Workspace')}/nana`, [ROOT]), 'nana');
		// And ignoring Unicode form: a path pasted in NFD (from Finder, say) against a root in NFC, and back.
		const accented = '/Users/zoé/SoloCrew/workspace'.normalize('NFC');
		assert.strictEqual(folderSearch(`${accented.normalize('NFD')}/notes`, [accented]), 'notes');
		assert.strictEqual(folderSearch(`${accented}/notes`, [accented.normalize('NFD')]), 'notes');
		// The full path only once the list says where workspace/ is.
		assert.strictEqual(folderSearch(`${ROOT}/nana`, []), `${ROOT}/nana`);
	});

	it('offers a typed path as a new folder only when it is one and no folder listed is exactly it', () => {
		assert.strictEqual(typedFolder('nana/slides', []), 'nana/slides');
		assert.strictEqual(typedFolder('nana/slides', ['nana', 'nana/slides-old']), 'nana/slides');
		assert.strictEqual(typedFolder('nana/slides', ['nana', 'nana/slides']), null);
		// The Mac's disk ignores case and Unicode form: that folder is there.
		assert.strictEqual(typedFolder('café', ['cafe\u0301']), null);
		assert.strictEqual(typedFolder('Nana/Slides', ['nana/slides']), null);
		// A path from ~ or ~user names a home folder, never a folder inside workspace/.
		assert.strictEqual(typedFolder('~/x', []), null);
		assert.strictEqual(typedFolder('~writer/notes', []), null);
		const nine = Array.from({length: 9}, (_, index) => `level${index}`).join('/');
		const refused = [
			'',
			'../x',
			'/x',
			'a//b',
			'.a/b',
			'a/.b',
			'a/../b',
			nine,
			' a',
			'scout ',
			'..',
			'a\tb',
			'x'.repeat(81),
		];
		for (const path of refused) {
			assert.strictEqual(isFolderPath(path), false, path);
			assert.strictEqual(typedFolder(path, []), null, path);
		}
		assert.strictEqual(isFolderPath(7), false);
		for (const path of [
			'Writer',
			'Scout Bot',
			'小助手',
			'a:b',
			'nana/slides',
			'寫手 2/v1.2',
			nine.split('/').slice(1).join('/'),
		]) {
			assert.strictEqual(isFolderPath(path), true, path);
		}
	});

	it('offers a typed folder once, after the one named after the agent, and keeps one chosen before', () => {
		// The folder named after the agent, in another case, is offered already while the name can have one.
		assert.deepStrictEqual(typedFolderOptions('writer', null, 'Writer'), []);
		assert.deepStrictEqual(typedFolderOptions('a/b', null, 'a/b'), ['a/b']);
		// The typed folder chosen already, in another case, appears once.
		assert.deepStrictEqual(typedFolderOptions('Notes', {typed: 'notes'}, 'Writer'), ['notes']);
		// One chosen before stays while the search names another, after it.
		assert.deepStrictEqual(typedFolderOptions('slides', {typed: 'notes'}, 'Writer'), ['slides', 'notes']);
		assert.deepStrictEqual(typedFolderOptions(null, {typed: 'notes'}, 'Writer'), ['notes']);
		// A folder chosen from the list adds nothing.
		assert.deepStrictEqual(typedFolderOptions('slides', `${ROOT}/notes`, 'Writer'), ['slides']);
		assert.deepStrictEqual(typedFolderOptions(null, `${ROOT}/notes`, 'Writer'), []);
	});
});

describe('soloCrewDesktop', () => {
	it('is there only when the macOS app exposes SoloCrew, so Create an Agent is hidden elsewhere', () => {
		const global = globalThis as {window?: unknown};
		try {
			assert.strictEqual(soloCrewDesktop(), null);
			global.window = {};
			assert.strictEqual(soloCrewDesktop(), null, 'the web app');
			global.window = {electron: {}};
			assert.strictEqual(soloCrewDesktop(), null, 'the Windows or Linux app');
			const api = {} as SoloCrewDesktopAPI;
			global.window = {electron: {soloCrew: api}};
			assert.strictEqual(soloCrewDesktop(), api);
		} finally {
			delete global.window;
		}
	});
});

describe('joinCrew', () => {
	const claim: SoloCrewClaimedAgent = {
		id: 'claim-1',
		device: 'local',
		harness: 'openclaw',
		gateway: 'ai.openclaw.gateway',
		agent: 'writer',
		name: 'Writer',
		mainFolder: null,
		home: '/Users/someone/.openclaw',
		claimedAt: '2026-12-11T00:00:00.000Z',
	};
	const joinRequest: CrewJoinRequest = {
		id: claim.id,
		name: 'Writer',
		account: 'writer-bot',
		botId: '500',
		guildId: '300',
		ownerId: '100',
		ownerName: 'someone',
		apiUrl: API_URL,
	};
	const checked: SoloCrewCrewJoin = {outcome: 'checked', said: 'Dry run successful: 1 update(s) validated.'};
	const joined: SoloCrewCrewJoin = {outcome: 'joined', said: 'Updated it. No gateway restart needed.'};

	/**
	 * Records a claimed agent's saves as the Mac app merges them, holding them to their owner, and answers each
	 * device step with `device`'s outcome for it (by default a dry run that passed, then the change made). Its
	 * state has that agent claimed.
	 */
	function fakeClaims(
		options: {
			failSave?: (update: SoloCrewClaimUpdate) => boolean;
			device?: (dryRun: boolean) => SoloCrewCrewJoin | undefined;
		} = {},
	) {
		let record: SoloCrewClaimedAgent = claim;
		const saved: Array<SoloCrewClaimUpdate> = [];
		const steps: Array<'dry' | 'real'> = [];
		return {
			saved,
			steps,
			get record() {
				return record;
			},
			state: async (): Promise<SoloCrewState> => ({...(await fakeDesktop().state()), claimed: [record]}),
			saveClaim: async (id: string, update: SoloCrewClaimUpdate): Promise<SoloCrewState> => {
				structuredClone(update);
				assert.strictEqual(id, claim.id);
				if (options.failSave?.(update)) throw new Error('disk full');
				if (update.ownerId !== '100' || update.apiUrl !== API_URL) {
					throw new Error('This agent is being added to a crew by another account or on another server');
				}
				saved.push(update);
				record = {...record, ...update};
				const state = await fakeDesktop().state();
				return {...state, claimed: [record]};
			},
			joinCrewOnDevice: async (_id: string, {dryRun}: {readonly dryRun: boolean}): Promise<SoloCrewCrewJoin> => {
				steps.push(dryRun ? 'dry' : 'real');
				return options.device?.(dryRun) ?? (dryRun ? checked : joined);
			},
		};
	}

	const owned = {ownerId: '100', apiUrl: API_URL};
	const consent = {
		path: '/oauth2/authorize/consent',
		body: {client_id: '500', scope: 'bot', guild_id: '300', permissions: SPRITE_PERMISSIONS},
	};
	const channel = {path: '/guilds/300/channels', body: agentChannelBody('Writer', 'direct', '500')};

	it('checks on its Mac first, then adds the bot and makes its channel, then changes the setting', async () => {
		const desktop = fakeClaims();
		const server = fakeServer();
		const said: Array<string> = [];
		const wrote = await joinCrew(server.post, server.patch, desktop, joinRequest, {
			onChecked: (line) => said.push(line),
		});
		assert.strictEqual(wrote, joined.said);
		assert.deepStrictEqual(said, [checked.said]);
		assert.deepStrictEqual(desktop.steps, ['dry', 'real']);
		// A text channel with the bot's overwrite, as for an agent; its bot keeps its username.
		assert.deepStrictEqual(server.requests, [consent, channel]);
		assert.deepStrictEqual(server.patches, []);
		// Its crew with the first save, so the check on its Mac is for that crew.
		assert.deepStrictEqual(desktop.saved, [
			{account: 'writer-bot', botId: '500', guildId: '300', ownerId: '100', ownerName: 'someone', apiUrl: API_URL},
			{channelId: '400', ...owned},
		]);
	});

	it('stops before anything is sent when the check on its Mac does', async () => {
		const stopped: SoloCrewCrewJoin = {outcome: 'stopped', step: 'reload-mode', found: 'off', said: '"off"'};
		const desktop = fakeClaims({device: (dryRun) => (dryRun ? stopped : undefined)});
		const server = fakeServer();
		await assert.rejects(
			joinCrew(server.post, server.patch, desktop, joinRequest),
			(error: unknown) => error instanceof CrewJoinStopped && error.join === stopped,
		);
		assert.deepStrictEqual(server.requests, []);
		assert.deepStrictEqual(desktop.steps, ['dry']);
		assert.strictEqual(desktop.saved.length, 1);
	});

	it('continues after each failure without a second channel', async () => {
		for (const failing of ['/oauth2/authorize/consent', '/guilds/300/channels']) {
			const desktop = fakeClaims();
			const server = fakeServer({failOnce: failing});
			await assert.rejects(joinCrew(server.post, server.patch, desktop, joinRequest));
			assert.deepStrictEqual(desktop.steps, ['dry']);
			await joinCrew(server.post, server.patch, desktop, joinRequest);
			assert.strictEqual(server.channels, 1, failing);
			assert.strictEqual(desktop.record.channelId, '400');
		}
		// The change on its Mac failed once its channel was made: the next try adds the bot again, a bot
		// already there counting as added, and makes no channel.
		let fail = true;
		const write: SoloCrewCrewJoin = {outcome: 'stopped', step: 'write', found: null, said: 'The config changed.'};
		const desktop = fakeClaims({device: (dryRun) => (!dryRun && fail ? write : undefined)});
		const server = fakeServer();
		await assert.rejects(joinCrew(server.post, server.patch, desktop, joinRequest), CrewJoinStopped);
		fail = false;
		assert.strictEqual(await joinCrew(server.post, server.patch, desktop, joinRequest), joined.said);
		assert.deepStrictEqual(server.requests, [consent, channel, consent]);
		assert.deepStrictEqual(desktop.steps, ['dry', 'real', 'dry', 'real']);
	});

	it('saves a channel it couldn’t save on the next try first, for its own agent', async () => {
		let fail = true;
		const desktop = fakeClaims({failSave: (update) => fail && update.channelId !== undefined});
		const server = fakeServer();
		const state = new CrewJoinState();
		const post = postWhile(server.post, () => true);
		assert.strictEqual(await state.join(post, server.patch, desktop, joinRequest), false);
		assert.ok(state.setup.failure instanceof SpriteSaveError);
		assert.deepStrictEqual(state.setup.unsaved, {channelId: '400', ...owned});
		assert.strictEqual(state.step, 'server');
		assert.strictEqual(state.checked, checked.said);
		fail = false;
		assert.strictEqual(await state.join(post, server.patch, desktop, joinRequest), true);
		assert.strictEqual(server.channels, 1);
		assert.strictEqual(desktop.record.channelId, '400');
		assert.strictEqual(state.wrote, joined.said);
		assert.strictEqual(state.setup.unsaved, undefined);
		// One try at a time.
		const running = state.join(post, server.patch, desktop, joinRequest);
		assert.strictEqual(await state.join(post, server.patch, desktop, joinRequest), false);
		await running;
	});

	it('gives a result kept for one agent to that agent, never to the next agent’s try', async () => {
		const desktop = fakeClaims({failSave: (update) => update.channelId !== undefined});
		const server = fakeServer();
		const state = new CrewJoinState();
		await state.join(server.post, server.patch, desktop, joinRequest);
		const kept = state.setup.unsaved;
		assert.deepStrictEqual(kept, {channelId: '400', ...owned});
		const other = {...joinRequest, id: 'claim-2'};
		const saves: Array<[string, SoloCrewClaimUpdate]> = [];
		const otherDesktop = {
			...desktop,
			saveClaim: async (id: string, update: SoloCrewClaimUpdate) => {
				saves.push([id, update]);
				return {...(await fakeDesktop().state()), claimed: [{...claim, id, ...update}]};
			},
		};
		await state.join(server.post, server.patch, otherDesktop, other);
		assert.deepStrictEqual(saves[0], [claim.id, kept]);
		// Then the next agent's own: its account and crew, then its channel.
		assert.strictEqual(saves.length, 3);
		assert.ok(saves.slice(1).every(([id]) => id === 'claim-2'));
	});

	it('lets a result kept for an agent go once that agent isn’t claimed, and goes on', async () => {
		const desktop = fakeClaims({failSave: (update) => update.channelId !== undefined});
		const server = fakeServer();
		const state = new CrewJoinState();
		await state.join(server.post, server.patch, desktop, joinRequest);
		assert.deepStrictEqual(state.setup.unsaved, {channelId: '400', ...owned});
		const saves: Array<[string, SoloCrewClaimUpdate]> = [];
		const otherDesktop = {
			...desktop,
			// The first agent removed from SoloCrew meanwhile.
			state: async (): Promise<SoloCrewState> => ({...(await fakeDesktop().state()), claimed: []}),
			saveClaim: async (id: string, update: SoloCrewClaimUpdate) => {
				saves.push([id, update]);
				return {...(await fakeDesktop().state()), claimed: [{...claim, id, ...update}]};
			},
		};
		assert.strictEqual(
			await state.join(server.post, server.patch, otherDesktop, {...joinRequest, id: 'claim-2'}),
			true,
		);
		assert.strictEqual(saves.length, 2);
		assert.ok(saves.every(([id]) => id === 'claim-2'));
		assert.strictEqual(state.setup.unsaved, undefined);
	});

	it('stops the next agent’s try when a result kept for another can’t be saved, still kept for that one', async () => {
		const desktop = fakeClaims({failSave: (update) => update.channelId !== undefined});
		const server = fakeServer();
		const state = new CrewJoinState();
		await state.join(server.post, server.patch, desktop, joinRequest);
		const kept = state.setup.unsaved;
		const otherDesktop = {
			...desktop,
			saveClaim: async (id: string, update: SoloCrewClaimUpdate): Promise<SoloCrewState> => {
				if (id === claim.id) throw new Error('disk full');
				return {...(await fakeDesktop().state()), claimed: [{...claim, id, ...update}]};
			},
		};
		assert.strictEqual(
			await state.join(server.post, server.patch, otherDesktop, {...joinRequest, id: 'claim-2'}),
			false,
		);
		assert.ok(state.setup.failure instanceof SpriteSaveError);
		assert.deepStrictEqual(state.setup.unsaved, kept);
		// Its page says why, and its next try saves it first.
		assert.strictEqual(state.claimId, claim.id);
		// Nothing more was sent for either agent, or run on a Mac.
		assert.strictEqual(server.requests.length, 2);
		assert.deepStrictEqual(desktop.steps, ['dry']);
	});

	it('leaves an owner’s bot as it is: no other bot, no username', async () => {
		const desktop = fakeClaims();
		const server = fakeServer();
		await joinCrew(server.post, server.patch, desktop, joinRequest);
		assert.strictEqual(server.bots, 0);
		assert.ok(server.patches.every(({path}) => !path.startsWith('/oauth2/applications/')));
	});

	it('stops at consent for a bot only its owner can add, before its channel', async () => {
		const desktop = fakeClaims();
		const server = fakeServer();
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			if (path === '/oauth2/authorize/consent') {
				throw new HttpError({method: 'POST', path, status: 403, body: {code: 'BOT_IS_PRIVATE', message: 'Private'}});
			}
			return server.post<T>(path, body);
		};
		await assert.rejects(
			joinCrew(post, server.patch, desktop, joinRequest),
			(error: unknown) => error instanceof HttpError && failureCode(error) === APIErrorCodes.BOT_IS_PRIVATE,
		);
		assert.strictEqual(server.channels, 0);
		assert.deepStrictEqual(desktop.steps, ['dry']);
	});
});
