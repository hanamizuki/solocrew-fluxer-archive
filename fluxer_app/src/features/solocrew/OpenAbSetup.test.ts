// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
	chosenOpenAbConfig,
	forHarness,
	harnessAllowed,
	harnessChoices,
	harnessLimit,
	openAbCheckPassed,
	openAbConfigs,
	sessionChoices,
	withHarness,
} from '@app/features/solocrew/OpenAbSetup';
import {agentEdit, NEW_AGENT_SETTINGS, needsRestart} from '@app/features/solocrew/SpriteSetup';
import type {SoloCrewAgent, SoloCrewConfigCheck, SoloCrewConfigEntry} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const DEVICE = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';

describe('the Runs with field', () => {
	it('offers Antigravity, Grok and Codex on This Mac, says they come later on a device, and lists none without Apple silicon', () => {
		assert.deepEqual(harnessChoices('local', true), [
			{harness: 'claude', available: true},
			{harness: 'antigravity', available: true},
			{harness: 'grok', available: true},
			{harness: 'codex', available: true},
		]);
		assert.deepEqual(
			harnessChoices(DEVICE, true).map(({harness, available}) => `${harness}:${available}`),
			['claude:true', 'antigravity:false', 'grok:false', 'codex:false'],
		);
		assert.equal(harnessLimit(DEVICE, true), 'device');
		assert.deepEqual(harnessChoices('local', false), [{harness: 'claude', available: true}]);
		assert.equal(harnessLimit('local', false), 'chip');
		assert.equal(harnessLimit('local', true), null);
		assert.equal(harnessAllowed('codex', DEVICE, true), false);
		assert.equal(harnessAllowed('claude', DEVICE, false), true);
	});

	it('starts the config afresh and takes the harness’s conversations at once when it changes', () => {
		const claude = {...NEW_AGENT_SETTINGS, claudeConfig: '/Users/someone/SoloCrew/harness/claude/steward'};
		const codex = withHarness(claude, 'codex');
		assert.equal(codex.claudeConfig, null);
		assert.equal(codex.maxSessions, 3);
		assert.equal(withHarness(codex, 'antigravity').maxSessions, 1);
		assert.equal(withHarness(codex, 'claude').maxSessions, null);
		assert.equal(withHarness(codex, 'codex'), codex);
		// An OpenAB agent never asks, which was never the user's choice: back to Claude Code, it asks again.
		assert.equal(withHarness({...codex, skipPermissions: true}, 'claude').skipPermissions, false);
	});
});

describe('the config field', () => {
	const entry = (
		path: string,
		platform: SoloCrewConfigEntry['platform'],
		name: string | null,
	): SoloCrewConfigEntry => ({
		path,
		platform,
		name,
		exists: true,
		instructions: null,
		skills: null,
		usedBy: [],
	});

	it('lists the platform’s configs the app manages on this Mac, never the platform’s own folder', () => {
		const listed = {
			outcome: 'listed' as const,
			configs: [
				entry('/Users/someone/SoloCrew/harness/claude/steward', 'claude', 'steward'),
				entry('/Users/someone/.codex', 'codex', null),
				entry('/Users/someone/SoloCrew/harness/codex/builder', 'codex', 'builder'),
				entry('/Users/someone/SoloCrew/harness/grok/reader', 'grok', 'reader'),
			],
		};
		assert.deepEqual(openAbConfigs(listed, 'codex'), ['/Users/someone/SoloCrew/harness/codex/builder']);
		assert.deepEqual(openAbConfigs(listed, 'antigravity'), []);
		assert.equal(openAbConfigs({outcome: 'failed', reason: 'EACCES'}, 'codex'), null);
	});

	it('chooses the pick while listed, the first listed only while nothing is picked, and none for an unlisted pick', () => {
		const configs = ['/Users/someone/SoloCrew/harness/codex/builder', '/Users/someone/SoloCrew/harness/codex/reader'];
		assert.equal(chosenOpenAbConfig(configs[1], configs), configs[1]);
		assert.equal(chosenOpenAbConfig(null, configs), configs[0]);
		// A config just made, until the list read again has it, or an edited agent's that is gone: no other stands in,
		// so another config's passed check never lets Create or Save go ahead with it.
		const made = '/Users/someone/SoloCrew/harness/codex/scout';
		assert.equal(chosenOpenAbConfig(made, configs), null);
		assert.equal(chosenOpenAbConfig(made, [...configs, made]), made);
		assert.equal(chosenOpenAbConfig(configs[0], []), null);
		assert.equal(chosenOpenAbConfig(configs[0], null), null);
		assert.equal(chosenOpenAbConfig(null, null), null);
	});

	it('lets Create go ahead once the check finds the CLI and the config signed in, or can’t tell', () => {
		const check = (more: Partial<SoloCrewConfigCheck>): SoloCrewConfigCheck => ({
			cli: '/opt/homebrew/bin/codex',
			version: '0.174.0',
			signedIn: true,
			loginCommand: 'codex login',
			problem: null,
			...more,
		});
		assert.equal(openAbCheckPassed(check({})), true);
		assert.equal(openAbCheckPassed(check({signedIn: null, problem: 'unknown'})), true);
		assert.equal(openAbCheckPassed(check({signedIn: false})), false);
		assert.equal(openAbCheckPassed(check({signedIn: null, problem: 'too-old'})), false);
		assert.equal(openAbCheckPassed(check({cli: null, signedIn: null, problem: 'missing-cli'})), false);
		assert.equal(openAbCheckPassed(null), false);
	});
});

describe('an OpenAB agent’s fields and saves', () => {
	it('offers conversations at once up to its harness’s most', () => {
		assert.deepEqual(sessionChoices('antigravity'), [1, 2]);
		assert.deepEqual(sessionChoices('codex'), [1, 2, 3, 4, 5]);
	});

	it('saves no model or extra folders and never asking for one, and no conversations at once for Claude Code', () => {
		const settings = {
			...NEW_AGENT_SETTINGS,
			harness: 'codex' as const,
			maxSessions: 4,
			model: 'opus' as const,
			extraFolders: ['/Users/someone/notes'],
			skipPermissions: false,
		};
		assert.deepEqual(forHarness(settings), {...settings, model: null, extraFolders: [], skipPermissions: true});
		assert.equal(forHarness({...NEW_AGENT_SETTINGS, maxSessions: 3}).maxSessions, null);
	});

	it('sends its conversations at once with an edit, and asks for a restart when they change', () => {
		const agent: SoloCrewAgent = {
			id: '7d3f9e1b-2a4c-4b6d-8e0f-a1b2c3d4e5f6',
			name: 'Scout',
			harness: 'antigravity',
			maxSessions: 1,
			claudeConfig: '/Users/someone/SoloCrew/harness/antigravity/reader',
			mainFolder: '/Users/someone/SoloCrew/workspace/scout',
			extraFolders: [],
			device: 'local',
			chatMode: 'forum',
			provider: null,
			model: null,
			effort: 'max',
			applicationId: '1',
			botId: '1',
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			ownerName: 'someone',
			apiUrl: 'https://chat.example.com/api/v10',
			skipPermissions: true,
			hasToken: true,
		};
		const edit = agentEdit(agent, {...agent, maxSessions: 2});
		assert.equal(edit.maxSessions, 2);
		assert.equal(edit.model, null);
		assert.equal('skipPermissions' in edit, false);
		// None, even ones an older build gave it, which every save would bring back to be refused.
		assert.deepEqual(agentEdit(agent, {...agent, extraFolders: ['/Users/someone/notes']}).extraFolders, []);
		assert.equal(needsRestart(agent, {...agent, maxSessions: 2}), true);
		assert.equal(needsRestart(agent, {...agent}), false);
	});
});
