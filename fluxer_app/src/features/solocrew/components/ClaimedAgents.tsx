// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the OpenClaw and Hermes agents SoloCrew was told about, on the Agents tab of SoloCrew settings
// (SoloCrewContract's claimed agents): each with its gateway's status from the latest scan of its Mac,
// asked for every 15 seconds while the tab is open, and Remove from SoloCrew; and Add existing agents, the
// page that scans a Mac and records the agents checked there. Nothing on that Mac changes either way.

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import {BACK_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {
	type ClaimedLine,
	checkedPicks,
	claimedLine,
	HARNESS_NAMES,
	pickKey,
	platformLine,
} from '@app/features/solocrew/AgentClaims';
import {deviceLabel, useDevices} from '@app/features/solocrew/components/Devices';
import {currentApiUrl} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {pollSequentially} from '@app/features/solocrew/SpriteStatus';
import {Button} from '@app/features/ui/button/Button';
import {Checkbox} from '@app/features/ui/checkbox/Checkbox';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {
	type SoloCrewClaimedAgent,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewGatewayHarness,
	type SoloCrewGatewayPlatform,
	type SoloCrewScan,
	type SoloCrewState,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n, MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {clsx} from 'clsx';
import type React from 'react';
import {useEffect, useId, useState} from 'react';

/** How long after each scan's answer the Agents tab scans that Mac again. */
const SCAN_POLL_MS = 15_000;

/** The most picks one claimAgents call takes (1 to 50, as SoloCrewContract says): Add sends more in turns. */
const CLAIM_PICKS_MAX = 50;

/** What each status says, and its dot's colour. */
const STATUSES: Readonly<Record<ClaimedLine['status'], {label: MessageDescriptor; dot: string | undefined}>> = {
	checking: {label: M.DEVICE_CHECKING_DESCRIPTOR, dot: styles.starting},
	running: {label: M.SPRITE_RUNNING_DESCRIPTOR, dot: styles.running},
	stopped: {label: M.SPRITE_STOPPED_DESCRIPTOR, dot: styles.stopped},
	'not-loaded': {label: M.GATEWAY_NOT_LOADED_DESCRIPTOR, dot: styles.stopped},
	unreachable: {label: M.AGENT_UNREACHABLE_DESCRIPTOR, dot: styles.unreachable},
	failed: {label: M.DEVICE_CHECK_FAILED_DESCRIPTOR, dot: styles.failed},
	'gateway-gone': {label: M.GATEWAY_GONE_DESCRIPTOR, dot: styles.failed},
	'agent-gone': {label: M.AGENT_LEFT_GATEWAY_DESCRIPTOR, dot: styles.failed},
};

/** An agent on a device removed since: the Mac app no longer reaches it, as its device line says. */
const ON_REMOVED_DEVICE: ClaimedLine = {status: 'unreachable', reason: null, platforms: null};

// The scan of each Mac under way and the server it asks about, which the Agents tab's list and Add
// existing agents share: a poller stopped when the list closes can't call its scan off, so a list opened
// again, or the add page, while that scan is pending waits for it rather than scanning the Mac a second
// time at once. Its answer says which Discord accounts are on that server, so one for the server the
// window was signed in to before is waited for and then the Mac is scanned anew.
// ponytail: module-level, as there is one settings window.
const scansUnderWay = new Map<SoloCrewDevice, {readonly apiUrl: string; readonly scan: Promise<SoloCrewScan>}>();

/**
 * Scans a Mac, or waits for its scan under way for the same server, saying why as a failed scan when the
 * call itself fails, so nothing stays on Checking….
 */
function scanOf(desktop: SoloCrewDesktopAPI, device: SoloCrewDevice): Promise<SoloCrewScan> {
	const apiUrl = currentApiUrl();
	const underWay = scansUnderWay.get(device);
	if (underWay?.apiUrl === apiUrl) return underWay.scan;
	// One for another server: its .finally has removed it once it settles, so the Mac still has one call
	// at a time.
	if (underWay !== undefined) return underWay.scan.then(() => scanOf(desktop, device));
	const scan = desktop
		.scanAgents(device, apiUrl)
		.catch((error: unknown): SoloCrewScan => ({outcome: 'failed', reason: errorReason(error)}))
		.finally(() => scansUnderWay.delete(device));
	scansUnderWay.set(device, {apiUrl, scan});
	return scan;
}

// fork: a claim or a removal goes on after the settings window that asked for it closes (a claim scans
// its Mac first, which can take 30 seconds), so a window opened before it ends reads the settings once it
// has (recordsSettled), with what it recorded, as the Devices list reads the devices after a removal.
// ponytail: module-level, as there is one settings window.
let recordsUnderWay: Promise<unknown> = Promise.resolve();

/** Marks a claim or a removal as under way until it settles, and returns it. */
function changing<T>(call: Promise<T>): Promise<T> {
	// Never rejects, so it always settles; an earlier call still under way stays waited for, and no
	// answer is kept once they have.
	recordsUnderWay = Promise.all([recordsUnderWay, call.catch(() => undefined)]).then(() => undefined);
	return call;
}

/**
 * Settles once no claim or removal is under way, waiting too for one marked meanwhile, such as the next
 * 50 agents of an Add.
 */
export async function recordsSettled(): Promise<void> {
	let waited: Promise<unknown>;
	do {
		waited = recordsUnderWay;
		await waited;
	} while (waited !== recordsUnderWay);
}

/**
 * Why a scan's answer is a problem, under a claimed agent and on the add page: its Mac can't be reached
 * (named as the user knows it), its scan failed, or, for any other status, its gateway's config can't be
 * read.
 */
function problemText(i18n: I18n, status: ClaimedLine['status'], reason: string, deviceName: string): string {
	if (status === 'unreachable') return i18n._(M.SCAN_UNREACHABLE_DESCRIPTOR, {device: deviceName, reason});
	if (status === 'failed') return i18n._(M.SCAN_FAILED_DESCRIPTOR, {reason});
	return i18n._(M.GATEWAY_UNREADABLE_DESCRIPTOR, {reason});
}

/** Where an agent works, or that its harness decides it, and its platforms, a line each. */
function AgentFacts({
	harness,
	mainFolder,
	platforms,
}: {
	harness: SoloCrewGatewayHarness;
	mainFolder: string | null;
	platforms: ReadonlyArray<SoloCrewGatewayPlatform> | null;
}) {
	const {i18n} = useLingui();
	const words = {
		off: i18n._(M.PLATFORM_OFF_DESCRIPTOR),
		onThisServer: i18n._(M.ON_SOLOCREW_DESCRIPTOR),
		state: (state: string) => i18n._(M.PLATFORM_STATE_DESCRIPTOR, {state}),
	};
	return (
		<>
			<p className={styles.description} data-flx="solocrew.claimed-agents.agent-facts.description">
				{mainFolder ?? i18n._(M.FOLDER_BY_HARNESS_DESCRIPTOR, {harness: HARNESS_NAMES[harness]})}
			</p>
			{platforms?.map((platform, index) => (
				// ponytail: by position, as a scan lists them; nothing keeps a platform's state between scans.
				<p key={index} className={styles.description} data-flx="solocrew.claimed-agents.agent-facts.description--2">
					{platformLine(platform, words)}
				</p>
			))}
		</>
	);
}

/**
 * Scans one Mac when it shows and 15 seconds after each answer, never while its call is pending. One
 * for each Mac, so another Mac coming or going never restarts its polling.
 */
function DeviceScan({
	desktop,
	device,
	onScan,
}: {
	desktop: SoloCrewDesktopAPI;
	device: SoloCrewDevice;
	onScan: (device: SoloCrewDevice, scan: SoloCrewScan) => void;
}) {
	useEffect(
		() =>
			pollSequentially(
				() => scanOf(desktop, device),
				(scan) => onScan(device, scan),
				SCAN_POLL_MS,
			),
		[desktop, device],
	);
	return null;
}

interface ClaimedAgentRowProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly record: SoloCrewClaimedAgent;
	/** Its device as the user knows it. */
	readonly deviceName: string;
	readonly line: ClaimedLine;
	readonly onState: (state: SoloCrewState) => void;
}

/** A claimed agent: its status, folder and platforms, and Remove from SoloCrew. */
function ClaimedAgentRow({desktop, record, deviceName, line, onState}: ClaimedAgentRowProps) {
	const {i18n} = useLingui();
	// Its name, and the line with its harness, device, gateway and status, which describe its Remove from
	// SoloCrew among the other agents', as two can share a name on different gateways.
	const nameId = useId();
	const lineId = useId();
	const [removing, setRemoving] = useState(false);
	const [refused, setRefused] = useState<string | null>(null);
	const remove = async () => {
		setRemoving(true);
		setRefused(null);
		try {
			onState(await changing(desktop.unclaimAgent(record.id)));
		} catch (error) {
			setRefused(errorReason(error));
			// The list shows what is recorded now: a record forgotten already goes from it.
			void desktop.state().then(onState, () => undefined);
		} finally {
			setRemoving(false);
		}
	};
	const confirm = () =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.UNCLAIM_TITLE_DESCRIPTOR, {name: record.name})}
					description={i18n._(M.UNCLAIM_BODY_DESCRIPTOR, {name: record.name})}
					primaryText={i18n._(M.REMOVE_FROM_SOLOCREW_DESCRIPTOR)}
					primaryVariant="danger"
					// Closes at once and the agent's button shows the removal, as removing a device does.
					onPrimary={() => void remove()}
					data-flx="solocrew.claimed-agents.confirm.confirm-modal"
				/>
			)),
		);
	const status = STATUSES[line.status];
	const problem = line.reason === null ? null : problemText(i18n, line.status, line.reason, deviceName);
	return (
		<div className={styles.choice} data-flx="solocrew.claimed-agents.claimed-agent-row.choice">
			<div className={styles.row} data-flx="solocrew.claimed-agents.claimed-agent-row.row">
				<span className={clsx(styles.dot, status.dot)} data-flx="solocrew.claimed-agents.claimed-agent-row.dot" />
				<h4 id={nameId} className={styles.heading} data-flx="solocrew.claimed-agents.claimed-agent-row.heading">
					{record.name}
				</h4>
			</div>
			<p id={lineId} className={styles.description} data-flx="solocrew.claimed-agents.claimed-agent-row.description">
				{HARNESS_NAMES[record.harness]} · {deviceName} · {record.gateway} · {i18n._(status.label)}
			</p>
			{problem !== null && (
				<p className={styles.problem} data-flx="solocrew.claimed-agents.claimed-agent-row.problem">
					{problem}
				</p>
			)}
			<AgentFacts
				harness={record.harness}
				mainFolder={record.mainFolder}
				platforms={line.platforms}
				data-flx="solocrew.claimed-agents.claimed-agent-row.agent-facts"
			/>
			{refused !== null && (
				<p className={styles.problem} role="alert" data-flx="solocrew.claimed-agents.claimed-agent-row.problem--2">
					{i18n._(M.UNCLAIM_FAILED_DESCRIPTOR, {name: record.name, reason: refused})}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.claimed-agents.claimed-agent-row.actions">
				<Button
					variant="secondary"
					small
					submitting={removing}
					aria-describedby={`${nameId} ${lineId}`}
					onClick={confirm}
					data-flx="solocrew.claimed-agents.claimed-agent-row.button.remove"
				>
					{i18n._(M.REMOVE_FROM_SOLOCREW_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
}

interface ClaimedAgentsProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly claimed: ReadonlyArray<SoloCrewClaimedAgent>;
	/** Puts the state the Mac app returns into the window's. */
	readonly onState: (state: SoloCrewState) => void;
}

/**
 * The claimed agents, under the Claude agents on the Agents tab. Each Mac one is on is scanned when the
 * tab opens, a paired device once the paired devices are read, and every 15 seconds while the tab stays
 * open, and each agent shows that Mac's latest scan.
 */
export function ClaimedAgents({desktop, claimed, onState}: ClaimedAgentsProps) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const [scans, setScans] = useState<ReadonlyMap<SoloCrewDevice, SoloCrewScan>>(new Map());
	// Device unreachable only once the paired devices are read; until then its agents show Checking….
	const removed = (device: SoloCrewDevice) =>
		device !== THIS_MAC && devices !== null && !devices.some((each) => each.id === device);
	// This Mac at once, a paired device only once the paired devices are read and still list it, so a Mac
	// being removed (useDevices waits for the removal) or removed since is never scanned.
	const scanned = [...new Set(claimed.map((record) => record.device))].filter(
		(device) => device === THIS_MAC || devices?.some((each) => each.id === device) === true,
	);
	const putScan = (device: SoloCrewDevice, scan: SoloCrewScan) =>
		setScans((current) => new Map(current).set(device, scan));
	return (
		<section className={styles.section} data-flx="solocrew.claimed-agents.section">
			<h3 className={styles.heading} data-flx="solocrew.claimed-agents.heading">
				{i18n._(M.CLAIMED_AGENTS_DESCRIPTOR)}
			</h3>
			{/* putScan only sets state, so the one each poller started with stays right. */}
			{scanned.map((device) => (
				<DeviceScan
					key={device}
					desktop={desktop}
					device={device}
					onScan={putScan}
					data-flx="solocrew.claimed-agents.device-scan"
				/>
			))}
			{claimed.map((record) => (
				<ClaimedAgentRow
					key={record.id}
					desktop={desktop}
					record={record}
					deviceName={deviceLabel(i18n, devices, record.device)}
					line={removed(record.device) ? ON_REMOVED_DEVICE : claimedLine(record, scans.get(record.device))}
					onState={onState}
					data-flx="solocrew.claimed-agents.claimed-agent-row"
				/>
			))}
		</section>
	);
}

interface AddExistingAgentsProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** SoloCrew's records of the claimed agents, as the window has them now: which agents show Added. */
	readonly claimed: ReadonlyArray<SoloCrewClaimedAgent>;
	readonly onState: (state: SoloCrewState) => void;
	/** Back to the Agents tab's list, also once the agents are added. */
	readonly onDone: () => void;
}

/**
 * Add existing agents, in the Agents tab's place: the chosen Mac is scanned at once, its gateways and
 * their agents are listed, and Add records the ones checked (claimAgents), after which the list shows them.
 */
export function AddExistingAgents({desktop, claimed, onState, onDone}: AddExistingAgentsProps) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	// Each gateway's header names its agents' group, as two gateways can each have an agent named alike.
	const groupId = useId();
	const [device, setDevice] = useState<SoloCrewDevice | null>(null);
	// Bumped by every choice of a Mac and by Scan again, each of which scans the chosen Mac anew.
	const [scans, setScans] = useState(0);
	// The chosen Mac's latest scan, null while it runs: only that one is shown and sent, so neither another
	// Mac's agents nor an older scan's are listed, or added, under this one.
	const [scan, setScan] = useState<SoloCrewScan | null>(null);
	const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
	const [adding, setAdding] = useState(false);
	const [refused, setRefused] = useState<string | null>(null);
	useEffect(() => {
		if (device === null) return;
		// An answer that comes after another choice, or Scan again, is dropped.
		let latest = true;
		void scanOf(desktop, device).then((answer) => latest && setScan(answer));
		return () => {
			latest = false;
		};
	}, [desktop, device, scans]);
	// The chosen Mac's agents SoloCrew's records have now, by pick key: Added comes from the records, not
	// the scan, which one begun before a removal or a claim doesn't know (as one the list started can be).
	const added = new Set(
		claimed.filter((record) => record.device === device).map((record) => pickKey(record.gateway, record.agent)),
	);
	const picks = checkedPicks(scan, checked, added);
	const scanning = device !== null && scan === null;
	const scanAgain = () => {
		setScan(null);
		setRefused(null);
		setScans((current) => current + 1);
	};
	// Another Mac (the radio group calls this only when the choice changes): the checks go, and it is scanned.
	const choose = (next: SoloCrewDevice) => {
		setDevice(next);
		setChecked(new Set());
		scanAgain();
	};
	const check = (key: string, on: boolean) =>
		setChecked((current) => {
			const next = new Set(current);
			if (on) next.add(key);
			else next.delete(key);
			return next;
		});
	const add = async () => {
		if (device === null || picks.length === 0) return;
		setAdding(true);
		setRefused(null);
		try {
			// 50 at a time, the most one call takes. One refused part way leaves those the calls before it
			// added, which then show Added (from the records), so Add sends only the rest.
			for (let start = 0; start < picks.length; start += CLAIM_PICKS_MAX) {
				onState(await changing(desktop.claimAgents(device, picks.slice(start, start + CLAIM_PICKS_MAX))));
			}
			onDone();
		} catch (error) {
			setRefused(errorReason(error));
		} finally {
			setAdding(false);
		}
	};
	const deviceName = device === null ? '' : deviceLabel(i18n, devices, device);
	let results: React.ReactNode = null;
	if (scanning) {
		results = (
			<div className={styles.row} data-flx="solocrew.claimed-agents.add-existing-agents.row">
				<Spinner data-flx="solocrew.claimed-agents.add-existing-agents.spinner" />
				<p
					className={styles.description}
					role="status"
					data-flx="solocrew.claimed-agents.add-existing-agents.description"
				>
					{i18n._(M.LOOKING_FOR_AGENTS_DESCRIPTOR)}
				</p>
			</div>
		);
	} else if (scan !== null && scan.outcome !== 'scanned') {
		results = (
			<p className={styles.problem} data-flx="solocrew.claimed-agents.add-existing-agents.problem">
				{problemText(i18n, scan.outcome, scan.reason, deviceName)}
			</p>
		);
	} else if (scan?.outcome === 'scanned' && scan.gateways.length === 0) {
		results = (
			<p className={styles.description} data-flx="solocrew.claimed-agents.add-existing-agents.description--2">
				{i18n._(M.NO_GATEWAYS_DESCRIPTOR)}
			</p>
		);
	} else if (scan?.outcome === 'scanned') {
		results = scan.gateways.map((gateway) => (
			<div
				key={gateway.label}
				className={styles.choice}
				role="group"
				// Its header's: labels are letters, digits, `.`, `_` and `-` only, so each makes a valid id.
				aria-labelledby={`${groupId}-${gateway.label}`}
				data-flx="solocrew.claimed-agents.add-existing-agents.choice"
			>
				<h3
					id={`${groupId}-${gateway.label}`}
					className={styles.heading}
					data-flx="solocrew.claimed-agents.add-existing-agents.heading"
				>
					{HARNESS_NAMES[gateway.harness]} · {gateway.label} · {i18n._(STATUSES[gateway.state].label)}
				</h3>
				{gateway.problem !== null && (
					<p className={styles.problem} data-flx="solocrew.claimed-agents.add-existing-agents.problem--3">
						{i18n._(M.GATEWAY_UNREADABLE_DESCRIPTOR, {reason: gateway.reason ?? ''})}
					</p>
				)}
				{gateway.agents.map((agent) => {
					const key = pickKey(gateway.label, agent.key);
					return (
						<div
							key={agent.key}
							className={styles.choice}
							data-flx="solocrew.claimed-agents.add-existing-agents.choice--2"
						>
							<Checkbox
								checked={!added.has(key) && checked.has(key)}
								disabled={added.has(key) || adding}
								onChange={(on) => check(key, on)}
								data-flx="solocrew.claimed-agents.add-existing-agents.checkbox"
							>
								<span className={styles.row} data-flx="solocrew.claimed-agents.add-existing-agents.name-row">
									<span data-flx="solocrew.claimed-agents.add-existing-agents.name">{agent.name}</span>
									{added.has(key) && (
										<span className={styles.mark} data-flx="solocrew.claimed-agents.add-existing-agents.added">
											{i18n._(M.ADDED_DESCRIPTOR)}
										</span>
									)}
								</span>
							</Checkbox>
							<AgentFacts
								harness={gateway.harness}
								mainFolder={agent.mainFolder}
								platforms={agent.platforms}
								data-flx="solocrew.claimed-agents.add-existing-agents.agent-facts"
							/>
						</div>
					);
				})}
			</div>
		));
	}
	return (
		<section className={styles.section} data-flx="solocrew.claimed-agents.add-existing-agents.section">
			<div className={styles.actions} data-flx="solocrew.claimed-agents.add-existing-agents.actions">
				<Button
					variant="secondary"
					small
					disabled={adding}
					onClick={onDone}
					data-flx="solocrew.claimed-agents.add-existing-agents.button.back"
				>
					{i18n._(BACK_DESCRIPTOR)}
				</Button>
			</div>
			<p className={styles.description} data-flx="solocrew.claimed-agents.add-existing-agents.description--3">
				{i18n._(M.CLAIM_INTRO_DESCRIPTOR)}
			</p>
			<h3 className={styles.heading} data-flx="solocrew.claimed-agents.add-existing-agents.heading--2">
				{i18n._(M.DEVICE_DESCRIPTOR)}
			</h3>
			<RadioGroup
				aria-label={i18n._(M.DEVICE_DESCRIPTOR)}
				options={[
					{value: THIS_MAC, name: i18n._(M.THIS_MAC_DESCRIPTOR)},
					...(devices ?? []).map((each) => ({value: each.id, name: each.name})),
				]}
				value={device}
				disabled={adding}
				onChange={choose}
				data-flx="solocrew.claimed-agents.add-existing-agents.radio-group.choose"
			/>
			{results}
			{refused !== null && (
				<p className={styles.problem} role="alert" data-flx="solocrew.claimed-agents.add-existing-agents.problem--4">
					{i18n._(M.CLAIM_REFUSED_DESCRIPTOR, {reason: refused})}
				</p>
			)}
			{device !== null && (
				<div className={styles.actions} data-flx="solocrew.claimed-agents.add-existing-agents.actions--2">
					<Button
						small
						submitting={adding}
						disabled={picks.length === 0}
						onClick={() => void add()}
						data-flx="solocrew.claimed-agents.add-existing-agents.button.add"
					>
						{i18n._(M.ADD_CHECKED_DESCRIPTOR, {count: picks.length})}
					</Button>
					<Button
						variant="secondary"
						small
						// Not disabled while it scans, which would take the keyboard's focus from it.
						submitting={scanning}
						disabled={adding}
						onClick={scanAgain}
						data-flx="solocrew.claimed-agents.add-existing-agents.button.scan-again"
					>
						{i18n._(M.SCAN_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
		</section>
	);
}
