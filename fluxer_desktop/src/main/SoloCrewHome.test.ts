// SPDX-License-Identifier: AGPL-3.0-or-later

import {mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	agentStateDir,
	changesSpriteOwner,
	createWorkspaceFolder,
	folderInside,
	listWorkspaceFolders,
	mergeAgent,
	mergeDeviceSteward,
	mergeSprite,
	readAgentUpdate,
	readDeviceStewardUpdate,
	readSoloCrewConfig,
	readSpriteToken,
	readSpriteUpdate,
	soloCrewPaths,
	writeSoloCrewConfig,
	writeSpriteAccess,
	writeSpriteEnv,
} from '@electron/main/SoloCrewHome';
import type {SoloCrewAgentRecord, SoloCrewDeviceStewardRecord} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

const TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only';
const CONFIG = '/Users/someone/.claude';
const AGENT = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
const OTHER = '7d3f9e1b-2a4c-4b6d-8e0f-a1b2c3d4e5f6';
const MAIN = '/Users/someone/SoloCrew/workspace/scout';
const API_URL = 'https://chat.example.com/api/v10';

let root: string;
beforeEach(async () => {
	root = await mkdtemp(path.join(os.tmpdir(), 'solocrew-home-'));
});
afterEach(async () => {
	await rm(root, {recursive: true, force: true});
});

describe('soloCrewPaths', () => {
	it('defaults to ~/.solocrew and honours an absolute SOLOCREW_HOME', () => {
		expect(soloCrewPaths({}, '/Users/someone').configFile).toBe('/Users/someone/.solocrew/config.json');
		expect(soloCrewPaths({}, '/Users/someone').binDir).toBe('/Users/someone/.solocrew/bin');
		expect(soloCrewPaths({SOLOCREW_HOME: root}, '/Users/someone').spriteStateDir).toBe(
			path.join(root, 'data', 'steward'),
		);
		expect(soloCrewPaths({SOLOCREW_HOME: 'relative'}, '/Users/someone').home).toBe('/Users/someone/.solocrew');
	});
});

describe('config.json', () => {
	it('starts empty with the workspace in the home folder', async () => {
		const config = await readSoloCrewConfig(soloCrewPaths({SOLOCREW_HOME: root}), '/Users/someone');
		expect(config).toEqual({workspace: '/Users/someone/SoloCrew', claudeConfigs: [], sprite: null, agents: []});
	});

	it('round-trips, readable by the owner only, and drops what does not validate', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const sprite = mergeSprite(null, {claudeConfig: CONFIG, botId: '123', apiUrl: 'https://chat.example.com/api/v10'});
		await writeSoloCrewConfig(paths, {workspace: '/Users/someone/Work', claudeConfigs: [CONFIG], sprite, agents: []});
		expect((await stat(paths.configFile)).mode & 0o777).toBe(0o600);
		expect(await readSoloCrewConfig(paths)).toEqual({
			workspace: '/Users/someone/Work',
			claudeConfigs: [CONFIG],
			sprite: {...sprite, name: 'Steward'},
			agents: [],
		});
		const raw = JSON.parse(await readFile(paths.configFile, 'utf8'));
		expect(Object.keys(raw)).toEqual(['workspace', 'claudeConfigs', 'steward', 'agents']);
		raw.claudeConfigs.push('relative/path', 7);
		raw.steward.channelId = 'not-a-snowflake';
		raw.steward.apiUrl = 'http://chat.example.com/api/v10';
		await writeFile(paths.configFile, JSON.stringify(raw));
		const read = await readSoloCrewConfig(paths);
		expect(read.claudeConfigs).toEqual([CONFIG]);
		expect(read.sprite).toMatchObject({botId: '123', channelId: null, apiUrl: null});
	});

	it('still reads the Steward from a file that calls it sprite', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const sprite = mergeSprite(null, {claudeConfig: CONFIG, botId: '123'});
		await writeFile(paths.configFile, JSON.stringify({workspace: '/Users/someone/Work', sprite}));
		expect((await readSoloCrewConfig(paths)).sprite).toEqual(sprite);
	});

	it('keeps what a later build wrote, its keys and its fields of each record, but none this build removed', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const studio = '3c2b1a0f-9e8d-4c7b-a6f5-e4d3c2b1a0f9';
		const sprite = mergeSprite(null, {claudeConfig: CONFIG, botId: '123'});
		const agent = mergeAgent(null, AGENT, {
			name: 'Scout',
			claudeConfig: CONFIG,
			mainFolder: MAIN,
		}) as SoloCrewAgentRecord;
		const steward = mergeDeviceSteward(null, OTHER, {device: studio, name: 'studio-steward', claudeConfig: CONFIG});
		const device = {
			id: studio,
			name: 'studio',
			address: 'studio.example.ts.net',
			user: 'someone',
			hostKey: `SHA256:${'A'.repeat(43)}`,
			pairedAt: '2026-12-01T00:00:00.000Z',
		};
		// As a later build writes it: a key of its own, and a field of its own in each record.
		const later = {
			workspace: '/Users/someone/Work',
			tasks: {board: 'kanban'},
			steward: {...sprite, mood: 'calm'},
			agents: [{...agent, voice: 'warm'}],
			devices: [{...device, chip: 'M4'}],
			stewards: [{...steward, schedule: 'nightly'}],
			resident: OTHER,
		};
		await writeFile(paths.configFile, JSON.stringify(later));
		const read = await readSoloCrewConfig(paths);
		expect(read.agents).toEqual([agent]);
		// Saved here with a change, and without the resident mark.
		const {resident: _, ...unmarked} = read;
		await writeSoloCrewConfig(paths, {...unmarked, agents: [{...agent, effort: 'low'}]});
		const raw = JSON.parse(await readFile(paths.configFile, 'utf8'));
		expect(raw).toEqual({
			...later,
			agents: [{...agent, effort: 'low', voice: 'warm'}],
			claudeConfigs: [],
			resident: undefined,
		});
		expect(raw).not.toHaveProperty('resident');
		// Records removed here stay removed.
		await writeSoloCrewConfig(paths, {...unmarked, sprite: null, agents: [], stewards: []});
		expect(JSON.parse(await readFile(paths.configFile, 'utf8'))).toEqual({
			...later,
			claudeConfigs: [],
			steward: null,
			agents: [],
			stewards: [],
			resident: undefined,
		});
		// A file that calls the Steward sprite is written with it as steward, what a later build added kept.
		await writeFile(paths.configFile, JSON.stringify({sprite: {...sprite, mood: 'calm'}}));
		await writeSoloCrewConfig(paths, await readSoloCrewConfig(paths));
		const renamed = JSON.parse(await readFile(paths.configFile, 'utf8'));
		expect(renamed.steward).toEqual({...sprite, mood: 'calm'});
		expect(renamed).not.toHaveProperty('sprite');
	});

	it('keeps recorded ids when a retried setup sends more', () => {
		const first = mergeSprite(null, {claudeConfig: CONFIG, applicationId: '1', botId: '2'});
		const second = mergeSprite(first, {guildId: '3', channelId: '4'});
		expect(second).toMatchObject({
			applicationId: '1',
			botId: '2',
			guildId: '3',
			guildCreated: false,
			channelId: '4',
			ownerName: null,
			skipPermissions: false,
		});
		expect(mergeSprite(second, {skipPermissions: true})).toMatchObject({channelId: '4', skipPermissions: true});
		expect(mergeSprite(first, {guildId: '3', guildCreated: true})).toMatchObject({guildCreated: true});
		expect(mergeSprite(null, {botId: '2'})).toBeNull();
	});
});

describe('changesSpriteOwner', () => {
	const owned = mergeSprite(null, {
		claudeConfig: CONFIG,
		ownerId: '5',
		apiUrl: 'https://chat.example.com/api/v10',
	});

	it('lets anyone set the owner and server until a bot is recorded', () => {
		expect(changesSpriteOwner(null, {ownerId: '6'})).toBe(false);
		expect(changesSpriteOwner(owned, {ownerId: '6', apiUrl: 'https://other.example.com/api/v10'})).toBe(false);
	});

	it('keeps a recorded bot with the account and server that made it', () => {
		const withBot = mergeSprite(owned, {applicationId: '1', botId: '2'});
		expect(changesSpriteOwner(withBot, {ownerId: '6'})).toBe(true);
		expect(changesSpriteOwner(withBot, {apiUrl: 'https://other.example.com/api/v10'})).toBe(true);
		expect(changesSpriteOwner(withBot, {ownerId: '5', apiUrl: 'https://chat.example.com/api/v10'})).toBe(false);
		expect(changesSpriteOwner(withBot, {guildId: '3', skipPermissions: true})).toBe(false);
	});
});

describe('the plugin state folder', () => {
	it('writes the token and address to a 0600 .env and reads the token back', async () => {
		const dir = path.join(root, 'data', 'steward');
		expect(await readSpriteToken(dir)).toBeNull();
		await writeSpriteEnv(dir, TOKEN, 'https://chat.example.com/api/v10');
		const env = path.join(dir, '.env');
		expect((await stat(env)).mode & 0o777).toBe(0o600);
		// Under a name only SoloCrew's patched plugin reads.
		expect(await readFile(env, 'utf8')).toBe(
			`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=https://chat.example.com/api/v10\n`,
		);
		expect(await readSpriteToken(dir)).toBe(TOKEN);
	});

	it('reads a token an earlier build wrote under DISCORD_BOT_TOKEN, SoloCrew’s name first', async () => {
		const dir = path.join(root, 'data', 'steward');
		const env = path.join(dir, '.env');
		await mkdir(dir, {recursive: true});
		await writeFile(env, `DISCORD_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=https://chat.example.com/api/v10\n`);
		expect(await readSpriteToken(dir)).toBe(TOKEN);
		const newer = TOKEN.replace('fake', 'next');
		for (const text of [
			`DISCORD_BOT_TOKEN=${TOKEN}\nSOLOCREW_BOT_TOKEN=${newer}\n`,
			`SOLOCREW_BOT_TOKEN=${newer}\nDISCORD_BOT_TOKEN=${TOKEN}\n`,
		]) {
			await writeFile(env, text);
			expect(await readSpriteToken(dir)).toBe(newer);
		}
	});

	it('still reads the token a Steward set up before the rename keeps in data/sprite', async () => {
		const dir = path.join(root, 'data', 'steward');
		const sprite = path.join(root, 'data', 'sprite');
		await mkdir(sprite, {recursive: true});
		await writeFile(path.join(sprite, '.env'), `DISCORD_BOT_TOKEN=${TOKEN}\n`);
		expect(await readSpriteToken(dir)).toBe(TOKEN);
		const newer = TOKEN.replace('fake', 'next');
		await writeSpriteEnv(dir, newer, null);
		expect(await readSpriteToken(dir)).toBe(newer);
		// Gone once the new one is written, so removing data/steward/.env never brings it back.
		await expect(stat(path.join(root, 'data', 'sprite', '.env'))).rejects.toThrow(/ENOENT/);
	});

	it('falls back to a sprite folder for the Steward only, never beside an agent’s state folder', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		await writeSpriteEnv(path.join(root, 'data', 'agents', 'sprite'), TOKEN, null);
		expect(await readSpriteToken(agentStateDir(paths, AGENT))).toBeNull();
	});

	it('lets only the owner through, in DMs and in the channel without a mention', async () => {
		const dir = path.join(root, 'data', 'steward');
		await writeSpriteAccess(dir, '111', '222');
		expect(JSON.parse(await readFile(path.join(dir, 'access.json'), 'utf8'))).toEqual({
			dmPolicy: 'allowlist',
			allowFrom: ['111'],
			groups: {'222': {requireMention: false, allowFrom: ['111']}},
		});
	});
});

describe('readSpriteUpdate', () => {
	const offered = [CONFIG];

	it('accepts well-formed fields', () => {
		const update = {
			name: 'Sprite',
			claudeConfig: CONFIG,
			applicationId: '1',
			botId: '2',
			token: TOKEN,
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			ownerName: 'someone#0001',
			apiUrl: 'https://chat.example.com/api/v10',
			guildCreated: true,
			skipPermissions: true,
		};
		expect(readSpriteUpdate(update, offered)).toEqual(update);
	});

	it('takes the server’s API address with or without a path, plus the version', () => {
		for (const apiUrl of [
			'https://api.example.com/v10',
			'https://example.com/fluxer/api/v10',
			'https://chat.example.com:8443/api/v9',
		]) {
			expect(readSpriteUpdate({apiUrl}, offered)).toEqual({apiUrl});
		}
		for (const apiUrl of [
			'https://api.example.com',
			'https://api.example.com/v10?x=1',
			'https://api.example.com/a b/v10',
			'https://user@api.example.com/v10',
		]) {
			expect(readSpriteUpdate({apiUrl}, offered)).toBeNull();
		}
	});

	it('takes plain http only for a server on this Mac', () => {
		for (const apiUrl of [
			'http://localhost/api/v10',
			'http://localhost:18480/api/v10',
			'http://127.0.0.1:8080/api/v1',
			'http://localhost:18480/v10',
		]) {
			expect(readSpriteUpdate({apiUrl}, offered)).toEqual({apiUrl});
		}
		for (const apiUrl of [
			'http://chat.example.com/api/v10',
			'http://localhost.example.com/api/v10',
			'http://localhost:99999999/api/v10',
			'http://[::1]/api/v10',
		]) {
			expect(readSpriteUpdate({apiUrl}, offered)).toBeNull();
		}
	});

	it.each([
		['a config that was not offered', {claudeConfig: '/tmp/elsewhere'}],
		['an unknown key', {shell: 'rm -rf ~'}],
		['an inherited key', JSON.parse('{"__proto__": {"x": 1}}')],
		['constructor', {constructor: '1'}],
		['a token with a newline', {token: `${TOKEN}\nDISCORD_API_URL=https://evil.example/api/v10`}],
		['a non-numeric id', {channelId: '1; rm -rf ~'}],
		['plain http', {apiUrl: 'http://chat.example.com/api/v10'}],
		['an address with a path after the version', {apiUrl: 'https://chat.example.com/api/v10/x'}],
		['a name with a control character', {name: 'Sprite\u0007'}],
		['a permission choice that is not a boolean', {skipPermissions: 'true'}],
		['a created-community flag that is not a boolean', {guildCreated: 1}],
		['an owner name with a control character', {ownerName: 'someone\u0000'}],
		['a chat mode, model or effort, which only an agent has', {chatMode: 'direct', model: null, effort: 'max'}],
		['a list', [CONFIG]],
		['a string', CONFIG],
	])('rejects %s', (_label, value) => {
		expect(readSpriteUpdate(value, offered)).toBeNull();
	});
});

describe('agents', () => {
	const made = mergeAgent(null, AGENT, {name: 'Scout', claudeConfig: CONFIG, mainFolder: MAIN}) as SoloCrewAgentRecord;

	it('makes an agent with a name, config and main folder, and nothing of a bot yet', () => {
		expect(mergeAgent(null, AGENT, {name: 'Scout', claudeConfig: CONFIG})).toBeNull();
		expect(mergeAgent(null, AGENT, {claudeConfig: CONFIG, mainFolder: MAIN})).toBeNull();
		expect(made).toEqual({
			id: AGENT,
			name: 'Scout',
			harness: 'claude',
			maxSessions: null,
			claudeConfig: CONFIG,
			mainFolder: MAIN,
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
		});
		const settings = {chatMode: 'forum', model: 'fable', effort: 'low'} as const;
		expect(mergeAgent(null, AGENT, {name: 'Scout', claudeConfig: CONFIG, mainFolder: MAIN, ...settings})).toEqual({
			...made,
			...settings,
		});
	});

	it('reads an agent saved before chat modes as direct, with the config’s model and max effort', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		// As a build before these settings wrote it.
		const older = {
			id: AGENT,
			name: 'Scout',
			harness: 'claude',
			maxSessions: null,
			claudeConfig: CONFIG,
			mainFolder: MAIN,
			extraFolders: [],
			device: 'local',
			channelId: '4',
			skipPermissions: true,
		};
		await writeFile(paths.configFile, JSON.stringify({agents: [older]}));
		const [agent] = (await readSoloCrewConfig(paths)).agents;
		expect(agent).toMatchObject({
			chatMode: 'direct',
			model: null,
			effort: 'max',
			channelId: '4',
			skipPermissions: true,
		});
	});

	it('falls back to the defaults for values it doesn’t know', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		await writeFile(
			paths.configFile,
			JSON.stringify({agents: [{...made, chatMode: 'channel', model: 'gpt-5', effort: 'ultra'}]}),
		);
		expect((await readSoloCrewConfig(paths)).agents).toEqual([
			{...made, chatMode: 'direct', model: null, effort: 'max'},
		]);
	});

	it('reads a model provider as recorded, one this build doesn’t know and a model that doesn’t fit it included', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const ids = [AGENT, OTHER, '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d', '9f8e7d6c-5b4a-4321-8fed-cba987654321'];
		const recorded = [
			{provider: 'lmstudio', model: 'qwen/qwen3-coder-30b'},
			// A later build's: kept as it is, so the agent never quietly runs on the config's own account.
			{provider: 'openrouter', model: 'some/model'},
			// Kept as read: an edit of other fields saves it, and its start is refused until one fits.
			{provider: 'kimi', model: 'opus'},
			// Without a provider, a model as before: none for one this build doesn't know.
			{model: 'k3.1-pro'},
		];
		await writeFile(
			paths.configFile,
			JSON.stringify({agents: recorded.map((fields, at) => ({...made, provider: undefined, ...fields, id: ids[at]}))}),
		);
		expect((await readSoloCrewConfig(paths)).agents.map(({provider, model}) => ({provider, model}))).toEqual([
			{provider: 'lmstudio', model: 'qwen/qwen3-coder-30b'},
			{provider: 'openrouter', model: 'some/model'},
			{provider: 'kimi', model: 'opus'},
			{provider: null, model: null},
		]);
		// A provider that isn't a string, or a model no provider takes, isn't read as one.
		await writeFile(
			paths.configFile,
			JSON.stringify({
				agents: [
					{...made, provider: 7},
					{...made, id: OTHER, provider: 'lmstudio', model: 'has space'},
				],
			}),
		);
		expect((await readSoloCrewConfig(paths)).agents).toEqual([{...made, id: OTHER, provider: 'lmstudio', model: null}]);
	});

	it('keeps recorded ids when a retried setup sends more, and replaces the extra folders as a whole', () => {
		const withBot = mergeAgent(made, AGENT, {applicationId: '1', botId: '2', extraFolders: ['/a', '/b']});
		const withChannel = mergeAgent(withBot, AGENT, {guildId: '3', channelId: '4', extraFolders: ['/c']});
		expect(withChannel).toMatchObject({id: AGENT, applicationId: '1', botId: '2', guildId: '3', channelId: '4'});
		expect(withChannel?.extraFolders).toEqual(['/c']);
	});

	it('keeps a recorded bot with the account and server that made it', () => {
		const owned = mergeAgent(made, AGENT, {ownerId: '5', apiUrl: API_URL});
		expect(changesSpriteOwner(owned, {ownerId: '6', apiUrl: 'https://other.example.com/api/v10'})).toBe(false);
		const withBot = mergeAgent(owned, AGENT, {applicationId: '1', botId: '2'});
		expect(changesSpriteOwner(withBot, {ownerId: '6'})).toBe(true);
		expect(changesSpriteOwner(withBot, {apiUrl: 'https://other.example.com/api/v10'})).toBe(true);
		expect(changesSpriteOwner(withBot, {ownerId: '5', apiUrl: API_URL, name: 'Renamed', channelId: '4'})).toBe(false);
	});

	it('round-trips agents in config.json, dropping records that don’t validate or repeat an id', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const agent = mergeAgent(made, AGENT, {extraFolders: ['/Users/someone/notes'], channelId: '4'});
		await writeSoloCrewConfig(paths, {
			workspace: '/Users/someone/Work',
			claudeConfigs: [],
			sprite: null,
			agents: [made],
		});
		expect((await readSoloCrewConfig(paths)).agents).toEqual([made]);
		const raw = JSON.parse(await readFile(paths.configFile, 'utf8'));
		raw.agents = [
			{...agent, extraFolders: ['/Users/someone/notes', 'relative', 7], ownerId: 'someone'},
			{...made, name: 'Copy'},
			{...made, id: OTHER.toUpperCase()},
			{...made, id: 'scout'},
			{...made, id: OTHER, mainFolder: 'workspace/scout'},
			{...made, id: OTHER, name: ''},
			'junk',
		];
		await writeFile(paths.configFile, JSON.stringify(raw));
		expect((await readSoloCrewConfig(paths)).agents).toEqual([{...agent, ownerId: null}]);
	});

	it('still reads an agent through OpenAB as one after a build before them saves its harness as claude', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const config = {workspace: '/Users/someone/Work', claudeConfigs: [], sprite: null};
		const codex: SoloCrewAgentRecord = {...made, harness: 'codex', maxSessions: 3, skipPermissions: true};
		await writeSoloCrewConfig(paths, {...config, agents: [codex]});
		const raw = JSON.parse(await readFile(paths.configFile, 'utf8'));
		expect(raw.agents).toEqual([{...codex, openAbHarness: 'codex'}]);
		// As a build before them saves it: its harness as claude, the fields it doesn't know kept.
		await writeFile(paths.configFile, JSON.stringify({...raw, agents: [{...raw.agents[0], harness: 'claude'}]}));
		expect((await readSoloCrewConfig(paths)).agents).toEqual([codex]);
		// A Claude agent saved over it drops the key, so it reads back as Claude Code's.
		await writeSoloCrewConfig(paths, {...config, agents: [made]});
		expect(JSON.parse(await readFile(paths.configFile, 'utf8')).agents[0]).not.toHaveProperty('openAbHarness');
		expect((await readSoloCrewConfig(paths)).agents).toEqual([made]);
	});

	it('keeps each agent’s .env and access.json in a state folder of its own, readable by the owner only', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const dir = agentStateDir(paths, AGENT);
		expect(dir).toBe(path.join(root, 'data', 'agents', AGENT));
		await writeSpriteEnv(dir, TOKEN, API_URL);
		await writeSpriteAccess(dir, '111', '222');
		for (const folder of [path.join(root, 'data'), path.join(root, 'data', 'agents'), dir]) {
			expect((await stat(folder)).mode & 0o777).toBe(0o700);
		}
		for (const file of ['.env', 'access.json']) expect((await stat(path.join(dir, file))).mode & 0o777).toBe(0o600);
		expect(await readFile(path.join(dir, '.env'), 'utf8')).toBe(
			`SOLOCREW_BOT_TOKEN=${TOKEN}\nDISCORD_API_URL=${API_URL}\n`,
		);
		expect(JSON.parse(await readFile(path.join(dir, 'access.json'), 'utf8'))).toEqual({
			dmPolicy: 'allowlist',
			allowFrom: ['111'],
			groups: {'222': {requireMention: false, allowFrom: ['111']}},
		});
		expect(await readSpriteToken(dir)).toBe(TOKEN);
		expect(await readSpriteToken(agentStateDir(paths, OTHER))).toBeNull();
		expect(await readSpriteToken(paths.spriteStateDir)).toBeNull();
	});
});

describe('readAgentUpdate', () => {
	const offered = [CONFIG];

	it('takes a known provider or none, and a model of any provider, leaving their fit to the save', () => {
		const update = {provider: 'lmstudio', model: 'openai/gpt-oss-20b@mxfp4'} as const;
		expect(readAgentUpdate(update, offered)).toEqual(update);
		for (const fields of [
			{provider: null, model: null},
			{provider: 'qwen', model: 'qwen3.8-max[1m]'},
			{provider: 'deepseek'},
			// A model that doesn't fit the provider still has the shape of one: the save refuses it.
			{provider: 'kimi', model: 'opus'},
		]) {
			expect(readAgentUpdate(fields, offered)).toEqual(fields);
		}
		for (const fields of [
			{provider: 'openrouter'},
			{provider: 'LM Studio'},
			{provider: ''},
			{model: 'has space'},
			{model: '-flag'},
			{model: 'x'.repeat(201)},
			{model: 'made-up[1m]'},
			{model: 7},
		]) {
			expect(readAgentUpdate(fields, offered)).toBeNull();
		}
	});

	it('accepts well-formed fields', () => {
		const update = {
			id: AGENT,
			name: 'Scout',
			claudeConfig: CONFIG,
			mainFolder: MAIN,
			extraFolders: ['/Users/someone/notes', '/Volumes/Shared Drive/docs'],
			applicationId: '1',
			botId: '2',
			token: TOKEN,
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			ownerName: 'someone#0001',
			apiUrl: API_URL,
			skipPermissions: true,
		};
		expect(readAgentUpdate(update, offered)).toEqual(update);
	});

	it('takes chat mode, model and effort in an update, and refuses unknown ones', () => {
		const settings = {chatMode: 'forum', model: 'sonnet', effort: 'high'};
		expect(readAgentUpdate(settings, offered)).toEqual(settings);
		expect(readAgentUpdate({model: null}, offered)).toEqual({model: null});
		for (const value of [{chatMode: 'Forum'}, {model: 'opus[1m]'}, {effort: 'none'}]) {
			expect(readAgentUpdate(value, offered)).toBeNull();
		}
	});

	it('takes this Mac or a device’s ID as the device, and reads a record’s as it is, this Mac when it has none', async () => {
		expect(readAgentUpdate({device: 'local'}, offered)).toEqual({device: 'local'});
		expect(readAgentUpdate({device: OTHER}, offered)).toEqual({device: OTHER});
		expect(readAgentUpdate({device: OTHER.toUpperCase()}, offered)).toBeNull();
		// fork: what runs it and how many conversations at once, which the IPC handler holds to its harness.
		expect(readAgentUpdate({harness: 'grok', maxSessions: 4}, offered)).toEqual({harness: 'grok', maxSessions: 4});
		expect(readAgentUpdate({harness: 'claude', maxSessions: null}, offered)).toEqual({
			harness: 'claude',
			maxSessions: null,
		});
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const agent = (id: string, device: unknown) => ({
			id,
			name: id.slice(0, 4),
			claudeConfig: CONFIG,
			mainFolder: MAIN,
			device,
		});
		await writeFile(paths.configFile, JSON.stringify({agents: [agent(AGENT, OTHER), agent(OTHER, 'studio')]}));
		expect((await readSoloCrewConfig(paths)).agents.map(({device}) => device)).toEqual([OTHER, 'studio']);
	});

	it.each([
		['an id the app didn’t make', {id: 'scout'}],
		['an id in capitals', {id: AGENT.toUpperCase()}],
		['a config that was not offered', {claudeConfig: '/tmp/elsewhere'}],
		['a relative main folder', {mainFolder: 'workspace/scout'}],
		['a relative extra folder', {extraFolders: ['notes']}],
		['extra folders that aren’t a list', {extraFolders: '/Users/someone/notes'}],
		[
			'more extra folders than one tmux command holds',
			{extraFolders: [1, 2, 3, 4, 5].map((n) => `/${'x'.repeat(900)}${n}`)},
		],
		['a harness that isn’t a config platform', {harness: 'openab'}],
		['conversations at once that aren’t a whole number', {maxSessions: 1.5}],
		['conversations at once as text', {maxSessions: '2'}],
		['a device that is neither this Mac nor a device’s ID', {device: 'studio'}],
		['a created-crew flag, which only the Steward has', {guildCreated: true}],
		['a name with a control character', {name: 'Scout\u0007'}],
		['a name with #[, which tmux would keep doubled', {name: '#[x]a'}],
		['a token with a newline', {token: `${TOKEN}\nDISCORD_API_URL=https://evil.example/api/v10`}],
		['plain http', {apiUrl: 'http://chat.example.com/api/v10'}],
		['an inherited key', JSON.parse('{"__proto__": {"x": 1}}')],
		['a list', [MAIN]],
	])('rejects %s', (_label, value) => {
		expect(readAgentUpdate(value, offered)).toBeNull();
	});
});

describe('Stewards on devices', () => {
	const STUDIO = '3c2b1a0f-9e8d-4c7b-a6f5-e4d3c2b1a0f9';
	const MINI = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
	const THIRD = '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d';
	const made = mergeDeviceSteward(null, OTHER, {
		device: STUDIO,
		name: 'studio-steward',
		claudeConfig: CONFIG,
	}) as SoloCrewDeviceStewardRecord;
	const agent = mergeAgent(null, AGENT, {name: 'Scout', claudeConfig: CONFIG, mainFolder: MAIN}) as SoloCrewAgentRecord;

	it('makes one with its device, a name and a config, then merges what a retried setup sends', () => {
		expect(mergeDeviceSteward(null, OTHER, {name: 'studio-steward', claudeConfig: CONFIG})).toBeNull();
		expect(mergeDeviceSteward(null, OTHER, {device: STUDIO, claudeConfig: CONFIG})).toBeNull();
		expect(mergeDeviceSteward(null, OTHER, {device: STUDIO, name: 'studio-steward'})).toBeNull();
		expect(made).toEqual({
			id: OTHER,
			name: 'studio-steward',
			claudeConfig: CONFIG,
			device: STUDIO,
			applicationId: null,
			botId: null,
			guildId: null,
			channelId: null,
			ownerId: null,
			ownerName: null,
			apiUrl: null,
			skipPermissions: false,
		});
		const withBot = mergeDeviceSteward(made, OTHER, {applicationId: '1', botId: '2', ownerId: '5', apiUrl: API_URL});
		expect(mergeDeviceSteward(withBot, OTHER, {guildId: '3', channelId: '4'})).toEqual({
			...made,
			applicationId: '1',
			botId: '2',
			ownerId: '5',
			apiUrl: API_URL,
			guildId: '3',
			channelId: '4',
		});
		expect(changesSpriteOwner(withBot, {ownerId: '6'})).toBe(true);
	});

	it('takes a paired device’s ID, never this Mac, an agent’s name rules and none of an agent’s settings', () => {
		const update = {
			id: OTHER,
			device: STUDIO,
			name: 'studio-steward',
			claudeConfig: CONFIG,
			applicationId: '1',
			botId: '2',
			token: TOKEN,
			guildId: '3',
			channelId: '4',
			ownerId: '5',
			ownerName: 'someone',
			apiUrl: API_URL,
			skipPermissions: true,
		};
		expect(readDeviceStewardUpdate(update, [CONFIG])).toEqual(update);
		const refused = [
			{device: 'local'},
			{device: STUDIO.toUpperCase()},
			{name: '#[x]a'},
			{name: 'Scout\u0007'},
			{name: ' padded'},
			{claudeConfig: '/tmp/elsewhere'},
			{mainFolder: MAIN},
			{extraFolders: []},
			{chatMode: 'direct'},
			{model: null},
			{effort: 'max'},
			{harness: 'claude'},
			{guildCreated: true},
		];
		for (const value of refused) expect(readDeviceStewardUpdate(value, [CONFIG])).toBeNull();
	});

	it('round-trips them and the resident mark, one per device, each with an ID no other record has', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const config = {workspace: '/Users/someone/Work', claudeConfigs: [], sprite: null, agents: [agent]};
		await writeSoloCrewConfig(paths, {...config, stewards: [made], resident: OTHER});
		expect(await readSoloCrewConfig(paths)).toEqual({...config, stewards: [made], resident: OTHER});
		expect((await stat(paths.configFile)).mode & 0o777).toBe(0o600);
		const raw = JSON.parse(await readFile(paths.configFile, 'utf8'));
		expect(raw.agents).toEqual([agent]);
		const onMini = {...made, id: THIRD, device: MINI};
		raw.stewards = [
			made,
			// A second one for the studio, one with an agent's ID, and ones that don't validate.
			{...made, id: THIRD},
			{...made, id: AGENT, device: MINI},
			{...made, id: THIRD, device: 'local'},
			{...made, id: THIRD, device: MINI, name: ''},
			'junk',
			onMini,
			{...onMini, name: 'copy'},
		];
		await writeFile(paths.configFile, JSON.stringify(raw));
		expect((await readSoloCrewConfig(paths)).stewards).toEqual([made, onMini]);
		// Its device is gone from the records: the Steward stays, unreachable there, and keeps its mark.
		expect((await readSoloCrewConfig(paths)).resident).toBe(OTHER);
	});

	it('keeps the resident mark only for this Mac or a Steward it has, and reads none by default', async () => {
		const paths = soloCrewPaths({SOLOCREW_HOME: root});
		const marked = async (resident: unknown, stewards: Array<unknown> = [made]) => {
			await writeFile(paths.configFile, JSON.stringify({agents: [agent], stewards, resident}));
			return (await readSoloCrewConfig(paths)).resident;
		};
		expect(await marked('local')).toBe('local');
		expect(await marked(OTHER)).toBe(OTHER);
		for (const value of [THIRD, AGENT, 'studio', 7, null]) expect(await marked(value)).toBeUndefined();
		expect(await marked(OTHER, [])).toBeUndefined();
		const config = await readSoloCrewConfig(soloCrewPaths({SOLOCREW_HOME: path.join(root, 'fresh')}));
		expect(config).not.toHaveProperty('stewards');
		expect(config).not.toHaveProperty('resident');
	});
});

describe('workspace folders', () => {
	let workspace: string;
	const make = (...folders: Array<string>) =>
		Promise.all(folders.map((folder) => mkdir(path.join(workspace, folder), {recursive: true})));

	beforeEach(async () => {
		workspace = path.join(root, 'SoloCrew', 'workspace');
		await make('scout/.git/objects', 'acme/ledger/notes/deep/deeper', 'acme/_shared', '.hidden/inside', 'Mixed Case');
		await writeFile(path.join(workspace, 'scout', 'README.md'), 'hi');
		await mkdir(path.join(root, 'outside', 'secret'), {recursive: true});
		await symlink(path.join(root, 'outside'), path.join(workspace, 'link-out'));
		await symlink(path.join(workspace, 'scout'), path.join(workspace, 'link-in'));
	});

	it('lists folders at any depth, leaving out hidden ones and never following a symbolic link', async () => {
		expect(await listWorkspaceFolders(workspace)).toEqual({
			root: workspace,
			folders: [
				'Mixed Case',
				'acme',
				'acme/_shared',
				'acme/ledger',
				'acme/ledger/notes',
				'acme/ledger/notes/deep',
				'acme/ledger/notes/deep/deeper',
				'scout',
			],
			truncated: false,
		});
	});

	it('filters by any part of the path below workspace/, in any case', async () => {
		expect((await listWorkspaceFolders(workspace, 'LEDGER/no')).folders).toEqual([
			'acme/ledger/notes',
			'acme/ledger/notes/deep',
			'acme/ledger/notes/deep/deeper',
		]);
		expect((await listWorkspaceFolders(workspace, 'mixed c')).folders).toEqual(['Mixed Case']);
		expect((await listWorkspaceFolders(workspace, 'secret')).folders).toEqual([]);
		expect((await listWorkspaceFolders(workspace, 'objects')).folders).toEqual([]);
	});

	it('stops at its limits, shallowest folders first, and says the list was cut short', async () => {
		expect(await listWorkspaceFolders(workspace, '', {folders: 3, visits: 100})).toEqual({
			root: workspace,
			folders: ['Mixed Case', 'acme', 'scout'],
			truncated: true,
		});
		// The root, Mixed Case and acme are all it looks into.
		expect(await listWorkspaceFolders(workspace, 'deeper', {folders: 100, visits: 3})).toEqual({
			root: workspace,
			folders: [],
			truncated: true,
		});
		expect((await listWorkspaceFolders(workspace, 'deeper', {folders: 1, visits: 100})).truncated).toBe(false);
	});

	it('leaves out a folder whose path a save would refuse, and what is under it', async () => {
		await make('bad\tname/inner');
		expect((await listWorkspaceFolders(workspace)).folders).not.toContain('bad\tname');
		expect((await listWorkspaceFolders(workspace, 'inner')).folders).toEqual([]);
	});

	it('lists nothing before workspace/ exists', async () => {
		const missing = path.join(root, 'Elsewhere', 'workspace');
		expect(await listWorkspaceFolders(missing)).toEqual({root: missing, folders: [], truncated: false});
	});

	it('makes workspace/<name>/, workspace/ too, and leaves one that is there untouched', async () => {
		const fresh = path.join(root, 'New', 'workspace');
		const made = path.join(fresh, 'Scout Bot');
		expect(await createWorkspaceFolder(fresh, 'Scout Bot')).toEqual({folder: made, made: [made]});
		expect((await stat(path.join(fresh, 'Scout Bot'))).isDirectory()).toBe(true);
		expect(await createWorkspaceFolder(workspace, 'scout')).toEqual({folder: path.join(workspace, 'scout'), made: []});
		expect(await readFile(path.join(workspace, 'scout', 'README.md'), 'utf8')).toBe('hi');
	});

	it('refuses a name already taken by a file, or by a link out of workspace/, and gives a link in as its folder', async () => {
		await writeFile(path.join(workspace, 'notes.txt'), 'mine');
		await expect(createWorkspaceFolder(workspace, 'notes.txt')).rejects.toThrow(/isn’t a folder inside it/);
		await expect(createWorkspaceFolder(workspace, 'link-out')).rejects.toThrow(/isn’t a folder inside it/);
		// A file part way down the path, and a path too long for the disk: nothing is made, nor left.
		await expect(createWorkspaceFolder(workspace, 'notes.txt/inner')).rejects.toThrow(/isn’t a folder inside it/);
		// Too long only on macOS, whose paths stop at 1,023 bytes; Linux takes this one.
		if (process.platform === 'darwin') {
			const long = Array.from({length: 8}, () => '寫'.repeat(80)).join('/');
			await expect(createWorkspaceFolder(workspace, long)).rejects.toThrow();
			expect(await readdir(workspace)).not.toContain('寫'.repeat(80));
		}
		expect(await readFile(path.join(workspace, 'notes.txt'), 'utf8')).toBe('mine');
		expect(await createWorkspaceFolder(workspace, 'link-in')).toEqual({
			folder: path.join(workspace, 'scout'),
			made: [],
		});
		// A folder made through a link in workspace/ is kept as the folder the link leads to.
		expect(await createWorkspaceFolder(workspace, 'link-in/notes')).toEqual({
			folder: path.join(workspace, 'scout', 'notes'),
			made: [path.join(workspace, 'scout', 'notes')],
		});
	});

	it('gives a folder inside workspace/ as its path there once links are resolved, never workspace/ itself', async () => {
		const ledger = path.join(workspace, 'acme', 'ledger');
		expect(await folderInside(workspace, ledger)).toBe(ledger);
		expect(await folderInside(workspace, path.join(workspace, 'link-in'))).toBe(path.join(workspace, 'scout'));
		expect(await folderInside(workspace, workspace)).toBeNull();
		expect(await folderInside(workspace, path.join(workspace, 'link-out'))).toBeNull();
		expect(await folderInside(workspace, path.join(workspace, 'link-out', 'secret'))).toBeNull();
		expect(await folderInside(workspace, path.join(workspace, 'scout', 'README.md'))).toBeNull();
		expect(await folderInside(workspace, path.join(workspace, 'missing'))).toBeNull();
		expect(await folderInside(workspace, path.join(root, 'outside'))).toBeNull();
		// Inside, but not a path config.json can keep.
		await mkdir(path.join(workspace, 'tab\there'));
		expect(await folderInside(workspace, path.join(workspace, 'tab\there'))).toBeNull();
	});
});
