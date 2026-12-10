// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: adding a Steward on a paired Mac (DeviceStewardSetup): its name and resident rules, the devices
// the form offers, and the setup's server calls and resumption, against a fake Mac app and server.

import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {
	type DeviceStewardSetupRequest,
	DeviceStewardSetupState,
	residentMark,
	setUpDeviceSteward,
	stewardName,
} from '@app/features/solocrew/DeviceStewardSetup';
import {newBots} from '@app/features/solocrew/NewBots';
import {
	AGENT_CHANNEL_ALLOW,
	botUsername,
	isNameTaken,
	isSetUp,
	SPRITE_PERMISSIONS,
	type SpritePatch,
	type SpritePost,
	type SpritePut,
	shownUsername,
	typedUsername,
	UsernameRefused,
} from '@app/features/solocrew/SpriteSetup';
import type {
	SoloCrewDeviceRecord,
	SoloCrewDeviceSteward,
	SoloCrewDeviceStewardUpdate,
	SoloCrewSprite,
	SoloCrewState,
	SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const API_URL = 'https://chat.example.com/api/v10';
const MINI = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const STUDIO = '3c2b1a0f-9e8d-4c7b-a6f5-e4d3c2b1a0f9';
const CONFIG = '/Users/someone/SoloCrew/harness/claude/steward';
// What the Mac app takes in a device Steward's update; any other key, or one set to undefined, fails it.
const UPDATE_KEYS: Readonly<Record<keyof SoloCrewDeviceStewardUpdate, true>> = {
	id: true,
	device: true,
	name: true,
	claudeConfig: true,
	applicationId: true,
	botId: true,
	token: true,
	guildId: true,
	channelId: true,
	ownerId: true,
	ownerName: true,
	apiUrl: true,
	skipPermissions: true,
};

const request: DeviceStewardSetupRequest = {
	device: MINI,
	name: 'mini-steward',
	username: 'mini_steward',
	claudeConfig: CONFIG,
	guildId: '300',
	ownerId: '100',
	ownerName: 'someone',
	apiUrl: API_URL,
	skipPermissions: false,
};

// The bots to add (newBots) are the app's, shared by every test here, whose fakes reuse IDs: each starts
// without any.
beforeEach(() => {
	newBots.botsToAdd = [];
	newBots.botsToFinish = [];
	newBots.typedUsernames = {};
});

const RUNNING: SoloCrewStatus = {
	state: 'running',
	lastLines: null,
	attachCommand: 'ssh -t mini tmux attach',
	problem: null,
	reason: null,
	runningWithoutAsking: false,
	loginCommand: null,
};

/**
 * Records Stewards the way the Mac app merges them: a token only flips hasToken, and an unknown key, an
 * unknown ID, a second Steward for a device, another's name, another owner or server for a recorded bot,
 * or another bot while its window may be open is refused.
 */
function fakeDesktop(
	options: {failSave?: (update: SoloCrewDeviceStewardUpdate) => boolean; failStart?: () => boolean} = {},
) {
	const stewards = new Map<string, SoloCrewDeviceSteward>();
	const saved: Array<SoloCrewDeviceStewardUpdate> = [];
	const started: Array<string> = [];
	const stopped: Array<string> = [];
	const running = new Set<string>();
	let ids = 0;
	return {
		stewards,
		saved,
		started,
		stopped,
		running,
		state: async (): Promise<SoloCrewState> => ({
			workspace: '/Users/someone/SoloCrew',
			claudeConfigs: [],
			sprite: null,
			agents: [],
			stewards: [...stewards.values()],
			resident: null,
			claimed: [],
			git: {state: 'repository'},
			openAbHere: true,
		}),
		saveDeviceSteward: async (update: SoloCrewDeviceStewardUpdate): Promise<SoloCrewDeviceSteward> => {
			// The Mac app gets a copy, as IPC makes one; a MobX proxy can't be copied.
			structuredClone(update);
			for (const [key, value] of Object.entries(update)) {
				if (!Object.hasOwn(UPDATE_KEYS, key) || value === undefined) throw new Error('Invalid Steward update');
			}
			if (options.failSave?.(update)) throw new Error('disk full');
			const {id = `steward-${++ids}`, token, ...fields} = update;
			const current = stewards.get(id);
			if (update.id !== undefined && current === undefined) throw new Error('Unknown Steward');
			if (current === undefined && [...stewards.values()].some((other) => other.device === fields.device)) {
				throw new Error('That device has a Steward already');
			}
			if (current !== undefined && fields.device !== undefined && fields.device !== current.device) {
				throw new Error('A Steward stays on the device it was added on');
			}
			const hasBot = current !== undefined && (current.applicationId !== null || current.botId !== null);
			const otherOwner =
				(update.ownerId !== undefined && update.ownerId !== current?.ownerId) ||
				(update.apiUrl !== undefined && update.apiUrl !== current?.apiUrl);
			if (hasBot && otherOwner) throw new Error('This Steward was set up by another account or on another server');
			const name = fields.name ?? current?.name;
			if ([...stewards.values()].some((other) => other.id !== id && other.name === name)) {
				throw new Error('An agent, or another Steward, already has that name');
			}
			const newBot =
				current?.applicationId != null &&
				fields.applicationId !== undefined &&
				fields.applicationId !== current.applicationId;
			if (newBot && running.has(id)) throw new Error('Stop the Steward before giving it another bot');
			saved.push(update);
			const base: SoloCrewDeviceSteward = current ?? {
				id,
				name: '',
				claudeConfig: '',
				device: '',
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
			const steward: SoloCrewDeviceSteward = {...base, ...fields, id, hasToken: base.hasToken || token !== undefined};
			stewards.set(id, steward);
			return steward;
		},
		startDeviceSteward: async (id: string): Promise<SoloCrewStatus> => {
			if (options.failStart?.()) throw new Error('Unknown Steward');
			started.push(id);
			running.add(id);
			return RUNNING;
		},
		stopDeviceSteward: async (id: string): Promise<SoloCrewStatus> => {
			stopped.push(id);
			running.delete(id);
			return {...RUNNING, state: 'stopped', attachCommand: ''};
		},
	};
}

/**
 * Answers like the API and remembers what it made, recording a PUT with the posts; `failOnce` fails the first request to that path, and
 * `refuseUsername` refuses that username as one changed too often. PATCHes, the bot's username, are kept
 * apart from the other requests.
 */
function fakeServer(options: {failOnce?: string; refuseUsername?: string} = {}) {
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
		if (path === '/guilds/300/channels') return {id: String(400 + channels++)} as T;
		throw new Error(`unexpected request ${path}`);
	};
	const put: SpritePut = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		requests.push({path, body});
		return undefined as T;
	};
	const patch: SpritePatch = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
		patches.push({path, body});
		const bot = /^\/oauth2\/applications\/(\d+)\/bot$/.exec(path);
		if (bot !== null && body.username === options.refuseUsername) {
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
		if (bot !== null) return {id: bot[1], username: body.username} as T;
		throw new Error(`unexpected request ${path}`);
	};
	return {
		post,
		patch,
		put,
		/** The post, the patch and the put, in the order the setup takes them. */
		calls: [post, patch, put] as const,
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

const device = (id: string, name: string): SoloCrewDeviceRecord => ({
	id,
	name,
	address: `${name}.tailnet.example`,
	user: 'someone',
	hostKey: `SHA256:${'A'.repeat(43)}`,
	pairedAt: '2026-12-01T00:00:00.000Z',
});

/** A device Steward as the Mac app gives it, set up unless `fields` say otherwise. */
function steward(fields: Partial<SoloCrewDeviceSteward> = {}): SoloCrewDeviceSteward {
	return {
		id: 'steward-1',
		name: 'mini-steward',
		claudeConfig: CONFIG,
		device: MINI,
		applicationId: '200',
		botId: '200',
		guildId: '300',
		channelId: '400',
		ownerId: '100',
		ownerName: 'someone',
		apiUrl: API_URL,
		skipPermissions: false,
		hasToken: true,
		...fields,
	};
}

describe('stewardName', () => {
	it('names a device’s Steward after the device', () => {
		assert.strictEqual(stewardName('mini'), 'mini-steward');
		assert.strictEqual(stewardName('Mac mini'), 'Mac mini-steward');
	});
});

describe('isNameTaken', () => {
	it('takes the Steward window’s name as written, and the others ignoring case and Unicode form', () => {
		assert.strictEqual(isNameTaken('steward', []), true);
		// tmux compares the window's name exactly, so only another record's name stops this one.
		assert.strictEqual(isNameTaken('Steward', []), false);
		assert.strictEqual(isNameTaken('Steward', [{name: 'steward'}]), true);
		// Café composed, then decomposed and in capitals: one folder on the Mac's disk.
		assert.strictEqual(isNameTaken('CAFÉ', [{name: 'café'}]), true);
		assert.strictEqual(isNameTaken('mini-steward', [{name: 'studio-steward'}, {name: 'Scout'}]), false);
	});
});

describe('residentMark', () => {
	// This Mac's Steward has no ID or device, so newBots knows it as `local`.
	const {id: _id, device: _device, ...fields} = steward();
	const sprite: SoloCrewSprite = {...fields, name: 'Steward', guildCreated: false};
	it('offers Make resident for a set-up Steward and says Resident for the one marked', () => {
		assert.strictEqual(residentMark(sprite, 'local', null), 'offer');
		assert.strictEqual(residentMark(steward(), 'steward-1', null), 'offer');
		assert.strictEqual(residentMark(steward(), 'steward-1', 'steward-1'), 'resident');
		assert.strictEqual(residentMark(sprite, 'local', 'steward-1'), 'offer');
		assert.strictEqual(residentMark(sprite, 'local', 'local'), 'resident');
	});

	it('offers nothing for a Steward that isn’t set up, but keeps saying Resident for one marked', () => {
		for (const unfinished of [{hasToken: false}, {guildId: null}, {channelId: null}]) {
			assert.strictEqual(residentMark(steward(unfinished), 'steward-1', null), null);
			assert.strictEqual(residentMark(steward(unfinished), 'steward-1', 'steward-1'), 'resident');
		}
		assert.strictEqual(residentMark(null, 'local', null), null);
	});

	it('offers nothing for a Steward whose new bot is yet to join its crew, but keeps saying Resident', () => {
		newBots.botsToAdd = ['steward-1', 'local'];
		assert.strictEqual(residentMark(steward(), 'steward-1', null), null);
		assert.strictEqual(residentMark(steward(), 'steward-1', 'steward-1'), 'resident');
		assert.strictEqual(residentMark(sprite, 'local', null), null);
		assert.strictEqual(residentMark(sprite, 'local', 'local'), 'resident');
	});
});

describe('DeviceStewardSetupState.offered', () => {
	const THIRD = '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d';
	const devices = [device(MINI, 'mini'), device(STUDIO, 'studio'), device(THIRD, 'third')];
	const account = {ownerId: '100', apiUrl: API_URL};
	const ids = (offered: ReadonlyArray<SoloCrewDeviceRecord>) => offered.map((offer) => offer.id);

	it('offers the devices without a Steward, and one with this account’s unfinished Steward to finish', () => {
		const creation = new DeviceStewardSetupState();
		assert.deepStrictEqual(ids(creation.offered(devices, [], account)), [MINI, STUDIO, THIRD]);
		const unfinished = steward({id: 'steward-2', device: STUDIO, channelId: null});
		assert.deepStrictEqual(ids(creation.offered(devices, [steward(), unfinished], account)), [STUDIO, THIRD]);
		assert.partialDeepStrictEqual(creation.continued([unfinished], {...account, device: STUDIO}), {id: 'steward-2'});
		assert.strictEqual(creation.continued([steward()], {...account, device: MINI}), undefined);
	});

	it('leaves out a device whose Steward is another account’s or on another server, set up or not', () => {
		const creation = new DeviceStewardSetupState();
		const others = [
			steward({ownerId: '101', channelId: null}),
			steward({id: 'steward-2', device: STUDIO, apiUrl: 'https://other.example.com/api/v10', hasToken: false}),
		];
		assert.deepStrictEqual(ids(creation.offered(devices, others, account)), [THIRD]);
	});
});

describe('setUpDeviceSteward', () => {
	it('saves the Steward, makes its bot, adds it to the crew and gives it a private text channel', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		const made = await setUpDeviceSteward(server.post, server.patch, server.put, desktop, request);
		assert.deepStrictEqual(server.requests, [
			{path: '/oauth2/applications', body: {name: 'mini-steward', redirect_uris: [], username: 'mini_steward'}},
			{
				path: '/oauth2/authorize/consent',
				body: {client_id: '200', scope: 'bot', guild_id: '300', permissions: SPRITE_PERMISSIONS},
			},
			// A text channel named after it, as this Mac's Steward's: kept from the crew but for its owner and its bot.
			{
				path: '/guilds/300/channels',
				body: {
					name: 'mini-steward',
					type: 0,
					permission_overwrites: [
						{id: '300', type: 0, deny: '1024'},
						{id: '100', type: 1, allow: SPRITE_PERMISSIONS},
						{id: '200', type: 1, allow: AGENT_CHANNEL_ALLOW},
					],
				},
			},
		]);
		// And the username the form asked for, before its channel, on every try.
		assert.deepStrictEqual(server.patches, [{path: '/oauth2/applications/200/bot', body: {username: 'mini_steward'}}]);
		assert.partialDeepStrictEqual(made, {device: MINI, applicationId: '200', guildId: '300', channelId: '400'});
		assert.strictEqual(made.hasToken, true);
		// The first save, before any request, then each server result with its owner, never guildCreated.
		assert.deepStrictEqual(desktop.saved, [
			{
				device: MINI,
				name: 'mini-steward',
				claudeConfig: CONFIG,
				ownerId: '100',
				ownerName: 'someone',
				apiUrl: API_URL,
				skipPermissions: false,
			},
			{
				id: made.id,
				applicationId: '200',
				botId: '200',
				token: '200.bot-token.for-tests-only',
				ownerId: '100',
				apiUrl: API_URL,
			},
			{id: made.id, guildId: '300', ownerId: '100', apiUrl: API_URL},
			{id: made.id, channelId: '400', ownerId: '100', apiUrl: API_URL},
		]);
	});

	it('continues a Steward by its ID without a second bot or channel', async () => {
		const desktop = fakeDesktop();
		await assert.rejects(setUpDeviceSteward(...fakeServer({failOnce: '/guilds/300/channels'}).calls, desktop, request));
		const [unfinished] = desktop.stewards.values();
		const server = fakeServer();
		const made = await setUpDeviceSteward(server.post, server.patch, server.put, desktop, request, {id: unfinished.id});
		assert.deepStrictEqual(
			server.requests.map(({path}) => path),
			['/oauth2/authorize/consent', '/guilds/300/channels'],
		);
		assert.strictEqual(made.id, unfinished.id);
		assert.strictEqual(desktop.stewards.size, 1);
	});

	it('saves another Steward’s kept result for it once, and lets it go when the Mac app refuses it', async () => {
		let refusing = false;
		const desktop = fakeDesktop({failSave: (update) => refusing && update.id === 'steward-1'});
		const other = await desktop.saveDeviceSteward({
			device: STUDIO,
			name: 'studio-steward',
			claudeConfig: CONFIG,
			ownerId: '100',
			apiUrl: API_URL,
		});
		const bot = {applicationId: '250', botId: '250', token: '250.kept', ownerId: '100', apiUrl: API_URL};
		let replayed = 0;
		const onReplayed = () => replayed++;
		const made = await setUpDeviceSteward(...fakeServer().calls, desktop, request, {
			unsaved: {id: other.id, ...bot},
			stewards: [other],
			onReplayed,
		});
		assert.partialDeepStrictEqual(desktop.stewards.get(other.id), {applicationId: '250', hasToken: true});
		assert.partialDeepStrictEqual(made, {device: MINI, channelId: '400'});
		// Refused, it doesn't hold this Steward up: it is let go.
		refusing = true;
		const again = await setUpDeviceSteward(...fakeServer().calls, desktop, request, {
			id: made.id,
			unsaved: {id: other.id, guildId: '300', ownerId: '100', apiUrl: API_URL},
			stewards: [...desktop.stewards.values()],
			onReplayed,
		});
		assert.strictEqual(again.id, made.id);
		assert.strictEqual(desktop.stewards.get(other.id)?.guildId, null);
		assert.strictEqual(replayed, 2);
	});

	it('lets another Steward’s kept bot go unsaved when that Steward has its channel already', async () => {
		const desktop = fakeDesktop();
		const other = await desktop.saveDeviceSteward({
			device: STUDIO,
			name: 'studio-steward',
			claudeConfig: CONFIG,
			ownerId: '100',
			apiUrl: API_URL,
		});
		await desktop.saveDeviceSteward({
			id: other.id,
			applicationId: '240',
			botId: '240',
			token: '240.lost',
			guildId: '300',
			channelId: '450',
		});
		const known = desktop.stewards.get(other.id);
		assert.ok(known !== undefined);
		// Its token was lost and a try made it another bot that never reached its crew.
		const kept = {id: other.id, applicationId: '250', botId: '250', token: '250.kept', ownerId: '100', apiUrl: API_URL};
		await setUpDeviceSteward(...fakeServer().calls, desktop, request, {unsaved: kept, stewards: [known]});
		assert.strictEqual(desktop.stewards.get(other.id)?.applicationId, '240');
	});
});

describe('DeviceStewardSetupState', () => {
	for (const path of ['/oauth2/applications', '/oauth2/authorize/consent', '/guilds/300/channels']) {
		it(`continues the Steward on the device after ${path} failed, without a second bot, channel or Steward`, async () => {
			const creation = new DeviceStewardSetupState();
			const desktop = fakeDesktop();
			const server = fakeServer({failOnce: path});
			assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
			assert.notStrictEqual(creation.setup.error, null);
			assert.strictEqual(creation.created, null);
			assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), true);
			assert.strictEqual(server.bots, 1);
			assert.strictEqual(server.channels, 1);
			assert.strictEqual(desktop.stewards.size, 1);
			const [made] = desktop.stewards.values();
			assert.deepStrictEqual(desktop.started, [made.id]);
			assert.partialDeepStrictEqual(creation.created, {id: made.id, device: MINI, channelId: '400'});
		});
	}

	it('saves first what the Mac app could not save, then goes on without another bot', async () => {
		let failing = true;
		const creation = new DeviceStewardSetupState();
		const desktop = fakeDesktop({failSave: (update) => failing && update.token !== undefined});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		assert.match(creation.setup.error ?? '', /^Could not save the Steward on this Mac: disk full\.$/);
		assert.deepStrictEqual(
			server.requests.map(({path}) => path),
			['/oauth2/applications'],
		);
		// The form keeps the name the bot was made with, saved or not.
		assert.partialDeepStrictEqual(creation.continued((await desktop.state()).stewards, request), {
			applicationId: '200',
		});
		failing = false;
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), true);
		assert.strictEqual(server.bots, 1);
		assert.partialDeepStrictEqual(creation.created, {applicationId: '200', hasToken: true, channelId: '400'});
	});

	it('starts again what a failed start left set up, only adding its bot again', async () => {
		let failing = true;
		const creation = new DeviceStewardSetupState();
		const desktop = fakeDesktop({failStart: () => failing});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		// Set up now, it is still the one Try again continues there, and its device stays offered.
		const {stewards} = await desktop.state();
		assert.deepStrictEqual(
			creation.offered([device(MINI, 'mini')], stewards, request).map((offer) => offer.id),
			[MINI],
		);
		const requests = server.requests.length;
		failing = false;
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), true);
		assert.deepStrictEqual(
			server.requests.slice(requests).map(({path}) => path),
			['/oauth2/authorize/consent'],
		);
		assert.strictEqual(desktop.stewards.size, 1);
		assert.strictEqual(desktop.started.length, 1);
	});

	it('gives its bot the username the form shows on every try, one typed before Try again included', async () => {
		let failing = true;
		const creation = new DeviceStewardSetupState();
		const desktop = fakeDesktop({failStart: () => failing});
		const server = fakeServer();
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		failing = false;
		const typed = {...request, username: 'Mini_Bot', usernameTyped: true};
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, typed), true);
		assert.deepStrictEqual(
			server.patches.map(({body}) => body),
			[{username: 'mini_steward'}, {username: 'Mini_Bot'}],
		);
		assert.strictEqual(server.bots, 1);
		// The form opened again keeps what was typed.
		assert.partialDeepStrictEqual(creation.request, {username: 'Mini_Bot', usernameTyped: true});
	});

	it('shows the form after a restart the username typed for the Steward’s bot, which Try again sends', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/guilds/300/channels'});
		const typed = {...request, username: 'Mini_Bot', usernameTyped: true};
		assert.strictEqual(await new DeviceStewardSetupState().create(...server.calls, desktop, typed), false);
		// A restart forgets the window's memory, its last try included, not what the app's storage kept (newBots).
		const restarted = new DeviceStewardSetupState();
		const continued = restarted.continued((await desktop.state()).stewards, request);
		const held = typedUsername(null, restarted.request, continued, request);
		assert.strictEqual(held, 'Mini_Bot');
		assert.notStrictEqual(shownUsername(held, request.name), botUsername(request.name));
		const asked = {...request, username: shownUsername(held, request.name), usernameTyped: held !== null};
		assert.strictEqual(await restarted.create(...server.calls, desktop, asked), true);
		assert.deepStrictEqual(
			server.patches.map(({body}) => body),
			[{username: 'Mini_Bot'}, {username: 'Mini_Bot'}],
		);
		assert.strictEqual(server.bots, 1);
		// Set up, it isn't kept any more.
		assert.deepStrictEqual(newBots.typedUsernames, {});
	});

	it('stops at a username the server refuses before making the channel, so the device stays offered', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({refuseUsername: 'mini_steward'});
		const creation = new DeviceStewardSetupState();
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		assert.ok(creation.setup.failure instanceof UsernameRefused);
		assert.strictEqual(server.channels, 0);
		const studio = {...request, device: STUDIO, name: 'studio-steward', username: 'studio_steward'};
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, studio), true);
		// Its setup didn't finish, so a form that knows nothing of the try, as after a restart, offers it.
		const {stewards} = await desktop.state();
		assert.deepStrictEqual(
			new DeviceStewardSetupState()
				.offered([device(MINI, 'mini'), device(STUDIO, 'studio')], stewards, request)
				.map((offer) => offer.id),
			[MINI],
		);
	});

	it('keeps a Steward unfinished when the try that saves its late channel stops before the username', async () => {
		// The Mac app refuses each update carrying this field.
		let refused: keyof SoloCrewDeviceStewardUpdate | null = 'channelId';
		const desktop = fakeDesktop({failSave: (update) => refused !== null && update[refused] !== undefined});
		const server = fakeServer();
		const creation = new DeviceStewardSetupState();
		// The server made the channel, but the Mac app couldn't save it.
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		assert.partialDeepStrictEqual(creation.setup.unsaved, {channelId: '400'});
		// The next try saves it first, then the Mac app refuses the settings, before any request.
		refused = 'name';
		const requests = server.requests.length;
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		assert.strictEqual(server.requests.length, requests);
		const [mini] = desktop.stewards.values();
		assert.strictEqual(mini.channelId, '400');
		assert.deepStrictEqual(newBots.botsToFinish, [mini.id]);
		assert.strictEqual(isSetUp(mini), false);
		// So its device is still offered after a Steward is set up on another device.
		refused = null;
		const studio = {...request, device: STUDIO, name: 'studio-steward', username: 'studio_steward'};
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, studio), true);
		const devices = [device(MINI, 'mini'), device(STUDIO, 'studio')];
		assert.deepStrictEqual(
			creation.offered(devices, (await desktop.state()).stewards, request).map((offer) => offer.id),
			[MINI],
		);
		// Its next try only adds the bot again and gives its username: no second channel.
		const before = server.requests.length;
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), true);
		assert.deepStrictEqual(
			server.requests.slice(before).map(({path}) => path),
			['/oauth2/authorize/consent'],
		);
		assert.deepStrictEqual(newBots.botsToFinish, []);
		assert.strictEqual(desktop.stewards.get(mini.id)?.channelId, '400');
		assert.deepStrictEqual(creation.offered(devices, (await desktop.state()).stewards, request), []);
	});

	it('keeps the name a try made the bot with, refusing another before any request', async () => {
		const creation = new DeviceStewardSetupState();
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/oauth2/authorize/consent'});
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		const requests = server.requests.length;
		assert.strictEqual(
			await creation.create(server.post, server.patch, server.put, desktop, {...request, name: 'renamed'}),
			false,
		);
		assert.match(creation.setup.error ?? '', /already made as mini-steward/u);
		assert.strictEqual(server.requests.length, requests);
		// Before its bot is made, another name is the Steward's.
		const renamed = new DeviceStewardSetupState();
		const before = fakeDesktop();
		const failing = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(await renamed.create(failing.post, failing.patch, failing.put, before, request), false);
		assert.strictEqual(
			await renamed.create(failing.post, failing.patch, failing.put, before, {...request, name: 'mini'}),
			true,
		);
		assert.strictEqual(before.stewards.size, 1);
		assert.partialDeepStrictEqual(renamed.created, {name: 'mini'});
	});

	it('stops a Steward whose token was lost before giving it another bot', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer();
		assert.strictEqual(
			await new DeviceStewardSetupState().create(server.post, server.patch, server.put, desktop, request),
			true,
		);
		const [made] = desktop.stewards.values();
		desktop.stewards.set(made.id, {...made, hasToken: false}); // Its .env went missing while it ran.
		assert.strictEqual(
			await new DeviceStewardSetupState().create(server.post, server.patch, server.put, desktop, request),
			true,
		);
		assert.deepStrictEqual(desktop.stopped, [made.id]);
		assert.partialDeepStrictEqual(desktop.stewards.get(made.id), {applicationId: '201', hasToken: true});
		assert.strictEqual(server.channels, 1);
		// No second channel: the new bot gets the bot's overwrite on the one it has, which the crew can't see.
		assert.deepStrictEqual(server.requests.at(-1), {
			path: '/channels/400/permissions/201',
			body: {type: 1, allow: AGENT_CHANNEL_ALLOW},
		});
	});

	it('still finishes a Steward whose new bot never joined its crew, after a try on another device and a restart', async () => {
		const desktop = fakeDesktop();
		// Set up on bot 199, until its .env went missing.
		desktop.stewards.set('mini', steward({id: 'mini', applicationId: '199', botId: '199', hasToken: false}));
		const server = fakeServer({failOnce: '/oauth2/authorize/consent'});
		const creation = new DeviceStewardSetupState();
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, request), false);
		// Saved with its new bot, it looks set up; then a try on another device is the one the last try saved.
		const studio = {...request, device: STUDIO, name: 'studio-steward'};
		assert.strictEqual(await creation.create(server.post, server.patch, server.put, desktop, studio), true);
		// A restart forgets the window's memory, but not what the app's storage kept (newBots).
		const restarted = new DeviceStewardSetupState();
		const {stewards} = await desktop.state();
		const devices = [device(MINI, 'mini'), device(STUDIO, 'studio')];
		assert.deepStrictEqual(
			restarted.offered(devices, stewards, request).map((offer) => offer.id),
			[MINI],
		);
		const requests = server.requests.length;
		assert.strictEqual(await restarted.create(server.post, server.patch, server.put, desktop, request), true);
		// Only the invite again, for the bot made the first time, and its overwrite on the Steward's channel.
		assert.deepStrictEqual(
			server.requests.slice(requests).map(({path, body}) => `${path} ${body.client_id ?? body.allow}`),
			['/oauth2/authorize/consent 200', `/channels/400/permissions/200 ${AGENT_CHANNEL_ALLOW}`],
		);
		assert.deepStrictEqual(newBots.botsToAdd, []);
		assert.deepStrictEqual(restarted.offered(devices, (await desktop.state()).stewards, request), []);
	});

	it('leaves another account’s Steward on the device alone', async () => {
		const desktop = fakeDesktop();
		const server = fakeServer({failOnce: '/oauth2/applications'});
		assert.strictEqual(
			await new DeviceStewardSetupState().create(server.post, server.patch, server.put, desktop, request),
			false,
		);
		const other = new DeviceStewardSetupState();
		const asked = {...request, ownerId: '101', ownerName: 'someone-else'};
		assert.strictEqual(await other.create(server.post, server.patch, server.put, desktop, asked), false);
		assert.match(other.setup.error ?? '', /That device has a Steward already/);
		assert.strictEqual(server.bots, 0);
	});
});
