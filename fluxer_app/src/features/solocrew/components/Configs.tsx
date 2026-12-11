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
	notListed,
	offeredNames,
	partEdit,
	pendingSaves,
	platformLabel,
	type SignIn,
	signIn,
	withApplied,
} from '@app/features/solocrew/ConfigsTab';
import {Command} from '@app/features/solocrew/components/Command';
import {ConnectorsSection} from '@app/features/solocrew/components/Connectors';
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
	type SoloCrewNewConfig,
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

/** What a write on a Mac ended with for the tab: nothing new there (null), or news, with a config to check first. */
type WriteNews = {readonly first?: string} | null;

/**
 * The writes on a Mac under way, a config being made (New config, a form's config choice) or an apply (Apply, Apply
 * again, Use SoloCrew's), kept outside the tab as the part store keeps saves: one that ends after its page went away
 * (another tab, settings closed) still has the Configs tab open then read its Mac again (ConfigsPage).
 * ponytail: module-level, as there is one settings window.
 */
const writes = new Set<{readonly device: SoloCrewDevice; readonly ended: Promise<WriteNews>}>();

/** Records `write` on `device` until it ends (see writes), `news` saying what its answer gives the tab, and hands it back. */
function track<T>(device: SoloCrewDevice, write: Promise<T>, news: (answer: T) => WriteNews): Promise<T> {
	const tracked = {device, ended: write.then(news, (): WriteNews => null)};
	writes.add(tracked);
	void tracked.ended.then(() => {
		writes.delete(tracked);
	});
	return write;
}

/** Records `made`, a config being made on `device` (see writes): once made, or found there, it is checked first. */
export function trackCreation(device: SoloCrewDevice, made: Promise<SoloCrewNewConfig>): Promise<SoloCrewNewConfig> {
	return track(device, made, (answer) => ('config' in answer ? {first: answer.config} : null));
}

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
 * Leaves the page of part `name` of the SoloCrew folder `workspace` at once, or once the user discards the text
 * typed there and not saved, which switching tabs or closing settings keeps (partEdit). Before the window's state
 * names the folder (`workspace` null) no editor opens, so there is nothing to keep.
 */
function leave(i18n: I18n, workspace: string | null, name: string | null, go: () => void): void {
	if (workspace === null || !partEdit(workspace, name).unsaved) {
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
					discardPart(workspace, name);
					go();
				}}
				data-flx="solocrew.configs.leave.confirm-modal"
			/>
		)),
	);
}

/** Asks before Use SoloCrew's on `name`'s config on `mac`, whose CLAUDE.md is then kept beside the new one. */
function askUseSoloCrew(i18n: I18n, mac: string, name: string, onUse: () => void): void {
	ModalCommands.push(
		ModalCommands.modal(() => (
			<ConfirmModal
				title={i18n._(M.USE_SOLOCREW_TITLE_DESCRIPTOR, {mac})}
				description={i18n._(M.USE_SOLOCREW_DESCRIPTION_DESCRIPTOR, {name})}
				primaryText={i18n._(M.USE_SOLOCREW_DESCRIPTOR)}
				// Closes at once: the page shows the apply.
				onPrimary={onUse}
				data-flx="solocrew.configs.ask-use-solocrew.confirm-modal"
			/>
		)),
	);
}

/** Applies `name` on one Mac, which the Mac app then answers for alone, as a write the tab keeps track of (writes). */
async function applyOn(
	desktop: SoloCrewDesktopAPI,
	name: string,
	device: SoloCrewDevice,
	replaceEdited = false,
): Promise<SoloCrewConfigApplied> {
	return (await track(device, desktop.applyConfig(name, {device, replaceEdited}), () => ({})))[0];
}

/**
 * Applies the shared part on one Mac, which goes into every config there: its configs are read again, then each
 * name whose folder is there is applied, one at a time, as each opens an SSH session on a device. Kept track of as
 * one write (writes), so a tab opened while its configs are read still reads that Mac again once it ends.
 */
function applyEvery(desktop: SoloCrewDesktopAPI, device: SoloCrewDevice): Promise<SoloCrewConfigApplied> {
	const every = async (): Promise<SoloCrewConfigApplied> => {
		const listing = await desktop.configs(device);
		if (listing.outcome !== 'listed') return {device, outcome: listing.outcome, reason: listing.reason, configs: []};
		const results: Array<SoloCrewConfigApplied> = [];
		for (const each of managedNames(listing.configs.filter((entry) => entry.exists))) {
			results.push(await applyOn(desktop, each, device));
		}
		return combineApplied(device, results);
	};
	return track(device, every(), () => ({}));
}

/** The config names the app knows (`configNames`): none until they are read, or when they can't be. */
function useConfigNames(desktop: SoloCrewDesktopAPI): ReadonlyArray<SoloCrewConfigName> {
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
	return known;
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
	const known = useConfigNames(desktop);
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
	/** This Mac's SoloCrew folder, whose parts the editors keep text for (null until the window's state is read). */
	readonly workspace: string | null;
	/** This Mac, then each paired device. */
	readonly macs: ReadonlyArray<SoloCrewDevice>;
	/** Whether the paired devices are known yet: until then, `macs` is This Mac alone. */
	readonly devicesKnown: boolean;
	readonly label: (device: SoloCrewDevice) => string;
	/** Each Mac's configs: undefined until they are first read; a Mac read again shows its earlier ones meanwhile. */
	readonly listings: ReadonlyMap<SoloCrewDevice, SoloCrewConfigs>;
	/** The Macs whose configs are being read, whose Check again is busy meanwhile. */
	readonly reading: ReadonlySet<SoloCrewDevice>;
	readonly checks: ReadonlyMap<string, CheckAnswer>;
	/**
	 * Reads a Mac's configs again, done once they are listed, with what was listed (null when a later read took its
	 * place); each Claude one there is checked then, one at a time, `first` first.
	 */
	readonly onRelist: (device: SoloCrewDevice, first?: string) => Promise<SoloCrewConfigs | null>;
	/** Takes what a save or an apply wrote into the listings. */
	readonly onApplied: (applied: ReadonlyArray<SoloCrewConfigApplied>) => void;
}

type View =
	| {readonly page: 'list'}
	| {readonly page: 'new'}
	| {readonly page: 'shared'; readonly back: View}
	| {readonly page: 'named'; readonly name: string}
	| {readonly page: 'unmanaged'; readonly device: SoloCrewDevice; readonly path: string};

/** A listed config's page: a managed one's by its name, any other's by its Mac and path. */
function configView(device: SoloCrewDevice, entry: SoloCrewConfigEntry): View {
	return entry.name === null ? {page: 'unmanaged', device, path: entry.path} : {page: 'named', name: entry.name};
}

/**
 * The Configs tab: the configs of This Mac and of each paired device, each Mac asked on its own when the tab opens
 * so a slow one holds up only its row, then each Claude config's sign-in; and the pages that take the tab's place.
 */
export function ConfigsPage({
	desktop,
	workspace,
	onState,
}: {
	desktop: SoloCrewDesktopAPI;
	/** This Mac's SoloCrew folder, from the window's state; null until it is read. */
	workspace: string | null;
	/** Takes the window's state read again once a config is made on this Mac, as the other tabs list its configs. */
	onState: (state: SoloCrewState) => void;
}) {
	const {i18n} = useLingui();
	const devices = useDevices(desktop);
	const [view, setView] = useState<View>({page: 'list'});
	const [listings, setListings] = useState<ReadonlyMap<SoloCrewDevice, SoloCrewConfigs>>(new Map());
	const [checks, setChecks] = useState<ReadonlyMap<string, CheckAnswer>>(new Map());
	// The Macs being read: in state for their busy Check again, and at once for an apply's answer to compare with.
	const [reading, setReading] = useState<ReadonlySet<SoloCrewDevice>>(new Set());
	const readingNow = useRef(new Set<SoloCrewDevice>());
	// Only the latest read of a Mac counts, with the checks it starts, and none once the tab is gone.
	const runs = useRef(new Map<SoloCrewDevice, number>());
	const open = useRef(false);
	useEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);
	const relist = useCallback(
		async (device: SoloCrewDevice, first?: string) => {
			// A page of a tab that is gone may still ask, once its apply or creation ends: nothing shows it now.
			if (!open.current) return null;
			const run = (runs.current.get(device) ?? 0) + 1;
			runs.current.set(device, run);
			const current = () => open.current && runs.current.get(device) === run;
			const read = (busy: boolean) => {
				if (busy) readingNow.current.add(device);
				else readingNow.current.delete(device);
				setReading(new Set(readingNow.current));
			};
			read(true);
			const listing = await desktop
				.configs(device)
				.catch((error: unknown): SoloCrewConfigs => ({outcome: 'failed', reason: errorReason(error)}));
			if (!current()) return null;
			read(false);
			setListings((before) => new Map(before).set(device, listing));
			if (listing.outcome !== 'listed') return listing;
			// `check` is Claude's: another platform's config shows that it can't tell.
			const paths = listing.configs.flatMap((entry) => (entry.platform === 'claude' ? [entry.path] : []));
			const order =
				first !== undefined && paths.includes(first) ? [first, ...paths.filter((path) => path !== first)] : paths;
			// Each says it is checked until its answer comes: none from before this read stays.
			setChecks((before) => {
				const next = new Map(before);
				for (const path of order) next.set(checkKey(device, path), null);
				return next;
			});
			// Not waited for, and one at a time: this Mac's checks take turns with saves and starts in the Mac app's
			// queue, and a device's each open an SSH session.
			void (async () => {
				for (const path of order) {
					if (!current()) return;
					const answer = await desktop.check(path, device).catch((error: unknown) => ({error: errorReason(error)}));
					if (current()) setChecks((before) => new Map(before).set(checkKey(device, path), answer));
				}
			})();
			return listing;
		},
		[desktop],
	);
	// This Mac at once, each device once they are read.
	const paired = devices?.map((device) => device.id).join('\n') ?? null;
	useEffect(() => {
		void relist(THIS_MAC);
	}, [relist]);
	useEffect(() => {
		for (const device of devices ?? []) void relist(device.id);
	}, [relist, paired]);
	// What the tab last showed, for an apply's answer that comes later.
	const listingsNow = useRef(listings);
	listingsNow.current = listings;
	// A listed Mac takes the configs an apply returned. One being read is read again, as what that read answers may be
	// from before the apply; so is one that couldn't be read and has just applied, as it is back in reach, and one whose
	// apply answered a config the tab hasn't listed there (made since it was read), which withApplied wouldn't add.
	const onApplied = (applied: ReadonlyArray<SoloCrewConfigApplied>) => {
		if (!open.current) return;
		for (const each of applied) {
			const listing = listingsNow.current.get(each.device);
			const known = listing?.outcome === 'listed' ? listing.configs.map((entry) => entry.path) : null;
			const readAgain =
				known === null ? each.outcome === 'applied' : each.configs.some((entry) => !known.includes(entry.path));
			if (readingNow.current.has(each.device) || readAgain) void relist(each.device);
			else {
				setListings((before) => {
					const now = before.get(each.device);
					return now === undefined ? before : new Map(before).set(each.device, withApplied(now, each));
				});
			}
		}
	};
	// A save that a page of an earlier opening of the tab started has each Mac it reached read again once it ends:
	// these listings were read after it began, so what it answers for a Mac is as new as them at best (a CLAUDE.md
	// replaced meanwhile would come back as edited). Any other write on a Mac then (a config being made, an apply)
	// has that Mac read again once it ends, a new config checked first. Those started here update the tab from their
	// own pages.
	useEffect(() => {
		for (const saving of pendingSaves()) {
			void saving.then((applied) => {
				for (const each of applied ?? []) {
					// A Mac without a config of that name has nothing new to show.
					if (each.outcome !== 'applied' || each.configs.length > 0) void relist(each.device);
				}
			});
		}
		for (const {device, ended} of writes) {
			void ended.then((news) => {
				if (news !== null) void relist(device, news.first);
			});
		}
	}, []);
	const lists: Listings = {
		desktop,
		workspace,
		macs: [THIS_MAC, ...(devices ?? []).map((device) => device.id)],
		devicesKnown: devices !== null,
		label: (device) => deviceLabel(i18n, devices, device),
		listings,
		reading,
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
					// Its page opens once its Mac's configs, the new one among them, are read again; it is checked first. That
					// page is the one the list opens for it: a folder there already may be a link SoloCrew doesn't manage.
					onMade={async (device, path) => {
						const listing = await relist(device, path);
						// This Mac's configs come with the window's state too, which the other tabs list.
						if (device === THIS_MAC) void desktop.state().then(onState, () => undefined);
						const entry =
							listing?.outcome === 'listed' ? listing.configs.find((each) => each.path === path) : undefined;
						setView(
							entry === undefined
								? {page: 'named', name: path.slice(path.lastIndexOf('/') + 1)}
								: configView(device, entry),
						);
					}}
					data-flx="solocrew.configs.configs-page.new-config-page"
				/>
			);
		case 'shared': {
			const {back} = view;
			return (
				<SharedPage
					{...lists}
					onBack={() => leave(i18n, workspace, null, () => setView(back))}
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
					onBack={() => leave(i18n, workspace, name, toList)}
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
					onOpen={(device, entry) => setView(configView(device, entry))}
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

/** What a Mac whose configs aren't listed says: still read, or why not, with Check again, busy while it reads. */
function MacNotListed({
	mac,
	row,
	busy,
	onCheckAgain,
}: {
	mac: string;
	row: NotListed;
	busy: boolean;
	onCheckAgain: () => void;
}) {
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
				submitting={busy}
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
function ConfigList({macs, label, listings, reading, checks, onRelist, onEditShared, onNew, onOpen}: ConfigListProps) {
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
								busy={reading.has(device)}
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
	busy,
	onCheckAgain,
}: {
	entry: SoloCrewConfigEntry;
	mac: string;
	device: SoloCrewDevice;
	answer: CheckAnswer | undefined;
	/** Its Mac's configs are being read. */
	busy: boolean;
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
						submitting={busy || state === 'checking'}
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
	const {
		desktop,
		workspace,
		name,
		macs,
		devicesKnown,
		label,
		listings,
		reading,
		checks,
		onRelist,
		onApplied,
		onBack,
		onEditShared,
	} = props;
	const {i18n} = useLingui();
	const page = namedConfig(
		name,
		macs.map((device) => ({device, listing: listings.get(device)})),
	);
	const platforms = [
		...new Set(page.macs.flatMap(({entries}) => entries.map((entry) => platformLabel(entry.platform)))),
	];
	// Claude Code's connectors, in each of its configs of this name that is there (one listed before its folder is gets
	// them at its first apply): without one, nothing could show what an add saved.
	const connectorConfigs = page.macs.flatMap(({device, entries}) =>
		entries.filter((entry) => entry.platform === 'claude' && entry.exists).map((entry) => ({device, path: entry.path})),
	);
	// The Mac an Apply or Use SoloCrew's runs on, one at a time, and why each Mac's last one didn't apply.
	const [applying, setApplying] = useState<SoloCrewDevice | null>(null);
	// The Macs the page's last apply ended on, its editor's too: an apply writes the name's connectors as well.
	const [applied, setApplied] = useState<ReadonlyArray<SoloCrewDevice>>([]);
	const [refused, setRefused] = useState<ReadonlyMap<SoloCrewDevice, string>>(new Map());
	const apply = async (device: SoloCrewDevice, replaceEdited: boolean) => {
		setApplying(device);
		let why: string | null = null;
		try {
			const result = await applyOn(desktop, name, device, replaceEdited);
			onApplied([result]);
			if (result.outcome !== 'applied') why = result.reason ?? result.outcome;
		} catch (error) {
			why = errorReason(error);
		}
		// While this name has no own part, an apply can make one of a CLAUDE.md written by hand (it adopts it): the
		// editor reads it again then, unless text is typed there or a save runs, which open() leaves as they are. The
		// name's configs on the other Macs are read again either way, as they are stale against a part it made, for
		// their Apply to show: an unsaved draft would otherwise keep that from ever being found out here.
		const own = workspace === null ? null : partEdit(workspace, name);
		if (own?.base?.revision === null) {
			void own.open(desktop);
			for (const other of page.macs) if (other.device !== device) void onRelist(other.device);
		}
		setApplying(null);
		setApplied([device]);
		setRefused((before) => {
			const next = new Map(before);
			if (why === null) next.delete(device);
			else next.set(device, why);
			return next;
		});
	};
	return (
		<section className={styles.section} data-flx="solocrew.configs.named-config-page.section">
			<BackButton
				onBack={onBack}
				disabled={workspace !== null && partEdit(workspace, name).saving}
				data-flx="solocrew.configs.named-config-page.back-button"
			/>
			<h3 className={styles.heading} data-flx="solocrew.configs.named-config-page.heading">
				{platforms.length === 0 ? name : `${name} · ${platforms.join(', ')}`}
			</h3>
			{page.macs.map(({device, entries, notYet, stale, edited, unlinked}) => {
				const mac = label(device);
				const why = refused.get(device);
				// Held for the other Macs while one applies; the one pressed stays enabled, keeping its focus.
				const held = applying !== null && applying !== device;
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
								busy={reading.has(device)}
								onCheckAgain={() => void onRelist(device)}
								data-flx="solocrew.configs.named-config-page.sign-in-line"
							/>
						))}
						{/* One listed before its folder is there (harness/claude/steward before its sign-in, say) has
						    nothing an apply could write yet: it gets its instructions and skills once it is made. */}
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
						{unlinked && (
							<p className={styles.description} data-flx="solocrew.configs.named-config-page.unlinked">
								{i18n._(M.SKILLS_UNLINKED_DESCRIPTOR, {mac})}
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
										disabled={held}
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
										disabled={held}
										onClick={() => askUseSoloCrew(i18n, mac, name, () => void apply(device, true))}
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
					busy={reading.has(device)}
					onCheckAgain={() => void onRelist(device)}
					data-flx="solocrew.configs.named-config-page.not-listed"
				/>
			))}
			<h3 className={styles.heading} data-flx="solocrew.configs.named-config-page.instructions-heading">
				{i18n._(M.INSTRUCTIONS_DESCRIPTOR)}
			</h3>
			{/* The parts' text is kept per SoloCrew folder, which the window's state names: they wait for it. */}
			{workspace === null ? (
				<Spinner data-flx="solocrew.configs.named-config-page.spinner" />
			) : (
				<>
					<SharedPart
						desktop={desktop}
						workspace={workspace}
						onEdit={onEditShared}
						data-flx="solocrew.configs.named-config-page.shared-part"
					/>
					<InstructionsEditor
						{...props}
						onApplied={(results) => {
							onApplied(results);
							setApplied(results.map((each) => each.device));
						}}
						onRelist={(device, first) => {
							setApplied([device]);
							return onRelist(device, first);
						}}
						workspace={workspace}
						title={i18n._(M.OWN_PART_DESCRIPTOR)}
						data-flx="solocrew.configs.named-config-page.instructions-editor"
					/>
				</>
			)}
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
			{connectorConfigs.length > 0 && (
				<ConnectorsSection
					desktop={desktop}
					configs={connectorConfigs}
					label={label}
					managed={{
						name,
						macs,
						onApplied,
						onApply: (device) => void apply(device, false),
						applying,
						applied,
						// Until each paired device is known and listed, an add can't be checked against what it reaches.
						listing: !devicesKnown || macs.some((device) => reading.has(device) || !listings.has(device)),
						// A change of the list applies on every Mac: a Configs tab that opens before it ends reads each again.
						track: (change) => {
							for (const device of macs) void track(device, change, () => ({}));
						},
					}}
					data-flx="solocrew.configs.named-config-page.connectors-section"
				/>
			)}
			<UsedBy users={page.usedBy} label={label} data-flx="solocrew.configs.named-config-page.used-by" />
		</section>
	);
});

/** An unmanaged config's page (~/.claude, a folder added from elsewhere): its path, sign-in and who uses it. */
function UnmanagedConfigPage({
	desktop,
	device,
	path,
	label,
	listings,
	reading,
	checks,
	onRelist,
	onBack,
}: Listings & {device: SoloCrewDevice; path: string; onBack: () => void}) {
	const {i18n} = useLingui();
	const listing = listings.get(device);
	// Its Mac's configs aren't listed: still read, or why they couldn't be, in place of its sign-in and users.
	const missing = listing?.outcome === 'listed' ? null : notListed(listing);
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
			{missing !== null && (
				<MacNotListed
					mac={mac}
					row={missing}
					busy={reading.has(device)}
					onCheckAgain={() => void onRelist(device)}
					data-flx="solocrew.configs.unmanaged-config-page.not-listed"
				/>
			)}
			{entry !== undefined && (
				<SignInLine
					entry={entry}
					mac={mac}
					device={device}
					answer={checks.get(checkKey(device, path))}
					busy={reading.has(device)}
					onCheckAgain={() => void onRelist(device)}
					data-flx="solocrew.configs.unmanaged-config-page.sign-in-line"
				/>
			)}
			<p className={styles.description} data-flx="solocrew.configs.unmanaged-config-page.not-managed">
				{i18n._(M.CONFIG_NOT_MANAGED_DESCRIPTOR)}
			</p>
			{/* Its connectors as Claude Code sees them there, read-only: SoloCrew changes nothing in this folder. */}
			{entry?.platform === 'claude' && entry.exists && (
				<ConnectorsSection
					desktop={desktop}
					configs={[{device, path}]}
					label={label}
					data-flx="solocrew.configs.unmanaged-config-page.connectors-section"
				/>
			)}
			{missing === null && (
				<UsedBy
					users={(entry?.usedBy ?? []).map((user) => ({device, user}))}
					label={label}
					data-flx="solocrew.configs.unmanaged-config-page.used-by"
				/>
			)}
		</section>
	);
}

/**
 * The shared part on a config's page, read-only, as its editor holds it (partEdit): its first lines, Show all and
 * Edit shared. While text typed in its editor isn't saved, it shows the part as last read or saved.
 */
const SharedPart = observer(function SharedPart({
	desktop,
	workspace,
	onEdit,
}: {
	desktop: SoloCrewDesktopAPI;
	workspace: string;
	onEdit: () => void;
}) {
	const {i18n} = useLingui();
	const part = partEdit(workspace, null);
	const [all, setAll] = useState(false);
	useEffect(() => {
		void part.open(desktop);
	}, [part, desktop]);
	const {base, readFailed} = part;
	const text = base?.text.trimEnd() ?? '';
	const lines = text === '' ? [] : text.split('\n');
	return (
		<div className={styles.choice} data-flx="solocrew.configs.shared-part.choice">
			<p className={styles.description} data-flx="solocrew.configs.shared-part.label">
				<strong data-flx="solocrew.configs.shared-part.strong">{i18n._(M.SHARED_PART_DESCRIPTOR)}</strong>
			</p>
			{base === null && readFailed === null && <Spinner data-flx="solocrew.configs.shared-part.spinner" />}
			{readFailed !== null && (
				<p className={styles.problem} data-flx="solocrew.configs.shared-part.problem">
					{i18n._(M.INSTRUCTIONS_READ_FAILED_DESCRIPTOR, {reason: readFailed})}
				</p>
			)}
			{base !== null && lines.length === 0 && (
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
});

/** The shared part's page: its editor, whose save goes into every config SoloCrew manages, on every Mac. */
const SharedPage = observer(function SharedPage(props: Listings & {onBack: () => void}) {
	const {i18n} = useLingui();
	return (
		<section className={styles.section} data-flx="solocrew.configs.shared-page.section">
			<BackButton
				onBack={props.onBack}
				disabled={props.workspace !== null && partEdit(props.workspace, null).saving}
				data-flx="solocrew.configs.shared-page.back-button"
			/>
			<h3 className={styles.heading} data-flx="solocrew.configs.shared-page.heading">
				{i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTOR)}
			</h3>
			<p className={styles.description} data-flx="solocrew.configs.shared-page.description">
				{i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTION_DESCRIPTOR)}
			</p>
			{/* Its text is kept per SoloCrew folder, which the window's state names: it waits for it. */}
			{props.workspace === null ? (
				<Spinner data-flx="solocrew.configs.shared-page.spinner" />
			) : (
				<InstructionsEditor
					{...props}
					workspace={props.workspace}
					name={null}
					title={i18n._(M.SHARED_INSTRUCTIONS_DESCRIPTOR)}
					data-flx="solocrew.configs.shared-page.instructions-editor"
				/>
			)}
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
	workspace,
	name,
	title,
	macs,
	label,
	onRelist,
	onApplied,
}: Omit<Listings, 'workspace'> & {workspace: string; name: string | null; title: string}) {
	const {i18n} = useLingui();
	const part = partEdit(workspace, name);
	useEffect(() => {
		void part.open(desktop);
	}, [part, desktop]);
	const save = async (revision?: string | null) => {
		const applied = await part.save(desktop, revision);
		if (applied !== null) onApplied(applied);
	};
	const retry = async (device: SoloCrewDevice, run: () => Promise<SoloCrewConfigApplied>, only?: string) => {
		const next = await part.retry(device, run, only);
		if (next !== null) onApplied([next]);
	};
	// Apply again covers every config of the row on that Mac, which may have come or gone since the tab read them: once
	// it ends, that Mac is read again rather than patched with what was applied.
	const applyAgain = async (device: SoloCrewDevice) => {
		const next = await part.retry(device, () =>
			name === null ? applyEvery(desktop, device) : applyOn(desktop, name, device),
		);
		if (next !== null) void onRelist(device);
	};
	// On the shared part's results, a Mac's row is about every name there: replacing one name's file is a try of that
	// name alone, whose failure is said under it and leaves the row's own.
	const replace = (device: SoloCrewDevice, configName: string) =>
		askUseSoloCrew(i18n, label(device), configName, () => {
			void retry(device, () => applyOn(desktop, configName, device, true), name === null ? configName : undefined);
		});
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
	const refused = outcome?.kind === 'saved' ? outcome.refused : null;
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
							disabled={problem !== null || retrying !== null}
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
							{/* Nothing to say written where each config of it was left as someone edited it. */}
							{(row.outcome !== 'applied' || row.written) && (
								<p
									className={row.outcome === 'applied' ? styles.description : styles.problem}
									data-flx="solocrew.configs.instructions-editor.applied-outcome"
								>
									{appliedText(row)}
								</p>
							)}
							{row.outcome !== 'applied' && (
								<div className={styles.actions} data-flx="solocrew.configs.instructions-editor.applied-actions">
									<Button
										variant="secondary"
										small
										submitting={retrying === row.device}
										disabled={retrying !== null && retrying !== row.device}
										onClick={() => void applyAgain(row.device)}
										data-flx="solocrew.configs.instructions-editor.button.apply-again"
									>
										{i18n._(M.APPLY_AGAIN_DESCRIPTOR)}
									</Button>
								</div>
							)}
							{row.edited.map((configName) => {
								// Why this name's own last Use SoloCrew's didn't apply, from the shared part's results.
								const why = refused?.get(row.device)?.get(configName);
								return (
									<div
										key={configName}
										className={styles.choice}
										data-flx="solocrew.configs.instructions-editor.edited"
									>
										<div className={styles.row} data-flx="solocrew.configs.instructions-editor.edited-row">
											<p className={styles.problem} data-flx="solocrew.configs.instructions-editor.edited-note">
												{i18n._(M.APPLIED_EDITED_DESCRIPTOR, {mac: label(row.device), name: configName})}
											</p>
											<Button
												variant="secondary"
												small
												submitting={retrying === row.device}
												disabled={retrying !== null && retrying !== row.device}
												onClick={() => replace(row.device, configName)}
												data-flx="solocrew.configs.instructions-editor.button.use-solocrew"
											>
												{i18n._(M.USE_SOLOCREW_DESCRIPTOR)}
											</Button>
										</div>
										{why !== undefined && (
											<p
												className={styles.problem}
												role="alert"
												data-flx="solocrew.configs.instructions-editor.edited-failed"
											>
												{i18n._(M.APPLY_FAILED_DESCRIPTOR, {mac: label(row.device), reason: why})}
											</p>
										)}
									</div>
								);
							})}
						</div>
					))}
				</div>
			)}
			<div className={styles.actions} data-flx="solocrew.configs.instructions-editor.actions">
				<Button
					small
					submitting={saving}
					// Held while another try runs, whose answer is about the save before.
					disabled={!part.unsaved || problem !== null || outcome?.kind === 'changed' || retrying !== null}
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
	const {desktop, devices, macs, label, listings, reading, onRelist, onBack, onMade} = props;
	const {i18n} = useLingui();
	const [device, setDevice] = useState<SoloCrewDevice>(THIS_MAC);
	const known = useConfigNames(desktop);
	// A name offered, or null while one is typed.
	const [picked, setPicked] = useState<string | null>(null);
	const [typed, setTyped] = useState('');
	const [making, setMaking] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const mac = label(device);
	const listing = listings.get(device);
	// The names that Mac has for this platform, once its configs are read: the field waits for them.
	const missing = listing?.outcome === 'listed' ? null : notListed(listing);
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
	// Create stays enabled while it makes one, keeping its focus: `submitting` holds it then.
	const ready = has !== null && name !== '' && problem === null;
	const create = async () => {
		if (!ready || making) return;
		setMaking(true);
		setFailed(null);
		const made = await trackCreation(
			device,
			desktop
				.newDeviceConfig(device, name)
				.catch((error: unknown): SoloCrewNewConfig => ({outcome: 'failed', reason: errorReason(error)})),
		);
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
			{missing !== null ? (
				<MacNotListed
					mac={mac}
					row={missing}
					busy={reading.has(device)}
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
