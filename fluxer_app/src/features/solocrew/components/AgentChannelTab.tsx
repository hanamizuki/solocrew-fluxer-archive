// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Agent tab of an agent channel's settings in the macOS app: the agent's status and its
// edit, as on SoloCrew settings' Agents tab, for its owner. The tab shows only where the agent's
// settings live (ChannelSettingsModalUtils), so the web never loads this.

import Authentication from '@app/features/auth/state/Authentication';
import {AgentForm} from '@app/features/solocrew/components/CreateAgentForm';
import {AgentStatusView, currentApiUrl} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {agentForChannel, soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {soloCrewDesktop} from '@app/features/solocrew/SoloCrewDesktop';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {canEdit} from '@app/features/solocrew/SpriteSetup';
import {Spinner} from '@app/features/ui/components/Spinner';
import type {SoloCrewAgent} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import {useEffect, useState} from 'react';

const AgentChannelTab = observer(({channelId}: {channelId: string}) => {
	const {i18n} = useLingui();
	const desktop = soloCrewDesktop();
	const account = {ownerId: Authentication.currentUserId, apiUrl: currentApiUrl()};
	// The agent the tab opened on, followed by its ID: once it moves to a forum, its channel is another.
	const [agentId] = useState(() => agentForChannel(channelId, account)?.id ?? null);
	// The tab stays in the list while open, even once the agent moved away.
	useEffect(() => {
		soloCrewAgents.show(channelId);
		return () => soloCrewAgents.hide(channelId);
	}, [channelId]);
	// The form keeps the agent it opened with, so each save opens it again on what was saved: the
	// status's permission switch and the form then show one choice, and the next save starts from it.
	const [round, setRound] = useState(0);
	// The list kept from before may be older than what the read the settings started brings: the form
	// opens on that read, so it doesn't save older settings back.
	if (soloCrewAgents.reading) return <Spinner data-flx="solocrew.agent-channel-tab.spinner" />;
	const agent = soloCrewAgents.agents.find((other) => other.id === agentId);
	if (desktop === null || agent === undefined || !canEdit(agent, account)) return null;
	const onSaved = (saved: SoloCrewAgent) => {
		soloCrewAgents.put(saved);
		setRound((current) => current + 1);
	};
	const status = (
		<AgentStatusView
			desktop={desktop}
			agent={agent}
			onSaved={onSaved}
			data-flx="solocrew.agent-channel-tab.agent-status-view"
		/>
	);
	// Moved to a forum from here: its status, which opens its new channel and keeps what is left to do
	// on this one, without the form.
	if (agent.channelId !== channelId) {
		return (
			<div className={styles.section} data-flx="solocrew.agent-channel-tab.section">
				<p className={styles.description} data-flx="solocrew.agent-channel-tab.description">
					{i18n._(M.AGENT_MOVED_DESCRIPTOR, {name: agent.name})}
				</p>
				{status}
			</div>
		);
	}
	return (
		<div className={styles.section} data-flx="solocrew.agent-channel-tab.section--2">
			{status}
			<AgentForm
				key={round}
				desktop={desktop}
				mode={{kind: 'edit', agent, onSaved}}
				data-flx="solocrew.agent-channel-tab.agent-form"
			/>
		</div>
	);
});

export default AgentChannelTab;
