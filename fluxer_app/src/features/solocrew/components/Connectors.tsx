// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Connectors section of a config's page on the Configs tab of SoloCrew settings: the MCP servers each Mac's
// config of that name reaches, where each comes from and whether Claude Code reaches it, with Sign in (Claude Code
// signs in itself; the page opens the browser and follows it), Let SoloCrew manage, Remove and Apply, and a page in the
// section's place that adds one from the catalog or pasted (SoloCrewContract's connector calls, ConfigConnectors). It
// never shows a whole address, a header or a variable's value: names, hosts, key names and statuses only.

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import {
	BACK_DESCRIPTOR,
	CANCEL_DESCRIPTOR,
	SIGN_IN_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import {useDebouncedAsyncResource} from '@app/features/platform/hooks/useDebouncedAsyncResource';
import {
	ConfigConnectors,
	type ConnectorRow,
	catalogGroups,
	catalogInput,
	connectorRows,
	listedNames,
	listProblems,
	shownHost,
} from '@app/features/solocrew/ConfigConnectors';
import {appliedRows, checkKey} from '@app/features/solocrew/ConfigsTab';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {pollSequentially} from '@app/features/solocrew/SpriteStatus';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Input, Textarea} from '@app/features/ui/components/form/FormInput';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {
	SOLOCREW_CONNECTOR_CATALOG,
	type SoloCrewCatalogCategory,
	type SoloCrewCatalogConnector,
} from '@fluxer/desktop_ipc/src/SoloCrewConnectorCatalog';
import type {
	SoloCrewConfigApplied,
	SoloCrewConnectorChange,
	SoloCrewConnectorInput,
	SoloCrewDesktopAPI,
	SoloCrewDevice,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n, MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useEffect, useMemo, useRef, useState} from 'react';

/** How often a waiting sign-in is asked about. */
const SIGN_IN_POLL_MS = 2000;
/** How long typing rests before the server pasted is read. */
const PREVIEW_DELAY_MS = 300;
/** The most text the Mac app reads as a pasted server. */
const MAX_PASTED = 64 * 1024;

const STATUS_TEXTS: Readonly<
	Record<'connected' | 'needs-sign-in' | 'not-checked' | 'pending-approval', MessageDescriptor>
> = {
	connected: M.CONNECTOR_CONNECTED_DESCRIPTOR,
	'needs-sign-in': M.CONNECTOR_NEEDS_SIGN_IN_DESCRIPTOR,
	'not-checked': M.CONNECTOR_NOT_CHECKED_DESCRIPTOR,
	'pending-approval': M.CONNECTOR_PENDING_APPROVAL_DESCRIPTOR,
};
const ENTRY_TEXTS: Readonly<Record<NonNullable<ConnectorRow['entry']>, MessageDescriptor>> = {
	missing: M.CONNECTOR_MISSING_DESCRIPTOR,
	removed: M.CONNECTOR_REMOVED_DESCRIPTOR,
	conflict: M.CONNECTOR_CONFLICT_DESCRIPTOR,
};
const CATEGORY_TEXTS: Readonly<Record<SoloCrewCatalogCategory, MessageDescriptor>> = {
	coding: M.CATALOG_CODING_DESCRIPTOR,
	monitoring: M.CATALOG_MONITORING_DESCRIPTOR,
	docs: M.CATALOG_DOCS_DESCRIPTOR,
	design: M.CATALOG_DESIGN_DESCRIPTOR,
	sales: M.CATALOG_SALES_DESCRIPTOR,
	mail: M.CATALOG_MAIL_DESCRIPTOR,
};

/** A config on its Mac whose connectors the section shows. */
export interface ConnectorsConfig {
	readonly device: SoloCrewDevice;
	readonly path: string;
}

/** What the section may change for a config SoloCrew manages: its name's list, and the page's Apply on one Mac. */
export interface ManagedConnectors {
	readonly name: string;
	/** This Mac, then each paired device: the order each Mac's apply is said in. */
	readonly macs: ReadonlyArray<SoloCrewDevice>;
	/** Takes what each Mac's apply wrote, as the page's other applies do. */
	readonly onApplied: (applied: ReadonlyArray<SoloCrewConfigApplied>) => void;
	/** The page's Apply on one Mac, which says on the page why one didn't apply. */
	readonly onApply: (device: SoloCrewDevice) => void;
	/** The Mac one of the page's applies (Apply, Use SoloCrew's) runs on: the others wait. */
	readonly applying: SoloCrewDevice | null;
	/**
	 * The Macs the page's last apply ended on, its instructions' too: their connectors are read again, as an apply writes
	 * them, and what an add's apply came to there is old news.
	 */
	readonly applied: ReadonlyArray<SoloCrewDevice>;
	/** Whether a Mac of the page is still listed: an add waits for it, to be checked against what its configs reach. */
	readonly listing: boolean;
	/** Hands on a change of the list, which applies on every Mac, for a Configs tab that opens before it ends. */
	readonly track: (change: Promise<unknown>) => void;
}

/**
 * A change of the list as the section takes it, refused with the Mac app's error when the call failed. Once saved,
 * the page takes what each Mac's apply wrote, even when the section went away meanwhile.
 */
function settled(
	managed: ManagedConnectors,
	change: Promise<SoloCrewConnectorChange>,
): Promise<SoloCrewConnectorChange> {
	const answer = change.then(
		(done) => {
			if (done.outcome === 'saved') managed.onApplied(done.applied);
			return done;
		},
		(error: unknown): SoloCrewConnectorChange => ({outcome: 'refused', reason: errorReason(error)}),
	);
	managed.track(answer);
	return answer;
}

/** A catalog connector's line, as the window's language says it; the catalog's own English for one without a message. */
function catalogLine(i18n: I18n, entry: SoloCrewCatalogConnector): string {
	const line = M.CATALOG_LINES[entry.id];
	return line === undefined ? entry.description : i18n._(line);
}

/** What the last change of the list came to: why it was refused, or each Mac's apply. */
type ChangeOutcome = {readonly refused: string} | {readonly applied: ReadonlyArray<SoloCrewConfigApplied>};

/**
 * The Connectors section: each config's servers on its Mac (`configs`, This Mac first), each read when it is listed
 * and again after a change or a sign-in, with what can be done with each. Without `managed` (a config SoloCrew
 * doesn't manage), only the list.
 */
export const ConnectorsSection = observer(function ConnectorsSection({
	desktop,
	configs,
	label,
	managed,
}: {
	desktop: SoloCrewDesktopAPI;
	configs: ReadonlyArray<ConnectorsConfig>;
	label: (device: SoloCrewDevice) => string;
	managed?: ManagedConnectors;
}) {
	const {i18n} = useLingui();
	const [store] = useState(() => new ConfigConnectors(desktop));
	const [adding, setAdding] = useState(false);
	// The change of the list under way (one at a time), said meanwhile, and what the last one came to.
	const [doing, setDoing] = useState<string | null>(null);
	const busy = useRef(false);
	const [outcome, setOutcome] = useState<ChangeOutcome | null>(null);
	const shown = useRef(true);
	// Each config once it is listed: a Mac read later joins in when its configs are.
	const keys = configs.map(({device, path}) => checkKey(device, path)).join('\n');
	// Read again too when it comes back to the page (its Mac back in reach): what was read before may be old.
	const shownKeys = useRef(new Set<string>());
	useEffect(() => {
		for (const {device, path} of configs)
			if (!shownKeys.current.has(checkKey(device, path))) void store.read(device, path);
		shownKeys.current = new Set(configs.map(({device, path}) => checkKey(device, path)));
	}, [store, keys]);
	// Leaving the page (another page, tab, or settings closed) cancels a sign-in that still waits.
	useEffect(() => {
		const stop = pollSequentially(store.poll, () => undefined, SIGN_IN_POLL_MS);
		return () => {
			shown.current = false;
			stop();
			store.close();
		};
	}, [store]);
	// The configs the page lists now: a change that ends later reads those, a Mac listed meanwhile too.
	const configsNow = useRef(configs);
	configsNow.current = configs;
	const readAll = () => {
		for (const {device, path} of configsNow.current) void store.read(device, path);
	};
	// The readings of those configs alone: one of a config gone from the page (its Mac's listing failed since) is stale.
	const readings = configs.flatMap(({device, path}) => store.readings.get(checkKey(device, path)) ?? []);
	const applied = managed?.applied;
	useEffect(() => {
		if (applied === undefined || applied.length === 0) return;
		for (const {device, path} of configs) if (applied.includes(device)) void store.read(device, path);
		setOutcome((before) =>
			before !== null && 'applied' in before
				? {applied: before.applied.filter((each) => !applied.includes(each.device))}
				: before,
		);
	}, [store, applied]);
	/** Runs a change of the list, then says what it came to; every config is read again once the list may differ. */
	const change = async (
		what: string,
		run: () => Promise<SoloCrewConnectorChange>,
		refused: (reason: string) => string,
		readAfterRefusal: boolean,
	) => {
		if (managed === undefined || busy.current) return;
		busy.current = true;
		setDoing(what);
		setOutcome(null);
		const answer = await settled(managed, run());
		busy.current = false;
		if (!shown.current) return;
		setDoing(null);
		setOutcome(answer.outcome === 'saved' ? {applied: answer.applied} : {refused: refused(answer.reason)});
		if (answer.outcome === 'saved' || readAfterRefusal) readAll();
	};
	const remove = (connector: string) => {
		if (managed === undefined) return;
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.REMOVE_CONNECTOR_TITLE_DESCRIPTOR, {name: connector})}
					description={i18n._(M.REMOVE_CONNECTOR_DESCRIPTION_DESCRIPTOR, {config: managed.name})}
					primaryText={i18n._(M.REMOVE_CONNECTOR_DESCRIPTOR)}
					primaryVariant="danger"
					// Closes at once: the section says what the removal comes to.
					onPrimary={() =>
						void change(
							i18n._(M.REMOVING_CONNECTOR_DESCRIPTOR, {name: connector}),
							() => desktop.removeConnector(managed.name, connector),
							(reason) => i18n._(M.REMOVE_CONNECTOR_FAILED_DESCRIPTOR, {name: connector, reason}),
							false,
						)
					}
					data-flx="solocrew.connectors.remove.confirm-modal"
				/>
			)),
		);
	};
	// A refused adoption may have put the server on the list already (its record couldn't be written there): read again.
	const adopt = (device: SoloCrewDevice, path: string, server: string, name: string) =>
		void change(
			i18n._(M.ADOPTING_CONNECTOR_DESCRIPTOR, {name}),
			() => desktop.adoptConnector(device, path, server),
			(reason) => i18n._(M.ADOPT_CONNECTOR_FAILED_DESCRIPTOR, {name, reason}),
			true,
		);
	// An add is checked against the list's names and the addresses its configs reach as last read: it waits, on this page
	// and the add page, for each Mac's configs to be listed and each config's first reading.
	const read =
		managed?.listing !== true && configs.every(({device, path}) => store.readings.has(checkKey(device, path)));
	if (managed !== undefined && adding) {
		return (
			<>
				<h3 className={styles.heading} data-flx="solocrew.connectors.connectors-section.heading">
					{i18n._(M.CONNECTORS_DESCRIPTOR)}
				</h3>
				<AddConnector
					desktop={desktop}
					managed={managed}
					listed={listedNames(readings)}
					ready={read}
					onBack={() => setAdding(false)}
					onAdded={(applied) => {
						if (!shown.current) return;
						setAdding(false);
						setOutcome({applied});
						readAll();
					}}
					data-flx="solocrew.connectors.connectors-section.add-connector"
				/>
			</>
		);
	}
	const failures =
		outcome !== null && 'applied' in outcome && managed !== undefined
			? appliedRows(outcome.applied, managed.macs).filter((row) => row.outcome !== 'applied')
			: [];
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.connectors.connectors-section.heading--2">
				{i18n._(M.CONNECTORS_DESCRIPTOR)}
			</h3>
			{/* A config SoloCrew doesn't manage has its page say that SoloCrew changes nothing there. */}
			{managed !== undefined && (
				<p className={styles.description} data-flx="solocrew.connectors.connectors-section.description">
					{i18n._(M.CONNECTORS_DESCRIPTION_DESCRIPTOR)}
				</p>
			)}
			{configs.map(({device, path}) => (
				<MacConnectors
					key={checkKey(device, path)}
					store={store}
					device={device}
					path={path}
					mac={label(device)}
					managed={managed}
					held={doing !== null}
					onRemove={remove}
					onAdopt={(server, name) => adopt(device, path, server, name)}
					data-flx="solocrew.connectors.connectors-section.mac-connectors"
				/>
			))}
			{listProblems(readings).map((problem) => (
				<p key={problem} className={styles.problem} data-flx="solocrew.connectors.connectors-section.problem">
					{i18n._(M.CONNECTOR_LIST_PROBLEM_DESCRIPTOR, {problem})}
				</p>
			))}
			{doing !== null && (
				<p
					className={styles.description}
					role="status"
					data-flx="solocrew.connectors.connectors-section.description--2"
				>
					{doing}
				</p>
			)}
			{outcome !== null && 'refused' in outcome && (
				<p className={styles.problem} role="alert" data-flx="solocrew.connectors.connectors-section.problem--2">
					{outcome.refused}
				</p>
			)}
			{failures.map((row) => (
				<p
					key={row.device}
					className={styles.problem}
					role="alert"
					data-flx="solocrew.connectors.connectors-section.problem--3"
				>
					{i18n._(
						row.outcome === 'unreachable'
							? M.CONNECTOR_APPLY_UNREACHABLE_DESCRIPTOR
							: M.CONNECTOR_APPLY_FAILED_DESCRIPTOR,
						{mac: label(row.device), reason: row.reason ?? row.outcome},
					)}
				</p>
			))}
			{managed !== undefined && (
				<div className={styles.actions} data-flx="solocrew.connectors.connectors-section.actions">
					<Button
						variant="secondary"
						small
						disabled={doing !== null || !read}
						onClick={() => setAdding(true)}
						data-flx="solocrew.connectors.connectors-section.button.set-adding"
					>
						{i18n._(M.ADD_CONNECTOR_DESCRIPTOR)}
					</Button>
				</div>
			)}
		</>
	);
});

/** One config's servers on its Mac: Checking… until first read, why they couldn't be, or each server's line. */
const MacConnectors = observer(function MacConnectors({
	store,
	device,
	path,
	mac,
	managed,
	held,
	onRemove,
	onAdopt,
}: {
	store: ConfigConnectors;
	device: SoloCrewDevice;
	path: string;
	mac: string;
	managed: ManagedConnectors | undefined;
	/** A change of the list runs: the buttons that change it wait. */
	held: boolean;
	onRemove: (connector: string) => void;
	onAdopt: (server: string, name: string) => void;
}) {
	const {i18n} = useLingui();
	const key = checkKey(device, path);
	const answer = store.readings.get(key);
	const rows = answer?.outcome === 'listed' ? connectorRows(answer) : [];
	const signingIn = store.signingIn(device, path);
	return (
		<div className={styles.choice} data-flx="solocrew.connectors.mac-connectors.choice">
			<h4 className={styles.heading} data-flx="solocrew.connectors.mac-connectors.heading">
				{mac}
			</h4>
			{answer === undefined && (
				<p className={styles.description} data-flx="solocrew.connectors.mac-connectors.description">
					{i18n._(M.CONFIGS_CHECKING_DESCRIPTOR, {mac})}
				</p>
			)}
			{answer !== undefined && answer.outcome !== 'listed' && (
				<p className={styles.problem} data-flx="solocrew.connectors.mac-connectors.problem">
					{i18n._(M.CONNECTORS_READ_FAILED_DESCRIPTOR, {mac, reason: answer.reason})}
				</p>
			)}
			{answer?.outcome === 'listed' && rows.length === 0 && (
				<p className={styles.description} data-flx="solocrew.connectors.mac-connectors.description--2">
					{i18n._(M.NO_CONNECTORS_DESCRIPTOR)}
				</p>
			)}
			{rows.map((row) => {
				const {server, remove} = row;
				// What can be done with it, in this order; none for a config SoloCrew doesn't manage.
				const actions: Array<React.ReactElement> = [];
				if (managed !== undefined && row.signIn && server !== null) {
					actions.push(
						<Button
							key="sign-in"
							variant="secondary"
							small
							disabled={signingIn}
							onClick={() => void store.start(device, path, server, row.name)}
							data-flx="solocrew.connectors.mac-connectors.button"
						>
							{i18n._(SIGN_IN_DESCRIPTOR)}
						</Button>,
					);
				}
				if (managed !== undefined && (row.entry === 'missing' || row.entry === 'removed')) {
					actions.push(
						<Button
							key="apply"
							variant="secondary"
							small
							submitting={managed.applying === device}
							// A change of the list under way applies on every Mac itself, and says what it came to last.
							disabled={held || (managed.applying !== null && managed.applying !== device)}
							onClick={() => managed.onApply(device)}
							data-flx="solocrew.connectors.mac-connectors.button.apply"
						>
							{i18n._(M.APPLY_DESCRIPTOR)}
						</Button>,
					);
				}
				if (managed !== undefined && row.adopt && server !== null) {
					actions.push(
						<Button
							key="adopt"
							variant="secondary"
							small
							disabled={held}
							onClick={() => onAdopt(server, row.name)}
							data-flx="solocrew.connectors.mac-connectors.button.adopt"
						>
							{i18n._(M.LET_SOLOCREW_MANAGE_DESCRIPTOR)}
						</Button>,
					);
				}
				if (managed !== undefined && remove !== null) {
					actions.push(
						<Button
							key="remove"
							variant="secondary"
							small
							disabled={held}
							onClick={() => onRemove(remove)}
							data-flx="solocrew.connectors.mac-connectors.button.remove"
						>
							{i18n._(M.REMOVE_CONNECTOR_DESCRIPTOR)}
						</Button>,
					);
				}
				return (
					<ConnectorLine
						key={`${server ?? ''}\n${row.name}`}
						row={row}
						mac={mac}
						actions={actions}
						data-flx="solocrew.connectors.mac-connectors.connector-line"
					/>
				);
			})}
			<SignInPanel
				store={store}
				device={device}
				path={path}
				data-flx="solocrew.connectors.mac-connectors.sign-in-panel"
			/>
			<div className={styles.actions} data-flx="solocrew.connectors.mac-connectors.actions">
				<Button
					variant="secondary"
					small
					submitting={store.reading.has(key)}
					onClick={() => void store.read(device, path)}
					data-flx="solocrew.connectors.mac-connectors.button--2"
				>
					{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
});

/** A server's line: its name, where it comes from, its host and what Claude Code says of it, then its buttons. */
function ConnectorLine({
	row,
	mac,
	actions,
}: {
	row: ConnectorRow;
	mac: string;
	actions: ReadonlyArray<React.ReactElement>;
}) {
	const {i18n} = useLingui();
	let source = 'SoloCrew';
	if (row.source === 'user') source = i18n._(M.CONNECTOR_SOURCE_USER_DESCRIPTOR);
	else if (row.source === 'plugin') source = i18n._(M.CONNECTOR_SOURCE_PLUGIN_DESCRIPTOR, {plugin: row.plugin ?? ''});
	else if (row.source === 'claude.ai') source = 'claude.ai';
	let status: string | null = null;
	if (row.status === 'failed') {
		status =
			row.reason === null
				? i18n._(M.CONNECTOR_FAILED_NO_REASON_DESCRIPTOR)
				: i18n._(M.CONNECTOR_FAILED_DESCRIPTOR, {reason: row.reason});
	} else if (row.status !== null) status = i18n._(STATUS_TEXTS[row.status]);
	const about = [source, row.host, ...(status === null ? [] : [status])].filter((part) => part !== '').join(' · ');
	return (
		<div className={styles.choice} data-flx="solocrew.connectors.connector-line.choice">
			<p className={styles.description} data-flx="solocrew.connectors.connector-line.description">
				<strong data-flx="solocrew.connectors.connector-line.strong">{row.name}</strong>
				<span
					className={row.status === 'failed' ? styles.problem : undefined}
					data-flx="solocrew.connectors.connector-line.problem"
				>{` · ${about}`}</span>
			</p>
			{row.entry !== null && (
				<p
					className={row.entry === 'conflict' ? styles.problem : styles.description}
					data-flx="solocrew.connectors.connector-line.problem--2"
				>
					{i18n._(ENTRY_TEXTS[row.entry], {mac})}
				</p>
			)}
			{actions.length > 0 && (
				<div className={styles.actions} data-flx="solocrew.connectors.connector-line.actions">
					{actions}
				</div>
			)}
		</div>
	);
}

/**
 * A config's sign-in on its Mac while it runs and once it ended: finish it in the browser, with Cancel; for a device
 * whose redirect this Mac couldn't listen for, the address the browser went to, pasted; then whether it worked.
 */
const SignInPanel = observer(function SignInPanel({
	store,
	device,
	path,
}: {
	store: ConfigConnectors;
	device: SoloCrewDevice;
	path: string;
}) {
	const {i18n} = useLingui();
	const signIn = store.signIns.get(checkKey(device, path));
	if (signIn === undefined || signIn.phase === 'cancelling') return null;
	const server = signIn.label;
	if (signIn.phase === 'ended') {
		if (signIn.state === 'signed-in') {
			return (
				<p className={styles.description} role="status" data-flx="solocrew.connectors.sign-in-panel.description">
					{i18n._(M.SIGNED_IN_TO_DESCRIPTOR, {server})}
				</p>
			);
		}
		return (
			<div className={styles.row} data-flx="solocrew.connectors.sign-in-panel.row">
				<p className={styles.problem} role="alert" data-flx="solocrew.connectors.sign-in-panel.problem">
					{signIn.state === 'expired'
						? i18n._(M.SIGN_IN_EXPIRED_DESCRIPTOR, {server})
						: i18n._(M.SIGN_IN_FAILED_DESCRIPTOR, {server, reason: signIn.reason ?? signIn.state})}
				</p>
				<Button
					variant="secondary"
					small
					onClick={() => void store.start(device, path, signIn.server, server)}
					data-flx="solocrew.connectors.sign-in-panel.button"
				>
					{i18n._(TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		);
	}
	return (
		<div className={styles.choice} role="status" data-flx="solocrew.connectors.sign-in-panel.choice">
			<p className={styles.description} data-flx="solocrew.connectors.sign-in-panel.description--2">
				{i18n._(signIn.phase === 'starting' ? M.SIGN_IN_STARTING_DESCRIPTOR : M.SIGN_IN_WAITING_DESCRIPTOR, {server})}
			</p>
			{signIn.phase === 'waiting' && signIn.needsPaste && (
				<PastedAddress
					key={signIn.loginId}
					port={signIn.port}
					pasting={signIn.pasting}
					problem={signIn.pasteProblem}
					onSend={(url) => void store.paste(device, path, url)}
					data-flx="solocrew.connectors.sign-in-panel.pasted-address"
				/>
			)}
			<div className={styles.actions} data-flx="solocrew.connectors.sign-in-panel.actions">
				<Button
					variant="secondary"
					small
					onClick={() => store.cancel(device, path)}
					data-flx="solocrew.connectors.sign-in-panel.button.cancel"
				>
					{i18n._(CANCEL_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
});

/** The address the browser went to after authorizing a device's sign-in, pasted and sent; kept out of the page's DOM. */
function PastedAddress({
	port,
	pasting,
	problem,
	onSend,
}: {
	port: number;
	pasting: boolean;
	problem: string | null;
	onSend: (url: string) => void;
}) {
	const {i18n} = useLingui();
	const [pasted, setPasted] = useState('');
	return (
		<>
			<p className={styles.description} data-flx="solocrew.connectors.pasted-address.description">
				{i18n._(M.SIGN_IN_PASTE_DESCRIPTOR, {port})}
			</p>
			<Input
				label={i18n._(M.SIGN_IN_PASTE_LABEL_DESCRIPTOR)}
				value={pasted}
				sensitive
				autoComplete="off"
				spellCheck={false}
				disabled={pasting}
				error={problem}
				onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPasted(event.target.value)}
				data-flx="solocrew.connectors.pasted-address.input.set-pasted"
			/>
			<div className={styles.actions} data-flx="solocrew.connectors.pasted-address.actions">
				<Button
					small
					submitting={pasting}
					disabled={pasted.trim() === ''}
					onClick={() => onSend(pasted)}
					data-flx="solocrew.connectors.pasted-address.button.send"
				>
					{i18n._(M.SIGN_IN_SEND_DESCRIPTOR)}
				</Button>
			</div>
		</>
	);
}

type AddMode = 'list' | 'custom';

/**
 * Adding a connector to the name's list, in the section's place, with Back: one of the catalog's, by category, its
 * site picked or its host typed, or a server pasted, read by the Mac app before Add. Once added, the section shows
 * the list again.
 */
function AddConnector({
	desktop,
	managed,
	listed,
	ready,
	onBack,
	onAdded,
}: {
	desktop: SoloCrewDesktopAPI;
	managed: ManagedConnectors;
	/** The names on the list, folded: those catalog connectors are there already. */
	listed: ReadonlySet<string>;
	/** Whether each Mac is listed and each config read, as an add is checked against them: Add waits until then. */
	ready: boolean;
	onBack: () => void;
	onAdded: (applied: ReadonlyArray<SoloCrewConfigApplied>) => void;
}) {
	const {i18n} = useLingui();
	const [mode, setMode] = useState<AddMode>('list');
	const [adding, setAdding] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const add = async (input: SoloCrewConnectorInput) => {
		setAdding(true);
		setFailed(null);
		const answer = await settled(managed, desktop.addConnector(managed.name, input));
		if (answer.outcome === 'saved') {
			onAdded(answer.applied);
			return;
		}
		setAdding(false);
		setFailed(answer.reason);
	};
	const problem = failed === null ? null : i18n._(M.ADD_CONNECTOR_FAILED_DESCRIPTOR, {reason: failed});
	return (
		<div className={styles.choice} data-flx="solocrew.connectors.add-connector.choice">
			<div className={styles.actions} data-flx="solocrew.connectors.add-connector.actions">
				<Button
					variant="secondary"
					small
					disabled={adding}
					onClick={onBack}
					data-flx="solocrew.connectors.add-connector.button.back"
				>
					{i18n._(BACK_DESCRIPTOR)}
				</Button>
			</div>
			<h4 className={styles.heading} data-flx="solocrew.connectors.add-connector.heading">
				{i18n._(M.ADD_CONNECTOR_DESCRIPTOR)}
			</h4>
			<RadioGroup
				aria-label={i18n._(M.ADD_CONNECTOR_DESCRIPTOR)}
				options={[
					{value: 'list' as const, name: i18n._(M.FROM_THE_LIST_DESCRIPTOR)},
					{value: 'custom' as const, name: i18n._(M.CUSTOM_CONNECTOR_DESCRIPTOR)},
				]}
				value={mode}
				disabled={adding}
				onChange={(next) => {
					setMode(next);
					setFailed(null);
				}}
				data-flx="solocrew.connectors.add-connector.radio-group.set-mode"
			/>
			{mode === 'list' ? (
				<CatalogPick
					listed={listed}
					adding={adding}
					ready={ready}
					problem={problem}
					onAdd={(input) => void add(input)}
					data-flx="solocrew.connectors.add-connector.catalog-pick"
				/>
			) : (
				<CustomPick
					desktop={desktop}
					name={managed.name}
					adding={adding}
					ready={ready}
					problem={problem}
					onTyped={() => setFailed(null)}
					onAdd={(input) => void add(input)}
					data-flx="solocrew.connectors.add-connector.custom-pick"
				/>
			)}
			{adding && (
				<p className={styles.description} role="status" data-flx="solocrew.connectors.add-connector.description">
					{i18n._(M.ADDING_CONNECTOR_DESCRIPTOR)}
				</p>
			)}
		</div>
	);
}

/** The catalog by category, one connector picked, with its site or host when it has a blank to fill, then Add. */
function CatalogPick({
	listed,
	adding,
	ready,
	problem,
	onAdd,
}: {
	listed: ReadonlySet<string>;
	adding: boolean;
	/** Whether an add may go: AddConnector says why it waits. */
	ready: boolean;
	problem: string | null;
	onAdd: (input: SoloCrewConnectorInput) => void;
}) {
	const {i18n} = useLingui();
	const [picked, setPicked] = useState<string | null>(null);
	// The blank's value: a site's, or a host typed (empty for the vendor's own).
	const [value, setValue] = useState('');
	const entry = SOLOCREW_CONNECTOR_CATALOG.find((each) => each.id === picked) ?? null;
	const input = entry === null ? null : catalogInput(entry, value);
	const variable = entry?.variable;
	const pick = (id: string) => {
		const next = SOLOCREW_CONNECTOR_CATALOG.find((each) => each.id === id);
		setPicked(id);
		setValue(next?.variable !== undefined && 'choices' in next.variable ? next.variable.default : '');
	};
	return (
		<>
			{catalogGroups().map(({category, connectors}) => (
				<div key={category} className={styles.choice} data-flx="solocrew.connectors.catalog-pick.choice">
					<p className={styles.description} data-flx="solocrew.connectors.catalog-pick.description">
						<strong data-flx="solocrew.connectors.catalog-pick.strong">{i18n._(CATEGORY_TEXTS[category])}</strong>
					</p>
					<RadioGroup
						aria-label={i18n._(CATEGORY_TEXTS[category])}
						options={connectors.map((connector) => {
							const there = listed.has(connector.id);
							const line = catalogLine(i18n, connector);
							return {
								value: connector.id,
								name: connector.name,
								desc: there ? i18n._(M.ON_THE_LIST_DESCRIPTOR, {line}) : line,
								disabled: there,
							};
						})}
						// '' rather than null for a group without the pick: RadioGroup hands Radix undefined for null, which would
						// make it uncontrolled until one of its own is picked.
						value={connectors.some((connector) => connector.id === picked) ? (picked ?? '') : ''}
						disabled={adding}
						onChange={pick}
						data-flx="solocrew.connectors.catalog-pick.radio-group.pick"
					/>
				</div>
			))}
			{entry !== null && variable !== undefined && 'choices' in variable && (
				<RadioGroup
					aria-label={i18n._(M.CATALOG_SITE_DESCRIPTOR, {name: entry.name})}
					options={variable.choices.map((site) => ({value: site.value, name: site.name, desc: site.value}))}
					value={value}
					disabled={adding}
					onChange={setValue}
					data-flx="solocrew.connectors.catalog-pick.radio-group.set-value"
				/>
			)}
			{entry !== null && variable !== undefined && !('choices' in variable) && (
				<Input
					label={i18n._(M.CATALOG_HOST_DESCRIPTOR, {name: entry.name})}
					value={value}
					placeholder={variable.placeholder}
					autoComplete="off"
					spellCheck={false}
					disabled={adding}
					error={
						value.trim() !== '' && input === null
							? i18n._(M.CATALOG_HOST_INVALID_DESCRIPTOR, {example: variable.placeholder})
							: null
					}
					footer={
						<p className={styles.description} data-flx="solocrew.connectors.catalog-pick.description--2">
							{i18n._(M.CATALOG_HOST_HINT_DESCRIPTOR, {name: entry.name, host: variable.default})}
						</p>
					}
					onChange={(event: React.ChangeEvent<HTMLInputElement>) => setValue(event.target.value)}
					data-flx="solocrew.connectors.catalog-pick.input.set-value"
				/>
			)}
			{problem !== null && (
				<p className={styles.problem} role="alert" data-flx="solocrew.connectors.catalog-pick.problem">
					{problem}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.connectors.catalog-pick.actions">
				<Button
					small
					submitting={adding}
					disabled={input === null || !ready}
					onClick={() => input !== null && onAdd(input)}
					data-flx="solocrew.connectors.catalog-pick.button"
				>
					{i18n._(M.CONNECTOR_ADD_DESCRIPTOR)}
				</Button>
			</div>
		</>
	);
}

/**
 * A server pasted (an address, a JSON entry or a claude mcp add line), read by the Mac app as typing rests, as Add
 * would read it: what it understood, or why it wouldn't add it, under the field. Add takes only what it understood.
 */
function CustomPick({
	desktop,
	name,
	adding,
	ready,
	problem,
	onTyped,
	onAdd,
}: {
	desktop: SoloCrewDesktopAPI;
	name: string;
	adding: boolean;
	/** Whether an add may go: AddConnector says why it waits. */
	ready: boolean;
	problem: string | null;
	onTyped: () => void;
	onAdd: (input: SoloCrewConnectorInput) => void;
}) {
	const {i18n} = useLingui();
	const [typed, setTyped] = useState('');
	const text = typed.trim();
	// Why the last reading failed (the Mac app's error), with the text it read.
	const [failed, setFailed] = useState<{readonly text: string; readonly reason: string} | null>(null);
	const request = useMemo(
		() => (text === '' ? null : {input: text, load: (input: string) => desktop.previewConnector(name, {text: input})}),
		[desktop, name, text],
	);
	const preview = useDebouncedAsyncResource(request, PREVIEW_DELAY_MS, (error: unknown, input: string) =>
		setFailed({text: input, reason: errorReason(error)}),
	);
	const answer = preview?.status === 'ready' && preview.input === text ? preview.value : null;
	const why = preview?.status === 'failed' && failed?.text === text ? failed.reason : null;
	let error = problem;
	const refused = answer?.outcome === 'refused' ? answer.reason : why;
	if (error === null && refused !== null) error = i18n._(M.CONNECTOR_PREVIEW_REFUSED_DESCRIPTOR, {reason: refused});
	return (
		<>
			<Textarea
				label={i18n._(M.CUSTOM_CONNECTOR_LABEL_DESCRIPTOR)}
				value={typed}
				minRows={3}
				maxRows={12}
				maxLength={MAX_PASTED}
				spellCheck={false}
				disabled={adding}
				error={error}
				onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => {
					setTyped(event.target.value);
					onTyped();
				}}
				data-flx="solocrew.connectors.custom-pick.textarea.set-typed"
			/>
			{answer?.outcome === 'understood' && (
				<div className={styles.choice} role="status" data-flx="solocrew.connectors.custom-pick.choice">
					<p className={styles.description} data-flx="solocrew.connectors.custom-pick.description">
						{answer.transport === 'stdio'
							? i18n._(M.CONNECTOR_PREVIEW_PROGRAM_DESCRIPTOR, {name: answer.name, command: answer.host})
							: i18n._(M.CONNECTOR_PREVIEW_DESCRIPTOR, {
									name: answer.name,
									transport: answer.transport.toUpperCase(),
									host: shownHost(answer.host),
								})}
					</p>
					{answer.keys.length > 0 && (
						<p className={styles.description} data-flx="solocrew.connectors.custom-pick.description--2">
							{i18n._(M.CONNECTOR_PREVIEW_KEYS_DESCRIPTOR, {
								keys: formatList(answer.keys, {locale: i18n.locale, style: 'long', type: 'conjunction'}),
							})}
						</p>
					)}
				</div>
			)}
			<div className={styles.actions} data-flx="solocrew.connectors.custom-pick.actions">
				<Button
					small
					submitting={adding}
					disabled={answer?.outcome !== 'understood' || !ready}
					onClick={() => onAdd({text})}
					data-flx="solocrew.connectors.custom-pick.button.add"
				>
					{i18n._(M.CONNECTOR_ADD_DESCRIPTOR)}
				</Button>
			</div>
		</>
	);
}
