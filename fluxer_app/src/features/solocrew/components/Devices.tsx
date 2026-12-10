// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's devices, other Macs this one reaches over SSH (SoloCrewContract): the Devices tab of
// SoloCrew settings, and Add a Device, which that tab and the add-a-crew dialog both open. The Mac app
// does the SSH work; the password goes to it for one try and, until then, lives only in this form. Also
// how the window says why a device is out of reach, and the dialog that asks for a device account's
// password for what needs an administrator there.

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import * as Modal from '@app/features/app/components/dialogs/Modal';
import {ModalFooterContext} from '@app/features/guild/components/modals/add_guild_modal/shared';
import {
	BACK_DESCRIPTOR,
	CANCEL_DESCRIPTOR,
	DONE_DESCRIPTOR,
	OFFLINE_DESCRIPTOR,
	ONLINE_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import {isIMEComposing} from '@app/features/messaging/utils/IMECompositionUtils';
import {formatTimestamp} from '@app/features/messaging/utils/markdown/DateFormatter';
import {TimestampStyle} from '@app/features/messaging/utils/markdown/parser/Enums';
import {Command} from '@app/features/solocrew/components/Command';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {
	ConnectGitHub,
	NotSyncedLine,
	SyncReadFailed,
	useWorkspaceSync,
} from '@app/features/solocrew/components/WorkspaceGitHub';
import {
	accountName,
	chosenPeer,
	isDeviceUser,
	NEW_PAIRING_FORM,
	offeredPeers,
	pairingForm,
	pairingRequest,
	pairOnce,
	type Removal,
	removeOnce,
} from '@app/features/solocrew/DevicePairing';
import {type DeviceFailure, deviceReminders} from '@app/features/solocrew/DeviceReach';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {isConnected, offersConnecting} from '@app/features/solocrew/WorkspaceSync';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {useNow} from '@app/features/ui/state/Tick';
import {usePopOwningModal} from '@app/features/ui/utils/ModalUtils';
import {
	outOfReachOf,
	type SoloCrewAgent,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceCheck,
	type SoloCrewDeviceProblem,
	type SoloCrewDeviceReach,
	type SoloCrewDeviceRecord,
	type SoloCrewDeviceSleep,
	type SoloCrewGit,
	type SoloCrewKeepAwake,
	type SoloCrewKeyLeft,
	type SoloCrewOutOfReach,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n, MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {clsx} from 'clsx';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useContext, useEffect, useReducer, useRef, useState} from 'react';

const PAIRING_PROBLEMS: Readonly<Record<SoloCrewDeviceProblem, MessageDescriptor>> = {
	'remote-login-off': M.PAIR_REMOTE_LOGIN_OFF_DESCRIPTOR,
	denied: M.PAIR_DENIED_DESCRIPTOR,
	offline: M.PAIR_OFFLINE_DESCRIPTOR,
	'tailscale-off': M.DEVICE_TAILSCALE_OFF_DESCRIPTOR,
	'key-refused': M.PAIR_KEY_REFUSED_DESCRIPTOR,
	'host-key-changed': M.PAIR_HOST_KEY_CHANGED_DESCRIPTOR,
	failed: M.PAIR_FAILED_DESCRIPTOR,
};

export const REACH_LABELS: Readonly<Record<SoloCrewDeviceReach, MessageDescriptor>> = {
	reachable: M.DEVICE_REACHABLE_DESCRIPTOR,
	offline: OFFLINE_DESCRIPTOR,
	// No shorter way to say it: said on a line of its own, as what needs the user.
	'tailscale-off': M.DEVICE_TAILSCALE_OFF_DESCRIPTOR,
	'remote-login-off': M.DEVICE_REMOTE_LOGIN_OFF_DESCRIPTOR,
	denied: M.DEVICE_DENIED_DESCRIPTOR,
	'host-key-changed': M.DEVICE_HOST_KEY_CHANGED_DESCRIPTOR,
	failed: M.DEVICE_CHECK_FAILED_DESCRIPTOR,
};

/** Green when this Mac can reach the device, yellow while it checks, grey while it doesn't answer, else red. */
export function reachDot(reach: SoloCrewDeviceReach | null): string | undefined {
	if (reach === null) return styles.starting;
	if (reach === 'reachable') return styles.running;
	return reach === 'offline' || reach === 'tailscale-off' ? styles.stopped : styles.failed;
}

/** Why a device is out of reach, as the window explains it: offline, with when Tailscale last saw it, or Tailscale off here. */
export function outOfReachText(i18n: I18n, name: string, why: SoloCrewOutOfReach): string {
	if (why.reach === 'tailscale-off') return i18n._(M.DEVICE_TAILSCALE_OFF_DESCRIPTOR);
	if (why.lastSeen === null) return i18n._(M.DEVICE_OFFLINE_DESCRIPTOR, {name});
	// As the app says when a session was last used: how long ago.
	const time = formatTimestamp(Math.floor(Date.parse(why.lastSeen) / 1000), TimestampStyle.RelativeTime, i18n);
	return i18n._(M.DEVICE_OFFLINE_SEEN_DESCRIPTOR, {name, time});
}

/**
 * Why a call to a device failed: the sentence for its reach when the device didn't answer, never ssh's
 * words; else `fallback`, with the device's name and the call's reason.
 */
export function deviceFailureText(
	i18n: I18n,
	name: string,
	failure: DeviceFailure,
	fallback: MessageDescriptor,
): string {
	return failure.outOfReach === null
		? i18n._(fallback, {device: name, reason: failure.reason})
		: outOfReachText(i18n, name, failure.outOfReach);
}

/**
 * Asks for the password of the account on a device, for what needs an administrator there: installing
 * Homebrew and tmux, or keeping it awake. It lives in this dialog's state alone: the primary button hands
 * it over and closes the dialog, and Cancel just closes it. After a wrong one, its caller opens it again
 * saying so.
 */
export function DevicePasswordModal({
	device,
	retry,
	title,
	description,
	action,
	onSubmit,
}: {
	device: {readonly name: string};
	retry: boolean;
	/** The dialog's title and its text above the field, each given the device's name, and its button's label. */
	title: MessageDescriptor;
	description: MessageDescriptor;
	action: MessageDescriptor;
	onSubmit: (password: string) => void;
}) {
	const {i18n} = useLingui();
	const [password, setPassword] = useState('');
	const field = useRef<HTMLInputElement>(null);
	// This dialog, not whatever is on top: a second click while it slides out closes nothing else.
	const popSelf = usePopOwningModal();
	const close = () => {
		setPassword('');
		popSelf();
	};
	const submit = () => {
		if (password === '') return;
		close();
		onSubmit(password);
	};
	return (
		<Modal.Root
			size="small"
			centered
			initialFocusRef={field}
			data-flx="solocrew.devices.device-password-modal.modal-root"
		>
			<Modal.Header
				title={i18n._(title, {device: device.name})}
				data-flx="solocrew.devices.device-password-modal.modal-header"
			/>
			<Modal.Content data-flx="solocrew.devices.device-password-modal.modal-content">
				<Modal.ContentLayout data-flx="solocrew.devices.device-password-modal.modal-content-layout">
					<Modal.Description data-flx="solocrew.devices.device-password-modal.description">
						{i18n._(description, {device: device.name})}
					</Modal.Description>
					<Input
						ref={field}
						type="password"
						label={i18n._(M.DEVICE_PASSWORD_DESCRIPTOR, {name: device.name})}
						error={retry ? i18n._(M.HOMEBREW_WRONG_PASSWORD_DESCRIPTOR, {device: device.name}) : null}
						value={password}
						autoComplete="off"
						// Shown as text, it must not go to the spelling checker.
						spellCheck={false}
						onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPassword(event.target.value)}
						// Return submits, unless it only ends an input method's composition.
						onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
							if (event.key === 'Enter' && !isIMEComposing(event)) submit();
						}}
						data-flx="solocrew.devices.device-password-modal.input.password"
					/>
				</Modal.ContentLayout>
			</Modal.Content>
			<Modal.Footer data-flx="solocrew.devices.device-password-modal.footer">
				<Button variant="secondary" onClick={close} data-flx="solocrew.devices.device-password-modal.button.cancel">
					{i18n._(CANCEL_DESCRIPTOR)}
				</Button>
				<Button
					disabled={password === ''}
					onClick={submit}
					data-flx="solocrew.devices.device-password-modal.button.submit"
				>
					{i18n._(action)}
				</Button>
			</Modal.Footer>
		</Modal.Root>
	);
}

/**
 * The paired devices, read when the view shows, once a removal under way has ended (removalUnderWay), as
 * the Devices tab's list reads them: null until then, and when they couldn't be read, so no device reads
 * as removed.
 */
export function useDevices(desktop: SoloCrewDesktopAPI): ReadonlyArray<SoloCrewDeviceRecord> | null {
	const [devices, setDevices] = useState<ReadonlyArray<SoloCrewDeviceRecord> | null>(null);
	useEffect(() => {
		let shown = true;
		removalUnderWay
			.then(() => desktop.devices())
			.then(
				(read) => shown && setDevices(read),
				() => undefined,
			);
		return () => {
			shown = false;
		};
	}, [desktop]);
	return devices;
}

/** The Mac an agent runs on, as the user knows it: This Mac, a device's name, or a device removed since. */
export function deviceLabel(
	i18n: I18n,
	devices: ReadonlyArray<SoloCrewDeviceRecord> | null,
	device: SoloCrewDevice,
): string {
	if (device === THIS_MAC) return i18n._(M.THIS_MAC_DESCRIPTOR);
	if (devices === null) return '…';
	return devices.find((candidate) => candidate.id === device)?.name ?? i18n._(M.DEVICE_GONE_DESCRIPTOR);
}

/** That this Mac's key line may still be on a device, why that is harmless, and the Mac app's reason. */
function KeyLeftNote({name, keyLeft}: {name: string; keyLeft: SoloCrewKeyLeft}) {
	const {i18n} = useLingui();
	return (
		<>
			<p className={styles.description} data-flx="solocrew.devices.key-left-note.description">
				{i18n._(
					keyLeft.problem === 'offline' || keyLeft.problem === 'tailscale-off'
						? M.KEY_LEFT_OFFLINE_DESCRIPTOR
						: M.KEY_LEFT_DESCRIPTOR,
					{name},
				)}
			</p>
			{keyLeft.reason !== null && (
				<p className={styles.description} data-flx="solocrew.devices.key-left-note.reason">
					{keyLeft.reason}
				</p>
			)}
		</>
	);
}

interface AddDeviceProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** Leaves the form without adding a Mac. */
	readonly onBack: () => void;
	/** After the Mac was added, or found added already. */
	readonly onDone: () => void;
}

/**
 * fork: Add a Device. The folder syncs with the Mac added through its private GitHub repository, so while
 * it isn't connected, connecting it comes first; then the pairing.
 */
export const AddDeviceForm = observer((props: AddDeviceProps) => {
	const {i18n} = useLingui();
	const footer = useContext(ModalFooterContext);
	const {sync, failed, reload} = useWorkspaceSync(props.desktop);
	const connected = isConnected(sync);
	// The pairing sets the footer's buttons itself; before it, Back alone.
	const back = useRef(props.onBack);
	back.current = props.onBack;
	const backLabel = i18n._(BACK_DESCRIPTOR);
	useEffect(() => {
		if (connected) return;
		footer?.setFooterContent(
			<Button
				variant="secondary"
				onClick={() => back.current()}
				data-flx="solocrew.devices.add-device-form.button.back--2"
			>
				{backLabel}
			</Button>,
		);
		return () => footer?.setFooterContent(null);
	}, [footer, connected, backLabel]);
	if (connected) return <PairDeviceForm data-flx="solocrew.devices.add-device-form.pair-device-form" {...props} />;
	let content: React.ReactNode = <Spinner data-flx="solocrew.devices.add-device-form.spinner" />;
	if (failed)
		content = <SyncReadFailed onRetry={reload} data-flx="solocrew.devices.add-device-form.sync-read-failed" />;
	else if (sync !== null) {
		content = (
			<>
				<p className={styles.description} data-flx="solocrew.devices.add-device-form.connect-first">
					{i18n._(M.CONNECT_FIRST_DESCRIPTOR)}
				</p>
				<ConnectGitHub
					desktop={props.desktop}
					remote={sync.remote}
					data-flx="solocrew.devices.add-device-form.connect-git-hub"
				/>
			</>
		);
	}
	return (
		<section className={styles.section} data-flx="solocrew.devices.add-device-form.section--2">
			{content}
			{footer === null && (
				<div className={styles.actions} data-flx="solocrew.devices.add-device-form.actions--2">
					<Button
						variant="secondary"
						small
						onClick={() => back.current()}
						data-flx="solocrew.devices.add-device-form.button.back--3"
					>
						{backLabel}
					</Button>
				</div>
			)}
		</section>
	);
});

/**
 * Pairing a Mac: the Macs Tailscale lists, then the account and password on the chosen one, which the
 * Mac app uses once to add this Mac's key there. Without Tailscale it says how to get it going. The
 * password is in this form's state only, never in a store, and goes as soon as a try is sent.
 */
function PairDeviceForm({desktop, onBack, onDone}: AddDeviceProps) {
	const {i18n} = useLingui();
	const footer = useContext(ModalFooterContext);
	const [form, dispatch] = useReducer(pairingForm, NEW_PAIRING_FORM);
	const passwordField = useRef<HTMLInputElement>(null);
	useEffect(() => {
		// Only the latest lookup's answer counts.
		let latest = true;
		desktop.discoverDevices().then(
			(discovery) => latest && dispatch({type: 'found', discovery}),
			(error: unknown) => latest && dispatch({type: 'look-failed', reason: errorReason(error)}),
		);
		return () => {
			latest = false;
		};
	}, [desktop, form.look]);
	const peer = chosenPeer(form);
	const request = pairingRequest(form);
	const pair = async () => {
		if (request === null) return;
		dispatch({type: 'pair'});
		dispatch({type: 'paired', result: await pairOnce(desktop, request)});
	};
	const {result} = form;
	const added = result?.outcome === 'paired' || result?.outcome === 'already-paired' ? result : null;
	const failure = result?.outcome === 'failed' ? result : null;
	// Why the last try didn't add the Mac: what failed, or that the call itself did, which can come after
	// the Mac app recorded the device.
	let problem: MessageDescriptor | null = null;
	if (failure !== null) problem = PAIRING_PROBLEMS[failure.problem];
	else if (result?.outcome === 'unknown') problem = M.PAIR_UNKNOWN_DESCRIPTOR;
	const reason = failure?.reason ?? (result?.outcome === 'unknown' ? result.reason : null);
	const done = added !== null;
	// A try that didn't add the Mac leaves the password field empty: the keyboard goes back there.
	useEffect(() => {
		if (result !== null && !done) passwordField.current?.focus();
	}, [result, done]);

	// The add dialog's footer keeps the buttons it was given; they call the latest handlers.
	const handlers = useRef({back: onBack, primary: () => {}});
	handlers.current = {
		// The dialog keeps the form a moment longer as it slides away, its footer too: no password stays for Add.
		back: () => {
			dispatch({type: 'password', value: ''});
			onBack();
		},
		primary: done ? onDone : () => void pair(),
	};
	let primaryLabel = i18n._(M.ADD_DESCRIPTOR);
	if (done) primaryLabel = i18n._(DONE_DESCRIPTOR);
	else if (result !== null) primaryLabel = i18n._(TRY_AGAIN_DESCRIPTOR);
	// While a try runs, Add shows it and takes no clicks; disabling it would drop the keyboard's focus.
	const primaryDisabled = !done && !form.pairing && request === null;
	const backLabel = i18n._(BACK_DESCRIPTOR);
	// Settings have no footer: there the buttons go under the form, as small as the page's others.
	const small = footer === null;
	const buttons = (
		<>
			{!done && (
				<Button
					variant="secondary"
					small={small}
					disabled={form.pairing}
					onClick={() => handlers.current.back()}
					data-flx="solocrew.devices.add-device-form.button.back"
				>
					{backLabel}
				</Button>
			)}
			<Button
				small={small}
				submitting={form.pairing}
				disabled={primaryDisabled}
				onClick={() => handlers.current.primary()}
				data-flx="solocrew.devices.add-device-form.button.primary"
			>
				{primaryLabel}
			</Button>
		</>
	);
	useEffect(() => {
		footer?.setFooterContent(buttons);
		return () => footer?.setFooterContent(null);
	}, [footer, done, form.pairing, primaryDisabled, primaryLabel, backLabel]);
	// Return sends, unless it only ends an input method's composition.
	const submitOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'Enter' && !event.nativeEvent.isComposing) void pair();
	};

	const looking = form.discovery === null && form.lookFailed === null;
	const lookAgain = (
		<div className={styles.actions} data-flx="solocrew.devices.add-device-form.actions">
			<Button
				variant="secondary"
				small
				disabled={looking || form.pairing}
				onClick={() => dispatch({type: 'look'})}
				data-flx="solocrew.devices.add-device-form.button.dispatch"
			>
				{i18n._(M.LOOK_AGAIN_DESCRIPTOR)}
			</Button>
		</div>
	);
	let content: React.ReactNode;
	if (added !== null) {
		const {name} = added.device;
		// Nothing for the user to check: the login that recorded the Mac's host key went over Tailscale, and
		// every later connection requires that key (the Devices tab shows it, for reference).
		content =
			added.outcome === 'paired' ? (
				<p className={styles.description} role="status" data-flx="solocrew.devices.add-device-form.description">
					{i18n._(M.DEVICE_ADDED_DESCRIPTOR, {name})}
				</p>
			) : (
				<p className={styles.description} role="status" data-flx="solocrew.devices.add-device-form.description--3">
					{i18n._(M.DEVICE_ALREADY_ADDED_DESCRIPTOR, {name})}
				</p>
			);
	} else if (form.lookFailed !== null) {
		content = (
			<>
				<p className={styles.problem} data-flx="solocrew.devices.add-device-form.problem">
					{i18n._(M.LOOK_FAILED_DESCRIPTOR, {reason: form.lookFailed})}
				</p>
				{lookAgain}
			</>
		);
	} else if (form.discovery === null) {
		content = (
			<div className={styles.row} data-flx="solocrew.devices.add-device-form.row">
				<Spinner data-flx="solocrew.devices.add-device-form.spinner" />
				<p className={styles.description} data-flx="solocrew.devices.add-device-form.description--4">
					{i18n._(M.FINDING_MACS_DESCRIPTOR)}
				</p>
			</div>
		);
	} else if (form.discovery.tailscale !== 'connected' || offeredPeers(form).length === 0) {
		let why = M.NO_MACS_DESCRIPTOR;
		if (form.discovery.tailscale === 'missing') why = M.TAILSCALE_MISSING_DESCRIPTOR;
		else if (form.discovery.tailscale === 'off') why = M.TAILSCALE_OFF_DESCRIPTOR;
		else if (form.discovery.peers.length > 0) why = M.ALL_MACS_ADDED_DESCRIPTOR;
		content = (
			<>
				<p className={styles.description} data-flx="solocrew.devices.add-device-form.description--5">
					{i18n._(why)}
				</p>
				{lookAgain}
			</>
		);
	} else {
		const user = accountName(form);
		const peerState = (paired: boolean, online: boolean) => {
			if (paired) return M.MAC_ALREADY_ADDED_DESCRIPTOR;
			return online ? ONLINE_DESCRIPTOR : OFFLINE_DESCRIPTOR;
		};
		content = (
			<>
				<p className={styles.description} data-flx="solocrew.devices.add-device-form.description--6">
					{i18n._(M.CHOOSE_MAC_DESCRIPTOR)}
				</p>
				<RadioGroup
					aria-label={i18n._(M.CHOOSE_MAC_DESCRIPTOR)}
					options={form.discovery.peers.map((candidate) => ({
						value: candidate.address,
						name: candidate.name,
						desc: i18n._(peerState(candidate.paired, candidate.online)),
						disabled: candidate.paired,
					}))}
					value={peer?.address ?? null}
					disabled={form.pairing}
					onChange={(address) => dispatch({type: 'choose', address})}
					data-flx="solocrew.devices.add-device-form.radio-group.dispatch"
				/>
				{lookAgain}
				{peer !== null && (
					<>
						<p className={styles.description} data-flx="solocrew.devices.add-device-form.description--7">
							{i18n._(M.DEVICE_PASSWORD_NOTE_DESCRIPTOR, {name: peer.name})}
						</p>
						<Input
							label={i18n._(M.DEVICE_ACCOUNT_DESCRIPTOR, {name: peer.name})}
							value={user}
							maxLength={255}
							autoComplete="off"
							spellCheck={false}
							disabled={form.pairing}
							error={
								user.trim() === '' || isDeviceUser(user.trim()) ? null : i18n._(M.DEVICE_ACCOUNT_INVALID_DESCRIPTOR)
							}
							onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
								dispatch({type: 'account', value: event.target.value})
							}
							onKeyDown={submitOnEnter}
							data-flx="solocrew.devices.add-device-form.input.dispatch"
						/>
						<Input
							key={peer.address}
							ref={passwordField}
							type="password"
							label={i18n._(M.DEVICE_PASSWORD_DESCRIPTOR, {name: peer.name})}
							value={form.password}
							autoComplete="off"
							// Shown as text, it must not go to the spelling checker.
							spellCheck={false}
							disabled={form.pairing}
							onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
								dispatch({type: 'password', value: event.target.value})
							}
							onKeyDown={submitOnEnter}
							data-flx="solocrew.devices.add-device-form.input.dispatch.password"
						/>
						{form.pairing && (
							<p
								className={styles.description}
								role="status"
								data-flx="solocrew.devices.add-device-form.description--8"
							>
								{i18n._(M.ADDING_DEVICE_DESCRIPTOR, {name: peer.name})}
							</p>
						)}
						{problem !== null && (
							<div className={styles.choice} role="alert" data-flx="solocrew.devices.add-device-form.choice">
								<p className={styles.problem} data-flx="solocrew.devices.add-device-form.problem--2">
									{i18n._(problem, {name: peer.name})}
								</p>
								{reason !== null && (
									<p className={styles.description} data-flx="solocrew.devices.add-device-form.description--9">
										{reason}
									</p>
								)}
								{failure?.keyLeft !== undefined && (
									<KeyLeftNote
										name={peer.name}
										keyLeft={failure.keyLeft}
										data-flx="solocrew.devices.add-device-form.key-left-note"
									/>
								)}
							</div>
						)}
					</>
				)}
			</>
		);
	}
	return (
		<section className={styles.section} data-flx="solocrew.devices.add-device-form.section">
			{content}
			{footer === null && (
				<div className={styles.actions} data-flx="solocrew.devices.add-device-form.actions--2">
					{buttons}
				</div>
			)}
		</section>
	);
}

/**
 * What Keep it awake's outcome says on the row. Turned away before it ran, it says nothing changed there, and
 * the row checks the device again, which says why. Its answer lost, the row says it couldn't confirm the change
 * and checks the device again, until a read of its sleep says whether it took.
 */
const KEEP_AWAKE_OUTCOMES: Readonly<Record<Exclude<SoloCrewKeepAwake['outcome'], 'unconfirmed'>, MessageDescriptor>> = {
	done: M.KEEP_AWAKE_DONE_DESCRIPTOR,
	'wrong-password': M.HOMEBREW_WRONG_PASSWORD_DESCRIPTOR,
	'not-admin': M.KEEP_AWAKE_NOT_ADMIN_DESCRIPTOR,
	unreachable: M.KEEP_AWAKE_UNREACHABLE_DESCRIPTOR,
	failed: M.KEEP_AWAKE_FAILED_DESCRIPTOR,
};

// fork: Keep it awake goes on after the row that started it closes (Add a Device or another tab meanwhile),
// so a row of its device shown before it ends shows it running and says how it ended, rather than offering
// a second sudo and keeping a warning the first one may have made stale. Kept by device until it ends.
// ponytail: module-level, as there is one settings window, as removalUnderWay is.
const keepAwakeUnderWay = new Map<string, Promise<SoloCrewKeepAwake>>();

/**
 * A paired device, its host key fingerprint and whether this Mac can reach it now, asked when it shows
 * (without holding up the list) and again on request; what needs the user is said on a line of its own,
 * and why it doesn't answer, as Tailscale here sees it. Once it is reachable, whether SoloCrew keeps its
 * SoloCrew folder's history, which asking starts unless git is missing there, and what keeps its agents
 * from answering by themselves: its sleep, which Keep it awake turns off on power with the password of
 * its account there, and its login after a restart. And Remove.
 */
const DeviceRow = observer(function DeviceRow({
	desktop,
	device,
	onRemove,
	removing,
	canRemove,
}: {
	desktop: SoloCrewDesktopAPI;
	device: SoloCrewDeviceRecord;
	onRemove: () => void;
	/** Its removal is under way. */
	removing: boolean;
	/** No removal is under way: the Mac app does them one at a time. */
	canRemove: boolean;
}) {
	const {i18n} = useLingui();
	const [check, setCheck] = useState<SoloCrewDeviceCheck | null>(null);
	const [checks, setChecks] = useState(0);
	useEffect(() => {
		let shown = true;
		setCheck(null);
		desktop.checkDevice(device.id).then(
			(result) => shown && setCheck(result),
			() => shown && setCheck({reach: 'failed', lastSeen: null}),
		);
		return () => {
			shown = false;
		};
	}, [desktop, device.id, checks]);
	const reach = check?.reach ?? null;
	// While the offline line says how long ago Tailscale last saw the device, the row renders again as the
	// seconds tick, so that time keeps up while the tab stays open.
	useNow(check?.reach === 'offline' && check.lastSeen !== null);
	const [git, setGit] = useState<SoloCrewGit | null>(null);
	useEffect(() => {
		setGit(null);
		if (reach !== 'reachable') return;
		let shown = true;
		// A device that didn't answer at all says why, as its check does. Any other failure is the history's
		// own, said with its reason (its script there ran past its time limit, say), and the row still shows the
		// device reachable, with what its sleep read says. But ssh may have turned this Mac away since the row's
		// check (Remote Login off, the key refused, another host key), so the script never ran: the check, asked
		// once more, says that instead when it names such a problem, or the device out of reach, and the history
		// line goes with the reach. One that finds the device reachable, or only fails, names nothing, so the row
		// keeps its reach, the history's failure and what the sleep read says. Only the check: checking the row
		// again would read the history again, on and on while its script keeps running past its time.
		desktop.deviceGit(device.id).then(
			(result) => shown && setGit(result),
			(error: unknown) => {
				if (!shown) return;
				const why = outOfReachOf(error);
				if (why !== null) setCheck(why);
				else {
					setGit({state: 'failed', reason: errorReason(error)});
					desktop.checkDevice(device.id).then(
						(result) => shown && result.reach !== 'reachable' && result.reach !== 'failed' && setCheck(result),
						() => undefined,
					);
				}
			},
		);
		return () => {
			shown = false;
		};
	}, [desktop, device.id, reach]);
	// A Keep it awake of this device that a row closed since started and that still runs: read once, as the row
	// first shows, so the run it shows running is the one it hears end, even one that ends before its effects run.
	const [pickedUp] = useState(() => keepAwakeUnderWay.get(device.id));
	// Keep it awake's last outcome, said until Check again; 'running' while it runs, and
	// 'unconfirmed' once its reply was lost, until a read of the sleep says whether it took.
	const [awake, setAwake] = useState<SoloCrewKeepAwake | 'running' | 'unconfirmed' | null>(
		pickedUp === undefined ? null : 'running',
	);
	const [sleep, setSleep] = useState<SoloCrewDeviceSleep | null>(null);
	// Bumped to read it again, once Keep it awake is done.
	const [sleepReads, setSleepReads] = useState(0);
	useEffect(() => {
		setSleep(null);
		if (reach !== 'reachable') return;
		let shown = true;
		// Unread, it says nothing: never a problem of its own. But a device that didn't answer says why, as git's
		// read does; and as there, ssh may have turned this Mac away since the row's check, so the read never ran:
		// the check, asked once more, says that instead when it names such a problem, or the device out of reach;
		// one that finds the device reachable, or only fails, names nothing, so the row keeps what it shows. Only
		// the check: checking the row again would read the sleep again, on and on while that read keeps failing.
		desktop.deviceSleep(device.id).then(
			(result) => {
				if (!shown) return;
				setSleep(result);
				// Keep it awake whose reply was lost may have run there all the same: done once the device no longer
				// goes to sleep by itself; nothing while it still does, and the warning and its button invite another
				// try; a setting it can't tell leaves it unconfirmed, with Check again.
				setAwake((current) => {
					if (current !== 'unconfirmed' || result.sleepMinutes === null) return current;
					return result.sleepMinutes === 0 ? {outcome: 'done', reason: null} : null;
				});
			},
			(error: unknown) => {
				if (!shown) return;
				const why = outOfReachOf(error);
				if (why !== null) setCheck(why);
				else {
					desktop.checkDevice(device.id).then(
						(result) => shown && result.reach !== 'reachable' && result.reach !== 'failed' && setCheck(result),
						() => undefined,
					);
				}
			},
		);
		return () => {
			shown = false;
		};
	}, [desktop, device.id, reach, sleepReads]);
	// Only while it is reachable: what it read before the device went out of reach says nothing now.
	const reminders = reach === 'reachable' && sleep !== null ? deviceReminders(sleep) : null;
	// Checked again, the row says what it finds now; Keep it awake's last outcome goes, unless it still runs,
	// whose button keeps working until it ends rather than offering another try meanwhile, or its reply was
	// lost, which the next read of the sleep settles.
	const checkAgain = () => {
		setAwake((current) => (current === 'running' || current === 'unconfirmed' ? current : null));
		setChecks((current) => current + 1);
	};
	// Whether the row that started Keep it awake still shows when it ends: else a row shown since says how.
	const open = useRef(false);
	useEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);
	// How a Keep it awake that ended shows, in the row whose dialog started it (`ask`), which asks the password
	// again after a wrong one, or in a row shown since, which only says so.
	const keptAwake = (result: SoloCrewKeepAwake, ask: boolean) => {
		// Turned away before it ran, nothing changed there: the row says so, with Try again, and checks the device
		// again, which says why, never ssh's words. Not through checkAgain, which would take that line away: a device
		// that answers by then would never say the setting didn't change. Its answer lost, though pmset may have run
		// there: the row says it couldn't confirm the change and checks the device again, and once the device
		// answers, its sleep read again says whether it took.
		if (result.outcome === 'unreachable' || result.outcome === 'unconfirmed') {
			setAwake(result.outcome === 'unconfirmed' ? 'unconfirmed' : result);
			setChecks((current) => current + 1);
			return;
		}
		setAwake(result);
		// Read again, it no longer goes to sleep by itself, and its warning goes.
		if (result.outcome === 'done') setSleepReads((current) => current + 1);
		if (ask && result.outcome === 'wrong-password') keepAwake(true);
	};
	// The one it picked up says how it ended here, as long as the row shows.
	useEffect(() => {
		if (pickedUp === undefined) return;
		let shown = true;
		void pickedUp.then((result) => shown && keptAwake(result, false));
		return () => {
			shown = false;
		};
	}, [pickedUp]);
	// With the password the dialog asks for: it goes from there to the Mac app, never into this row's state.
	const keepAwake = (retry = false) =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<DevicePasswordModal
					device={device}
					retry={retry}
					title={M.KEEP_AWAKE_TITLE_DESCRIPTOR}
					description={M.KEEP_AWAKE_PASSWORD_DESCRIPTOR}
					action={M.KEEP_AWAKE_DESCRIPTOR}
					onSubmit={(password) => {
						setAwake('running');
						const run = desktop
							.keepDeviceAwake(device.id, password)
							.catch((error: unknown): SoloCrewKeepAwake => ({outcome: 'failed', reason: errorReason(error)}));
						keepAwakeUnderWay.set(device.id, run);
						void run.then((result) => {
							// Ended, it is no longer one a row shown next picks up, unless another took its place.
							if (keepAwakeUnderWay.get(device.id) === run) keepAwakeUnderWay.delete(device.id);
							if (open.current) keptAwake(result, true);
						});
					}}
					data-flx="solocrew.devices.device-row.device-password-modal"
				/>
			)),
		);
	const quiet = reach === null || reach === 'reachable' || reach === 'offline';
	const label = i18n._(reach === null ? M.DEVICE_CHECKING_DESCRIPTOR : REACH_LABELS[reach]);
	const sleeps = reminders !== null && reminders.sleepMinutes !== null;
	return (
		<div className={styles.choice} data-flx="solocrew.devices.device-row.choice">
			<div className={styles.row} data-flx="solocrew.devices.device-row.row">
				<span className={clsx(styles.dot, reachDot(reach))} data-flx="solocrew.devices.device-row.dot" />
				<h3 className={styles.heading} data-flx="solocrew.devices.device-row.heading">
					{device.name}
				</h3>
			</div>
			<p className={styles.description} data-flx="solocrew.devices.device-row.description">
				{device.user}@{device.address}
				{quiet && <span data-flx="solocrew.devices.device-row.reach">{` · ${label}`}</span>}
			</p>
			{!quiet && (
				<p className={styles.problem} data-flx="solocrew.devices.device-row.problem">
					{label}
				</p>
			)}
			{check?.reach === 'offline' && (
				<p className={styles.description} data-flx="solocrew.devices.device-row.offline">
					{outOfReachText(i18n, device.name, check)}
				</p>
			)}
			{git !== null && git.state !== 'repository' && (
				<p className={styles.problem} data-flx="solocrew.devices.device-row.git">
					{git.state === 'missing'
						? i18n._(M.DEVICE_GIT_MISSING_DESCRIPTOR, {name: device.name})
						: i18n._(M.DEVICE_GIT_FAILED_DESCRIPTOR, {name: device.name, reason: git.reason})}
				</p>
			)}
			<p className={styles.description} data-flx="solocrew.devices.device-row.host-key-label">
				{i18n._(M.DEVICE_HOST_KEY_DESCRIPTOR)}
			</p>
			<Command value={device.hostKey} data-flx="solocrew.devices.device-row.command" />
			{sleeps && (
				<p className={styles.problem} data-flx="solocrew.devices.device-row.sleeps">
					{i18n._(M.DEVICE_SLEEPS_DESCRIPTOR, {name: device.name, minutes: reminders.sleepMinutes})}
				</p>
			)}
			{awake !== null && awake !== 'running' && awake !== 'unconfirmed' && awake.outcome !== 'unconfirmed' && (
				<p
					className={awake.outcome === 'done' ? styles.description : styles.problem}
					role={awake.outcome === 'done' ? 'status' : 'alert'}
					data-flx="solocrew.devices.device-row.awake"
				>
					{i18n._(KEEP_AWAKE_OUTCOMES[awake.outcome], {device: device.name, reason: awake.reason ?? ''})}
				</p>
			)}
			{awake === 'unconfirmed' && (
				<p className={styles.description} role="status" data-flx="solocrew.devices.device-row.awake-unconfirmed">
					{i18n._(M.KEEP_AWAKE_UNCONFIRMED_DESCRIPTOR, {device: device.name})}
				</p>
			)}
			{reminders !== null && reminders.login !== null && (
				<p className={styles.description} data-flx="solocrew.devices.device-row.login">
					{i18n._(
						reminders.login === 'file-vault' ? M.DEVICE_FILEVAULT_DESCRIPTOR : M.DEVICE_AUTO_LOGIN_OFF_DESCRIPTOR,
						{name: device.name, user: device.user},
					)}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.devices.device-row.actions">
				{((reach !== null && reach !== 'reachable') ||
					(git !== null && git.state !== 'repository') ||
					awake === 'unconfirmed') && (
					<Button
						variant="secondary"
						small
						onClick={checkAgain}
						data-flx="solocrew.devices.device-row.button.set-checks"
					>
						{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
					</Button>
				)}
				{(sleeps || awake === 'running') && (
					<Button
						variant="secondary"
						small
						submitting={awake === 'running'}
						onClick={() => keepAwake()}
						data-flx="solocrew.devices.device-row.button.keep-awake"
					>
						{i18n._(M.KEEP_AWAKE_DESCRIPTOR)}
					</Button>
				)}
				<Button
					variant="secondary"
					small
					aria-label={i18n._(M.REMOVE_DEVICE_LABEL_DESCRIPTOR, {name: device.name})}
					submitting={removing}
					disabled={!canRemove && !removing}
					onClick={onRemove}
					data-flx="solocrew.devices.device-row.button.remove"
				>
					{i18n._(M.REMOVE_DEVICE_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
});

// fork: a removal goes on after the list that started it closes (Add a Device or another tab meanwhile),
// so a list, or any other view that reads the devices (useDevices), opened before it ends reads them
// after it, not with the device about to go. removeOnce never rejects, so this always settles.
// ponytail: module-level, as there is one settings window; the result's notice stays with the old list.
let removalUnderWay: Promise<unknown> = Promise.resolve();

interface DeviceListProps {
	readonly desktop: SoloCrewDesktopAPI;
	/**
	 * The agents and the Stewards on devices as the settings window read them, which a removal names;
	 * null until it has.
	 */
	readonly bots: ReadonlyArray<Pick<SoloCrewAgent, 'device' | 'name'>> | null;
	readonly onAdd: () => void;
}

/** The paired devices, the last removal's notice, and Add a Device, also while there are none. */
const DeviceList = observer(({desktop, bots, onAdd}: DeviceListProps) => {
	const {i18n} = useLingui();
	// fork: devices paired before the folder synced, or a connect that stopped part way.
	const {sync} = useWorkspaceSync(desktop);
	const [devices, setDevices] = useState<ReadonlyArray<SoloCrewDeviceRecord> | null>(null);
	const [failed, setFailed] = useState(false);
	const [notice, setNotice] = useState<Removal | null>(null);
	// Bumped to check every device again: a removal that failed part way can have deleted the key.
	const [checks, setChecks] = useState(0);
	// Only the latest read counts, and a removal's answer is newer than any read before it.
	const reads = useRef(0);
	const load = () => {
		const read = ++reads.current;
		setFailed(false);
		removalUnderWay
			.then(() => desktop.devices())
			.then(
				(devices) => read === reads.current && setDevices(devices),
				() => read === reads.current && setFailed(true),
			);
	};
	useEffect(load, [desktop]);
	const [removing, setRemoving] = useState<string | null>(null);
	const removeNow = async (device: SoloCrewDeviceRecord) => {
		setRemoving(device.id);
		const done = removeOnce(desktop, device);
		removalUnderWay = done;
		const removal = await done;
		setRemoving(null);
		setNotice(removal);
		// A refused removal may leave the record, to be removed again: the list shows what is recorded now.
		if ('error' in removal) {
			setChecks((current) => current + 1);
			load();
		} else {
			reads.current++;
			setDevices(removal.devices);
		}
	};
	const remove = async (device: SoloCrewDeviceRecord) => {
		// The agents and the Steward on it, which keep running there; none said when the Mac app couldn't tell.
		const known =
			bots ??
			(await desktop.state().then(
				(state) => [...state.agents, ...state.stewards],
				() => [],
			));
		const names = known.filter((bot) => bot.device === device.id).map((bot) => bot.name);
		const list = formatList(names, {locale: i18n.locale, style: 'long', type: 'conjunction'});
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.REMOVE_DEVICE_TITLE_DESCRIPTOR, {name: device.name})}
					description={
						names.length === 0
							? i18n._(M.REMOVE_DEVICE_BODY_DESCRIPTOR, {name: device.name})
							: i18n._(M.REMOVE_DEVICE_AGENTS_BODY_DESCRIPTOR, {name: device.name, agents: list})
					}
					primaryText={i18n._(M.REMOVE_DEVICE_DESCRIPTOR)}
					primaryVariant="danger"
					// Closes at once and the device's row shows the removal, so the confirmation never offers a
					// Cancel that wouldn't stop it.
					onPrimary={() => void removeNow(device)}
					data-flx="solocrew.devices.remove.confirm-modal"
				/>
			)),
		);
	};
	let list: React.ReactNode;
	if (devices === null && failed) {
		list = (
			<div className={styles.row} data-flx="solocrew.devices.device-list.row">
				<p className={styles.problem} data-flx="solocrew.devices.device-list.problem">
					{i18n._(M.STATE_FAILED_DESCRIPTOR)}
				</p>
				<Button variant="secondary" small onClick={load} data-flx="solocrew.devices.device-list.button.load">
					{i18n._(TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		);
	} else if (devices === null) {
		list = <Spinner data-flx="solocrew.devices.device-list.spinner" />;
	} else if (devices.length === 0) {
		list = (
			<p className={styles.description} data-flx="solocrew.devices.device-list.description">
				{i18n._(M.NO_DEVICES_DESCRIPTOR)}
			</p>
		);
	} else {
		list = devices.map((device) => (
			<DeviceRow
				key={`${device.id}:${checks}`}
				desktop={desktop}
				device={device}
				onRemove={() => void remove(device)}
				removing={removing === device.id}
				canRemove={removing === null}
				data-flx="solocrew.devices.device-list.device-row"
			/>
		));
	}
	return (
		<section className={styles.section} data-flx="solocrew.devices.device-list.section">
			<p className={styles.description} data-flx="solocrew.devices.device-list.description--2">
				{i18n._(M.DEVICES_DESCRIPTION_DESCRIPTOR)}
			</p>
			{notice !== null && (
				<div className={styles.choice} role="status" data-flx="solocrew.devices.device-list.choice">
					{'error' in notice ? (
						<p className={styles.problem} data-flx="solocrew.devices.device-list.problem--2">
							{i18n._(M.REMOVE_FAILED_DESCRIPTOR, {name: notice.name, reason: notice.error})}
						</p>
					) : (
						<>
							<p className={styles.description} data-flx="solocrew.devices.device-list.description--3">
								{i18n._(M.DEVICE_REMOVED_DESCRIPTOR, {name: notice.name})}
							</p>
							{notice.keyLeft !== null && (
								<KeyLeftNote
									name={notice.name}
									keyLeft={notice.keyLeft}
									data-flx="solocrew.devices.device-list.key-left-note"
								/>
							)}
						</>
					)}
				</div>
			)}
			{sync !== null && offersConnecting(sync, devices) && (
				<NotSyncedLine desktop={desktop} sync={sync} data-flx="solocrew.devices.device-list.not-synced-line" />
			)}
			{list}
			<div className={styles.actions} data-flx="solocrew.devices.device-list.actions">
				<Button small onClick={onAdd} data-flx="solocrew.devices.device-list.button.add">
					{i18n._(M.ADD_DEVICE_DESCRIPTOR)}
				</Button>
			</div>
		</section>
	);
});

/** The Devices tab: the paired Macs, or Add a Device while one is being added. */
export function DevicesPage({desktop, bots}: Omit<DeviceListProps, 'onAdd'>) {
	const [adding, setAdding] = useState(false);
	// Back from adding, the list is read and checked afresh.
	const back = () => setAdding(false);
	return adding ? (
		<AddDeviceForm
			desktop={desktop}
			onBack={back}
			onDone={back}
			data-flx="solocrew.devices.devices-page.add-device-form"
		/>
	) : (
		<DeviceList
			desktop={desktop}
			bots={bots}
			onAdd={() => setAdding(true)}
			data-flx="solocrew.devices.devices-page.device-list"
		/>
	);
}
