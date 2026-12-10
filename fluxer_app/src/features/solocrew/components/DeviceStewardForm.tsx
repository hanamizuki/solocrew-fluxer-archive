// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Add a Steward on another device, on the Steward tab of SoloCrew settings. On one page, as Create
// an Agent is, it asks for the paired device, the crew, the name, its bot's username, the device's Claude
// config and the permission choice, with that form's own fields, then sets the Steward up with the user's
// sign-in and has the Mac app start it there (DeviceStewardSetup). The setup lives outside the form, so going back,
// or closing the window, doesn't stop it, and the form opened again shows it.

import Authentication from '@app/features/auth/state/Authentication';
import Guilds from '@app/features/guild/state/Guilds';
import {
	BACK_DESCRIPTOR,
	CREATE_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import Permission from '@app/features/permissions/state/Permission';
import {
	agentDevice,
	CrewChoice,
	claudeConfigOn,
	DeviceField,
	isMine,
	keepingBotNames,
	permissionNames,
	UsernameField,
	useClaudeConfigs,
	useUsernameField,
} from '@app/features/solocrew/components/CreateAgentForm';
import {deviceFailureText, deviceLabel, useDevices} from '@app/features/solocrew/components/Devices';
import {
	ClaudeConfigChoice,
	currentApiUrl,
	DeviceInstallStatus,
	DeviceStewardStatusView,
	SkipPermissionsChoice,
	useClaudeConfigCheck,
	withSignedInPost,
} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {deviceInstalls} from '@app/features/solocrew/DeviceInstalls';
import {deviceStewardSetup, stewardName} from '@app/features/solocrew/DeviceStewardSetup';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {canAddAgent, isAgentName, isChannelName, isNameTaken} from '@app/features/solocrew/SpriteSetup';
import {Button} from '@app/features/ui/button/Button';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import Users from '@app/features/user/state/Users';
import {GuildFeatures} from '@fluxer/constants/src/GuildConstants';
import {type SoloCrewDesktopAPI, type SoloCrewState, THIS_MAC} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useEffect, useId, useRef, useState} from 'react';

interface DeviceStewardFormProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** The settings window's state, which it reads again whenever a setup starts or ends. */
	readonly state: SoloCrewState;
	readonly onState: (state: SoloCrewState) => void;
	/** Back to the Steward tab's list. */
	readonly onBack: () => void;
}

export const DeviceStewardForm = observer(({desktop, state, onState, onBack}: DeviceStewardFormProps) => {
	const {i18n} = useLingui();
	// What this account's last try asked for, while it runs or after it failed, and the Steward it made;
	// another account's isn't shown, and would be refused.
	const kept = isMine(deviceStewardSetup.request) ? deviceStewardSetup.request : null;
	const created = isMine(deviceStewardSetup.created) ? deviceStewardSetup.created : null;
	// One Steward is added at a time, so the form waits for one still running, whoever started it.
	const creating = deviceStewardSetup.setup.running;
	const error = kept === null ? null : deviceStewardSetup.setup.error;
	// A made Steward is shown once, then the next visit starts afresh; only by the form that showed it.
	const showedCreated = useRef(false);
	if (created !== null) showedCreated.current = true;
	useEffect(
		() => () => {
			if (showedCreated.current) deviceStewardSetup.reset();
		},
		[],
	);

	const devices = useDevices(desktop);
	const ownerId = Authentication.currentUserId;
	const apiUrl = currentApiUrl();
	// ponytail: Create an Agent's check, whose Manage Nicknames only an agent's setup uses (a Steward's bot
	// gets no nickname, so the user needn't outrank it either); a crew lacking just that isn't offered.
	const crews = Guilds.getGuilds().filter((guild) => canAddAgent(Permission.getGuildPermissions(guild.id) ?? 0n));
	const [device, setDevice] = useState<string | null>(kept?.device ?? null);
	// This Mac's Steward's crew first, when the user may add a Steward's bot there.
	const [guildId, setGuildId] = useState<string | null>(() => {
		const own = state.sprite?.guildId ?? null;
		return kept?.guildId ?? (crews.some((guild) => guild.id === own) ? own : null);
	});
	// What the user typed or chose; null while the field shows its default. A kept try's name only when
	// typed there: a default one follows the device chosen, as the form showed it.
	const [typedName, setTypedName] = useState<string | null>(kept?.nameTyped ? kept.name : null);
	const [picked, setPicked] = useState<string | null>(kept?.claudeConfig ?? null);
	const [skipChoice, setSkipChoice] = useState<boolean | null>(kept?.skipPermissions ?? null);
	// The device each config being made is made on, once per config: Create waits for the chosen device's.
	const [making, setMaking] = useState<ReadonlyArray<string>>([]);

	const account = ownerId === null ? null : {ownerId, apiUrl};
	const {stewards} = state;
	const offered = account === null || devices === null ? null : deviceStewardSetup.offered(devices, stewards, account);
	// The Steward a try continues there: this account's whose setup didn't finish, or the last try's.
	const continued =
		account === null || device === null ? undefined : deviceStewardSetup.continued(stewards, {...account, device});
	// Once a try has made its bot, which is named after it, the name stays.
	const fixedName = continued?.applicationId == null ? null : continued.name;
	const suggested = continued?.name ?? (device === null ? '' : stewardName(deviceLabel(i18n, devices, device)));
	const shownName = fixedName ?? typedName ?? suggested;
	const trimmed = shownName.trim();
	// A Steward being finished whose channel exists stays in that channel's crew.
	const crewId = (continued?.channelId == null ? null : continued.guildId) ?? guildId;
	const crew = crewId === null ? undefined : Guilds.getGuild(crewId);
	// The Mac app's rules, and the server's for the channel named after it, unless that is made already.
	const usableName =
		isAgentName(trimmed) &&
		(continued?.channelId != null ||
			isChannelName(trimmed, crew?.features.has(GuildFeatures.TEXT_CHANNEL_FLEXIBLE_NAMES) ?? false));
	const others = [
		...state.agents,
		...stewards.filter((steward) => steward.id !== continued?.id),
		...(state.sprite === null ? [] : [state.sprite]),
	];
	const nameTaken = isNameTaken(trimmed, others);
	// What keeps the name from going ahead, said under it and linked to it.
	const nameProblemId = useId();
	let nameProblem: string | null = null;
	if (trimmed !== '' && !usableName) nameProblem = i18n._(M.AGENT_NAME_UNUSABLE_DESCRIPTOR);
	else if (usableName && nameTaken) nameProblem = i18n._(M.STEWARD_NAME_TAKEN_DESCRIPTOR);
	// A username the server refused is said under its field, which stays open to change for Try again.
	// The last try, its username and its refusal go with the device it was for; the Steward a try continues
	// on the device chosen gives the username typed for its bot before, as after a restart.
	const username = useUsernameField(
		trimmed,
		kept?.device === device ? kept : null,
		continued,
		error === null || kept?.device !== device ? null : deviceStewardSetup.setup.failure,
	);
	// The device's configs and their check. Until a device is chosen there is no config: hooks run for
	// this Mac then, without anything to check or show.
	const claudeConfigs = useClaudeConfigs(desktop, state, device ?? THIS_MAC);
	const claudeConfig =
		device === null
			? null
			: claudeConfigOn(device, picked ?? continued?.claudeConfig ?? null, state, claudeConfigs.configs);
	// An install's end on the device, whichever form started it, checks it again.
	const check = useClaudeConfigCheck(
		desktop,
		claudeConfig,
		device ?? THIS_MAC,
		deviceInstalls(device ?? THIS_MAC).ended,
	);
	const skipPermissions = skipChoice ?? continued?.skipPermissions ?? false;
	// Each field says under it what keeps Create from going ahead; Create waits for all of them.
	const valid = {
		device: device !== null && offered?.some((offer) => offer.id === device) === true,
		// The crew the setup uses, the channel's once it has one: every try adds the bot there again,
		// which the server refuses without these permissions.
		crew: crews.some((guild) => guild.id === crewId),
		name: trimmed !== '' && usableName && !nameTaken,
		username: username.valid,
		config: claudeConfig !== null && check.passed,
		create: ownerId !== null && device !== null && !making.includes(device),
	};
	const ready = Object.values(valid).every(Boolean);

	const create = async () => {
		if (!ready || device === null || claudeConfig === null || ownerId === null || crewId === null) return;
		await withSignedInPost(ownerId, (post, signedInApiUrl, patch, _remove, put) =>
			deviceStewardSetup.create(post, keepingBotNames(patch), put, desktop, {
				device,
				name: trimmed,
				nameTyped: typedName !== null,
				username: username.username,
				usernameTyped: username.typed,
				claudeConfig,
				guildId: crewId,
				ownerId,
				ownerName: Users.getCurrentUser()?.tag ?? ownerId,
				apiUrl: signedInApiUrl,
				skipPermissions,
			}),
		);
	};

	const back = (
		<div className={styles.actions} data-flx="solocrew.device-steward-form.actions">
			<Button
				variant="secondary"
				small
				disabled={creating}
				onClick={onBack}
				data-flx="solocrew.device-steward-form.button.back"
			>
				{i18n._(BACK_DESCRIPTOR)}
			</Button>
		</div>
	);

	if (created !== null) {
		// Its live status, so a start that failed says why and can be tried again.
		return (
			<section className={styles.section} data-flx="solocrew.device-steward-form.section">
				{back}
				<p className={styles.description} data-flx="solocrew.device-steward-form.created">
					{i18n._(M.AGENT_CREATED_DESCRIPTOR, {name: created.name})}
				</p>
				<DeviceStewardStatusView
					desktop={desktop}
					steward={created}
					data-flx="solocrew.device-steward-form.device-steward-status-view"
				/>
			</section>
		);
	}

	// The Mac the config fields read from, once one is chosen.
	const target = device === null ? null : agentDevice(i18n, devices, device);
	return (
		<section className={styles.section} data-flx="solocrew.device-steward-form.section--2">
			{back}
			<p className={styles.description} data-flx="solocrew.device-steward-form.intro">
				{i18n._(M.DEVICE_STEWARD_INTRO_DESCRIPTOR)}
			</p>

			<DeviceField
				desktop={desktop}
				devices={offered}
				value={device}
				// The configs, the permission choice and a typed username are that Mac's Steward's, so another
				// device starts them afresh.
				onChange={(next) => {
					setDevice(next);
					setPicked(null);
					setSkipChoice(null);
					username.setTyped(null);
				}}
				fixedFor={null}
				disabled={creating}
				withThisMac={false}
				description={M.DEVICE_STEWARD_DEVICE_DESCRIPTION_DESCRIPTOR}
				data-flx="solocrew.device-steward-form.device-field"
			/>
			{offered?.length === 0 && (
				<p className={styles.problem} data-flx="solocrew.device-steward-form.no-device">
					{i18n._(M.NO_DEVICE_FOR_STEWARD_DESCRIPTOR)}
				</p>
			)}

			{continued?.channelId == null && (
				<CrewChoice
					crews={crews}
					value={guildId}
					onChange={setGuildId}
					disabled={creating}
					description={M.STEWARD_COMMUNITY_DESCRIPTION_DESCRIPTOR}
					none={M.NO_STEWARD_COMMUNITIES_DESCRIPTOR}
					data-flx="solocrew.device-steward-form.crew-choice"
				/>
			)}
			{/* The crew the setup uses when the list doesn't show it: the channel's, or a picked one no longer allowed. */}
			{crewId !== null && (continued?.channelId != null || !valid.crew) && (
				<>
					<p className={styles.description} data-flx="solocrew.device-steward-form.crew">
						<strong data-flx="solocrew.device-steward-form.crew-label">{i18n._(M.COMMUNITY_DESCRIPTOR)}</strong>{' '}
						<span data-flx="solocrew.device-steward-form.crew-name">{crew?.name ?? crewId}</span>
					</p>
					<p
						className={valid.crew ? styles.description : styles.problem}
						data-flx="solocrew.device-steward-form.crew-fixed"
					>
						{valid.crew
							? i18n._(M.AGENT_COMMUNITY_FIXED_DESCRIPTOR, {name: trimmed})
							: i18n._(
									continued?.channelId == null
										? M.STEWARD_COMMUNITY_NOT_ALLOWED_DESCRIPTOR
										: M.STEWARD_CHANNEL_COMMUNITY_NOT_ALLOWED_DESCRIPTOR,
									{name: trimmed, permissions: permissionNames(i18n)},
								)}
					</p>
				</>
			)}

			<Input
				label={i18n._(M.SPRITE_NAME_DESCRIPTOR)}
				value={shownName}
				maxLength={80}
				disabled={fixedName !== null || creating}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTypedName(event.target.value)}
				aria-invalid={nameProblem !== null}
				aria-describedby={nameProblem === null ? undefined : nameProblemId}
				data-flx="solocrew.device-steward-form.input.name"
			/>
			<p className={styles.description} data-flx="solocrew.device-steward-form.name-description">
				{i18n._(fixedName === null ? M.DEVICE_STEWARD_NAME_DESCRIPTION_DESCRIPTOR : M.AGENT_NAME_FIXED_DESCRIPTOR)}
			</p>
			{nameProblem !== null && (
				<p id={nameProblemId} className={styles.problem} data-flx="solocrew.device-steward-form.name-problem">
					{nameProblem}
				</p>
			)}

			{/* Open to change after a try made the bot, unlike the name: Try again gives it what the field shows. */}
			<UsernameField
				field={username}
				description={M.STEWARD_USERNAME_DESCRIPTION_DESCRIPTOR}
				disabled={creating}
				data-flx="solocrew.device-steward-form.username-field"
			/>

			{target !== null && claudeConfigs.configs === null && claudeConfigs.error === null && (
				<Spinner data-flx="solocrew.device-steward-form.configs-spinner" />
			)}
			{target !== null && claudeConfigs.error !== null && (
				<div className={styles.row} data-flx="solocrew.device-steward-form.configs-failed">
					<p className={styles.problem} data-flx="solocrew.device-steward-form.configs-problem">
						{deviceFailureText(i18n, target.name, claudeConfigs.error, M.DEVICE_CONFIGS_FAILED_DESCRIPTOR)}
					</p>
					<Button
						variant="secondary"
						small
						onClick={claudeConfigs.retry}
						data-flx="solocrew.device-steward-form.button.configs-retry"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{/* An install on the device is said even while its configs can't be read, as the config's check isn't shown. */}
			{target !== null && claudeConfigs.configs === null && (
				<DeviceInstallStatus
					device={target}
					checked={null}
					// A check of the device is on its way unless its configs couldn't be read.
					pending={claudeConfigs.error === null}
					data-flx="solocrew.device-steward-form.device-install-status"
				/>
			)}
			{target !== null && claudeConfigs.configs !== null && (
				<ClaudeConfigChoice
					// Afresh for another device: a config made on the one before isn't chosen here.
					key={target.id}
					desktop={desktop}
					state={state}
					onState={onState}
					configs={claudeConfigs.configs}
					device={target}
					claudeConfig={claudeConfig}
					onPick={setPicked}
					onConfigs={claudeConfigs.update}
					// An entry for this device while each config is made there. The chooser calls the onMaking its make
					// started with, so a make that ends after another device is chosen takes off its own device's entry.
					onMaking={(step) =>
						setMaking((current) => {
							if (step > 0) return [...current, target.id];
							const at = current.indexOf(target.id);
							return current.filter((_, index) => index !== at);
						})
					}
					check={check}
					disabled={creating}
					pluginNote={M.PLUGIN_WILL_INSTALL_DESCRIPTOR}
					data-flx="solocrew.device-steward-form.claude-config-choice"
				/>
			)}

			<SkipPermissionsChoice
				checked={skipPermissions}
				disabled={creating}
				onChange={setSkipChoice}
				data-flx="solocrew.device-steward-form.skip-permissions-choice"
			/>

			{/* Next to Create, where a try is started and tried again. */}
			{creating && kept !== null && (
				<p className={styles.description} role="status" data-flx="solocrew.device-steward-form.creating">
					{i18n._(M.CREATING_AGENT_DESCRIPTOR, {name: kept.name})}
				</p>
			)}
			{/* A username the server refused is said under its field instead, as in Create an Agent. */}
			{error !== null && !creating && !username.refused && (
				<p className={styles.problem} role="alert" data-flx="solocrew.device-steward-form.failed">
					{i18n._(M.SETUP_FAILED_DESCRIPTOR, {error})}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.device-steward-form.actions--2">
				<Button
					submitting={creating}
					disabled={creating || !ready}
					onClick={() => void create()}
					data-flx="solocrew.device-steward-form.button.create"
				>
					{i18n._(error === null ? CREATE_DESCRIPTOR : TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		</section>
	);
});
