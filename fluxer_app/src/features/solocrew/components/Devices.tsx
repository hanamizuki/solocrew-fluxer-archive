// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's devices, other Macs this one reaches over SSH (SoloCrewContract): the Devices tab of
// SoloCrew settings, and Add a Device, which that tab and the add-a-crew dialog both open. The Mac app
// does the SSH work; the password goes to it for one try and, until then, lives only in this form.

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import {ModalFooterContext} from '@app/features/guild/components/modals/add_guild_modal/shared';
import {
	BACK_DESCRIPTOR,
	DONE_DESCRIPTOR,
	OFFLINE_DESCRIPTOR,
	ONLINE_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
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
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {isConnected, offersConnecting} from '@app/features/solocrew/WorkspaceSync';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {
	type SoloCrewAgent,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceProblem,
	type SoloCrewDeviceReach,
	type SoloCrewDeviceRecord,
	type SoloCrewGit,
	type SoloCrewKeyLeft,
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
	'key-refused': M.PAIR_KEY_REFUSED_DESCRIPTOR,
	'host-key-changed': M.PAIR_HOST_KEY_CHANGED_DESCRIPTOR,
	failed: M.PAIR_FAILED_DESCRIPTOR,
};

export const REACH_LABELS: Readonly<Record<SoloCrewDeviceReach, MessageDescriptor>> = {
	reachable: M.DEVICE_REACHABLE_DESCRIPTOR,
	offline: OFFLINE_DESCRIPTOR,
	'remote-login-off': M.DEVICE_REMOTE_LOGIN_OFF_DESCRIPTOR,
	denied: M.DEVICE_DENIED_DESCRIPTOR,
	'host-key-changed': M.DEVICE_HOST_KEY_CHANGED_DESCRIPTOR,
	failed: M.DEVICE_CHECK_FAILED_DESCRIPTOR,
};

/** Green when this Mac can reach the device, yellow while it checks, grey while offline, else red. */
export function reachDot(reach: SoloCrewDeviceReach | null): string | undefined {
	if (reach === null) return styles.starting;
	if (reach === 'reachable') return styles.running;
	return reach === 'offline' ? styles.stopped : styles.failed;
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
				{i18n._(keyLeft.problem === 'offline' ? M.KEY_LEFT_OFFLINE_DESCRIPTOR : M.KEY_LEFT_DESCRIPTOR, {name})}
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
 * A paired device, its host key fingerprint and whether this Mac can reach it now, asked when it shows
 * (without holding up the list) and again on request; what needs the user is said on a line of its own.
 * Once it is reachable, whether SoloCrew keeps its SoloCrew folder's history, which asking starts unless
 * git is missing there. And Remove.
 */
function DeviceRow({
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
	const [reach, setReach] = useState<SoloCrewDeviceReach | null>(null);
	const [checks, setChecks] = useState(0);
	useEffect(() => {
		let shown = true;
		setReach(null);
		desktop.checkDevice(device.id).then(
			(result) => shown && setReach(result),
			() => shown && setReach('failed'),
		);
		return () => {
			shown = false;
		};
	}, [desktop, device.id, checks]);
	const [git, setGit] = useState<SoloCrewGit | null>(null);
	useEffect(() => {
		setGit(null);
		if (reach !== 'reachable') return;
		let shown = true;
		// Not asked at all, rather than a folder git can't keep a history of: the device went out of reach.
		desktop.deviceGit(device.id).then(
			(result) => shown && setGit(result),
			() => shown && setReach('failed'),
		);
		return () => {
			shown = false;
		};
	}, [desktop, device.id, reach]);
	const quiet = reach === null || reach === 'reachable' || reach === 'offline';
	const label = i18n._(reach === null ? M.DEVICE_CHECKING_DESCRIPTOR : REACH_LABELS[reach]);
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
			<div className={styles.actions} data-flx="solocrew.devices.device-row.actions">
				{((reach !== null && reach !== 'reachable') || (git !== null && git.state !== 'repository')) && (
					<Button
						variant="secondary"
						small
						onClick={() => setChecks((current) => current + 1)}
						data-flx="solocrew.devices.device-row.button.set-checks"
					>
						{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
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
}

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
