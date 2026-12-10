// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the Configs tab of SoloCrew settings makes of the Mac app's answers (SoloCrewContract): a Mac's
// row from its configs and their checks, the names a Mac doesn't have yet, a config's page across Macs, what
// saving instructions or applying a config came to on each Mac, and the parts of the instructions being
// edited, kept outside the tab. Kept apart from the components, so the node tests reach it.

import {errorReason, foldName} from '@app/features/solocrew/SpriteSetup';
import {
	isConfigName,
	isNewConfigName,
	type SoloCrewCheck,
	type SoloCrewConfigApplied,
	type SoloCrewConfigEntry,
	type SoloCrewConfigName,
	type SoloCrewConfigs,
	type SoloCrewConfigUser,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewInstructions,
	type SoloCrewSkillState,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

/** A part of the instructions the Mac app saves: UTF-8, 256 KB at most. */
const MAX_INSTRUCTIONS_BYTES = 256 * 1024;

/** The platforms' names, which stay as they are in every language; another platform shows by its ID. */
const PLATFORM_NAMES: Readonly<Record<string, string>> = {claude: 'Claude'};

export function platformLabel(platform: string): string {
	return PLATFORM_NAMES[platform] ?? platform;
}

/**
 * A config's name by its path, harness/claude/<name> in a SoloCrew folder: on this Mac in `workspace`, on a
 * device in its ~/SoloCrew (`workspace` null), as the Mac app names the configs it manages.
 */
export function configNameOf(path: string, workspace: string | null): string | null {
	const cut = path.lastIndexOf('/');
	const parent = path.slice(0, cut);
	const name = path.slice(cut + 1);
	const harness =
		workspace === null ? parent.endsWith('/SoloCrew/harness/claude') : parent === `${workspace}/harness/claude`;
	return harness && isConfigName(name) ? name : null;
}

/** The names of the managed configs among `configs`, once each ignoring case; of one platform when given. */
export function managedNames(configs: ReadonlyArray<SoloCrewConfigEntry>, platform?: string): Array<string> {
	const names = new Map<string, string>();
	for (const {name, platform: its} of configs) {
		if (name !== null && (platform === undefined || its === platform) && !names.has(foldName(name))) {
			names.set(foldName(name), name);
		}
	}
	return [...names.values()];
}

/** A config's check, as the tab keeps it: null while it runs, or why it failed. */
export type CheckAnswer = SoloCrewCheck | {readonly error: string} | null;

/** Where a config's check is kept: its Mac and its path. */
export function checkKey(device: SoloCrewDevice, path: string): string {
	return `${device}\n${path}`;
}

/**
 * A config's sign-in, as its mark says it: `unknown` when the check failed, Claude Code is missing there, or
 * the config isn't Claude's, which `check` doesn't cover.
 */
export type SignIn = 'yes' | 'no' | 'checking' | 'unknown';

export function signIn(entry: SoloCrewConfigEntry, answer: CheckAnswer | undefined): SignIn {
	if (entry.platform !== 'claude') return 'unknown';
	if (answer == null) return 'checking';
	if ('error' in answer || answer.loggedIn === null) return 'unknown';
	return answer.loggedIn ? 'yes' : 'no';
}

interface RowConfig {
	readonly entry: SoloCrewConfigEntry;
	/** Its name, or its path when the app doesn't manage it. */
	readonly label: string;
	readonly signIn: SignIn;
}

/**
 * What a Mac's row shows: `checking` until its configs are first read, why they couldn't be, or its configs by
 * platform, each with its sign-in.
 */
type MacRow =
	| {readonly kind: 'checking'}
	| {readonly kind: 'unreachable' | 'failed'; readonly reason: string}
	| {
			readonly kind: 'listed';
			readonly groups: ReadonlyArray<{readonly platform: string; readonly configs: ReadonlyArray<RowConfig>}>;
	  };

/** A Mac's row while its configs aren't listed. */
export type NotListed = Exclude<MacRow, {readonly kind: 'listed'}>;

/** What a Mac whose configs aren't listed says: checking until they are first read, else why they couldn't be. */
export function notListed(listing: Exclude<SoloCrewConfigs, {readonly outcome: 'listed'}> | undefined): NotListed {
	return listing === undefined ? {kind: 'checking'} : {kind: listing.outcome, reason: listing.reason};
}

export function macRow(
	device: SoloCrewDevice,
	listing: SoloCrewConfigs | undefined,
	checks: ReadonlyMap<string, CheckAnswer>,
): MacRow {
	if (listing?.outcome !== 'listed') return notListed(listing);
	const groups = new Map<string, Array<RowConfig>>();
	for (const entry of listing.configs) {
		const answer = checks.get(checkKey(device, entry.path));
		const configs = groups.get(entry.platform) ?? [];
		configs.push({entry, label: entry.name ?? entry.path, signIn: signIn(entry, answer)});
		groups.set(entry.platform, configs);
	}
	return {kind: 'listed', groups: [...groups].map(([platform, configs]) => ({platform, configs}))};
}

/** A name other Macs have, offered to one that doesn't, with the Macs known to have it. */
export interface NameOffer {
	readonly name: string;
	readonly from: ReadonlyArray<string>;
}

/**
 * The names the app knows (`known`) that a Mac doesn't have (`has`), ignoring case, and only those the Mac
 * app makes a config for (never steward, which every Mac has). `elsewhere` gives the Macs known to have each.
 */
export function offeredNames(
	known: ReadonlyArray<SoloCrewConfigName>,
	has: ReadonlyArray<string>,
	elsewhere: ReadonlyArray<{readonly label: string; readonly names: ReadonlyArray<string>}>,
): Array<NameOffer> {
	const there = new Set(has.map(foldName));
	return known
		.filter(({name}) => isNewConfigName(name) && !there.has(foldName(name)))
		.map(({name}) => ({
			name,
			from: elsewhere
				.filter((mac) => mac.names.some((other) => foldName(other) === foldName(name)))
				.map((mac) => mac.label),
		}));
}

/** Why a typed new name can't be made on a Mac that has `has`: the config-name rule, or one it has. */
export function newNameProblem(typed: string, has: ReadonlyArray<string>): 'rule' | 'taken' | null {
	const name = typed.trim();
	if (name === '') return null;
	if (!isNewConfigName(name)) return 'rule';
	return has.some((other) => foldName(other) === foldName(name)) ? 'taken' : null;
}

/** Why the Mac app would refuse to save `text` as a part, said before it does: too long, or a NUL in it. */
export function instructionsProblem(text: string): 'too-long' | 'nul' | null {
	if (text.includes('\0')) return 'nul';
	return new TextEncoder().encode(text).length > MAX_INSTRUCTIONS_BYTES ? 'too-long' : null;
}

/** A Mac's configs as the tab holds them: undefined until they are first read. */
interface MacListing {
	readonly device: SoloCrewDevice;
	readonly listing: SoloCrewConfigs | undefined;
}

/** What a managed config's page shows, across Macs. */
interface NamedConfig {
	/**
	 * The Macs that have it, each with its configs of that name (one per platform) and what those need, from the
	 * ones whose folder is there: one listed before it is there (`notYet`) has nothing an apply could write yet.
	 */
	readonly macs: ReadonlyArray<{
		readonly device: SoloCrewDevice;
		readonly entries: ReadonlyArray<SoloCrewConfigEntry>;
		readonly notYet: boolean;
		/** A CLAUDE.md older than its sources, which Apply writes. */
		readonly stale: boolean;
		/** A CLAUDE.md someone else changed, which Use SoloCrew's replaces. */
		readonly edited: boolean;
		/** A skill not linked yet, which Apply links. */
		readonly unlinked: boolean;
	}>;
	/** The Macs whose configs aren't read yet, or couldn't be: they may have it too. */
	readonly unknown: ReadonlyArray<{readonly device: SoloCrewDevice; readonly row: NotListed}>;
	/**
	 * Each of its skills, with its state on each Mac whose config of that name is there: one listed before it
	 * exists has no links to make yet, and no apply reaches it.
	 */
	readonly skills: ReadonlyArray<{
		readonly skill: string;
		readonly states: ReadonlyArray<{readonly device: SoloCrewDevice; readonly state: SoloCrewSkillState}>;
	}>;
	/** Who uses it, on which Mac. */
	readonly usedBy: ReadonlyArray<{readonly device: SoloCrewDevice; readonly user: SoloCrewConfigUser}>;
}

export function namedConfig(name: string, listings: ReadonlyArray<MacListing>): NamedConfig {
	const macs: Array<NamedConfig['macs'][number]> = [];
	const unknown: Array<NamedConfig['unknown'][number]> = [];
	for (const {device, listing} of listings) {
		if (listing?.outcome !== 'listed') {
			unknown.push({device, row: notListed(listing)});
			continue;
		}
		const entries = listing.configs.filter((entry) => entry.name !== null && foldName(entry.name) === foldName(name));
		if (entries.length === 0) continue;
		const there = entries.filter((entry) => entry.exists);
		macs.push({
			device,
			entries,
			notYet: there.length < entries.length,
			stale: there.some((entry) => entry.instructions === 'stale'),
			edited: there.some((entry) => entry.instructions === 'edited'),
			unlinked: there.some((entry) => entry.skills?.some((skill) => skill.state === 'missing')),
		});
	}
	const skills = new Map<string, Array<{device: SoloCrewDevice; state: SoloCrewSkillState}>>();
	for (const {device, entries} of macs) {
		for (const entry of entries) {
			for (const {skill, state} of entry.skills ?? []) {
				const states = skills.get(skill) ?? [];
				if (entry.exists) states.push({device, state});
				skills.set(skill, states);
			}
		}
	}
	return {
		macs,
		unknown,
		skills: [...skills].sort(([a], [b]) => a.localeCompare(b)).map(([skill, states]) => ({skill, states})),
		usedBy: macs.flatMap(({device, entries}) =>
			entries.flatMap((entry) => entry.usedBy.map((user) => ({device, user}))),
		),
	};
}

/** What applying came to on one Mac, as the page says it: with the configs whose CLAUDE.md was edited. */
interface AppliedRow {
	readonly device: SoloCrewDevice;
	readonly outcome: SoloCrewConfigApplied['outcome'];
	readonly reason: string | null;
	/** The names of its configs SoloCrew left as someone else edited them, once each. */
	readonly edited: ReadonlyArray<string>;
	/** Something was written there: not when each config of it was left as someone else edited it. */
	readonly written: boolean;
}

/**
 * Each Mac's apply, in the tab's order of Macs (`order`), any other after them; one that applied nothing has
 * no config of that name, and isn't listed.
 */
export function appliedRows(
	applied: ReadonlyArray<SoloCrewConfigApplied>,
	order: ReadonlyArray<SoloCrewDevice>,
): Array<AppliedRow> {
	const at = (device: SoloCrewDevice) => {
		const index = order.indexOf(device);
		return index === -1 ? order.length : index;
	};
	return applied
		.filter(({outcome, configs}) => outcome !== 'applied' || configs.length > 0)
		.sort((a, b) => at(a.device) - at(b.device))
		.map(({device, outcome, reason, configs}) => ({
			device,
			outcome,
			reason,
			edited: managedNames(configs.filter((entry) => entry.instructions === 'edited')),
			written: configs.some((entry) => entry.instructions !== 'edited'),
		}));
}

/** `entries` with each of `updates` in place of the one at its path; with `adding`, the others after them. */
function replaceEntries(
	entries: ReadonlyArray<SoloCrewConfigEntry>,
	updates: ReadonlyArray<SoloCrewConfigEntry>,
	adding: boolean,
): Array<SoloCrewConfigEntry> {
	const byPath = new Map(updates.map((entry) => [entry.path, entry]));
	const known = new Set(entries.map((entry) => entry.path));
	const added = adding ? updates.filter((entry) => !known.has(entry.path)) : [];
	return [...entries.map((entry) => byPath.get(entry.path) ?? entry), ...added];
}

/**
 * A Mac's apply after another try there. A whole one (Apply again) covers every config the Mac's outcome is
 * about, so it takes that outcome's place, and a config gone since goes with it. A try of the one name `only` of
 * the many (Use SoloCrew's on the shared part's results) leaves the Mac's outcome as the last whole apply left
 * it, about the other names too, and its own failure is said by name (PartEdit.retry). Once it applied, its
 * configs take the place of that name's, matched ignoring case as the Mac app matches names, so one gone since
 * goes; one that didn't apply only puts the configs it returned in place of those at the same paths.
 */
export function mergeApplied(
	previous: SoloCrewConfigApplied,
	next: SoloCrewConfigApplied,
	only?: string,
): SoloCrewConfigApplied {
	if (only === undefined) return next;
	if (next.outcome !== 'applied') return {...previous, configs: replaceEntries(previous.configs, next.configs, true)};
	const others = previous.configs.filter((entry) => entry.name === null || foldName(entry.name) !== foldName(only));
	return {...previous, configs: [...others, ...next.configs]};
}

/** Several applies on one Mac, one per name, as one: the first that didn't apply says why. */
export function combineApplied(
	device: SoloCrewDevice,
	results: ReadonlyArray<SoloCrewConfigApplied>,
): SoloCrewConfigApplied {
	const problem = results.find((result) => result.outcome !== 'applied');
	return {
		device,
		outcome: problem?.outcome ?? 'applied',
		reason: problem?.reason ?? null,
		configs: results.flatMap((result) => result.configs),
	};
}

/** A Mac's listing with the configs an apply there returned in place of those at the same paths. */
export function withApplied(listing: SoloCrewConfigs, applied: SoloCrewConfigApplied): SoloCrewConfigs {
	if (listing.outcome !== 'listed') return listing;
	return {...listing, configs: replaceEntries(listing.configs, applied.configs, false)};
}

/** Why a try of one name on a Mac (Use SoloCrew's on the shared part's results) didn't apply, by Mac, then name. */
type NameFailures = ReadonlyMap<SoloCrewDevice, ReadonlyMap<string, string>>;

/**
 * What the last save of a part came to: changed since its revision, with what is there now, saved, with each
 * Mac's apply and the tries of one name since that failed, or refused.
 */
type SaveOutcome =
	| {readonly kind: 'changed'; readonly theirs: SoloCrewInstructions}
	| {
			readonly kind: 'saved';
			readonly applied: ReadonlyArray<SoloCrewConfigApplied>;
			readonly refused: NameFailures;
	  }
	| {readonly kind: 'failed'; readonly reason: string};

/**
 * `refused` after another try on `device`: a whole one (no `only`) clears that Mac's, as its outcome takes their
 * place; a try of the name `only` says why it didn't apply, or clears that name's once it did.
 */
function triedName(
	refused: NameFailures,
	device: SoloCrewDevice,
	only: string | undefined,
	next: SoloCrewConfigApplied,
): NameFailures {
	const after = new Map(refused);
	if (only === undefined) {
		after.delete(device);
		return after;
	}
	const names = new Map(after.get(device));
	if (next.outcome === 'applied') names.delete(only);
	else names.set(only, next.reason ?? next.outcome);
	if (names.size === 0) after.delete(device);
	else after.set(device, names);
	return after;
}

/**
 * A part of the instructions being edited, the shared one or a name's own, kept outside the tab: leaving it, or
 * closing settings, while its text isn't saved or a save runs loses neither, and the part's page shows them again.
 */
class PartEdit {
	/** The part as read, or as last saved; null until it is read. */
	base: SoloCrewInstructions | null = null;
	text = '';
	readFailed: string | null = null;
	saving = false;
	/** The save under way, for a page opened meanwhile to take what it applied. */
	pending: Promise<ReadonlyArray<SoloCrewConfigApplied> | null> | null = null;
	outcome: SaveOutcome | null = null;
	/** The Mac another try after the save runs on: one at a time, and never with a save. */
	retrying: SoloCrewDevice | null = null;
	/** The read under way, which open() joins meanwhile: one at a time, so no older answer lands over a newer one. */
	private reading: Promise<void> | null = null;

	constructor(
		/** The SoloCrew folder it is edited for, which its save names: the Mac app refuses one for another. */
		private readonly workspace: string,
		private readonly name: string | null,
	) {
		makeAutoObservable<PartEdit, 'reading'>(this, {reading: false}, {autoBind: true, deep: false});
	}

	/** Its text differs from the part as read or saved. */
	get unsaved(): boolean {
		return this.base !== null && this.text !== this.base.text;
	}

	/**
	 * Reads the part afresh as a page that shows it opens, unless its text isn't saved or a save runs; while a read
	 * runs, the same one (its preview and its editor both open it).
	 */
	open(desktop: Pick<SoloCrewDesktopAPI, 'configInstructions'>): Promise<void> {
		if (this.reading !== null) return this.reading;
		if (this.unsaved || this.saving) return Promise.resolve();
		this.base = null;
		this.readFailed = null;
		this.outcome = null;
		this.reading = desktop
			.configInstructions(this.name)
			.then(
				(read) =>
					runInAction(() => {
						this.base = read;
						this.text = read.text;
					}),
				(error: unknown) =>
					runInAction(() => {
						this.readFailed = errorReason(error);
					}),
			)
			.finally(() => {
				this.reading = null;
			});
		return this.reading;
	}

	type(text: string): void {
		this.text = text;
	}

	/** Takes the part as it is there now in place of the text typed. */
	useTheirs(theirs: SoloCrewInstructions): void {
		this.base = theirs;
		this.text = theirs.text;
		this.outcome = null;
	}

	/**
	 * Saves the text over `revision`, the one it was edited from unless the user keeps theirs over a newer one.
	 * Returns what each Mac's apply came to once saved, else null; nothing while a save or another try runs.
	 */
	save(
		desktop: Pick<SoloCrewDesktopAPI, 'saveConfigInstructions'>,
		revision: string | null = this.base?.revision ?? null,
	): Promise<ReadonlyArray<SoloCrewConfigApplied> | null> {
		if (this.base === null || this.saving || this.retrying !== null) return Promise.resolve(null);
		this.saving = true;
		this.outcome = null;
		this.pending = this.send(desktop, this.text, revision);
		return this.pending;
	}

	private async send(
		desktop: Pick<SoloCrewDesktopAPI, 'saveConfigInstructions'>,
		text: string,
		revision: string | null,
	): Promise<ReadonlyArray<SoloCrewConfigApplied> | null> {
		try {
			const saved = await desktop.saveConfigInstructions({name: this.name, text, revision, workspace: this.workspace});
			runInAction(() => {
				if (saved.outcome === 'changed') {
					this.outcome = {kind: 'changed', theirs: {text: saved.text, revision: saved.revision}};
				} else {
					this.base = {text, revision: saved.revision};
					this.outcome = {kind: 'saved', applied: saved.applied, refused: new Map()};
				}
			});
			return saved.outcome === 'saved' ? saved.applied : null;
		} catch (error) {
			runInAction(() => {
				this.outcome = {kind: 'failed', reason: errorReason(error)};
			});
			return null;
		} finally {
			runInAction(() => {
				this.saving = false;
				this.pending = null;
			});
		}
	}

	/**
	 * Another try on one Mac after the save (Apply again, Use SoloCrew's): its outcome takes that Mac's place, as
	 * mergeApplied merges it, unless the part has another outcome by then. `only` names the one name it tries of the
	 * many that Mac's outcome is about (Use SoloCrew's on the shared part's results): that outcome stays, and the
	 * try's failure is kept by name. Nothing while a save or another try runs.
	 */
	async retry(
		device: SoloCrewDevice,
		run: () => Promise<SoloCrewConfigApplied>,
		only?: string,
	): Promise<SoloCrewConfigApplied | null> {
		if (this.retrying !== null || this.saving) return null;
		const started = this.outcome;
		this.retrying = device;
		const next = await run().catch(
			(error: unknown): SoloCrewConfigApplied => ({device, outcome: 'failed', reason: errorReason(error), configs: []}),
		);
		runInAction(() => {
			this.retrying = null;
			if (started?.kind !== 'saved' || this.outcome !== started) return;
			const applied = started.applied.map((each) => (each.device === device ? mergeApplied(each, next, only) : each));
			this.outcome = {kind: 'saved', applied, refused: triedName(started.refused, device, only, next)};
		});
		return next;
	}
}

// Plain, as deviceInstalls' map: each entry is made once and only dropped when its text is discarded.
// ponytail: module-level, as there is one settings window; a reload of the app drops what isn't saved.
const parts = new Map<string, PartEdit>();
// By the SoloCrew folder, whose files the part's save writes, and by the name as spelled, as a case-sensitive volume
// finds configs/<name>/ only so (null, the shared part, is no name).
const partKey = (workspace: string, name: string | null) => JSON.stringify([workspace, name]);

/**
 * The part `name` (null: the shared one) of the SoloCrew folder `workspace` being edited, the same for each page
 * that shows it. Asked for only once the window's state names the folder, so no text is kept under none.
 */
export function partEdit(workspace: string, name: string | null): PartEdit {
	const key = partKey(workspace, name);
	const part = parts.get(key) ?? new PartEdit(workspace, name);
	parts.set(key, part);
	return part;
}

/** Drops what the part's editor holds, unsaved text included: its page reads it afresh. */
export function discardPart(workspace: string, name: string | null): void {
	parts.delete(partKey(workspace, name));
}

/** The saves under way, whichever part and page started them, for a Configs tab that opens meanwhile. */
export function pendingSaves(): Array<Promise<ReadonlyArray<SoloCrewConfigApplied> | null>> {
	return [...parts.values()].flatMap(({pending}) => (pending === null ? [] : [pending]));
}
