// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {checkedPicks, claimedLine, pickKey, platformLine} from '@app/features/solocrew/AgentClaims';
import type {SoloCrewGateway, SoloCrewGatewayPlatform, SoloCrewScan} from '@fluxer/desktop_ipc/src/SoloCrewContract';

// OpenClaw's platforms have an account and whether it is on; Hermes's a state and an error code.
const openClaw = {state: null, error: null, onThisServer: false, applicationId: null};
const hermes = {account: null, on: null, onThisServer: false, applicationId: null};

/** writer's Discord account, on this server. */
const writerBot: SoloCrewGatewayPlatform = {
	...openClaw,
	platform: 'discord',
	account: 'writer-bot',
	on: true,
	onThisServer: true,
	applicationId: '123',
};

/** An OpenClaw gateway with writer, claimed as record c1, and coder. */
const openClawGateway: SoloCrewGateway = {
	harness: 'openclaw',
	label: 'ai.openclaw.gateway',
	state: 'running',
	pid: 42,
	home: '/Users/someone/.openclaw',
	problem: null,
	reason: null,
	discordApiUrl: 'https://chat.example.com/api',
	agents: [
		{key: 'writer', name: 'writer', mainFolder: '/Users/someone/agents/writer', platforms: [writerBot], claimed: 'c1'},
		{key: 'coder', name: 'Coder', mainFolder: null, platforms: [], claimed: null},
	],
};

/** A stopped Hermes gateway whose profile helper has no status file. */
const hermesGateway: SoloCrewGateway = {
	harness: 'hermes',
	label: 'ai.hermes.gateway-helper',
	state: 'stopped',
	pid: null,
	home: '/Users/someone/.hermes/profiles/helper',
	problem: null,
	reason: null,
	discordApiUrl: null,
	agents: [{key: 'helper', name: 'helper', mainFolder: null, platforms: null, claimed: null}],
};

const scanned = (...gateways: Array<SoloCrewGateway>): SoloCrewScan => ({outcome: 'scanned', gateways});
const writer = {gateway: 'ai.openclaw.gateway', agent: 'writer'};

describe('claimedLine', () => {
	it('is checking until the first scan of its Mac answers', () => {
		assert.deepStrictEqual(claimedLine(writer, undefined), {status: 'checking', reason: null, platforms: null});
	});

	it('shows its gateway’s run state and its platforms from the scan', () => {
		assert.deepStrictEqual(claimedLine(writer, scanned(hermesGateway, openClawGateway)), {
			status: 'running',
			reason: null,
			platforms: [writerBot],
		});
		assert.deepStrictEqual(
			claimedLine({gateway: 'ai.hermes.gateway-helper', agent: 'helper'}, scanned(openClawGateway, hermesGateway)),
			{status: 'stopped', reason: null, platforms: null},
		);
		assert.strictEqual(
			claimedLine(writer, scanned({...openClawGateway, state: 'not-loaded', pid: null})).status,
			'not-loaded',
		);
	});

	it('says why its Mac couldn’t be scanned', () => {
		assert.deepStrictEqual(claimedLine(writer, {outcome: 'unreachable', reason: 'Connection timed out'}), {
			status: 'unreachable',
			reason: 'Connection timed out',
			platforms: null,
		});
		assert.deepStrictEqual(claimedLine(writer, {outcome: 'failed', reason: 'No answer in time'}), {
			status: 'failed',
			reason: 'No answer in time',
			platforms: null,
		});
	});

	it('says when its Mac no longer has the gateway, or the gateway no longer lists it', () => {
		assert.deepStrictEqual(claimedLine(writer, scanned(hermesGateway)), {
			status: 'gateway-gone',
			reason: null,
			platforms: null,
		});
		assert.deepStrictEqual(
			claimedLine(writer, scanned({...openClawGateway, agents: openClawGateway.agents.slice(1)})),
			{
				status: 'agent-gone',
				reason: null,
				platforms: null,
			},
		);
	});

	it('keeps an unreadable gateway’s run state and says why, without calling the agent gone', () => {
		const unreadable = {
			...openClawGateway,
			problem: 'config-unreadable' as const,
			reason: 'Its config uses $include, which SoloCrew doesn’t follow yet',
			agents: [],
		};
		assert.deepStrictEqual(claimedLine(writer, scanned(unreadable)), {
			status: 'running',
			reason: 'Its config uses $include, which SoloCrew doesn’t follow yet',
			platforms: null,
		});
	});
});

describe('checkedPicks', () => {
	const both = scanned(openClawGateway, hermesGateway);
	/** writer, which SoloCrew's records have. */
	const writerAdded = new Set([pickKey('ai.openclaw.gateway', 'writer')]);

	it('sends the checked agents the scan lists, in its order', () => {
		const checked = new Set([pickKey('ai.hermes.gateway-helper', 'helper'), pickKey('ai.openclaw.gateway', 'coder')]);
		assert.deepStrictEqual(checkedPicks(both, checked, new Set()), [
			{gateway: 'ai.openclaw.gateway', agent: 'coder'},
			{gateway: 'ai.hermes.gateway-helper', agent: 'helper'},
		]);
	});

	it('never sends an agent added already, nor one the latest scan doesn’t list', () => {
		const checked = new Set([
			pickKey('ai.openclaw.gateway', 'writer'),
			pickKey('ai.openclaw.gateway', 'gone'),
			pickKey('ai.hermes.gateway-other', 'helper'),
		]);
		assert.deepStrictEqual(checkedPicks(both, checked, writerAdded), []);
	});

	it('sends an agent the scan still marks claimed but SoloCrew’s records no longer have, removed since', () => {
		const checked = new Set([pickKey('ai.openclaw.gateway', 'writer')]);
		assert.deepStrictEqual(checkedPicks(both, checked, new Set()), [{gateway: 'ai.openclaw.gateway', agent: 'writer'}]);
	});

	it('sends nothing without a finished scan', () => {
		const checked = new Set([pickKey('ai.openclaw.gateway', 'coder')]);
		assert.deepStrictEqual(checkedPicks(null, checked, new Set()), []);
		assert.deepStrictEqual(checkedPicks({outcome: 'unreachable', reason: 'Offline'}, checked, new Set()), []);
	});
});

describe('platformLine', () => {
	const words = {off: 'Off', onThisServer: 'on SoloCrew', state: (state: string) => `<${state}>`};

	it('names the platform and OpenClaw’s account, then says when it is off or on this server', () => {
		assert.strictEqual(platformLine(writerBot, words), 'Discord writer-bot · on SoloCrew');
		assert.strictEqual(platformLine({...writerBot, on: false}, words), 'Discord writer-bot · Off');
		assert.strictEqual(
			platformLine({...openClaw, platform: 'telegram', account: 'default', on: false}, words),
			'Telegram default · Off',
		);
	});

	it('gives Hermes’s state, then its error code as it is', () => {
		assert.strictEqual(
			platformLine({...hermes, platform: 'discord', state: 'connected', error: null}, words),
			'Discord · <connected>',
		);
		assert.strictEqual(
			platformLine({...hermes, platform: 'telegram', state: 'retrying', error: 'token_in_use_elsewhere'}, words),
			'Telegram · <retrying> · token_in_use_elsewhere',
		);
	});

	it('shows a platform it doesn’t name by its key as written', () => {
		assert.strictEqual(
			platformLine({...hermes, platform: 'homeassistant', state: null, error: null}, words),
			'homeassistant',
		);
		assert.strictEqual(
			platformLine({...hermes, platform: 'constructor', state: null, error: null}, words),
			'constructor',
		);
	});
});
