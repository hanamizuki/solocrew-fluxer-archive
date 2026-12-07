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
		expect(calls).toEqual([
			[SOLOCREW_CHANNELS.saveAgent, {name: 'Scout'}],
			[SOLOCREW_CHANNELS.agentStatus, id],
			[SOLOCREW_CHANNELS.startAgent, id],
			[SOLOCREW_CHANNELS.stopAgent, id],
			[SOLOCREW_CHANNELS.restartAgent, id],
			[SOLOCREW_CHANNELS.listFolders, 'ledger'],
			[SOLOCREW_CHANNELS.listFolders, undefined],
			[SOLOCREW_CHANNELS.isMainFolder, '/Users/someone/SoloCrew/workspace/Scout'],
			[SOLOCREW_CHANNELS.createFolder, 'Scout'],
			[SOLOCREW_CHANNELS.removeFolder, 'Scout'],
			[SOLOCREW_CHANNELS.chooseExtraFolder],
			[SOLOCREW_CHANNELS.devices],
			[SOLOCREW_CHANNELS.discoverDevices],
			[SOLOCREW_CHANNELS.pairDevice, pairing],
			[SOLOCREW_CHANNELS.checkDevice, id],
			[SOLOCREW_CHANNELS.removeDevice, id],
		]);
	});
});
