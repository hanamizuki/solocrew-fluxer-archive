// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
	checkedPicks,
	claimedLine,
	crewAccount,
	crewOf,
	discordAccounts,
	joinPageState,
	pickKey,
	platformLine,
} from '@app/features/solocrew/AgentClaims';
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

describe('crewAccount', () => {
	const joinable = {...writerBot, newGuilds: true};

	it('takes the first Discord account that is on, on this server, has its bot and reaches this agent', () => {
		const off = {...joinable, account: 'off-bot', on: false};
		const elsewhere = {...joinable, account: 'discord-bot', onThisServer: false};
		const noBot = {...joinable, account: 'no-bot', applicationId: null};
		const telegram = {...joinable, platform: 'telegram', account: 'tg'};
		// Bound to it only in some chats, or not known: a new community would reach another agent.
		const scoped = {...joinable, account: 'scoped-bot', newGuilds: false};
		const unknown = {...writerBot, account: 'unknown-bot'};
		const second = {...joinable, account: 'second-bot', applicationId: '456'};
		assert.deepStrictEqual(crewAccount([off, elsewhere, noBot, telegram, scoped, unknown, joinable, second]), {
			account: 'writer-bot',
			botId: '123',
		});
		assert.strictEqual(crewAccount([off, elsewhere, noBot, telegram, scoped, unknown]), null);
		assert.strictEqual(crewAccount(null), null);
	});

	it('offers no account OpenClaw would read as another one, or a config path couldn’t hold as it is', () => {
		for (const account of [
			'writer "bot"',
			'寫手',
			'writer.bot',
			'__proto__',
			'Constructor',
			'a'.repeat(65),
			'-bot',
			'bot-',
		]) {
			assert.strictEqual(crewAccount([{...joinable, account}]), null, account);
		}
		// Nor one whose settings OpenClaw redacts, which would never read back holding the owner.
		for (const account of ['my-secret', 'api_key']) {
			assert.strictEqual(crewAccount([{...joinable, account}]), null, account);
		}
		assert.deepStrictEqual(crewAccount([{...joinable, account: 'Writer_Bot-2'}]), {
			account: 'Writer_Bot-2',
			botId: '123',
		});
	});
});

describe('discordAccounts', () => {
	it('lists each Discord account of a gateway once, with the agents it serves', () => {
		const shared = {...writerBot, account: 'shared-bot'};
		const gateway: SoloCrewGateway = {
			...openClawGateway,
			agents: [
				{key: 'writer', name: 'Writer', mainFolder: null, platforms: [writerBot, shared, shared], claimed: null},
				{
					key: 'coder',
					name: 'Coder',
					mainFolder: null,
					platforms: [shared, {...writerBot, platform: 'slack'}],
					claimed: null,
				},
				{key: 'helper', name: 'Helper', mainFolder: null, platforms: null, claimed: null},
			],
		};
		assert.deepStrictEqual(discordAccounts(gateway), [
			{account: 'writer-bot', agents: ['Writer']},
			{account: 'shared-bot', agents: ['Writer', 'Coder']},
		]);
	});
});

describe('crewOf', () => {
	const account = {ownerId: '100', apiUrl: 'https://chat.example.com/api/v10'};

	it('is open until whose crew it is gets saved, then that account’s alone', () => {
		assert.strictEqual(crewOf({}, account), 'open');
		assert.strictEqual(crewOf({...account}, account), 'open');
		assert.strictEqual(crewOf({...account, joined: true}, account), 'joined');
		assert.strictEqual(crewOf({...account, joined: true}, {...account, ownerId: '200'}), 'elsewhere');
		assert.strictEqual(crewOf({...account}, {...account, apiUrl: 'https://other.example.com/api/v10'}), 'elsewhere');
		assert.strictEqual(crewOf({...account}, {...account, ownerId: null}), 'elsewhere');
	});
});

describe('joinPageState', () => {
	const idle = {running: false, claimId: null, failure: null, wrote: null};

	it('follows the record and the last try, which may be another agent’s', () => {
		assert.strictEqual(joinPageState({id: 'a'}, idle), 'open');
		assert.strictEqual(joinPageState({id: 'a', joined: true}, idle), 'joined');
		assert.strictEqual(joinPageState({id: 'a'}, {...idle, running: true, claimId: 'a'}), 'running');
		assert.strictEqual(joinPageState({id: 'a'}, {...idle, running: true, claimId: 'b'}), 'busy');
		assert.strictEqual(joinPageState({id: 'a'}, {...idle, claimId: 'a', failure: new Error('x')}), 'stopped');
		// Another agent's failure isn't this one's.
		assert.strictEqual(joinPageState({id: 'a'}, {...idle, claimId: 'b', failure: new Error('x')}), 'open');
		// Done before the window has read the record that says so.
		assert.strictEqual(joinPageState({id: 'a'}, {...idle, claimId: 'a', wrote: 'Updated.'}), 'joined');
		assert.strictEqual(joinPageState({id: 'a'}, {...idle, claimId: 'b', wrote: 'Updated.'}), 'open');
	});
});
