// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: one set of instructions and skills per config name, for every Claude config the app manages. The
// sources are in the SoloCrew folder, which its git sync brings to every Mac: configs/INSTRUCTIONS.md, the
// shared part, configs/<name>/INSTRUCTIONS.md, that name's own part, and configs/<name>/skills/<skill>/. A
// config the app manages is a folder of the SoloCrew folder's harness/claude/ named after it, links
// resolved, on this Mac or a paired device; the app writes CLAUDE.md there, made from the two parts under a
// header that holds the hash of what follows it, and in skills/ a relative link to each skill's source. It
// never writes over what someone else wrote: a CLAUDE.md without its header, or changed since the app wrote
// it, stays as it is unless the user asks for SoloCrew's. On this Mac the app reads and writes the files
// itself; on a device a fixed script reads them, this Mac decides with the same code, and a second fixed
// script makes the changes, each only while what it changes is as it was read.

import {createHash} from 'node:crypto';
import fs, {type FileHandle} from 'node:fs/promises';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {readExactPlainRecord} from '@electron/common/PlainRecord';
import type {DeviceTools} from '@electron/main/SoloCrewDevices';
import {
	folderInside,
	isAbsolutePathValue,
	isDirectory,
	readSoloCrewConfig,
	type SoloCrewConfig,
	type SoloCrewPaths,
} from '@electron/main/SoloCrewHome';
import {askDevice, type DeviceAnswer, LIST_CONFIGS, offeredConfigs} from '@electron/main/SoloCrewRemote';
import {writeModePreservingAtomically} from '@electron/main/SoloCrewSprite';
import {
	isConfigName,
	type SoloCrewConfigApplied,
	type SoloCrewConfigEntry,
	type SoloCrewConfigName,
	type SoloCrewConfigs,
	type SoloCrewConfigUser,
	type SoloCrewDeviceRecord,
	type SoloCrewInstructions,
	type SoloCrewInstructionsSave,
	type SoloCrewInstructionsState,
	type SoloCrewSkill,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const logger = createChildLogger('SoloCrewConfigs');

const INSTRUCTIONS = 'INSTRUCTIONS.md';
const CLAUDE_MD = 'CLAUDE.md';
/** The most a part of the instructions holds, in UTF-8 bytes. */
export const MAX_INSTRUCTIONS_BYTES = 256 * 1024;
// Its words may change from one build to the next: the form and the hash tell the app's own file.
const HEADER = /^<!-- SoloCrew: .* sha256=([0-9a-f]{64}) -->$/;
const REVISION = /^[0-9a-f]{64}$/;
// Names Claude Code keeps for itself in a config's skills/ (synced/: the skills a claude.ai account syncs):
// a source linked under one would have Claude Code write into configs/ through the link.
const RESERVED_SKILL = /^(synced|anthropic-skills.*)$/i;

type Answered = Extract<DeviceAnswer, {ok: true}>;

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
// Config names are ASCII; they compare ignoring case, as macOS's default volume does, and so do skills.
const fold = (name: string) => name.normalize('NFC').toLowerCase();
const isSkillName = (name: string) => !name.startsWith('.') && !RESERVED_SKILL.test(name);
const gone = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
// A text read from a CLAUDE.md that the settings window could save as a part, so adopting it loses nothing:
// UTF-8 (a byte that isn't reads as U+FFFD), without NUL, 256 KB at most.
const savable = (text: string) =>
	!text.includes('\0') && !text.includes('\uFFFD') && Buffer.byteLength(text, 'utf8') <= MAX_INSTRUCTIONS_BYTES;

/** Takes the configs to apply, by name and folder. */
export type ConfigPick = (name: string, folder: string) => boolean;
export const everyConfig: ConfigPick = () => true;

/** The configs of a name, ignoring case. */
export function named(name: string): ConfigPick {
	return (other) => fold(other) === fold(name);
}

function configsFolder(soloCrewFolder: string): string {
	return path.join(soloCrewFolder, 'configs');
}

function harnessFolder(soloCrewFolder: string): string {
	return path.join(soloCrewFolder, 'harness', 'claude');
}

/** What a managed config's skills/<skill> leads to: relative, so the same link is right on every Mac and in git. */
export function skillLink(name: string, skill: string): string {
	return `../../../../configs/${name}/skills/${skill}`;
}

/** The name of a config the app may manage: a folder of `soloCrewFolder`'s harness/claude/ named as configs are. */
function managedName(soloCrewFolder: string, folder: string): string | null {
	const name = path.basename(folder);
	return path.dirname(folder) === harnessFolder(soloCrewFolder) && isConfigName(name) ? name : null;
}

/** A device's config name by its path's shape, ~/SoloCrew/harness/claude/<name>: the device checks its home. */
function shapedName(folder: string): string | null {
	const name = path.basename(folder);
	return path.dirname(folder).endsWith('/SoloCrew/harness/claude') && isConfigName(name) ? name : null;
}

/** The folders in this Mac's SoloCrew folder's harness/claude/, hidden ones left out, in name order. */
export async function harnessFolders(soloCrewFolder: string): Promise<Array<string>> {
	const harness = harnessFolder(soloCrewFolder);
	const names = (await fs.readdir(harness).catch(() => [])).filter((name) => !name.startsWith('.')).sort();
	const folders = names.map((name) => path.join(harness, name)).filter(isAbsolutePathValue);
	const found = await Promise.all(folders.map(async (folder) => ((await isDirectory(folder)) ? [folder] : [])));
	return found.flat();
}

/** Whether a folder here is a folder of its own, or not there yet: a link there leads to one others use. */
async function ownFolder(folder: string): Promise<boolean> {
	const stats = await fs.lstat(folder).catch(() => null);
	return stats === null || stats.isDirectory();
}

/**
 * Whether config `name`'s folder here is one the app manages: not there yet, or, links resolved,
 * harness/claude/<name> of the SoloCrew folder itself. A link anywhere on the way to it (the folder,
 * harness/ or harness/claude/) leads to someone's own files (~/.claude, another workspace), which the app
 * never writes into.
 */
async function managedHere(soloCrewFolder: string, folder: string, name: string): Promise<boolean> {
	if ((await fs.lstat(folder).catch(() => null)) === null) return true;
	return (await folderInside(soloCrewFolder, folder)) === path.join(harnessFolder(soloCrewFolder), name);
}

/**
 * CLAUDE.md as the app writes it for config `name`: a header line, then the shared part, a blank line and
 * the own part, each without trailing whitespace and a blank one left out; null when both are blank. The
 * header says where the text comes from and holds the SHA-256 of everything after it.
 */
export function composeInstructions(name: string, shared: string, own: string): string | null {
	const parts = [shared, own].map((part) => part.trimEnd()).filter((part) => part !== '');
	if (parts.length === 0) return null;
	const body = `${parts.join('\n\n')}\n`;
	const from = `configs/INSTRUCTIONS.md and configs/${name}/INSTRUCTIONS.md in the SoloCrew folder`;
	return `<!-- SoloCrew: written from ${from}; change those, or this config in SoloCrew settings, not this file. sha256=${sha256(body)} -->\n${body}`;
}

/** Whether `text` has the app's header: `yes` while the rest still has its hash, `edited` once it doesn't. */
function writtenByApp(text: string): 'yes' | 'edited' | 'no' {
	const end = text.indexOf('\n');
	const hash = HEADER.exec(end === -1 ? text : text.slice(0, end))?.[1];
	if (hash === undefined) return 'no';
	return sha256(end === -1 ? '' : text.slice(end + 1)) === hash ? 'yes' : 'edited';
}

/**
 * CLAUDE.md as read. `sum` stands for what was read (a hash here, cksum's line on a device, `missing` or
 * `other`): a change goes ahead only while it is still that.
 */
export interface InstructionsFile {
	/**
	 * `other`: a link, a folder, anything but a file, which the app never follows or writes through, or a file
	 * it can't read, which it never writes over.
	 */
	readonly kind: 'missing' | 'file' | 'other';
	readonly text: string;
	readonly sum: string;
	readonly mode: number;
}

const MISSING: InstructionsFile = {kind: 'missing', text: '', sum: 'missing', mode: 0o644};
const OTHER: InstructionsFile = {kind: 'other', text: '', sum: 'other', mode: 0o644};

/** A managed config as read on its Mac. */
export interface ConfigFacts {
	readonly file: InstructionsFile;
	/** What its skills/ holds: each entry's link target, null for anything that isn't a link. */
	readonly entries: ReadonlyMap<string, string | null>;
	/**
	 * The skills whose source is on that Mac where the config's links reach it: in configs/<name>/skills/,
	 * the name as the config spells it.
	 */
	readonly sources: ReadonlySet<string>;
	/**
	 * Whether links made in skills/ stay the config's own: skills/ is a folder of its own (a link would put
	 * the app's links into another folder, one other configs share, say) or not there yet. A managed
	 * config's folder is harness/claude/<name> itself once links are resolved, so they lead where they say.
	 */
	readonly linkable: boolean;
}

/** A config name's sources on this Mac. */
export interface ConfigSources {
	readonly shared: string;
	/** null while configs/<name>/INSTRUCTIONS.md is missing. */
	readonly own: string | null;
	readonly skills: ReadonlySet<string>;
}

/** A change on a Mac, made only while what it changes is as it was read. */
export type ConfigChange =
	| {readonly kind: 'put'; readonly file: string; readonly sum: string; readonly mode: number; readonly text: string}
	| {readonly kind: 'aside'; readonly file: string; readonly sum: string; readonly to: string}
	| {readonly kind: 'remove'; readonly file: string; readonly sum: string}
	| {readonly kind: 'link' | 'unlink'; readonly file: string; readonly target: string};

export interface ConfigPlan {
	readonly instructions: SoloCrewInstructionsState;
	readonly skills: ReadonlyArray<SoloCrewSkill>;
	/** CLAUDE.md's text, saved as the name's own part on this Mac before anything is written there. */
	readonly adopt: string | null;
	readonly changes: ReadonlyArray<ConfigChange>;
}

const isSkillChange = (change: ConfigChange) => change.kind === 'link' || change.kind === 'unlink';

/** This Mac's local time, as a CLAUDE.md put aside is named. */
function stamp(now: Date): string {
	const two = (value: number) => String(value).padStart(2, '0');
	const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
	return `${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/**
 * What config `name` in `folder` is next to its sources, and the changes that make it what the app writes.
 * A CLAUDE.md that is missing, blank or the app's own is written, or the app's removed when there is
 * nothing to write; one without the app's header, while the name has no own part yet, becomes that part
 * (`adopt`) when the window could save its text as one; anything else is `edited` and left, unless
 * `replaceEdited` puts it aside first. Each skill whose source is on that Mac is linked when nothing is at
 * its name; the app's own links whose source is gone there are removed first, which frees their names.
 */
export function planConfig(
	folder: string,
	name: string,
	facts: ConfigFacts,
	sources: ConfigSources,
	replaceEdited = false,
): ConfigPlan {
	const {file} = facts;
	const written = file.kind === 'file' ? writtenByApp(file.text) : 'no';
	// A blank file says nothing anyone would lose.
	const blank = file.kind === 'file' && written === 'no' && file.text.trim() === '';
	const theirs = file.kind === 'file' && written === 'no' && !blank;
	const adopt = theirs && sources.own === null && savable(file.text) ? file.text : null;
	const next = composeInstructions(name, sources.shared, adopt ?? sources.own ?? '');
	const edited = file.kind === 'other' || written === 'edited' || (theirs && adopt === null);
	const there = file.kind === 'file' && !blank ? file.text : null;
	let instructions: SoloCrewInstructionsState = 'stale';
	if (edited) instructions = 'edited';
	else if (next === there) instructions = next === null ? 'none' : 'current';
	const target = path.join(folder, CLAUDE_MD);
	const changes: Array<ConfigChange> = [];
	if (instructions === 'stale') {
		changes.push(
			next === null
				? {kind: 'remove', file: target, sum: file.sum}
				: {kind: 'put', file: target, sum: file.sum, mode: file.mode, text: next},
		);
	} else if (edited && replaceEdited) {
		changes.push({kind: 'aside', file: target, sum: file.sum, to: `${target}.edited-${stamp(new Date())}`});
		if (next !== null) changes.push({kind: 'put', file: target, sum: 'missing', mode: file.mode, text: next});
	}
	const link = (skill: string) => skillLink(name, skill);
	// The app's own links whose source is gone there, never at a name Claude Code keeps for itself (the app
	// makes none there): removed in this apply, so their names are free for its links, and a source renamed
	// only in case is linked again at once.
	const stale = (entry: string, linked: string | null) =>
		isSkillName(entry) && linked === link(entry) && !facts.sources.has(entry);
	// On a volume that ignores case, skills/Review is what skills/review names.
	const at = new Map(
		[...facts.entries]
			.filter(([entry, linked]) => !stale(entry, linked))
			.map(([entry, linked]) => [fold(entry), linked]),
	);
	const skills = [...new Set([...sources.skills, ...facts.sources])].sort().map((skill): SoloCrewSkill => {
		if (!facts.sources.has(skill)) return {skill, state: 'not-here'};
		const entry = at.get(fold(skill));
		if (!facts.linkable) return {skill, state: 'conflict'};
		if (entry === undefined) return {skill, state: 'missing'};
		return {skill, state: entry === link(skill) && facts.entries.get(skill) === entry ? 'linked' : 'conflict'};
	});
	if (facts.linkable) {
		// Removed first: a link is made only while nothing is at its name, in any case.
		for (const [entry, linked] of facts.entries) {
			if (stale(entry, linked)) {
				changes.push({kind: 'unlink', file: path.join(folder, 'skills', entry), target: link(entry)});
			}
		}
		for (const {skill, state} of skills) {
			if (state === 'missing')
				changes.push({kind: 'link', file: path.join(folder, 'skills', skill), target: link(skill)});
		}
	}
	return {instructions, skills, adopt, changes};
}

/** Who uses a config on a Mac: this Mac's Steward (`local`), and the agents and the Steward recorded there with it. */
export function usersOf(config: SoloCrewConfig, device: string, folder: string): Array<SoloCrewConfigUser> {
	const users: Array<SoloCrewConfigUser> = [];
	if (device === THIS_MAC && config.sprite?.claudeConfig === folder) {
		users.push({kind: 'steward', id: THIS_MAC, name: config.sprite.name});
	}
	for (const agent of config.agents) {
		if (agent.device === device && agent.claudeConfig === folder)
			users.push({kind: 'agent', id: agent.id, name: agent.name});
	}
	for (const steward of config.stewards ?? []) {
		if (steward.device === device && steward.claudeConfig === folder) {
			users.push({kind: 'steward', id: steward.id, name: steward.name});
		}
	}
	return users;
}

function entryOf(
	config: SoloCrewConfig,
	device: string,
	folder: string,
	exists: boolean,
	name: string | null,
	plan: ConfigPlan | null,
): SoloCrewConfigEntry {
	return {
		path: folder,
		platform: 'claude',
		name,
		exists,
		instructions: plan?.instructions ?? null,
		skills: plan?.skills ?? null,
		usedBy: usersOf(config, device, folder),
	};
}

/** The folders in `folder` that hold a SKILL.md: the skills there. */
async function skillsIn(folder: string): Promise<Set<string>> {
	const names = (await fs.readdir(folder).catch(() => [])).filter(isSkillName);
	const isSkill = (name: string) =>
		fs.stat(path.join(folder, name, 'SKILL.md')).then(
			(stats) => stats.isFile(),
			() => false,
		);
	const found = await Promise.all(names.map(async (name) => ((await isSkill(name)) ? [name] : [])));
	return new Set(found.flat());
}

/** A config name's sources in this Mac's SoloCrew folder; configs/<name>/ in another case serves it, as the volume does. */
export async function readSources(soloCrewFolder: string, name: string): Promise<ConfigSources> {
	const [shared, own, skills] = await Promise.all([
		readInstructions(soloCrewFolder, null),
		readInstructions(soloCrewFolder, name),
		skillsIn(path.join(configsFolder(soloCrewFolder), name, 'skills')),
	]);
	return {shared: shared.text, own: own.revision === null ? null : own.text, skills};
}

// Never through a link at its name (ELOOP), nor waiting on a pipe there.
const READ_ONLY = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

/** CLAUDE.md here: what it is, its text and its mode, all from the one file opened, never through a link there. */
async function readInstructionsFile(file: string): Promise<InstructionsFile> {
	let handle: FileHandle;
	try {
		handle = await fs.open(file, READ_ONLY);
	} catch (error) {
		if (gone(error)) return MISSING;
		// A link there, or a file the app can't read, is someone else's: never written over.
		if (['ELOOP', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return OTHER;
		throw error;
	}
	try {
		const stats = await handle.stat();
		if (!stats.isFile()) return OTHER;
		const bytes = await handle.readFile();
		return {kind: 'file', text: bytes.toString('utf8'), sum: sha256(bytes), mode: stats.mode & 0o777};
	} finally {
		await handle.close();
	}
}

async function readEntries(folder: string): Promise<Map<string, string | null>> {
	const entries = (await fs.readdir(folder, {withFileTypes: true}).catch(() => [])).filter(
		(entry) => !entry.name.startsWith('.'),
	);
	const read = await Promise.all(
		entries.map(async (entry): Promise<[string, string | null]> => {
			const linked = entry.isSymbolicLink() ? await fs.readlink(path.join(folder, entry.name)).catch(() => null) : null;
			return [entry.name, linked];
		}),
	);
	return new Map(read);
}

/** planConfig for managed config `name` in `folder` here, whose skills' sources are this Mac's sources too. */
async function planHere(
	soloCrewFolder: string,
	folder: string,
	name: string,
	replaceEdited = false,
): Promise<ConfigPlan> {
	const sources = await readSources(soloCrewFolder, name);
	const [file, entries, linkable] = await Promise.all([
		readInstructionsFile(path.join(folder, CLAUDE_MD)),
		readEntries(path.join(folder, 'skills')),
		ownFolder(path.join(folder, 'skills')),
	]);
	return planConfig(folder, name, {file, entries, sources: sources.skills, linkable}, sources, replaceEdited);
}

// What writes to this Mac's configs/ and its managed configs takes turns: a part saved from the window, an
// own part adopted from a CLAUDE.md and this Mac's applies never land over each other, and an apply always
// reads the sources a save before it wrote. A task run here never waits for another one queued here.
let writing: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
	const next = writing.then(task, task);
	writing = next.catch(() => undefined);
	return next;
}

/** Makes the changes here, each only while what it changes is as it was read. */
export async function changeHere(changes: ReadonlyArray<ConfigChange>): Promise<void> {
	const unchanged = async (file: string, sum: string) => (await readInstructionsFile(file)).sum === sum;
	for (const change of changes) {
		switch (change.kind) {
			case 'put':
				await writeModePreservingAtomically(change.file, change.text, change.mode, () =>
					unchanged(change.file, change.sum),
				);
				break;
			case 'aside':
				if ((await unchanged(change.file, change.sum)) && (await unchanged(change.to, 'missing'))) {
					await fs.rename(change.file, change.to);
				}
				break;
			case 'remove':
				if (await unchanged(change.file, change.sum)) await fs.rm(change.file);
				break;
			case 'link':
				// skills/ alone is made: a config folder gone since stays gone.
				await fs.mkdir(path.dirname(change.file)).catch((error: NodeJS.ErrnoException) => {
					if (error.code !== 'EEXIST') throw error;
				});
				// Something put there since it was read stays.
				await fs.symlink(change.target, change.file).catch((error: NodeJS.ErrnoException) => {
					if (error.code !== 'EEXIST') throw error;
				});
				break;
			case 'unlink':
				if ((await fs.readlink(change.file).catch(() => null)) === change.target) await fs.unlink(change.file);
				break;
		}
	}
}

async function entryHere(config: SoloCrewConfig, folder: string): Promise<SoloCrewConfigEntry> {
	const soloCrew = config.workspace;
	const shaped = managedName(soloCrew, folder);
	const name = shaped !== null && (await managedHere(soloCrew, folder, shaped)) ? shaped : null;
	const plan = name === null ? null : await planHere(soloCrew, folder, name);
	return entryOf(config, THIS_MAC, folder, await isDirectory(folder), name, plan);
}

/** The configs this Mac offers (`offered`), each with what the app makes of it and who uses it. */
export async function configsHere(config: SoloCrewConfig, offered: ReadonlyArray<string>): Promise<SoloCrewConfigs> {
	try {
		return {outcome: 'listed', configs: await Promise.all(offered.map((folder) => entryHere(config, folder)))};
	} catch (error) {
		return {outcome: 'failed', reason: errorMessage(error)};
	}
}

/**
 * Applies the managed configs on this Mac that `pick` takes, in its turn. A read or write that fails stops
 * only its config's apply: the others go on, and the outcome is `failed`, with the first reason, naming its
 * config, and the configs that were applied.
 */
export function applyHere(
	config: SoloCrewConfig,
	pick: ConfigPick,
	replaceEdited = false,
): Promise<SoloCrewConfigApplied> {
	const soloCrew = config.workspace;
	return oneAtATime(async (): Promise<SoloCrewConfigApplied> => {
		const configs: Array<SoloCrewConfigEntry> = [];
		let reason: string | null = null;
		for (const folder of await harnessFolders(soloCrew)) {
			const name = managedName(soloCrew, folder);
			if (name === null || !pick(name, folder) || !(await managedHere(soloCrew, folder, name))) continue;
			try {
				const plan = await planHere(soloCrew, folder, name, replaceEdited);
				// Saved as the window saves a part, in this turn already (savePart); an own part that came
				// meanwhile makes the file one someone else wrote: it stays.
				const adopted =
					plan.adopt === null ||
					(await savePart(soloCrew, {name, text: plan.adopt, revision: null})).outcome === 'saved';
				await changeHere(adopted ? plan.changes : plan.changes.filter(isSkillChange));
				configs.push(await entryHere(config, folder));
			} catch (error) {
				reason ??= `${name}: ${errorMessage(error)}`;
			}
		}
		return {device: THIS_MAC, outcome: reason === null ? 'applied' : 'failed', reason, configs};
	});
}

// What a file is now, as both scripts tell it: its cksum line while it is a file the account can read;
// `other` for a link (never followed), anything but a file, or a file it can't read, which the app never
// writes over; `missing` when nothing is there, not even a link.
const NOW = `now() { if [ -L "$1" ]; then echo other; elif [ -f "$1" ] && [ -r "$1" ]; then cksum < "$1" || echo other; elif [ -e "$1" ]; then echo other; else echo missing; fi; }`;

// What a device's SoloCrew folder has of its managed configs, whose files alone are read: each folder in
// harness/claude/ named as configs are that is, links resolved, that very folder of the SoloCrew folder
// (PRELUDE's inside; a link on the way leads to someone's own files). In one pass, every value (each
// CLAUDE.md as now() tells it, with a file's mode; whether its skills/ is a folder of its own or not there
// yet), then the text of each CLAUDE.md it can read, each entry in its skills/ with its link target, and
// the skills in ~/SoloCrew/configs/<name>/skills/ with the name as the config spells it, which is what its
// links reach on that volume (each NUL-separated), all in base64, so each cksum is taken before its text
// is read. With the configs the device offers (LIST_CONFIGS), and which of them, and of the values, are
// folders there.
const READ = String.raw`${NOW}
h="$HOME/SoloCrew/harness/claude" root="$HOME/SoloCrew"
managed() {
	for d in "$h"/*/; do
		n=${'$'}{d%/}; n=${'$'}{n##*/}
		case $n in -* | *[!A-Za-z0-9_-]*) ;; *) inside "$h/$n" && [ "$kept" = "$h/$n" ] && printf '%s\n' "$n" ;; esac
	done
}
section values
say home "$HOME"
${LIST_CONFIGS}
for c in "$h/steward" "$HOME/.claude" "$h"/*/ "$@"; do c=${'$'}{c%/}; [ -d "$c" ] && say exists "$c"; done
for n in $(managed); do
	f="$h/$n/CLAUDE.md" s="$h/$n/skills"
	c=$(now "$f")
	case $c in missing | other) say "claude:$n" "$c" ;; *) say "claude:$n" "$c$tab$(stat -f %Lp "$f")" ;; esac
	[ ! -L "$s" ] && { [ ! -e "$s" ] || [ -d "$s" ]; } && say linkable "$n"
done
for n in $(managed); do
	f="$h/$n/CLAUDE.md"
	if [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ]; then section "text:$n"; /usr/bin/base64 < "$f"; fi
	section "skills:$n"
	for e in "$h/$n/skills"/*; do
		if [ -L "$e" ]; then printf '%s\0%s\0' "${'$'}{e##*/}" "$(readlink "$e")"
		elif [ -e "$e" ]; then printf '%s\0\0' "${'$'}{e##*/}"; fi
	done | /usr/bin/base64
	section "sources:$n"
	for k in "$HOME/SoloCrew/configs/$n/skills"/*/SKILL.md; do
		[ -f "$k" ] && { k=${'$'}{k%/*}; printf '%s\0' "${'$'}{k##*/}"; }
	done | /usr/bin/base64
done
finish`;

// The changes, each only while what it changes is as it was read: a file as now() tells it, a link by its
// target. A text comes in base64 and is written beside its file, which is checked right before the text
// is moved over it: an edit saved meanwhile stays, and the text written beside it goes. A move never goes
// into a folder a link at its target leads to (mv -h). A change whose file changed since is skipped; one
// that fails stops the script, saying which. Nothing is printed before the configs are read again, the
// answer.
const WRITE = `${NOW}
fail() { echo "Couldn’t change $1" >&2; exit 3; }
while [ $# -gt 0 ]; do
	case $1 in
		put)
			t=$(mktemp "$2.XXXXXX") && printf '%s' "$5" | /usr/bin/base64 -D > "$t" && chmod "$4" "$t" ||
				{ rm -f "$t"; fail "$2"; }
			if [ "$(now "$2")" = "$3" ]; then mv -fh "$t" "$2" || { rm -f "$t"; fail "$2"; }; else rm -f "$t"; fi
			shift 5 || exit 3 ;;
		aside) if [ "$(now "$2")" = "$3" ] && [ "$(now "$4")" = missing ]; then mv -h "$2" "$4" || fail "$2"; fi; shift 4 || exit 3 ;;
		remove) if [ "$(now "$2")" = "$3" ]; then rm -f "$2" || fail "$2"; fi; shift 3 || exit 3 ;;
		link)
			if [ "$(now "$2")" = missing ]; then { [ -d "${'$'}{2%/*}" ] || mkdir "${'$'}{2%/*}"; } && ln -s "$3" "$2" || fail "$2"; fi
			shift 3 || exit 3 ;;
		unlink) if [ -L "$2" ] && [ "$(readlink "$2")" = "$3" ]; then rm -f "$2" || fail "$2"; fi; shift 3 || exit 3 ;;
		*) echo "Unknown change $1" >&2; exit 3 ;;
	esac
done
${READ}`;

const decoded = (answer: Answered, section: string) =>
	Buffer.from(answer.sections.get(section) ?? '', 'base64').toString('utf8');

/** The device's SoloCrew folder, as its home says. */
const soloCrewThere = (answer: Answered) => `${answer.values.get('home')?.[0] ?? ''}/SoloCrew`;

function factsThere(answer: Answered, name: string): ConfigFacts {
	const said = answer.values.get(`claude:${name}`)?.[0];
	const [sum = '', mode] = (said ?? '').split('\t');
	let file = MISSING;
	if (said !== undefined && said !== 'missing') {
		file =
			mode === undefined
				? OTHER
				: {kind: 'file', text: decoded(answer, `text:${name}`), sum, mode: Number.parseInt(mode, 8)};
	}
	const fields = decoded(answer, `skills:${name}`).split('\0');
	const entries = new Map<string, string | null>();
	for (let index = 0; index + 1 < fields.length; index += 2) entries.set(fields[index], fields[index + 1] || null);
	// Found there by the config's own spelling, as its links will be: configs/<name>/ in another case serves
	// the name only on a volume that ignores case. Each name ends with a NUL.
	const sources = new Set(decoded(answer, `sources:${name}`).split('\0').slice(0, -1).filter(isSkillName));
	// One not made yet has nothing in the way.
	const linkable = said === undefined || (answer.values.get('linkable') ?? []).includes(name);
	return {file, entries, sources, linkable};
}

async function entryThere(
	config: SoloCrewConfig,
	device: SoloCrewDeviceRecord,
	answer: Answered,
	folder: string,
): Promise<SoloCrewConfigEntry> {
	const exists = (answer.values.get('exists') ?? []).includes(folder);
	// Managed there while READ reads it as such (that very folder, links resolved), or while it isn't there.
	const shaped = managedName(soloCrewThere(answer), folder);
	const name = shaped !== null && (!exists || answer.values.has(`claude:${shaped}`)) ? shaped : null;
	const plan =
		name === null
			? null
			: planConfig(folder, name, factsThere(answer, name), await readSources(config.workspace, name));
	return entryOf(config, device.id, folder, exists, name, plan);
}

/** The configs a device offers and those its agents and Steward use there (`recorded`), as configsHere lists this Mac's. */
export async function configsOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	config: SoloCrewConfig,
	recorded: ReadonlyArray<string>,
): Promise<SoloCrewConfigs> {
	const answer = await askDevice(tools, paths, device, READ, recorded);
	if (!answer.ok) return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: answer.reason};
	const offered = offeredConfigs(answer, recorded);
	try {
		const configs = await Promise.all(offered.map((folder) => entryThere(config, device, answer, folder)));
		return {outcome: 'listed', configs};
	} catch (error) {
		return {outcome: 'failed', reason: errorMessage(error)};
	}
}

/** Makes `changes` on the device, each only while what it changes is as it was read; answers with what is there then. */
export function changeOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	changes: ReadonlyArray<ConfigChange>,
): Promise<DeviceAnswer> {
	const values = changes.flatMap((change) => {
		switch (change.kind) {
			case 'put':
				return ['put', change.file, change.sum, change.mode.toString(8), Buffer.from(change.text).toString('base64')];
			case 'aside':
				return ['aside', change.file, change.sum, change.to];
			case 'remove':
				return ['remove', change.file, change.sum];
			default:
				return [change.kind, change.file, change.target];
		}
	});
	return askDevice(tools, paths, device, WRITE, values);
}

/**
 * Applies the managed configs on a device that `pick` takes: read there, decided here, changed there. A
 * change skipped because another write came first (an apply from another call, say) is planned again from
 * what the device answered, three times at most. A device that doesn't answer is `unreachable`.
 */
export async function applyOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	config: SoloCrewConfig,
	pick: ConfigPick,
	replaceEdited = false,
): Promise<SoloCrewConfigApplied> {
	const failed = (reason: string, unreachable = false): SoloCrewConfigApplied => ({
		device: device.id,
		outcome: unreachable ? 'unreachable' : 'failed',
		reason,
		configs: [],
	});
	try {
		const first = await askDevice(tools, paths, device, READ, []);
		if (!first.ok) return failed(first.reason, first.unreachable);
		let answer: Answered = first;
		const harness = harnessFolder(soloCrewThere(answer));
		const names = [...answer.values.keys()].flatMap((key) => {
			const name = key.startsWith('claude:') ? key.slice('claude:'.length) : '';
			return isConfigName(name) && pick(name, path.join(harness, name)) ? [name] : [];
		});
		for (let attempt = 0; attempt < 3; attempt += 1) {
			const read = answer;
			const changes: Array<ConfigChange> = [];
			// A config gone since stays gone: nothing makes its folder again.
			for (const name of names.filter((each) => read.values.has(`claude:${each}`))) {
				const sources = await readSources(config.workspace, name);
				const plan = planConfig(path.join(harness, name), name, factsThere(read, name), sources, replaceEdited);
				// Saved on this Mac as the window saves a part, in its turn; an own part that came meanwhile makes
				// the file one someone else wrote: it stays.
				const adopted =
					plan.adopt === null ||
					(await saveInstructions(config.workspace, {name, text: plan.adopt, revision: null})).outcome === 'saved';
				changes.push(...(adopted ? plan.changes : plan.changes.filter(isSkillChange)));
			}
			if (changes.length === 0) break;
			const changed = await changeOnDevice(tools, paths, device, changes);
			if (!changed.ok) return failed(changed.reason, changed.unreachable);
			answer = changed;
		}
		const after = answer;
		const configs = await Promise.all(
			names
				.filter((name) => after.values.has(`claude:${name}`))
				.map((name) => entryThere(config, device, after, path.join(harness, name))),
		);
		return {device: device.id, outcome: 'applied', reason: null, configs};
	} catch (error) {
		return failed(errorMessage(error));
	}
}

/** Applies the managed configs that `pick` takes on this Mac (`device` null) or on a paired device. */
export function applyOn(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	config: SoloCrewConfig,
	pick: ConfigPick,
	replaceEdited = false,
): Promise<SoloCrewConfigApplied> {
	return device === null
		? applyHere(config, pick, replaceEdited)
		: applyOnDevice(tools, paths, device, config, pick, replaceEdited);
}

/** Says in the log what applying left undone: a file someone edited, skills not linked, a Mac that failed. */
export function logApplied(applied: SoloCrewConfigApplied): void {
	if (applied.outcome !== 'applied') {
		logger.warn('Could not write a config’s instructions and skills', {
			outcome: applied.outcome,
			reason: applied.reason,
		});
	}
	for (const entry of applied.configs) {
		if (entry.instructions === 'edited') {
			logger.warn('Left a CLAUDE.md someone else wrote or changed as it is', {config: entry.name});
		}
		const unlinked = (entry.skills ?? []).filter((skill) => skill.state !== 'linked');
		if (unlinked.length > 0)
			logger.warn('Some of a config’s skills aren’t linked', {config: entry.name, skills: unlinked});
	}
}

/**
 * Before a start: the config's instructions and skills, when the app manages it, on this Mac (`device`
 * null) or on the start's device. What it leaves undone is only logged: the agent starts with what it has.
 */
export async function applyBeforeStart(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	claudeConfig: string,
): Promise<void> {
	const config = await readSoloCrewConfig(paths);
	const name = device === null ? managedName(config.workspace, claudeConfig) : shapedName(claudeConfig);
	// Picked by its whole path, ignoring case: a folder of that shape elsewhere is not the one starting. The
	// folders picked from are made from the same SoloCrew folder as the start's path (config.workspace here,
	// $HOME/SoloCrew there), so only the case of the last part can differ: the start may have the path as it
	// is offered, harness/claude/steward, for a folder spelled Steward there.
	const starting: ConfigPick = (_name, folder) => fold(folder) === fold(claudeConfig);
	if (name !== null) logApplied(await applyOn(tools, paths, device, config, starting));
}

/** Every config name known: managed configs here, folders in configs/, and those recorded anywhere, once each. */
export async function configNames(
	config: SoloCrewConfig,
	offered: ReadonlyArray<string>,
): Promise<Array<SoloCrewConfigName>> {
	const soloCrew = config.workspace;
	const folders = await fs.readdir(configsFolder(soloCrew), {withFileTypes: true}).catch(() => []);
	const sources = folders.flatMap((entry) => (entry.isDirectory() && isConfigName(entry.name) ? [entry.name] : []));
	// This Mac's Steward and agents use configs `offered` has (claudeConfigCandidates offers them): only the
	// agents and Stewards on devices are left, named by their path's shape there.
	const recorded = [...config.agents, ...(config.stewards ?? [])].flatMap((record) =>
		record.device === THIS_MAC ? [] : (shapedName(record.claudeConfig) ?? []),
	);
	const names = new Map<string, string>();
	for (const name of [...offered.flatMap((folder) => managedName(soloCrew, folder) ?? []), ...sources, ...recorded]) {
		if (!names.has(fold(name))) names.set(fold(name), name);
	}
	const sorted = [...names.keys()].sort().flatMap((key) => names.get(key) ?? []);
	return Promise.all(
		sorted.map(async (name) => {
			const {own, skills} = await readSources(soloCrew, name);
			return {name, shared: own !== null || skills.size > 0};
		}),
	);
}

function instructionsPath(soloCrewFolder: string, name: string | null): string {
	return path.join(configsFolder(soloCrewFolder), ...(name === null ? [] : [name]), INSTRUCTIONS);
}

/** A name's own part, or with null the shared part, and the SHA-256 of what was read (null while it is missing). */
export async function readInstructions(soloCrewFolder: string, name: string | null): Promise<SoloCrewInstructions> {
	try {
		const bytes = await fs.readFile(instructionsPath(soloCrewFolder, name));
		return {text: bytes.toString('utf8'), revision: sha256(bytes)};
	} catch (error) {
		if (gone(error)) return {text: '', revision: null};
		throw error;
	}
}

/** What the window sends to save a part, checked before any file is touched. */
export function readInstructionsSave(value: unknown): SoloCrewInstructionsSave {
	const record = readExactPlainRecord({value, expectedKeys: ['name', 'text', 'revision', 'workspace']});
	if (record === null) throw new Error('Invalid instructions');
	const {name, text, revision, workspace} = record;
	if (name !== null && !isConfigName(name)) throw new Error('Invalid config name');
	if (typeof text !== 'string' || text.includes('\0')) throw new Error('Invalid instructions');
	if (revision !== null && (typeof revision !== 'string' || !REVISION.test(revision))) {
		throw new Error('Invalid instructions');
	}
	if (typeof workspace !== 'string' || workspace === '') throw new Error('Invalid instructions');
	if (Buffer.byteLength(text, 'utf8') > MAX_INSTRUCTIONS_BYTES) {
		throw new Error('The instructions are too long, 256 KB at most');
	}
	return {name, text, revision, workspace};
}

/** A part to save in a SoloCrew folder the caller names: the window's save, its folder checked already, or an adopt. */
type PartSave = Omit<SoloCrewInstructionsSave, 'workspace'>;

type Saved =
	| {readonly outcome: 'saved'; readonly revision: string | null}
	| ({readonly outcome: 'changed'} & SoloCrewInstructions);

/**
 * Saves a part unless it changed since `revision` was read (an agent, or another Mac's sync, changed it):
 * then it says so, with what is there now. An empty text removes the file. It takes no turn of its own:
 * saveInstructions takes one for it, and a task already in its turn (an apply here adopting a CLAUDE.md)
 * calls it as it is, since one waiting for a later turn there would wait for itself.
 */
async function savePart(soloCrewFolder: string, save: PartSave): Promise<Saved> {
	const current = await readInstructions(soloCrewFolder, save.name);
	if (current.revision !== save.revision) return {outcome: 'changed', ...current};
	const file = instructionsPath(soloCrewFolder, save.name);
	if (save.text === '') {
		// Read missing: nothing to remove, and a file a sync made since stays.
		if (save.revision !== null) await fs.rm(file, {force: true});
		return {outcome: 'saved', revision: null};
	}
	await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o755});
	const mode = await fs.stat(file).then(
		(stats) => stats.mode & 0o777,
		() => 0o644,
	);
	const unchanged = async () => (await readInstructions(soloCrewFolder, save.name)).revision === save.revision;
	if (!(await writeModePreservingAtomically(file, save.text, mode, unchanged))) {
		return {outcome: 'changed', ...(await readInstructions(soloCrewFolder, save.name))};
	}
	return {outcome: 'saved', revision: sha256(save.text)};
}

/** Saves a part (savePart), in its turn. */
export function saveInstructions(soloCrewFolder: string, save: PartSave): Promise<Saved> {
	return oneAtATime(() => savePart(soloCrewFolder, save));
}

/**
 * Makes harness/claude/<name> in this Mac's SoloCrew folder (0700, with its parents), unless a folder of
 * that name is there, in any case, which is then the one.
 */
export async function newConfigHere(
	soloCrewFolder: string,
	name: string,
): Promise<
	| {readonly outcome: 'created' | 'exists'; readonly config: string}
	| {readonly outcome: 'failed'; readonly reason: string}
> {
	const there = (await harnessFolders(soloCrewFolder)).find((folder) => fold(path.basename(folder)) === fold(name));
	if (there !== undefined) return {outcome: 'exists', config: there};
	const config = path.join(harnessFolder(soloCrewFolder), name);
	try {
		await fs.mkdir(config, {recursive: true, mode: 0o700});
		return {outcome: 'created', config};
	} catch (error) {
		return {outcome: 'failed', reason: errorMessage(error)};
	}
}
