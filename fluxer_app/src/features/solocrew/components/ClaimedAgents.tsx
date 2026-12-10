// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the OpenClaw and Hermes agents SoloCrew was told about, on the Agents tab of SoloCrew settings
// (SoloCrewContract's claimed agents): each with its gateway's status from the latest scan of its Mac,
// asked for every 15 seconds while the tab is open, and Remove from SoloCrew; and Add existing agents, the
// page that scans a Mac and records the agents checked there. Nothing on that Mac changes either way. An
// OpenClaw agent whose bot is on this server also has Add to a community, whose page adds that bot to a
// community with a channel of its own and changes the one OpenClaw setting that lets it answer there.

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import {Endpoints} from '@app/features/app/constants/Endpoints';
import type {PublicAppData} from '@app/features/auth/components/pages/oauth_authorize_page/OAuthAuthorizePageShared';
import Authentication from '@app/features/auth/state/Authentication';
import Guilds from '@app/features/guild/state/Guilds';
import {BACK_DESCRIPTOR, TRY_AGAIN_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import {http} from '@app/features/platform/transport/RestTransport';
import {failureCode} from '@app/features/platform/utils/ResponseInspection';
import {
	type ClaimedLine,
	type CrewAccount,
	type CrewJoinStep,
	CrewJoinStopped,
	checkedPicks,
	claimedLine,
	crewAccount,
	crewJoin,
	crewOf,
	discordAccounts,
	HARNESS_NAMES,
	joinPageState,
	pickKey,
	platformLine,
} from '@app/features/solocrew/AgentClaims';
import {addableCrews, CrewChoice, permissionNames} from '@app/features/solocrew/components/CreateAgentForm';
import {deviceLabel, useDevices} from '@app/features/solocrew/components/Devices';
import {
	currentAccount,
	currentApiUrl,
	openChannel,
	ownerAndServer,
	withSignedInPost,
} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {describeSetupError, errorReason, isChannelName} from '@app/features/solocrew/SpriteSetup';
import {pollSequentially} from '@app/features/solocrew/SpriteStatus';
import {Button} from '@app/features/ui/button/Button';
import {Checkbox} from '@app/features/ui/checkbox/Checkbox';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import Users from '@app/features/user/state/Users';
import {APIErrorCodes} from '@fluxer/constants/src/ApiErrorCodes';
import {GuildFeatures} from '@fluxer/constants/src/GuildConstants';
import {
	type SoloCrewClaimedAgent,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewGateway,
	type SoloCrewGatewayHarness,
	type SoloCrewGatewayPlatform,
	type SoloCrewScan,
	type SoloCrewState,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n, MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {clsx} from 'clsx';
import {observer} from 'mobx-react-lite';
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

/** What Add to a community's page is opened with: the claimed agent, and its account and gateway from the latest scan. */
export interface CrewJoinTarget extends CrewAccount {
	readonly id: string;
	/** The gateway's Discord accounts, with the agents each serves, which an older OpenClaw drops a moment. */
	readonly accounts: ReturnType<typeof discordAccounts>;
}

interface ClaimedAgentRowProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly record: SoloCrewClaimedAgent;
	/** Its device as the user knows it. */
	readonly deviceName: string;
	readonly line: ClaimedLine;
	/** Its gateway in the latest scan of its Mac, once one listed it. */
	readonly gateway: SoloCrewGateway | undefined;
	readonly onState: (state: SoloCrewState) => void;
	readonly onJoin: (target: CrewJoinTarget) => void;
}

/**
 * A claimed agent: its status, folder and platforms, its community once it is added to one or Add to a
 * community while its bot is on this server, and Remove from SoloCrew.
 */
const ClaimedAgentRow = observer(function ClaimedAgentRow({
	desktop,
	record,
	deviceName,
	line,
	gateway,
	onState,
	onJoin,
}: ClaimedAgentRowProps) {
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
	const {guildId, channelId} = record;
	const crewName = guildId === undefined ? '' : (Guilds.getGuild(guildId)?.name ?? guildId);
	const crew = crewOf(record, currentAccount());
	const account = crew === 'open' ? crewAccount(line.platforms) : null;
	// Removing it from SoloCrew leaves its bot in the community and the OpenClaw setting as they are.
	const body =
		guildId === undefined
			? i18n._(M.UNCLAIM_BODY_DESCRIPTOR, {name: record.name})
			: i18n._(M.UNCLAIM_JOINED_BODY_DESCRIPTOR, {name: record.name, crew: crewName});
	const confirm = () =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.UNCLAIM_TITLE_DESCRIPTOR, {name: record.name})}
					description={body}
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
	// Not removed while a try adds it to a crew: without its record, what that try then made on the server
	// couldn't be resumed or tracked.
	const joining = crewJoin.setup.running && crewJoin.claimId === record.id;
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
			{crew === 'joined' && (
				<p className={styles.description} data-flx="solocrew.claimed-agents.claimed-agent-row.crew">
					{i18n._(M.IN_CREW_DESCRIPTOR, {crew: crewName})}
				</p>
			)}
			{crew === 'elsewhere' && (
				<p className={styles.description} data-flx="solocrew.claimed-agents.claimed-agent-row.crew-elsewhere">
					{i18n._(M.CREW_ELSEWHERE_DESCRIPTOR, {joined: String(record.joined === true), ...ownerAndServer(record)})}
				</p>
			)}
			{refused !== null && (
				<p className={styles.problem} role="alert" data-flx="solocrew.claimed-agents.claimed-agent-row.problem--2">
					{i18n._(M.UNCLAIM_FAILED_DESCRIPTOR, {name: record.name, reason: refused})}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.claimed-agents.claimed-agent-row.actions">
				{crew === 'joined' && guildId !== undefined && channelId !== undefined && (
					<Button
						variant="secondary"
						small
						aria-describedby={nameId}
						onClick={() => openChannel(guildId, channelId)}
						data-flx="solocrew.claimed-agents.claimed-agent-row.button.open-channel"
					>
						{i18n._(M.OPEN_CHANNEL_DESCRIPTOR)}
					</Button>
				)}
				{account !== null && (
					<Button
						small
						// Open while a try for it runs too: its page shows how far it got.
						aria-describedby={`${nameId} ${lineId}`}
						onClick={() =>
							onJoin({id: record.id, ...account, accounts: gateway === undefined ? [] : discordAccounts(gateway)})
						}
						data-flx="solocrew.claimed-agents.claimed-agent-row.button.join"
					>
						{i18n._(M.JOIN_CREW_DESCRIPTOR)}
					</Button>
				)}
				<Button
					variant="secondary"
					small
					submitting={removing}
					disabled={joining}
					aria-describedby={`${nameId} ${lineId}`}
					onClick={confirm}
					data-flx="solocrew.claimed-agents.claimed-agent-row.button.remove"
				>
					{i18n._(M.REMOVE_FROM_SOLOCREW_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
});

interface ClaimedAgentsProps {
	readonly desktop: SoloCrewDesktopAPI;
	readonly claimed: ReadonlyArray<SoloCrewClaimedAgent>;
	/** Puts the state the Mac app returns into the window's. */
	readonly onState: (state: SoloCrewState) => void;
	/** Opens Add to a community's page for a claimed agent, in the tab's place. */
	readonly onJoin: (target: CrewJoinTarget) => void;
}

/**
 * The claimed agents, under the Claude agents on the Agents tab. Each Mac one is on is scanned when the
 * tab opens, a paired device once the paired devices are read, and every 15 seconds while the tab stays
 * open, and each agent shows that Mac's latest scan.
 */
export function ClaimedAgents({desktop, claimed, onState, onJoin}: ClaimedAgentsProps) {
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
			{claimed.map((record) => {
				const scan = scans.get(record.device);
				return (
					<ClaimedAgentRow
						key={record.id}
						desktop={desktop}
						record={record}
						deviceName={deviceLabel(i18n, devices, record.device)}
						line={removed(record.device) ? ON_REMOVED_DEVICE : claimedLine(record, scan)}
						gateway={
							scan?.outcome === 'scanned' ? scan.gateways.find((each) => each.label === record.gateway) : undefined
						}
						onState={onState}
						onJoin={onJoin}
						data-flx="solocrew.claimed-agents.claimed-agent-row"
					/>
				);
			})}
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

/** The bot as the server has it: its name, and whether the signed-in user may add it to a community. */
type BotRead =
	| {readonly status: 'reading'}
	| {readonly status: 'read'; readonly name: string; readonly addable: boolean}
	| {readonly status: 'failed'; readonly reason: string};

/** Why the last try stopped, and at which step, as the page says it. */
function joinFailure(
	i18n: I18n,
	failure: unknown,
	step: CrewJoinStep | null,
	words: {readonly device: string; readonly crew: string; readonly account: string},
): string {
	if (failure instanceof CrewJoinStopped) {
		const {join} = failure;
		if (join.step === 'reload-mode' && join.found !== null) {
			return i18n._(M.JOIN_RELOAD_MODE_DESCRIPTOR, {mode: join.found});
		}
		// Select keys can't have a hyphen.
		if (join.step === 'account') {
			return i18n._(M.JOIN_ACCOUNT_DESCRIPTOR, {
				found: join.found?.replaceAll('-', '_') ?? 'other',
				account: words.account,
				crew: words.crew,
				said: join.said,
			});
		}
		return i18n._(M.JOIN_STOPPED_DESCRIPTOR, {
			step: join.step.replaceAll('-', '_'),
			device: words.device,
			said: join.said,
		});
	}
	// The server lets only its owner add a bot that isn't public.
	if (failureCode(failure) === APIErrorCodes.BOT_IS_PRIVATE) return i18n._(M.BOT_PRIVATE_DESCRIPTOR);
	const error = describeSetupError(failure);
	return step === 'server'
		? i18n._(M.JOIN_SERVER_FAILED_DESCRIPTOR, {crew: words.crew, error})
		: i18n._(M.SETUP_FAILED_DESCRIPTOR, {error});
}

interface JoinCrewPageProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** The claimed agent as the window has it now. */
	readonly record: SoloCrewClaimedAgent;
	readonly target: CrewJoinTarget;
	readonly onBack: () => void;
}

/**
 * Add to a community, in the Agents tab's place: the community its bot joins (Create an Agent's field, fixed
 * once its channel is made), its bot as the server has it, what happens on the server and on its Mac, said
 * before anything is sent, then the try (crewJoin), its steps, what OpenClaw said, and where it stopped.
 */
export const JoinCrewPage = observer(function JoinCrewPage({desktop, record, target, onBack}: JoinCrewPageProps) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const deviceName = deviceLabel(i18n, devices, record.device);
	const ownerId = Authentication.currentUserId;
	const mine = crewJoin.claimId === record.id;
	// Its record with a channel its last try made but couldn't save, which the next try saves first: made too.
	const unsaved = mine ? crewJoin.setup.unsaved : undefined;
	const made = unsaved === undefined ? record : {...record, ...unsaved};
	const fixedCrew = made.channelId === undefined ? null : (made.guildId ?? null);
	const [picked, setPicked] = useState<string | null>(record.guildId ?? null);
	const crewId = fixedCrew ?? picked;
	const crews = addableCrews(ownerId);
	const crewAllowed = crews.some((guild) => guild.id === crewId);
	const crewNamed = (id: string) => Guilds.getGuild(id)?.name ?? id;
	const crew = crewId === null ? undefined : Guilds.getGuild(crewId);
	const crewName = crewId === null ? '' : crewNamed(crewId);
	// The Discord account and bot of its record once its channel is made, which stay; until then the scan's.
	const {account, botId} =
		made.channelId !== undefined && made.account !== undefined && made.botId !== undefined
			? {account: made.account, botId: made.botId}
			: target;
	// Its channel is named after it, so the server has to take its name, by the crew's rules, unless the
	// channel is made already: a name it refuses would stop every try there.
	const usableName =
		made.channelId !== undefined ||
		isChannelName(record.name, crew?.features.has(GuildFeatures.TEXT_CHANNEL_FLEXIBLE_NAMES) ?? false);
	// The bot as the server has it, read as the page opens and again with Try again after a read that failed.
	const [bot, setBot] = useState<BotRead>({status: 'reading'});
	const [botReads, setBotReads] = useState(0);
	const botProblemId = useId();
	useEffect(() => {
		let latest = true;
		setBot({status: 'reading'});
		http.get<PublicAppData>(Endpoints.OAUTH_PUBLIC_APPLICATION(botId)).then(
			({body}) => latest && setBot({status: 'read', name: body.bot?.username ?? body.name, addable: body.bot_public}),
			(error: unknown) => latest && setBot({status: 'failed', reason: describeSetupError(error)}),
		);
		return () => {
			latest = false;
		};
	}, [botId, botReads]);
	const {claimId, wrote, setup} = crewJoin;
	const page = joinPageState(record, {claimId, wrote, running: setup.running, failure: setup.failure});
	const failure = page === 'stopped' ? crewJoin.setup.failure : null;
	const joined = page === 'joined';
	// A first try invites a bot the page names, so it needs the bot read, and one it may add; a try that made
	// the channel already isn't held up by a read that failed.
	const ready =
		crewId !== null &&
		crewAllowed &&
		usableName &&
		ownerId !== null &&
		(page === 'open' || page === 'stopped') &&
		(bot.status === 'read' ? bot.addable : bot.status === 'failed' && made.channelId !== undefined);
	const add = () => {
		if (!ready || crewId === null || ownerId === null) return;
		void withSignedInPost(ownerId, (post, apiUrl, patch) =>
			crewJoin.join(post, patch, desktop, {
				id: record.id,
				name: record.name,
				account,
				botId,
				guildId: crewId,
				ownerId,
				ownerName: Users.getCurrentUser()?.tag ?? ownerId,
				apiUrl,
			}),
		);
	};
	const list = (items: ReadonlyArray<string>) =>
		formatList(items, {locale: i18n.locale, style: 'long', type: 'conjunction'});
	const accounts = list(target.accounts.map(({account, agents}) => `${account} (${list(agents)})`));
	let label = i18n._(M.JOIN_CREW_DESCRIPTOR);
	if (failure !== null) label = i18n._(TRY_AGAIN_DESCRIPTOR);
	else if (crewId !== null) label = i18n._(M.JOIN_TO_DESCRIPTOR, {crew: crewName});
	const {guildId, channelId} = record;
	return (
		<section className={styles.section} data-flx="solocrew.claimed-agents.join-crew-page.section">
			<div className={styles.actions} data-flx="solocrew.claimed-agents.join-crew-page.actions">
				<Button
					variant="secondary"
					small
					onClick={onBack}
					data-flx="solocrew.claimed-agents.join-crew-page.button.back"
				>
					{i18n._(BACK_DESCRIPTOR)}
				</Button>
			</div>
			<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.intro">
				{i18n._(M.JOIN_CREW_INTRO_DESCRIPTOR, {name: record.name})}
			</p>
			{fixedCrew === null ? (
				<CrewChoice
					crews={crews}
					value={picked}
					onChange={setPicked}
					disabled={page === 'running'}
					description={M.JOIN_CREW_COMMUNITY_DESCRIPTION_DESCRIPTOR}
					none={M.NO_AGENT_COMMUNITIES_DESCRIPTOR}
					data-flx="solocrew.claimed-agents.join-crew-page.crew-choice"
				/>
			) : (
				<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.crew-fixed">
					{i18n._(M.CREW_FIXED_DESCRIPTOR, {crew: crewName})}
				</p>
			)}
			{crewId !== null && !crewAllowed && !joined && (
				<p className={styles.problem} data-flx="solocrew.claimed-agents.join-crew-page.crew-not-allowed">
					{i18n._(M.COMMUNITY_NOT_ALLOWED_DESCRIPTOR, {permissions: permissionNames(i18n)})}
				</p>
			)}
			{bot.status === 'read' && (
				<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.bot">
					{i18n._(M.JOIN_BOT_DESCRIPTOR, {bot: bot.name, id: botId})}
				</p>
			)}
			{bot.status === 'read' && !bot.addable && (
				<p className={styles.problem} data-flx="solocrew.claimed-agents.join-crew-page.bot-private">
					{i18n._(M.BOT_PRIVATE_DESCRIPTOR)}
				</p>
			)}
			{bot.status === 'failed' && (
				<div className={styles.row} data-flx="solocrew.claimed-agents.join-crew-page.bot-failed-row">
					<p id={botProblemId} className={styles.problem} data-flx="solocrew.claimed-agents.join-crew-page.bot-failed">
						{i18n._(M.BOT_READ_FAILED_DESCRIPTOR, {reason: bot.reason})}
					</p>
					<Button
						variant="secondary"
						small
						aria-describedby={botProblemId}
						onClick={() => setBotReads((current) => current + 1)}
						data-flx="solocrew.claimed-agents.join-crew-page.button.read-bot-again"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{crewId !== null && !usableName && !joined && (
				<p className={styles.problem} data-flx="solocrew.claimed-agents.join-crew-page.name-unusable">
					{i18n._(M.JOIN_NAME_UNUSABLE_DESCRIPTOR, {name: record.name, crew: crewName})}
				</p>
			)}
			{crewId !== null && !joined && (
				<>
					<h3 className={styles.heading} data-flx="solocrew.claimed-agents.join-crew-page.heading">
						{i18n._(M.WHAT_HAPPENS_DESCRIPTOR)}
					</h3>
					<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.server-part">
						{i18n._(M.JOIN_SERVER_PART_DESCRIPTOR, {crew: crewName, name: record.name})}
					</p>
					<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.device-part">
						{i18n._(M.JOIN_DEVICE_PART_DESCRIPTOR, {device: deviceName, account, crew: crewName})}
					</p>
					<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.reload-note">
						{i18n._(M.JOIN_RELOAD_NOTE_DESCRIPTOR, {accounts})}
					</p>
				</>
			)}
			{page === 'running' && crewJoin.step !== null && (
				<div className={styles.row} data-flx="solocrew.claimed-agents.join-crew-page.progress">
					<Spinner data-flx="solocrew.claimed-agents.join-crew-page.spinner" />
					<p className={styles.description} role="status" data-flx="solocrew.claimed-agents.join-crew-page.step">
						{i18n._(M.JOIN_STEP_DESCRIPTOR, {step: crewJoin.step, device: deviceName, crew: crewName})}
					</p>
				</div>
			)}
			{page === 'busy' && (
				<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.busy">
					{i18n._(M.JOIN_BUSY_DESCRIPTOR)}
				</p>
			)}
			{mine && crewJoin.checked !== null && crewJoin.checked !== '' && (
				<p className={clsx(styles.description, styles.said)} data-flx="solocrew.claimed-agents.join-crew-page.checked">
					{i18n._(M.JOIN_CHECKED_DESCRIPTOR, {said: crewJoin.checked})}
				</p>
			)}
			{failure !== null && (
				<p
					className={clsx(styles.problem, styles.said)}
					role="alert"
					data-flx="solocrew.claimed-agents.join-crew-page.failure"
				>
					{joinFailure(i18n, failure, crewJoin.step, {
						device: deviceName,
						// The crew the try was for, which its first save recorded, whatever the field shows now.
						crew: record.guildId === undefined ? crewName : crewNamed(record.guildId),
						account,
					})}
				</p>
			)}
			{failure instanceof CrewJoinStopped && crewJoin.step === 'checking' && (
				<p className={styles.description} data-flx="solocrew.claimed-agents.join-crew-page.nothing-sent">
					{i18n._(M.JOIN_NOTHING_SENT_DESCRIPTOR, {device: deviceName})}
				</p>
			)}
			{joined && (
				<p className={styles.description} role="status" data-flx="solocrew.claimed-agents.join-crew-page.joined">
					{i18n._(M.JOINED_DESCRIPTOR, {name: record.name, crew: crewName})}
				</p>
			)}
			{joined && mine && crewJoin.wrote !== null && crewJoin.wrote !== '' && (
				<p className={clsx(styles.description, styles.said)} data-flx="solocrew.claimed-agents.join-crew-page.wrote">
					{i18n._(M.JOIN_WROTE_DESCRIPTOR, {said: crewJoin.wrote})}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.claimed-agents.join-crew-page.actions--2">
				{joined && guildId !== undefined && channelId !== undefined && (
					<Button
						small
						onClick={() => openChannel(guildId, channelId)}
						data-flx="solocrew.claimed-agents.join-crew-page.button.open-channel"
					>
						{i18n._(M.OPEN_CHANNEL_DESCRIPTOR)}
					</Button>
				)}
				{!joined && (
					<Button
						small
						submitting={page === 'running'}
						disabled={!ready}
						onClick={add}
						data-flx="solocrew.claimed-agents.join-crew-page.button.add"
					>
						{label}
					</Button>
				)}
			</div>
		</section>
	);
});
