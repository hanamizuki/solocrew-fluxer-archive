// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Configs tab of SoloCrew settings: every Mac's configs, each with its sign-in and who uses it, a new
// config on any Mac, and the instructions the Mac app writes into the configs it manages, a part shared by every
// config and each name's own (SoloCrewContract). The forms' config choice offers, from here, the names the app
// knows that the chosen Mac doesn't have yet (ConfigNameOffers).

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import {
	BACK_DESCRIPTOR,
	CREATE_DESCRIPTOR,
	SAVE_DESCRIPTOR,
	SIGN_IN_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import {
	appliedRows,
	type CheckAnswer,
	checkKey,
	combineApplied,
	configNameOf,
	discardPart,
	instructionsProblem,
	macRow,
	managedNames,
	type NameOffer,
	type NotListed,
	namedConfig,
	newNameProblem,
	offeredNames,
	partEdit,
	platformLabel,
	type SignIn,
	signIn,
	withApplied,
} from '@app/features/solocrew/ConfigsTab';
import {Command} from '@app/features/solocrew/components/Command';
// ponytail: CreateAgentForm imports SoloCrewSettingsModal, which imports this file. Nothing here uses their exports
// before render (nothing at the top level of the module), so the cycle is safe, as the settings window's others are.
import {DeviceField} from '@app/features/solocrew/components/CreateAgentForm';
import {deviceLabel, useDevices} from '@app/features/solocrew/components/Devices';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Input, Textarea} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {
	type SoloCrewConfigApplied,
	type SoloCrewConfigEntry,
	type SoloCrewConfigName,
	type SoloCrewConfigs,
	type SoloCrewConfigUser,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewDeviceRecord,
	type SoloCrewInstructions,
	type SoloCrewSkillState,
	type SoloCrewState,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {I18n, MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useCallback, useEffect, useRef, useState} from 'react';

/** The platform New config makes a config for, the only one so far; its field says so, for others to join. */
const PLATFORM = 'claude';
/** How much of the shared part a config's page shows before Show all. */
const SHARED_PREVIEW_LINES = 4;
/** The value of New config's typed-name option, which no config name is. */
const TYPED_NAME = '';

const MARKS: Readonly<Record<SignIn, string>> = {yes: '✓', no: '✗', checking: '…', unknown: '?'};
const SIGN_IN_TEXTS: Readonly<Record<SignIn, MessageDescriptor>> = {
	yes: M.CONFIG_SIGNED_IN_DESCRIPTOR,
	no: M.CONFIG_NOT_SIGNED_IN_DESCRIPTOR,
	checking: M.DEVICE_CHECKING_DESCRIPTOR,
	unknown: M.CONFIG_SIGN_IN_UNKNOWN_DESCRIPTOR,
};
const INSTRUCTIONS_PROBLEMS: Readonly<Record<NonNullable<ReturnType<typeof instructionsProblem>>, MessageDescriptor>> =
	{
		'too-long': M.INSTRUCTIONS_TOO_LONG_DESCRIPTOR,
		nul: M.INSTRUCTIONS_NUL_DESCRIPTOR,
	};
const SKILL_TEXTS: Readonly<Record<SoloCrewSkillState, MessageDescriptor>> = {
	linked: M.SKILL_LINKED_DESCRIPTOR,
	'not-here': M.SKILL_NOT_HERE_DESCRIPTOR,
	conflict: M.SKILL_CONFLICT_DESCRIPTOR,
	missing: M.SKILL_MISSING_DESCRIPTOR,
};

/**
 * Leaves the page of part `name` (undefined: a page without one) at once, or once the user discards the text
 * typed there and not saved, which switching tabs or closing settings keeps (partEdit).
 */
function leave(i18n: I18n, name: string | null | undefined, go: () => void): void {
	if (name === undefined || !partEdit(name).unsaved) {
		go();
		return;
	}
	ModalCommands.push(
		ModalCommands.modal(() => (
			<ConfirmModal
				title={i18n._(M.DISCARD_INSTRUCTIONS_TITLE_DESCRIPTOR)}
				description={i18n._(M.DISCARD_INSTRUCTIONS_DESCRIPTION_DESCRIPTOR)}
				primaryText={i18n._(M.DISCARD_DESCRIPTOR)}
				primaryVariant="danger"
				onPrimary={() => {
					discardPart(name);
					go();
				}}
				data-flx="solocrew.configs.leave.confirm-modal"
			/>
		)),
	);
}

/**
 * Under a form's Claude config choice: the names the app knows that the Mac doesn't have yet, each a button that
 * makes a config of that name there (`onMake`), with its instructions and skills, and says which Macs the window
 * knows have it. Buttons, not options of the choice: moving through those with the arrow keys chooses each one.
 */
export function ConfigNameOffers({
	desktop,
	state,
	configs,
	device,
	disabled,
	onMake,
}: {
	desktop: SoloCrewDesktopAPI;
	state: SoloCrewState;
	/** The configs that Mac offers, by path. */
	configs: ReadonlyArray<string>;
	/** Where the config is made: This Mac or a device, by name. */
	device: {readonly id: SoloCrewDevice; readonly name: string};
	disabled: boolean;
	onMake: (name: string) => void;
}) {
	const {i18n} = useLingui();
	const [known, setKnown] = useState<ReadonlyArray<SoloCrewConfigName>>([]);
	useEffect(() => {
		let shown = true;
		desktop.configNames().then(
			(names) => shown && setKnown(names),
			() => undefined,
		);
		return () => {
			shown = false;
		};
	}, [desktop]);
	const devices = useDevices(desktop);
	const has = configs.flatMap((path) => configNameOf(path, device.id === THIS_MAC ? state.workspace : null) ?? []);
	// Where each name is, as far as the window knows without asking every Mac: this Mac's own configs, and those the
	// agents and Stewards recorded on each device use.
	const records = [...state.agents, ...state.stewards];
	const macs = [
		{mac: THIS_MAC, names: state.claudeConfigs.flatMap((path) => configNameOf(path, state.workspace) ?? [])},
		...(devices ?? []).map(({id}) => ({
			mac: id,
			names: records.flatMap((record) => (record.device === id ? (configNameOf(record.claudeConfig, null) ?? []) : [])),
		})),
	];
	const elsewhere = macs
		.filter(({mac}) => mac !== device.id)
		.map(({mac, names}) => ({label: deviceLabel(i18n, devices, mac), names}));
	const offers = offeredNames(known, has, elsewhere);
	if (offers.length === 0) return null;
	const text = (offer: NameOffer) =>
		offer.from.length === 0
			? i18n._(M.CONFIG_OFFER_SOURCES_DESCRIPTOR, {name: offer.name})
			: i18n._(M.CONFIG_OFFER_DESCRIPTOR, {
					name: offer.name,
					macs: formatList(offer.from, {locale: i18n.locale, style: 'long', type: 'conjunction'}),
				});
	return (
		<>
			<p className={styles.description} data-flx="solocrew.configs.config-name-offers.description">
				{i18n._(M.CONFIG_OFFERS_DESCRIPTION_DESCRIPTOR, {device: device.name})}
			</p>
			<div className={styles.actions} data-flx="solocrew.configs.config-name-offers.actions">
				{offers.map((offer) => (
					<Button
						key={offer.name}
						variant="secondary"
						small
						disabled={disabled}
						onClick={() => onMake(offer.name)}
						data-flx="solocrew.configs.config-name-offers.button.make"
					>
						{text(offer)}
					</Button>
				))}
			</div>
		</>
	);
}

/** Where each Mac's configs and their checks stand, and what changes them. */
interface Listings {
	readonly desktop: SoloCrewDesktopAPI;
	/** This Mac, then each paired device. */
	readonly macs: ReadonlyArray<SoloCrewDevice>;
	readonly label: (device: SoloCrewDevice) => string;
	/** Each Mac's configs: undefined until asked, null while they are read. */
	readonly listings: ReadonlyMap<SoloCrewDevice, SoloCrewConfigs | null>;
	readonly checks: ReadonlyMap<string, CheckAnswer>;
	/** Reads a Mac's configs again, then checks each Claude one there. */
	readonly onRelist: (device: SoloCrewDevice) => Promise<void>;
	/** Takes what a save or an apply wrote into the listings. */
	readonly onApplied: (applied: ReadonlyArray<SoloCrewConfigApplied>) => void;
}

type View =
	| {readonly page: 'list'}
	| {readonly page: 'new'}
	| {readonly page: 'shared'; readonly back: View}
	| {readonly page: 'named'; readonly name: string}
	| {readonly page: 'unmanaged'; readonly device: SoloCrewDevice; readonly path: string};

/**
 * The Configs tab: the configs of This Mac and of each paired device, each Mac asked on its own when the tab opens
 * so a slow one holds up only its row, then each Claude config's sign-in; and the pages that take the tab's place.
 */
export function ConfigsPage({
	desktop,
	onState,
}: {
	desktop: SoloCrewDesktopAPI;
	/** Takes the window's state read again once a config is made on this Mac, as the other tabs list its configs. */
	onState: (state: SoloCrewState) => void;
}) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const [view, setView] = useState<View>({page: 'list'});
	const [listings, setListings] = useState<ReadonlyMap<SoloCrewDevice, SoloCrewConfigs | null>>(new Map());
	const [checks, setChecks] = useState<ReadonlyMap<string, CheckAnswer>>(new Map());
	// Only the latest read of a Mac and check of a config count, and none once the tab is gone.
	const runs = useRef(new Map<string, number>());
	const open = useRef(false);
	useEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);
	const latest = (key: string) => {
		const run = (runs.current.get(key) ?? 0) + 1;
		runs.current.set(key, run);
		return () => open.current && runs.current.get(key) === run;
	};
	const recheck = useCallback(
		async (device: SoloCrewDevice, path: string) => {
			const key = checkKey(device, path);
			const current = latest(`check\n${key}`);
			const put = (answer: CheckAnswer) => current() && setChecks((before) => new Map(before).set(key, answer));
			put(null);
			put(await desktop.check(path, device).catch((error: unknown) => ({error: errorReason(error)})));
		},
		[desktop],
	);
	// What the tab shows now, for an apply's answer to compare with.
	const shownListings = useRef(listings);
	shownListings.current = listings;
	const relist = useCallback(
		async (device: SoloCrewDevice) => {
			const current = latest(`list\n${device}`);
			setListings((before) => new Map(before).set(device, null));
			const listing = await desktop
				.configs(device)
				.catch((error: unknown): SoloCrewConfigs => ({outcome: 'failed', reason: errorReason(error)}));
			if (!current()) return;
			setListings((before) => new Map(before).set(device, listing));
			// One at a time: this Mac's checks take turns with saves and starts in the Mac app's queue, and a device's
			// each open an SSH session. `check` is Claude's: another platform's config shows that it can't tell.
			if (listing.outcome !== 'listed') return;
			for (const entry of listing.configs) {
				if (entry.platform === 'claude' && current()) await recheck(device, entry.path);
			}
		},
		[desktop, recheck],
	);
	// This Mac at once, each device once they are read.
	const paired = devices?.map((device) => device.id).join('\n') ?? null;
	useEffect(() => {
		void relist(THIS_MAC);
	}, [relist]);
	useEffect(() => {
		for (const device of devices ?? []) void relist(device.id);
	}, [relist, paired]);
	// A listed Mac takes the configs an apply returned; one being read is read again, as what that read answers may
	// be from before the apply.
	const onApplied = (applied: ReadonlyArray<SoloCrewConfigApplied>) => {
		for (const each of applied) {
			const listing = shownListings.current.get(each.device);
			if (listing === null) void relist(each.device);
			else if (listing !== undefined) {
				setListings((before) => {
					const now = before.get(each.device);
					return now == null ? before : new Map(before).set(each.device, withApplied(now, each));
				});
			}
		}
	};
	const lists: Listings = {
		desktop,
		macs: [THIS_MAC, ...(devices ?? []).map((device) => device.id)],
		label: (device) => deviceLabel(i18n, devices, device),
		listings,
		checks,
		onRelist: relist,
		onApplied,
	};
	const toList = () => setView({page: 'list'});
	switch (view.page) {
		case 'new':
			return (
				<NewConfigPage
					{...lists}
					devices={devices}
					onBack={toList}
					// Its page opens once its Mac's configs, the new one among them, are read again.
					onMade={async (device, path) => {
						await relist(device);
						// This Mac's configs come with the window's state too, which the other tabs list.
						if (device === THIS_MAC) void desktop.state().then(onState, () => undefined);
						setView({page: 'named', name: path.slice(path.lastIndexOf('/') + 1)});
					}}
					data-flx="solocrew.configs.configs-page.new-config-page"
				/>
			);
		case 'shared': {
			const {back} = view;
			return (
				<SharedPage
					{...lists}
					onBack={() => leave(i18n, null, () => setView(back))}
					data-flx="solocrew.configs.configs-page.shared-page"
				/>
			);
		}
		case 'named': {
			const {name} = view;
			return (
				<NamedConfigPage
					{...lists}
					name={name}
					onBack={() => leave(i18n, name, toList)}
					// Not leaving: the text typed here stays, and Back on the shared part's page comes back to it.
					onEditShared={() => setView({page: 'shared', back: view})}
					data-flx="solocrew.configs.configs-page.named-config-page"
				/>
			);
		}
		case 'unmanaged':
			return (
				<UnmanagedConfigPage
					{...lists}
					device={view.device}
					path={view.path}
					onBack={toList}
					data-flx="solocrew.configs.configs-page.unmanaged-config-page"
				/>
			);
		default:
			return (
				<ConfigList
					{...lists}
					onEditShared={() => setView({page: 'shared', back: view})}
					onNew={() => setView({page: 'new'})}
					onOpen={(device, entry) =>
						setView(
							entry.name === null ? {page: 'unmanaged', device, path: entry.path} : {page: 'named', name: entry.name},
						)
					}
					data-flx="solocrew.configs.configs-page.config-list"
				/>
			);
	}
}

/** Back above a page, held while something on it can't be left. */
function BackButton({onBack, disabled = false}: {onBack: () => void; disabled?: boolean}) {
	const {i18n} = useLingui();
	return (
		<div className={styles.actions} data-flx="solocrew.configs.back-button.actions">
			<Button
				variant="secondary"
				small
				disabled={disabled}
				onClick={onBack}
				data-flx="solocrew.configs.back-button.button.back"
			>
				{i18n._(BACK_DESCRIPTOR)}
			</Button>
		</div>
	);
}

/** What a Mac whose configs aren't listed says: still read, or why not, with Check again. */
function MacNotListed({mac, row, onCheckAgain}: {mac: string; row: NotListed; onCheckAgain: () => void}) {
	const {i18n} = useLingui();
	if (row.kind === 'checking') {
		return (
			<p className={styles.description} data-flx="solocrew.configs.mac-not-listed.checking">
				{i18n._(M.CONFIGS_CHECKING_DESCRIPTOR, {mac})}
			</p>
		);
	}
	return (
		<div className={styles.row} data-flx="solocrew.configs.mac-not-listed.row">
			<p className={styles.problem} data-flx="solocrew.configs.mac-not-listed.problem">
				{i18n._(M.DEVICE_CONFIGS_FAILED_DESCRIPTOR, {device: mac, reason: row.reason})}
			</p>
			<Button
				variant="secondary"
				small
				onClick={onCheckAgain}
				data-flx="solocrew.configs.mac-not-listed.button.check-again"
			>
				{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
			</Button>
		</div>
	);
}

interface ConfigListProps extends Listings {
	readonly onEditShared: () => void;
	readonly onNew: () => void;
	readonly onOpen: (device: SoloCrewDevice, entry: SoloCrewConfigEntry) => void;
}

/** The tab's list: the shared instructions, then each Mac's configs with their sign-in, New config and the marks' legend. */
function ConfigList({macs, label, listings, checks, onRelist, onEditShared, onNew, onOpen}: ConfigListProps) {
	const {i18n} = useLingui();
	return (
		<section className={styles.section} data-flx="solocrew.configs.config-list.section">
			<p className={styles.description} data-flx="solocrew.configs.config-list.description">
				{i18n._(M.CONFIGS_DESCRIPTION_DESCRIPTOR)}
			</p>
			<div className={styles.row} data-flx="solocrew.configs.config-list.shared">
				<h3 className={styles.heading} data-flx="solocrew.configs.config-list.shared-heading">
					{i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTOR)}
				</h3>
				<Button
					variant="secondary"
					small
					onClick={onEditShared}
					data-flx="solocrew.configs.config-list.button.edit-shared"
				>
					{i18n._(M.EDIT_INSTRUCTIONS_DESCRIPTOR)}
				</Button>
			</div>
			<p className={styles.description} data-flx="solocrew.configs.config-list.shared-description">
				{i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTION_DESCRIPTOR)}
			</p>
			{macs.map((device) => {
				const row = macRow(device, listings.get(device), checks);
				return (
					<div key={device} className={styles.choice} data-flx="solocrew.configs.config-list.mac">
						<h3 className={styles.heading} data-flx="solocrew.configs.config-list.mac-heading">
							{label(device)}
						</h3>
						{row.kind === 'listed' ? (
							row.groups.map(({platform, configs}) => (
								<div key={platform} className={styles.actions} data-flx="solocrew.configs.config-list.platform">
									<span className={styles.mark} data-flx="solocrew.configs.config-list.platform-name">
										{i18n._(M.PLATFORM_CONFIGS_DESCRIPTOR, {platform: platformLabel(platform)})}
									</span>
									{configs.map((config) => (
										<Button
											key={config.entry.path}
											variant="secondary"
											small
											aria-label={i18n._(M.CONFIG_SIGN_IN_LABEL_DESCRIPTOR, {
												config: config.label,
												state: i18n._(SIGN_IN_TEXTS[config.signIn]),
											})}
											onClick={() => onOpen(device, config.entry)}
											data-flx="solocrew.configs.config-list.button.open-config"
										>
											{`${config.label} ${MARKS[config.signIn]}`}
										</Button>
									))}
								</div>
							))
						) : (
							<MacNotListed
								mac={label(device)}
								row={row}
								onCheckAgain={() => void onRelist(device)}
								data-flx="solocrew.configs.config-list.not-listed"
							/>
						)}
					</div>
				);
			})}
			<div className={styles.actions} data-flx="solocrew.configs.config-list.actions">
				<Button small onClick={onNew} data-flx="solocrew.configs.config-list.button.new-config">
					{i18n._(M.NEW_CONFIG_DESCRIPTOR)}
				</Button>
			</div>
			<p className={styles.description} data-flx="solocrew.configs.config-list.legend">
				{i18n._(M.SIGN_IN_LEGEND_DESCRIPTOR)}
			</p>
		</section>
	);
}

/**
 * A config's sign-in on its Mac, from `check`: Sign in, or Sign in again, shows the command that signs it in (at
 * once while it isn't), with Check again; a config of another platform only says it can't tell.
 */
function SignInLine({
	entry,
	mac,
	device,
	answer,
	onCheckAgain,
}: {
	entry: SoloCrewConfigEntry;
	mac: string;
	device: SoloCrewDevice;
	answer: CheckAnswer | undefined;
	/** Reads its Mac's configs again, a new one's folder made by its sign-in included, and checks them. */
	onCheckAgain: () => void;
}) {
	const {i18n} = useLingui();
	const state = signIn(entry, answer);
	// null while it follows the sign-in: shown at once for a config that isn't signed in.
	const [opened, setOpened] = useState<boolean | null>(null);
	const checked = answer != null && !('error' in answer) ? answer : null;
	const command = checked !== null && checked.loggedIn !== null ? checked.loginCommand : null;
	const shown = command !== null && (opened ?? state === 'no');
	let why: string | null = null;
	if (answer != null && 'error' in answer) why = answer.error;
	else if (checked?.loggedIn === null) {
		why =
			device === THIS_MAC
				? i18n._(M.MISSING_TOOLS_DESCRIPTOR, {tools: checked.missing.join(', ')})
				: i18n._(M.MISSING_TOOLS_ON_DEVICE_DESCRIPTOR, {device: mac, tools: checked.missing.join(', ')});
	}
	return (
		<div className={styles.choice} data-flx="solocrew.configs.sign-in-line.choice">
			<p className={styles.description} data-flx="solocrew.configs.sign-in-line.state">
				{`${platformLabel(entry.platform)} · ${MARKS[state]} ${i18n._(SIGN_IN_TEXTS[state])}`}
			</p>
			{why !== null && (
				<p className={styles.problem} data-flx="solocrew.configs.sign-in-line.problem">
					{why}
				</p>
			)}
			{entry.platform === 'claude' && (
				<div className={styles.actions} data-flx="solocrew.configs.sign-in-line.actions">
					{command !== null && (
						<Button
							variant="secondary"
							small
							aria-expanded={shown}
							onClick={() => setOpened(!shown)}
							data-flx="solocrew.configs.sign-in-line.button.sign-in"
						>
							{i18n._(state === 'yes' ? M.SIGN_IN_AGAIN_DESCRIPTOR : SIGN_IN_DESCRIPTOR)}
						</Button>
					)}
					<Button
						variant="secondary"
						small
						submitting={state === 'checking'}
						onClick={onCheckAgain}
						data-flx="solocrew.configs.sign-in-line.button.check-again"
					>
						{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{command !== null && shown && (
				<>
					<p className={styles.description} data-flx="solocrew.configs.sign-in-line.command-note">
						{i18n._(device === THIS_MAC ? M.SIGN_IN_COMMAND_DESCRIPTOR : M.DEVICE_SIGN_IN_COMMAND_DESCRIPTOR, {
							device: mac,
						})}
					</p>
					<Command value={command} data-flx="solocrew.configs.sign-in-line.command" />
				</>
			)}
		</div>
	);
}

/** Who uses a config, with the Mac each is on, or that nothing does yet. */
function UsedBy({
	users,
	label,
}: {
	users: ReadonlyArray<{readonly device: SoloCrewDevice; readonly user: SoloCrewConfigUser}>;
	label: (device: SoloCrewDevice) => string;
}) {
	const {i18n} = useLingui();
	const names = users.map(({device, user}) =>
		i18n._(user.kind === 'agent' ? M.USED_BY_AGENT_DESCRIPTOR : M.USED_BY_STEWARD_DESCRIPTOR, {
			name: user.name,
			mac: label(device),
		}),
	);
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.configs.used-by.heading">
				{i18n._(M.USED_BY_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.configs.used-by.description">
				{names.length === 0
					? i18n._(M.USED_BY_NOTHING_DESCRIPTOR)
					: formatList(names, {locale: i18n.locale, style: 'long', type: 'conjunction'})}
			</p>
		</>
	);
}

interface NamedConfigPageProps extends Listings {
	readonly name: string;
	readonly onBack: () => void;
	readonly onEditShared: () => void;
}

/**
 * A managed config's page: every Mac that has a config of this name, each with its sign-in and what its CLAUDE.md
 * and skills need, then the instructions, the skills and who uses it.
 */
const NamedConfigPage = observer(function NamedConfigPage(props: NamedConfigPageProps) {
	const {desktop, name, macs, label, listings, checks, onRelist, onApplied, onBack, onEditShared} = props;
	const {i18n} = useLingui();
	const page = namedConfig(
		name,
		macs.map((device) => ({device, listing: listings.get(device)})),
	);
	const platforms = [
		...new Set(page.macs.flatMap(({entries}) => entries.map((entry) => platformLabel(entry.platform)))),
	];
	// The Mac an Apply or Use SoloCrew's runs on, one at a time, and why each Mac's last one didn't apply.
	const [applying, setApplying] = useState<SoloCrewDevice | null>(null);
	const [refused, setRefused] = useState<ReadonlyMap<SoloCrewDevice, string>>(new Map());
	const apply = async (device: SoloCrewDevice, replaceEdited: boolean) => {
		setApplying(device);
		let why: string | null = null;
		try {
			const [result] = await desktop.applyConfig(name, {device, replaceEdited});
			onApplied([result]);
			if (result.outcome !== 'applied') why = result.reason ?? result.outcome;
		} catch (error) {
			why = errorReason(error);
		}
		setApplying(null);
		setRefused((before) => {
			const next = new Map(before);
			if (why === null) next.delete(device);
			else next.set(device, why);
			return next;
		});
	};
	const askReplace = (device: SoloCrewDevice) =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.USE_SOLOCREW_TITLE_DESCRIPTOR, {mac: label(device)})}
					description={i18n._(M.USE_SOLOCREW_DESCRIPTION_DESCRIPTOR, {name})}
					primaryText={i18n._(M.USE_SOLOCREW_DESCRIPTOR)}
					// Closes at once: the page shows the apply.
					onPrimary={() => void apply(device, true)}
					data-flx="solocrew.configs.named-config-page.replace.confirm-modal"
				/>
			)),
		);
	return (
		<section className={styles.section} data-flx="solocrew.configs.named-config-page.section">
			<BackButton
				onBack={onBack}
				disabled={partEdit(name).saving}
				data-flx="solocrew.configs.named-config-page.back-button"
			/>
			<h3 className={styles.heading} data-flx="solocrew.configs.named-config-page.heading">
				{platforms.length === 0 ? name : `${name} · ${platforms.join(', ')}`}
			</h3>
			{page.macs.map(({device, entries}) => {
				const mac = label(device);
				// One listed before its folder is there (harness/claude/steward before its sign-in, say) has nothing an
				// apply could write yet: it gets its instructions and skills once it is made.
				const there = entries.filter((entry) => entry.exists);
				const notYet = entries.some((entry) => !entry.exists);
				const stale = there.some((entry) => entry.instructions === 'stale');
				const edited = there.some((entry) => entry.instructions === 'edited');
				const unlinked = there.some((entry) => entry.skills?.some((skill) => skill.state === 'missing'));
				const why = refused.get(device);
				return (
					<div key={device} className={styles.choice} data-flx="solocrew.configs.named-config-page.mac">
						<h3 className={styles.heading} data-flx="solocrew.configs.named-config-page.mac-heading">
							{mac}
						</h3>
						{entries.map((entry) => (
							<SignInLine
								key={entry.path}
								entry={entry}
								mac={mac}
								device={device}
								answer={checks.get(checkKey(device, entry.path))}
								onCheckAgain={() => void onRelist(device)}
								data-flx="solocrew.configs.named-config-page.sign-in-line"
							/>
						))}
						{notYet && (
							<p className={styles.description} data-flx="solocrew.configs.named-config-page.not-made">
								{i18n._(M.CONFIG_NOT_MADE_DESCRIPTOR, {mac})}
							</p>
						)}
						{stale && (
							<p className={styles.description} data-flx="solocrew.configs.named-config-page.stale">
								{i18n._(M.INSTRUCTIONS_STALE_DESCRIPTOR, {mac})}
							</p>
						)}
						{edited && (
							<p className={styles.problem} data-flx="solocrew.configs.named-config-page.edited">
								{i18n._(M.INSTRUCTIONS_EDITED_DESCRIPTOR, {mac})}
							</p>
						)}
						{(stale || unlinked || edited) && (
							<div className={styles.actions} data-flx="solocrew.configs.named-config-page.apply-actions">
								{(stale || unlinked) && (
									<Button
										variant="secondary"
										small
										submitting={applying === device}
										disabled={applying !== null}
										onClick={() => void apply(device, false)}
										data-flx="solocrew.configs.named-config-page.button.apply"
									>
										{i18n._(M.APPLY_DESCRIPTOR)}
									</Button>
								)}
								{edited && (
									<Button
										variant="secondary"
										small
										submitting={applying === device}
										disabled={applying !== null}
										onClick={() => askReplace(device)}
										data-flx="solocrew.configs.named-config-page.button.use-solocrew"
									>
										{i18n._(M.USE_SOLOCREW_DESCRIPTOR)}
									</Button>
								)}
							</div>
						)}
						{why !== undefined && (
							<p className={styles.problem} role="alert" data-flx="solocrew.configs.named-config-page.apply-failed">
								{i18n._(M.APPLY_FAILED_DESCRIPTOR, {mac, reason: why})}
							</p>
						)}
					</div>
				);
			})}
			{page.unknown.map(({device, row}) => (
				<MacNotListed
					key={device}
					mac={label(device)}
					row={row}
					onCheckAgain={() => void onRelist(device)}
					data-flx="solocrew.configs.named-config-page.not-listed"
				/>
			))}
			<h3 className={styles.heading} data-flx="solocrew.configs.named-config-page.instructions-heading">
				{i18n._(M.INSTRUCTIONS_DESCRIPTOR)}
			</h3>
			<SharedPart desktop={desktop} onEdit={onEditShared} data-flx="solocrew.configs.named-config-page.shared-part" />
			<InstructionsEditor
				{...props}
				title={i18n._(M.OWN_PART_DESCRIPTOR)}
				data-flx="solocrew.configs.named-config-page.instructions-editor"
			/>
			<h3 className={styles.heading} data-flx="solocrew.configs.named-config-page.skills-heading">
				{i18n._(M.SKILLS_DESCRIPTOR)}
			</h3>
			{page.skills.length === 0 ? (
				<p className={styles.description} data-flx="solocrew.configs.named-config-page.no-skills">
					{i18n._(M.NO_SKILLS_DESCRIPTOR, {name})}
				</p>
			) : (
				page.skills.map(({skill, states}) => (
					<p key={skill} className={styles.description} data-flx="solocrew.configs.named-config-page.skill">
						<strong data-flx="solocrew.configs.named-config-page.skill-name">{skill}</strong>{' '}
						<span data-flx="solocrew.configs.named-config-page.skill-states">
							{states.map(({device, state}) => i18n._(SKILL_TEXTS[state], {mac: label(device)})).join(' · ')}
						</span>
					</p>
				))
			)}
			<UsedBy users={page.usedBy} label={label} data-flx="solocrew.configs.named-config-page.used-by" />
		</section>
	);
});

/** An unmanaged config's page (~/.claude, a folder added from elsewhere): its path, sign-in and who uses it. */
function UnmanagedConfigPage({
	device,
	path,
	label,
	listings,
	checks,
	onRelist,
	onBack,
}: Listings & {device: SoloCrewDevice; path: string; onBack: () => void}) {
	const {i18n} = useLingui();
	const listing = listings.get(device);
	const entry = listing?.outcome === 'listed' ? listing.configs.find((each) => each.path === path) : undefined;
	const mac = label(device);
	return (
		<section className={styles.section} data-flx="solocrew.configs.unmanaged-config-page.section">
			<BackButton onBack={onBack} data-flx="solocrew.configs.unmanaged-config-page.back-button" />
			<code className={styles.path} data-flx="solocrew.configs.unmanaged-config-page.path">
				{path}
			</code>
			<h3 className={styles.heading} data-flx="solocrew.configs.unmanaged-config-page.mac-heading">
				{mac}
			</h3>
			{entry !== undefined && (
				<SignInLine
					entry={entry}
					mac={mac}
					device={device}
					answer={checks.get(checkKey(device, path))}
					onCheckAgain={() => void onRelist(device)}
					data-flx="solocrew.configs.unmanaged-config-page.sign-in-line"
				/>
			)}
			<p className={styles.description} data-flx="solocrew.configs.unmanaged-config-page.not-managed">
				{i18n._(M.CONFIG_NOT_MANAGED_DESCRIPTOR)}
			</p>
			<UsedBy
				users={(entry?.usedBy ?? []).map((user) => ({device, user}))}
				label={label}
				data-flx="solocrew.configs.unmanaged-config-page.used-by"
			/>
		</section>
	);
}

/** The shared part on a config's page, read-only: its first lines, Show all and Edit shared. */
function SharedPart({desktop, onEdit}: {desktop: SoloCrewDesktopAPI; onEdit: () => void}) {
	const {i18n} = useLingui();
	const [part, setPart] = useState<SoloCrewInstructions | {readonly error: string} | null>(null);
	const [all, setAll] = useState(false);
	useEffect(() => {
		let shown = true;
		desktop.configInstructions(null).then(
			(read) => shown && setPart(read),
			(error: unknown) => shown && setPart({error: errorReason(error)}),
		);
		return () => {
			shown = false;
		};
	}, [desktop]);
	const text = part !== null && 'text' in part ? part.text.trimEnd() : '';
	const lines = text === '' ? [] : text.split('\n');
	return (
		<div className={styles.choice} data-flx="solocrew.configs.shared-part.choice">
			<p className={styles.description} data-flx="solocrew.configs.shared-part.label">
				<strong data-flx="solocrew.configs.shared-part.strong">{i18n._(M.SHARED_PART_DESCRIPTOR)}</strong>
			</p>
			{part === null && <Spinner data-flx="solocrew.configs.shared-part.spinner" />}
			{part !== null && 'error' in part && (
				<p className={styles.problem} data-flx="solocrew.configs.shared-part.problem">
					{i18n._(M.INSTRUCTIONS_READ_FAILED_DESCRIPTOR, {reason: part.error})}
				</p>
			)}
			{part !== null && 'text' in part && lines.length === 0 && (
				<p className={styles.description} data-flx="solocrew.configs.shared-part.empty">
					{i18n._(M.NO_SHARED_PART_DESCRIPTOR)}
				</p>
			)}
			{lines.length > 0 && (
				<pre className={styles.lastLines} data-flx="solocrew.configs.shared-part.text">
					{(all ? lines : lines.slice(0, SHARED_PREVIEW_LINES)).join('\n')}
				</pre>
			)}
			<div className={styles.actions} data-flx="solocrew.configs.shared-part.actions">
				{lines.length > SHARED_PREVIEW_LINES && (
					<Button
						variant="secondary"
						small
						aria-expanded={all}
						onClick={() => setAll(!all)}
						data-flx="solocrew.configs.shared-part.button.show-all"
					>
						{i18n._(all ? M.SHOW_LESS_DESCRIPTOR : M.SHOW_ALL_DESCRIPTOR)}
					</Button>
				)}
				<Button variant="secondary" small onClick={onEdit} data-flx="solocrew.configs.shared-part.button.edit-shared">
					{i18n._(M.EDIT_SHARED_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
}

/** The shared part's page: its editor, whose save goes into every config SoloCrew manages, on every Mac. */
const SharedPage = observer(function SharedPage(props: Listings & {onBack: () => void}) {
	const {i18n} = useLingui();
	return (
		<section className={styles.section} data-flx="solocrew.configs.shared-page.section">
			<BackButton
				onBack={props.onBack}
				disabled={partEdit(null).saving}
				data-flx="solocrew.configs.shared-page.back-button"
			/>
			<h3 className={styles.heading} data-flx="solocrew.configs.shared-page.heading">
				{i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.configs.shared-page.description">
				{i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTION_DESCRIPTOR)}
			</p>
			<InstructionsEditor
				{...props}
				name={null}
				title={i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTOR)}
				data-flx="solocrew.configs.shared-page.instructions-editor"
			/>
		</section>
	);
});

/**
 * A part's editor, `name`'s own or the shared one (null), on the part's state outside the page (partEdit). Save
 * sends the revision it was edited from: when the file changed since, it shows the text there now, to use or to
 * save over; once saved, what each Mac's apply came to, with Apply again and Use SoloCrew's.
 */
const InstructionsEditor = observer(function InstructionsEditor({
	desktop,
	name,
	title,
	macs,
	label,
	onApplied,
}: Listings & {name: string | null; title: string}) {
	const {i18n} = useLingui();
	const part = partEdit(name);
	useEffect(() => {
		void part.open(desktop);
	}, [part, desktop]);
	const save = async (revision?: string | null) => {
		const applied = await part.save(desktop, revision);
		if (applied !== null) onApplied(applied);
	};
	const retry = async (device: SoloCrewDevice, run: () => Promise<SoloCrewConfigApplied>) => {
		const next = await part.retry(device, run);
		if (next !== null) onApplied([next]);
	};
	const applyOne = async (configName: string, device: SoloCrewDevice, replaceEdited = false) =>
		(await desktop.applyConfig(configName, {device, replaceEdited}))[0];
	// The shared part goes into every config on a Mac: its configs are read again, then each name whose folder is
	// there is applied, one at a time, as each opens an SSH session on a device.
	const applyEvery = async (device: SoloCrewDevice): Promise<SoloCrewConfigApplied> => {
		const listing = await desktop.configs(device);
		if (listing.outcome !== 'listed') return {device, outcome: listing.outcome, reason: listing.reason, configs: []};
		const results: Array<SoloCrewConfigApplied> = [];
		for (const each of managedNames(listing.configs.filter((entry) => entry.exists))) {
			results.push(await applyOne(each, device));
		}
		return combineApplied(device, results);
	};
	const askReplace = (device: SoloCrewDevice, configName: string) =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<ConfirmModal
					title={i18n._(M.USE_SOLOCREW_TITLE_DESCRIPTOR, {mac: label(device)})}
					description={i18n._(M.USE_SOLOCREW_DESCRIPTION_DESCRIPTOR, {name: configName})}
					primaryText={i18n._(M.USE_SOLOCREW_DESCRIPTOR)}
					onPrimary={() => void retry(device, () => applyOne(configName, device, true))}
					data-flx="solocrew.configs.instructions-editor.replace.confirm-modal"
				/>
			)),
		);
	const {base, text, outcome, saving, retrying} = part;
	if (base === null) {
		if (part.readFailed === null) return <Spinner data-flx="solocrew.configs.instructions-editor.spinner" />;
		return (
			<div className={styles.row} data-flx="solocrew.configs.instructions-editor.read-failed">
				<p className={styles.problem} data-flx="solocrew.configs.instructions-editor.read-problem">
					{i18n._(M.INSTRUCTIONS_READ_FAILED_DESCRIPTOR, {reason: part.readFailed})}
				</p>
				<Button
					variant="secondary"
					small
					onClick={() => void part.open(desktop)}
					data-flx="solocrew.configs.instructions-editor.button.read-again"
				>
					{i18n._(TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		);
	}
	const applied = outcome?.kind === 'saved' ? appliedRows(outcome.applied, macs) : [];
	const problem = instructionsProblem(text);
	const appliedText = (row: (typeof applied)[number]) => {
		const mac = label(row.device);
		if (row.outcome === 'applied') return i18n._(M.APPLIED_DESCRIPTOR, {mac});
		const reason = row.reason ?? row.outcome;
		return i18n._(row.outcome === 'unreachable' ? M.APPLIED_UNREACHABLE_DESCRIPTOR : M.APPLIED_FAILED_DESCRIPTOR, {
			mac,
			reason,
		});
	};
	return (
		<div className={styles.choice} data-flx="solocrew.configs.instructions-editor.choice">
			<Textarea
				label={title}
				value={text}
				minRows={6}
				maxRows={20}
				spellCheck={false}
				// Held while a save runs, which takes what it shows.
				disabled={saving}
				onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => part.type(event.target.value)}
				error={problem === null ? null : i18n._(INSTRUCTIONS_PROBLEMS[problem])}
				data-flx="solocrew.configs.instructions-editor.textarea"
			/>
			{outcome?.kind === 'changed' && (
				<>
					<p className={styles.problem} role="alert" data-flx="solocrew.configs.instructions-editor.changed">
						{i18n._(M.INSTRUCTIONS_CHANGED_DESCRIPTOR)}
					</p>
					<pre className={styles.lastLines} data-flx="solocrew.configs.instructions-editor.theirs">
						{outcome.theirs.text}
					</pre>
					<div className={styles.actions} data-flx="solocrew.configs.instructions-editor.changed-actions">
						<Button
							variant="secondary"
							small
							disabled={saving}
							onClick={() => part.useTheirs(outcome.theirs)}
							data-flx="solocrew.configs.instructions-editor.button.use-theirs"
						>
							{i18n._(M.USE_THEIRS_DESCRIPTOR)}
						</Button>
						<Button
							small
							submitting={saving}
							disabled={problem !== null}
							onClick={() => void save(outcome.theirs.revision)}
							data-flx="solocrew.configs.instructions-editor.button.keep-mine"
						>
							{i18n._(M.KEEP_MINE_DESCRIPTOR)}
						</Button>
					</div>
				</>
			)}
			{outcome?.kind === 'failed' && (
				<p className={styles.problem} role="alert" data-flx="solocrew.configs.instructions-editor.failed">
					{i18n._(M.INSTRUCTIONS_SAVE_FAILED_DESCRIPTOR, {reason: outcome.reason})}
				</p>
			)}
			{outcome?.kind === 'saved' && (
				<div className={styles.choice} role="status" data-flx="solocrew.configs.instructions-editor.saved">
					<p className={styles.description} data-flx="solocrew.configs.instructions-editor.saved-note">
						{i18n._(M.INSTRUCTIONS_SAVED_DESCRIPTOR)}
					</p>
					{applied.map((row) => (
						<div key={row.device} className={styles.choice} data-flx="solocrew.configs.instructions-editor.applied">
							<p
								className={row.outcome === 'applied' ? styles.description : styles.problem}
								data-flx="solocrew.configs.instructions-editor.applied-outcome"
							>
								{appliedText(row)}
							</p>
							{row.outcome !== 'applied' && (
								<div className={styles.actions} data-flx="solocrew.configs.instructions-editor.applied-actions">
									<Button
										variant="secondary"
										small
										submitting={retrying === row.device}
										disabled={retrying !== null}
										onClick={() =>
											void retry(row.device, () =>
												name === null ? applyEvery(row.device) : applyOne(name, row.device),
											)
										}
										data-flx="solocrew.configs.instructions-editor.button.apply-again"
									>
										{i18n._(M.APPLY_AGAIN_DESCRIPTOR)}
									</Button>
								</div>
							)}
							{row.edited.map((configName) => (
								<div key={configName} className={styles.row} data-flx="solocrew.configs.instructions-editor.edited">
									<p className={styles.problem} data-flx="solocrew.configs.instructions-editor.edited-note">
										{i18n._(M.APPLIED_EDITED_DESCRIPTOR, {mac: label(row.device), name: configName})}
									</p>
									<Button
										variant="secondary"
										small
										submitting={retrying === row.device}
										disabled={retrying !== null}
										onClick={() => askReplace(row.device, configName)}
										data-flx="solocrew.configs.instructions-editor.button.use-solocrew"
									>
										{i18n._(M.USE_SOLOCREW_DESCRIPTOR)}
									</Button>
								</div>
							))}
						</div>
					))}
				</div>
			)}
			<div className={styles.actions} data-flx="solocrew.configs.instructions-editor.actions">
				<Button
					small
					submitting={saving}
					disabled={!part.unsaved || problem !== null || outcome?.kind === 'changed'}
					onClick={() => void save()}
					data-flx="solocrew.configs.instructions-editor.button.save"
				>
					{i18n._(SAVE_DESCRIPTOR)}
				</Button>
			</div>
		</div>
	);
});

interface NewConfigPageProps extends Listings {
	readonly devices: ReadonlyArray<SoloCrewDeviceRecord> | null;
	readonly onBack: () => void;
	/** Opens the config made, or found there already, by its folder's path on that Mac. */
	readonly onMade: (device: SoloCrewDevice, path: string) => Promise<void>;
}

/**
 * New config: the Mac (This Mac, or a device this Mac reaches now), the platform, and the name: one the app knows
 * that the Mac doesn't have, or a new one typed by the config-name rule. Create makes it there.
 */
function NewConfigPage(props: NewConfigPageProps) {
	const {desktop, devices, macs, label, listings, onRelist, onBack, onMade} = props;
	const {i18n} = useLingui();
	const [device, setDevice] = useState<SoloCrewDevice>(THIS_MAC);
	const [known, setKnown] = useState<ReadonlyArray<SoloCrewConfigName>>([]);
	useEffect(() => {
		let shown = true;
		desktop.configNames().then(
			(names) => shown && setKnown(names),
			() => undefined,
		);
		return () => {
			shown = false;
		};
	}, [desktop]);
	// A name offered, or null while one is typed.
	const [picked, setPicked] = useState<string | null>(null);
	const [typed, setTyped] = useState('');
	const [making, setMaking] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const mac = label(device);
	const listing = listings.get(device);
	// The names that Mac has for this platform, once its configs are read: the field waits for them.
	const row = macRow(device, listing, new Map());
	const has = listing?.outcome === 'listed' ? managedNames(listing.configs, PLATFORM) : null;
	const elsewhere = macs.flatMap((other) => {
		const theirs = listings.get(other);
		return other !== device && theirs?.outcome === 'listed'
			? [{label: label(other), names: managedNames(theirs.configs)}]
			: [];
	});
	const offers = has === null ? [] : offeredNames(known, has, elsewhere);
	const choice = offers.some((offer) => offer.name === picked) ? picked : null;
	const name = choice ?? typed.trim();
	const problem = choice === null && has !== null ? newNameProblem(typed, has) : null;
	const ready = has !== null && name !== '' && problem === null && !making;
	const create = async () => {
		if (!ready) return;
		setMaking(true);
		setFailed(null);
		const made = await desktop
			.newDeviceConfig(device, name)
			.catch((error: unknown) => ({outcome: 'failed' as const, reason: errorReason(error)}));
		if ('config' in made) {
			await onMade(device, made.config);
			return;
		}
		setMaking(false);
		const why = made.outcome === 'unreachable' ? M.NEW_CONFIG_UNREACHABLE_DESCRIPTOR : M.NEW_CONFIG_FAILED_DESCRIPTOR;
		setFailed(i18n._(why, {name, device: mac, reason: made.reason}));
	};
	const offerText = (offer: NameOffer) =>
		offer.from.length === 0
			? i18n._(M.NAME_OFFER_SOURCES_DESCRIPTOR)
			: i18n._(M.NAME_OFFER_DESCRIPTOR, {
					macs: formatList(offer.from, {locale: i18n.locale, style: 'long', type: 'conjunction'}),
				});
	let problemText: string | null = null;
	if (problem === 'rule') problemText = i18n._(M.NEW_CONFIG_NAME_RULE_DESCRIPTOR);
	else if (problem === 'taken')
		problemText = i18n._(M.NEW_CONFIG_NAME_TAKEN_DESCRIPTOR, {device: mac, name: typed.trim()});
	return (
		<section className={styles.section} data-flx="solocrew.configs.new-config-page.section">
			<BackButton onBack={onBack} disabled={making} data-flx="solocrew.configs.new-config-page.back-button" />
			<DeviceField
				desktop={desktop}
				devices={devices}
				value={device}
				onChange={(next) => {
					setDevice(next);
					setPicked(null);
					setFailed(null);
				}}
				fixedFor={null}
				disabled={making}
				description={M.NEW_CONFIG_DEVICE_DESCRIPTION_DESCRIPTOR}
				data-flx="solocrew.configs.new-config-page.device-field"
			/>
			<h3 className={styles.heading} data-flx="solocrew.configs.new-config-page.platform-heading">
				{i18n._(M.PLATFORM_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.configs.new-config-page.platform">
				{i18n._(M.PLATFORM_CLAUDE_DESCRIPTOR)}
			</p>
			<h3 className={styles.heading} data-flx="solocrew.configs.new-config-page.name-heading">
				{i18n._(M.NEW_CONFIG_NAME_DESCRIPTOR)}
			</h3>
			{row.kind !== 'listed' ? (
				<MacNotListed
					mac={mac}
					row={row}
					onCheckAgain={() => void onRelist(device)}
					data-flx="solocrew.configs.new-config-page.not-listed"
				/>
			) : (
				<>
					{offers.length > 0 && (
						<RadioGroup
							aria-label={i18n._(M.NEW_CONFIG_NAME_DESCRIPTOR)}
							options={[
								...offers.map((offer) => ({value: offer.name, name: offer.name, desc: offerText(offer)})),
								{value: TYPED_NAME, name: i18n._(M.NEW_NAME_DESCRIPTOR)},
							]}
							value={choice ?? TYPED_NAME}
							onChange={(value) => setPicked(value === TYPED_NAME ? null : value)}
							disabled={making}
							data-flx="solocrew.configs.new-config-page.radio-group.name"
						/>
					)}
					{choice === null && (
						<Input
							label={i18n._(offers.length > 0 ? M.NEW_NAME_DESCRIPTOR : M.NEW_CONFIG_NAME_DESCRIPTOR)}
							value={typed}
							maxLength={40}
							autoComplete="off"
							spellCheck={false}
							disabled={making}
							error={problemText}
							onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTyped(event.target.value)}
							data-flx="solocrew.configs.new-config-page.input.name"
						/>
					)}
				</>
			)}
			{making && (
				<p className={styles.description} role="status" data-flx="solocrew.configs.new-config-page.making">
					{i18n._(M.NEW_CONFIG_MAKING_DESCRIPTOR, {name, device: mac})}
				</p>
			)}
			{failed !== null && (
				<p className={styles.problem} role="alert" data-flx="solocrew.configs.new-config-page.failed">
					{failed}
				</p>
			)}
			<div className={styles.actions} data-flx="solocrew.configs.new-config-page.actions">
				<Button
					submitting={making}
					disabled={!ready}
					onClick={() => void create()}
					data-flx="solocrew.configs.new-config-page.button.create"
				>
					{i18n._(failed === null ? CREATE_DESCRIPTOR : TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		</section>
	);
}
