// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {HttpError} from '@app/features/platform/types/EndpointError';
import {
	ForumConversionState,
	hasOwnAudience,
	oldChannelName,
	removeBotOverwrite,
	renameOldChannel,
} from '@app/features/solocrew/ForumConversion';
import {soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {agentChannelBody, agentEdit, postWhile, removeWhile, type SpritePost} from '@app/features/solocrew/SpriteSetup';
import {agentRestarts} from '@app/features/solocrew/SpriteSetupState';
import type {
	SoloCrewAgent,
	SoloCrewAgentUpdate,
	SoloCrewSpriteState,
	SoloCrewState,
	SoloCrewStatus,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/** A set-up agent on a text channel: bot 200 in crew 300, channel 400. */
const writer: SoloCrewAgent = {
	id: 'agent-1',
	name: 'Writer',
	harness: 'claude',
	maxSessions: null,
	claudeConfig: '/Users/someone/.claude',
	mainFolder: '/Users/someone/SoloCrew/workspace/Writer',
	extraFolders: [],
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

/** The form's save with Forum chosen, and its other edits. */
const edit = agentEdit(writer, {
	...writer,
	chatMode: 'forum',
	model: 'sonnet',
	effort: 'high',
	extraFolders: ['/Users/someone/Notes'],
	skipPermissions: true,
});

function status(state: SoloCrewSpriteState): SoloCrewStatus {
	return {
		state,
		lastLines: null,
		attachCommand: '',
		problem: null,
		reason: null,
		runningWithoutAsking: null,
		loginCommand: null,
	};
}

/** The Mac app, which records the agent as it merges saves, and every call in `log`. */
function fakeMac(
	options: {
		failSave?: () => boolean;
		failStop?: () => boolean;
		failRestart?: () => boolean;
		restartedState?: () => SoloCrewSpriteState;
		stoppedState?: () => SoloCrewSpriteState;
	} = {},
) {
	const log: Array<string> = [];
	const saved: Array<SoloCrewAgentUpdate> = [];
	const agents = new Map([[writer.id, writer]]);
	return {
		log,
		saved,
		agents,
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
		saveAgent: async (update: SoloCrewAgentUpdate): Promise<SoloCrewAgent> => {
			// The Mac app gets a copy, as IPC makes one; a MobX proxy can't be copied.
			structuredClone(update);
			log.push('save');
			if (options.failSave?.()) throw new Error('disk full');
			const current = agents.get(update.id ?? '');
			if (current === undefined) throw new Error('Unknown agent');
			const next: SoloCrewAgent = {...current, ...update, id: current.id};
			// A channel is a text channel or a forum for good, as the Mac app holds it.
			if (next.channelId === current.channelId && (next.chatMode === 'forum') !== (current.chatMode === 'forum')) {
				throw new Error('Switching to or from Forum needs a new channel');
			}
			saved.push(update);
			agents.set(next.id, next);
			return next;
		},
		stopAgent: async (_id: string): Promise<SoloCrewStatus> => {
			log.push('stop');
			if (options.failStop?.()) throw new Error('tmux failed');
			return status(options.stoppedState?.() ?? 'stopped');
		},
		startAgent: async (_id: string): Promise<SoloCrewStatus> => {
			log.push('start');
			return status('running');
		},
		restartAgent: async (_id: string): Promise<SoloCrewStatus> => {
			log.push('restart');
			if (options.failRestart?.()) throw new Error('This Mac couldn’t reach the agent’s device to stop it');
			return status(options.restartedState?.() ?? 'running');
		},
	};
}

/**
 * The server: makes forums 500, 501…, and logs each call in `log` with what it sent. A call in
 * `refuseOnce` is refused once, one in `gone` answers that the channel isn't there.
 */
function fakeServer(log: Array<string>) {
	const sent: Array<{call: string; body: Record<string, unknown>}> = [];
	const refuseOnce = new Set<string>();
	const gone = new Set<string>();
	let forums = 0;
	const send =
		(method: 'POST' | 'PATCH' | 'DELETE'): SpritePost =>
		async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			const call = `${method} ${path}`;
			log.push(call);
			sent.push({call, body});
			if (refuseOnce.delete(call)) {
				throw new HttpError({method, path, status: 403, body: {message: 'Missing Permissions'}});
			}
			if (gone.has(call)) throw new HttpError({method, path, status: 404, body: {message: 'Unknown Channel'}});
			if (call === 'POST /guilds/300/channels') return {id: String(500 + forums++)} as T;
			return {} as T;
		};
	return {
		post: send('POST'),
		patch: send('PATCH'),
		remove: (path: string) => send('DELETE')(path, {}),
		sent,
		refuseOnce,
		gone,
		get forums() {
			return forums;
		},
	};
}

describe('ForumConversionState', () => {
	it('stops the agent, makes the forum, saves it, renames the old channel and restarts the agent, in that order', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		const moving = new ForumConversionState();
		agentRestarts.need(writer.id); // An earlier edit asked for a restart, which the move makes.
		const moved = await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer');
		assert.deepStrictEqual(mac.log, [
			'stop',
			'POST /guilds/300/channels',
			'save',
			'PATCH /channels/400',
			'DELETE /channels/400/permissions/200',
			'restart',
		]);
		assert.deepStrictEqual(server.sent[0]?.body, agentChannelBody('writer', 'forum', '200'));
		assert.partialDeepStrictEqual(server.sent[0]?.body, {type: 15, default_auto_archive_duration: 10080});
		assert.deepStrictEqual(server.sent[1]?.body, {name: 'writer-old'});
		// One save: the new channel, Forum and the form's other edits.
		assert.deepStrictEqual(mac.saved, [{...edit, channelId: '500', chatMode: 'forum'}]);
		assert.partialDeepStrictEqual(moved, {
			channelId: '500',
			chatMode: 'forum',
			model: 'sonnet',
			effort: 'high',
			extraFolders: ['/Users/someone/Notes'],
			skipPermissions: true,
		});
		assert.deepStrictEqual([moving.error, moving.pendingRename, moving.running], [null, null, false]);
		assert.strictEqual(agentRestarts.ids.has(writer.id), false);
		// The channel settings' agents follow the move, whichever form started it.
		assert.strictEqual(
			soloCrewAgents.agents.find((agent) => agent.id === writer.id),
			moved,
		);
	});

	it('a retry after the save failed saves the kept forum instead of making another', async () => {
		let failing = true;
		const mac = fakeMac({failSave: () => failing});
		const server = fakeServer(mac.log);
		const moving = new ForumConversionState();
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'), null);
		assert.strictEqual(moving.error, 'Could not save the agent on this Mac: disk full.');
		assert.partialDeepStrictEqual(mac.agents.get(writer.id), {channelId: '400', chatMode: 'direct'});
		failing = false;
		mac.log.length = 0;
		// Settings changed before Try again go with the kept forum.
		const moved = await moving.run(
			server.post,
			server.patch,
			server.remove,
			mac,
			writer,
			{...edit, effort: 'low'},
			'writer',
		);
		assert.deepStrictEqual(mac.log, ['save', 'PATCH /channels/400', 'DELETE /channels/400/permissions/200', 'restart']);
		assert.strictEqual(server.forums, 1);
		assert.partialDeepStrictEqual(moved, {channelId: '500', chatMode: 'forum', effort: 'low'});
		assert.strictEqual(moving.error, null);
	});

	it('moves once when Save is pressed twice, and a form opened before the move makes no second forum', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		const moving = new ForumConversionState();
		const [first, second] = await Promise.all([
			moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'),
			moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'),
		]);
		assert.partialDeepStrictEqual(first, {channelId: '500'});
		assert.strictEqual(second, null);
		// Another form still holds the agent on its text channel, whose name now ends in -old.
		const later = await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer-old');
		assert.partialDeepStrictEqual(later, {channelId: '500', chatMode: 'forum'});
		// On its forum already, it is only started.
		assert.strictEqual(mac.log.at(-1), 'start');
		assert.strictEqual(server.forums, 1);
		assert.strictEqual(mac.saved.length, 1);
	});

	it('makes nothing when the stop fails', async () => {
		const mac = fakeMac({failStop: () => true});
		const server = fakeServer(mac.log);
		const moving = new ForumConversionState();
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'), null);
		assert.strictEqual(moving.error, 'tmux failed');
		assert.deepStrictEqual(mac.log, ['stop']);
		assert.deepStrictEqual(mac.saved, []);
	});

	it('makes nothing when the agent’s window is still up after the stop', async () => {
		const mac = fakeMac({stoppedState: () => 'running'});
		const server = fakeServer(mac.log);
		const moving = new ForumConversionState();
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'), null);
		assert.strictEqual(
			moving.error,
			'The agent’s window didn’t close, so it would stay on its old channel; stop it, then try again.',
		);
		assert.deepStrictEqual(mac.log, ['stop']);
		assert.deepStrictEqual(mac.saved, []);
		// Nor when its device doesn't answer, where the window may be up still.
		const away = fakeMac({stoppedState: () => 'unreachable'});
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, away, writer, edit, 'writer'), null);
		assert.match(moving.error ?? '', /can’t reach the agent’s device to stop it/);
		assert.deepStrictEqual(away.saved, []);
	});

	it('restarts the agent it moved, so a Start pressed while the forum was made doesn’t keep it on the old channel', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			const answer = await server.post<T>(path, body);
			await mac.startAgent(writer.id); // Pressed on the Agents tab while the server made the forum.
			return answer;
		};
		const moving = new ForumConversionState();
		const moved = await moving.run(post, server.patch, server.remove, mac, writer, edit, 'writer');
		assert.partialDeepStrictEqual(moved, {channelId: '500', chatMode: 'forum'});
		assert.deepStrictEqual(mac.log, [
			'stop',
			'POST /guilds/300/channels',
			'start',
			'save',
			'PATCH /channels/400',
			'DELETE /channels/400/permissions/200',
			'restart',
		]);
	});

	it('restarts the agent again on the next try when the move’s restart failed', async () => {
		let fail = true;
		let restarted: SoloCrewSpriteState = 'unreachable';
		const mac = fakeMac({failRestart: () => fail, restartedState: () => restarted});
		const server = fakeServer(mac.log);
		const moving = new ForumConversionState();
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'), null);
		assert.match(moving.error ?? '', /couldn’t reach the agent’s device/);
		// Its device out of reach once its stop was made: an answer, not an error, and still a failure.
		fail = false;
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'), null);
		assert.match(moving.error ?? '', /can’t reach the agent’s device to start it/);
		restarted = 'running';
		// Saved on the forum already, so it isn't moved again, but its old window may still run: restarted.
		const moved = await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer');
		assert.partialDeepStrictEqual(moved, {channelId: '500', chatMode: 'forum'});
		assert.deepStrictEqual(
			mac.log.filter((step) => step === 'start' || step === 'restart'),
			['restart', 'restart', 'restart'],
		);
		assert.strictEqual(server.forums, 1);
	});

	it('keeps the agent stopped with the error when the crew refuses the forum, and Try again continues', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		server.refuseOnce.add('POST /guilds/300/channels');
		const moving = new ForumConversionState();
		assert.strictEqual(await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'), null);
		assert.strictEqual(moving.error, 'Missing Permissions');
		assert.deepStrictEqual(mac.log, ['stop', 'POST /guilds/300/channels']);
		assert.deepStrictEqual(mac.saved, []);
		assert.partialDeepStrictEqual(
			await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer'),
			{
				channelId: '500',
			},
		);
		assert.strictEqual(server.forums, 1);
	});

	it('a failed rename still finishes the move, and the rename can be retried alone', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		server.refuseOnce.add('PATCH /channels/400');
		const moving = new ForumConversionState();
		const moved = await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer');
		assert.partialDeepStrictEqual(moved, {channelId: '500', chatMode: 'forum'});
		assert.deepStrictEqual(mac.log, [
			'stop',
			'POST /guilds/300/channels',
			'save',
			'PATCH /channels/400',
			'DELETE /channels/400/permissions/200',
			'restart',
		]);
		assert.strictEqual(moving.error, null);
		assert.deepStrictEqual(moving.pendingRename, {
			agentId: writer.id,
			channelId: '400',
			name: 'writer',
			renamed: false,
			botId: null,
			reason: 'Missing Permissions',
		});
		mac.log.length = 0;
		await moving.retryRename(server.patch, server.remove);
		assert.deepStrictEqual(mac.log, ['PATCH /channels/400']);
		assert.deepStrictEqual(server.sent.at(-1)?.body, {name: 'writer-old'});
		assert.deepStrictEqual([moving.pendingRename, moving.renaming], [null, false]);
	});

	it('stops at the next call when the account or server changes, keeping the forum the server made', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		let signedIn = true;
		const post: SpritePost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
			const answer = await server.post<T>(path, body);
			signedIn = false; // The user switched accounts while this answer was on its way.
			return answer;
		};
		const moving = new ForumConversionState();
		const current = () => signedIn;
		const moved = await moving.run(
			postWhile(post, current),
			postWhile(server.patch, current),
			removeWhile(server.remove, current),
			mac,
			writer,
			edit,
			'writer',
		);
		assert.partialDeepStrictEqual(moved, {channelId: '500', chatMode: 'forum'});
		// The rename waits for the account that made the move.
		assert.deepStrictEqual(mac.log, ['stop', 'POST /guilds/300/channels', 'save', 'restart']);
		assert.match(moving.pendingRename?.reason ?? '', /account or server changed/);
	});
});

describe('the old channel', () => {
	it('loses the bot’s own overwrite, once, and a retry after a failure only redoes what is left', async () => {
		const mac = fakeMac();
		const server = fakeServer(mac.log);
		server.refuseOnce.add('DELETE /channels/400/permissions/200');
		const moving = new ForumConversionState();
		const moved = await moving.run(server.post, server.patch, server.remove, mac, writer, edit, 'writer');
		assert.partialDeepStrictEqual(moved, {channelId: '500', chatMode: 'forum'});
		assert.strictEqual(mac.log.at(-1), 'restart');
		assert.partialDeepStrictEqual(moving.pendingRename, {renamed: true, botId: '200', reason: 'Missing Permissions'});
		mac.log.length = 0;
		await moving.retryRename(server.patch, server.remove);
		assert.deepStrictEqual(mac.log, ['DELETE /channels/400/permissions/200']);
		assert.strictEqual(moving.pendingRename, null);
		// Gone with its channel counts as done; anything else is the caller's to keep.
		server.gone.add('DELETE /channels/400/permissions/200');
		await removeBotOverwrite(server.remove, '400', '200');
		server.gone.clear();
		server.refuseOnce.add('DELETE /channels/400/permissions/200');
		await assert.rejects(removeBotOverwrite(server.remove, '400', '200'), HttpError);
	});
});

describe('renameOldChannel', () => {
	it('renames once: a name ending in -old stays, and a channel that is gone counts as renamed', async () => {
		const log: Array<string> = [];
		const server = fakeServer(log);
		await renameOldChannel(server.patch, '400', 'writer-old');
		assert.deepStrictEqual(log, []);
		server.gone.add('PATCH /channels/400');
		await renameOldChannel(server.patch, '400', 'writer');
		assert.deepStrictEqual(log, ['PATCH /channels/400']);
		server.gone.clear();
		server.refuseOnce.add('PATCH /channels/400');
		await assert.rejects(renameOldChannel(server.patch, '400', 'writer'), HttpError);
	});
});

describe('oldChannelName', () => {
	it('keeps the name within 100 characters', () => {
		assert.strictEqual(oldChannelName('writer'), 'writer-old');
		assert.strictEqual(oldChannelName('writer-old'), 'writer-old');
		assert.strictEqual(oldChannelName('x'.repeat(100)), `${'x'.repeat(96)}-old`);
		// A character of two UTF-16 units across the cut goes whole.
		assert.strictEqual(oldChannelName(`${'x'.repeat(95)}😀x`), `${'x'.repeat(95)}-old`);
		assert.strictEqual(oldChannelName(`${'x'.repeat(94)}😀x`), `${'x'.repeat(94)}😀-old`);
	});
});

describe('hasOwnAudience', () => {
	it('says when the old channel has a category or permissions besides its bot’s', () => {
		const botOnly = {parentId: null, permissionOverwrites: {'200': {}}};
		assert.strictEqual(hasOwnAudience(botOnly, '200'), false);
		assert.strictEqual(hasOwnAudience({...botOnly, parentId: '600'}, '200'), true);
		// The crew's everyone role, whose ID is the crew's.
		assert.strictEqual(hasOwnAudience({...botOnly, permissionOverwrites: {'200': {}, '300': {}}}, '200'), true);
		assert.strictEqual(hasOwnAudience(botOnly, null), true);
	});
});
