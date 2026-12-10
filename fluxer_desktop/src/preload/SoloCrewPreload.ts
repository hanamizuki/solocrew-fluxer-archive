// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's settings API. Only the macOS app has it; elsewhere the field is absent, so the
// web app doesn't show the settings button.

import {
	SOLOCREW_CHANNELS,
	type SoloCrewAgent,
	type SoloCrewAgentUpdate,
	type SoloCrewApplyOptions,
	type SoloCrewCheck,
	type SoloCrewClaimPick,
	type SoloCrewClaimUpdate,
	type SoloCrewConfigApplied,
	type SoloCrewConfigCheck,
	type SoloCrewConfigName,
	type SoloCrewConfigs,
	type SoloCrewConnect,
	type SoloCrewConnectorChange,
	type SoloCrewConnectorInput,
	type SoloCrewConnectorLogin,
	type SoloCrewConnectorLoginStatus,
	type SoloCrewConnectorPreview,
	type SoloCrewConnectors,
	type SoloCrewCrewJoin,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceCheck,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSleep,
	type SoloCrewDeviceSteward,
	type SoloCrewDeviceStewardUpdate,
	type SoloCrewDeviceTool,
	type SoloCrewDiscovery,
	type SoloCrewFolders,
	type SoloCrewGit,
	type SoloCrewGitHub,
	type SoloCrewHomebrewInstall,
	type SoloCrewInstructions,
	type SoloCrewInstructionsSave,
	type SoloCrewInstructionsSaved,
	type SoloCrewKeepAwake,
	type SoloCrewKeyChange,
	type SoloCrewKeysOn,
	type SoloCrewLmStudioModels,
	type SoloCrewNewConfig,
	type SoloCrewPairing,
	type SoloCrewPairRequest,
	type SoloCrewPlatform,
	type SoloCrewRemoval,
	type SoloCrewScan,
	type SoloCrewSpriteUpdate,
	type SoloCrewState,
	type SoloCrewStatus,
	type SoloCrewWorkspaceSync,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

interface SoloCrewInvoker {
	invoke: (channel: string, ...args: Array<unknown>) => Promise<unknown>;
}

export function createSoloCrewPreloadAPI(
	renderer: SoloCrewInvoker,
	platform: NodeJS.Platform = process.platform,
): {readonly soloCrew?: SoloCrewDesktopAPI} {
	if (platform !== 'darwin') return {};
	const state = (channel: string, ...args: Array<unknown>) =>
		renderer.invoke(channel, ...args) as Promise<SoloCrewState>;
	const status = (channel: string, ...args: Array<unknown>) =>
		renderer.invoke(channel, ...args) as Promise<SoloCrewStatus>;
	const change = (channel: string, ...args: Array<unknown>) =>
		renderer.invoke(channel, ...args) as Promise<SoloCrewConnectorChange>;
	const login = (channel: string, ...args: Array<unknown>) =>
		renderer.invoke(channel, ...args) as Promise<SoloCrewConnectorLoginStatus>;
	return Object.freeze({
		soloCrew: Object.freeze<SoloCrewDesktopAPI>({
			state: () => state(SOLOCREW_CHANNELS.state),
			chooseWorkspace: () => state(SOLOCREW_CHANNELS.chooseWorkspace),
			addClaudeConfig: () => state(SOLOCREW_CHANNELS.addClaudeConfig),
			check: (claudeConfig: string, device?: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.check, claudeConfig, device) as Promise<SoloCrewCheck>,
			saveSprite: (update: SoloCrewSpriteUpdate) => state(SOLOCREW_CHANNELS.saveSprite, update),
			status: () => status(SOLOCREW_CHANNELS.status),
			start: () => status(SOLOCREW_CHANNELS.start),
			stop: () => status(SOLOCREW_CHANNELS.stop),
			restart: () => status(SOLOCREW_CHANNELS.restart),
			saveAgent: (update: SoloCrewAgentUpdate) =>
				renderer.invoke(SOLOCREW_CHANNELS.saveAgent, update) as Promise<SoloCrewAgent>,
			agentStatus: (id: string) => status(SOLOCREW_CHANNELS.agentStatus, id),
			startAgent: (id: string) => status(SOLOCREW_CHANNELS.startAgent, id),
			stopAgent: (id: string) => status(SOLOCREW_CHANNELS.stopAgent, id),
			restartAgent: (id: string) => status(SOLOCREW_CHANNELS.restartAgent, id),
			listFolders: (filter?: string, device?: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.listFolders, filter, device) as Promise<SoloCrewFolders>,
			isMainFolder: (folder: string, device?: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.isMainFolder, folder, device) as Promise<boolean>,
			createFolder: (name: string, device?: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.createFolder, name, device) as Promise<string>,
			removeFolder: (name: string, device?: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.removeFolder, name, device) as Promise<void>,
			chooseExtraFolder: () => renderer.invoke(SOLOCREW_CHANNELS.chooseExtraFolder) as Promise<string | null>,
			devices: () => renderer.invoke(SOLOCREW_CHANNELS.devices) as Promise<ReadonlyArray<SoloCrewDeviceRecord>>,
			discoverDevices: () => renderer.invoke(SOLOCREW_CHANNELS.discoverDevices) as Promise<SoloCrewDiscovery>,
			pairDevice: (request: SoloCrewPairRequest) =>
				renderer.invoke(SOLOCREW_CHANNELS.pairDevice, request) as Promise<SoloCrewPairing>,
			checkDevice: (id: string) => renderer.invoke(SOLOCREW_CHANNELS.checkDevice, id) as Promise<SoloCrewDeviceCheck>,
			removeDevice: (id: string) => renderer.invoke(SOLOCREW_CHANNELS.removeDevice, id) as Promise<SoloCrewRemoval>,
			deviceClaudeConfigs: (device: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.deviceClaudeConfigs, device) as Promise<ReadonlyArray<string>>,
			isDeviceFolder: (device: string, folder: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.isDeviceFolder, device, folder) as Promise<boolean>,
			installOnDevice: (device: string, tool: SoloCrewDeviceTool) =>
				renderer.invoke(SOLOCREW_CHANNELS.installOnDevice, device, tool) as Promise<void>,
			installHomebrewOnDevice: (device: string, password: string) =>
				renderer.invoke(
					SOLOCREW_CHANNELS.installHomebrewOnDevice,
					device,
					password,
				) as Promise<SoloCrewHomebrewInstall>,
			newDeviceConfig: (device: SoloCrewDevice, name: string, platform?: SoloCrewPlatform) =>
				renderer.invoke(SOLOCREW_CHANNELS.newDeviceConfig, device, name, platform) as Promise<SoloCrewNewConfig>,
			saveDeviceSteward: (update: SoloCrewDeviceStewardUpdate) =>
				renderer.invoke(SOLOCREW_CHANNELS.saveDeviceSteward, update) as Promise<SoloCrewDeviceSteward>,
			deviceStewardStatus: (id: string) => status(SOLOCREW_CHANNELS.deviceStewardStatus, id),
			startDeviceSteward: (id: string) => status(SOLOCREW_CHANNELS.startDeviceSteward, id),
			stopDeviceSteward: (id: string) => status(SOLOCREW_CHANNELS.stopDeviceSteward, id),
			restartDeviceSteward: (id: string) => status(SOLOCREW_CHANNELS.restartDeviceSteward, id),
			setResident: (resident: string | null) => state(SOLOCREW_CHANNELS.setResident, resident),
			scanAgents: (device: SoloCrewDevice, apiUrl: string | null) =>
				renderer.invoke(SOLOCREW_CHANNELS.scanAgents, device, apiUrl) as Promise<SoloCrewScan>,
			claimAgents: (device: SoloCrewDevice, picks: ReadonlyArray<SoloCrewClaimPick>) =>
				state(SOLOCREW_CHANNELS.claimAgents, device, picks),
			unclaimAgent: (id: string) => state(SOLOCREW_CHANNELS.unclaimAgent, id),
			saveClaim: (id: string, update: SoloCrewClaimUpdate) => state(SOLOCREW_CHANNELS.saveClaim, id, update),
			joinCrewOnDevice: (id: string, options: {readonly dryRun: boolean}) =>
				renderer.invoke(SOLOCREW_CHANNELS.joinCrewOnDevice, id, options) as Promise<SoloCrewCrewJoin>,
			installGit: () => renderer.invoke(SOLOCREW_CHANNELS.installGit) as Promise<void>,
			deviceGit: (device: string) => renderer.invoke(SOLOCREW_CHANNELS.deviceGit, device) as Promise<SoloCrewGit>,
			deviceSleep: (device: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.deviceSleep, device) as Promise<SoloCrewDeviceSleep>,
			keepDeviceAwake: (device: string, password: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.keepDeviceAwake, device, password) as Promise<SoloCrewKeepAwake>,
			configs: (device: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.configs, device) as Promise<SoloCrewConfigs>,
			configNames: () => renderer.invoke(SOLOCREW_CHANNELS.configNames) as Promise<ReadonlyArray<SoloCrewConfigName>>,
			configInstructions: (name: string | null) =>
				renderer.invoke(SOLOCREW_CHANNELS.configInstructions, name) as Promise<SoloCrewInstructions>,
			saveConfigInstructions: (save: SoloCrewInstructionsSave) =>
				renderer.invoke(SOLOCREW_CHANNELS.saveConfigInstructions, save) as Promise<SoloCrewInstructionsSaved>,
			applyConfig: (name: string, options?: SoloCrewApplyOptions) =>
				renderer.invoke(SOLOCREW_CHANNELS.applyConfig, name, options) as Promise<ReadonlyArray<SoloCrewConfigApplied>>,
			keys: () => renderer.invoke(SOLOCREW_CHANNELS.keys) as Promise<ReadonlyArray<string>>,
			setKey: (key: string, value: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.setKey, key, value) as Promise<ReadonlyArray<SoloCrewKeyChange>>,
			removeKey: (key: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.removeKey, key) as Promise<ReadonlyArray<SoloCrewKeyChange>>,
			keysOn: (device: SoloCrewDevice, keys: ReadonlyArray<string>) =>
				renderer.invoke(SOLOCREW_CHANNELS.keysOn, device, keys) as Promise<SoloCrewKeysOn>,
			checkConfig: (platform: Exclude<SoloCrewPlatform, 'claude'>, path: string, device?: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.checkConfig, platform, path, device) as Promise<SoloCrewConfigCheck>,
			lmStudioModels: (device: SoloCrewDevice) =>
				renderer.invoke(SOLOCREW_CHANNELS.lmStudioModels, device) as Promise<SoloCrewLmStudioModels>,
			github: () => renderer.invoke(SOLOCREW_CHANNELS.github) as Promise<SoloCrewGitHub>,
			workspaceSync: () => renderer.invoke(SOLOCREW_CHANNELS.workspaceSync) as Promise<SoloCrewWorkspaceSync>,
			connectWorkspace: (repository?: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.connectWorkspace, repository) as Promise<SoloCrewConnect>,
			connectors: (device: SoloCrewDevice, config: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.connectors, device, config) as Promise<SoloCrewConnectors>,
			addConnector: (name: string, input: SoloCrewConnectorInput) =>
				change(SOLOCREW_CHANNELS.addConnector, name, input),
			previewConnector: (name: string, input: SoloCrewConnectorInput) =>
				renderer.invoke(SOLOCREW_CHANNELS.previewConnector, name, input) as Promise<SoloCrewConnectorPreview>,
			removeConnector: (name: string, connector: string) => change(SOLOCREW_CHANNELS.removeConnector, name, connector),
			// Three values in one: the main process takes two after the event.
			adoptConnector: (device: SoloCrewDevice, config: string, server: string) =>
				change(SOLOCREW_CHANNELS.adoptConnector, {device, config, server}),
			startConnectorLogin: (device: SoloCrewDevice, config: string, server: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.startConnectorLogin, {
					device,
					config,
					server,
				}) as Promise<SoloCrewConnectorLogin>,
			openConnectorLogin: (loginId: string) =>
				renderer.invoke(SOLOCREW_CHANNELS.openConnectorLogin, loginId) as Promise<void>,
			pasteConnectorLogin: (loginId: string, url: string) => login(SOLOCREW_CHANNELS.pasteConnectorLogin, loginId, url),
			connectorLoginStatus: (loginId: string) => login(SOLOCREW_CHANNELS.connectorLoginStatus, loginId),
			cancelConnectorLogin: (loginId: string) => login(SOLOCREW_CHANNELS.cancelConnectorLogin, loginId),
		}),
	});
}
