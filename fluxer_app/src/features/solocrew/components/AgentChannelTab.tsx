// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Agent tab of an agent channel's settings in the macOS app: the agent's status and its
// edit, as on SoloCrew settings' Agents tab, for its owner. The tab shows only where the agent's
// settings live (AgentChannelTabRule), so the web never loads this.

import {AgentForm} from '@app/features/solocrew/components/CreateAgentForm';
import {AgentStatusView, currentAccount} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {forumConversion} from '@app/features/solocrew/ForumConversion';
import {agentForChannel, soloCrewAgents} from '@app/features/solocrew/SoloCrewAgents';
import {soloCrewDesktop} from '@app/features/solocrew/SoloCrewDesktop';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {type BotNameProblems, canEdit} from '@app/features/solocrew/SpriteSetup';
import {
	ChannelSettingsTabPending,
	ChannelSettingsTabUnavailable,
} from '@app/features/user/components/settings_utils/ChannelSettingsTabStates';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import {useEffect, useState} from 'react';

const AgentChannelTab = observer(({channelId}: {channelId: string}) => {
	const {i18n} = useLingui();
	const desktop = soloCrewDesktop();
	const account = currentAccount();
	// The agent the tab opened on, followed by its ID: once it moves to a forum, its channel is another.
	const [agentId] = useState(() => agentForChannel(channelId, account)?.id ?? null);
	// The tab stays in the list while open, even once the agent moved away.
	useEffect(() => {
		soloCrewAgents.show(channelId);
		return () => soloCrewAgents.show(null);
	}, [channelId]);
	// Bumped by the form's own saves, which open it again even when the saved agent reads the same.
	const [round, setRound] = useState(0);
	// What the form's last save couldn't change on the bot's names: the form opened anew says it, or,
	// once that save moved the agent, the notice that takes the form's place.
	const [handed, setHanded] = useState<BotNameProblems | null>(null);
	// The form opened anew has taken them: a later save that moves the agent without finishing, and so
	// without onSaved, doesn't leave older ones in the notice.
	useEffect(() => setHanded(null), [round]);
	if (desktop === null) return null;
	// The list kept from before may be older than the agent as the Mac app has it now: the form opens
	// only on a read that answered, so it doesn't save older settings back.
	if (soloCrewAgents.read === 'reading') {
		return <ChannelSettingsTabPending data-flx="solocrew.agent-channel-tab.channel-settings-tab-pending" />;
	}
	if (soloCrewAgents.read === 'failed') {
		return (
			<ChannelSettingsTabUnavailable
				error={null}
				retry={() => void soloCrewAgents.load(desktop)}
				data-flx="solocrew.agent-channel-tab.channel-settings-tab-unavailable"
			/>
		);
	}
	const agent = soloCrewAgents.agents.find((other) => other.id === agentId);
	if (agent === undefined || !canEdit(agent, account)) return null;
	// A move from here shows its progress in the form, and holds the tab, until it ends: its new channel
	// is in the list from the moment the forum is saved.
	const ownMove = forumConversion.agentId === agent.id;
	const moved = agent.channelId !== channelId && !(ownMove && forumConversion.running);
	// The form keeps the agent it opened with, so it opens again whenever what it edits was saved, from
	// whichever opening of this tab, not when the status saves the permission choice, which the form
	// leaves out here: edits under way stay.
	const {skipPermissions: _skipPermissions, ...edited} = agent;
	return (
		<div className={styles.section} data-flx="solocrew.agent-channel-tab.section">
			{moved && (
				<p className={styles.description} data-flx="solocrew.agent-channel-tab.description">
					{i18n._(M.AGENT_MOVED_DESCRIPTOR, {name: agent.name})}
				</p>
			)}
			{/* A step after the forum was saved failed, such as the restart: the status offers it again. */}
			{moved && ownMove && forumConversion.error !== null && (
				<p className={styles.problem} data-flx="solocrew.agent-channel-tab.problem">
					{i18n._(M.MOVE_TO_FORUM_FAILED_DESCRIPTOR, {name: agent.name, reason: forumConversion.error})}
				</p>
			)}
			{moved && handed?.username != null && (
				<p className={styles.problem} data-flx="solocrew.agent-channel-tab.username-problem">
					{i18n._(M.USERNAME_REFUSED_DESCRIPTOR, {
						username: handed.username.tried,
						reason: handed.username.reason,
					})}
				</p>
			)}
			{moved && handed?.nickname != null && (
				<p className={styles.problem} data-flx="solocrew.agent-channel-tab.nickname-problem">
					{i18n._(M.NICKNAME_FAILED_DESCRIPTOR, {name: agent.name, reason: handed.nickname})}
				</p>
			)}
			{/* Once moved to a forum from here, the status opens the new channel and keeps what is left on this one. */}
			<AgentStatusView
				desktop={desktop}
				agent={agent}
				onSaved={soloCrewAgents.put}
				// Opening this very channel would close the settings past their unsaved-changes guard.
				hideOpenChannel={!moved}
				data-flx="solocrew.agent-channel-tab.agent-status-view"
			/>
			{!moved && (
				<AgentForm
					key={`${round}:${JSON.stringify(edited)}`}
					desktop={desktop}
					// A move's agent is in the list from the moment it was saved (ForumConversion): put again at
					// the move's end, it could replace a permission choice the status saved meanwhile.
					mode={{
						kind: 'edit',
						agent,
						onSaved: (saved, problems) => {
							setHanded(problems);
							if (saved.channelId !== channelId) return;
							soloCrewAgents.put(saved);
							setRound((current) => current + 1);
						},
						problems: handed,
						hidePermissionChoice: true,
						unsavedChangesTab: 'agent',
					}}
					data-flx="solocrew.agent-channel-tab.agent-form"
				/>
			)}
		</div>
	);
});

export default AgentChannelTab;
