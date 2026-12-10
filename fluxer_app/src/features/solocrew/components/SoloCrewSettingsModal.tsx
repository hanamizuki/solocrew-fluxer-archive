// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's settings window on the Mac: the folder the agents work in, the Steward, set up
// here with the user's sign-in and run by the Mac app (SoloCrewContract), the Stewards on paired Macs
// and which Steward is resident, the agents made with Create an Agent, which shares the setup parts
// exported here and edits them on the Agents tab, the OpenClaw and Hermes agents SoloCrew was told about
// (ClaimedAgents), and the devices (Devices).

import {Routes} from '@app/app/Routes';
import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import * as Modal from '@app/features/app/components/dialogs/Modal';
import RuntimeConfig from '@app/features/app/state/RuntimeConfig';
import Authentication from '@app/features/auth/state/Authentication';
import Guilds from '@app/features/guild/state/Guilds';
import {
	CANCEL_DESCRIPTOR,
	CREATE_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {isIMEComposing} from '@app/features/messaging/utils/IMECompositionUtils';
import * as RouterUtils from '@app/features/navigation/utils/RouterUtils';
import {AccountScopedWork, type AccountScopedWorkTicket} from '@app/features/platform/state/AccountScopedWork';
import {AppStorageKey} from '@app/features/platform/state/AppStorageKeys';
import {http} from '@app/features/platform/transport/RestTransport';
import {makePersistent} from '@app/features/platform/utils/MobXPersistence';
// ponytail: CreateAgentForm, DeviceStewardForm and ClaimedAgents import this file's shared parts too, and
// DeviceStewardForm CreateAgentForm's. None uses another's exports before render (nothing at the top
// level of a module), so the cycles are safe; move the shared parts to a file of their own if that changes.
import {crewJoin} from '@app/features/solocrew/AgentClaims';
import {
	AddExistingAgents,
	ClaimedAgents,
	type CrewJoinTarget,
	JoinCrewPage,
	recordsSettled,
} from '@app/features/solocrew/components/ClaimedAgents';
import {Command} from '@app/features/solocrew/components/Command';
import {ConfigNameOffers, ConfigsPage, trackCreation} from '@app/features/solocrew/components/Configs';
import {
	AgentForm,
	isMine,
	keepingBotNames,
	UsernameField,
	useUsernameField,
} from '@app/features/solocrew/components/CreateAgentForm';
import {DeviceStewardForm} from '@app/features/solocrew/components/DeviceStewardForm';
import {
	DevicePasswordModal,
	DevicesPage,
	deviceFailureText,
	deviceLabel,
	outOfReachText,
	useDevices,
} from '@app/features/solocrew/components/Devices';
import {OPENAB_PROBLEMS, OpenAbNote} from '@app/features/solocrew/components/OpenAbFields';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {
	NotSyncedLine,
	SyncReadFailed,
	useWorkspaceSync,
	WorkspaceSyncStatus,
} from '@app/features/solocrew/components/WorkspaceGitHub';
import {
	type DeviceInstall,
	deviceInstalls,
	gitInstall,
	type InstallFailure,
	stillMissing,
} from '@app/features/solocrew/DeviceInstalls';
import {type DeviceFailure, deviceFailure} from '@app/features/solocrew/DeviceReach';
import {deviceStewardSetup, residentMark} from '@app/features/solocrew/DeviceStewardSetup';
import {forumConversion, oldChannelName} from '@app/features/solocrew/ForumConversion';
import {newBots} from '@app/features/solocrew/NewBots';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {
	type BotNameProblems,
	belongsElsewhere,
	canEdit,
	chosenClaudeConfig,
	errorReason,
	isSetUp,
	postWhile,
	removeWhile,
	type SpritePatch,
	type SpritePost,
	type SpritePut,
	type SpriteRemove,
	type SpriteSetupRequest,
	setUpSprite,
	spriteApiUrl,
	UsernameRefused,
} from '@app/features/solocrew/SpriteSetup';
import spriteSetup, {agentRestarts, agentSetup} from '@app/features/solocrew/SpriteSetupState';
import {type PermissionNote, permissionNotes, pollSequentially} from '@app/features/solocrew/SpriteStatus';
import {isConnected, offersConnecting, workspaceConnect} from '@app/features/solocrew/WorkspaceSync';
import {Button} from '@app/features/ui/button/Button';
import {Checkbox} from '@app/features/ui/checkbox/Checkbox';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {SegmentedTabs} from '@app/features/ui/segmented_tabs/SegmentedTabs';
import {usePopOwningModal} from '@app/features/ui/utils/ModalUtils';
import Users from '@app/features/user/state/Users';
import {
	isNewConfigName,
	type SoloCrewAgent,
	type SoloCrewCheck,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSteward,
	type SoloCrewDeviceTool,
	type SoloCrewOutOfReach,
	type SoloCrewProblem,
	type SoloCrewSprite,
	type SoloCrewSpriteState,
	type SoloCrewState,
	type SoloCrewStatus,
	type SoloCrewTool,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isOpenAbHarness} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import type {MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {clsx} from 'clsx';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

type SettingsTab = 'folder' | 'sprite' | 'agents' | 'configs' | 'devices';
const NEW_COMMUNITY = 'new';
const STATUS_POLL_MS = 5000;

// The agents and Stewards a try has yet to finish once their channel exists (newBots), and the usernames typed
// for their bots, kept in the app's storage outside any account's, so a restart or signing out still finishes
// them with that username; here, as the app's storage doesn't load outside the app, where the setup's own
// modules are tested. Written at once, not after the usual delay: a try marks one before the Mac app saves its
// new bot's token, or a channel it saves late. What a build before typedUsernames stored still loads: a field
// the stored value lacks stays at its default.
// ponytail: the write is queued, not awaited, a round trip before that token or channel is saved, so a crash
// in between loses the mark. A write that lands while signing out switches the app's storage is lost too: the
// storage refuses it and its reload takes the stored value back, and the try stops at its next request, which
// sends nothing. Keep the marks and usernames with the Mac app's record if that ever matters.
void makePersistent(newBots, AppStorageKey.SOLOCREW_BOTS_TO_ADD, ['botsToAdd', 'botsToFinish', 'typedUsernames'], {
	writeDelayMs: 0,
});

// Copied by the user, never run by the app.
const INSTALL_COMMANDS: Readonly<Record<SoloCrewTool, string>> = {
	tmux: 'brew install tmux',
	claude: 'curl -fsSL https://claude.ai/install.sh | bash',
};
// Claude Code's, tmux's and git's names, which stay as they are in every language.
const TOOL_NAMES: Readonly<Record<SoloCrewDeviceTool, string>> = {claude: 'Claude Code', tmux: 'tmux', git: 'git'};
const INSTALL_BUTTONS: Readonly<Record<DeviceInstall, MessageDescriptor>> = {
	claude: M.INSTALL_CLAUDE_ON_DEVICE_DESCRIPTOR,
	tmux: M.INSTALL_TMUX_ON_DEVICE_DESCRIPTOR,
	git: M.INSTALL_GIT_ON_DEVICE_DESCRIPTOR,
	homebrew: M.INSTALL_HOMEBREW_ON_DEVICE_DESCRIPTOR,
};
const INSTALL_CONFIRMS: Readonly<Record<SoloCrewDeviceTool, MessageDescriptor>> = {
	claude: M.INSTALL_CLAUDE_CONFIRM_DESCRIPTOR,
	tmux: M.INSTALL_TMUX_CONFIRM_DESCRIPTOR,
	git: M.INSTALL_GIT_CONFIRM_DESCRIPTOR,
};
/** Why installing Homebrew and tmux didn't; `error` when the Mac app couldn't run it. */
const HOMEBREW_PROBLEMS: Readonly<Record<InstallFailure['outcome'], MessageDescriptor>> = {
	'wrong-password': M.HOMEBREW_WRONG_PASSWORD_DESCRIPTOR,
	'not-admin': M.HOMEBREW_NOT_ADMIN_DESCRIPTOR,
	busy: M.HOMEBREW_BUSY_DESCRIPTOR,
	unreachable: M.HOMEBREW_INSTALL_ERROR_DESCRIPTOR,
	timeout: M.HOMEBREW_TIMEOUT_DESCRIPTOR,
	failed: M.HOMEBREW_FAILED_DESCRIPTOR,
	error: M.HOMEBREW_INSTALL_ERROR_DESCRIPTOR,
};

const STATE_LABELS: Readonly<Record<SoloCrewSpriteState, MessageDescriptor>> = {
	running: M.SPRITE_RUNNING_DESCRIPTOR,
	stopped: M.SPRITE_STOPPED_DESCRIPTOR,
	waiting: M.SPRITE_WAITING_DESCRIPTOR,
	starting: M.SPRITE_STARTING_DESCRIPTOR,
	failed: M.SPRITE_FAILED_DESCRIPTOR,
	unreachable: M.AGENT_UNREACHABLE_DESCRIPTOR,
};

type PermissionNoteTexts = Readonly<Record<PermissionNote, {text: MessageDescriptor; warning: boolean}>>;

const PERMISSION_NOTES: PermissionNoteTexts = {
	'still-without-asking': {text: M.STILL_WITHOUT_ASKING_DESCRIPTOR, warning: true},
	'restart-to-apply': {text: M.RESTART_TO_APPLY_DESCRIPTOR, warning: true},
	'asks-by-dm': {text: M.PERMISSION_REPLY_DESCRIPTOR, warning: false},
	'answer-in-window': {text: M.ANSWER_IN_WINDOW_DESCRIPTOR, warning: false},
};

/** The Steward's notes, with the agent's name where they name the Steward. */
const AGENT_PERMISSION_NOTES: PermissionNoteTexts = {
	...PERMISSION_NOTES,
	'restart-to-apply': {text: M.AGENT_RESTART_TO_APPLY_DESCRIPTOR, warning: true},
	'answer-in-window': {text: M.AGENT_ANSWER_IN_WINDOW_DESCRIPTOR, warning: false},
};

const PROBLEMS: Readonly<Record<SoloCrewProblem, MessageDescriptor>> = {
	'not-set-up': M.PROBLEM_NOT_SET_UP_DESCRIPTOR,
	'missing-tools': M.PROBLEM_MISSING_TOOLS_DESCRIPTOR,
	'not-logged-in': M.PROBLEM_NOT_SIGNED_IN_DESCRIPTOR,
	'bun-install-failed': M.PROBLEM_BUN_INSTALL_DESCRIPTOR,
	'plugin-install-failed': M.PROBLEM_PLUGIN_INSTALL_DESCRIPTOR,
	'plugin-incompatible': M.PROBLEM_PLUGIN_INCOMPATIBLE_DESCRIPTOR,
	'tmux-failed': M.PROBLEM_TMUX_DESCRIPTOR,
	'window-taken': M.PROBLEM_WINDOW_TAKEN_DESCRIPTOR,
	'start-error': M.PROBLEM_START_ERROR_DESCRIPTOR,
	'device-unreachable': M.PROBLEM_DEVICE_UNREACHABLE_DESCRIPTOR,
	// fork: an agent on a model provider's; their reason says what, until they get copy of their own.
	'provider-key-missing': M.PROBLEM_START_ERROR_DESCRIPTOR,
	'channels-blocked': M.PROBLEM_START_ERROR_DESCRIPTOR,
};

/** The Steward's problems, with the agent's name where they name the Steward. */
const AGENT_PROBLEMS: Readonly<Record<SoloCrewProblem, MessageDescriptor>> = {
	...PROBLEMS,
	'not-set-up': M.AGENT_PROBLEM_NOT_SET_UP_DESCRIPTOR,
	'not-logged-in': M.AGENT_PROBLEM_NOT_SIGNED_IN_DESCRIPTOR,
	'tmux-failed': M.AGENT_PROBLEM_TMUX_DESCRIPTOR,
	'window-taken': M.AGENT_PROBLEM_WINDOW_TAKEN_DESCRIPTOR,
	'start-error': M.AGENT_PROBLEM_START_ERROR_DESCRIPTOR,
	'provider-key-missing': M.AGENT_PROBLEM_START_ERROR_DESCRIPTOR,
	'channels-blocked': M.AGENT_PROBLEM_START_ERROR_DESCRIPTOR,
};

/**
 * An agent's problems, naming the Steward on a device where they name the agent's kind or its form, and
 * its own Mac where they name this one.
 */
const DEVICE_STEWARD_PROBLEMS: Readonly<Record<SoloCrewProblem, MessageDescriptor>> = {
	...AGENT_PROBLEMS,
	'not-set-up': M.DEVICE_STEWARD_PROBLEM_NOT_SET_UP_DESCRIPTOR,
	'missing-tools': M.DEVICE_STEWARD_PROBLEM_MISSING_TOOLS_DESCRIPTOR,
	'window-taken': M.DEVICE_STEWARD_PROBLEM_WINDOW_TAKEN_DESCRIPTOR,
};

/**
 * The account and server the Steward, an agent or a Steward on a device was set up for, or a claimed agent is
 * added to a crew for, as the user knows them.
 */
export function ownerAndServer(record: {
	readonly apiUrl?: string | null;
	readonly ownerName?: string | null;
	readonly ownerId?: string | null;
}): {
	owner: string;
	server: string;
} {
	let server = record.apiUrl ?? '?';
	try {
		server = new URL(server).host;
	} catch {}
	return {owner: record.ownerName ?? record.ownerId ?? '?', server};
}

/** The server this window is signed in to, in the form the Steward and agents record it. */
export function currentApiUrl(): string {
	return spriteApiUrl(RuntimeConfig.apiPublicEndpoint);
}

/** The account and server signed in now, as canEdit takes them. */
export function currentAccount(): {ownerId: string | null; apiUrl: string} {
	return {ownerId: Authentication.currentUserId, apiUrl: currentApiUrl()};
}

/**
 * Runs `work` with a post, a patch, a delete and a put bound to the account and server signed in now:
 * once either changes, or an account switch starts, they send nothing more. Does nothing while an
 * account switch is under way.
 */
export async function withSignedInPost(
	ownerId: string,
	work: (
		post: SpritePost,
		apiUrl: string,
		patch: SpritePatch,
		remove: SpriteRemove,
		put: SpritePut,
	) => Promise<unknown>,
): Promise<void> {
	const apiUrl = currentApiUrl();
	let ticket: AccountScopedWorkTicket;
	try {
		ticket = AccountScopedWork.begin();
	} catch {
		return; // An account switch is under way.
	}
	// Let go as soon as a switch starts, so the setup never holds one up; its next request stops.
	ticket.signal.addEventListener('abort', ticket.dispose, {once: true});
	const signedIn = () => !ticket.isStale && Authentication.currentUserId === ownerId && currentApiUrl() === apiUrl;
	// A refusal of blocked content is said on the page, as each setup and edit says why it stopped: the
	// generic modal would say it twice, a blocked username under its field included, and would also say
	// a setup failed that went on without a refused nickname.
	const post: SpritePost = async <T,>(path: string, body: Record<string, unknown>) =>
		(await http.post<T>(path, {body, suppressContentBlockedModal: true})).body;
	const patch: SpritePatch = async <T,>(path: string, body: Record<string, unknown>) =>
		(await http.patch<T>(path, {body, suppressContentBlockedModal: true})).body;
	const remove: SpriteRemove = async (path) => (await http.delete(path)).body;
	const put: SpritePut = async <T,>(path: string, body: Record<string, unknown>) =>
		(await http.put<T>(path, {body})).body;
	try {
		await work(
			postWhile(post, signedIn),
			apiUrl,
			postWhile(patch, signedIn),
			removeWhile(remove, signedIn),
			postWhile(put, signedIn),
		);
	} finally {
		ticket.dispose();
	}
}

/** Closes the dialog and goes to the Steward's or an agent's channel. */
export function openChannel(guildId: string, channelId: string): void {
	ModalCommands.pop();
	RouterUtils.transitionTo(Routes.guildChannel(guildId, channelId));
}

/** The "don't ask before each action" choice, with what it really means. */
export function SkipPermissionsChoice({
	checked,
	disabled,
	onChange,
}: {
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}) {
	const {i18n} = useLingui();
	return (
		<div className={styles.choice} data-flx="solocrew.solo-crew-settings-modal.skip-permissions-choice.choice">
			<Checkbox
				checked={checked}
				disabled={disabled}
				onChange={onChange}
				data-flx="solocrew.solo-crew-settings-modal.skip-permissions-choice.checkbox.change"
			>
				{i18n._(M.SKIP_PERMISSIONS_LABEL_DESCRIPTOR)}
			</Checkbox>
			<p
				className={styles.description}
				data-flx="solocrew.solo-crew-settings-modal.skip-permissions-choice.description"
			>
				{i18n._(M.SKIP_PERMISSIONS_DESCRIPTION_DESCRIPTOR)}
			</p>
		</div>
	);
}

/** A check belongs to the folder it checked, on the Mac it checked it on; one that failed says why. */
interface FolderCheck {
	readonly key: string;
	readonly result: SoloCrewCheck | null;
	readonly error: DeviceFailure | null;
}

/**
 * Checks the chosen Claude config, on this Mac or on the agent's device, whenever the choice or
 * `trigger` changes, and again on request. An agent's form passes the installs ended on its device
 * (DeviceInstalls), so one's end there checks the config shown then, whichever form started it; a
 * form that shows the device only later checks it as it opens.
 */
export function useClaudeConfigCheck(
	desktop: SoloCrewDesktopAPI,
	claudeConfig: string | null,
	device: SoloCrewDevice = THIS_MAC,
	trigger: unknown = null,
) {
	const [check, setCheck] = useState<FolderCheck | null>(null);
	const [checkingFolder, setCheckingFolder] = useState<string | null>(null);
	// Only the latest check counts, even of the same folder: an earlier one that answers last mustn't
	// replace its result.
	const latest = useRef(0);
	const runCheck = useCallback(
		async (folder: string) => {
			const run = ++latest.current;
			setCheckingFolder(folder);
			let result: FolderCheck;
			try {
				result = {key: `${device}\n${folder}`, result: await desktop.check(folder, device), error: null};
			} catch (error) {
				result = {key: `${device}\n${folder}`, result: null, error: deviceFailure(error)};
			}
			if (latest.current === run) {
				setCheck(result);
				setCheckingFolder(null);
			}
		},
		[desktop, device],
	);
	useEffect(() => {
		if (claudeConfig !== null) void runCheck(claudeConfig);
	}, [claudeConfig, runCheck, trigger]);
	// Only a finished check of the folder chosen right now, where the agent runs, counts.
	const current =
		checkingFolder === null && check !== null && check.key === `${device}\n${claudeConfig}` ? check : null;
	const checked = current?.result ?? null;
	const passed = checked !== null && checked.missing.length === 0 && checked.loggedIn === true;
	return {checked, checkingFolder, runCheck, passed, error: current?.error ?? null};
}

/** The Mac an agent runs on, when it isn't this one. */
export interface AgentDevice {
	readonly id: string;
	readonly name: string;
}

/**
 * Asks for the name of a Claude config to make on a device, or on this Mac, harness/claude/<name> in its
 * SoloCrew folder; a name the Mac app doesn't take is said as it is typed. Create hands it over and closes the
 * dialog at once, so it never offers a Cancel that wouldn't stop it: the field says what comes of it.
 */
export function NewDeviceConfigModal({
	device,
	onCreate,
	title,
	description,
}: {
	device: AgentDevice;
	onCreate: (name: string) => void;
	// fork: another platform's config (an agent through OpenAB's) says what it makes in its own title and description.
	title?: string;
	description?: string;
}) {
	const {i18n} = useLingui();
	const [typed, setTyped] = useState('');
	const field = useRef<HTMLInputElement>(null);
	// This dialog, not whatever is on top.
	const popSelf = usePopOwningModal();
	const name = typed.trim();
	const valid = isNewConfigName(name);
	const create = () => {
		if (!valid) return;
		// Cleared first: a second Return while the dialog slides out finds no name.
		setTyped('');
		popSelf();
		onCreate(name);
	};
	return (
		<Modal.Root
			size="small"
			centered
			initialFocusRef={field}
			data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.modal-root"
		>
			<Modal.Header
				title={
					title ??
					(device.id === THIS_MAC
						? i18n._(M.NEW_THIS_MAC_CONFIG_TITLE_DESCRIPTOR)
						: i18n._(M.NEW_DEVICE_CONFIG_TITLE_DESCRIPTOR, {device: device.name}))
				}
				data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.modal-header"
			/>
			<Modal.Content data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.modal-content">
				<Modal.ContentLayout data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.modal-content-layout">
					<Modal.Description data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.description">
						{description ??
							(device.id === THIS_MAC
								? i18n._(M.NEW_THIS_MAC_CONFIG_DESCRIPTION_DESCRIPTOR)
								: i18n._(M.NEW_DEVICE_CONFIG_DESCRIPTION_DESCRIPTOR, {device: device.name}))}
					</Modal.Description>
					<Input
						ref={field}
						label={i18n._(M.NEW_CONFIG_NAME_DESCRIPTOR)}
						error={name === '' || valid ? null : i18n._(M.NEW_CONFIG_NAME_RULE_DESCRIPTOR)}
						value={typed}
						autoComplete="off"
						spellCheck={false}
						onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTyped(event.target.value)}
						// Return creates it, unless it only ends an input method's composition.
						onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
							if (event.key === 'Enter' && !isIMEComposing(event)) create();
						}}
						data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.input.name"
					/>
				</Modal.ContentLayout>
			</Modal.Content>
			<Modal.Footer data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.footer">
				<Button
					variant="secondary"
					onClick={popSelf}
					data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.button.cancel"
				>
					{i18n._(CANCEL_DESCRIPTOR)}
				</Button>
				<Button
					disabled={!valid}
					onClick={create}
					data-flx="solocrew.solo-crew-settings-modal.new-device-config-modal.button.create"
				>
					{i18n._(CREATE_DESCRIPTOR)}
				</Button>
			</Modal.Footer>
		</Modal.Root>
	);
}

/**
 * What a device's installs say in the form: the one running there, and why the last one failed while
 * its tool is still missing, or no check says otherwise. Shown with the config's check, and on its own
 * while the device's configs can't be read, so a form opened during an install says so either way.
 */
export const DeviceInstallStatus = observer(function DeviceInstallStatus({
	device,
	checked,
	pending,
}: {
	device: AgentDevice;
	/** The latest finished check of the device, if any. */
	checked: SoloCrewCheck | null;
	/** Its check is under way, or yet to run: the failure waits for the result, as the check's own results do. */
	pending: boolean;
}) {
	const {i18n} = useLingui();
	const {running, failure} = deviceInstalls(device.id);
	return (
		<>
			{running !== null && (
				<p
					className={styles.description}
					role="status"
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.installing"
				>
					{running === 'homebrew'
						? i18n._(M.INSTALLING_HOMEBREW_ON_DEVICE_DESCRIPTOR, {device: device.name})
						: i18n._(M.INSTALLING_ON_DEVICE_DESCRIPTOR, {tool: TOOL_NAMES[running], device: device.name})}
				</p>
			)}
			{/* While the tool is still missing, or no check says otherwise (it failed, or the configs can't be read). */}
			{failure !== null && !pending && (checked === null || stillMissing(checked, failure.install)) && (
				<>
					<p
						className={styles.problem}
						role="alert"
						data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.install-failed"
					>
						{failure.install === 'homebrew'
							? i18n._(HOMEBREW_PROBLEMS[failure.outcome], {device: device.name, reason: failure.reason ?? ''})
							: i18n._(M.INSTALL_FAILED_DESCRIPTOR, {
									tool: TOOL_NAMES[failure.install],
									device: device.name,
									reason: failure.reason ?? '',
								})}
					</p>
					{/* With Homebrew's, the last lines it printed. */}
					{failure.install === 'homebrew' && failure.outcome === 'failed' && failure.reason !== null && (
						<pre
							className={styles.lastLines}
							data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.install-failed-lines"
						>
							{failure.reason}
						</pre>
					)}
				</>
			)}
		</>
	);
});

interface ClaudeConfigChoiceProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly state: SoloCrewState;
	readonly onState: (state: SoloCrewState) => void;
	/** The configs on offer, when not this Mac's own in `state`: a device's. */
	readonly configs?: ReadonlyArray<string>;
	/** The device the agent runs on, whose config this is; none for this Mac. */
	readonly device?: AgentDevice | null;
	readonly claudeConfig: string | null;
	readonly onPick: (folder: string) => void;
	/** Takes a device's configs, read again once a new one is made there. */
	readonly onConfigs?: (configs: ReadonlyArray<string>) => void;
	/** Told when a new config starts (1) and ends (-1) being made on the device: saving waits for it. */
	readonly onMaking?: (step: number) => void;
	readonly check: ReturnType<typeof useClaudeConfigCheck>;
	readonly disabled: boolean;
	/** Where the plugin is turned on. */
	readonly pluginNote: MessageDescriptor;
}

/**
 * The Claude configs on offer, then the names other Macs have that this one doesn't (ConfigNameOffers), each
 * made here when chosen, ways to add one (the folder picker on this Mac, and a new config there or on a
 * device), and what checking the chosen one found. On a device: that Mac's configs, the tools it lacks
 * installed there once the user confirms, and the command that signs a config in there from this Mac's
 * Terminal. Its installs there are kept outside the form (DeviceInstalls), which can close, or show another
 * device, while one runs.
 */
export const ClaudeConfigChoice = observer(function ClaudeConfigChoice({
	desktop,
	state,
	onState,
	configs = state.claudeConfigs,
	device = null,
	claudeConfig,
	onPick,
	onConfigs,
	onMaking,
	check: {checked, checkingFolder, runCheck, error},
	disabled,
	pluginNote,
}: ClaudeConfigChoiceProps) {
	const {i18n} = useLingui();
	// The install running on the device, whichever form started it; this Mac's, for the Steward, has none.
	const installing = deviceInstalls(device?.id ?? THIS_MAC).running;
	// The Mac a new config is made on, and what takes its configs read again: this Mac's come with the
	// window's state, the latest one, as making one takes a moment.
	// ponytail: the state of the latest render, not an update queued since; onState taking an updater would cover it.
	const target = device ?? {id: THIS_MAC, name: i18n._(M.THIS_MAC_DESCRIPTOR)};
	const latestState = useRef(state);
	latestState.current = state;
	const update =
		device === null
			? (made: ReadonlyArray<string>) => onState({...latestState.current, claudeConfigs: made})
			: onConfigs;
	// Whether this form is still open, for asking a password again after a wrong one, and for choosing a
	// config made on the device.
	const open = useRef(false);
	useEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);
	// Homebrew, then tmux, with the password the dialog asks for: it goes from there to the Mac app,
	// never into this form's state or the device's installs. A wrong one asks for it again while this
	// form is open; otherwise the form says so when it shows the device.
	const installHomebrew = (target: AgentDevice, retry = false) =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<DevicePasswordModal
					device={target}
					retry={retry}
					title={M.INSTALL_HOMEBREW_TITLE_DESCRIPTOR}
					description={M.HOMEBREW_PASSWORD_DESCRIPTOR}
					action={M.INSTALL_DESCRIPTOR}
					onSubmit={(password) => {
						void deviceInstalls(target.id)
							.installHomebrew(desktop, password)
							.then((outcome) => {
								if (outcome === 'wrong-password' && open.current) installHomebrew(target, true);
							});
					}}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.homebrew-password-modal"
				/>
			)),
		);
	const install = (target: AgentDevice, tool: SoloCrewDeviceTool) =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.INSTALL_CONFIRM_TITLE_DESCRIPTOR, {tool: TOOL_NAMES[tool], device: target.name})}
					description={i18n._(INSTALL_CONFIRMS[tool], {device: target.name})}
					primaryText={i18n._(M.INSTALL_DESCRIPTOR)}
					// Closes at once, as the install isn't waited for: it takes minutes, and this Mac says when it ends.
					onPrimary={() => {
						void deviceInstalls(target.id).install(desktop, tool);
					}}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.install.confirm-modal"
				/>
			)),
		);
	const addClaudeConfig = async () => {
		const next = await desktop.addClaudeConfig();
		onState(next);
		const added = next.claudeConfigs.find((folder) => !state.claudeConfigs.includes(folder));
		if (added !== undefined) onPick(added);
	};
	// The config last asked for on the device, said under the field: while it is made there, when one of
	// that name was there already (while it is the one chosen), or why it couldn't be made.
	const [asked, setAsked] = useState<{
		readonly state: 'making' | 'found' | 'failed';
		readonly text: string;
		readonly config?: string;
	} | null>(null);
	// Saving waits while it is made. Once made, it takes its place in the list read again and is chosen,
	// which checks it there; nothing comes of it in a form that has closed, or shows another device now.
	const makeConfig = async (target: AgentDevice, update: (configs: ReadonlyArray<string>) => void, name: string) => {
		const values = {name, device: target.name};
		setAsked({state: 'making', text: i18n._(M.NEW_CONFIG_MAKING_DESCRIPTOR, values)});
		onMaking?.(1);
		// Tracked for a Configs tab that opens meanwhile, which reads that Mac again once it is made.
		const made = await trackCreation(
			target.id,
			desktop
				.newDeviceConfig(target.id, name)
				.catch((error: unknown) => ({outcome: 'failed' as const, reason: errorReason(error)})),
		);
		onMaking?.(-1);
		if (!open.current) {
			// This Mac's configs are the window's, not the form's: the other forms list the new one.
			if (target.id === THIS_MAC && 'config' in made) void desktop.state().then(onState, () => undefined);
			return;
		}
		if (!('config' in made)) {
			const failed =
				made.outcome === 'unreachable' ? M.NEW_CONFIG_UNREACHABLE_DESCRIPTOR : M.NEW_CONFIG_FAILED_DESCRIPTOR;
			setAsked({state: 'failed', text: i18n._(failed, {...values, reason: made.reason})});
			return;
		}
		update(made.configs);
		onPick(made.config);
		// Chosen already, its check wouldn't run again, yet the folder there may be a new one.
		if (made.config === claudeConfig) void runCheck(made.config);
		const text = i18n._(M.NEW_CONFIG_EXISTS_DESCRIPTOR, values);
		setAsked(made.outcome === 'exists' ? {state: 'found', text, config: made.config} : null);
	};
	const newConfig = (target: AgentDevice, update: (configs: ReadonlyArray<string>) => void) =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<NewDeviceConfigModal
					device={target}
					onCreate={(name) => void makeConfig(target, update, name)}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.new-device-config-modal"
				/>
			)),
		);
	const gitBy = gitInstall(checked);
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.heading">
				{i18n._(M.CLAUDE_CONFIG_DESCRIPTOR)}
			</h3>
			{device !== null && (
				<p
					className={styles.description}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.device-config"
				>
					{i18n._(M.DEVICE_CONFIG_DESCRIPTION_DESCRIPTOR, {device: device.name})}
				</p>
			)}
			{configs.length === 0 ? (
				<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.description">
					{i18n._(M.NO_CLAUDE_CONFIG_DESCRIPTOR)}
				</p>
			) : (
				<RadioGroup
					aria-label={i18n._(M.CLAUDE_CONFIG_DESCRIPTOR)}
					options={configs.map((folder) => ({value: folder, name: folder}))}
					value={claudeConfig}
					onChange={onPick}
					// Held while a config is made on the device, which is then chosen: no choice made meanwhile is lost.
					disabled={disabled || asked?.state === 'making'}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.radio-group.pick"
				/>
			)}
			{/* The names other Macs have, each a button that makes it here: not choices, which arrow keys pass through. */}
			{update !== undefined && (
				<ConfigNameOffers
					desktop={desktop}
					state={state}
					configs={configs}
					device={target}
					disabled={disabled || asked?.state === 'making'}
					onMake={(name) => void makeConfig(target, update, name)}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.config-name-offers"
				/>
			)}
			<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.actions">
				{/* The folder picker shows this Mac's folders only. It waits while a config is made here: one made while it
				    is open would be the new folder it finds, in place of the one chosen. */}
				{device === null && (
					<Button
						variant="secondary"
						small
						disabled={disabled || asked?.state === 'making'}
						onClick={addClaudeConfig}
						data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.button.add-claude-config"
					>
						{i18n._(M.ADD_CLAUDE_CONFIG_DESCRIPTOR)}
					</Button>
				)}
				{/* A folder of its own in that Mac's SoloCrew folder: on a device, one only its agents use. */}
				{update !== undefined && (
					<Button
						variant="secondary"
						small
						submitting={asked?.state === 'making'}
						disabled={disabled}
						onClick={() => newConfig(target, update)}
						data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.button.new-device-config"
					>
						{device === null
							? i18n._(M.NEW_THIS_MAC_CONFIG_DESCRIPTOR)
							: i18n._(M.NEW_DEVICE_CONFIG_DESCRIPTOR, {device: device.name})}
					</Button>
				)}
				{claudeConfig !== null && (
					<Button
						variant="secondary"
						small
						submitting={checkingFolder === claudeConfig}
						disabled={disabled}
						onClick={() => runCheck(claudeConfig)}
						data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.button.run-check"
					>
						{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
					</Button>
				)}
			</div>
			{asked !== null && (asked.state !== 'found' || asked.config === claudeConfig) && (
				<p
					className={asked.state === 'failed' ? styles.problem : styles.description}
					role={asked.state === 'failed' ? 'alert' : 'status'}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.new-device-config"
				>
					{asked.text}
				</p>
			)}
			{checked === null && claudeConfig !== null && checkingFolder !== null && (
				<p
					className={styles.description}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.description--2"
				>
					{i18n._(M.CHECKING_DESCRIPTOR)}
				</p>
			)}
			{checked === null && claudeConfig !== null && checkingFolder === null && error !== null && device !== null && (
				<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.check-failed">
					{deviceFailureText(i18n, device.name, error, M.DEVICE_CONFIG_CHECK_FAILED_DESCRIPTOR)}
				</p>
			)}
			{checked !== null && checked.missing.length > 0 && device === null && (
				<>
					<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.problem">
						{i18n._(M.MISSING_TOOLS_DESCRIPTOR, {tools: checked.missing.join(', ')})}
					</p>
					{checked.missing.map((tool) => (
						<Command
							key={tool}
							value={INSTALL_COMMANDS[tool]}
							data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.command"
						/>
					))}
				</>
			)}
			{checked !== null && checked.missing.length > 0 && device !== null && (
				<>
					<p
						className={styles.problem}
						data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.missing-on-device"
					>
						{i18n._(M.MISSING_TOOLS_ON_DEVICE_DESCRIPTOR, {device: device.name, tools: checked.missing.join(', ')})}
					</p>
					{/* tmux comes from Homebrew; without it, this Mac installs Homebrew there first. */}
					{checked.missing.includes('tmux') && checked.homebrew === false && (
						<p
							className={styles.description}
							data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.no-homebrew"
						>
							{i18n._(M.HOMEBREW_INSTALL_NOTE_DESCRIPTOR, {device: device.name})}
						</p>
					)}
					<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.install">
						{checked.missing.map((tool) => {
							const kind: DeviceInstall = tool === 'tmux' && checked.homebrew === false ? 'homebrew' : tool;
							return (
								<Button
									key={tool}
									variant="secondary"
									small
									submitting={installing === kind}
									disabled={disabled || (installing !== null && installing !== kind)}
									onClick={() => (kind === 'homebrew' ? installHomebrew(device) : install(device, tool))}
									data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.button.install"
								>
									{i18n._(INSTALL_BUTTONS[kind], {device: device.name})}
								</Button>
							);
						})}
					</div>
				</>
			)}
			{/* Said apart from the missing tools: nothing waits for git, which the device's SoloCrew folder needs. */}
			{checked?.git === false && device !== null && (
				<>
					<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.git-missing">
						{i18n._(M.GIT_MISSING_ON_DEVICE_DESCRIPTOR, {device: device.name})}
					</p>
					{checked.homebrew === false && (
						<p
							className={styles.description}
							data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.git-with-homebrew"
						>
							{i18n._(M.GIT_WITH_HOMEBREW_DESCRIPTOR, {device: device.name})}
						</p>
					)}
					{gitBy !== null && (
						<div
							className={styles.actions}
							data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.git-install"
						>
							<Button
								variant="secondary"
								small
								submitting={installing === gitBy}
								disabled={disabled || (installing !== null && installing !== gitBy)}
								onClick={() => (gitBy === 'homebrew' ? installHomebrew(device) : install(device, 'git'))}
								data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.button.install-git"
							>
								{i18n._(INSTALL_BUTTONS[gitBy], {device: device.name})}
							</Button>
						</div>
					)}
				</>
			)}
			{device !== null && (
				<DeviceInstallStatus
					device={device}
					checked={checked}
					pending={claudeConfig !== null && checked === null && error === null}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.device-install-status"
				/>
			)}
			{checked !== null && checked.loggedIn === false && (
				<>
					<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.problem--2">
						{device === null
							? i18n._(M.NOT_SIGNED_IN_DESCRIPTOR)
							: i18n._(M.DEVICE_NOT_SIGNED_IN_DESCRIPTOR, {device: device.name})}
					</p>
					<Command
						value={checked.loginCommand}
						data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.command--2"
					/>
				</>
			)}
			{checked?.pluginInstalled === false && checked.loggedIn === true && (
				<p
					className={styles.description}
					data-flx="solocrew.solo-crew-settings-modal.claude-config-choice.description--3"
				>
					{i18n._(pluginNote)}
				</p>
			)}
		</>
	);
});

interface PageProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly state: SoloCrewState;
	readonly onState: (state: SoloCrewState) => void;
}

const FolderPage = observer(({desktop, state, onState}: PageProps) => {
	const {i18n} = useLingui();
	// What Install git came to: Apple's installer opening, opened (it runs on its own), or why it couldn't.
	const [installer, setInstaller] = useState<'opening' | {readonly error: string | null} | null>(null);
	// Check again running, or failed: the git line still says what the last reading found.
	const [checking, setChecking] = useState<'running' | 'failed' | null>(null);
	const installGit = async () => {
		setInstaller('opening');
		try {
			await desktop.installGit();
			setInstaller({error: null});
		} catch (error) {
			setInstaller({error: errorReason(error)});
		}
	};
	// Reading the state starts the folder's history once git is there.
	const checkAgain = async () => {
		setChecking('running');
		try {
			onState(await desktop.state());
			setChecking(null);
		} catch {
			setChecking('failed');
		}
	};
	// fork: where the folder syncs to, and what its sync last did.
	const {sync, failed: syncFailed, reload} = useWorkspaceSync(desktop);
	const devices = useDevices(desktop);
	const changeFolder = async () => {
		onState(await desktop.chooseWorkspace());
		// Another folder's history isn't connected: what the last connect said was this one's.
		workspaceConnect.forget();
		reload();
	};
	const remote = sync?.remote ?? null;
	// Another folder has a history of its own, not connected: the one connected now is said first.
	const askToChange = () => {
		if (!isConnected(sync) || remote === null) return void changeFolder();
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.CHANGE_CONNECTED_TITLE_DESCRIPTOR)}
					description={i18n._(M.CHANGE_CONNECTED_DESCRIPTOR, {repository: remote.repository})}
					primaryText={i18n._(M.CHANGE_CONNECTED_CONFIRM_DESCRIPTOR)}
					onPrimary={() => void changeFolder()}
					data-flx="solocrew.solo-crew-settings-modal.ask-to-change.confirm-modal"
				/>
			)),
		);
	};
	const {git} = state;
	let gitLine = i18n._(M.FOLDER_GIT_REPOSITORY_DESCRIPTOR);
	if (git.state === 'missing') gitLine = i18n._(M.FOLDER_GIT_MISSING_DESCRIPTOR);
	else if (git.state === 'failed') gitLine = i18n._(M.FOLDER_GIT_FAILED_DESCRIPTOR, {reason: git.reason});
	return (
		<section className={styles.section} data-flx="solocrew.solo-crew-settings-modal.folder-page.section">
			<h3 className={styles.heading} data-flx="solocrew.solo-crew-settings-modal.folder-page.heading">
				{i18n._(M.FOLDER_HEADING_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.folder-page.description">
				{i18n._(M.FOLDER_DESCRIPTION_DESCRIPTOR)}
			</p>
			<div className={styles.row} data-flx="solocrew.solo-crew-settings-modal.folder-page.row">
				<code className={styles.path} data-flx="solocrew.solo-crew-settings-modal.folder-page.path">
					{state.workspace}
				</code>
				<Button
					variant="secondary"
					small
					// While a connect runs, the folder it connects stays; and whether the folder is connected, which
					// is said first, is known before.
					disabled={workspaceConnect.running || sync === null}
					onClick={askToChange}
					data-flx="solocrew.solo-crew-settings-modal.folder-page.button.state"
				>
					{i18n._(M.CHANGE_FOLDER_DESCRIPTOR)}
				</Button>
			</div>
			<p
				className={git.state === 'repository' ? styles.description : styles.problem}
				role="status"
				data-flx="solocrew.solo-crew-settings-modal.folder-page.git"
			>
				{gitLine}
			</p>
			{git.state === 'repository' &&
				(syncFailed ? (
					<SyncReadFailed onRetry={reload} data-flx="solocrew.solo-crew-settings-modal.folder-page.sync-read-failed" />
				) : (
					sync !== null && (
						<>
							<WorkspaceSyncStatus
								desktop={desktop}
								sync={sync}
								data-flx="solocrew.solo-crew-settings-modal.folder-page.workspace-sync-status"
							/>
							{offersConnecting(sync, devices) && (
								<NotSyncedLine
									desktop={desktop}
									sync={sync}
									data-flx="solocrew.solo-crew-settings-modal.folder-page.not-synced-line"
								/>
							)}
						</>
					)
				))}
			{git.state !== 'repository' && (
				<>
					{checking === 'failed' && (
						<p
							className={styles.problem}
							role="alert"
							data-flx="solocrew.solo-crew-settings-modal.folder-page.git-check-failed"
						>
							{i18n._(M.STATE_FAILED_DESCRIPTOR)}
						</p>
					)}
					{git.state === 'missing' && installer !== null && installer !== 'opening' && (
						<p
							className={installer.error === null ? styles.description : styles.problem}
							role={installer.error === null ? 'status' : 'alert'}
							data-flx="solocrew.solo-crew-settings-modal.folder-page.git-installer"
						>
							{installer.error === null
								? i18n._(M.GIT_INSTALLER_OPENED_DESCRIPTOR)
								: i18n._(M.GIT_INSTALLER_FAILED_DESCRIPTOR, {reason: installer.error})}
						</p>
					)}
					<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.folder-page.git-actions">
						{git.state === 'missing' && (
							<Button
								variant="secondary"
								small
								submitting={installer === 'opening'}
								onClick={installGit}
								data-flx="solocrew.solo-crew-settings-modal.folder-page.button.install-git"
							>
								{i18n._(M.INSTALL_GIT_DESCRIPTOR)}
							</Button>
						)}
						<Button
							variant="secondary"
							small
							submitting={checking === 'running'}
							onClick={checkAgain}
							data-flx="solocrew.solo-crew-settings-modal.folder-page.button.check-git"
						>
							{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
						</Button>
					</div>
				</>
			)}
		</section>
	);
});

/** What the status page can ask of the Steward or an agent. */
type BotActions = Pick<SoloCrewDesktopAPI, 'status' | 'start' | 'stop' | 'restart'>;

interface BotStatusProps {
	readonly record: SoloCrewSprite | SoloCrewAgent | SoloCrewDeviceSteward;
	readonly actions: BotActions;
	readonly problems: Readonly<Record<SoloCrewProblem, MessageDescriptor>>;
	readonly ownedElsewhere: MessageDescriptor;
	/** The notes under the permission choice, naming the Steward or the agent. */
	readonly permissionTexts: PermissionNoteTexts;
	/**
	 * Saves the "don't ask before each action" choice, after which `record` has it. Without it the
	 * page has no permission choice.
	 */
	readonly onSkipPermissions?: (skipPermissions: boolean) => Promise<void>;
	/** Opens the agent's edit; without it the page has no Edit. */
	readonly onEdit?: () => void;
	/** Something else to say about it, after its problems. */
	readonly notice?: React.ReactNode;
	/** Where it runs, said under its community. */
	readonly place?: React.ReactNode;
	/** Leaves out the button that opens its channel, for a page that is that channel's own settings. */
	readonly hideOpenChannel?: boolean;
	/** More at the end of its controls: a Steward's resident mark. */
	readonly extraActions?: React.ReactNode;
	/** The Mac it runs on, as the user knows it, which says why that Mac is out of reach; none on this Mac. */
	readonly deviceName?: string;
}

/** The Steward's, an agent's or a device Steward's status, problem, controls, channel, window and permission choice. */
const BotStatusView = observer((props: BotStatusProps) => {
	const {
		record,
		actions,
		problems,
		ownedElsewhere,
		permissionTexts,
		onSkipPermissions,
		onEdit,
		notice,
		place,
		hideOpenChannel,
		extraActions,
		deviceName,
	} = props;
	const {i18n} = useLingui();
	const [status, setStatus] = useState<SoloCrewStatus | null>(null);
	const [busy, setBusy] = useState(false);
	// Stop stays usable while a Start or Restart is under way: the Mac app runs it after them.
	const [stopping, setStopping] = useState(false);
	// Why the last Start, Stop, Restart or permission change was refused, such as an agent the Mac
	// app no longer has, or its device out of reach.
	const [refused, setRefused] = useState<DeviceFailure | null>(null);
	// The choice a save under way makes, shown until the save ends, as the Mac app may hold it behind
	// another start for a while. Start and Restart wait for it, so they start with what is shown, and
	// so does Edit, whose form would open on the choice before it.
	const [saving, setSaving] = useState<boolean | null>(null);
	const elsewhere = belongsElsewhere(record, Authentication.currentUserId, currentApiUrl());
	// A refusal because its device didn't answer goes once the next status comes, which says how the device is
	// now: still out of reach, its problem says why; back, there is nothing left to say.
	useEffect(
		() =>
			pollSequentially(
				actions.status,
				(next) => {
					setStatus(next);
					setRefused((current) => (current?.outOfReach != null ? null : current));
				},
				STATUS_POLL_MS,
			),
		[actions],
	);
	const run = async (action: () => Promise<SoloCrewStatus>, pending = setBusy) => {
		pending(true);
		setRefused(null);
		try {
			setStatus(await action());
		} catch (error) {
			setRefused(deviceFailure(error));
		} finally {
			pending(false);
		}
	};
	const changePermissions = async (skipPermissions: boolean) => {
		setSaving(skipPermissions);
		setRefused(null);
		try {
			await onSkipPermissions?.(skipPermissions);
		} catch (error) {
			setRefused(deviceFailure(error));
		} finally {
			setSaving(null);
		}
	};
	if (status === null) return <Spinner data-flx="solocrew.solo-crew-settings-modal.bot-status-view.spinner" />;
	const live = status.state === 'running' || status.state === 'waiting';
	const skipPermissions = saving ?? record.skipPermissions;
	// A start still under way, waiting its turn included, can be stopped; it has no window yet to
	// restart or attach to.
	const starting = status.state === 'starting';
	const {guildId, channelId} = record;
	// A setup that stopped part way is said before Start is tried, which would only say the same;
	// another account's isn't this one's to finish, nor is one still being created.
	const creating =
		'id' in record &&
		((agentSetup.setup.running && agentSetup.agentId === record.id) ||
			(deviceStewardSetup.setup.running && deviceStewardSetup.stewardId === record.id));
	const problem = status.problem ?? (isSetUp(record) || elsewhere || creating ? null : 'not-set-up');
	// Its form finishes a setup that stopped part way or is under way, not Start or Restart here: the Mac app
	// would run what is saved, such as a bot whose try has yet to give it its username (newBots). Stop stays.
	const unfinished = !isSetUp(record);
	const notes =
		onSkipPermissions === undefined
			? []
			: permissionNotes(skipPermissions, status.runningWithoutAsking)
					// Only a window with claude in it has requests to answer; without one, the command above
					// may open another window (an agent's opens just the session), or none.
					.filter((note) => note !== 'answer-in-window' || live);
	// Its device out of reach: why, in the window's own words, rather than ssh's.
	const outOfReach = (why: SoloCrewOutOfReach | null | undefined) =>
		why === null || why === undefined || deviceName === undefined ? null : outOfReachText(i18n, deviceName, why);
	// An edit saved while its window was open or on its way, which that window may not run with. Said
	// once: when the permission choice changed too, its own note already says to restart.
	const restartNote =
		'id' in record &&
		agentRestarts.ids.has(record.id) &&
		(live || starting) &&
		!notes.some((note) => note === 'restart-to-apply' || note === 'still-without-asking');
	return (
		<section className={styles.section} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.section">
			<div className={styles.row} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.row">
				<span
					className={clsx(styles.dot, styles[status.state])}
					data-flx="solocrew.solo-crew-settings-modal.bot-status-view.dot"
				/>
				<h3 className={styles.heading} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.heading">
					{record.name} · {i18n._(STATE_LABELS[status.state])}
				</h3>
			</div>
			{elsewhere ? (
				<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.description">
					{i18n._(ownedElsewhere, {...ownerAndServer(record), name: record.name})}
				</p>
			) : (
				guildId !== null && (
					<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.description--2">
						<strong data-flx="solocrew.solo-crew-settings-modal.bot-status-view.strong">
							{i18n._(M.COMMUNITY_DESCRIPTOR)}
						</strong>{' '}
						<span data-flx="solocrew.solo-crew-settings-modal.bot-status-view.span">
							{Guilds.getGuild(guildId)?.name ?? guildId}
						</span>
					</p>
				)
			)}
			{place}
			{problem !== null && (
				<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.problem">
					{outOfReach(status.outOfReach) ?? i18n._(problems[problem], {reason: status.reason ?? '', name: record.name})}
				</p>
			)}
			{refused !== null && (
				<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.problem">
					{outOfReach(refused.outOfReach) ?? refused.reason}
				</p>
			)}
			{status.loginCommand !== null && (
				<Command value={status.loginCommand} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.command" />
			)}
			{restartNote && (
				<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.problem">
					{i18n._(M.AGENT_RESTART_TO_APPLY_DESCRIPTOR, {name: record.name})}
				</p>
			)}
			{notice}
			<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.actions">
				{!live && !starting && !unfinished && (
					<Button
						small
						submitting={busy}
						disabled={stopping || saving !== null}
						onClick={() => run(actions.start)}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.button.run--3"
					>
						{i18n._(M.START_DESCRIPTOR)}
					</Button>
				)}
				{/* Also while a Start pressed here is under way, before a status says it is starting. */}
				{(live || starting || busy) && (
					<Button
						variant="secondary"
						small
						submitting={stopping}
						onClick={() => run(actions.stop, setStopping)}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.button.run"
					>
						{i18n._(M.STOP_DESCRIPTOR)}
					</Button>
				)}
				{/* While it starts, only when an edit asks for one: the Mac app runs it after that start. */}
				{(live || restartNote) && !unfinished && (
					<Button
						variant="secondary"
						small
						submitting={busy}
						disabled={stopping || saving !== null}
						onClick={() => run(actions.restart)}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.button.run--2"
					>
						{i18n._(M.RESTART_DESCRIPTOR)}
					</Button>
				)}
				{!hideOpenChannel && !elsewhere && guildId !== null && channelId !== null && (
					<Button
						variant="secondary"
						small
						onClick={() => openChannel(guildId, channelId)}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.button.open-channel"
					>
						{i18n._(M.OPEN_CHANNEL_DESCRIPTOR)}
					</Button>
				)}
				{onEdit !== undefined && (
					<Button
						variant="secondary"
						small
						disabled={saving !== null}
						onClick={onEdit}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.button.edit"
					>
						{i18n._(M.EDIT_AGENT_DESCRIPTOR)}
					</Button>
				)}
				{extraActions}
			</div>
			{status.lastLines !== null && status.lastLines !== '' && (
				<>
					<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.description--3">
						{i18n._(M.LAST_LINES_DESCRIPTOR)}
					</p>
					<pre className={styles.lastLines} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.last-lines">
						{status.lastLines}
					</pre>
				</>
			)}
			{/* Empty while starting: before the window exists, a command would open another one. */}
			{status.attachCommand !== '' && (
				<>
					<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.bot-status-view.description--4">
						{i18n._(M.ATTACH_DESCRIPTOR)}
					</p>
					<Command
						value={status.attachCommand}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.command--2"
					/>
				</>
			)}
			{onSkipPermissions !== undefined && (
				<>
					<SkipPermissionsChoice
						checked={skipPermissions}
						disabled={busy || stopping || saving !== null}
						onChange={changePermissions}
						data-flx="solocrew.solo-crew-settings-modal.bot-status-view.skip-permissions-choice.change-permissions"
					/>
					{notes.map((note) => (
						<p
							key={note}
							className={permissionTexts[note].warning ? styles.problem : styles.description}
							data-flx="solocrew.solo-crew-settings-modal.bot-status-view.problem"
						>
							{i18n._(permissionTexts[note].text, {name: record.name})}
						</p>
					))}
				</>
			)}
		</section>
	);
});

/** The Mac a Steward runs on, said under its crew: This Mac, a paired device's name, or a device removed since. */
function DeviceLine({device, devices}: {device: SoloCrewDevice; devices: ReadonlyArray<SoloCrewDeviceRecord> | null}) {
	const {i18n} = useLingui();
	return (
		<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.device-line.description">
			<strong data-flx="solocrew.solo-crew-settings-modal.device-line.label">{i18n._(M.DEVICE_DESCRIPTOR)}</strong>{' '}
			<span data-flx="solocrew.solo-crew-settings-modal.device-line.name">{deviceLabel(i18n, devices, device)}</span>
		</p>
	);
}

const SpriteStatusView = observer(
	({
		desktop,
		sprite,
		onState,
		extraActions,
	}: {
		desktop: SoloCrewDesktopAPI;
		sprite: SoloCrewSprite;
		onState: (state: SoloCrewState) => void;
		extraActions?: React.ReactNode;
	}) => (
		<BotStatusView
			record={sprite}
			actions={desktop}
			problems={PROBLEMS}
			ownedElsewhere={M.OWNED_ELSEWHERE_DESCRIPTOR}
			permissionTexts={PERMISSION_NOTES}
			onSkipPermissions={async (skipPermissions) => onState(await desktop.saveSprite({skipPermissions}))}
			place={
				<DeviceLine
					device={THIS_MAC}
					devices={null}
					data-flx="solocrew.solo-crew-settings-modal.sprite-status-view.device-line"
				/>
			}
			extraActions={extraActions}
			data-flx="solocrew.solo-crew-settings-modal.sprite-status-view.bot-status-view"
		/>
	),
);

/**
 * A Steward on a device's status page, on the Steward tab and when Add a Steward on another device has
 * made it: an agent's on the Agents tab, by the device Steward calls. Given `onSaved`, it also offers
 * its permission choice and hands `onSaved` the Steward as the Mac app saved it.
 */
export function DeviceStewardStatusView({
	desktop,
	steward,
	onSaved,
	extraActions,
}: {
	desktop: SoloCrewDesktopAPI;
	steward: SoloCrewDeviceSteward;
	onSaved?: (steward: SoloCrewDeviceSteward) => void;
	extraActions?: React.ReactNode;
}) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	// Polled by its status, which asks again whenever these change.
	const actions = useMemo<BotActions>(
		() => ({
			status: () => desktop.deviceStewardStatus(steward.id),
			start: () => desktop.startDeviceSteward(steward.id),
			stop: () => desktop.stopDeviceSteward(steward.id),
			restart: () => desktop.restartDeviceSteward(steward.id),
		}),
		[desktop, steward.id],
	);
	return (
		<BotStatusView
			record={steward}
			actions={actions}
			problems={DEVICE_STEWARD_PROBLEMS}
			ownedElsewhere={M.AGENT_OWNED_ELSEWHERE_DESCRIPTOR}
			permissionTexts={AGENT_PERMISSION_NOTES}
			onSkipPermissions={
				onSaved &&
				(async (skipPermissions) => onSaved(await desktop.saveDeviceSteward({id: steward.id, skipPermissions})))
			}
			place={
				<DeviceLine
					device={steward.device}
					devices={devices}
					data-flx="solocrew.solo-crew-settings-modal.device-steward-status-view.device-line"
				/>
			}
			extraActions={extraActions}
			deviceName={deviceLabel(i18n, devices, steward.device)}
			data-flx="solocrew.solo-crew-settings-modal.device-steward-status-view.bot-status-view"
		/>
	);
}

/**
 * An agent's status page, on the Agents tab and when Create an Agent has made it. Given `onSaved`, it
 * also offers the agent's permission choice, and hands `onSaved` the agent as the Mac app saved it;
 * given `onEdit`, an Edit button.
 */
export function AgentStatusView({
	desktop,
	agent,
	onSaved,
	onEdit,
	hideOpenChannel,
}: {
	desktop: SoloCrewDesktopAPI;
	agent: SoloCrewAgent;
	onSaved?: (agent: SoloCrewAgent) => void;
	onEdit?: () => void;
	hideOpenChannel?: boolean;
}) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const actions = useMemo<BotActions>(() => {
		// A window that starts now reads what is saved, and one seen down starts with it next time, so
		// neither needs the restart an edit asked for. A save while it starts asks again.
		const seen = (status: SoloCrewStatus) => {
			if (status.state === 'stopped' || status.state === 'failed') agentRestarts.done(agent.id);
			return status;
		};
		const fresh = (start: () => Promise<SoloCrewStatus>) => () => {
			agentRestarts.done(agent.id);
			return start().then(seen);
		};
		return {
			status: () => desktop.agentStatus(agent.id).then(seen),
			start: fresh(() => desktop.startAgent(agent.id)),
			stop: () => desktop.stopAgent(agent.id).then(seen),
			restart: fresh(() => desktop.restartAgent(agent.id)),
		};
	}, [desktop, agent.id]);
	return (
		<BotStatusView
			record={agent}
			actions={actions}
			// fork: an agent through OpenAB names its CLI, and never asks before acting, with no choice of it.
			problems={isOpenAbHarness(agent.harness) ? {...AGENT_PROBLEMS, ...OPENAB_PROBLEMS} : AGENT_PROBLEMS}
			ownedElsewhere={M.AGENT_OWNED_ELSEWHERE_DESCRIPTOR}
			permissionTexts={AGENT_PERMISSION_NOTES}
			onSkipPermissions={
				isOpenAbHarness(agent.harness)
					? undefined
					: onSaved && (async (skipPermissions) => onSaved(await desktop.saveAgent({id: agent.id, skipPermissions})))
			}
			onEdit={onEdit}
			hideOpenChannel={hideOpenChannel}
			deviceName={agent.device === THIS_MAC ? undefined : deviceLabel(i18n, devices, agent.device)}
			place={
				<DeviceLine
					device={agent.device}
					devices={devices}
					data-flx="solocrew.solo-crew-settings-modal.agent-status-view.device-line"
				/>
			}
			notice={
				<>
					{isOpenAbHarness(agent.harness) && (
						<OpenAbNote
							harness={agent.harness}
							data-flx="solocrew.solo-crew-settings-modal.agent-status-view.open-ab-note"
						/>
					)}
					<OldChannelNotice
						agent={agent}
						data-flx="solocrew.solo-crew-settings-modal.agent-status-view.old-channel-notice"
					/>
				</>
			}
			data-flx="solocrew.solo-crew-settings-modal.agent-status-view.bot-status-view"
		/>
	);
}

/**
 * The old channel the agent's move to a forum couldn't rename, or take its bot's overwrite off, for
 * its owner to try again.
 */
const OldChannelNotice = observer(({agent}: {agent: SoloCrewAgent}) => {
	const {i18n} = useLingui();
	const pending = forumConversion.pendingRename;
	const {ownerId} = agent;
	if (pending?.agentId !== agent.id || ownerId === null || !canEdit(agent, currentAccount())) return null;
	return (
		<div className={styles.row} data-flx="solocrew.solo-crew-settings-modal.old-channel-notice.row">
			<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.old-channel-notice.problem">
				{pending.renamed
					? i18n._(M.OLD_CHANNEL_OVERWRITE_FAILED_DESCRIPTOR, {name: agent.name, reason: pending.reason})
					: i18n._(M.OLD_CHANNEL_RENAME_FAILED_DESCRIPTOR, {
							name: agent.name,
							oldName: oldChannelName(pending.name),
							reason: pending.reason,
						})}
			</p>
			<Button
				variant="secondary"
				small
				submitting={forumConversion.renaming}
				onClick={() =>
					void withSignedInPost(ownerId, (_post, _apiUrl, patch, remove) => forumConversion.retryRename(patch, remove))
				}
				data-flx="solocrew.solo-crew-settings-modal.old-channel-notice.button.rename-again"
			>
				{i18n._(pending.renamed ? TRY_AGAIN_DESCRIPTOR : M.RENAME_AGAIN_DESCRIPTOR)}
			</Button>
		</div>
	);
});

interface AgentsPageProps extends PageProps {
	/** Puts an agent as the Mac app saved it into the window's state. */
	readonly onAgent: (agent: SoloCrewAgent) => void;
}

/**
 * The Agents tab: the agents made with Create an Agent, then the OpenClaw and Hermes agents SoloCrew was
 * told about (ClaimedAgents), and Add existing agents. An agent's edit, Add existing agents' page or a
 * claimed agent's Add to a community page takes the tab's place.
 */
const AgentsPage = observer(({desktop, state, onState, onAgent}: AgentsPageProps) => {
	const {i18n} = useLingui();
	// The agent whose edit takes the tab's place, while it may still be edited, and its form's opening:
	// a save the server didn't take the bot's names for opens it anew on what was saved.
	const [editing, setEditing] = useState<string | null>(null);
	const [opening, setOpening] = useState(0);
	// Add existing agents' page, in the tab's place.
	const [claiming, setClaiming] = useState(false);
	// A claimed agent's Add to a community page, in the tab's place, while the agent is still claimed.
	const [joining, setJoining] = useState<CrewJoinTarget | null>(null);
	const joined = joining === null ? undefined : state.claimed.find((record) => record.id === joining.id);
	// What that save couldn't change, for the form opened anew; an edit opened from the list starts clean.
	const [handed, setHanded] = useState<BotNameProblems | null>(null);
	const account = currentAccount();
	const edited = state.agents.find((agent) => agent.id === editing);
	if (edited !== undefined && canEdit(edited, account)) {
		return (
			<AgentForm
				// A new form once its move to a forum gives it a new channel, which a form opened before can't show.
				key={`${edited.id}:${edited.channelId}:${opening}`}
				desktop={desktop}
				mode={{
					kind: 'edit',
					agent: edited,
					// Into the window's state, so the list shows what was saved, then back to it, unless
					// the window left this edit while the save ran. When the server didn't take the bot's
					// names, the form opens again on what was saved, saying why under their fields.
					onSaved: (saved, problems) => {
						onAgent(saved);
						setHanded(problems);
						if (problems !== null) setOpening((current) => current + 1);
						else setEditing((current) => (current === saved.id ? null : current));
					},
					problems: handed,
					// Known before a move, too: one whose restart fails ends without onSaved, while its forum
					// still opens the form anew.
					onNames: setHanded,
					onBack: () => setEditing(null),
				}}
				data-flx="solocrew.solo-crew-settings-modal.agents-page.agent-form"
			/>
		);
	}
	if (joining !== null && joined !== undefined) {
		return (
			<JoinCrewPage
				desktop={desktop}
				record={joined}
				target={joining}
				onBack={() => setJoining(null)}
				data-flx="solocrew.solo-crew-settings-modal.agents-page.join-crew-page"
			/>
		);
	}
	if (claiming) {
		return (
			<AddExistingAgents
				desktop={desktop}
				claimed={state.claimed}
				onState={onState}
				onDone={() => setClaiming(false)}
				data-flx="solocrew.solo-crew-settings-modal.agents-page.add-existing-agents"
			/>
		);
	}
	return (
		<>
			{state.agents.length === 0 && state.claimed.length === 0 && (
				<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.agents-page.description">
					{/* A server with one community hides the menu Create an Agent is in. */}
					{i18n._(RuntimeConfig.singleCommunityEnabled ? M.NO_AGENTS_YET_DESCRIPTOR : M.NO_AGENTS_DESCRIPTOR)}
				</p>
			)}
			{state.agents.map((agent) => (
				<AgentStatusView
					key={agent.id}
					desktop={desktop}
					agent={agent}
					// Once set up, as on the Steward's page: an unfinished agent's choice, one whose new bot isn't in
					// its crew yet included, is made when Create an Agent finishes it, whose try would save its own
					// over one made here.
					onSaved={isSetUp(agent) ? onAgent : undefined}
					// Only this account's set-up agents on this server: Create an Agent finishes an unfinished
					// one, and another account's isn't this one's to change.
					onEdit={
						canEdit(agent, account)
							? () => {
									setHanded(null);
									setEditing(agent.id);
								}
							: undefined
					}
					data-flx="solocrew.solo-crew-settings-modal.agents-page.agent-status-view"
				/>
			))}
			{state.claimed.length > 0 && (
				<ClaimedAgents
					desktop={desktop}
					claimed={state.claimed}
					onState={onState}
					onJoin={setJoining}
					data-flx="solocrew.solo-crew-settings-modal.agents-page.claimed-agents"
				/>
			)}
			<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.agents-page.actions">
				<Button
					small
					onClick={() => setClaiming(true)}
					data-flx="solocrew.solo-crew-settings-modal.agents-page.button.add-existing-agents"
				>
					{i18n._(M.ADD_EXISTING_AGENTS_DESCRIPTOR)}
				</Button>
			</div>
		</>
	);
});

interface SetupProps extends PageProps {
	/** The config the user picked, kept by the window so it outlasts a visit to the Folder tab. */
	readonly picked: string | null;
	readonly onPick: (folder: string) => void;
}

/**
 * What this Mac's Steward's last try asked for, so its setup opened again keeps a username typed there, as
 * Create an Agent's kept try does.
 */
// ponytail: a module variable, read as the setup draws; only a try sets it, and its start redraws the setup.
let keptSprite: SpriteSetupRequest | null = null;

const SpriteSetupView = observer(({desktop, state, onState, picked, onPick}: SetupProps) => {
	const {i18n} = useLingui();
	const claudeConfig = chosenClaudeConfig(picked, state);
	const check = useClaudeConfigCheck(desktop, claudeConfig);
	const ownerId = Authentication.currentUserId;
	const ownedCommunities = Guilds.getGuilds().filter((guild) => guild.ownerId === ownerId);
	const [community, setCommunity] = useState<string>(
		state.sprite?.guildCreated ? NEW_COMMUNITY : (state.sprite?.guildId ?? NEW_COMMUNITY),
	);
	const [communityName, setCommunityName] = useState('SoloCrew');
	const [name, setName] = useState(state.sprite?.name ?? 'Steward');
	// The last try's, and its refusal, only for the account and server it was for; the Steward recorded gives the
	// username typed for its bot before, as after a restart, while it isn't set up and is this account's.
	const username = useUsernameField(
		name.trim(),
		isMine(keptSprite) ? keptSprite : null,
		state.sprite,
		isMine(keptSprite) ? spriteSetup.failure : null,
	);
	const [skipPermissions, setSkipPermissions] = useState(state.sprite?.skipPermissions ?? false);
	const settingUp = spriteSetup.running;
	// A config being made on this Mac, which is then chosen: Create waits for it.
	const [making, setMaking] = useState(0);

	const ready =
		making === 0 &&
		claudeConfig !== null &&
		ownerId !== null &&
		check.passed &&
		name.trim() !== '' &&
		username.valid &&
		(community !== NEW_COMMUNITY || communityName.trim() !== '');

	const create = async () => {
		if (!ready || claudeConfig === null || ownerId === null) return;
		await withSignedInPost(ownerId, (post, apiUrl, patch, _remove, put) => {
			const request: SpriteSetupRequest = {
				claudeConfig,
				name: name.trim(),
				username: username.username,
				usernameTyped: username.typed,
				ownerId,
				ownerName: Users.getCurrentUser()?.tag ?? ownerId,
				apiUrl,
				community:
					community === NEW_COMMUNITY
						? {kind: 'new', name: communityName.trim()}
						: {kind: 'existing', guildId: community},
				skipPermissions,
			};
			keptSprite = request;
			return spriteSetup.run(
				(unsaved) => setUpSprite(post, keepingBotNames(patch), put, desktop, request, {unsaved}),
				() => desktop.start(),
			);
		});
	};

	// Only the account that made the bot, on its server, may finish the setup.
	if (state.sprite !== null && belongsElsewhere(state.sprite, ownerId, currentApiUrl())) {
		return (
			<section className={styles.section} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.section">
				<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.problem">
					{i18n._(M.SET_UP_ELSEWHERE_DESCRIPTOR, ownerAndServer(state.sprite))}
				</p>
			</section>
		);
	}

	return (
		<section className={styles.section} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.section--2">
			<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.description">
				{i18n._(M.SPRITE_INTRO_DESCRIPTOR)}
			</p>

			<ClaudeConfigChoice
				desktop={desktop}
				state={state}
				onState={onState}
				claudeConfig={claudeConfig}
				onPick={onPick}
				onMaking={(step) => setMaking((current) => current + step)}
				check={check}
				disabled={settingUp}
				pluginNote={M.PLUGIN_WILL_INSTALL_DESCRIPTOR}
				data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.claude-config-choice"
			/>

			<h3 className={styles.heading} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.heading">
				{i18n._(M.COMMUNITY_DESCRIPTOR)}
			</h3>
			<RadioGroup
				options={[
					{value: NEW_COMMUNITY, name: i18n._(M.NEW_COMMUNITY_DESCRIPTOR)},
					...ownedCommunities.map((guild) => ({value: guild.id, name: guild.name})),
				]}
				value={community}
				onChange={setCommunity}
				disabled={settingUp}
				data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.radio-group.set-community"
			/>
			{community === NEW_COMMUNITY && (
				<Input
					label={i18n._(M.COMMUNITY_NAME_DESCRIPTOR)}
					value={communityName}
					maxLength={100}
					disabled={settingUp}
					onChange={(event: React.ChangeEvent<HTMLInputElement>) => setCommunityName(event.target.value)}
					data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.input.set-community-name"
				/>
			)}
			<Input
				label={i18n._(M.SPRITE_NAME_DESCRIPTOR)}
				value={name}
				maxLength={80}
				disabled={settingUp}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
				data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.input.set-name"
			/>
			{/* Open to change after a try made the bot: Try again gives it what the field shows. */}
			<UsernameField
				field={username}
				description={M.STEWARD_USERNAME_DESCRIPTION_DESCRIPTOR}
				disabled={settingUp}
				data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.username-field"
			/>
			<SkipPermissionsChoice
				checked={skipPermissions}
				disabled={settingUp}
				onChange={setSkipPermissions}
				data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.skip-permissions-choice.set-skip-permissions"
			/>

			{settingUp && (
				<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.description--2">
					{i18n._(M.SETTING_UP_DESCRIPTOR)}
				</p>
			)}
			{/* A username the server refused is said under its field instead, as in Create an Agent, and only to its account. */}
			{spriteSetup.error !== null && !settingUp && !(spriteSetup.failure instanceof UsernameRefused) && (
				<p className={styles.problem} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.problem--2">
					{i18n._(M.SETUP_FAILED_DESCRIPTOR, {error: spriteSetup.error})}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.actions">
				<Button
					disabled={!ready || settingUp}
					submitting={settingUp}
					onClick={create}
					data-flx="solocrew.solo-crew-settings-modal.sprite-setup-view.button.create"
				>
					{i18n._(spriteSetup.error === null ? CREATE_DESCRIPTOR : TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		</section>
	);
});

interface StewardsPageProps extends SetupProps {
	/** Puts a Steward on a device as the Mac app saved it into the window's state. */
	readonly onSteward: (steward: SoloCrewDeviceSteward) => void;
	/** The Steward whose resident mark is being saved, as setResident names it, or null. */
	readonly marking: string | null;
	/** Why the Mac app refused the last move of the mark, naming the Steward it was for. */
	readonly residentRefused: {readonly name: string; readonly reason: string} | null;
	readonly onMakeResident: (key: string, name: string) => void;
}

/**
 * The Steward tab: this Mac's Steward, set up and then its status as before, each Steward on a device
 * with its status, the resident mark on each that is set up and on the resident one, and Add a Steward on
 * another device, whose form takes the tab's place.
 */
const StewardsPage = observer((props: StewardsPageProps) => {
	const {desktop, state, onState, onSteward, picked, onPick, marking, residentRefused, onMakeResident} = props;
	const {i18n} = useLingui();
	// Opened on the form while this account's Steward is being added, as after a visit to another tab.
	const [adding, setAdding] = useState(() => deviceStewardSetup.setup.running && isMine(deviceStewardSetup.request));
	if (adding) {
		return (
			<DeviceStewardForm
				// Another account or server gets a form of its own.
				key={`${Authentication.currentUserId}:${currentApiUrl()}`}
				desktop={desktop}
				state={state}
				onState={onState}
				onBack={() => setAdding(false)}
				data-flx="solocrew.solo-crew-settings-modal.stewards-page.device-steward-form"
			/>
		);
	}
	const residentControl = (record: SoloCrewSprite | SoloCrewDeviceSteward, key: string) => {
		const mark = residentMark(record, key, state.resident);
		if (mark === 'resident') {
			return (
				<span className={styles.mark} data-flx="solocrew.solo-crew-settings-modal.stewards-page.resident">
					{i18n._(M.RESIDENT_DESCRIPTOR)}
				</span>
			);
		}
		if (mark === null) return null;
		return (
			<Button
				variant="secondary"
				small
				submitting={marking === key}
				disabled={marking !== null}
				onClick={() => onMakeResident(key, record.name)}
				data-flx="solocrew.solo-crew-settings-modal.stewards-page.button.make-resident"
			>
				{i18n._(M.MAKE_RESIDENT_DESCRIPTOR)}
			</Button>
		);
	};
	// This Mac's Steward's status once it is set up, as before; its setup until then, also while its new bot
	// is yet to join its crew and take its username, where Create does that.
	const sprite = isSetUp(state.sprite) && !spriteSetup.running ? state.sprite : null;
	// The line about the mark goes with the marks: shown once any Steward has one, as this Mac's always
	// does once its status is shown, which is only when it is set up, and above its setup while resident.
	const marked =
		sprite !== null ||
		state.resident === THIS_MAC ||
		state.stewards.some((steward) => residentMark(steward, steward.id, state.resident) !== null);
	return (
		<>
			{sprite !== null ? (
				<SpriteStatusView
					desktop={desktop}
					sprite={sprite}
					onState={onState}
					extraActions={residentControl(sprite, THIS_MAC)}
					data-flx="solocrew.solo-crew-settings-modal.stewards-page.sprite-status-view"
				/>
			) : (
				<>
					{/* The resident one keeps its mark while it isn't set up, or is being set up again; in a
					    paragraph, so the tab's flex column doesn't center it. */}
					{state.resident === THIS_MAC && (
						<p
							className={styles.description}
							data-flx="solocrew.solo-crew-settings-modal.stewards-page.sprite-resident"
						>
							<span
								className={styles.mark}
								data-flx="solocrew.solo-crew-settings-modal.stewards-page.sprite-resident-mark"
							>
								{i18n._(M.RESIDENT_DESCRIPTOR)}
							</span>
						</p>
					)}
					<SpriteSetupView
						desktop={desktop}
						state={state}
						onState={onState}
						picked={picked}
						onPick={onPick}
						data-flx="solocrew.solo-crew-settings-modal.stewards-page.sprite-setup-view"
					/>
				</>
			)}
			{state.stewards.map((steward) => (
				<DeviceStewardStatusView
					key={steward.id}
					desktop={desktop}
					steward={steward}
					// Once set up, as an agent's: an unfinished one's choice, one whose new bot isn't in its crew yet
					// included, is made when its form finishes it, which would save the form's over this one's.
					onSaved={isSetUp(steward) ? onSteward : undefined}
					extraActions={residentControl(steward, steward.id)}
					data-flx="solocrew.solo-crew-settings-modal.stewards-page.device-steward-status-view"
				/>
			))}
			{marked && (
				<p className={styles.description} data-flx="solocrew.solo-crew-settings-modal.stewards-page.resident-note">
					{i18n._(M.RESIDENT_DESCRIPTION_DESCRIPTOR)}
				</p>
			)}
			{residentRefused !== null && (
				<p
					className={styles.problem}
					role="alert"
					data-flx="solocrew.solo-crew-settings-modal.stewards-page.resident-refused"
				>
					{i18n._(M.RESIDENT_FAILED_DESCRIPTOR, residentRefused)}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.solo-crew-settings-modal.stewards-page.actions">
				<Button
					small
					onClick={() => setAdding(true)}
					data-flx="solocrew.solo-crew-settings-modal.stewards-page.button.add-device-steward"
				>
					{i18n._(M.ADD_DEVICE_STEWARD_DESCRIPTOR)}
				</Button>
			</div>
		</>
	);
});

export const SoloCrewSettingsModal = observer(({desktop}: {desktop: SoloCrewDesktopAPI}) => {
	const {i18n} = useLingui();
	const [tab, setTab] = useState<SettingsTab>('folder');
	const [state, setState] = useState<SoloCrewState | null>(null);
	// Into the latest state, not the one a save started from, so two saves that overlap both stay.
	const putAgent = (saved: SoloCrewAgent) =>
		setState(
			(current) =>
				current && {...current, agents: current.agents.map((agent) => (agent.id === saved.id ? saved : agent))},
		);
	const putSteward = (saved: SoloCrewDeviceSteward) =>
		setState(
			(current) =>
				current && {
					...current,
					stewards: current.stewards.map((steward) => (steward.id === saved.id ? saved : steward)),
				},
		);
	const [pickedConfig, setPickedConfig] = useState<string | null>(null);
	// The resident mark's move and its refusal live here, not on the Steward tab, which another tab
	// unmounts while the call may still wait in the Mac app's queue behind a start.
	const [marking, setMarking] = useState<string | null>(null);
	const [residentRefused, setResidentRefused] = useState<{name: string; reason: string} | null>(null);
	// One call moves the mark; every Make resident waits for it.
	const makeResident = async (key: string, name: string) => {
		setMarking(key);
		setResidentRefused(null);
		try {
			setState(await desktop.setResident(key));
		} catch (error) {
			setResidentRefused({name, reason: errorReason(error)});
		} finally {
			setMarking(null);
		}
	};
	const settingUp = spriteSetup.running;
	const creatingAgent = agentSetup.setup.running;
	const movingAgent = forumConversion.running;
	const addingSteward = deviceStewardSetup.setup.running;
	const joiningCrew = crewJoin.setup.running;
	// Read again whenever a setup, a move to a forum or adding a claimed agent to a community starts or
	// ends, even one started from an earlier window. A window opened while a claim or a removal from an
	// earlier one is under way reads the state once it has ended, as the Devices list reads the devices
	// after a removal: the Devices tab doesn't wait, and the other tabs show their spinner meanwhile.
	useEffect(() => {
		void recordsSettled()
			.then(() => desktop.state())
			.then(setState, () => undefined);
	}, [desktop, settingUp, creatingAgent, movingAgent, addingSteward, joiningCrew]);
	let page: React.ReactNode = <Spinner data-flx="solocrew.solo-crew-settings-modal.spinner" />;
	// The devices come from their own call, so their tab doesn't wait for the settings.
	if (tab === 'devices') {
		page = (
			<DevicesPage
				desktop={desktop}
				bots={state === null ? null : [...state.agents, ...state.stewards]}
				data-flx="solocrew.solo-crew-settings-modal.devices-page"
			/>
		);
	} else if (tab === 'configs') {
		// Every Mac's configs come from calls of their own too.
		page = (
			<ConfigsPage
				desktop={desktop}
				workspace={state?.workspace ?? null}
				onState={setState}
				data-flx="solocrew.solo-crew-settings-modal.configs-page"
			/>
		);
	} else if (state !== null && tab === 'folder') {
		page = (
			<FolderPage
				desktop={desktop}
				state={state}
				onState={setState}
				data-flx="solocrew.solo-crew-settings-modal.folder-page"
			/>
		);
	} else if (state !== null && tab === 'agents') {
		page = (
			<AgentsPage
				desktop={desktop}
				state={state}
				onState={setState}
				onAgent={putAgent}
				data-flx="solocrew.solo-crew-settings-modal.agents-page"
			/>
		);
	} else if (state !== null) {
		page = (
			<StewardsPage
				desktop={desktop}
				state={state}
				onState={setState}
				onSteward={putSteward}
				picked={pickedConfig}
				onPick={setPickedConfig}
				marking={marking}
				residentRefused={residentRefused}
				onMakeResident={(key, name) => void makeResident(key, name)}
				data-flx="solocrew.solo-crew-settings-modal.stewards-page"
			/>
		);
	}
	return (
		<Modal.Root size="medium" centered data-flx="solocrew.settings-modal.modal-root">
			<Modal.Header title={i18n._(M.SOLOCREW_SETTINGS_DESCRIPTOR)} data-flx="solocrew.settings-modal.modal-header" />
			<Modal.Content data-flx="solocrew.settings-modal.modal-content">
				<Modal.ContentLayout data-flx="solocrew.settings-modal.modal-content-layout">
					<SegmentedTabs<SettingsTab>
						tabs={[
							{id: 'folder', label: i18n._(M.FOLDER_TAB_DESCRIPTOR)},
							{id: 'sprite', label: i18n._(M.SPRITE_TAB_DESCRIPTOR)},
							{id: 'agents', label: i18n._(M.AGENTS_TAB_DESCRIPTOR)},
							{id: 'configs', label: i18n._(M.CONFIGS_TAB_DESCRIPTOR)},
							{id: 'devices', label: i18n._(M.DEVICES_TAB_DESCRIPTOR)},
						]}
						selectedTab={tab}
						onTabChange={setTab}
						ariaLabel={i18n._(M.SOLOCREW_SETTINGS_DESCRIPTOR)}
						data-flx="solocrew.solo-crew-settings-modal.segmented-tabs"
					/>
					{page}
				</Modal.ContentLayout>
			</Modal.Content>
		</Modal.Root>
	);
});
