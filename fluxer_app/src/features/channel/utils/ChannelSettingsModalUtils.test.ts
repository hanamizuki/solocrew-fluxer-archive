// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Agent tab's place in the channel settings' tab list, for SoloCrew. The stores and the
// tab descriptors pull in Lingui macros, which only the app's build compiles, so they are mocked:
// run with `pnpm exec tsx --test --experimental-test-module-mocks <this file>`.

import assert from 'node:assert/strict';
import {mock, test} from 'node:test';
import {soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import type {SoloCrewAgent, SoloCrewState} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n} from '@lingui/core';

const API_URL = 'https://chat.example.com/api/v10';
const account = {currentUserId: '100' as string | null};
let desktop: object | null = {};

mock.module('@app/features/user/components/settings_utils/ChannelSettingsConstants', {
	exports: {
		getChannelSettingsTabs: () => [
			{type: 'overview', permission: Permissions.MANAGE_CHANNELS},
			{type: 'permissions', permission: Permissions.MANAGE_ROLES},
			{type: 'invites', permission: Permissions.MANAGE_CHANNELS},
			{type: 'webhooks', permission: Permissions.MANAGE_WEBHOOKS},
			{type: 'agent'},
		],
	},
});
// Channels from 490 on are ones the app doesn't know.
mock.module('@app/features/channel/state/Channels', {
	exports: {
		default: {
			getChannel: (id: string) => (id >= '490' ? undefined : {id, guildId: '300', type: ChannelTypes.GUILD_TEXT}),
		},
	},
});
mock.module('@app/features/permissions/state/Permission', {exports: {default: {can: () => true}}});
mock.module('@app/features/solocrew/components/SoloCrewSettingsModal', {
	exports: {currentAccount: () => ({ownerId: account.currentUserId, apiUrl: API_URL})},
});
mock.module('@app/features/solocrew/SoloCrewDesktop', {exports: {soloCrewDesktop: () => desktop}});

const {getAvailableTabs} = await import('@app/features/channel/utils/ChannelSettingsModalUtils');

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

function tabs(channelId: string): Array<string> {
	return getAvailableTabs({} as I18n, channelId).map((tab) => tab.type);
}

async function loadAgents(agents: ReadonlyArray<SoloCrewAgent>): Promise<void> {
	const state: SoloCrewState = {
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
	await soloCrewAgents.load({state: async () => state});
}

test('shows the Agent tab for the owner’s agent channel, and not without the desktop API', async (t) => {
	t.after(() => {
		account.currentUserId = '100';
		desktop = {};
	});
	// Before the Mac app's read answers, there is no agent to show.
	assert.deepEqual(tabs('400'), ['overview', 'permissions', 'invites', 'webhooks']);
	await loadAgents([writer]);
	assert.deepEqual(tabs('400'), ['overview', 'permissions', 'invites', 'webhooks', 'agent']);
	assert.ok(!tabs('401').includes('agent'), 'another channel');
	// A channel the app doesn't know gets every other tab, but the Agent tab only by the same rule.
	assert.deepEqual(tabs('498'), ['overview', 'permissions', 'invites', 'webhooks']);
	await loadAgents([writer, {...writer, id: 'agent-2', channelId: '499'}]);
	assert.ok(tabs('499').includes('agent'), 'an agent channel the app doesn’t know');
	account.currentUserId = '101';
	assert.ok(!tabs('400').includes('agent'), 'another account');
	account.currentUserId = '100';
	desktop = null;
	assert.ok(!tabs('400').includes('agent'), 'no desktop API: the web, Windows and Linux');
});

test('keeps the Agent tab while it is open on an agent that moved, and not after', async () => {
	await loadAgents([writer]);
	soloCrewAgents.show('400');
	soloCrewAgents.put({...writer, channelId: '410', chatMode: 'forum'});
	assert.ok(tabs('400').includes('agent'), 'the open tab says where the agent went');
	assert.ok(tabs('410').includes('agent'), 'the forum has the tab');
	soloCrewAgents.show(null);
	assert.ok(!tabs('400').includes('agent'), 'the old channel, once its tab closed');
});
