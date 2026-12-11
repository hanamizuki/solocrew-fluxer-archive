// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew settings API sends each call through its own channel, with only the value it
// was given; the main process checks that value.

import {createSoloCrewPreloadAPI} from '@electron/preload/SoloCrewPreload';
import {SOLOCREW_CHANNELS} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {describe, expect, it} from 'vitest';

describe('createSoloCrewPreloadAPI', () => {
	it('exists on macOS only', () => {
		expect(createSoloCrewPreloadAPI({invoke: async () => null}, 'linux')).toEqual({});
		expect(createSoloCrewPreloadAPI({invoke: async () => null}, 'win32')).toEqual({});
	});

	it('sends each agent, folder and device call through its own channel', async () => {
		const calls: Array<Array<unknown>> = [];
		const invoke = async (...args: Array<unknown>) => {
			calls.push(args);
			return null;
		};
		const api = createSoloCrewPreloadAPI({invoke}, 'darwin').soloCrew;
		const id = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
		await api?.saveAgent({name: 'Scout'});
		await api?.agentStatus(id);
		await api?.startAgent(id);
		await api?.stopAgent(id);
		await api?.restartAgent(id);
		await api?.listFolders('ledger');
		await api?.listFolders();
		await api?.isMainFolder('/Users/someone/SoloCrew/workspace/Scout');
		await api?.createFolder('Scout');
		await api?.removeFolder('Scout');
		await api?.chooseExtraFolder();
		const pairing = {address: 'studio.tailnet.example', node: 'n10', user: 'someone', password: 'secret'};
		await api?.devices();
		await api?.discoverDevices();
		await api?.pairDevice(pairing);
		await api?.checkDevice(id);
		await api?.removeDevice(id);
		await api?.check('/Users/someone/.claude');
		await api?.check('/Users/someone/.claude', id);
		await api?.listFolders('ledger', id);
		await api?.isMainFolder('/Users/someone/SoloCrew/workspace/Scout', id);
		await api?.createFolder('Scout', id);
		await api?.removeFolder('Scout', id);
		await api?.deviceClaudeConfigs(id);
		await api?.isDeviceFolder(id, '/Users/someone/Notes');
		await api?.installOnDevice(id, 'tmux');
		await api?.installOnDevice(id, 'git');
		await api?.installHomebrewOnDevice(id, 'secret');
		await api?.newDeviceConfig(id, 'writer');
		await api?.deviceGit(id);
		await api?.deviceSleep(id);
		await api?.keepDeviceAwake(id, 'secret');
		await api?.installGit();
		await api?.lmStudioModels('local');
		await api?.lmStudioModels(id);
		await api?.github();
		await api?.workspaceSync();
		await api?.connectWorkspace('solocrew-workspace');
		await api?.connectWorkspace();
		expect(calls).toEqual([
			[SOLOCREW_CHANNELS.saveAgent, {name: 'Scout'}],
			[SOLOCREW_CHANNELS.agentStatus, id],
			[SOLOCREW_CHANNELS.startAgent, id],
			[SOLOCREW_CHANNELS.stopAgent, id],
			[SOLOCREW_CHANNELS.restartAgent, id],
			// Without a device, this Mac's.
			[SOLOCREW_CHANNELS.listFolders, 'ledger', undefined],
			[SOLOCREW_CHANNELS.listFolders, undefined, undefined],
			[SOLOCREW_CHANNELS.isMainFolder, '/Users/someone/SoloCrew/workspace/Scout', undefined],
			[SOLOCREW_CHANNELS.createFolder, 'Scout', undefined],
			[SOLOCREW_CHANNELS.removeFolder, 'Scout', undefined],
			[SOLOCREW_CHANNELS.chooseExtraFolder],
			[SOLOCREW_CHANNELS.devices],
			[SOLOCREW_CHANNELS.discoverDevices],
			[SOLOCREW_CHANNELS.pairDevice, pairing],
			[SOLOCREW_CHANNELS.checkDevice, id],
			[SOLOCREW_CHANNELS.removeDevice, id],
			[SOLOCREW_CHANNELS.check, '/Users/someone/.claude', undefined],
			[SOLOCREW_CHANNELS.check, '/Users/someone/.claude', id],
			[SOLOCREW_CHANNELS.listFolders, 'ledger', id],
			[SOLOCREW_CHANNELS.isMainFolder, '/Users/someone/SoloCrew/workspace/Scout', id],
			[SOLOCREW_CHANNELS.createFolder, 'Scout', id],
			[SOLOCREW_CHANNELS.removeFolder, 'Scout', id],
			[SOLOCREW_CHANNELS.deviceClaudeConfigs, id],
			[SOLOCREW_CHANNELS.isDeviceFolder, id, '/Users/someone/Notes'],
			[SOLOCREW_CHANNELS.installOnDevice, id, 'tmux'],
			[SOLOCREW_CHANNELS.installOnDevice, id, 'git'],
			[SOLOCREW_CHANNELS.installHomebrewOnDevice, id, 'secret'],
			[SOLOCREW_CHANNELS.newDeviceConfig, id, 'writer', undefined],
			[SOLOCREW_CHANNELS.deviceGit, id],
			[SOLOCREW_CHANNELS.deviceSleep, id],
			[SOLOCREW_CHANNELS.keepDeviceAwake, id, 'secret'],
			[SOLOCREW_CHANNELS.installGit],
			[SOLOCREW_CHANNELS.lmStudioModels, 'local'],
			[SOLOCREW_CHANNELS.lmStudioModels, id],
			[SOLOCREW_CHANNELS.github],
			[SOLOCREW_CHANNELS.workspaceSync],
			[SOLOCREW_CHANNELS.connectWorkspace, 'solocrew-workspace'],
			// None: go on with the one being connected.
			[SOLOCREW_CHANNELS.connectWorkspace, undefined],
		]);
	});

	it('sends each call for Stewards on devices, the resident mark and a claimed agent’s crew through its own channel', async () => {
		const calls: Array<Array<unknown>> = [];
		const invoke = async (...args: Array<unknown>) => {
			calls.push(args);
			return null;
		};
		const api = createSoloCrewPreloadAPI({invoke}, 'darwin').soloCrew;
		const id = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
		const first = {device: id, name: 'studio-steward', claudeConfig: '/Users/someone/.claude'};
		await api?.saveDeviceSteward(first);
		await api?.saveDeviceSteward({id, skipPermissions: true});
		await api?.deviceStewardStatus(id);
		await api?.startDeviceSteward(id);
		await api?.stopDeviceSteward(id);
		await api?.restartDeviceSteward(id);
		await api?.setResident('local');
		await api?.setResident(id);
		await api?.setResident(null);
		const update = {account: 'writer-bot', botId: '42', ownerId: '1', apiUrl: 'https://chat.example.com/api/v10'};
		await api?.saveClaim(id, update);
		await api?.joinCrewOnDevice(id, {dryRun: true});
		expect(calls).toEqual([
			[SOLOCREW_CHANNELS.saveDeviceSteward, first],
			[SOLOCREW_CHANNELS.saveDeviceSteward, {id, skipPermissions: true}],
			[SOLOCREW_CHANNELS.deviceStewardStatus, id],
			[SOLOCREW_CHANNELS.startDeviceSteward, id],
			[SOLOCREW_CHANNELS.stopDeviceSteward, id],
			[SOLOCREW_CHANNELS.restartDeviceSteward, id],
			[SOLOCREW_CHANNELS.setResident, 'local'],
			[SOLOCREW_CHANNELS.setResident, id],
			[SOLOCREW_CHANNELS.setResident, null],
			[SOLOCREW_CHANNELS.saveClaim, id, update],
			[SOLOCREW_CHANNELS.joinCrewOnDevice, id, {dryRun: true}],
		]);
	});

	it('sends each call for configs and their instructions through its own channel', async () => {
		const calls: Array<Array<unknown>> = [];
		const invoke = async (...args: Array<unknown>) => {
			calls.push(args);
			return null;
		};
		const api = createSoloCrewPreloadAPI({invoke}, 'darwin').soloCrew;
		const id = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
		const save = {name: 'builder', text: 'Build things.\n', revision: null, workspace: '/Users/someone/SoloCrew'};
		await api?.configs('local');
		await api?.configs(id);
		await api?.configNames();
		await api?.configInstructions(null);
		await api?.configInstructions('builder');
		await api?.saveConfigInstructions(save);
		await api?.applyConfig('builder');
		await api?.applyConfig('builder', {device: id, replaceEdited: true});
		await api?.newDeviceConfig('local', 'writer');
		await api?.newDeviceConfig(id, 'writer', 'grok');
		await api?.checkConfig('codex', '/Users/someone/SoloCrew/harness/codex/writer');
		await api?.checkConfig('antigravity', '/Users/someone/.gemini', id);
		expect(calls).toEqual([
			[SOLOCREW_CHANNELS.configs, 'local'],
			[SOLOCREW_CHANNELS.configs, id],
			[SOLOCREW_CHANNELS.configNames],
			[SOLOCREW_CHANNELS.configInstructions, null],
			[SOLOCREW_CHANNELS.configInstructions, 'builder'],
			[SOLOCREW_CHANNELS.saveConfigInstructions, save],
			[SOLOCREW_CHANNELS.applyConfig, 'builder', undefined],
			[SOLOCREW_CHANNELS.applyConfig, 'builder', {device: id, replaceEdited: true}],
			[SOLOCREW_CHANNELS.newDeviceConfig, 'local', 'writer', undefined],
			[SOLOCREW_CHANNELS.newDeviceConfig, id, 'writer', 'grok'],
			[SOLOCREW_CHANNELS.checkConfig, 'codex', '/Users/someone/SoloCrew/harness/codex/writer', undefined],
			[SOLOCREW_CHANNELS.checkConfig, 'antigravity', '/Users/someone/.gemini', id],
		]);
	});

	it('sends each call for keys through its own channel, the value only with setKey', async () => {
		const calls: Array<Array<unknown>> = [];
		const invoke = async (...args: Array<unknown>) => {
			calls.push(args);
			return null;
		};
		const api = createSoloCrewPreloadAPI({invoke}, 'darwin').soloCrew;
		const id = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
		await api?.keys();
		await api?.setKey('KIMI_API_KEY', 'sk-typed-once');
		await api?.removeKey('KIMI_API_KEY');
		await api?.keysOn('local', ['KIMI_API_KEY']);
		await api?.keysOn(id, ['KIMI_API_KEY', 'SENTRY_TOKEN']);
		expect(calls).toEqual([
			[SOLOCREW_CHANNELS.keys],
			[SOLOCREW_CHANNELS.setKey, 'KIMI_API_KEY', 'sk-typed-once'],
			[SOLOCREW_CHANNELS.removeKey, 'KIMI_API_KEY'],
			[SOLOCREW_CHANNELS.keysOn, 'local', ['KIMI_API_KEY']],
			[SOLOCREW_CHANNELS.keysOn, id, ['KIMI_API_KEY', 'SENTRY_TOKEN']],
		]);
	});

	it('sends each call for connectors and their sign-ins through its own channel', async () => {
		const calls: Array<Array<unknown>> = [];
		const invoke = async (...args: Array<unknown>) => {
			calls.push(args);
			return null;
		};
		const api = createSoloCrewPreloadAPI({invoke}, 'darwin').soloCrew;
		const id = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
		const config = '/Users/someone/SoloCrew/harness/claude/builder';
		await api?.connectors(id, config);
		await api?.addConnector('builder', {catalog: 'datadog', variable: 'datadoghq.eu'});
		await api?.addConnector('builder', {text: 'https://mcp.example.com/mcp', name: 'example'});
		await api?.previewConnector('builder', {text: 'claude mcp add --transport http linear https://mcp.linear.app/mcp'});
		await api?.removeConnector('builder', 'figma');
		await api?.adoptConnector('local', config, 'linear');
		await api?.startConnectorLogin(id, config, 'figma');
		await api?.openConnectorLogin('login-1');
		await api?.pasteConnectorLogin('login-1', 'http://localhost:45555/callback?code=c&state=s');
		await api?.connectorLoginStatus('login-1');
		await api?.cancelConnectorLogin('login-1');
		expect(calls).toEqual([
			[SOLOCREW_CHANNELS.connectors, id, config],
			[SOLOCREW_CHANNELS.addConnector, 'builder', {catalog: 'datadog', variable: 'datadoghq.eu'}],
			[SOLOCREW_CHANNELS.addConnector, 'builder', {text: 'https://mcp.example.com/mcp', name: 'example'}],
			[
				SOLOCREW_CHANNELS.previewConnector,
				'builder',
				{text: 'claude mcp add --transport http linear https://mcp.linear.app/mcp'},
			],
			[SOLOCREW_CHANNELS.removeConnector, 'builder', 'figma'],
			// Three values go as one record.
			[SOLOCREW_CHANNELS.adoptConnector, {device: 'local', config, server: 'linear'}],
			[SOLOCREW_CHANNELS.startConnectorLogin, {device: id, config, server: 'figma'}],
			[SOLOCREW_CHANNELS.openConnectorLogin, 'login-1'],
			[SOLOCREW_CHANNELS.pasteConnectorLogin, 'login-1', 'http://localhost:45555/callback?code=c&state=s'],
			[SOLOCREW_CHANNELS.connectorLoginStatus, 'login-1'],
			[SOLOCREW_CHANNELS.cancelConnectorLogin, 'login-1'],
		]);
	});
});
