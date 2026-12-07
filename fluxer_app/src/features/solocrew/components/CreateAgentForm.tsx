// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Create an Agent, a view of the add-a-community dialog on the Mac. It asks for the crew, name,
// Claude config and folders of a Claude Code agent with a bot of its own, sets it up with the user's
// sign-in and has the Mac app start it (SoloCrewContract). The setup lives outside the view
// (SpriteSetupState), so closing the dialog doesn't stop it and opening the view again shows it.

import Authentication from '@app/features/auth/state/Authentication';
import {ModalFooterContext} from '@app/features/guild/components/modals/add_guild_modal/shared';
import Guilds from '@app/features/guild/state/Guilds';
import {
	BACK_DESCRIPTOR,
	CREATE_DESCRIPTOR,
	NEXT_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import Permission from '@app/features/permissions/state/Permission';
import {getPermissionTitleDescriptor} from '@app/features/permissions/utils/PermissionLabelDescriptors';
import {useDebouncedAsyncResource} from '@app/features/platform/hooks/useDebouncedAsyncResource';
import {
	AgentStatusView,
	ClaudeConfigChoice,
	currentApiUrl,
	SkipPermissionsChoice,
	useClaudeConfigCheck,
	withSignedInPost,
} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {
	AGENT_PERMISSIONS,
	type AgentSettings,
	agentMainFolder,
	canAddAgent,
	canMakeFolder,
	chosenClaudeConfig,
	isAgentName,
	isChannelName,
	switchSettings,
} from '@app/features/solocrew/SpriteSetup';
import {agentSetup} from '@app/features/solocrew/SpriteSetupState';
import {Button} from '@app/features/ui/button/Button';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import Users from '@app/features/user/state/Users';
import {GuildFeatures} from '@fluxer/constants/src/GuildConstants';
import type {SoloCrewAgent, SoloCrewDesktopAPI, SoloCrewState} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useContext, useEffect, useMemo, useRef, useState} from 'react';

type Step = 'crew' | 'name' | 'config' | 'folder' | 'extras' | 'confirm';
const STEPS: ReadonlyArray<Step> = ['crew', 'name', 'config', 'folder', 'extras', 'confirm'];
/** The main folder option for a new folder named after the agent; a real choice is an absolute path. */
const NEW_FOLDER = '';
const FILTER_DELAY_MS = 250;

/** The permissions creating an agent takes, as the permission settings name them. */
function permissionNames(i18n: I18n): string {
	const names = AGENT_PERMISSIONS.flatMap((permission) => {
		const label = getPermissionTitleDescriptor(permission);
		return label === null ? [] : [i18n._(label)];
	});
	return formatList(names, {locale: i18n.locale, style: 'long', type: 'conjunction'});
}

/** Whether the account and server signed in now are those `record` was made by. */
function isMine(record: {ownerId: string | null; apiUrl: string | null} | null): boolean {
	const ownerId = Authentication.currentUserId;
	return record !== null && ownerId !== null && record.ownerId === ownerId && record.apiUrl === currentApiUrl();
}

export const CreateAgentForm = observer(({desktop}: {desktop: SoloCrewDesktopAPI}) => {
	// Starting over after a failure shows a fresh form. The agent that failed stays unfinished, and
	// asking for its name again finishes it. Another account or server gets a form of its own too.
	const [round, setRound] = useState(0);
	const startOver = (agents: ReadonlyArray<SoloCrewAgent>) => {
		agentSetup.startOver(desktop, agents);
		setRound((current) => current + 1);
	};
	return (
		<AgentForm
			key={`${round}:${Authentication.currentUserId}:${currentApiUrl()}`}
			desktop={desktop}
			onStartOver={startOver}
			data-flx="solocrew.create-agent-form.agent-form"
		/>
	);
});

interface AgentFormProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** Create a different agent, with the agents as the form last read them. */
	readonly onStartOver: (agents: ReadonlyArray<SoloCrewAgent>) => void;
}

const AgentForm = observer(({desktop, onStartOver}: AgentFormProps) => {
	const {i18n} = useLingui();
	const footer = useContext(ModalFooterContext);
	// What this account's last try asked for, while it runs or after it failed; another account's
	// isn't shown, and would be refused.
	const kept = isMine(agentSetup.request) ? agentSetup.request : null;
	const created = isMine(agentSetup.created) ? agentSetup.created : null;
	const [step, setStep] = useState<Step>(kept === null ? 'crew' : 'confirm');
	const [guildId, setGuildId] = useState<string | null>(kept?.guildId ?? null);
	const [name, setName] = useState(kept?.name ?? '');
	const [picked, setPicked] = useState<string | null>(kept?.claudeConfig ?? null);
	const [mainFolder, setMainFolder] = useState<string | null>(kept?.mainFolder ?? null);
	const [extraFolders, setExtraFolders] = useState<ReadonlyArray<string>>(kept?.extraFolders ?? []);
	const [skipPermissions, setSkipPermissions] = useState(kept?.skipPermissions ?? false);
	const [state, setState] = useState<SoloCrewState | null>(null);
	const [stateFailed, setStateFailed] = useState(false);
	const [stateTry, setStateTry] = useState(0);
	const [filter, setFilter] = useState('');
	const [folderTry, setFolderTry] = useState(0);
	// The Mac app walks the folders for each filter, so it is asked once typing pauses, and again on
	// Try again after it couldn't.
	const folderRequest = useMemo(
		() => ({input: filter, load: (input: string) => desktop.listFolders(input)}),
		[desktop, filter, folderTry],
	);
	const folderList = useDebouncedAsyncResource(folderRequest, FILTER_DELAY_MS, () => undefined);
	const folders = folderList?.value ?? null;
	const creating = agentSetup.setup.running;
	const error = kept === null ? null : agentSetup.setup.error;

	// Read again whenever a try starts or ends, whichever window started it: what it saved decides
	// what the next may change. One the Mac app couldn't give is said, with Try again.
	useEffect(() => {
		desktop.state().then(
			(read) => {
				setState(read);
				setStateFailed(false);
			},
			() => setStateFailed(true),
		);
	}, [desktop, creating, stateTry]);
	// A made agent is shown once, then the next visit starts afresh; only by the form that showed it,
	// which another account's form unmounting must not stand in for.
	const showedCreated = useRef(false);
	if (created !== null) showedCreated.current = true;
	useEffect(
		() => () => {
			if (showedCreated.current) agentSetup.reset();
		},
		[],
	);

	const ownerId = Authentication.currentUserId;
	const account = ownerId === null ? null : {ownerId, apiUrl: currentApiUrl()};
	const agents = state?.agents ?? [];
	const crews = Guilds.getGuilds().filter((guild) => canAddAgent(Permission.getGuildPermissions(guild.id) ?? 0n));
	const claudeConfig = state === null ? null : chosenClaudeConfig(picked, state);
	const check = useClaudeConfigCheck(desktop, claudeConfig);
	// What a try made stays, so this shows what Create will do: once the bot is made, which is named
	// after the agent, the name stays, and once its channel is, the crew it is in.
	const saved = account === null ? undefined : agentSetup.saved(agents, account);
	const fixedName = saved?.applicationId == null ? null : saved.name;
	const trimmed = (fixedName ?? name).trim();
	const continued = account === null ? undefined : agentSetup.continued(agents, {...account, name: trimmed});
	const crewId = (continued?.channelId == null ? null : continued.guildId) ?? guildId;
	const crew = crewId === null ? undefined : Guilds.getGuild(crewId);
	// The crew the setup uses, the channel's when it has one, must still let the user add the bot.
	const crewAllowed = crews.some((guild) => guild.id === crewId);
	// The Mac app has to take the name, and the server has to accept it for the channel, by the
	// crew's rules, unless the channel is made already.
	const usableName =
		isAgentName(trimmed) &&
		(continued?.channelId != null ||
			isChannelName(trimmed, crew?.features.has(GuildFeatures.TEXT_CHANNEL_FLEXIBLE_NAMES) ?? false));
	// The Mac app refuses the Steward's window name and another agent's name, and two names that
	// differ only in case or Unicode form share a folder on the Mac's disk.
	const fold = (value: string) => value.normalize('NFC').toLowerCase();
	const nameTaken =
		trimmed === 'steward' || agents.some((agent) => agent.id !== continued?.id && fold(agent.name) === fold(trimmed));
	const valid: Readonly<Record<Step, boolean>> = {
		crew: guildId !== null && crews.some((guild) => guild.id === guildId),
		name: trimmed !== '' && usableName && !nameTaken,
		config: claudeConfig !== null && check.passed,
		folder: mainFolder !== null || canMakeFolder(trimmed),
		extras: true,
		confirm: folders !== null && ownerId !== null && crewAllowed,
	};
	const ready = STEPS.every((each) => valid[each]);

	// The settings after the name belong to the agent Create continues, an unfinished one or a new
	// one, so asking for an unfinished agent's name starts from its settings instead of overwriting
	// them, and a rename of the agent a try saved keeps them. What the form opens with, a kept try's
	// included, stays with that agent once the Mac app's state is read, which the name field waits
	// for.
	const target = state === null ? null : (continued?.id ?? '');
	const drafts = useRef(new Map<string, AgentSettings>());
	const shownFor = useRef<string | null>(null);
	useEffect(() => {
		if (target === null) return;
		const from = shownFor.current;
		shownFor.current = target;
		if (from === null) return;
		const shown = {claudeConfig: picked, mainFolder, extraFolders, skipPermissions};
		const next = switchSettings(drafts.current, from, shown, target, continued);
		setPicked(next.claudeConfig);
		setMainFolder(next.mainFolder);
		setExtraFolders(next.extraFolders);
		setSkipPermissions(next.skipPermissions);
	}, [target]);
	const index = STEPS.indexOf(step);

	const create = async () => {
		if (!ready || claudeConfig === null || ownerId === null || crewId === null) return;
		await withSignedInPost(ownerId, (post, apiUrl) =>
			agentSetup.create(post, desktop, {
				name: trimmed,
				claudeConfig,
				mainFolder,
				extraFolders,
				guildId: crewId,
				ownerId,
				ownerName: Users.getCurrentUser()?.tag ?? ownerId,
				apiUrl,
				skipPermissions,
			}),
		);
	};
	// A picker the Mac app couldn't open counts as cancelled.
	const addExtraFolder = async () => {
		const chosen = await desktop.chooseExtraFolder().catch(() => null);
		if (chosen !== null) setExtraFolders((current) => (current.includes(chosen) ? current : [...current, chosen]));
	};
	const chooseMainFolder = async () => {
		// The picker opens at workspace/; saving refuses a folder outside it.
		const chosen = await desktop.chooseExtraFolder().catch(() => null);
		if (chosen !== null) setMainFolder(chosen);
	};

	// The footer's buttons outlive renders; they call the latest handlers.
	const handlers = useRef({back: () => {}, primary: () => {}});
	handlers.current = {
		back: () => (index === 0 ? footer?.onBack() : setStep(STEPS[index - 1])),
		primary: () => (step === 'confirm' ? void create() : setStep(STEPS[index + 1])),
	};
	// One agent is created at a time, so Create waits for one still running, whoever started it.
	const waiting = step === 'confirm' && creating;
	let primaryLabel = i18n._(NEXT_DESCRIPTOR);
	if (step === 'confirm') primaryLabel = i18n._(error === null ? CREATE_DESCRIPTOR : TRY_AGAIN_DESCRIPTOR);
	const primaryDisabled = waiting || !(step === 'confirm' ? ready : valid[step]);
	const backLabel = i18n._(BACK_DESCRIPTOR);
	const done = created !== null;
	useEffect(() => {
		// Once the agent is made, its status below has the button that opens its channel.
		if (done) return;
		footer?.setFooterContent(
			<>
				<Button
					variant="secondary"
					disabled={waiting}
					onClick={() => handlers.current.back()}
					data-flx="solocrew.create-agent-form.button.back"
				>
					{backLabel}
				</Button>
				<Button
					submitting={waiting}
					disabled={primaryDisabled}
					onClick={() => handlers.current.primary()}
					data-flx="solocrew.create-agent-form.button.primary"
				>
					{primaryLabel}
				</Button>
			</>,
		);
		return () => footer?.setFooterContent(null);
	}, [footer, done, waiting, primaryDisabled, primaryLabel, backLabel]);

	if (created !== null) {
		// The agent's live status, so a start that failed says why and can be tried again.
		return (
			<section className={styles.section} data-flx="solocrew.create-agent-form.section">
				<p className={styles.description} data-flx="solocrew.create-agent-form.description">
					{i18n._(M.AGENT_CREATED_DESCRIPTOR, {name: created.name})}
				</p>
				<AgentStatusView desktop={desktop} agent={created} data-flx="solocrew.create-agent-form.agent-status-view" />
			</section>
		);
	}

	const root = folders?.root ?? null;
	// Create waits for the list, whose root gives the new folder's path, so a list the Mac app
	// couldn't give says so, on both steps that need it, with a way to ask again.
	const foldersFailed = folderList?.status === 'failed' && (
		<div className={styles.row} data-flx="solocrew.create-agent-form.agent-form.row">
			<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem">
				{i18n._(M.FOLDERS_FAILED_DESCRIPTOR)}
			</p>
			<Button
				variant="secondary"
				small
				onClick={() => setFolderTry((current) => current + 1)}
				data-flx="solocrew.create-agent-form.agent-form.button.set-folder-try"
			>
				{i18n._(TRY_AGAIN_DESCRIPTOR)}
			</Button>
		</div>
	);
	const relative = (folder: string) =>
		root !== null && folder.startsWith(`${root}/`) ? folder.slice(root.length + 1) : folder;
	let content: React.ReactNode = null;
	switch (step) {
		case 'crew':
			content = (
				<>
					<h3 className={styles.heading} data-flx="solocrew.create-agent-form.heading">
						{i18n._(M.COMMUNITY_DESCRIPTOR)}
					</h3>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--2">
						{i18n._(M.AGENT_COMMUNITY_DESCRIPTION_DESCRIPTOR)}
					</p>
					{crews.length === 0 ? (
						<p className={styles.problem} data-flx="solocrew.create-agent-form.problem">
							{i18n._(M.NO_AGENT_COMMUNITIES_DESCRIPTOR, {permissions: permissionNames(i18n)})}
						</p>
					) : (
						<RadioGroup
							aria-label={i18n._(M.COMMUNITY_DESCRIPTOR)}
							options={crews.map((guild) => ({value: guild.id, name: guild.name}))}
							value={guildId}
							onChange={setGuildId}
							data-flx="solocrew.create-agent-form.radio-group.set-guild-id"
						/>
					)}
				</>
			);
			break;
		case 'name':
			content = (
				<>
					<Input
						label={i18n._(M.AGENT_NAME_DESCRIPTOR)}
						value={fixedName ?? name}
						maxLength={80}
						autoFocus
						disabled={fixedName !== null || state === null}
						onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
						data-flx="solocrew.create-agent-form.input.set-name"
					/>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--3">
						{i18n._(fixedName === null ? M.AGENT_NAME_DESCRIPTION_DESCRIPTOR : M.AGENT_NAME_FIXED_DESCRIPTOR)}
					</p>
					{trimmed !== '' && !usableName && (
						<p className={styles.problem} data-flx="solocrew.create-agent-form.problem--2">
							{i18n._(M.AGENT_NAME_UNUSABLE_DESCRIPTOR)}
						</p>
					)}
					{usableName && nameTaken && (
						<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem">
							{i18n._(M.AGENT_NAME_TAKEN_DESCRIPTOR)}
						</p>
					)}
				</>
			);
			break;
		case 'config':
			content =
				state === null ? (
					<Spinner data-flx="solocrew.create-agent-form.spinner" />
				) : (
					<ClaudeConfigChoice
						desktop={desktop}
						state={state}
						onState={setState}
						claudeConfig={claudeConfig}
						onPick={setPicked}
						check={check}
						disabled={false}
						pluginNote={M.AGENT_PLUGIN_WILL_INSTALL_DESCRIPTOR}
						data-flx="solocrew.create-agent-form.claude-config-choice"
					/>
				);
			break;
		case 'folder': {
			const listed = folders === null ? [] : folders.folders.map((folder) => `${folders.root}/${folder}`);
			// A folder chosen before stays on offer while the filter hides it.
			const offered = mainFolder !== null && !listed.includes(mainFolder) ? [mainFolder, ...listed] : listed;
			content = (
				<>
					<h3 className={styles.heading} data-flx="solocrew.create-agent-form.heading--2">
						{i18n._(M.MAIN_FOLDER_DESCRIPTOR)}
					</h3>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--4">
						{i18n._(M.MAIN_FOLDER_DESCRIPTION_DESCRIPTOR)}
					</p>
					<Input
						label={i18n._(M.SEARCH_FOLDERS_DESCRIPTOR)}
						value={filter}
						maxLength={1024}
						onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFilter(event.target.value)}
						data-flx="solocrew.create-agent-form.input.set-filter"
					/>
					<RadioGroup
						aria-label={i18n._(M.MAIN_FOLDER_DESCRIPTOR)}
						options={[
							{
								value: NEW_FOLDER,
								name: i18n._(M.NEW_FOLDER_DESCRIPTOR, {folder: `workspace/${trimmed}/`}),
								disabled: !canMakeFolder(trimmed),
							},
							...offered.map((folder) => ({value: folder, name: relative(folder)})),
						]}
						value={mainFolder ?? NEW_FOLDER}
						onChange={(value) => setMainFolder(value === NEW_FOLDER ? null : value)}
						data-flx="solocrew.create-agent-form.radio-group.set-main-folder"
					/>
					{folders?.truncated === true && (
						<p className={styles.description} data-flx="solocrew.create-agent-form.description--5">
							{i18n._(M.FOLDERS_TRUNCATED_DESCRIPTOR)}
						</p>
					)}
					{foldersFailed}
					<div className={styles.actions} data-flx="solocrew.create-agent-form.actions">
						<Button
							variant="secondary"
							small
							onClick={chooseMainFolder}
							data-flx="solocrew.create-agent-form.button.choose-main-folder"
						>
							{i18n._(M.CHOOSE_FOLDER_DESCRIPTOR)}
						</Button>
					</div>
				</>
			);
			break;
		}
		case 'extras':
			content = (
				<>
					<h3 className={styles.heading} data-flx="solocrew.create-agent-form.heading--3">
						{i18n._(M.EXTRA_FOLDERS_DESCRIPTOR)}
					</h3>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--6">
						{i18n._(M.EXTRA_FOLDERS_DESCRIPTION_DESCRIPTOR)}
					</p>
					{extraFolders.map((folder) => (
						<div key={folder} className={styles.row} data-flx="solocrew.create-agent-form.row">
							<code className={styles.path} data-flx="solocrew.create-agent-form.path">
								{folder}
							</code>
							<Button
								variant="secondary"
								small
								aria-label={i18n._(M.REMOVE_FOLDER_LABEL_DESCRIPTOR, {folder})}
								onClick={() => setExtraFolders((current) => current.filter((other) => other !== folder))}
								data-flx="solocrew.create-agent-form.button.set-extra-folders"
							>
								{i18n._(M.REMOVE_FOLDER_DESCRIPTOR)}
							</Button>
						</div>
					))}
					<div className={styles.actions} data-flx="solocrew.create-agent-form.actions--2">
						<Button
							variant="secondary"
							small
							onClick={addExtraFolder}
							data-flx="solocrew.create-agent-form.button.add-extra-folder"
						>
							{i18n._(M.ADD_FOLDER_DESCRIPTOR)}
						</Button>
					</div>
				</>
			);
			break;
		case 'confirm':
			content = (
				<>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--7">
						{i18n._(M.CONFIRM_AGENT_DESCRIPTOR)}
					</p>
					<dl className={styles.details} data-flx="solocrew.create-agent-form.details">
						<dt data-flx="solocrew.create-agent-form.dt">{i18n._(M.AGENT_NAME_DESCRIPTOR)}</dt>
						<dd data-flx="solocrew.create-agent-form.dd">{trimmed}</dd>
						<dt data-flx="solocrew.create-agent-form.dt--2">{i18n._(M.COMMUNITY_DESCRIPTOR)}</dt>
						<dd data-flx="solocrew.create-agent-form.dd--2">{crew?.name ?? crewId}</dd>
						<dt data-flx="solocrew.create-agent-form.dt--3">{i18n._(M.DEVICE_DESCRIPTOR)}</dt>
						<dd data-flx="solocrew.create-agent-form.dd--3">{i18n._(M.THIS_MAC_DESCRIPTOR)}</dd>
						<dt data-flx="solocrew.create-agent-form.dt--4">{i18n._(M.CLAUDE_CONFIG_DESCRIPTOR)}</dt>
						<dd data-flx="solocrew.create-agent-form.dd--4">
							<code className={styles.path} data-flx="solocrew.create-agent-form.path--2">
								{claudeConfig}
							</code>
						</dd>
						<dt data-flx="solocrew.create-agent-form.dt--5">{i18n._(M.MAIN_FOLDER_DESCRIPTOR)}</dt>
						<dd data-flx="solocrew.create-agent-form.dd--5">
							{root === null ? (
								foldersFailed || <Spinner data-flx="solocrew.create-agent-form.spinner--2" />
							) : (
								<code className={styles.path} data-flx="solocrew.create-agent-form.path--3">
									{agentMainFolder({mainFolder, name: trimmed}, root)}
								</code>
							)}
						</dd>
						<dt data-flx="solocrew.create-agent-form.dt--6">{i18n._(M.EXTRA_FOLDERS_DESCRIPTOR)}</dt>
						<dd data-flx="solocrew.create-agent-form.dd--6">
							{extraFolders.length === 0
								? i18n._(M.NO_EXTRA_FOLDERS_DESCRIPTOR)
								: extraFolders.map((folder) => (
										<code key={folder} className={styles.path} data-flx="solocrew.create-agent-form.path--4">
											{folder}
										</code>
									))}
						</dd>
					</dl>
					{crewId !== guildId && crewAllowed && (
						<p className={styles.description} data-flx="solocrew.create-agent-form.description--8">
							{i18n._(M.AGENT_COMMUNITY_FIXED_DESCRIPTOR, {name: trimmed})}
						</p>
					)}
					{/* Why Create waits: the crew the setup uses no longer lets the user add the bot. */}
					{crewId !== null && !crewAllowed && (
						<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem--2">
							{i18n._(
								crewId === guildId ? M.COMMUNITY_NOT_ALLOWED_DESCRIPTOR : M.AGENT_COMMUNITY_NOT_ALLOWED_DESCRIPTOR,
								{name: trimmed, permissions: permissionNames(i18n)},
							)}
						</p>
					)}
					<SkipPermissionsChoice
						checked={skipPermissions}
						disabled={creating}
						onChange={setSkipPermissions}
						data-flx="solocrew.create-agent-form.skip-permissions-choice.set-skip-permissions"
					/>
					{creating && kept !== null && (
						<p className={styles.description} data-flx="solocrew.create-agent-form.description--9">
							{i18n._(M.CREATING_AGENT_DESCRIPTOR, {name: kept.name})}
						</p>
					)}
					{error !== null && !creating && (
						<>
							<p className={styles.problem} data-flx="solocrew.create-agent-form.problem--3">
								{i18n._(M.SETUP_FAILED_DESCRIPTOR, {error})}
							</p>
							<div className={styles.actions} data-flx="solocrew.create-agent-form.agent-form.actions">
								<Button
									variant="secondary"
									small
									onClick={() => onStartOver(state?.agents ?? [])}
									data-flx="solocrew.create-agent-form.agent-form.button.start-over"
								>
									{i18n._(M.CREATE_ANOTHER_AGENT_DESCRIPTOR)}
								</Button>
							</div>
						</>
					)}
				</>
			);
			break;
	}
	return (
		<section className={styles.section} data-flx="solocrew.create-agent-form.section--2">
			{content}
			{stateFailed && state === null && (
				<div className={styles.row} data-flx="solocrew.create-agent-form.agent-form.row">
					<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem--3">
						{i18n._(M.STATE_FAILED_DESCRIPTOR)}
					</p>
					<Button
						variant="secondary"
						small
						onClick={() => setStateTry((current) => current + 1)}
						data-flx="solocrew.create-agent-form.agent-form.button.set-state-try"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
		</section>
	);
});
