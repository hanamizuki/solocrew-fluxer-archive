// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: one set of instructions and skills per config name, for every config the app manages, Claude Code's,
// Codex's, Grok's and Antigravity's (SoloCrewPlatforms). The sources are in the SoloCrew folder, which its git
// sync brings to every Mac: configs/INSTRUCTIONS.md, the shared part, configs/<name>/INSTRUCTIONS.md, that
// name's own part, and configs/<name>/skills/<skill>/. A config the app manages is a folder of the SoloCrew
// folder's harness/<platform>/ named after it, links resolved, on this Mac or a paired device; the app writes
// the platform's instructions file there (CLAUDE.md, AGENTS.md or .gemini/AGENTS.md), made from the two parts
// under a header that holds the hash of what follows it, and in its skills folder a relative link to each
// skill's source. It never writes over what someone else wrote: an instructions file without its header, or
// changed since the app wrote it, stays as it is unless the user asks for SoloCrew's. On this Mac the app
// reads and writes the files itself; on a device a fixed script reads them, this Mac decides with the same
// code, and a second fixed script makes the changes, each only while what it changes is as it was read. A
// Codex, Grok or Antigravity config is also checked here (checkConfig): Claude's keep their own check.
// Applying a Claude config also writes its name's connectors into it (SoloCrewConnectors).

import {createHash, randomBytes} from 'node:crypto';
import fs, {type FileHandle} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {errorMessage} from '@electron/common/ErrorMessage';
import {createChildLogger} from '@electron/common/Logger';
import {readExactPlainRecord} from '@electron/common/PlainRecord';
import {applyConnectorsHere, applyConnectorsOnDevice, CONNECTOR_RECORD} from '@electron/main/SoloCrewConnectors';
import type {DeviceTools} from '@electron/main/SoloCrewDevices';
import {
	folderInside,
	isAbsolutePathValue,
	isDirectory,
	readSoloCrewConfig,
	type SoloCrewConfig,
	type SoloCrewPaths,
} from '@electron/main/SoloCrewHome';
import {
	asksStatus,
	type CliAnswer,
	FIND_CLI,
	GROK_CONFIG,
	GROK_CONFIG_FILE,
	OTHER_PLATFORMS,
	type OtherPlatform,
	PLATFORMS,
	platformEnvironment,
	readCheck,
	versionOf,
} from '@electron/main/SoloCrewPlatforms';
import {
	askDevice,
	DEVICE_SETTING,
	type DeviceAnswer,
	type DeviceSetting,
	deviceTerminalCommand,
	LIST_CONFIGS,
	offeredConfigs,
	terminalLine,
} from '@electron/main/SoloCrewRemote';
import {
	accountEnvironment,
	findPlatformCli,
	PROBE_SCRIPT,
	recentPath,
	run,
	writeModePreservingAtomically,
} from '@electron/main/SoloCrewSprite';
import {
	isConfigName,
	isPlatform,
	SOLOCREW_PLATFORMS,
	type SoloCrewConfigApplied,
	type SoloCrewConfigCheck,
	type SoloCrewConfigEntry,
	type SoloCrewConfigName,
	type SoloCrewConfigs,
	type SoloCrewConfigUser,
	type SoloCrewDeviceRecord,
	type SoloCrewInstructions,
	type SoloCrewInstructionsSave,
	type SoloCrewInstructionsState,
	type SoloCrewPlatform,
	type SoloCrewSkill,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const logger = createChildLogger('SoloCrewConfigs');

const INSTRUCTIONS = 'INSTRUCTIONS.md';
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
// For a folder or file made only when it isn't there: one there already is fine, any other error isn't.
const unlessThere = (error: NodeJS.ErrnoException) => {
	if (error.code !== 'EEXIST') throw error;
};
// A text read from an instructions file that the settings window could save as a part, so adopting it loses
// nothing: UTF-8 (a byte that isn't reads as U+FFFD), without NUL, 256 KB at most.
const savable = (text: string) =>
	!text.includes('\0') && !text.includes('\uFFFD') && Buffer.byteLength(text, 'utf8') <= MAX_INSTRUCTIONS_BYTES;

/** Takes the configs to apply, by name and folder. */
export type ConfigPick = (name: string, folder: string) => boolean;
export const everyConfig: ConfigPick = () => true;

/** The configs of a name, ignoring case. */
export function named(name: string): ConfigPick {
	return (other) => fold(other) === fold(name);
}

/**
 * The config in `folder` alone, by its whole path ignoring case: for a start, whose path may be spelled as it
 * is offered (harness/claude/steward) for a folder spelled Steward there.
 */
function atFolder(folder: string): ConfigPick {
	return (_name, other) => fold(other) === fold(folder);
}

/**
 * The config in `folder` alone, by its whole path exactly as spelled: for the folder New config made or
 * found, whose path it has as the disk spells it. On a volume where case counts, Writer and writer are two
 * configs, and only the one asked for is written.
 */
export function atFolderAsSpelled(folder: string): ConfigPick {
	return (_name, other) => other === folder;
}

function configsFolder(soloCrewFolder: string): string {
	return path.join(soloCrewFolder, 'configs');
}

/** Where the SoloCrew folder keeps a platform's configs: harness/<platform>/. */
function harnessFolder(soloCrewFolder: string, platform: SoloCrewPlatform): string {
	return path.join(soloCrewFolder, 'harness', platform);
}

/**
 * What a managed config's skill link leads to: relative, so the same link is right on every Mac (and in git
 * for Claude's configs, the only ones the SoloCrew folder's history tracks), from the platform's skills folder
 * back up to the SoloCrew folder (four levels, six for Antigravity's).
 */
export function skillLink(name: string, skill: string, platform: SoloCrewPlatform = 'claude'): string {
	const up = '../'.repeat(3 + PLATFORMS[platform].skills.split('/').length);
	return `${up}configs/${name}/skills/${skill}`;
}

/** The name of a config the app may manage: a folder of `soloCrewFolder`'s harness/<platform>/ named as configs are. */
function managedName(soloCrewFolder: string, folder: string, platform: SoloCrewPlatform = 'claude'): string | null {
	const name = path.basename(folder);
	return path.dirname(folder) === harnessFolder(soloCrewFolder, platform) && isConfigName(name) ? name : null;
}

/** A device's config name by its path's shape, ~/SoloCrew/harness/claude/<name>: the device checks its home. */
function shapedName(folder: string): string | null {
	const name = path.basename(folder);
	return path.dirname(folder).endsWith('/SoloCrew/harness/claude') && isConfigName(name) ? name : null;
}

/** The folders in this Mac's SoloCrew folder's harness/<platform>/, hidden ones left out, in name order. */
export async function harnessFolders(
	soloCrewFolder: string,
	platform: SoloCrewPlatform = 'claude',
): Promise<Array<string>> {
	const harness = harnessFolder(soloCrewFolder, platform);
	const names = (await fs.readdir(harness).catch(() => [])).filter((name) => !name.startsWith('.')).sort();
	const folders = names.map((name) => path.join(harness, name)).filter(isAbsolutePathValue);
	const found = await Promise.all(folders.map(async (folder) => ((await isDirectory(folder)) ? [folder] : [])));
	return found.flat();
}

/**
 * The Codex, Grok or Antigravity configs this Mac offers: the platform's own folder in the home (~/.codex,
 * ~/.grok or ~/.gemini) when it is there, then the folders in the SoloCrew folder's harness/<platform>/.
 */
export async function platformFolders(soloCrewFolder: string, platform: OtherPlatform): Promise<Array<string>> {
	const own = path.join(os.homedir(), PLATFORMS[platform].defaultHome);
	return [...((await isDirectory(own)) ? [own] : []), ...(await harnessFolders(soloCrewFolder, platform))];
}

/**
 * fork: the configs of `platform` the app manages in this Mac's SoloCrew folder, the folders of its
 * harness/<platform>/ that are, links resolved, that very folder: the configs an agent through OpenAB may have.
 */
export async function managedFolders(soloCrewFolder: string, platform: SoloCrewPlatform): Promise<Array<string>> {
	const folders = await harnessFolders(soloCrewFolder, platform);
	const managed = await Promise.all(
		folders.map(async (folder) => {
			const name = managedName(soloCrewFolder, folder, platform);
			return name !== null && (await managedHere(soloCrewFolder, folder, name, platform)) ? [folder] : [];
		}),
	);
	return managed.flat();
}

/**
 * Whether each folder on the way from `root` to `root/relative`, that one included, is a folder of its own
 * or not there yet: a link there (or a file) leads to one others use, or to someone's own files.
 */
async function ownPath(root: string, relative: string): Promise<boolean> {
	let folder = root;
	for (const part of relative.split('/').filter((each) => each !== '.')) {
		folder = path.join(folder, part);
		const stats = await fs.lstat(folder).catch(() => null);
		if (stats === null) return true;
		if (!stats.isDirectory()) return false;
	}
	return true;
}

/**
 * Whether config `name`'s folder here is one the app manages: not there yet, or, links resolved,
 * harness/<platform>/<name> of the SoloCrew folder itself. A link anywhere on the way to it (the folder,
 * harness/ or harness/<platform>/) leads to someone's own files (~/.claude, another workspace), which the
 * app never writes into.
 */
async function managedHere(
	soloCrewFolder: string,
	folder: string,
	name: string,
	platform: SoloCrewPlatform,
): Promise<boolean> {
	if ((await fs.lstat(folder).catch(() => null)) === null) return true;
	return (await folderInside(soloCrewFolder, folder)) === path.join(harnessFolder(soloCrewFolder, platform), name);
}

/**
 * The instructions file as the app writes it for config `name`, on every platform: a header line, then the
 * shared part, a blank line and the own part, each without trailing whitespace and a blank one left out;
 * null when both are blank. The header says where the text comes from and holds the SHA-256 of everything
 * after it.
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
 * A config's instructions file as read. `sum` stands for what was read (a hash here, cksum's line on a
 * device, `missing` or `other`): a change goes ahead only while it is still that.
 */
export interface InstructionsFile {
	/**
	 * `other`: a link, a folder, anything but a file, which the app never follows or writes through, or a file
	 * it can't read, which it never writes over. `elsewhere`: a link or a file on the way to it from the
	 * config's folder (`.gemini` a link to the account's ~/.gemini, say), so whatever is there is someone
	 * else's: never read, written or put aside.
	 */
	readonly kind: 'missing' | 'file' | 'other' | 'elsewhere';
	readonly text: string;
	readonly sum: string;
	readonly mode: number;
}

const MISSING: InstructionsFile = {kind: 'missing', text: '', sum: 'missing', mode: 0o644};
const OTHER: InstructionsFile = {kind: 'other', text: '', sum: 'other', mode: 0o644};
const ELSEWHERE: InstructionsFile = {kind: 'elsewhere', text: '', sum: 'elsewhere', mode: 0o644};

/** A managed config as read on its Mac. */
export interface ConfigFacts {
	readonly file: InstructionsFile;
	/** What its skills folder holds: each entry's link target, null for anything that isn't a link. */
	readonly entries: ReadonlyMap<string, string | null>;
	/**
	 * The skills whose source is on that Mac where the config's links reach it: in configs/<name>/skills/,
	 * the name as the config spells it.
	 */
	readonly sources: ReadonlySet<string>;
	/**
	 * Whether links made in its skills folder stay the config's own: that folder, and each on the way to it,
	 * is a folder of its own (a link would put the app's links into another folder, one other configs share,
	 * say) or not there yet. A managed config's folder is harness/<platform>/<name> itself once links are
	 * resolved, so they lead where they say.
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

/**
 * A change on a Mac, made only while what it changes is as it was read. `config`, first of a config's
 * changes, checks that the config's folder is still the folder it was (on a device, links resolved, that
 * very folder of the SoloCrew folder; here, a folder and not a link): one made a link since stops the
 * changes after it, which would go into the folder it leads to. `folder` makes one folder inside the
 * config's folder that a file or link goes into, or one on the way to it (.gemini/, skills/), alone, never
 * its parents, and only while nothing but a folder is there; a link there stops the changes after it.
 */
export type ConfigChange =
	| {readonly kind: 'put'; readonly file: string; readonly sum: string; readonly mode: number; readonly text: string}
	| {readonly kind: 'aside'; readonly file: string; readonly sum: string; readonly to: string}
	| {readonly kind: 'remove'; readonly file: string; readonly sum: string}
	| {readonly kind: 'config' | 'folder'; readonly file: string}
	| {readonly kind: 'link' | 'unlink'; readonly file: string; readonly target: string};

export interface ConfigPlan {
	readonly instructions: SoloCrewInstructionsState;
	readonly skills: ReadonlyArray<SoloCrewSkill>;
	/** The instructions file's text, saved as the name's own part on this Mac before anything is written there. */
	readonly adopt: string | null;
	readonly changes: ReadonlyArray<ConfigChange>;
}

// What an apply still makes when the own part it would adopt came meanwhile: the skills, with the folders on
// the way to them and, before them all, the check of the config's folder.
const isSkillChange = (change: ConfigChange) => ['link', 'unlink', 'folder', 'config'].includes(change.kind);

/** This Mac's local time, as an instructions file put aside is named. */
function stamp(now: Date): string {
	const two = (value: number) => String(value).padStart(2, '0');
	const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
	return `${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/**
 * What config `name` of `platform` in `folder` is next to its sources, and the changes that make it what the
 * app writes. An instructions file that is missing, blank or the app's own is written, or the app's removed
 * when there is nothing to write; one without the app's header, while the name has no own part yet, becomes
 * that part (`adopt`) when the window could save its text as one; anything else is `edited` and left,
 * unless `replaceEdited` puts it aside first (never one `elsewhere`). Each skill whose source is on that Mac
 * is linked when nothing is at its name; the app's own links whose source is gone there are removed first,
 * which frees their names. The folders inside the config's folder that a file or link goes into (.gemini/,
 * the skills folder and those on the way to it) come first, each made when it isn't there; and before
 * everything, whenever there is any change, the check of the config's folder itself (`config`).
 */
export function planConfig(
	folder: string,
	name: string,
	facts: ConfigFacts,
	sources: ConfigSources,
	replaceEdited = false,
	platform: SoloCrewPlatform = 'claude',
): ConfigPlan {
	const {file} = facts;
	const row = PLATFORMS[platform];
	const written = file.kind === 'file' ? writtenByApp(file.text) : 'no';
	// A blank file says nothing anyone would lose.
	const blank = file.kind === 'file' && written === 'no' && file.text.trim() === '';
	const theirs = file.kind === 'file' && written === 'no' && !blank;
	const adopt = theirs && sources.own === null && savable(file.text) ? file.text : null;
	const next = composeInstructions(name, sources.shared, adopt ?? sources.own ?? '');
	const edited =
		file.kind === 'other' || file.kind === 'elsewhere' || written === 'edited' || (theirs && adopt === null);
	const there = file.kind === 'file' && !blank ? file.text : null;
	let instructions: SoloCrewInstructionsState = 'stale';
	if (edited) instructions = 'edited';
	else if (next === there) instructions = next === null ? 'none' : 'current';
	// Each folder from the config's folder down to `relative`, a folder in it, outermost first (none for `.`,
	// the config's folder itself, which no change makes and the `config` change checks): made when it isn't
	// there, and checked right before anything changes in it to be the config's own still.
	const folders = (relative: string): Array<ConfigChange> => {
		const parts = relative === '.' ? [] : relative.split('/');
		return parts.map((_part, index) => ({kind: 'folder', file: path.join(folder, ...parts.slice(0, index + 1))}));
	};
	const target = path.join(folder, row.instructions);
	const changes: Array<ConfigChange> = [];
	const toFile: Array<ConfigChange> = [];
	if (instructions === 'stale') {
		toFile.push(
			next === null
				? {kind: 'remove', file: target, sum: file.sum}
				: {kind: 'put', file: target, sum: file.sum, mode: file.mode, text: next},
		);
	} else if (edited && replaceEdited && file.kind !== 'elsewhere') {
		toFile.push({kind: 'aside', file: target, sum: file.sum, to: `${target}.edited-${stamp(new Date())}`});
		if (next !== null) toFile.push({kind: 'put', file: target, sum: 'missing', mode: file.mode, text: next});
	}
	if (toFile.length > 0) changes.push(...folders(path.dirname(row.instructions)), ...toFile);
	const link = (skill: string) => skillLink(name, skill, platform);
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
		const skillsFolder = path.join(folder, row.skills);
		const toSkills: Array<ConfigChange> = [];
		// Removed first: a link is made only while nothing is at its name, in any case.
		for (const [entry, linked] of facts.entries) {
			if (stale(entry, linked)) {
				toSkills.push({kind: 'unlink', file: path.join(skillsFolder, entry), target: link(entry)});
			}
		}
		for (const {skill, state} of skills) {
			if (state === 'missing') toSkills.push({kind: 'link', file: path.join(skillsFolder, skill), target: link(skill)});
		}
		// The skills folder itself among them: one made a link since it was read takes no link, nor loses one.
		if (toSkills.length > 0) changes.push(...folders(row.skills), ...toSkills);
	}
	// The config's folder was read as its own: a link put in its place since would take every change after
	// this into the folder it leads to, so it is checked again before any of them.
	if (changes.length > 0) changes.unshift({kind: 'config', file: folder});
	return {instructions, skills, adopt, changes};
}

/**
 * Who uses a config on a Mac: this Mac's Steward (`local`), and the agents and the Steward recorded there with it.
 * fork: of `platform`'s: a Claude config's run Claude Code; another platform's are the agents through OpenAB of
 * that harness. So a folder two platforms list (harness/codex/<name> chosen as a Claude config, say) has each of
 * its users under its own platform's entry only.
 */
export function usersOf(
	config: SoloCrewConfig,
	device: string,
	folder: string,
	platform: SoloCrewPlatform = 'claude',
): Array<SoloCrewConfigUser> {
	const users: Array<SoloCrewConfigUser> = [];
	const claude = platform === 'claude';
	if (claude && device === THIS_MAC && config.sprite?.claudeConfig === folder) {
		users.push({kind: 'steward', id: THIS_MAC, name: config.sprite.name});
	}
	for (const agent of config.agents) {
		if (agent.device === device && agent.harness === platform && agent.claudeConfig === folder)
			users.push({kind: 'agent', id: agent.id, name: agent.name});
	}
	for (const steward of claude ? (config.stewards ?? []) : []) {
		if (steward.device === device && steward.claudeConfig === folder) {
			users.push({kind: 'steward', id: steward.id, name: steward.name});
		}
	}
	return users;
}

function entryOf(
	config: SoloCrewConfig,
	device: string,
	platform: SoloCrewPlatform,
	folder: string,
	exists: boolean,
	name: string | null,
	plan: ConfigPlan | null,
): SoloCrewConfigEntry {
	return {
		path: folder,
		platform,
		name,
		exists,
		instructions: plan?.instructions ?? null,
		skills: plan?.skills ?? null,
		// Each user under its own platform's entry (usersOf).
		usedBy: usersOf(config, device, folder, platform),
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

/** An instructions file here: what it is, its text and its mode, all from the one file opened, never through a link there. */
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

/**
 * planConfig for managed config `name` of `platform` in `folder` here, whose skills' sources are this Mac's
 * sources too. An instructions file in a folder of its own (.gemini/AGENTS.md) is read only while that folder
 * is the config's own.
 */
async function planHere(
	soloCrewFolder: string,
	platform: SoloCrewPlatform,
	folder: string,
	name: string,
	replaceEdited = false,
): Promise<ConfigPlan> {
	const row = PLATFORMS[platform];
	const sources = await readSources(soloCrewFolder, name);
	const [file, entries, linkable] = await Promise.all([
		ownPath(folder, path.dirname(row.instructions)).then((own) =>
			own ? readInstructionsFile(path.join(folder, row.instructions)) : ELSEWHERE,
		),
		readEntries(path.join(folder, row.skills)),
		ownPath(folder, row.skills),
	]);
	const facts = {file, entries, sources: sources.skills, linkable};
	return planConfig(folder, name, facts, sources, replaceEdited, platform);
}

// What writes to this Mac's configs/ and its managed configs takes turns: a part saved from the window, an
// own part adopted from an instructions file and this Mac's applies never land over each other, and an apply
// always reads the sources a save before it wrote. A task run here never waits for another one queued here.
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
			case 'config':
				// A link put at the config's folder since it was read leads to someone else's files: every change
				// after this one would land there, so they stop here.
				if (!(await fs.lstat(change.file)).isDirectory()) throw new Error(`${change.file} isn’t a folder`);
				break;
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
			case 'folder':
				// Alone, never with its parents: a config folder gone since stays gone.
				await fs.mkdir(change.file).catch(unlessThere);
				// A link put there since leads to someone else's files: what would go through it stops here.
				if (!(await fs.lstat(change.file)).isDirectory()) throw new Error(`${change.file} isn’t a folder`);
				break;
			case 'link':
				// Into the skills folder its folder change made or checked. Something put there since it was read stays.
				await fs.symlink(change.target, change.file).catch(unlessThere);
				break;
			case 'unlink':
				if ((await fs.readlink(change.file).catch(() => null)) === change.target) await fs.unlink(change.file);
				break;
			default: {
				const unknown: never = change;
				throw new Error(`Unknown change ${(unknown as ConfigChange).kind}`);
			}
		}
	}
}

/**
 * The name of the Claude config this Mac manages in `folder`, or null for one it doesn't: that very folder of
 * the SoloCrew folder's harness/claude/, never a link (to another config, to that one spelled otherwise on a
 * volume that minds case, or out of the SoloCrew folder), nor reached through one (harness/ or harness/claude/
 * a link), its name compared ignoring case, as a volume that ignores case may spell the folder otherwise than
 * the path a config records; one not there yet is, as managedHere says. Writes keep managedHere's exact check.
 */
export async function managedConfigName(config: SoloCrewConfig, folder: string): Promise<string | null> {
	const shaped = managedName(config.workspace, folder);
	if (shaped === null) return null;
	// On a volume that minds case, harness/claude/ a link to a sibling spelled otherwise would fold to the path.
	for (const above of [path.join(config.workspace, 'harness'), harnessFolder(config.workspace, 'claude')]) {
		if ((await fs.lstat(above).catch(() => null))?.isSymbolicLink()) return null;
	}
	const stats = await fs.lstat(folder).catch(() => null);
	if (stats === null) return shaped;
	if (stats.isSymbolicLink()) return null;
	const inside = await folderInside(config.workspace, folder);
	const own = path.join(harnessFolder(config.workspace, 'claude'), shaped);
	return inside !== null && fold(inside) === fold(own) ? shaped : null;
}

async function entryHere(
	config: SoloCrewConfig,
	platform: SoloCrewPlatform,
	folder: string,
): Promise<SoloCrewConfigEntry> {
	const soloCrew = config.workspace;
	const shaped = managedName(soloCrew, folder, platform);
	const name = shaped !== null && (await managedHere(soloCrew, folder, shaped, platform)) ? shaped : null;
	const plan = name === null ? null : await planHere(soloCrew, platform, folder, name);
	return entryOf(config, THIS_MAC, platform, folder, await isDirectory(folder), name, plan);
}

/**
 * The configs this Mac offers, each with what the app makes of it and who uses it: the Claude configs
 * `offered`, then every other platform's (platformFolders).
 */
export async function configsHere(config: SoloCrewConfig, offered: ReadonlyArray<string>): Promise<SoloCrewConfigs> {
	try {
		const others = await Promise.all(
			OTHER_PLATFORMS.map(async (platform) =>
				(await platformFolders(config.workspace, platform)).map((folder) => ({platform, folder})),
			),
		);
		const all = [...offered.map((folder) => ({platform: 'claude' as const, folder})), ...others.flat()];
		return {
			outcome: 'listed',
			configs: await Promise.all(all.map(({platform, folder}) => entryHere(config, platform, folder))),
		};
	} catch (error) {
		return {outcome: 'failed', reason: errorMessage(error)};
	}
}

/** How a failure names a config: by its name, and a Codex, Grok or Antigravity one by its folder's last two parts. */
const label = (platform: SoloCrewPlatform, name: string) => (platform === 'claude' ? name : `${platform}/${name}`);

/**
 * Applies the managed configs on this Mac that `pick` takes, every platform's, Claude's first, in its turn;
 * `replaceEdited` puts aside and replaces the edited instructions files of `replacing`'s configs alone.
 * A read or write that fails stops only its config's apply: the others go on, and the outcome is `failed`,
 * with the first reason, naming its config, and the configs that were applied.
 */
export function applyHere(
	config: SoloCrewConfig,
	pick: ConfigPick,
	replaceEdited = false,
	replacing: SoloCrewPlatform = 'claude',
): Promise<SoloCrewConfigApplied> {
	const soloCrew = config.workspace;
	return oneAtATime(async (): Promise<SoloCrewConfigApplied> => {
		// A file adopted as a name's own part changes what that name's configs applied before it get: then the
		// pass runs once more, and adopts nothing, the own part being there now.
		for (let pass = 1; ; pass += 1) {
			const configs: Array<SoloCrewConfigEntry> = [];
			let reason: string | null = null;
			let adoptedOne = false;
			for (const platform of SOLOCREW_PLATFORMS) {
				for (const folder of await harnessFolders(soloCrew, platform)) {
					const name = managedName(soloCrew, folder, platform);
					if (name === null || !pick(name, folder) || !(await managedHere(soloCrew, folder, name, platform))) continue;
					try {
						const plan = await planHere(soloCrew, platform, folder, name, replaceEdited && platform === replacing);
						// Saved as the window saves a part, in this turn already (savePart); an own part that came
						// meanwhile makes the file one someone else wrote: it stays. A config of that name read after
						// it, on another platform, has that own part, so only the first one's file is adopted.
						const adopted =
							plan.adopt === null ||
							(await savePart(soloCrew, {name, text: plan.adopt, revision: null})).outcome === 'saved';
						adoptedOne ||= plan.adopt !== null && adopted;
						await changeHere(adopted ? plan.changes : plan.changes.filter(isSkillChange));
						configs.push(await entryHere(config, platform, folder));
						// fork: a Claude config's connectors too, one more step of applying it (SoloCrewConnectors).
						if (platform === 'claude') await applyConnectorsHere(soloCrew, folder, name);
					} catch (error) {
						reason ??= `${label(platform, name)}: ${errorMessage(error)}`;
					}
				}
			}
			if (!adoptedOne || pass === 2) {
				return {device: THIS_MAC, outcome: reason === null ? 'applied' : 'failed', reason, configs};
			}
		}
	});
}

// What a file is now, as both scripts tell it: its cksum line while it is a file the account can read;
// `other` for a link (never followed), anything but a file, or a file it can't read, which the app never
// writes over; `missing` when nothing is there, not even a link.
const NOW = `now() { if [ -L "$1" ]; then echo other; elif [ -f "$1" ] && [ -r "$1" ]; then cksum < "$1" || echo other; elif [ -e "$1" ]; then echo other; else echo missing; fi; }`;

// Each platform's instructions file ($i) and skills folder ($s) in a config's folder, for platform $p.
const PLATFORM_FILES = `case $p in
${SOLOCREW_PLATFORMS.map((platform) => `	${platform}) i=${PLATFORMS[platform].instructions} s=${PLATFORMS[platform].skills} ;;`).join('\n')}
esac`;

// What a device's SoloCrew folder has of its managed configs, whose files alone are read: for each platform,
// Claude's first, each folder in harness/<platform>/ named as configs are that is, links resolved, that very
// folder of the SoloCrew folder (PRELUDE's inside; a link on the way leads to someone's own files). In one
// pass, every value (each instructions file as now() tells it, with a file's mode, or `elsewhere` when a
// link or a file is on the way to it inside the config's folder; whether its skills folder and each on the
// way to it is a folder of its own or not there yet), then the text of each instructions file it can read,
// each entry in its skills folder with its link target, and the skills in ~/SoloCrew/configs/<name>/skills/
// with the name as the config spells it, which is what its links reach on that volume (each NUL-separated,
// once per name), all in base64, so each cksum is taken before its text is read. With the configs the
// device offers (LIST_CONFIGS, then each other platform's, list_platform), and which of them, and of the
// values, are folders there.
const READ = String.raw`${NOW}
root="$HOME/SoloCrew" h="$HOME/SoloCrew/harness/claude"
managed() {
	mh="$HOME/SoloCrew/harness/$1"
	for d in "$mh"/*/; do
		n=${'$'}{d%/}; n=${'$'}{n##*/}
		case $n in -* | *[!A-Za-z0-9_-]*) ;; *) inside "$mh/$n" && [ "$kept" = "$mh/$n" ] && printf '%s\n' "$n" ;; esac
	done
}
# Whether each folder on the way from $1 to $1/$2 is a folder of its own, not a link or a file, or isn't there yet.
own() (
	o=$1; IFS=/; set -f
	for q in $2; do o="$o/$q"; [ -L "$o" ] && exit 1; [ -e "$o" ] || exit 0; [ -d "$o" ] || exit 1; done
)
section values
say home "$HOME"
${LIST_CONFIGS}
for c in "$h/steward" "$HOME/.claude" "$h"/*/ "$@"; do
	c=${'$'}{c%/}
	# One whose name has a control character would add a line to the values.
	case $c in *[[:cntrl:]]*) continue ;; esac
	[ -d "$c" ] && say exists "$c"
done
${OTHER_PLATFORMS.map((platform) => `list_platform ${platform} ${PLATFORMS[platform].defaultHome} config:${platform}`).join('\n')}
for p in ${SOLOCREW_PLATFORMS.join(' ')}; do
	${PLATFORM_FILES}
	for n in $(managed "$p"); do
		d="$HOME/SoloCrew/harness/$p/$n"; f="$d/$i" c=
		# Not even read through a link on the way.
		case $i in */*) own "$d" "${'$'}{i%/*}" || c=elsewhere ;; esac
		[ -n "$c" ] || c=$(now "$f")
		case $c in missing | other | elsewhere) say "$p:$n" "$c" ;; *) say "$p:$n" "$c$tab$(stat -f %Lp "$f")" ;; esac
		own "$d" "$s" && say linkable "$p:$n"
		# fork: whether anything is at the connectors' record of a Claude config there (one the app wrote, or a
		# link or folder the connectors' read says it can't read), so a name without a list costs no other read.
		[ "$p" = claude ] && { [ -e "$d/${CONNECTOR_RECORD}" ] || [ -L "$d/${CONNECTOR_RECORD}" ]; } && say connectors "$n"
	done
done
seen=
for p in ${SOLOCREW_PLATFORMS.join(' ')}; do
	${PLATFORM_FILES}
	for n in $(managed "$p"); do
		d="$HOME/SoloCrew/harness/$p/$n"; f="$d/$i"
		if [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] && { case $i in */*) own "$d" "${'$'}{i%/*}" ;; esac; }; then
			section "text:$p:$n"; /usr/bin/base64 < "$f"
		fi
		section "skills:$p:$n"
		for e in "$d/$s"/*; do
			if [ -L "$e" ]; then printf '%s\0%s\0' "${'$'}{e##*/}" "$(readlink "$e")"
			elif [ -e "$e" ]; then printf '%s\0\0' "${'$'}{e##*/}"; fi
		done | /usr/bin/base64
		# A name's sources once, however many platforms it has configs on (names are letters, digits, - and _).
		case " $seen " in *" $n "*) continue ;; esac
		seen="$seen $n"
		section "sources:$n"
		for k in "$HOME/SoloCrew/configs/$n/skills"/*/SKILL.md; do
			[ -f "$k" ] && { k=${'$'}{k%/*}; printf '%s\0' "${'$'}{k##*/}"; }
		done | /usr/bin/base64
	done
done
finish`;

// The changes, each only while what it changes is as it was read: a file as now() tells it, a link by its
// target. Before a config's changes its folder is checked again to be, links resolved, that very folder of
// the SoloCrew folder, as READ's managed() reads it (PRELUDE's inside): one made a link since it was read
// stops the script before anything goes where it leads. A text comes in base64 and is written beside its
// file, which is checked right before the text is moved over it: an edit saved meanwhile stays, and the
// text written beside it goes. A move never goes into a folder a link at its target leads to (mv -h). A
// folder something goes into, the skills folder included, or one on the way to it, is made alone, then
// checked: one that is a link stops the script before anything goes through it, and a link goes only into
// the skills folder its folder change checked. A change whose file changed since is skipped; one that fails
// stops the script, saying which. Nothing is printed before the configs are read again, the answer.
const WRITE = `${NOW}
fail() { echo "Couldn’t change $1" >&2; exit 3; }
root="$HOME/SoloCrew"
while [ $# -gt 0 ]; do
	case $1 in
		config) inside "$2" && [ "$kept" = "$2" ] || fail "$2"; shift 2 || exit 3 ;;
		folder) mkdir "$2" 2>/dev/null; { [ ! -L "$2" ] && [ -d "$2" ]; } || fail "$2"; shift 2 || exit 3 ;;
		put)
			t=$(mktemp "$2.XXXXXX") && printf '%s' "$5" | /usr/bin/base64 -D > "$t" && chmod "$4" "$t" ||
				{ rm -f "$t"; fail "$2"; }
			if [ "$(now "$2")" = "$3" ]; then mv -fh "$t" "$2" || { rm -f "$t"; fail "$2"; }; else rm -f "$t"; fi
			shift 5 || exit 3 ;;
		aside) if [ "$(now "$2")" = "$3" ] && [ "$(now "$4")" = missing ]; then mv -h "$2" "$4" || fail "$2"; fi; shift 4 || exit 3 ;;
		remove) if [ "$(now "$2")" = "$3" ]; then rm -f "$2" || fail "$2"; fi; shift 3 || exit 3 ;;
		link) if [ "$(now "$2")" = missing ]; then ln -s "$3" "$2" || fail "$2"; fi; shift 3 || exit 3 ;;
		unlink) if [ -L "$2" ] && [ "$(readlink "$2")" = "$3" ]; then rm -f "$2" || fail "$2"; fi; shift 3 || exit 3 ;;
		*) echo "Unknown change $1" >&2; exit 3 ;;
	esac
done
${READ}`;

const decoded = (answer: Answered, section: string) =>
	Buffer.from(answer.sections.get(section) ?? '', 'base64').toString('utf8');

/** The device's SoloCrew folder, as its home says. */
const soloCrewThere = (answer: Answered) => `${answer.values.get('home')?.[0] ?? ''}/SoloCrew`;

function factsThere(answer: Answered, platform: SoloCrewPlatform, name: string): ConfigFacts {
	const key = `${platform}:${name}`;
	const said = answer.values.get(key)?.[0];
	const [sum = '', mode] = (said ?? '').split('\t');
	let file = MISSING;
	if (said === 'elsewhere') file = ELSEWHERE;
	else if (said !== undefined && said !== 'missing') {
		file =
			mode === undefined
				? OTHER
				: {kind: 'file', text: decoded(answer, `text:${key}`), sum, mode: Number.parseInt(mode, 8)};
	}
	const fields = decoded(answer, `skills:${key}`).split('\0');
	const entries = new Map<string, string | null>();
	for (let index = 0; index + 1 < fields.length; index += 2) entries.set(fields[index], fields[index + 1] || null);
	// Found there by the config's own spelling, as its links will be: configs/<name>/ in another case serves
	// the name only on a volume that ignores case. Each name ends with a NUL.
	const sources = new Set(decoded(answer, `sources:${name}`).split('\0').slice(0, -1).filter(isSkillName));
	// One not made yet has nothing in the way.
	const linkable = said === undefined || (answer.values.get('linkable') ?? []).includes(key);
	return {file, entries, sources, linkable};
}

async function entryThere(
	config: SoloCrewConfig,
	device: SoloCrewDeviceRecord,
	answer: Answered,
	platform: SoloCrewPlatform,
	folder: string,
): Promise<SoloCrewConfigEntry> {
	const exists = (answer.values.get('exists') ?? []).includes(folder);
	// Managed there while READ reads it as such (that very folder, links resolved), or while it isn't there.
	const shaped = managedName(soloCrewThere(answer), folder, platform);
	const name = shaped !== null && (!exists || answer.values.has(`${platform}:${shaped}`)) ? shaped : null;
	const plan =
		name === null
			? null
			: planConfig(
					folder,
					name,
					factsThere(answer, platform, name),
					await readSources(config.workspace, name),
					false,
					platform,
				);
	return entryOf(config, device.id, platform, folder, exists, name, plan);
}

/**
 * The configs a device offers and those its agents and Steward use there (`recorded`), as configsHere lists
 * this Mac's: Claude's, then every other platform's.
 */
export async function configsOnDevice(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord,
	config: SoloCrewConfig,
	recorded: ReadonlyArray<string>,
): Promise<SoloCrewConfigs> {
	const answer = await askDevice(tools, paths, device, READ, recorded);
	if (!answer.ok) return {outcome: answer.unreachable ? 'unreachable' : 'failed', reason: answer.reason};
	const offered = [
		...offeredConfigs(answer, recorded).map((folder) => ({platform: 'claude' as SoloCrewPlatform, folder})),
		...OTHER_PLATFORMS.flatMap((platform) =>
			(answer.values.get(`config:${platform}`) ?? []).filter(isAbsolutePathValue).map((folder) => ({platform, folder})),
		),
	];
	try {
		const configs = await Promise.all(
			offered.map(({platform, folder}) => entryThere(config, device, answer, platform, folder)),
		);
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
			case 'config':
			case 'folder':
				return [change.kind, change.file];
			default:
				return [change.kind, change.file, change.target];
		}
	});
	return askDevice(tools, paths, device, WRITE, values);
}

/**
 * Applies the managed configs on a device that `pick` takes: read there, decided here, changed there;
 * `replaceEdited` puts aside and replaces the edited instructions files of `replacing`'s configs alone. A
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
	replacing: SoloCrewPlatform = 'claude',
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
		const there = soloCrewThere(answer);
		// Every platform's managed configs there, in the order READ says them: Claude's first.
		const managed = [...answer.values.keys()].flatMap((key) => {
			const [platform = '', name = ''] = key.split(':');
			if (!isPlatform(platform) || !isConfigName(name)) return [];
			const folder = path.join(harnessFolder(there, platform), name);
			return pick(name, folder) ? [{platform, name, folder, key}] : [];
		});
		for (let attempt = 0; attempt < 3; attempt += 1) {
			const read = answer;
			const changes: Array<ConfigChange> = [];
			// A config gone since stays gone: nothing makes its folder again.
			for (const {platform, name, folder} of managed.filter(({key}) => read.values.has(key))) {
				const sources = await readSources(config.workspace, name);
				const facts = factsThere(read, platform, name);
				const plan = planConfig(folder, name, facts, sources, replaceEdited && platform === replacing, platform);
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
			managed
				.filter(({key}) => after.values.has(key))
				.map(({platform, folder}) => entryThere(config, device, after, platform, folder)),
		);
		// fork: the Claude configs' connectors too, one more step of applying a Claude config (SoloCrewConnectors).
		const claude = managed.filter(({platform, key}) => platform === 'claude' && after.values.has(key));
		const recorded = new Set(after.values.get('connectors') ?? []);
		const harness = harnessFolder(there, 'claude');
		const names = claude.map(({name}) => name);
		const unwritten = await applyConnectorsOnDevice(tools, paths, device, config.workspace, harness, names, recorded);
		if (unwritten === null) return {device: device.id, outcome: 'applied', reason: null, configs};
		const outcome = unwritten.unreachable ? 'unreachable' : 'failed';
		return {device: device.id, outcome, reason: unwritten.reason, configs};
	} catch (error) {
		return failed(errorMessage(error));
	}
}

/**
 * Applies the managed configs that `pick` takes on this Mac (`device` null) or on a paired device, with
 * `replaceEdited` for `replacing`'s configs alone.
 */
export function applyOn(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	config: SoloCrewConfig,
	pick: ConfigPick,
	replaceEdited = false,
	replacing: SoloCrewPlatform = 'claude',
): Promise<SoloCrewConfigApplied> {
	return device === null
		? applyHere(config, pick, replaceEdited, replacing)
		: applyOnDevice(tools, paths, device, config, pick, replaceEdited, replacing);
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
		const config = {config: entry.name, platform: entry.platform};
		if (entry.instructions === 'edited') {
			logger.warn('Left an instructions file someone else wrote or changed as it is', config);
		}
		const unlinked = (entry.skills ?? []).filter((skill) => skill.state !== 'linked');
		if (unlinked.length > 0) logger.warn('Some of a config’s skills aren’t linked', {...config, skills: unlinked});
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
	// fork: the config's platform, Codex's, Grok's or Antigravity's for an agent through OpenAB (on this Mac only).
	platform: SoloCrewPlatform = 'claude',
): Promise<void> {
	const config = await readSoloCrewConfig(paths);
	const name = device === null ? managedName(config.workspace, claudeConfig, platform) : shapedName(claudeConfig);
	// Picked by its whole path, ignoring case: a folder of that shape elsewhere is not the one starting. The
	// folders picked from are made from the same SoloCrew folder as the start's path (config.workspace here,
	// $HOME/SoloCrew there), so only the case of the last part can differ: the start may have the path as it
	// is offered, harness/claude/steward, for a folder spelled Steward there.
	// fork: an agent through OpenAB's start already checked its config by its path as the disk spells it
	// (managedFolders), so by that path exactly: on a volume where case counts, Writer's alone, not writer's too.
	const pick = platform === 'claude' ? atFolder(claudeConfig) : atFolderAsSpelled(claudeConfig);
	if (name !== null) logApplied(await applyOn(tools, paths, device, config, pick));
}

/**
 * Every config name known: managed configs here (the Claude configs `offered`, and every other platform's in
 * harness/, each while the app manages it), folders in configs/, and those recorded anywhere, once each.
 */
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
	// Only while the app manages it: a link in harness/<platform>/ (to ~/.codex, say) names nothing.
	const managedNames = async (platform: SoloCrewPlatform, folders: ReadonlyArray<string>) =>
		(
			await Promise.all(
				folders.map(async (folder) => {
					const name = managedName(soloCrew, folder, platform);
					return name !== null && (await managedHere(soloCrew, folder, name, platform)) ? [name] : [];
				}),
			)
		).flat();
	const managed = (
		await Promise.all([
			managedNames('claude', offered),
			...OTHER_PLATFORMS.map(async (platform) => managedNames(platform, await harnessFolders(soloCrew, platform))),
		])
	).flat();
	const names = new Map<string, string>();
	for (const name of [...managed, ...sources, ...recorded]) {
		if (!names.has(fold(name))) names.set(fold(name), name);
	}
	const sorted = [...names.keys()].sort().flatMap((key) => names.get(key) ?? []);
	return Promise.all(
		sorted.map(async (name) => {
			const {own, skills} = await readSources(soloCrew, name);
			// An own part emptied on purpose is no own part to share.
			return {name, shared: (own ?? '') !== '' || skills.size > 0};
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
 * then it says so, with what is there now. An empty text removes the shared part's file, and leaves a
 * name's own part an empty file, which says the name has no own part on purpose: an instructions file
 * someone wrote is adopted only while that file is missing, so one left on some Mac isn't adopted again once
 * the user cleared the part. It takes no turn of its own: saveInstructions takes one for it, and a task
 * already in its turn (an apply here adopting an instructions file) calls it as it is, since one waiting
 * for a later turn there would wait for itself.
 */
async function savePart(soloCrewFolder: string, save: PartSave): Promise<Saved> {
	const current = await readInstructions(soloCrewFolder, save.name);
	if (current.revision !== save.revision) return {outcome: 'changed', ...current};
	const file = instructionsPath(soloCrewFolder, save.name);
	if (save.text === '' && save.name === null) {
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
 * Makes harness/<platform>/<name> in this Mac's SoloCrew folder (0700, with its parents), unless a folder of
 * that name is there, spelled so or else in any case, which is then the one; never through a link or a file
 * on the way (harness/ or harness/<platform>/), which would make it in someone else's folder. The folder it
 * gives is spelled as the disk spells it, since the new config is applied by that exact path and listed by
 * it: where case doesn't count, a folder made meanwhile in another case (Writer, for writer) leaves mkdir
 * nothing to make, so the folder is looked for again after mkdir, and one found spelled otherwise than asked
 * is the config, which then exists rather than was created. A Grok config the app manages gets GROK_CONFIG
 * as its config.toml, unless something is there by that name.
 */
export async function newConfigHere(
	soloCrewFolder: string,
	name: string,
	platform: SoloCrewPlatform = 'claude',
): Promise<
	| {readonly outcome: 'created' | 'exists'; readonly config: string}
	| {readonly outcome: 'failed'; readonly reason: string}
> {
	// On a volume where case counts, Writer and writer are two folders: the one spelled as asked comes first.
	const folderNamed = async () => {
		const folders = await harnessFolders(soloCrewFolder, platform);
		return (
			folders.find((folder) => path.basename(folder) === name) ??
			folders.find((folder) => fold(path.basename(folder)) === fold(name))
		);
	};
	const asked = path.join(harnessFolder(soloCrewFolder, platform), name);
	const there = await folderNamed();
	let config = there ?? asked;
	try {
		if (there === undefined) {
			if (!(await ownPath(soloCrewFolder, path.join('harness', platform)))) {
				return {
					outcome: 'failed',
					reason: `${harnessFolder(soloCrewFolder, platform)} isn’t a folder of the SoloCrew folder’s own`,
				};
			}
			await fs.mkdir(asked, {recursive: true, mode: 0o700});
			config = (await folderNamed()) ?? asked;
		}
		const toml = path.join(config, GROK_CONFIG_FILE);
		if (
			platform === 'grok' &&
			(await managedHere(soloCrewFolder, config, path.basename(config), platform)) &&
			// Something there by that name stays as it is, and nothing is written beside it either: a folder the
			// app can't write into is fine then.
			(await fs.lstat(toml).catch(() => null)) === null
		) {
			// Written whole beside it (0644 whatever the app's umask), then linked in place (link(2)), which never
			// goes over anything put there meanwhile, nor through a link there: a config.toml is there only
			// complete. The file beside it always goes.
			const temporary = `${toml}.${randomBytes(8).toString('hex')}.tmp`;
			try {
				const handle = await fs.open(temporary, 'wx', 0o644);
				try {
					await handle.chmod(0o644);
					await handle.writeFile(GROK_CONFIG);
					await handle.sync();
				} finally {
					await handle.close();
				}
				await fs.link(temporary, toml).catch(unlessThere);
			} finally {
				await fs.rm(temporary, {force: true});
			}
		}
		return {outcome: there === undefined && config === asked ? 'created' : 'exists', config};
	} catch (error) {
		return {outcome: 'failed', reason: errorMessage(error)};
	}
}

// Whether the version $1 says (its first line's leading X.Y.Z, as readVersion reads it) is $2 or later.
const NEW_ENOUGH = String.raw`new_enough() {
	nv=$(printf '%s\n' "$1" | sed -n 's/^[^0-9]*\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' | head -n 1)
	[ -n "$nv" ] && printf '%s %s\n' "$nv" "$2" | /usr/bin/awk '{ split($1, a, "."); split($2, b, "."); for (i = 1; i <= 3; i++) if (a[i] + 0 != b[i] + 0) exit !(a[i] + 0 > b[i] + 0); exit 0 }'
}`;

/**
 * A Codex, Grok or Antigravity config's check on a device, for a config it offers, spelled as list_platform
 * says it: an existing folder of ~/SoloCrew/harness/<platform>/, or the platform's own folder in the home.
 * Where the CLI is, then, only while the folder is there (the CLI would make it, or fail), what it says run
 * with the folder's environment (the values after the third, each KEY=value) and nothing on standard input:
 * `--version`, then the status command, for agy only when that `--version` exited 0 and said its least
 * version or a later one, as versionOf and asksStatus decide here. Each answer is in base64, its exit code
 * a value.
 */
function checkScript(platform: OtherPlatform): string {
	const row = PLATFORMS[platform];
	const ask = row.minVersion === null ? 'true' : `[ "$vc" = 0 ] && new_enough "$v" ${row.minVersion}`;
	return `config=$1 probe=$2 brew_dirs=$3; shift 3
h="$HOME/SoloCrew/harness/${platform}"
known=0
[ "$config" = "$HOME/${row.defaultHome}" ] && [ -d "$config" ] && known=1
# Only a folder list_platform says, spelled as it says it: on a volume that ignores case, $h/writer isn't Writer.
for d in "$h"/*/; do
	d=${'$'}{d%/}
	case $d in *[[:cntrl:]]*) continue ;; esac
	[ "$d" = "$config" ] && [ -d "$d" ] && known=1
done
section values
[ $known = 1 ] || { say unknown 1; finish; }
${FIND_CLI}
${NEW_ENOUGH}
search=$(tools_path)
cli=$(find_cli ${platform})
say cli "$cli"
say search "$search"
v= s=
if [ -n "$cli" ] && [ -d "$config" ]; then
	say folder 1
	v=$(PATH=$search /usr/bin/env "$@" "$cli" --version 2>&1 </dev/null); vc=$?; say version_code "$vc"
	if ${ask}; then s=$(PATH=$search /usr/bin/env "$@" "$cli" ${row.status.join(' ')} 2>&1 </dev/null); say status_code "$?"; fi
fi
section version; printf '%s' "$v" | /usr/bin/base64
section status; printf '%s' "$s" | /usr/bin/base64
finish`;
}

/**
 * A Codex, Grok or Antigravity config's check on this Mac (`device` null) or on a paired device: where its
 * CLI is, its version, whether the config is signed in, and the command for this Mac's Terminal that signs
 * it in (for a device, ssh to it running the sign-in there with the folder's environment). Claude's
 * configs keep their own check (checkSprite, checkOnDevice). Only what a CLI's answer comes to is passed
 * on, never what it printed, which is never logged either. A device refuses a config it doesn't offer.
 */
export async function checkConfig(
	tools: DeviceTools,
	paths: SoloCrewPaths,
	device: SoloCrewDeviceRecord | null,
	platform: OtherPlatform,
	folder: string,
	setting: DeviceSetting = DEVICE_SETTING,
): Promise<SoloCrewConfigCheck> {
	const row = PLATFORMS[platform];
	const variables = platformEnvironment(platform, folder);
	const environment = Object.entries(variables).map(([key, value]) => `${key}=${value}`);
	if (device === null) {
		const {cli, searchPath} = await findPlatformCli(platform, recentPath, setting.brewDirs);
		// With the PATH it was found with, which Codex, a node script, needs.
		const words = ['/usr/bin/env', `PATH=${searchPath}`, ...environment, cli ?? row.cli, ...row.login.here];
		const loginCommand = terminalLine(words);
		if (cli === null) return {cli, version: null, signedIn: null, loginCommand, problem: 'missing-cli'};
		// The CLI would make a folder that isn't there yet, or fail (Codex's CODEX_HOME must be there).
		if (!(await isDirectory(folder))) return {cli, version: null, signedIn: false, loginCommand, problem: null};
		// Nothing of the app's own environment, as on a device: the account's, the PATH it was found with and
		// the folder's.
		const env = {...accountEnvironment(), PATH: searchPath, ...variables};
		const ask = async (args: ReadonlyArray<string>): Promise<CliAnswer> => {
			const {code, stdout, stderr} = await run(cli, args, env, 30_000);
			return {code, output: `${stdout}\n${stderr}`};
		};
		const version = await ask(['--version']);
		const status = asksStatus(platform, versionOf(version)) ? await ask(row.status) : null;
		return {cli, ...readCheck(platform, version, status), loginCommand};
	}
	const answer = await askDevice(
		tools,
		paths,
		device,
		checkScript(platform),
		[folder, PROBE_SCRIPT, setting.brewDirs, ...environment],
		60_000,
	);
	if (!answer.ok) throw new Error(`Couldn’t reach ${device.name}: ${answer.reason}`);
	if (answer.values.has('unknown')) throw new Error('Unknown config');
	const said = (name: string) => answer.values.get(name)?.[0] ?? '';
	const cli = said('cli') || null;
	// ssh runs the sign-in in a shell that doesn't read the account's login files: it gets the PATH the CLI
	// was found with, which Codex, a node script, needs.
	const searchPath = said('search') === '' ? [] : [`PATH=${said('search')}`];
	const words = ['/usr/bin/env', ...searchPath, ...environment, cli ?? row.cli, ...row.login.device];
	const loginCommand = deviceTerminalCommand(tools, paths, device, words);
	if (cli === null) return {cli, version: null, signedIn: null, loginCommand, problem: 'missing-cli'};
	if (!answer.values.has('folder')) return {cli, version: null, signedIn: false, loginCommand, problem: null};
	const code = (name: string) => {
		const value = Number.parseInt(said(name), 10);
		return Number.isInteger(value) ? value : null;
	};
	const version = {code: code('version_code'), output: decoded(answer, 'version')};
	const status = answer.values.has('status_code')
		? {code: code('status_code'), output: decoded(answer, 'status')}
		: null;
	return {cli, ...readCheck(platform, version, status), loginCommand};
}
