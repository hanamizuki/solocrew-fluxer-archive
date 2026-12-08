// SPDX-License-Identifier: AGPL-3.0-or-later

import Authentication from '@app/features/auth/state/Authentication';
import Channels from '@app/features/channel/state/Channels';
import Permission from '@app/features/permissions/state/Permission';
import {currentApiUrl} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import {agentForChannel, soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {soloCrewDesktop} from '@app/features/solocrew/SoloCrewDesktop';
import type {
	ChannelSettingsTab,
	ChannelSettingsTabType,
} from '@app/features/user/components/settings_utils/ChannelSettingsConstants';
import {getChannelSettingsTabs} from '@app/features/user/components/settings_utils/ChannelSettingsConstants';
import {ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import type {I18n} from '@lingui/core';

export interface ChannelSettingsModalProps {
	channelId: string;
	initialMobileTab?: ChannelSettingsTabType;
}

/**
 * fork: SoloCrew's Agent tab, only in the macOS app, where the agents' settings live, and only on the
 * channel of a set-up agent of the signed-in account on this server; it stays while it is open, so
 * an agent moved to a forum from it can say where it went.
 */
export function hasAgentTab(channelId: string): boolean {
	if (soloCrewDesktop() === null) return false;
	const account = {ownerId: Authentication.currentUserId, apiUrl: currentApiUrl()};
	return agentForChannel(channelId, account) !== undefined || soloCrewAgents.shownIn === channelId;
}

export function getAvailableTabs(i18n: I18n, channelId: string): Array<ChannelSettingsTab> {
	const tabs = getChannelSettingsTabs(i18n).filter((tab) => tab.type !== 'agent' || hasAgentTab(channelId));
	const channel = Channels.getChannel(channelId);
	if (!channel) return tabs;
	let filteredTabs = tabs;
	if (channel.type === ChannelTypes.GUILD_CATEGORY) {
		filteredTabs = filteredTabs.filter((tab) => tab.type === 'overview' || tab.type === 'permissions');
	}
	if (channel.type === ChannelTypes.GUILD_LINK) {
		filteredTabs = filteredTabs.filter((tab) => tab.type !== 'webhooks');
	}
	const permissionContext = {channelId: channel.id, guildId: channel.guildId};
	const canUpdateRtcRegion =
		channel.type === ChannelTypes.GUILD_VOICE && Permission.can(Permissions.UPDATE_RTC_REGION, permissionContext);
	return filteredTabs.filter((tab) => {
		if (!tab.permission) return true;
		if (Permission.can(tab.permission, permissionContext)) {
			return true;
		}
		if (tab.type === 'overview' && canUpdateRtcRegion) {
			return true;
		}
		return false;
	});
}

export function getGroupedSettingsTabs(availableTabs: Array<ChannelSettingsTab>) {
	return availableTabs.reduce(
		(acc: Record<string, Array<ChannelSettingsTab>>, tab: ChannelSettingsTab) => {
			if (!acc[tab.category]) {
				acc[tab.category] = [];
			}
			acc[tab.category].push(tab);
			return acc;
		},
		{} as Record<string, Array<ChannelSettingsTab>>,
	);
}
