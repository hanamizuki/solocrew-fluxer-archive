// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Create an Agent, a view of the add-a-community dialog on the Mac. On one page it asks for the
// device, crew, name, chat mode, Claude config, model, effort and folders of a Claude Code agent with a
// bot of its own, sets it up with the user's sign-in and has the Mac app start it (SoloCrewContract), on
// this Mac or on a paired one, whose configs and folders the fields then read over SSH. The
// setup lives outside the view (SpriteSetupState), so closing the dialog doesn't stop it and opening
// the view again shows it. The same fields edit a set-up agent, on SoloCrew settings' Agents tab,
// where a text-channel agent may also move to a forum (ForumConversion).

import {Endpoints} from '@app/features/app/constants/Endpoints';
import Authentication from '@app/features/auth/state/Authentication';
import Channels from '@app/features/channel/state/Channels';
import {ModalFooterContext} from '@app/features/guild/components/modals/add_guild_modal/shared';
import type {Guild} from '@app/features/guild/models/Guild';
import Guilds from '@app/features/guild/state/Guilds';
import {
	BACK_DESCRIPTOR,
	CREATE_DESCRIPTOR,
	SAVE_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
	USERNAME_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import GuildMembers from '@app/features/member/state/GuildMembers';
import Messages from '@app/features/messaging/state/MessagingMessages';
import Permission from '@app/features/permissions/state/Permission';
import {getPermissionTitleDescriptor} from '@app/features/permissions/utils/PermissionLabelDescriptors';
import {useDebouncedAsyncResource} from '@app/features/platform/hooks/useDebouncedAsyncResource';
import {http} from '@app/features/platform/transport/RestTransport';
import {
	deviceFailureText,
	deviceLabel,
	outOfReachText,
	REACH_LABELS,
	useDevices,
} from '@app/features/solocrew/components/Devices';
import {
	HarnessField,
	OpenAbConfigChoice,
	SessionsField,
	useOpenAbConfig,
} from '@app/features/solocrew/components/OpenAbFields';
import {
	type AgentDevice,
	AgentStatusView,
	ClaudeConfigChoice,
	currentAccount,
	currentApiUrl,
	DeviceInstallStatus,
	SkipPermissionsChoice,
	useClaudeConfigCheck,
	withSignedInPost,
} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {deviceInstalls} from '@app/features/solocrew/DeviceInstalls';
import {type DeviceFailure, deviceFailure} from '@app/features/solocrew/DeviceReach';
import {forumConversion, hasOwnAudience, oldChannelName} from '@app/features/solocrew/ForumConversion';
import {forHarness, harnessAllowed, withHarness} from '@app/features/solocrew/OpenAbSetup';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {
	AGENT_PERMISSIONS,
	type AgentSettings,
	agentEdit,
	agentMainFolder,
	type BotNameProblems,
	type BotNames,
	canAddAgent,
	canMakeFolder,
	chatModeChoices,
	chosenClaudeConfig,
	type DeviceChoice,
	describeSetupError,
	deviceChoices,
	editBotNames,
	errorReason,
	fableIncluded,
	folderSearch,
	foldName,
	isAgentName,
	isChannelName,
	isNameTaken,
	mainFolderFor,
	modelProblem,
	NEW_AGENT_SETTINGS,
	needsRestart,
	type SpritePatch,
	saveAgentEdit,
	shownUsername,
	switchSettings,
	type TypedFolder,
	typedFolder,
	typedFolderOptions,
	typedUsername,
	UsernameRefused,
} from '@app/features/solocrew/SpriteSetup';
import {agentRestarts, agentSetup} from '@app/features/solocrew/SpriteSetupState';
import {Button} from '@app/features/ui/button/Button';
import * as UnsavedChangesCommands from '@app/features/ui/commands/UnsavedChangesCommands';
import {Combobox} from '@app/features/ui/components/form/FormCombobox';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import Users from '@app/features/user/state/Users';
import {GuildFeatures} from '@fluxer/constants/src/GuildConstants';
import {
	outOfReachOf,
	SOLOCREW_CHAT_MODES,
	SOLOCREW_EFFORTS,
	SOLOCREW_MODELS,
	type SoloCrewAgent,
	type SoloCrewAgentModel,
	type SoloCrewChatMode,
	type SoloCrewCheck,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceCheck,
	type SoloCrewDeviceRecord,
	type SoloCrewEffort,
	type SoloCrewModel,
	type SoloCrewOutOfReach,
	type SoloCrewState,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isOpenAbHarness, SESSION_LIMITS} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import type {GuildMemberData} from '@fluxer/schema/src/domains/guild/GuildMemberSchemas';
import {UsernameType} from '@fluxer/schema/src/primitives/UserValidators';
import type {I18n, MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useContext, useEffect, useId, useMemo, useRef, useState} from 'react';

/**
 * The main folder option for a new folder named after the agent; a real choice is an absolute path, and a
 * new folder at a typed path a TypedFolder.
 */
const NEW_FOLDER = '';
const FILTER_DELAY_MS = 250;

const CHAT_MODE_LABELS: Readonly<Record<SoloCrewChatMode, {name: MessageDescriptor; desc: MessageDescriptor}>> = {
	direct: {name: M.CHAT_MODE_DIRECT_DESCRIPTOR, desc: M.CHAT_MODE_DIRECT_DESCRIPTION_DESCRIPTOR},
	thread: {name: M.CHAT_MODE_THREAD_DESCRIPTOR, desc: M.CHAT_MODE_THREAD_DESCRIPTION_DESCRIPTOR},
	forum: {name: M.CHAT_MODE_FORUM_DESCRIPTOR, desc: M.CHAT_MODE_FORUM_DESCRIPTION_DESCRIPTOR},
};

/** Claude's names for its models, which stay as they are in every language. */
const MODEL_NAMES: Readonly<Record<SoloCrewModel, string>> = {
	opus: 'Opus',
	sonnet: 'Sonnet',
	haiku: 'Haiku',
	fable: 'Fable',
};

/** The permissions creating an agent takes, as the permission settings name them. */
export function permissionNames(i18n: I18n): string {
	const names = AGENT_PERMISSIONS.flatMap((permission) => {
		const label = getPermissionTitleDescriptor(permission);
		return label === null ? [] : [i18n._(label)];
	});
	return formatList(names, {locale: i18n.locale, style: 'long', type: 'conjunction'});
}

/** What the model field says about Fable once the chosen config's check is done, if anything. */
function fableNote(checked: SoloCrewCheck | null): MessageDescriptor | null {
	if (fableIncluded(checked?.subscription ?? null)) return M.FABLE_INCLUDED_DESCRIPTOR;
	if (checked?.loggedIn === false) return M.FABLE_SIGN_IN_DESCRIPTOR;
	// Signed in on a plan that doesn't count Fable, or one the check can't name (an API key, say).
	return checked?.loggedIn === true ? M.FABLE_EXTRA_USAGE_DESCRIPTOR : null;
}

/** Whether the account and server signed in now are those `record` was made by. */
export function isMine(record: {ownerId: string | null; apiUrl: string | null} | null): boolean {
	const ownerId = Authentication.currentUserId;
	return record !== null && ownerId !== null && record.ownerId === ownerId && record.apiUrl === currentApiUrl();
}

/**
 * Create an Agent, or the edit of a set-up agent of the signed-in account. Editing changes what the
 * agent starts with and hands `onSaved` the agent as the Mac app saved it; its crew, name and
 * channel's kind stay.
 */
export type AgentFormMode =
	| {readonly kind: 'create'}
	| {
			readonly kind: 'edit';
			readonly agent: SoloCrewAgent;
			/** With what the save couldn't change on the bot's names, or null, for the form the page opens anew. */
			readonly onSaved: (agent: SoloCrewAgent, problems: BotNameProblems | null) => void;
			/** What the save before couldn't change on the bot's names, for the form a page opens anew after it. */
			readonly problems?: BotNameProblems | null;
			/** What a save couldn't change on the bot's names, as soon as it is known: before a move, which may end without onSaved. */
			readonly onNames?: (problems: BotNameProblems | null) => void;
			/** Back at the form's top, for a page the form takes the place of. It waits for a save. */
			readonly onBack?: () => void;
			/** Leaves out the permission choice, for a page whose agent status has it already. */
			readonly hidePermissionChoice?: boolean;
			/** The settings tab whose unsaved-changes guard holds edits not saved yet, or a save under way. */
			readonly unsavedChangesTab?: string;
	  };

export const AgentForm = observer(({desktop, mode}: {desktop: SoloCrewDesktopAPI; mode: AgentFormMode}) =>
	mode.kind === 'create' ? (
		<CreateAgentForm desktop={desktop} data-flx="solocrew.create-agent-form.agent-form.create-agent-form" />
	) : (
		<EditAgentForm
			desktop={desktop}
			agent={mode.agent}
			onSaved={mode.onSaved}
			problems={mode.problems ?? null}
			onNames={mode.onNames}
			onBack={mode.onBack}
			hidePermissionChoice={mode.hidePermissionChoice}
			unsavedChangesTab={mode.unsavedChangesTab}
			data-flx="solocrew.create-agent-form.agent-form.edit-agent-form"
		/>
	),
);

const CreateAgentForm = observer(({desktop}: {desktop: SoloCrewDesktopAPI}) => {
	// Starting over after a failure shows a fresh form. The agent that failed stays unfinished, and
	// asking for its name again finishes it. Another account or server gets a form of its own too.
	const [round, setRound] = useState(0);
	const startOver = () => {
		agentSetup.startOver(desktop);
		setRound((current) => current + 1);
	};
	return (
		<NewAgentForm
			key={`${round}:${Authentication.currentUserId}:${currentApiUrl()}`}
			desktop={desktop}
			onStartOver={startOver}
			data-flx="solocrew.create-agent-form.agent-form"
		/>
	);
});

/** The Mac app's SoloCrew state, read again whenever `trigger` changes and on `retry`. */
function useSoloCrewState(desktop: SoloCrewDesktopAPI, trigger: unknown) {
	const [state, setState] = useState<SoloCrewState | null>(null);
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		desktop.state().then(
			(read) => {
				setState(read);
				setFailed(false);
			},
			() => setFailed(true),
		);
	}, [desktop, trigger, attempt]);
	return {state, setState, failed, retry: () => setAttempt((current) => current + 1)};
}

/** How many typed extra folders are being checked on a device, and what counts their checks. */
function useFolderChecks(): [number, (step: number) => void] {
	const [checking, setChecking] = useState(0);
	return [checking, (step) => setChecking((count) => count + step)];
}

/**
 * The folders under workspace/ whose path holds what was typed (folderSearch), on the Mac the agent runs
 * on. The Mac app walks them for each search, so it is asked once typing pauses, and again on `retry`
 * after it couldn't.
 */
function useFolderList(desktop: SoloCrewDesktopAPI, device: SoloCrewDevice) {
	const [filter, setFilter] = useState('');
	const [attempt, setAttempt] = useState(0);
	// workspace/'s own path on that Mac, from its last list, which a path typed in full starts with.
	const [root, setRoot] = useState<{readonly device: SoloCrewDevice; readonly path: string} | null>(null);
	// On a device, the form names its workspace/ ~/SoloCrew/workspace too.
	const roots = [root?.device === device ? root.path : null, device === THIS_MAC ? null : '~/SoloCrew/workspace'];
	const search = folderSearch(
		filter,
		roots.filter((each) => each !== null),
	);
	const request = useMemo(
		() => ({
			input: search,
			// The list says which Mac it is of: one read before the device changed isn't this one's.
			load: async (input: string) => ({device, folders: await desktop.listFolders(input, device)}),
		}),
		[desktop, search, attempt, device],
	);
	// Why the last list failed when its device didn't answer (null for any other failure), and which Mac it was of.
	const [failure, setFailure] = useState<{
		readonly device: SoloCrewDevice;
		readonly why: SoloCrewOutOfReach | null;
	} | null>(null);
	const list = useDebouncedAsyncResource(request, FILTER_DELAY_MS, (error: unknown) =>
		setFailure({device, why: outOfReachOf(error)}),
	);
	const failed = list?.status === 'failed';
	const folders = list?.value?.device === device ? list.value.folders : null;
	const listedRoot = folders?.root ?? null;
	if (listedRoot !== null && (root?.device !== device || root.path !== listedRoot)) setRoot({device, path: listedRoot});
	// macOS takes paths up to 1,023 bytes.
	const fits = folders !== null && new TextEncoder().encode(`${folders.root}/${search}`).length < 1024;
	// The list shown, while the next one is on its way too, so the option doesn't come and go with each key;
	// one it offers for a folder that is there is harmless: making it finds it, and never takes it back.
	const typed = folders === null || !fits ? null : typedFolder(search, folders.folders);
	// Only the list for what is typed now says nothing matches it.
	const searched = list?.status === 'ready' && list.input === search ? folders : null;
	return {
		filter,
		setFilter,
		folders,
		/** The path typed, as a new folder to offer: no folder listed is it. */
		typed,
		/** Nothing typed is found, nor a new folder that path could be. */
		noMatch:
			searched !== null && search !== '' && searched.folders.length === 0 && !searched.truncated && typed === null,
		failed,
		/** While the list is failed, why its device didn't answer; null for any other failure. */
		outOfReach: failed && failure?.device === device ? failure.why : null,
		retry: () => setAttempt((current) => current + 1),
	};
}

/**
 * The Claude configs on offer where the agent runs: this Mac's come with the state, a device's are
 * asked for there, again on `retry` after it couldn't say, and why.
 */
export function useClaudeConfigs(desktop: SoloCrewDesktopAPI, state: SoloCrewState | null, device: SoloCrewDevice) {
	const [read, setRead] = useState<{
		device: SoloCrewDevice;
		configs: ReadonlyArray<string> | null;
		error: DeviceFailure | null;
	} | null>(null);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (device === THIS_MAC) return;
		let shown = true;
		setRead(null);
		desktop.deviceClaudeConfigs(device).then(
			(configs) => shown && setRead({device, configs, error: null}),
			(error: unknown) => shown && setRead({device, configs: null, error: deviceFailure(error)}),
		);
		return () => {
			shown = false;
		};
	}, [desktop, device, attempt]);
	const retry = () => setAttempt((current) => current + 1);
	// A device's configs read again once a new one is made there take the place of the last read.
	const update = (configs: ReadonlyArray<string>) => setRead({device, configs, error: null});
	if (device === THIS_MAC) return {configs: state?.claudeConfigs ?? null, error: null, retry, update};
	const current = read?.device === device ? read : null;
	return {configs: current?.configs ?? null, error: current?.error ?? null, retry, update};
}

/** The config chosen where the agent runs: on this Mac as the Steward's setup chooses, on a device among its own. */
export function claudeConfigOn(
	device: SoloCrewDevice,
	picked: string | null,
	state: SoloCrewState | null,
	configs: ReadonlyArray<string> | null,
): string | null {
	if (state === null || configs === null) return null;
	return chosenClaudeConfig(picked, device === THIS_MAC ? state : {claudeConfigs: configs, sprite: null});
}

/** The device the fields read from, or null for this Mac. */
export function agentDevice(
	i18n: I18n,
	devices: ReadonlyArray<SoloCrewDeviceRecord> | null,
	device: SoloCrewDevice,
): AgentDevice | null {
	return device === THIS_MAC ? null : {id: device, name: deviceLabel(i18n, devices, device)};
}

/** The bot's username and its nickname in the agent's crew, as the server has them. */
async function readBotNames(guildId: string, botId: string): Promise<BotNames> {
	const {body} = await http.get<{user: {username: string}; nick?: string | null}>(
		Endpoints.GUILD_MEMBER(guildId, botId),
	);
	return {username: body.user.username, nick: body.nick ?? null};
}

/**
 * `patch`, also putting what the server answers a bot's rename and nickname with into what this window
 * keeps, for the agent and Steward setups and an agent's edit: the server tells other sessions of a
 * stopped bot's new username only through the member update a nickname then makes, which a passive
 * session in a large crew doesn't get, nor the nickname's own, and a Steward's bot gets no nickname.
 */
export function keepingBotNames(patch: SpritePatch): SpritePatch {
	return async <T,>(path: string, body: Record<string, unknown>): Promise<T> => {
		const answer = await patch<T>(path, body);
		// Of the setup's and the edit's PATCHes, only the rename sends a username, and the nickname a nick.
		const bot = answer as {id: string; username: string; discriminator: string};
		const user = typeof body.username === 'string' ? Users.getUser(bot.id) : undefined;
		if (user !== undefined) {
			Users.handleUserUpdate({...user.toJSON(), username: bot.username, discriminator: bot.discriminator});
			// As USER_UPDATE does, for the messages already shown, its direct messages' among them.
			Messages.handleUserUpdate({user: {id: bot.id}});
		}
		// As the member update the gateway would bring: the member, and its user as the server has it now.
		const crew = typeof body.nick === 'string' ? /^\/guilds\/(\d+)\/members\//.exec(path)?.[1] : undefined;
		if (crew !== undefined) {
			const member = answer as GuildMemberData;
			Users.handleUserUpdate(member.user);
			Messages.handleUserUpdate({user: {id: member.user.id}});
			GuildMembers.handleMemberAdd(crew, member);
		}
		return answer;
	};
}

/**
 * The Device field: This Mac, then each paired device, checked when the form opens and on Check again.
 * One this Mac can't reach now can't be chosen, and says why; none can once the agent's channel is made.
 * Adding a Steward on another device lists only the devices it may go on, without This Mac.
 */
export function DeviceField({
	desktop,
	devices,
	value,
	onChange,
	fixedFor,
	disabled,
	withThisMac = true,
	description = M.DEVICE_FIELD_DESCRIPTION_DESCRIPTOR,
}: {
	desktop: SoloCrewDesktopAPI;
	devices: ReadonlyArray<SoloCrewDeviceRecord> | null;
	/** null while none is chosen. */
	value: SoloCrewDevice | null;
	onChange: (device: SoloCrewDevice) => void;
	/** The agent's name once its channel is made, after which it stays on its device. */
	fixedFor: string | null;
	disabled: boolean;
	/** This Mac first, as an agent may run here. */
	withThisMac?: boolean;
	/** What the field says under its heading. */
	description?: MessageDescriptor;
}) {
	const {i18n} = useLingui();
	const [checked, setChecked] = useState<ReadonlyMap<string, SoloCrewDeviceCheck>>(new Map());
	const [checks, setChecks] = useState(0);
	// Checked again when the devices listed change, not when a caller hands the same ones in a new list.
	const listed = devices?.map((device) => device.id).join('\n') ?? null;
	useEffect(() => {
		if (devices === null) return;
		let shown = true;
		setChecked(new Map());
		for (const device of devices) {
			const found = (result: SoloCrewDeviceCheck) =>
				shown && setChecked((current) => new Map(current).set(device.id, result));
			desktop.checkDevice(device.id).then(found, () => found({reach: 'failed', lastSeen: null}));
		}
		return () => {
			shown = false;
		};
	}, [desktop, listed, checks]);
	const choices = deviceChoices(devices ?? [], new Map([...checked].map(([id, check]) => [id, check.reach])));
	const describe = ({device, reach: found, available}: DeviceChoice) => {
		if (found === null) return i18n._(M.DEVICE_CHECKING_DESCRIPTOR);
		if (available) return `${device.user}@${device.address}`;
		// Out of reach, why in full, offline or Tailscale off here, as everywhere a device doesn't answer.
		const check = checked.get(device.id);
		if (check?.reach === 'offline' || check?.reach === 'tailscale-off') return outOfReachText(i18n, device.name, check);
		return i18n._(M.DEVICE_UNAVAILABLE_DESCRIPTOR, {reason: i18n._(REACH_LABELS[found])});
	};
	const fixed = fixedFor !== null;
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.create-agent-form.device-field.heading">
				{i18n._(M.DEVICE_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.create-agent-form.device-field.description">
				{i18n._(description)}
			</p>
			{devices === null && <Spinner data-flx="solocrew.create-agent-form.device-field.spinner" />}
			{/* Without This Mac there may be nothing to offer, which the caller says. */}
			{devices !== null && (withThisMac || devices.length > 0) && (
				<RadioGroup
					aria-label={i18n._(M.DEVICE_DESCRIPTOR)}
					options={[
						...(withThisMac ? [{value: THIS_MAC, name: i18n._(M.THIS_MAC_DESCRIPTOR)}] : []),
						// The one chosen stays chosen when a check finds it out of reach: its config's check then
						// holds Create back, and says why.
						...choices.map((choice) => ({
							value: choice.device.id,
							name: choice.device.name,
							desc: describe(choice),
							disabled: !choice.available && choice.device.id !== value,
						})),
					]}
					value={value}
					onChange={onChange}
					disabled={disabled || fixed}
					data-flx="solocrew.create-agent-form.device-field.radio-group"
				/>
			)}
			{fixed && (
				<p className={styles.description} data-flx="solocrew.create-agent-form.device-field.fixed">
					{i18n._(M.AGENT_DEVICE_FIXED_DESCRIPTOR, {name: fixedFor})}
				</p>
			)}
			{!fixed && choices.some((choice) => choice.reach !== null && !choice.available) && (
				<div className={styles.actions} data-flx="solocrew.create-agent-form.device-field.actions">
					<Button
						variant="secondary"
						small
						disabled={disabled}
						onClick={() => setChecks((current) => current + 1)}
						data-flx="solocrew.create-agent-form.device-field.button.check-again"
					>
						{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
		</>
	);
}

/**
 * The crews an agent's bot can be added to by the signed-in user, `ownerId`: those passing canAddAgent.
 * Setting the bot's nickname also takes outranking it, and the server makes the bot's role the lowest: the
 * owner always does, anyone else with a role of their own. A claimed agent's crew is offered the same way.
 */
export function addableCrews(ownerId: string | null): Array<Guild> {
	return Guilds.getGuilds().filter(
		(guild) =>
			canAddAgent(Permission.getGuildPermissions(guild.id) ?? 0n) &&
			(guild.ownerId === ownerId || (GuildMembers.getMember(guild.id, ownerId)?.roles.size ?? 0) > 0),
	);
}

/**
 * The crew field: the crews the caller offers, which pass canAddAgent, or why there is none, naming the
 * permissions canAddAgent asks for.
 */
export function CrewChoice({
	crews,
	value,
	onChange,
	disabled,
	description,
	none,
}: {
	crews: ReadonlyArray<Guild>;
	value: string | null;
	onChange: (guildId: string) => void;
	disabled: boolean;
	/** What the field says under its heading. */
	description: MessageDescriptor;
	/** What it says when no crew lets the user, with {permissions}. */
	none: MessageDescriptor;
}) {
	const {i18n} = useLingui();
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.create-agent-form.crew-choice.heading">
				{i18n._(M.COMMUNITY_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.create-agent-form.crew-choice.description">
				{i18n._(description)}
			</p>
			{crews.length === 0 ? (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.crew-choice.problem">
					{i18n._(none, {permissions: permissionNames(i18n)})}
				</p>
			) : (
				<RadioGroup
					aria-label={i18n._(M.COMMUNITY_DESCRIPTOR)}
					options={crews.map((guild) => ({value: guild.id, name: guild.name}))}
					value={value}
					onChange={onChange}
					disabled={disabled}
					data-flx="solocrew.create-agent-form.crew-choice.radio-group.change"
				/>
			)}
		</>
	);
}

/**
 * A new bot's Username field, as Create an Agent and the Steward tab's setups share it: the username typed in
 * it, a kept try's own when it was typed there, the one typed for the bot of the record the form continues
 * (`continued`), kept until its setup finishes, which the field follows until a username is typed in it, else
 * the one `name` gives (botUsername), else nothing, and Create waits for one (typedUsername). `failure` is the
 * setup's last: the server's refusal of the username the field holds is said under it, else what keeps Create
 * from going ahead.
 */
export function useUsernameField(
	name: string,
	kept: {readonly username: string; readonly usernameTyped?: boolean} | null,
	continued: Parameters<typeof typedUsername>[2],
	failure: unknown,
) {
	const {i18n} = useLingui();
	const [typedHere, setTyped] = useState<string | null>(null);
	const typed = typedUsername(typedHere, kept, continued, currentAccount());
	const shown = shownUsername(typed, name);
	const username = shown.trim();
	const valid = UsernameType.safeParse(shown).success;
	const refusal = failure instanceof UsernameRefused ? failure : null;
	const refusalShown = refusal !== null && refusal.username === username;
	let problem: string | null = null;
	if (refusalShown) {
		// A block as the bot is made may be of the name instead, so that one names both (UsernameRefused.nameToo).
		const descriptor = refusal.nameToo ? M.NAME_OR_USERNAME_REFUSED_DESCRIPTOR : M.USERNAME_REFUSED_DESCRIPTOR;
		problem = i18n._(descriptor, {username, reason: refusal.message});
	} else if (typed !== null && !valid) problem = i18n._(M.USERNAME_INVALID_DESCRIPTOR);
	else if (typed === null && name !== '' && !valid) problem = i18n._(M.USERNAME_NEEDED_DESCRIPTOR);
	return {
		shown,
		setTyped,
		valid,
		/** What a try sends, and whether it was typed, which a kept try keeps. */
		username,
		typed: typed !== null,
		/** Whether the setup stopped at the server refusing a username, which the field, not the page, says. */
		refused: refusal !== null,
		refusalShown,
		problem,
	};
}

/** The Username field useUsernameField keeps, with `description` under it, then what it says is wrong. */
export function UsernameField({
	field,
	description,
	disabled,
}: {
	field: ReturnType<typeof useUsernameField>;
	description: MessageDescriptor;
	disabled: boolean;
}) {
	const {i18n} = useLingui();
	const problemId = useId();
	// The server's refusal is brought into view and read out as it comes: the form's Try again, where the
	// try started, may be far below the field.
	const problem = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		if (field.refusalShown) problem.current?.scrollIntoView({block: 'nearest'});
	}, [field.refusalShown]);
	return (
		<>
			<Input
				label={i18n._(USERNAME_DESCRIPTOR)}
				value={field.shown}
				maxLength={32}
				disabled={disabled}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => field.setTyped(event.target.value)}
				spellCheck={false}
				autoCapitalize="none"
				autoCorrect="off"
				autoComplete="off"
				aria-invalid={field.problem !== null}
				aria-describedby={field.problem === null ? undefined : problemId}
				data-flx="solocrew.create-agent-form.input.set-username"
			/>
			<p className={styles.description} data-flx="solocrew.create-agent-form.username-description">
				{i18n._(description)}
			</p>
			{field.problem !== null && (
				<p
					id={problemId}
					ref={problem}
					role={field.refusalShown ? 'alert' : undefined}
					className={styles.problem}
					data-flx="solocrew.create-agent-form.username-problem"
				>
					{field.problem}
				</p>
			)}
		</>
	);
}

const NewAgentForm = observer(({desktop, onStartOver}: {desktop: SoloCrewDesktopAPI; onStartOver: () => void}) => {
	const {i18n} = useLingui();
	const footer = useContext(ModalFooterContext);
	// What this account's last try asked for, while it runs or after it failed; another account's
	// isn't shown, and would be refused.
	const kept = isMine(agentSetup.request) ? agentSetup.request : null;
	const created = isMine(agentSetup.created) ? agentSetup.created : null;
	const [guildId, setGuildId] = useState<string | null>(kept?.guildId ?? null);
	const [name, setName] = useState(kept?.name ?? '');
	// The settings besides the crew and the name, a kept try's own when the form opens on one.
	const [settings, setSettings] = useState<AgentSettings>(kept ?? NEW_AGENT_SETTINGS);
	const devices = useDevices(desktop);
	const folderList = useFolderList(desktop, settings.device);
	const {folders} = folderList;
	const [foldersChecking, onFolderCheck] = useFolderChecks();
	// One agent is created at a time, so the form waits for one still running, whoever started it.
	const creating = agentSetup.setup.running;
	const error = kept === null ? null : agentSetup.setup.error;
	// Read again whenever a try starts or ends, whichever window started it: what it saved decides
	// what the next may change. One the Mac app couldn't give is said, with Try again.
	const {state, setState, failed: stateFailed, retry: retryState} = useSoloCrewState(desktop, creating);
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
	const crews = addableCrews(ownerId);
	const claudeConfigs = useClaudeConfigs(desktop, state, settings.device);
	// fork: an agent through OpenAB has its platform's config, which OpenAbConfigChoice lists and checks.
	const claude = !isOpenAbHarness(settings.harness);
	const openAb = useOpenAbConfig(desktop, settings.harness, settings.claudeConfig);
	const claudeConfig = claude
		? claudeConfigOn(settings.device, settings.claudeConfig, state, claudeConfigs.configs)
		: null;
	// An install's end on the device, whichever form started it, checks it again.
	const check = useClaudeConfigCheck(desktop, claudeConfig, settings.device, deviceInstalls(settings.device).ended);
	const config = claude ? claudeConfig : openAb.config;
	const subscription = check.checked?.subscription ?? null;
	// What a try made stays, so this shows what Create will do: once the bot is made, which is named
	// after the agent, the name stays, and once its channel is, the crew it is in and its kind.
	const saved = account === null ? undefined : agentSetup.saved(agents, account);
	const fixedName = saved?.applicationId == null ? null : saved.name;
	const trimmed = (fixedName ?? name).trim();
	const continued = account === null ? undefined : agentSetup.continued(agents, {...account, name: trimmed});
	const crewId = (continued?.channelId == null ? null : continued.guildId) ?? guildId;
	const crew = crewId === null ? undefined : Guilds.getGuild(crewId);
	// The crew the setup uses, the channel's when it has one, must still let the user add the bot.
	const crewAllowed = crews.some((guild) => guild.id === crewId);
	// The Mac app has to take the name, and the server has to accept it for the channel, by the
	// crew's rules, unless the channel is made already. A forum's name follows the same rules.
	const usableName =
		isAgentName(trimmed) &&
		(continued?.channelId != null ||
			isChannelName(trimmed, crew?.features.has(GuildFeatures.TEXT_CHANNEL_FLEXIBLE_NAMES) ?? false));
	// The Mac app refuses the Steward's window name, another agent's name and a device Steward's, and two
	// names that differ only in case or Unicode form share a folder on the Mac's disk.
	const others = [...agents.filter((agent) => agent.id !== continued?.id), ...(state?.stewards ?? [])];
	const nameTaken = isNameTaken(trimmed, others);
	// A username the server refused is said under the field, which stays open to change for Try again. The
	// last try, its username and its refusal go with the agent it was for (requestFor); the agent the name
	// continues gives the username typed for its bot before, as after a restart.
	const tried = kept === null ? null : agentSetup.requestFor(continued);
	const username = useUsernameField(
		trimmed,
		tried,
		continued,
		error === null || tried === null ? null : agentSetup.setup.failure,
	);
	const offeredModes = chatModeChoices(continued);
	// Each field says what keeps Create from going ahead under it; Create waits for all of them.
	const valid = {
		// The crew the setup uses: the one picked, or the channel's once it has one, whichever is picked.
		crew: crewAllowed,
		name: trimmed !== '' && usableName && !nameTaken,
		username: username.valid,
		chatMode: offeredModes.includes(settings.chatMode),
		harness: harnessAllowed(settings.harness, settings.device, state?.openAbHere === true),
		config: config !== null && (claude ? check.passed : openAb.passed),
		// fork: an agent through OpenAB has no model, so a Fable chosen under Claude Code doesn't hold it back.
		model: !claude || modelProblem(settings.model, subscription) === null,
		folder: settings.mainFolder !== null || canMakeFolder(trimmed),
		// Create also waits for the folder list, whose root gives the new folder's path, and for an extra
		// folder being checked on the device, which would be left out.
		create: folders !== null && ownerId !== null && foldersChecking === 0,
	};
	const ready = Object.values(valid).every(Boolean);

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
		setSettings(switchSettings(drafts.current, from, settings, target, continued));
	}, [target]);

	const create = async () => {
		if (!ready || config === null || ownerId === null || crewId === null) return;
		// Field by field: the settings may be a kept request or an agent, whose other fields the Mac
		// app would refuse in an update.
		const {device, chatMode, model, effort, mainFolder, extraFolders, skipPermissions, harness, maxSessions} =
			forHarness(settings);
		await withSignedInPost(ownerId, (post, apiUrl, patch) =>
			agentSetup.create(post, keepingBotNames(patch), desktop, {
				name: trimmed,
				username: username.username,
				usernameTyped: username.typed,
				device,
				claudeConfig: config,
				chatMode,
				model,
				effort,
				mainFolder,
				extraFolders,
				guildId: crewId,
				ownerId,
				ownerName: Users.getCurrentUser()?.tag ?? ownerId,
				apiUrl,
				skipPermissions,
				harness,
				maxSessions,
			}),
		);
	};

	// A try's status leads the page, above fields that load and grow below it; a failure is brought
	// into view, as the page is long and the footer's Try again may be pressed far down it. A username
	// the server refused is said under its field instead, which brings it into view and stays open to
	// change for Try again.
	const failure = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		if (error !== null && !creating) failure.current?.scrollIntoView({block: 'nearest'});
	}, [error, creating]);

	// The footer's buttons outlive renders; Create calls the latest form.
	const latestCreate = useRef(create);
	latestCreate.current = create;
	const primaryLabel = i18n._(error === null ? CREATE_DESCRIPTOR : TRY_AGAIN_DESCRIPTOR);
	const primaryDisabled = creating || !ready;
	const backLabel = i18n._(BACK_DESCRIPTOR);
	const done = created !== null;
	useEffect(() => {
		// Once the agent is made, its status below has the button that opens its channel.
		if (done) return;
		footer?.setFooterContent(
			<>
				<Button
					variant="secondary"
					disabled={creating}
					onClick={() => footer?.onBack()}
					data-flx="solocrew.create-agent-form.button.back"
				>
					{backLabel}
				</Button>
				<Button
					submitting={creating}
					disabled={primaryDisabled}
					onClick={() => void latestCreate.current()}
					data-flx="solocrew.create-agent-form.button.primary"
				>
					{primaryLabel}
				</Button>
			</>,
		);
		return () => footer?.setFooterContent(null);
	}, [footer, done, creating, primaryDisabled, primaryLabel, backLabel]);

	if (created !== null) {
		// The agent's live status, so a start that failed says why and can be tried again.
		return (
			<section className={styles.section} data-flx="solocrew.create-agent-form.section">
				<p className={styles.description} data-flx="solocrew.create-agent-form.description">
					{i18n._(M.AGENT_CREATED_DESCRIPTOR, {name: created.name})}
				</p>
				{agentSetup.nicknameRefused !== null && (
					<p className={styles.problem} data-flx="solocrew.create-agent-form.nickname-problem">
						{i18n._(M.NICKNAME_FAILED_DESCRIPTOR, {name: created.name, reason: agentSetup.nicknameRefused})}
					</p>
				)}
				<AgentStatusView desktop={desktop} agent={created} data-flx="solocrew.create-agent-form.agent-status-view" />
			</section>
		);
	}

	return (
		<section className={styles.section} data-flx="solocrew.create-agent-form.section--2">
			{creating && kept !== null && (
				<p className={styles.description} data-flx="solocrew.create-agent-form.description--9">
					{i18n._(M.CREATING_AGENT_DESCRIPTOR, {name: kept.name})}
				</p>
			)}
			{error !== null && !creating && (
				<>
					{!username.refused && (
						<p ref={failure} className={styles.problem} data-flx="solocrew.create-agent-form.problem--6">
							{i18n._(M.SETUP_FAILED_DESCRIPTOR, {error})}
						</p>
					)}
					<div className={styles.actions} data-flx="solocrew.create-agent-form.agent-form.actions">
						<Button
							variant="secondary"
							small
							onClick={onStartOver}
							data-flx="solocrew.create-agent-form.agent-form.button.start-over"
						>
							{i18n._(M.CREATE_ANOTHER_AGENT_DESCRIPTOR)}
						</Button>
					</div>
				</>
			)}

			{/* Its config and folders are that Mac's, so another device starts them afresh. */}
			<DeviceField
				desktop={desktop}
				devices={devices}
				value={settings.device}
				onChange={(device) =>
					setSettings((current) =>
						// fork: another device runs Claude Code agents only, for now.
						withHarness(
							{...current, device, claudeConfig: null, mainFolder: null, extraFolders: []},
							device === THIS_MAC ? current.harness : 'claude',
						),
					)
				}
				fixedFor={continued?.channelId == null ? null : trimmed}
				disabled={creating}
				data-flx="solocrew.create-agent-form.new-agent-form.device-field"
			/>
			{/* fork: what runs it, kept once its channel is made, as its device is. */}
			{state !== null && (
				<HarnessField
					value={settings.harness}
					device={settings.device}
					openAbHere={state.openAbHere}
					onChange={(harness) => setSettings((current) => withHarness(current, harness))}
					disabled={creating || continued?.channelId != null}
					data-flx="solocrew.create-agent-form.new-agent-form.harness-field"
				/>
			)}

			<CrewChoice
				crews={crews}
				value={guildId}
				onChange={setGuildId}
				disabled={creating}
				description={M.AGENT_COMMUNITY_DESCRIPTION_DESCRIPTOR}
				none={M.NO_AGENT_COMMUNITIES_DESCRIPTOR}
				data-flx="solocrew.create-agent-form.new-agent-form.crew-choice"
			/>
			{/* The crew the setup uses, when it isn't the one picked above or no longer lets the user add the bot. */}
			{crewId !== null && (crewId !== guildId || !crewAllowed) && (
				<>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--4">
						<strong data-flx="solocrew.create-agent-form.strong--2">{i18n._(M.COMMUNITY_DESCRIPTOR)}</strong>{' '}
						<span data-flx="solocrew.create-agent-form.span--2">{crew?.name ?? crewId}</span>
					</p>
					<p
						className={crewAllowed ? styles.description : styles.problem}
						data-flx="solocrew.create-agent-form.agent-form.problem"
					>
						{crewAllowed
							? i18n._(M.AGENT_COMMUNITY_FIXED_DESCRIPTOR, {name: trimmed})
							: i18n._(
									crewId === guildId ? M.COMMUNITY_NOT_ALLOWED_DESCRIPTOR : M.AGENT_COMMUNITY_NOT_ALLOWED_DESCRIPTOR,
									{name: trimmed, permissions: permissionNames(i18n)},
								)}
					</p>
				</>
			)}

			<Input
				label={i18n._(M.AGENT_NAME_DESCRIPTOR)}
				value={fixedName ?? name}
				maxLength={80}
				disabled={fixedName !== null || state === null || creating}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
				data-flx="solocrew.create-agent-form.input.set-name"
			/>
			<p className={styles.description} data-flx="solocrew.create-agent-form.description--5">
				{i18n._(fixedName === null ? M.AGENT_NAME_DESCRIPTION_DESCRIPTOR : M.AGENT_NAME_FIXED_DESCRIPTOR)}
			</p>
			{trimmed !== '' && !usableName && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.problem--2">
					{i18n._(M.AGENT_NAME_UNUSABLE_DESCRIPTOR)}
				</p>
			)}
			{usableName && nameTaken && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem--2">
					{i18n._(M.AGENT_NAME_TAKEN_DESCRIPTOR)}
				</p>
			)}

			{/* Open to change after a try made the bot, unlike the name: Try again sends what it shows. */}
			<UsernameField
				field={username}
				description={M.USERNAME_DESCRIPTION_DESCRIPTOR}
				disabled={state === null || creating}
				data-flx="solocrew.create-agent-form.new-agent-form.username-field"
			/>

			{/* Afresh for another device or unfinished agent: what was typed is that Mac's path, for that agent. */}
			<AgentSettingsFields
				key={`${settings.device}\n${settings.harness}\n${target ?? ''}`}
				desktop={desktop}
				name={trimmed}
				settings={settings}
				setSettings={setSettings}
				offeredModes={offeredModes}
				state={state}
				stateFailed={stateFailed}
				onRetryState={retryState}
				onState={setState}
				device={agentDevice(i18n, devices, settings.device)}
				claudeConfigs={claudeConfigs}
				claudeConfig={claudeConfig}
				check={check}
				openAb={openAb}
				folderList={folderList}
				valid={valid}
				folderProblem={trimmed !== '' && !valid.folder ? i18n._(M.NEW_FOLDER_UNUSABLE_DESCRIPTOR) : null}
				onFolderCheck={onFolderCheck}
				disabled={creating}
				data-flx="solocrew.create-agent-form.new-agent-form.agent-settings-fields"
			/>
		</section>
	);
});

interface AgentSettingsFieldsProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** The agent's name, as typed or fixed, which a new main folder takes. */
	readonly name: string;
	readonly settings: AgentSettings;
	readonly setSettings: React.Dispatch<React.SetStateAction<AgentSettings>>;
	/** The chat modes the agent may take; the others say why not. */
	readonly offeredModes: ReadonlyArray<SoloCrewChatMode>;
	/** What saving the chosen chat mode will do, said under the field, if anything. */
	readonly chatModeNote?: React.ReactNode;
	/** The Mac app's state, which the Claude config waits for. */
	readonly state: SoloCrewState | null;
	readonly stateFailed: boolean;
	readonly onRetryState: () => void;
	readonly onState: (state: SoloCrewState) => void;
	/** The device the agent runs on, whose configs and folders these are; null for this Mac. */
	readonly device: AgentDevice | null;
	readonly claudeConfigs: ReturnType<typeof useClaudeConfigs>;
	readonly claudeConfig: string | null;
	readonly check: ReturnType<typeof useClaudeConfigCheck>;
	/** fork: an agent through OpenAB's config, its platform's on this Mac. */
	readonly openAb: ReturnType<typeof useOpenAbConfig>;
	readonly folderList: ReturnType<typeof useFolderList>;
	/** Which of these fields pass, as the form judges them. */
	readonly valid: {readonly chatMode: boolean; readonly model: boolean; readonly folder: boolean};
	/** What keeps the main folder from being used, said under it. */
	readonly folderProblem: string | null;
	/**
	 * Told when a typed extra folder's check on the device, or a new config made there, starts (1) and ends
	 * (-1): saving waits for it.
	 */
	readonly onFolderCheck: (step: number) => void;
	readonly disabled: boolean;
	readonly hidePermissionChoice?: boolean;
}

/**
 * The fields Create an Agent and an agent's edit share, from the chat mode to "Don't ask before each
 * action". Each says under it what keeps the form from going ahead.
 */
function AgentSettingsFields({
	desktop,
	name,
	settings,
	setSettings,
	offeredModes,
	chatModeNote,
	state,
	stateFailed,
	onRetryState,
	onState,
	device,
	claudeConfigs,
	claudeConfig,
	check,
	openAb,
	folderList,
	valid,
	folderProblem,
	onFolderCheck,
	disabled,
	hidePermissionChoice,
}: AgentSettingsFieldsProps) {
	const {i18n} = useLingui();
	const change = (next: Partial<AgentSettings>) => setSettings((current) => ({...current, ...next}));
	// An extra folder on a device, typed as its full path there, and what checking it there found.
	const [typed, setTyped] = useState('');
	const [typedProblem, setTypedProblem] = useState<string | null>(null);
	const [checkingTyped, setCheckingTyped] = useState(false);
	// A check that answers once these fields are gone (another device or unfinished agent) adds nothing.
	// Nor does it hold up Create and Save once they are, for the fields that took their place.
	const shown = useRef(true);
	const checking = useRef(0);
	useEffect(() => {
		shown.current = true;
		return () => {
			shown.current = false;
			onFolderCheck(-checking.current);
			checking.current = 0;
		};
	}, []);
	const hold = (step: number) => {
		if (!shown.current) return;
		checking.current += step;
		onFolderCheck(step);
	};
	const addDeviceFolder = async (target: AgentDevice) => {
		const folder = typed.trim();
		if (folder === '') return;
		setCheckingTyped(true);
		hold(1);
		setTypedProblem(null);
		try {
			const there = await desktop.isDeviceFolder(target.id, folder);
			if (!shown.current) return;
			if (!there) {
				setTypedProblem(i18n._(M.DEVICE_FOLDER_NOT_THERE_DESCRIPTOR, {folder, device: target.name}));
				return;
			}
			setTyped('');
			setSettings((current) =>
				current.extraFolders.includes(folder) ? current : {...current, extraFolders: [...current.extraFolders, folder]},
			);
		} catch (error) {
			if (!shown.current) return;
			setTypedProblem(
				deviceFailureText(i18n, target.name, deviceFailure(error), M.DEVICE_CONFIG_CHECK_FAILED_DESCRIPTOR),
			);
		} finally {
			setCheckingTyped(false);
			hold(-1);
		}
	};
	const subscription = check.checked?.subscription ?? null;
	const {filter, setFilter, folders} = folderList;
	// A picker the Mac app couldn't open counts as cancelled.
	const addExtraFolder = async () => {
		const chosen = await desktop.chooseExtraFolder().catch(() => null);
		if (chosen === null) return;
		setSettings((current) =>
			current.extraFolders.includes(chosen) ? current : {...current, extraFolders: [...current.extraFolders, chosen]},
		);
	};
	const chooseMainFolder = async () => {
		// The picker opens at workspace/; saving refuses a folder outside it.
		const chosen = await desktop.chooseExtraFolder().catch(() => null);
		if (chosen !== null) change({mainFolder: chosen});
	};
	const root = folders?.root ?? null;
	const note = fableNote(check.checked);
	const relative = (folder: string) =>
		root !== null && folder.startsWith(`${root}/`) ? folder.slice(root.length + 1) : folder;
	const listed = folders === null ? [] : folders.folders.map((folder) => `${folders.root}/${folder}`);
	const {mainFolder} = settings;
	// A folder chosen before stays on offer while the filter hides it.
	const offered = typeof mainFolder === 'string' && !listed.includes(mainFolder) ? [mainFolder, ...listed] : listed;
	const typedPaths = typedFolderOptions(folderList.typed, mainFolder, name);
	// The folder named after the agent is offered once: as the typed folder when one on offer is it (chosen
	// before the name changed to it, or typed for a name that can't have one, whose option is disabled).
	const named = !typedPaths.some((path) => foldName(path) === foldName(name));
	// fork: an agent through OpenAB has its platform's config and conversations at once, and no model,
	// effort, extra folders or permission choice: OpenAB allows every tool it asks for.
	const {harness} = settings;
	const claude = !isOpenAbHarness(harness);
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.create-agent-form.heading--2">
				{i18n._(M.CHAT_MODE_DESCRIPTOR)}
			</h3>
			<RadioGroup
				aria-label={i18n._(M.CHAT_MODE_DESCRIPTOR)}
				options={SOLOCREW_CHAT_MODES.map((mode) => ({
					value: mode,
					name: i18n._(CHAT_MODE_LABELS[mode].name),
					// Once its channel is made, the agent keeps that channel's kind.
					desc: i18n._(offeredModes.includes(mode) ? CHAT_MODE_LABELS[mode].desc : M.CHANNEL_KIND_FIXED_DESCRIPTOR),
					disabled: !offeredModes.includes(mode),
				}))}
				value={settings.chatMode}
				onChange={(chatMode) => change({chatMode})}
				disabled={disabled}
				data-flx="solocrew.create-agent-form.radio-group.change"
			/>
			{!valid.chatMode && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.problem--3">
					{i18n._(M.CHANNEL_KIND_FIXED_DESCRIPTOR)}
				</p>
			)}
			{chatModeNote}

			{state === null && !stateFailed && <Spinner data-flx="solocrew.create-agent-form.spinner" />}
			{state === null && stateFailed && (
				<div className={styles.row} data-flx="solocrew.create-agent-form.agent-form.row--2">
					<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem--4">
						{i18n._(M.STATE_FAILED_DESCRIPTOR)}
					</p>
					<Button
						variant="secondary"
						small
						onClick={onRetryState}
						data-flx="solocrew.create-agent-form.agent-form.button.set-state-try"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{claude && state !== null && claudeConfigs.configs === null && claudeConfigs.error === null && (
				<Spinner data-flx="solocrew.create-agent-form.agent-settings-fields.configs-spinner" />
			)}
			{claude && state !== null && device !== null && claudeConfigs.error !== null && (
				<div className={styles.row} data-flx="solocrew.create-agent-form.agent-settings-fields.configs-failed">
					<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-settings-fields.configs-problem">
						{deviceFailureText(i18n, device.name, claudeConfigs.error, M.DEVICE_CONFIGS_FAILED_DESCRIPTOR)}
					</p>
					<Button
						variant="secondary"
						small
						onClick={claudeConfigs.retry}
						data-flx="solocrew.create-agent-form.agent-settings-fields.button.configs-retry"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{/* An install on the device is said even while its configs can't be read, as the config's check isn't shown. */}
			{claude && device !== null && (state === null || claudeConfigs.configs === null) && (
				<DeviceInstallStatus
					device={device}
					checked={null}
					// A check of the device is on its way unless its configs couldn't be read.
					pending={claudeConfigs.error === null}
					data-flx="solocrew.create-agent-form.agent-settings-fields.device-install-status"
				/>
			)}
			{claude && state !== null && claudeConfigs.configs !== null && (
				<ClaudeConfigChoice
					desktop={desktop}
					state={state}
					onState={onState}
					configs={claudeConfigs.configs}
					device={device}
					claudeConfig={claudeConfig}
					onPick={(picked) => change({claudeConfig: picked})}
					onConfigs={claudeConfigs.update}
					onMaking={hold}
					check={check}
					disabled={disabled}
					pluginNote={M.AGENT_PLUGIN_WILL_INSTALL_DESCRIPTOR}
					data-flx="solocrew.create-agent-form.claude-config-choice"
				/>
			)}

			{state !== null && isOpenAbHarness(harness) && (
				<OpenAbConfigChoice
					desktop={desktop}
					harness={harness}
					choice={openAb}
					onPick={(picked) => change({claudeConfig: picked})}
					onMaking={hold}
					disabled={disabled}
					data-flx="solocrew.create-agent-form.open-ab-config-choice"
				/>
			)}

			{isOpenAbHarness(harness) ? (
				<SessionsField
					harness={harness}
					value={settings.maxSessions ?? SESSION_LIMITS[harness].byDefault}
					onChange={(maxSessions) => change({maxSessions})}
					disabled={disabled}
					data-flx="solocrew.create-agent-form.sessions-field"
				/>
			) : (
				<>
					{/* After the config, since whether Fable is on offer depends on the config's plan. */}
					<Combobox<SoloCrewAgentModel | null>
						label={i18n._(M.MODEL_DESCRIPTOR)}
						value={settings.model}
						options={[
							{value: null, label: i18n._(M.MODEL_DEFAULT_DESCRIPTOR)},
							...SOLOCREW_MODELS.map((model) => ({
								value: model,
								label: MODEL_NAMES[model],
								isDisabled: modelProblem(model, subscription) !== null,
							})),
						]}
						onChange={(model) => change({model})}
						isSearchable={false}
						disabled={disabled}
						description={i18n._(M.MODEL_DESCRIPTION_DESCRIPTOR)}
						data-flx="solocrew.create-agent-form.combobox.change"
					/>
					{/* The field's problem when a Fable kept from an earlier choice isn't included in the plan. */}
					{note !== null && (
						<p
							className={valid.model ? styles.description : styles.problem}
							data-flx="solocrew.create-agent-form.problem--4"
						>
							{i18n._(note)}
						</p>
					)}
					<Combobox<SoloCrewEffort>
						label={i18n._(M.EFFORT_DESCRIPTOR)}
						value={settings.effort}
						options={SOLOCREW_EFFORTS.map((effort) => ({value: effort, label: effort}))}
						onChange={(effort) => change({effort})}
						isSearchable={false}
						disabled={disabled}
						description={i18n._(M.EFFORT_DESCRIPTION_DESCRIPTOR)}
						data-flx="solocrew.create-agent-form.combobox.change--2"
					/>
				</>
			)}

			<h3 className={styles.heading} data-flx="solocrew.create-agent-form.heading--3">
				{i18n._(M.MAIN_FOLDER_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.create-agent-form.description--6">
				{device === null
					? i18n._(M.MAIN_FOLDER_DESCRIPTION_DESCRIPTOR)
					: i18n._(M.DEVICE_MAIN_FOLDER_DESCRIPTION_DESCRIPTOR, {device: device.name})}
			</p>
			{/* The folder as it is saved, the new one included once the list gives workspace/'s path. */}
			{root !== null && valid.folder && (
				<code className={styles.path} data-flx="solocrew.create-agent-form.path">
					{agentMainFolder({mainFolder: settings.mainFolder, name}, root)}
				</code>
			)}
			<Input
				label={i18n._(M.SEARCH_OR_MAKE_FOLDER_DESCRIPTOR)}
				value={filter}
				maxLength={1024}
				disabled={disabled}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFilter(event.target.value)}
				data-flx="solocrew.create-agent-form.input.set-filter"
			/>
			<RadioGroup<string | TypedFolder>
				aria-label={i18n._(M.MAIN_FOLDER_DESCRIPTOR)}
				options={[
					...(named
						? [
								{
									value: NEW_FOLDER,
									name: i18n._(M.NEW_FOLDER_DESCRIPTOR, {folder: `workspace/${name || '…'}/`}),
									disabled: !canMakeFolder(name),
								},
							]
						: []),
					...typedPaths.map((path) => ({
						value: {typed: path},
						name: i18n._(M.NEW_FOLDER_DESCRIPTOR, {folder: `workspace/${path}/`}),
					})),
					...offered.map((folder) => ({value: folder, name: relative(folder)})),
				]}
				value={mainFolder ?? NEW_FOLDER}
				onChange={(value) => change({mainFolder: value === NEW_FOLDER ? null : value})}
				disabled={disabled}
				data-flx="solocrew.create-agent-form.radio-group.change--2"
			/>
			{folderList.noMatch && (
				<p className={styles.description} role="status" data-flx="solocrew.create-agent-form.no-folder-matches">
					{i18n._(M.NO_FOLDER_MATCHES_DESCRIPTOR)}
				</p>
			)}
			{folderProblem !== null && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.problem--5">
					{folderProblem}
				</p>
			)}
			{folders?.truncated === true && (
				<p className={styles.description} data-flx="solocrew.create-agent-form.description--7">
					{i18n._(M.FOLDERS_TRUNCATED_DESCRIPTOR)}
				</p>
			)}
			{/* Create waits for the list, so one the Mac app couldn't give says so, with a way to ask again: why,
			    as the Device field says it, when its device didn't answer. */}
			{folderList.failed && (
				<div className={styles.row} data-flx="solocrew.create-agent-form.agent-form.row">
					<p className={styles.problem} data-flx="solocrew.create-agent-form.agent-form.problem--3">
						{device !== null && folderList.outOfReach !== null
							? outOfReachText(i18n, device.name, folderList.outOfReach)
							: i18n._(M.FOLDERS_FAILED_DESCRIPTOR)}
					</p>
					<Button
						variant="secondary"
						small
						onClick={folderList.retry}
						data-flx="solocrew.create-agent-form.agent-form.button.set-folder-try"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{/* The folder picker shows this Mac's folders only. */}
			{device === null && (
				<div className={styles.actions} data-flx="solocrew.create-agent-form.actions">
					<Button
						variant="secondary"
						small
						disabled={disabled}
						onClick={chooseMainFolder}
						data-flx="solocrew.create-agent-form.button.choose-main-folder"
					>
						{i18n._(M.CHOOSE_FOLDER_DESCRIPTOR)}
					</Button>
				</div>
			)}

			{claude && (
				<>
					<h3 className={styles.heading} data-flx="solocrew.create-agent-form.heading--4">
						{i18n._(M.EXTRA_FOLDERS_DESCRIPTOR)}
					</h3>
					<p className={styles.description} data-flx="solocrew.create-agent-form.description--8">
						{device === null
							? i18n._(M.EXTRA_FOLDERS_DESCRIPTION_DESCRIPTOR)
							: i18n._(M.DEVICE_EXTRA_FOLDERS_DESCRIPTION_DESCRIPTOR, {device: device.name})}
					</p>
					{settings.extraFolders.map((folder) => (
						<div key={folder} className={styles.row} data-flx="solocrew.create-agent-form.row">
							<code className={styles.path} data-flx="solocrew.create-agent-form.path--2">
								{folder}
							</code>
							<Button
								variant="secondary"
								small
								disabled={disabled}
								aria-label={i18n._(M.REMOVE_FOLDER_LABEL_DESCRIPTOR, {folder})}
								onClick={() =>
									setSettings((current) => ({
										...current,
										extraFolders: current.extraFolders.filter((other) => other !== folder),
									}))
								}
								data-flx="solocrew.create-agent-form.button.change"
							>
								{i18n._(M.REMOVE_FOLDER_DESCRIPTOR)}
							</Button>
						</div>
					))}
					{device === null ? (
						<div className={styles.actions} data-flx="solocrew.create-agent-form.actions--2">
							<Button
								variant="secondary"
								small
								disabled={disabled}
								onClick={addExtraFolder}
								data-flx="solocrew.create-agent-form.button.add-extra-folder"
							>
								{i18n._(M.ADD_FOLDER_DESCRIPTOR)}
							</Button>
						</div>
					) : (
						<>
							<Input
								label={i18n._(M.DEVICE_FOLDER_LABEL_DESCRIPTOR, {device: device.name})}
								value={typed}
								maxLength={1024}
								disabled={disabled || checkingTyped}
								onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTyped(event.target.value)}
								data-flx="solocrew.create-agent-form.input.device-folder"
							/>
							{typedProblem !== null && (
								<p className={styles.problem} data-flx="solocrew.create-agent-form.device-folder-problem">
									{typedProblem}
								</p>
							)}
							<div className={styles.actions} data-flx="solocrew.create-agent-form.actions--3">
								<Button
									variant="secondary"
									small
									submitting={checkingTyped}
									disabled={disabled || typed.trim() === ''}
									onClick={() => void addDeviceFolder(device)}
									data-flx="solocrew.create-agent-form.button.add-device-folder"
								>
									{i18n._(M.ADD_FOLDER_DESCRIPTOR)}
								</Button>
							</div>
						</>
					)}

					{!hidePermissionChoice && (
						<SkipPermissionsChoice
							checked={settings.skipPermissions}
							disabled={disabled}
							onChange={(skipPermissions) => change({skipPermissions})}
							data-flx="solocrew.create-agent-form.skip-permissions-choice.change"
						/>
					)}
				</>
			)}
		</>
	);
}

interface EditAgentFormProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly agent: SoloCrewAgent;
	readonly onSaved: (agent: SoloCrewAgent, problems: BotNameProblems | null) => void;
	readonly problems: BotNameProblems | null;
	readonly onNames?: (problems: BotNameProblems | null) => void;
	readonly onBack?: () => void;
	readonly hidePermissionChoice?: boolean;
	readonly unsavedChangesTab?: string;
}

/**
 * The edit of a set-up agent: the shared fields, filled with its settings, and Save at the end, so
 * the form fits any page. Its crew and name stay, as the bot and channel made with them do. A forum
 * stays a forum, and a text-channel agent keeps its channel unless it moves to a forum, which makes
 * the forum with the user's sign-in (ForumConversion); any other save makes no server call.
 */
const EditAgentForm = observer((props: EditAgentFormProps) => {
	const {desktop, agent, onSaved, problems: handed, onNames, onBack, hidePermissionChoice, unsavedChangesTab} = props;
	const {i18n} = useLingui();
	// The agent as the form opened it: the fields start from it, and a window started before runs with it.
	const [opened] = useState(agent);
	const [settings, setSettings] = useState<AgentSettings>(opened);
	const {state, setState, failed: stateFailed, retry: retryState} = useSoloCrewState(desktop, null);
	// Where it runs stays: its configs and folders are that Mac's.
	const devices = useDevices(desktop);
	const folderList = useFolderList(desktop, opened.device);
	const claudeConfigs = useClaudeConfigs(desktop, state, opened.device);
	// fork: an agent through OpenAB keeps what it runs with, with a config of that platform's.
	const claude = !isOpenAbHarness(opened.harness);
	const openAb = useOpenAbConfig(desktop, opened.harness, settings.claudeConfig);
	const claudeConfig = claude
		? claudeConfigOn(opened.device, settings.claudeConfig, state, claudeConfigs.configs)
		: null;
	const check = useClaudeConfigCheck(desktop, claudeConfig, opened.device, deviceInstalls(opened.device).ended);
	const config = claude ? claudeConfig : openAb.config;
	// Whether saving still takes the agent's own main folder, which may have been removed since: null
	// until the Mac app says, or when it couldn't, and the save then says why it refuses.
	const [folderThere, setFolderThere] = useState<boolean | null>(null);
	useEffect(() => {
		desktop.isMainFolder(opened.mainFolder, opened.device).then(setFolderThere, () => setFolderThere(null));
	}, [desktop, opened.mainFolder, opened.device]);
	const folderGone = folderThere === false && settings.mainFolder === opened.mainFolder;
	// The bot's username and crew nickname as the server has them, read as the form opens; why that
	// read failed, to try again; and the username typed, or null for the bot's own.
	const [bot, setBot] = useState<BotNames | null>(null);
	const [botFailed, setBotFailed] = useState<string | null>(null);
	const [botReads, setBotReads] = useState(0);
	useEffect(() => {
		const {guildId, botId} = opened;
		if (guildId === null || botId === null) return;
		setBotFailed(null);
		readBotNames(guildId, botId).then(setBot, (error: unknown) => setBotFailed(describeSetupError(error)));
	}, [opened, botReads]);
	// What the last save couldn't change on the server, said under each field: the page hands it, with the
	// username tried, only to the form it opens anew after that save, so a later opening starts clean.
	const [nameProblems, setNameProblems] = useState(handed);
	const [typedUsername, setTypedUsername] = useState<string | null>(nameProblems?.username?.tried ?? null);
	const usernameProblemId = useId();
	const username = typedUsername ?? bot?.username ?? '';
	const [saving, setSaving] = useState(false);
	// Why the Mac app refused the last save; the form keeps what it was asked to save.
	const [refused, setRefused] = useState<string | null>(null);
	// A text-channel agent may also move to a forum; a forum stays one.
	const offeredModes = opened.chatMode === 'forum' ? chatModeChoices(opened) : SOLOCREW_CHAT_MODES;
	const moving = opened.chatMode !== 'forum' && settings.chatMode === 'forum';
	// This agent's move outlives the form: it holds the form while it runs, and says why it failed.
	const ownMove = forumConversion.agentId === opened.id;
	const converting = ownMove && forumConversion.running;
	const moveError = ownMove && !forumConversion.running ? forumConversion.error : null;
	const busy = saving || converting;
	const valid = {
		chatMode: offeredModes.includes(settings.chatMode),
		config: config !== null && (claude ? check.passed : openAb.passed),
		// fork: an agent through OpenAB has no model.
		model: !claude || modelProblem(settings.model, check.checked?.subscription ?? null) === null,
		folder: settings.mainFolder === null ? canMakeFolder(opened.name) : !folderGone,
		// Save doesn't wait for the bot's names: without them it changes neither.
		username: bot === null || UsernameType.safeParse(username).success,
	};
	const [foldersChecking, onFolderCheck] = useFolderChecks();
	// Save also waits for an extra folder being checked on the device, which would be left out.
	const ready = Object.values(valid).every(Boolean) && foldersChecking === 0;
	let folderProblem: string | null = null;
	if (folderGone) folderProblem = i18n._(M.MAIN_FOLDER_GONE_DESCRIPTOR, {folder: opened.mainFolder});
	else if (!valid.folder) folderProblem = i18n._(M.NEW_FOLDER_UNUSABLE_DESCRIPTOR);
	// The server's refusal stands under the field while it still holds the username refused.
	let usernameProblem: string | null = null;
	if (!valid.username) usernameProblem = i18n._(M.USERNAME_INVALID_DESCRIPTOR);
	else if (nameProblems?.username != null && username.trim() === nameProblems.username.tried) {
		usernameProblem = i18n._(M.USERNAME_REFUSED_DESCRIPTOR, {
			username: nameProblems.username.tried,
			reason: nameProblems.username.reason,
		});
	}

	const crew = opened.guildId === null ? undefined : Guilds.getGuild(opened.guildId);
	// The old channel, read only with Forum chosen: its record is replaced with every message posted there.
	const oldChannel = moving && opened.channelId !== null ? Channels.getChannel(opened.channelId) : undefined;
	// The forum takes the old channel's name as it is now, else the agent's, which the channel was made with.
	const channelName = oldChannel?.name ?? opened.name;

	// The move, which stops the agent, makes its forum, saves it, renames the old channel and restarts
	// it; the agent as saved goes to `onSaved` once it has moved.
	const move = async (claudeConfig: string, problems: BotNameProblems | null) => {
		const {ownerId} = opened;
		if (ownerId === null) return;
		// ponytail: new folders made here (a typed path's parents too) stay when the move then fails; Try again
		// finds them, another choice leaves them empty in workspace/.
		const {folder} = await mainFolderFor(desktop, settings.mainFolder, opened.name, opened.device);
		const edit = agentEdit(opened, {...settings, claudeConfig, mainFolder: folder});
		await withSignedInPost(ownerId, async (post, _apiUrl, patch, remove) => {
			const moved = await forumConversion.run(post, patch, remove, desktop, opened, edit, channelName);
			if (moved !== null) onSaved(moved, problems);
		});
	};

	// The bot's username, when it changed, and its crew nickname, when it isn't the agent's name. A call
	// that fails says why under its field, and the save goes ahead either way.
	const saveBotNames = async (): Promise<BotNameProblems | null> => {
		const {ownerId} = opened;
		// Unread, the names aren't sent, so what the last save couldn't change on them still stands.
		if (bot === null || ownerId === null) return nameProblems;
		setNameProblems(null);
		let failed: BotNameProblems | null = null;
		// After a call failed, the nickname goes again, even when the crew shows it: it may have been taking
		// a new username to the crew, or a rename whose answer was lost may have landed.
		const failedBefore = nameProblems?.username != null || nameProblems?.nickname != null;
		const current = failedBefore ? {...bot, nick: null} : bot;
		await withSignedInPost(ownerId, async (_post, _apiUrl, patch) => {
			const {names, problems} = await editBotNames(keepingBotNames(patch), opened, current, username.trim());
			setBot(names);
			if (problems.username !== null || problems.nickname !== null) failed = problems;
		});
		setNameProblems(failed);
		return failed;
	};

	const save = async () => {
		// The same as Save's button, which a page's unsaved-changes banner bypasses: one move at a time,
		// whichever agent's, so another's would have this one refused after its new folder was made.
		if (!ready || busy || config === null || (moving && forumConversion.running)) return;
		setSaving(true);
		setRefused(null);
		try {
			const problems = await saveBotNames();
			onNames?.(problems);
			if (moving) {
				await move(config, problems);
				return;
			}
			const saved = await saveAgentEdit(desktop, opened, {...settings, claudeConfig: config});
			// A window that started before the save keeps what it started with until it starts again.
			if (needsRestart(opened, saved)) agentRestarts.need(saved.id);
			// The page opens the form anew on what was saved, with what the save couldn't change on the server.
			onSaved(saved, problems);
		} catch (error) {
			setRefused(errorReason(error));
		} finally {
			setSaving(false);
		}
	};

	// Edits not saved yet, or a save under way, which only this form can say was refused: a page with an
	// unsaved-changes guard (channel settings) keeps them from being left, and its banner resets or saves.
	const unsaved =
		busy ||
		(bot !== null && username.trim() !== bot.username) ||
		(Object.keys(settings) as Array<keyof AgentSettings>).some(
			(key) => JSON.stringify(settings[key]) !== JSON.stringify(opened[key]),
		);
	const latestSave = useRef(save);
	latestSave.current = save;
	useEffect(() => {
		if (unsavedChangesTab === undefined) return;
		UnsavedChangesCommands.setUnsavedChanges(unsavedChangesTab, unsaved);
		UnsavedChangesCommands.setTabData(unsavedChangesTab, {
			// Not while a save runs: a refused one keeps the edits it was asked to save, to fix and try again.
			onReset: busy
				? () => undefined
				: () => {
						setSettings(opened);
						// The username tried goes with it, and its refusal; why the nickname failed still holds.
						setTypedUsername(null);
						setNameProblems((current) => current && {...current, username: null});
					},
			onSave: () => void latestSave.current(),
			isSubmitting: busy,
		});
	}, [unsavedChangesTab, unsaved, busy, opened]);
	useEffect(() => {
		if (unsavedChangesTab === undefined) return;
		return () => UnsavedChangesCommands.clearUnsavedChanges(unsavedChangesTab);
	}, [unsavedChangesTab]);

	return (
		<section className={styles.section} data-flx="solocrew.create-agent-form.edit-agent-form.section">
			{/* Held while a save runs: it may wait behind a start, and only this form can say it was refused. */}
			{onBack !== undefined && (
				<div className={styles.actions} data-flx="solocrew.create-agent-form.edit-agent-form.actions">
					<Button
						variant="secondary"
						small
						disabled={busy}
						onClick={onBack}
						data-flx="solocrew.create-agent-form.edit-agent-form.button.back"
					>
						{i18n._(BACK_DESCRIPTOR)}
					</Button>
				</div>
			)}
			<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description">
				<strong data-flx="solocrew.create-agent-form.edit-agent-form.strong">{i18n._(M.DEVICE_DESCRIPTOR)}</strong>{' '}
				<span data-flx="solocrew.create-agent-form.edit-agent-form.span">
					{deviceLabel(i18n, devices, opened.device)}
				</span>
			</p>
			<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description--2">
				<strong data-flx="solocrew.create-agent-form.edit-agent-form.strong--2">
					{i18n._(M.COMMUNITY_DESCRIPTOR)}
				</strong>{' '}
				<span data-flx="solocrew.create-agent-form.edit-agent-form.span--2">{crew?.name ?? opened.guildId}</span>
			</p>
			<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description--3">
				{i18n._(M.AGENT_COMMUNITY_FIXED_DESCRIPTOR, {name: opened.name})}
			</p>
			<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description--4">
				<strong data-flx="solocrew.create-agent-form.edit-agent-form.strong--3">
					{i18n._(M.AGENT_NAME_DESCRIPTOR)}
				</strong>{' '}
				<span data-flx="solocrew.create-agent-form.edit-agent-form.span--3">{opened.name}</span>
			</p>
			<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description--5">
				{i18n._(M.AGENT_NAME_FIXED_DESCRIPTOR)}
			</p>
			{nameProblems?.nickname != null && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.edit-agent-form.nickname-problem">
					{i18n._(M.NICKNAME_FAILED_DESCRIPTOR, {name: opened.name, reason: nameProblems.nickname})}
				</p>
			)}
			<Input
				label={i18n._(USERNAME_DESCRIPTOR)}
				value={username}
				maxLength={32}
				disabled={bot === null || busy}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTypedUsername(event.target.value)}
				spellCheck={false}
				autoCapitalize="none"
				autoCorrect="off"
				autoComplete="off"
				aria-invalid={usernameProblem !== null}
				aria-describedby={usernameProblem === null ? undefined : usernameProblemId}
				data-flx="solocrew.create-agent-form.edit-agent-form.input.set-username"
			/>
			<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.username-description">
				{i18n._(M.USERNAME_DESCRIPTION_DESCRIPTOR)}
			</p>
			{botFailed !== null && bot === null && (
				<div className={styles.row} data-flx="solocrew.create-agent-form.edit-agent-form.username-read-failed">
					<p className={styles.problem} data-flx="solocrew.create-agent-form.edit-agent-form.username-read-problem">
						{i18n._(M.BOT_NAMES_READ_FAILED_DESCRIPTOR, {reason: botFailed})}
					</p>
					<Button
						variant="secondary"
						small
						onClick={() => setBotReads((current) => current + 1)}
						data-flx="solocrew.create-agent-form.edit-agent-form.button.read-username-again"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{usernameProblem !== null && (
				<p
					id={usernameProblemId}
					className={styles.problem}
					data-flx="solocrew.create-agent-form.edit-agent-form.username-problem"
				>
					{usernameProblem}
				</p>
			)}
			<AgentSettingsFields
				desktop={desktop}
				name={opened.name}
				settings={settings}
				setSettings={setSettings}
				offeredModes={offeredModes}
				chatModeNote={
					// Hidden while a save runs: the move renames the old channel before it ends, and the note would
					// then name the forum after the -old name.
					moving && !busy ? (
						<>
							<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description--7">
								{i18n._(M.MOVE_TO_FORUM_NOTE_DESCRIPTOR, {
									channel: channelName,
									crew: crew?.name ?? opened.guildId ?? '',
									name: opened.name,
									oldName: oldChannelName(channelName),
								})}
							</p>
							{/* An old channel the app doesn't know may be a private one. */}
							{(oldChannel === undefined || hasOwnAudience(oldChannel, opened.botId)) && (
								<p className={styles.problem} data-flx="solocrew.create-agent-form.edit-agent-form.problem--3">
									{i18n._(M.MOVE_TO_FORUM_AUDIENCE_DESCRIPTOR, {crew: crew?.name ?? opened.guildId ?? ''})}
								</p>
							)}
						</>
					) : null
				}
				state={state}
				stateFailed={stateFailed}
				onRetryState={retryState}
				onState={setState}
				device={agentDevice(i18n, devices, opened.device)}
				claudeConfigs={claudeConfigs}
				claudeConfig={claudeConfig}
				check={check}
				openAb={openAb}
				folderList={folderList}
				valid={valid}
				folderProblem={folderProblem}
				onFolderCheck={onFolderCheck}
				disabled={busy}
				hidePermissionChoice={hidePermissionChoice}
				data-flx="solocrew.create-agent-form.edit-agent-form.agent-settings-fields"
			/>
			{refused !== null && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.edit-agent-form.problem">
					{i18n._(M.SAVE_AGENT_FAILED_DESCRIPTOR, {name: opened.name, reason: refused})}
				</p>
			)}
			{converting && (
				<p className={styles.description} data-flx="solocrew.create-agent-form.edit-agent-form.description--6">
					{i18n._(M.MOVING_TO_FORUM_DESCRIPTOR, {name: opened.name})}
				</p>
			)}
			{moving && moveError !== null && (
				<p className={styles.problem} data-flx="solocrew.create-agent-form.edit-agent-form.problem--2">
					{i18n._(M.MOVE_TO_FORUM_FAILED_DESCRIPTOR, {name: opened.name, reason: moveError})}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.create-agent-form.edit-agent-form.actions">
				{/* One move at a time, whichever agent's: another's would have this one refused. */}
				<Button
					submitting={busy}
					disabled={!ready || busy || (moving && forumConversion.running)}
					onClick={save}
					data-flx="solocrew.create-agent-form.edit-agent-form.button.save"
				>
					{i18n._(moving && moveError !== null ? TRY_AGAIN_DESCRIPTOR : SAVE_DESCRIPTOR)}
				</Button>
			</div>
		</section>
	);
});
