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
import type {MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {clsx} from 'clsx';
import type React from 'react';
import {useEffect, useId, useState} from 'react';

/** How long after each scan's answer the Agents tab scans that Mac again. */
const SCAN_POLL_MS = 15_000;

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

/** Scans a Mac, saying why as a failed scan when the call itself fails, so nothing stays on Checking…. */
function scanOf(desktop: SoloCrewDesktopAPI, device: SoloCrewDevice): Promise<SoloCrewScan> {
	return desktop
		.scanAgents(device, currentApiUrl())
		.catch((error: unknown): SoloCrewScan => ({outcome: 'failed', reason: errorReason(error)}));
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
	readonly device: string;
	readonly line: ClaimedLine;
	readonly onState: (state: SoloCrewState) => void;
}

/** A claimed agent: its status, folder and platforms, and Remove from SoloCrew. */
function ClaimedAgentRow({desktop, record, device, line, onState}: ClaimedAgentRowProps) {
	const {i18n} = useLingui();
	// Its name, which describes its Remove from SoloCrew among the other agents'.
	const nameId = useId();
	const [removing, setRemoving] = useState(false);
	const [refused, setRefused] = useState<string | null>(null);
	const remove = async () => {
		setRemoving(true);
		setRefused(null);
		try {
			onState(await desktop.unclaimAgent(record.id));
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
	let problem: string | null = null;
	if (line.reason !== null) {
		if (line.status === 'unreachable') problem = i18n._(M.SCAN_UNREACHABLE_DESCRIPTOR, {device, reason: line.reason});
		else if (line.status === 'failed') problem = i18n._(M.SCAN_FAILED_DESCRIPTOR, {reason: line.reason});
		else problem = i18n._(M.GATEWAY_UNREADABLE_DESCRIPTOR, {reason: line.reason});
	}
	return (
		<div className={styles.choice} data-flx="solocrew.claimed-agents.claimed-agent-row.choice">
			<div className={styles.row} data-flx="solocrew.claimed-agents.claimed-agent-row.row">
				<span className={clsx(styles.dot, status.dot)} data-flx="solocrew.claimed-agents.claimed-agent-row.dot" />
				<h4 id={nameId} className={styles.heading} data-flx="solocrew.claimed-agents.claimed-agent-row.heading">
					{record.name}
				</h4>
			</div>
			<p className={styles.description} data-flx="solocrew.claimed-agents.claimed-agent-row.description">
				{HARNESS_NAMES[record.harness]} · {device} · {record.gateway} · {i18n._(status.label)}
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
					aria-describedby={nameId}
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
 * tab opens and every 15 seconds while it stays open, and each agent shows that Mac's latest scan.
 */
export function ClaimedAgents({desktop, claimed, onState}: ClaimedAgentsProps) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const [scans, setScans] = useState<ReadonlyMap<SoloCrewDevice, SoloCrewScan>>(new Map());
	const removed = (device: SoloCrewDevice) =>
		device !== THIS_MAC && devices !== null && !devices.some((each) => each.id === device);
	const scanned = [...new Set(claimed.map((record) => record.device))].filter((device) => !removed(device));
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
					device={deviceLabel(i18n, devices, record.device)}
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
	readonly onState: (state: SoloCrewState) => void;
	/** Back to the Agents tab's list, also once the agents are added. */
	readonly onDone: () => void;
}

/**
 * Add existing agents, in the Agents tab's place: the chosen Mac is scanned at once, its gateways and
 * their agents are listed, and Add records the ones checked (claimAgents), after which the list shows them.
 */
export function AddExistingAgents({desktop, onState, onDone}: AddExistingAgentsProps) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const [device, setDevice] = useState<SoloCrewDevice | null>(null);
	// Bumped by Scan again.
	const [scans, setScans] = useState(0);
	// The last scan's answer, with the Mac and the Scan again it was for: only the chosen Mac's latest
	// scan shows, so another Mac's agents are never listed, or added, under this one.
	const [answered, setAnswered] = useState<{readonly asked: string; readonly scan: SoloCrewScan} | null>(null);
	const asked = `${device}\n${scans}`;
	const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
	const [adding, setAdding] = useState(false);
	const [refused, setRefused] = useState<string | null>(null);
	useEffect(() => {
		if (device === null) return;
		// An answer that comes after another Mac was chosen, or Scan again pressed, is dropped.
		let latest = true;
		void scanOf(desktop, device).then((scan) => latest && setAnswered({asked: `${device}\n${scans}`, scan}));
		return () => {
			latest = false;
		};
	}, [desktop, device, scans]);
	// null while the chosen Mac's scan runs.
	const scan = answered?.asked === asked ? answered.scan : null;
	const picks = checkedPicks(scan, checked);
	const scanning = device !== null && scan === null;
	const choose = (next: SoloCrewDevice) => {
		setDevice(next);
		setChecked(new Set());
		setRefused(null);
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
			onState(await desktop.claimAgents(device, picks));
			onDone();
		} catch (error) {
			setRefused(errorReason(error));
		} finally {
			setAdding(false);
		}
	};
	const where = device === null ? '' : deviceLabel(i18n, devices, device);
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
	} else if (scan?.outcome === 'unreachable') {
		results = (
			<p className={styles.problem} data-flx="solocrew.claimed-agents.add-existing-agents.problem">
				{i18n._(M.SCAN_UNREACHABLE_DESCRIPTOR, {device: where, reason: scan.reason})}
			</p>
		);
	} else if (scan?.outcome === 'failed') {
		results = (
			<p className={styles.problem} data-flx="solocrew.claimed-agents.add-existing-agents.problem--2">
				{i18n._(M.SCAN_FAILED_DESCRIPTOR, {reason: scan.reason})}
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
			<div key={gateway.label} className={styles.choice} data-flx="solocrew.claimed-agents.add-existing-agents.choice">
				<h3 className={styles.heading} data-flx="solocrew.claimed-agents.add-existing-agents.heading">
					{HARNESS_NAMES[gateway.harness]} · {gateway.label} · {i18n._(STATUSES[gateway.state].label)}
				</h3>
				{gateway.problem !== null && (
					<p className={styles.problem} data-flx="solocrew.claimed-agents.add-existing-agents.problem--3">
						{i18n._(M.GATEWAY_UNREADABLE_DESCRIPTOR, {reason: gateway.reason ?? ''})}
					</p>
				)}
				{gateway.agents.map((agent) => {
					const key = pickKey(gateway.label, agent.key);
					const added = agent.claimed !== null;
					return (
						<div
							key={agent.key}
							className={styles.choice}
							data-flx="solocrew.claimed-agents.add-existing-agents.choice--2"
						>
							<Checkbox
								checked={!added && checked.has(key)}
								disabled={added || adding}
								onChange={(on) => check(key, on)}
								data-flx="solocrew.claimed-agents.add-existing-agents.checkbox"
							>
								<span className={styles.row} data-flx="solocrew.claimed-agents.add-existing-agents.name-row">
									<span data-flx="solocrew.claimed-agents.add-existing-agents.name">{agent.name}</span>
									{added && (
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
						disabled={scanning || adding}
						onClick={() => {
							setRefused(null);
							setScans((current) => current + 1);
						}}
						data-flx="solocrew.claimed-agents.add-existing-agents.button.scan-again"
					>
						{i18n._(M.SCAN_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
		</section>
	);
}
