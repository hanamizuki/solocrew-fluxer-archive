// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {agentForChannel, soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import type {SoloCrewAgent, SoloCrewState} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const API_URL = 'https://chat.example.com/api/v10';
const owner = {ownerId: '100', apiUrl: API_URL};

/** A set-up agent of account 100: bot 200 in crew 300, channel 400. */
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
	apiUrl: API_URL,
	skipPermissions: false,
	hasToken: true,
};

/** The Mac app's state with these agents. */
function stateWith(agents: ReadonlyArray<SoloCrewAgent>): SoloCrewState {
	return {
		workspace: '/Users/someone/SoloCrew',
		claudeConfigs: [],
		sprite: null,
		agents,
		stewards: [],
		resident: null,
		claimed: [],
		git: {state: 'repository'},
		openAbHere: true,
	};
}

describe('SoloCrewAgents', () => {
	it('agentForChannel finds the owner’s set-up agent of that channel only', async () => {
		const others: ReadonlyArray<SoloCrewAgent> = [
			{...writer, id: 'agent-2', channelId: '401'},
			{...writer, id: 'agent-3', channelId: '402', ownerId: '101'},
			{...writer, id: 'agent-4', channelId: '403', apiUrl: 'https://other.example.com/api/v10'},
			{...writer, id: 'agent-5', channelId: '404', hasToken: false},
		];
		await soloCrewAgents.load({state: async () => stateWith([writer, ...others])});
		assert.equal(agentForChannel('400', owner), writer);
		assert.equal(agentForChannel('400', {ownerId: '101', apiUrl: API_URL}), undefined, 'another account');
		assert.equal(agentForChannel('400', {ownerId: null, apiUrl: API_URL}), undefined, 'signed out');
		assert.equal(agentForChannel('402', owner), undefined, 'another owner’s agent');
		assert.equal(agentForChannel('403', owner), undefined, 'made on another server');
		assert.equal(agentForChannel('404', owner), undefined, 'setup not finished');
		assert.equal(agentForChannel('405', owner), undefined, 'no agent’s channel');
	});

	it('load replaces the list and keeps it when the read fails; put replaces an agent by its ID', async () => {
		let answer: (state: SoloCrewState) => void = () => undefined;
		const read = soloCrewAgents.load({state: () => new Promise((resolve) => (answer = resolve))});
		assert.equal(soloCrewAgents.read, 'reading');
		answer(stateWith([writer]));
		await read;
		assert.equal(soloCrewAgents.read, 'done');
		const moved = {...writer, channelId: '410', chatMode: 'forum'} as const;
		soloCrewAgents.put(moved);
		assert.deepEqual(soloCrewAgents.agents, [moved]);
		await soloCrewAgents.load({
			state: async () => {
				throw new Error('The Mac app didn’t answer.');
			},
		});
		assert.deepEqual(soloCrewAgents.agents, [moved]);
		assert.equal(soloCrewAgents.read, 'failed', 'the list is the one kept from before');
		await soloCrewAgents.load({state: async () => stateWith([])});
		assert.deepEqual(soloCrewAgents.agents, []);
		assert.equal(soloCrewAgents.read, 'done');
	});

	it('only the latest read decides, when settings open again before the first answers', async () => {
		let first: (state: SoloCrewState) => void = () => undefined;
		const older = soloCrewAgents.load({state: () => new Promise((resolve) => (first = resolve))});
		const newer = soloCrewAgents.load({state: async () => stateWith([writer])});
		await newer;
		first(stateWith([]));
		await older;
		assert.deepEqual(soloCrewAgents.agents, [writer]);
		assert.equal(soloCrewAgents.read, 'done');
	});
});
