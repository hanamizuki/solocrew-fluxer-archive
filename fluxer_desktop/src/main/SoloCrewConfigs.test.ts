// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: one set of instructions and skills per config name, written into each config this Mac manages,
// Claude Code's, Codex's, Grok's and Antigravity's. Every folder here is a scratch one under the system's
// temporary folder, HOME included: never a real config, ~/.claude, ~/.codex, ~/.grok, ~/.gemini or SoloCrew
// folder.

import {createHash} from 'node:crypto';
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	applyBeforeStart,
	applyHere,
	type ConfigFacts,
	changeHere,
	composeInstructions,
	configNames,
	configsHere,
	everyConfig,
	MAX_INSTRUCTIONS_BYTES,
	managedConfigName,
	named,
	newConfigHere,
	planConfig,
	readInstructions,
	readInstructionsSave,
	saveInstructions,
	skillLink,
	usersOf,
} from '@electron/main/SoloCrewConfigs';
import {SYSTEM_OPENSSH} from '@electron/main/SoloCrewDevices';
import {
	mergeAgent,
	mergeSprite,
	type SoloCrewConfig,
	soloCrewPaths,
	writeSoloCrewConfig,
} from '@electron/main/SoloCrewHome';
import {GROK_CONFIG} from '@electron/main/SoloCrewPlatforms';
import type {
	SoloCrewAgentRecord,
	SoloCrewConfigApplied,
	SoloCrewConfigEntry,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => ({info() {}, warn() {}, error() {}, debug() {}}),
}));

// Whether the scratch folders' volume ignores case, as macOS's default one does.
const CASE_INSENSITIVE = (() => {
	const probe = mkdtempSync(path.join(os.tmpdir(), 'solocrew-case-'));
	try {
		mkdirSync(path.join(probe, 'Case'));
		return existsSync(path.join(probe, 'case'));
	} finally {
		rmSync(probe, {recursive: true, force: true});
	}
})();
// Root reads and writes any file, whatever its mode: what the app can't read or write can't be made then.
const AS_ROOT = process.getuid?.() === 0;

let root: string;
let soloCrew: string;
let config: SoloCrewConfig;
const realHome = process.env.HOME;

beforeEach(() => {
	root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'solocrew-configs-')));
	soloCrew = path.join(root, 'SoloCrew');
	mkdirSync(soloCrew);
	config = {workspace: soloCrew, claudeConfigs: [], sprite: null, agents: []};
	// The platforms' own folders (~/.codex and the like) are looked for in the home.
	process.env.HOME = path.join(root, 'home');
	mkdirSync(process.env.HOME);
});
afterEach(() => {
	// Set to undefined, it would be the text "undefined".
	if (realHome === undefined) delete process.env.HOME;
	else process.env.HOME = realHome;
	rmSync(root, {recursive: true, force: true});
});

const harness = (name: string) => path.join(soloCrew, 'harness', 'claude', name);
const claudeMd = (name: string) => path.join(harness(name), 'CLAUDE.md');
const skills = (name: string) => path.join(harness(name), 'skills');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const mode = (file: string) => statSync(file).mode & 0o777;
const asideIn = (folder: string) => readdirSync(folder).filter((name) => name.startsWith('CLAUDE.md.edited-'));

/** A file among this Mac's sources, configs/<file> in the SoloCrew folder. */
function source(file: string, text: string): void {
	const full = path.join(soloCrew, 'configs', file);
	mkdirSync(path.dirname(full), {recursive: true});
	writeFileSync(full, text);
}

function skill(name: string, skillName: string): void {
	source(path.join(name, 'skills', skillName, 'SKILL.md'), `---\nname: ${skillName}\n---\n`);
}

function madeConfig(name: string): string {
	mkdirSync(harness(name), {recursive: true});
	return harness(name);
}

/** Applies `name`'s configs here and gives the one in harness/claude/<name> as it is listed afterwards. */
async function applied(name: string, replaceEdited = false): Promise<SoloCrewConfigEntry> {
	const result = await applyHere(config, named(name), replaceEdited);
	expect(result).toMatchObject({device: 'local', outcome: 'applied', reason: null});
	const entry = result.configs.find((each) => each.path === harness(name));
	if (entry === undefined) throw new Error(`${name} wasn’t applied`);
	return entry;
}

describe('composing CLAUDE.md', () => {
	it('puts a header with the hash of the rest, then the shared part, a blank line and the own part', () => {
		const text = composeInstructions('builder', 'Be kind.\n\n', 'Build things.\n') ?? '';
		const [header, ...rest] = text.split('\n');
		const body = rest.join('\n');
		expect(body).toBe('Be kind.\n\nBuild things.\n');
		expect(header).toBe(
			`<!-- SoloCrew: written from configs/INSTRUCTIONS.md and configs/builder/INSTRUCTIONS.md in the SoloCrew folder; change those, or this config in SoloCrew settings, not this file. sha256=${sha256(body)} -->`,
		);
	});

	it('leaves a blank part out, and makes no file when both are blank', () => {
		const body = (text: string | null) => text?.split('\n').slice(1).join('\n');
		expect(body(composeInstructions('builder', '', 'Own only.'))).toBe('Own only.\n');
		expect(body(composeInstructions('builder', 'Shared only.\n', ' \n\t'))).toBe('Shared only.\n');
		expect(composeInstructions('builder', '', '')).toBeNull();
		expect(composeInstructions('builder', '\n', '  ')).toBeNull();
	});
});

describe('writing CLAUDE.md into a config this Mac manages', () => {
	it('writes a missing one, 0644, and lists it stale until then', async () => {
		madeConfig('builder');
		source('INSTRUCTIONS.md', 'Shared.\n');
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		await expect(configsHere(config, [harness('builder')])).resolves.toMatchObject({
			configs: [{name: 'builder', exists: true, instructions: 'stale'}],
		});
		expect(await applied('builder')).toMatchObject({instructions: 'current'});
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe(composeInstructions('builder', 'Shared.\n', 'Own.\n'));
		expect(mode(claudeMd('builder'))).toBe(0o644);
	});

	it('leaves its own current file alone, rewrites it when a part changed, and keeps its mode', async () => {
		madeConfig('builder');
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		await applied('builder');
		chmodSync(claudeMd('builder'), 0o600);
		const before = statSync(claudeMd('builder')).ino;
		expect(await applied('builder')).toMatchObject({instructions: 'current'});
		expect(statSync(claudeMd('builder')).ino).toBe(before);
		source('INSTRUCTIONS.md', 'Shared now.\n');
		expect(await applied('builder')).toMatchObject({instructions: 'current'});
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe(composeInstructions('builder', 'Shared now.\n', 'Own.\n'));
		expect(mode(claudeMd('builder'))).toBe(0o600);
	});

	it('removes its own file once both parts are gone, and makes none while there is nothing to write', async () => {
		madeConfig('builder');
		expect(await applied('builder')).toMatchObject({instructions: 'none'});
		expect(existsSync(claudeMd('builder'))).toBe(false);
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		await applied('builder');
		rmSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'));
		expect(await applied('builder')).toMatchObject({instructions: 'none'});
		expect(existsSync(claudeMd('builder'))).toBe(false);
	});

	it('leaves a file changed since the app wrote it, and says it is edited', async () => {
		madeConfig('builder');
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		await applied('builder');
		const edited = `${readFileSync(claudeMd('builder'), 'utf8')}An agent added this.\n`;
		writeFileSync(claudeMd('builder'), edited);
		expect(await applied('builder')).toMatchObject({instructions: 'edited'});
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe(edited);
	});

	it('adopts a file someone else wrote while the name has no own part, and leaves one while it has', async () => {
		madeConfig('builder');
		const theirs = 'Written by hand, with "quotes", $HOME and 中文.\n';
		writeFileSync(claudeMd('builder'), theirs);
		source('INSTRUCTIONS.md', 'Shared.\n');
		await expect(configsHere(config, [harness('builder')])).resolves.toMatchObject({
			configs: [{instructions: 'stale'}],
		});
		expect(await applied('builder')).toMatchObject({instructions: 'current'});
		expect(readFileSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'), 'utf8')).toBe(theirs);
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe(composeInstructions('builder', 'Shared.\n', theirs));
		// A name with its own part already: a file written by hand there stays as it is.
		madeConfig('writer');
		source('writer/INSTRUCTIONS.md', 'Writer’s own.\n');
		writeFileSync(claudeMd('writer'), 'By hand.\n');
		expect(await applied('writer')).toMatchObject({instructions: 'edited'});
		expect(readFileSync(claudeMd('writer'), 'utf8')).toBe('By hand.\n');
	});

	it('takes a blank file as one nobody wrote anything in: it isn’t adopted, and is written over', async () => {
		madeConfig('builder');
		writeFileSync(claudeMd('builder'), ' \n');
		expect(await applied('builder')).toMatchObject({instructions: 'none'});
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe(' \n');
		source('INSTRUCTIONS.md', 'Shared.\n');
		expect(await applied('builder')).toMatchObject({instructions: 'current'});
		expect(existsSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'))).toBe(false);
	});

	it.skipIf(AS_ROOT)('leaves a CLAUDE.md it can’t read, which counts as edited', async () => {
		madeConfig('builder');
		source('INSTRUCTIONS.md', 'Shared.\n');
		writeFileSync(claudeMd('builder'), 'Theirs, unreadable.\n');
		chmodSync(claudeMd('builder'), 0o000);
		try {
			await expect(configsHere(config, [harness('builder')])).resolves.toMatchObject({
				configs: [{instructions: 'edited'}],
			});
			expect(await applied('builder')).toMatchObject({instructions: 'edited'});
			expect(mode(claudeMd('builder'))).toBe(0o000);
		} finally {
			chmodSync(claudeMd('builder'), 0o644);
		}
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe('Theirs, unreadable.\n');
		expect(existsSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'))).toBe(false);
	});

	it('leaves a CLAUDE.md whose text the window couldn’t save as a part, never adopting it', async () => {
		madeConfig('builder');
		source('INSTRUCTIONS.md', 'Shared.\n');
		// Not UTF-8: read as text, its é is U+FFFD, and the byte it was would be lost.
		const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
		writeFileSync(claudeMd('builder'), latin1);
		expect(await applied('builder')).toMatchObject({instructions: 'edited'});
		expect(readFileSync(claudeMd('builder'))).toEqual(latin1);
		expect(existsSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'))).toBe(false);
		// Nor one with a NUL, or longer than a part may be.
		for (const text of ['A\0B\n', 'x'.repeat(MAX_INSTRUCTIONS_BYTES + 1)]) {
			const facts: ConfigFacts = {
				file: {kind: 'file', text, sum: 'as read', mode: 0o644},
				entries: new Map(),
				sources: new Set(),
				linkable: true,
			};
			const plan = planConfig(harness('builder'), 'builder', facts, {shared: '', own: null, skills: new Set()});
			expect(plan).toMatchObject({instructions: 'edited', adopt: null, changes: []});
		}
	});

	it.skipIf(AS_ROOT)('applies the other configs when one fails, and says which failed', async () => {
		source('INSTRUCTIONS.md', 'Shared.\n');
		madeConfig('a');
		madeConfig('b');
		// Nothing can be written in a's folder.
		chmodSync(harness('a'), 0o555);
		try {
			const result = await applyHere(config, everyConfig);
			expect(result).toMatchObject({device: 'local', outcome: 'failed', reason: expect.stringMatching(/^a: EACCES/)});
			expect(result.configs.map((entry) => entry.name)).toEqual(['b']);
		} finally {
			chmodSync(harness('a'), 0o755);
		}
		expect(existsSync(claudeMd('a'))).toBe(false);
		expect(readFileSync(claudeMd('b'), 'utf8')).toBe(composeInstructions('b', 'Shared.\n', ''));
	});

	it('changes a file or link only while it is as it was read', async () => {
		madeConfig('builder');
		mkdirSync(skills('builder'));
		const file = claudeMd('builder');
		writeFileSync(file, 'Changed since.\n');
		const link = path.join(skills('builder'), 'review');
		mkdirSync(link);
		const gone = path.join(skills('builder'), 'gone');
		symlinkSync('../somewhere-else', gone);
		const sum = sha256('As read.\n');
		await changeHere([
			{kind: 'put', file, sum, mode: 0o644, text: 'SoloCrew’s.\n'},
			{kind: 'remove', file, sum},
			{kind: 'aside', file, sum, to: `${file}.edited-20261210-120000`},
			{kind: 'link', file: link, target: skillLink('builder', 'review')},
			{kind: 'unlink', file: gone, target: skillLink('builder', 'gone')},
		]);
		expect(readFileSync(file, 'utf8')).toBe('Changed since.\n');
		// No file put aside, and no temporary one left.
		expect(readdirSync(harness('builder')).sort()).toEqual(['CLAUDE.md', 'skills']);
		expect(lstatSync(link).isDirectory()).toBe(true);
		expect(readlinkSync(gone)).toBe('../somewhere-else');
		// As it was read, it is written, in its mode.
		await changeHere([{kind: 'put', file, sum: sha256('Changed since.\n'), mode: 0o600, text: 'SoloCrew’s.\n'}]);
		expect(readFileSync(file, 'utf8')).toBe('SoloCrew’s.\n');
		expect(mode(file)).toBe(0o600);
	});

	it('never writes through a link at CLAUDE.md, which counts as edited', async () => {
		madeConfig('builder');
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		const elsewhere = path.join(root, 'elsewhere.md');
		writeFileSync(elsewhere, 'Theirs.\n');
		symlinkSync(elsewhere, claudeMd('builder'));
		expect(await applied('builder')).toMatchObject({instructions: 'edited'});
		expect(readlinkSync(claudeMd('builder'))).toBe(elsewhere);
		expect(readFileSync(elsewhere, 'utf8')).toBe('Theirs.\n');
	});

	it('puts an edited file aside and writes SoloCrew’s when asked to; a link goes aside as it is', async () => {
		madeConfig('builder');
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		writeFileSync(claudeMd('builder'), 'By hand.\n');
		chmodSync(claudeMd('builder'), 0o640);
		expect(await applied('builder', true)).toMatchObject({instructions: 'current'});
		const [aside = ''] = asideIn(harness('builder'));
		expect(aside).toMatch(/^CLAUDE\.md\.edited-\d{8}-\d{6}$/);
		expect(readFileSync(path.join(harness('builder'), aside), 'utf8')).toBe('By hand.\n');
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe(composeInstructions('builder', '', 'Own.\n'));
		expect(mode(claudeMd('builder'))).toBe(0o640);
		rmSync(path.join(harness('builder'), aside));
		const elsewhere = path.join(root, 'elsewhere.md');
		writeFileSync(elsewhere, 'Theirs.\n');
		rmSync(claudeMd('builder'));
		symlinkSync(elsewhere, claudeMd('builder'));
		expect(await applied('builder', true)).toMatchObject({instructions: 'current'});
		expect(readlinkSync(path.join(harness('builder'), asideIn(harness('builder'))[0] ?? ''))).toBe(elsewhere);
		expect(readFileSync(elsewhere, 'utf8')).toBe('Theirs.\n');
	});

	it('manages only folders of its own in the SoloCrew folder’s harness/claude/ with a config name', async () => {
		source('INSTRUCTIONS.md', 'Shared.\n');
		madeConfig('builder');
		madeConfig('work and play');
		// A config folder that is a link leads to someone's own files elsewhere: never written into.
		const theirs = path.join(root, 'home', '.claude');
		mkdirSync(theirs, {recursive: true});
		writeFileSync(path.join(theirs, 'CLAUDE.md'), 'Global, by hand.\n');
		symlinkSync(theirs, harness('linked'));
		const result = await applyHere(config, everyConfig);
		expect(result.configs.map((entry) => entry.name)).toEqual(['builder']);
		expect(existsSync(claudeMd('work and play'))).toBe(false);
		expect(readFileSync(path.join(theirs, 'CLAUDE.md'), 'utf8')).toBe('Global, by hand.\n');
		expect(existsSync(path.join(soloCrew, 'configs', 'linked'))).toBe(false);
		await expect(configsHere(config, [harness('linked'), theirs])).resolves.toMatchObject({
			outcome: 'listed',
			configs: [
				{path: harness('linked'), name: null, exists: true, instructions: null, skills: null},
				{path: theirs, name: null, exists: true, instructions: null, skills: null},
			],
		});
	});

	it('never writes into, nor adopts from, a config reached through a harness/claude/ that is a link', async () => {
		source('INSTRUCTIONS.md', 'Shared.\n');
		// Another workspace's configs: harness/claude/ leads to them.
		const theirs = path.join(root, 'Other', 'harness', 'claude');
		mkdirSync(path.join(theirs, 'writer'), {recursive: true});
		writeFileSync(path.join(theirs, 'writer', 'CLAUDE.md'), 'Theirs, by hand.\n');
		mkdirSync(path.join(soloCrew, 'harness'));
		symlinkSync(theirs, path.join(soloCrew, 'harness', 'claude'));
		await expect(applyHere(config, everyConfig)).resolves.toMatchObject({outcome: 'applied', configs: []});
		expect(readdirSync(path.join(theirs, 'writer'))).toEqual(['CLAUDE.md']);
		expect(readFileSync(path.join(theirs, 'writer', 'CLAUDE.md'), 'utf8')).toBe('Theirs, by hand.\n');
		expect(existsSync(path.join(soloCrew, 'configs', 'writer', 'INSTRUCTIONS.md'))).toBe(false);
		await expect(configsHere(config, [harness('writer')])).resolves.toMatchObject({
			outcome: 'listed',
			configs: [{path: harness('writer'), name: null, exists: true, instructions: null, skills: null}],
		});
	});
});

describe('linking a config’s skills', () => {
	it('links each skill with a relative link that resolves, and keeps a correct one as it is', async () => {
		madeConfig('builder');
		skill('builder', 'review');
		source('builder/skills/notes.txt', 'not a skill');
		mkdirSync(path.join(soloCrew, 'configs', 'builder', 'skills', 'draft'), {recursive: true});
		await expect(configsHere(config, [harness('builder')])).resolves.toMatchObject({
			configs: [{skills: [{skill: 'review', state: 'missing'}]}],
		});
		expect(await applied('builder')).toMatchObject({skills: [{skill: 'review', state: 'linked'}]});
		const link = path.join(skills('builder'), 'review');
		expect(readlinkSync(link)).toBe('../../../../configs/builder/skills/review');
		expect(readFileSync(path.join(link, 'SKILL.md'), 'utf8')).toContain('name: review');
		expect(readdirSync(skills('builder'))).toEqual(['review']);
		const before = lstatSync(link).ino;
		await applied('builder');
		expect(lstatSync(link).ino).toBe(before);
	});

	it('leaves a folder, a file or another link at a skill’s name, and says it is in the way', async () => {
		madeConfig('builder');
		for (const each of ['own', 'file', 'other']) skill('builder', each);
		mkdirSync(path.join(skills('builder'), 'own'), {recursive: true});
		writeFileSync(path.join(skills('builder'), 'file'), 'theirs');
		symlinkSync('../elsewhere', path.join(skills('builder'), 'other'));
		expect(await applied('builder')).toMatchObject({
			skills: [
				{skill: 'file', state: 'conflict'},
				{skill: 'other', state: 'conflict'},
				{skill: 'own', state: 'conflict'},
			],
		});
		expect(readFileSync(path.join(skills('builder'), 'file'), 'utf8')).toBe('theirs');
		expect(readlinkSync(path.join(skills('builder'), 'other'))).toBe('../elsewhere');
	});

	it('removes only its own links whose source is gone; synced/ and an agent’s skills stay', async () => {
		madeConfig('builder');
		skill('builder', 'review');
		skill('builder', 'gone');
		await applied('builder');
		mkdirSync(path.join(skills('builder'), 'synced', 'from-claude-ai'), {recursive: true});
		writeFileSync(path.join(skills('builder'), 'synced', 'from-claude-ai', 'SKILL.md'), 'synced');
		mkdirSync(path.join(skills('builder'), 'agents-own'));
		symlinkSync('../../../../configs/other/skills/gone', path.join(skills('builder'), 'someone-elses'));
		rmSync(path.join(soloCrew, 'configs', 'builder', 'skills', 'gone'), {recursive: true});
		expect(await applied('builder')).toMatchObject({skills: [{skill: 'review', state: 'linked'}]});
		expect(readdirSync(skills('builder')).sort()).toEqual(['agents-own', 'review', 'someone-elses', 'synced']);
	});

	it('never links a source under a name Claude Code keeps for itself in skills/', async () => {
		madeConfig('builder');
		skill('builder', 'Synced');
		skill('builder', 'anthropic-skills');
		skill('builder', 'review');
		expect(await applied('builder')).toMatchObject({skills: [{skill: 'review', state: 'linked'}]});
		expect(readdirSync(skills('builder'))).toEqual(['review']);
	});

	it('makes no link in a skills/ that is a link, nor in a config reached through a link', async () => {
		madeConfig('builder');
		skill('builder', 'review');
		const shared = path.join(root, 'shared-skills');
		mkdirSync(shared);
		symlinkSync(shared, skills('builder'));
		expect(await applied('builder')).toMatchObject({skills: [{skill: 'review', state: 'conflict'}]});
		expect(readdirSync(shared)).toEqual([]);
		// A SoloCrew folder whose harness/ leads elsewhere: a config there is someone's own, listed but never
		// managed (a relative link made in it would lead elsewhere too).
		const other = path.join(root, 'Other');
		mkdirSync(path.join(other, 'harness', 'claude', 'writer'), {recursive: true});
		const moved = path.join(root, 'Moved');
		mkdirSync(path.join(moved, 'configs', 'writer', 'skills', 'review'), {recursive: true});
		writeFileSync(path.join(moved, 'configs', 'writer', 'skills', 'review', 'SKILL.md'), 'review');
		symlinkSync(path.join(other, 'harness'), path.join(moved, 'harness'));
		const result = await applyHere({...config, workspace: moved}, named('writer'));
		expect(result.configs).toEqual([]);
		await expect(
			configsHere({...config, workspace: moved}, [path.join(moved, 'harness', 'claude', 'writer')]),
		).resolves.toMatchObject({configs: [{name: null, skills: null}]});
		expect(readdirSync(path.join(other, 'harness', 'claude', 'writer'))).toEqual([]);
	});

	it('says a skill whose source isn’t on that Mac yet is not there, and links none for it', () => {
		const facts: ConfigFacts = {
			file: {kind: 'missing', text: '', sum: 'missing', mode: 0o644},
			entries: new Map([['old', skillLink('builder', 'old')]]),
			sources: new Set(['review']),
			linkable: true,
		};
		const folder = '/Users/someone/SoloCrew/harness/claude/builder';
		const plan = planConfig(folder, 'builder', facts, {
			shared: '',
			own: null,
			skills: new Set(['review', 'later', 'old']),
		});
		expect(plan.skills).toEqual([
			{skill: 'later', state: 'not-here'},
			{skill: 'old', state: 'not-here'},
			{skill: 'review', state: 'missing'},
		]);
		expect(plan.changes).toEqual([
			{kind: 'config', file: folder},
			{kind: 'folder', file: `${folder}/skills`},
			{kind: 'unlink', file: `${folder}/skills/old`, target: skillLink('builder', 'old')},
			{kind: 'link', file: `${folder}/skills/review`, target: skillLink('builder', 'review')},
		]);
	});

	it('links a source renamed only in case in one apply, removing its own link at the old name first', async () => {
		madeConfig('builder');
		skill('builder', 'review');
		mkdirSync(skills('builder'));
		symlinkSync('../../../../configs/builder/skills/Review', path.join(skills('builder'), 'Review'));
		expect(await applied('builder')).toMatchObject({skills: [{skill: 'review', state: 'linked'}]});
		expect(readdirSync(skills('builder'))).toEqual(['review']);
		expect(readlinkSync(path.join(skills('builder'), 'review'))).toBe('../../../../configs/builder/skills/review');
	});

	it('never removes a link at a name Claude Code keeps for itself, whatever it leads to', async () => {
		madeConfig('builder');
		mkdirSync(skills('builder'));
		symlinkSync('../../../../configs/builder/skills/synced', path.join(skills('builder'), 'synced'));
		await applied('builder');
		expect(readlinkSync(path.join(skills('builder'), 'synced'))).toBe('../../../../configs/builder/skills/synced');
	});

	it('takes a link in another case at a skill’s name as in the way, never as missing', () => {
		const facts: ConfigFacts = {
			file: {kind: 'missing', text: '', sum: 'missing', mode: 0o644},
			entries: new Map([['Review', null]]),
			sources: new Set(['review']),
			linkable: true,
		};
		const plan = planConfig('/x/harness/claude/builder', 'builder', facts, {shared: '', own: null, skills: new Set()});
		expect(plan.skills).toEqual([{skill: 'review', state: 'conflict'}]);
		expect(plan.changes).toEqual([]);
	});
});

describe('who uses a config', () => {
	it('names this Mac’s Steward, and the agents and device Stewards recorded with that Mac and config', () => {
		const own = harness('steward');
		const device = '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a';
		const sprite = mergeSprite(null, {claudeConfig: own, name: 'Steward'});
		const agent = (id: string, name: string, on = 'local') =>
			mergeAgent(null, id, {name, claudeConfig: own, mainFolder: path.join(soloCrew, 'workspace', name), device: on});
		const agents = [
			agent('1b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', 'Scout'),
			agent('2b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', 'Remote', device),
		].filter((each): each is SoloCrewAgentRecord => each !== null);
		const steward = {
			id: '3b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a',
			name: 'studio-steward',
			claudeConfig: own,
			device,
			applicationId: null,
			botId: null,
			guildId: null,
			channelId: null,
			ownerId: null,
			ownerName: null,
			apiUrl: null,
			skipPermissions: false,
		};
		const all: SoloCrewConfig = {...config, sprite, agents, stewards: [steward]};
		expect(usersOf(all, 'local', own)).toEqual([
			{kind: 'steward', id: 'local', name: 'Steward'},
			{kind: 'agent', id: '1b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'Scout'},
		]);
		expect(usersOf(all, device, own)).toEqual([
			{kind: 'agent', id: '2b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'Remote'},
			{kind: 'steward', id: '3b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'studio-steward'},
		]);
		expect(usersOf(all, 'local', harness('builder'))).toEqual([]);
		// fork: an agent through OpenAB uses its platform's config, never the Claude one at the same path.
		const codex = {...agents[0], id: '4b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'Coder', harness: 'codex' as const};
		const withCodex: SoloCrewConfig = {...all, agents: [...agents, codex]};
		expect(usersOf(withCodex, 'local', own, 'codex')).toEqual([
			{kind: 'agent', id: '4b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'Coder'},
		]);
		expect(usersOf(withCodex, 'local', own)).toEqual(usersOf(all, 'local', own));
		expect(usersOf(withCodex, device, own, 'codex')).toEqual([]);
	});
});

describe('config names', () => {
	it('lists every name once, ignoring case, with whether it has an own part or skills', async () => {
		madeConfig('builder');
		madeConfig('steward');
		source('Builder/INSTRUCTIONS.md', 'Own.\n');
		skill('Writer', 'review');
		mkdirSync(path.join(soloCrew, 'configs', 'not a name'), {recursive: true});
		const remote = mergeAgent(null, '1b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', {
			name: 'Remote',
			claudeConfig: '/Users/someone/SoloCrew/harness/claude/scribe',
			mainFolder: '/Users/someone/SoloCrew/workspace/Remote',
			device: '0b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a',
		});
		const offered = [harness('steward'), harness('builder'), path.join(root, '.claude')];
		const names = await configNames({...config, agents: remote === null ? [] : [remote]}, offered);
		expect(names).toEqual([
			{name: 'builder', shared: CASE_INSENSITIVE},
			{name: 'scribe', shared: false},
			{name: 'steward', shared: false},
			{name: 'Writer', shared: true},
		]);
	});

	it('names a managed config by its very folder, never by a link to one', async () => {
		madeConfig('writer');
		await expect(managedConfigName(config, harness('writer'))).resolves.toBe('writer');
		await expect(managedConfigName(config, harness('later'))).resolves.toBe('later');
		symlinkSync(harness('writer'), harness('alias'));
		await expect(managedConfigName(config, harness('alias'))).resolves.toBeNull();
		// Writer: on a volume that ignores case, writer's folder spelled otherwise, which is it; on one that minds
		// case, a link there to writer, which isn't.
		if (!CASE_INSENSITIVE) symlinkSync(harness('writer'), harness('Writer'));
		await expect(managedConfigName(config, harness('Writer'))).resolves.toBe(CASE_INSENSITIVE ? 'Writer' : null);
		await expect(managedConfigName(config, path.join(root, 'elsewhere', 'writer'))).resolves.toBeNull();
	});

	it('names no config reached through a harness/claude/ that is a link, there or not there yet', async () => {
		// On a volume that minds case, one to a sibling spelled otherwise would fold to the managed path.
		mkdirSync(path.join(soloCrew, 'harness', 'claude-real', 'writer'), {recursive: true});
		symlinkSync(path.join(soloCrew, 'harness', 'claude-real'), path.join(soloCrew, 'harness', 'claude'));
		await expect(managedConfigName(config, harness('writer'))).resolves.toBeNull();
		await expect(managedConfigName(config, harness('later'))).resolves.toBeNull();
	});

	it.skipIf(!CASE_INSENSITIVE)('serves a config from configs/<name>/ in another case, as the volume does', async () => {
		madeConfig('builder');
		source('Builder/INSTRUCTIONS.md', 'Own.\n');
		skill('Builder', 'review');
		expect(await applied('builder')).toMatchObject({
			instructions: 'current',
			skills: [{skill: 'review', state: 'linked'}],
		});
		expect(readFileSync(path.join(skills('builder'), 'review', 'SKILL.md'), 'utf8')).toContain('review');
	});

	it.skipIf(!CASE_INSENSITIVE)('writes a config before a start given its path in another case', async () => {
		madeConfig('Steward');
		source('INSTRUCTIONS.md', 'Shared.\n');
		const paths = soloCrewPaths({SOLOCREW_HOME: path.join(root, '.solocrew')});
		await writeSoloCrewConfig(paths, config);
		// The start has the path as it is offered, harness/claude/steward.
		await applyBeforeStart(SYSTEM_OPENSSH, paths, null, harness('steward'));
		expect(readFileSync(claudeMd('Steward'), 'utf8')).toBe(composeInstructions('Steward', 'Shared.\n', ''));
	});
});

describe('editing the instructions', () => {
	it('saves a part only from the revision it was read at; an empty text leaves a name’s own part empty', async () => {
		await expect(readInstructions(soloCrew, null)).resolves.toEqual({text: '', revision: null});
		await expect(saveInstructions(soloCrew, {name: null, text: 'Shared.\n', revision: null})).resolves.toEqual({
			outcome: 'saved',
			revision: sha256('Shared.\n'),
		});
		expect(mode(path.join(soloCrew, 'configs'))).toBe(0o755);
		expect(mode(path.join(soloCrew, 'configs', 'INSTRUCTIONS.md'))).toBe(0o644);
		// Another Mac's sync changed it meanwhile: refused, with what is there now.
		source('INSTRUCTIONS.md', 'Changed elsewhere.\n');
		await expect(
			saveInstructions(soloCrew, {name: null, text: 'Mine.\n', revision: sha256('Shared.\n')}),
		).resolves.toEqual({outcome: 'changed', text: 'Changed elsewhere.\n', revision: sha256('Changed elsewhere.\n')});
		expect(readFileSync(path.join(soloCrew, 'configs', 'INSTRUCTIONS.md'), 'utf8')).toBe('Changed elsewhere.\n');
		await expect(saveInstructions(soloCrew, {name: 'builder', text: 'Own.\n', revision: null})).resolves.toMatchObject({
			outcome: 'saved',
		});
		expect(mode(path.join(soloCrew, 'configs', 'builder'))).toBe(0o755);
		await expect(readInstructions(soloCrew, 'builder')).resolves.toEqual({text: 'Own.\n', revision: sha256('Own.\n')});
		// No own part on purpose: an empty file, which a CLAUDE.md written by hand is never adopted into.
		await expect(saveInstructions(soloCrew, {name: 'builder', text: '', revision: sha256('Own.\n')})).resolves.toEqual({
			outcome: 'saved',
			revision: sha256(''),
		});
		await expect(readInstructions(soloCrew, 'builder')).resolves.toEqual({text: '', revision: sha256('')});
		// The shared part's empty text removes it.
		await expect(
			saveInstructions(soloCrew, {name: null, text: '', revision: sha256('Changed elsewhere.\n')}),
		).resolves.toEqual({outcome: 'saved', revision: null});
		expect(existsSync(path.join(soloCrew, 'configs', 'INSTRUCTIONS.md'))).toBe(false);
	});

	it('leaves a part a sync made after it was read missing when an empty text is saved', async () => {
		const realReadFile = fsPromises.readFile.bind(fsPromises);
		const reads = vi.spyOn(fsPromises, 'readFile');
		// The sync writes it right after the save read it missing.
		const syncs = (file: string) =>
			reads.mockImplementationOnce(((...args: Parameters<typeof realReadFile>) =>
				realReadFile(...args).finally(() => source(file, 'Synced.\n'))) as typeof realReadFile);
		try {
			syncs('INSTRUCTIONS.md');
			await expect(saveInstructions(soloCrew, {name: null, text: '', revision: null})).resolves.toEqual({
				outcome: 'saved',
				revision: null,
			});
			expect(reads).toHaveBeenCalledWith(path.join(soloCrew, 'configs', 'INSTRUCTIONS.md'));
			// A name's own part isn't made empty over it: the save says it changed meanwhile.
			syncs('builder/INSTRUCTIONS.md');
			await expect(saveInstructions(soloCrew, {name: 'builder', text: '', revision: null})).resolves.toEqual({
				outcome: 'changed',
				text: 'Synced.\n',
				revision: sha256('Synced.\n'),
			});
		} finally {
			reads.mockRestore();
		}
		expect(readFileSync(path.join(soloCrew, 'configs', 'INSTRUCTIONS.md'), 'utf8')).toBe('Synced.\n');
		expect(readFileSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'), 'utf8')).toBe('Synced.\n');
	});

	it('keeps an emptied own part empty, so a CLAUDE.md written by hand on some Mac isn’t adopted again', async () => {
		madeConfig('builder');
		writeFileSync(claudeMd('builder'), 'By hand.\n');
		await applied('builder');
		const own = path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md');
		expect(readFileSync(own, 'utf8')).toBe('By hand.\n');
		await saveInstructions(soloCrew, {name: 'builder', text: '', revision: sha256('By hand.\n')});
		// The file the app wrote from it goes; one written by hand again stays as it is, never adopted.
		expect(await applied('builder')).toMatchObject({instructions: 'none'});
		expect(existsSync(claudeMd('builder'))).toBe(false);
		writeFileSync(claudeMd('builder'), 'By hand, again.\n');
		expect(await applied('builder')).toMatchObject({instructions: 'edited'});
		expect(readFileSync(claudeMd('builder'), 'utf8')).toBe('By hand, again.\n');
		expect(readFileSync(own, 'utf8')).toBe('');
		// Nothing of its own to share.
		await expect(configNames(config, [harness('builder')])).resolves.toEqual([{name: 'builder', shared: false}]);
	});

	it('refuses a text too long or with a NUL, and a name, revision or SoloCrew folder it doesn’t take', () => {
		const ok = {name: 'builder', text: 'x', revision: null, workspace: soloCrew};
		expect(readInstructionsSave(ok)).toEqual(ok);
		const most = 'é'.repeat(MAX_INSTRUCTIONS_BYTES / 2);
		expect(readInstructionsSave({...ok, name: null, text: most})).toMatchObject({name: null});
		expect(() => readInstructionsSave({...ok, text: `${most}x`})).toThrow('256 KB at most');
		for (const name of ['', '../x', 'a/b', 'two words', '-n', 'x'.repeat(41), 7, undefined]) {
			expect(() => readInstructionsSave({...ok, name})).toThrow(/^Invalid/);
		}
		const noFolder = {name: ok.name, text: ok.text, revision: ok.revision};
		const bad = [
			{...ok, text: 'a\0b'},
			{...ok, text: 7},
			{...ok, revision: 'abc'},
			{...ok, extra: 1},
			{...ok, workspace: ''},
			{...ok, workspace: 7},
			noFolder,
			null,
			'x',
		];
		for (const value of bad) expect(() => readInstructionsSave(value)).toThrow('Invalid instructions');
		expect(readInstructionsSave({...ok, name: 'steward', revision: 'a'.repeat(64)})).toMatchObject({name: 'steward'});
	});
});

describe('a new config on this Mac', () => {
	it('makes harness/claude/<name>, 0700 with its parents, or finds one there in any case', async () => {
		await expect(newConfigHere(soloCrew, 'writer_2-b')).resolves.toEqual({
			outcome: 'created',
			config: harness('writer_2-b'),
		});
		for (const folder of [path.join(soloCrew, 'harness'), path.dirname(harness('x')), harness('writer_2-b')]) {
			expect(mode(folder)).toBe(0o700);
		}
		await expect(newConfigHere(soloCrew, 'WRITER_2-B')).resolves.toEqual({
			outcome: 'exists',
			config: harness('writer_2-b'),
		});
		writeFileSync(harness('file'), '');
		await expect(newConfigHere(soloCrew, 'file')).resolves.toMatchObject({outcome: 'failed'});
	});
});

describe('configs of other platforms', () => {
	const configOf = (platform: string, name: string) => path.join(soloCrew, 'harness', platform, name);
	const home = () => path.join(root, 'home');

	it('makes harness/<platform>/<name>, 0700 with its parents, or finds one there in any case', async () => {
		for (const platform of ['codex', 'grok', 'antigravity'] as const) {
			await expect(newConfigHere(soloCrew, 'writer', platform)).resolves.toEqual({
				outcome: 'created',
				config: configOf(platform, 'writer'),
			});
			expect(mode(path.dirname(configOf(platform, 'writer')))).toBe(0o700);
			expect(mode(configOf(platform, 'writer'))).toBe(0o700);
			await expect(newConfigHere(soloCrew, 'WRITER', platform)).resolves.toEqual({
				outcome: 'exists',
				config: configOf(platform, 'writer'),
			});
		}
		// Each in its own platform's folder, none in Claude's, and nothing but Grok's config.toml written yet.
		expect(existsSync(harness('writer'))).toBe(false);
		expect(readdirSync(configOf('codex', 'writer'))).toEqual([]);
		expect(readdirSync(configOf('grok', 'writer'))).toEqual(['config.toml']);
		expect(readdirSync(configOf('antigravity', 'writer'))).toEqual([]);
	});

	it.skipIf(CASE_INSENSITIVE)('finds the folder spelled as asked first where case counts', async () => {
		for (const name of ['Writer', 'writer']) mkdirSync(configOf('codex', name), {recursive: true});
		await expect(newConfigHere(soloCrew, 'writer', 'codex')).resolves.toEqual({
			outcome: 'exists',
			config: configOf('codex', 'writer'),
		});
	});

	it.skipIf(!CASE_INSENSITIVE)('gives a folder made meanwhile in another case as the disk spells it', async () => {
		const realMkdir = fsPromises.mkdir.bind(fsPromises);
		const mkdirs = vi.spyOn(fsPromises, 'mkdir');
		// Another New config makes Writer just before this one's mkdir of writer runs, which then makes nothing.
		mkdirs.mockImplementation(((...args: Parameters<typeof realMkdir>) => {
			if (args[0] === configOf('codex', 'writer')) mkdirSync(configOf('codex', 'Writer'), {recursive: true});
			return realMkdir(...args);
		}) as typeof realMkdir);
		try {
			await expect(newConfigHere(soloCrew, 'writer', 'codex')).resolves.toEqual({
				outcome: 'exists',
				config: configOf('codex', 'Writer'),
			});
		} finally {
			mkdirs.mockRestore();
		}
	});

	it('leaves a Grok config whose config.toml is there alone, writing nothing beside it', async () => {
		mkdirSync(configOf('grok', 'writer'), {recursive: true});
		writeFileSync(path.join(configOf('grok', 'writer'), 'config.toml'), '[marketplace]\nmine = true\n');
		chmodSync(configOf('grok', 'writer'), 0o500);
		try {
			await expect(newConfigHere(soloCrew, 'writer', 'grok')).resolves.toMatchObject({outcome: 'exists'});
		} finally {
			chmodSync(configOf('grok', 'writer'), 0o700);
		}
		expect(readdirSync(configOf('grok', 'writer'))).toEqual(['config.toml']);
	});

	it('gives a Grok config a config.toml turning its Claude Code and Cursor compatibility off, only when none is there', async () => {
		await newConfigHere(soloCrew, 'writer', 'grok');
		const toml = path.join(configOf('grok', 'writer'), 'config.toml');
		expect(readFileSync(toml, 'utf8')).toBe(GROK_CONFIG);
		expect(mode(toml)).toBe(0o644);
		for (const vendor of ['claude', 'cursor']) {
			const cells = ['skills', 'rules', 'agents', 'mcps', 'hooks', 'sessions'].map((cell) => `${cell} = false\n`);
			expect(GROK_CONFIG).toContain(`[compat.${vendor}]\n${cells.join('')}`);
		}
		// Grok's own sections, or the user's file, stay as they are.
		writeFileSync(toml, '[marketplace]\nmine = true\n');
		await expect(newConfigHere(soloCrew, 'writer', 'grok')).resolves.toMatchObject({outcome: 'exists'});
		expect(readFileSync(toml, 'utf8')).toBe('[marketplace]\nmine = true\n');
		// One made by hand gets it too. One that leads to the account's own ~/.grok gets none, nor does a
		// config.toml that is a link, which is never followed.
		mkdirSync(configOf('grok', 'byhand'));
		await newConfigHere(soloCrew, 'byhand', 'grok');
		expect(readFileSync(path.join(configOf('grok', 'byhand'), 'config.toml'), 'utf8')).toBe(GROK_CONFIG);
		const theirs = path.join(home(), '.grok');
		mkdirSync(theirs);
		symlinkSync(theirs, configOf('grok', 'linked'));
		await expect(newConfigHere(soloCrew, 'linked', 'grok')).resolves.toMatchObject({outcome: 'exists'});
		expect(readdirSync(theirs)).toEqual([]);
		mkdirSync(configOf('grok', 'pointing'));
		symlinkSync(path.join(theirs, 'config.toml'), path.join(configOf('grok', 'pointing'), 'config.toml'));
		await newConfigHere(soloCrew, 'pointing', 'grok');
		expect(existsSync(path.join(theirs, 'config.toml'))).toBe(false);
	});

	it('makes no config through a harness/<platform> that is a link, and names no config a link there leads to', async () => {
		const outside = path.join(root, 'outside');
		mkdirSync(outside);
		mkdirSync(path.join(soloCrew, 'harness'));
		symlinkSync(outside, path.join(soloCrew, 'harness', 'codex'));
		await expect(newConfigHere(soloCrew, 'writer', 'codex')).resolves.toEqual({
			outcome: 'failed',
			reason: `${path.join(soloCrew, 'harness', 'codex')} isn’t a folder of the SoloCrew folder’s own`,
		});
		expect(readdirSync(outside)).toEqual([]);
		// A link in harness/<platform>/ to someone's own folder is listed, never managed, and names nothing.
		mkdirSync(path.join(soloCrew, 'harness', 'grok'));
		mkdirSync(path.join(home(), '.grok'));
		symlinkSync(path.join(home(), '.grok'), configOf('grok', 'linked'));
		await expect(configNames(config, [])).resolves.toEqual([]);
	});

	it('lists every platform’s configs after Claude’s, its own folder in the home first, which it never manages', async () => {
		for (const folder of ['.codex', '.gemini']) mkdirSync(path.join(home(), folder));
		mkdirSync(configOf('codex', 'builder'), {recursive: true});
		mkdirSync(configOf('antigravity', 'builder'), {recursive: true});
		mkdirSync(configOf('grok', '.hidden'), {recursive: true});
		const listed = await configsHere(config, [harness('steward')]);
		if (listed.outcome !== 'listed') throw new Error(listed.reason);
		expect(listed.configs.map(({path: folder, platform, name, exists}) => ({folder, platform, name, exists}))).toEqual([
			{folder: harness('steward'), platform: 'claude', name: 'steward', exists: false},
			{folder: path.join(home(), '.codex'), platform: 'codex', name: null, exists: true},
			{folder: configOf('codex', 'builder'), platform: 'codex', name: 'builder', exists: true},
			{folder: path.join(home(), '.gemini'), platform: 'antigravity', name: null, exists: true},
			{folder: configOf('antigravity', 'builder'), platform: 'antigravity', name: 'builder', exists: true},
		]);
		expect(listed.configs[1]).toMatchObject({instructions: null, skills: null, usedBy: []});
		await expect(configNames(config, [harness('steward')])).resolves.toEqual([
			{name: 'builder', shared: false},
			{name: 'steward', shared: false},
		]);
	});

	it('names an agent whose Claude config is a Codex config’s folder a user of the Claude entry alone', async () => {
		const folder = configOf('codex', 'builder');
		mkdirSync(folder, {recursive: true});
		const agent = mergeAgent(null, '1b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', {
			name: 'Scout',
			claudeConfig: folder,
			mainFolder: path.join(soloCrew, 'workspace', 'Scout'),
			device: 'local',
		});
		if (agent === null) throw new Error('The agent wasn’t recorded');
		// fork: and an agent through OpenAB with that Codex config, a user of the Codex entry alone.
		const coder = {...agent, id: '2b5e7c2a-4d1f-4c3e-9a8b-1f2e3d4c5b6a', name: 'Coder', harness: 'codex' as const};
		// Offered as a Claude config, as claudeConfigCandidates offers one recorded with an agent here.
		const listed = await configsHere({...config, agents: [agent, coder]}, [folder]);
		if (listed.outcome !== 'listed') throw new Error(listed.reason);
		expect(listed.configs.map(({path: at, platform, usedBy}) => [at, platform, usedBy])).toEqual([
			[folder, 'claude', [{kind: 'agent', id: agent.id, name: 'Scout'}]],
			[folder, 'codex', [{kind: 'agent', id: coder.id, name: 'Coder'}]],
		]);
	});

	it('writes AGENTS.md into Codex’s and Grok’s configs and .gemini/AGENTS.md into Antigravity’s, as CLAUDE.md', async () => {
		source('INSTRUCTIONS.md', 'Shared.\n');
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		for (const platform of ['claude', 'codex', 'grok', 'antigravity'])
			mkdirSync(configOf(platform, 'builder'), {recursive: true});
		const result = await applyHere(config, named('builder'));
		expect(result).toMatchObject({outcome: 'applied', reason: null});
		expect(result.configs.map(({platform, instructions}) => [platform, instructions])).toEqual([
			['claude', 'current'],
			['codex', 'current'],
			['grok', 'current'],
			['antigravity', 'current'],
		]);
		const text = composeInstructions('builder', 'Shared.\n', 'Own.\n');
		for (const file of [
			'claude/builder/CLAUDE.md',
			'codex/builder/AGENTS.md',
			'grok/builder/AGENTS.md',
			'antigravity/builder/.gemini/AGENTS.md',
		]) {
			expect(readFileSync(path.join(soloCrew, 'harness', file), 'utf8')).toBe(text);
			expect(mode(path.join(soloCrew, 'harness', file))).toBe(0o644);
		}
		// Changed since, it is left as it is until SoloCrew's is asked for Antigravity's files, which puts it
		// aside beside it.
		const agents = path.join(configOf('antigravity', 'builder'), '.gemini', 'AGENTS.md');
		writeFileSync(agents, `${text}An agent added this.\n`);
		const again = await applyHere(config, named('builder'));
		expect(again.configs.map(({platform, instructions}) => [platform, instructions])).toContainEqual([
			'antigravity',
			'edited',
		]);
		expect(readFileSync(agents, 'utf8')).toBe(`${text}An agent added this.\n`);
		await applyHere(config, named('builder'), true, 'antigravity');
		expect(readFileSync(agents, 'utf8')).toBe(text);
		const aside = readdirSync(path.dirname(agents)).filter((name) => name.startsWith('AGENTS.md.'));
		expect(aside).toEqual([expect.stringMatching(/^AGENTS\.md\.edited-\d{8}-\d{6}$/)]);
		// Removed with nothing left to write, as CLAUDE.md is.
		rmSync(path.join(soloCrew, 'configs'), {recursive: true});
		await applyHere(config, named('builder'));
		expect(existsSync(agents)).toBe(false);
		expect(existsSync(path.join(configOf('codex', 'builder'), 'AGENTS.md'))).toBe(false);
	});

	it('puts aside and replaces one platform’s edited files, Claude Code’s unless another is named', async () => {
		// The name has an own part, so neither file written by hand is adopted: both are edited.
		source('builder/INSTRUCTIONS.md', 'Own.\n');
		for (const platform of ['claude', 'codex']) mkdirSync(configOf(platform, 'builder'), {recursive: true});
		const claude = path.join(configOf('claude', 'builder'), 'CLAUDE.md');
		const codex = path.join(configOf('codex', 'builder'), 'AGENTS.md');
		writeFileSync(claude, 'Claude’s, by hand.\n');
		writeFileSync(codex, 'Codex’s, by hand.\n');
		const text = composeInstructions('builder', '', 'Own.\n');
		const states = (result: SoloCrewConfigApplied) =>
			result.configs.map(({platform, instructions}) => [platform, instructions]);
		const aside = (folder: string, file: string) =>
			readdirSync(folder).filter((name) => name.startsWith(`${file}.edited-`));
		expect(states(await applyHere(config, named('builder'), true))).toEqual([
			['claude', 'current'],
			['codex', 'edited'],
		]);
		expect(readFileSync(claude, 'utf8')).toBe(text);
		expect(aside(configOf('claude', 'builder'), 'CLAUDE.md')).toHaveLength(1);
		expect(readdirSync(configOf('codex', 'builder'))).toEqual(['AGENTS.md']);
		expect(readFileSync(codex, 'utf8')).toBe('Codex’s, by hand.\n');
		// Codex's, named: its AGENTS.md alone, and a CLAUDE.md edited again stays as it is.
		writeFileSync(claude, 'Claude’s, by hand again.\n');
		expect(states(await applyHere(config, named('builder'), true, 'codex'))).toEqual([
			['claude', 'edited'],
			['codex', 'current'],
		]);
		expect(readFileSync(claude, 'utf8')).toBe('Claude’s, by hand again.\n');
		expect(aside(configOf('claude', 'builder'), 'CLAUDE.md')).toHaveLength(1);
		expect(readFileSync(codex, 'utf8')).toBe(text);
		const [codexAside = ''] = aside(configOf('codex', 'builder'), 'AGENTS.md');
		expect(readFileSync(path.join(configOf('codex', 'builder'), codexAside), 'utf8')).toBe('Codex’s, by hand.\n');
	});

	it('adopts an AGENTS.md someone else wrote while the name has no own part, the first one only', async () => {
		mkdirSync(configOf('codex', 'builder'), {recursive: true});
		mkdirSync(configOf('grok', 'builder'), {recursive: true});
		writeFileSync(path.join(configOf('codex', 'builder'), 'AGENTS.md'), 'Codex’s, by hand.\n');
		writeFileSync(path.join(configOf('grok', 'builder'), 'AGENTS.md'), 'Grok’s, by hand.\n');
		const result = await applyHere(config, named('builder'));
		// Codex's comes first and is the own part now; Grok's, by hand too, then stays as it is.
		expect(readFileSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'), 'utf8')).toBe(
			'Codex’s, by hand.\n',
		);
		expect(result.configs.map(({platform, instructions}) => [platform, instructions])).toEqual([
			['codex', 'current'],
			['grok', 'edited'],
		]);
		expect(readFileSync(path.join(configOf('codex', 'builder'), 'AGENTS.md'), 'utf8')).toBe(
			composeInstructions('builder', '', 'Codex’s, by hand.\n'),
		);
		expect(readFileSync(path.join(configOf('grok', 'builder'), 'AGENTS.md'), 'utf8')).toBe('Grok’s, by hand.\n');
	});

	it('writes the own part a later platform’s file became into a config of that name applied before it', async () => {
		source('INSTRUCTIONS.md', 'Shared.\n');
		mkdirSync(configOf('claude', 'builder'), {recursive: true});
		mkdirSync(configOf('codex', 'builder'), {recursive: true});
		writeFileSync(path.join(configOf('codex', 'builder'), 'AGENTS.md'), 'Codex’s, by hand.\n');
		// Claude's comes first, written from the shared part alone before Codex's file is adopted.
		const result = await applyHere(config, named('builder'));
		expect(result.configs.map(({platform, instructions}) => [platform, instructions])).toEqual([
			['claude', 'current'],
			['codex', 'current'],
		]);
		const text = composeInstructions('builder', 'Shared.\n', 'Codex’s, by hand.\n');
		expect(readFileSync(path.join(configOf('claude', 'builder'), 'CLAUDE.md'), 'utf8')).toBe(text);
		expect(readFileSync(path.join(configOf('codex', 'builder'), 'AGENTS.md'), 'utf8')).toBe(text);
	});

	it('links skills at each platform’s depth, links that resolve, the folders on the way made', async () => {
		skill('builder', 'review');
		for (const platform of ['codex', 'antigravity']) mkdirSync(configOf(platform, 'builder'), {recursive: true});
		const result = await applyHere(config, named('builder'));
		expect(result.configs.map(({skills: linked}) => linked)).toEqual([
			[{skill: 'review', state: 'linked'}],
			[{skill: 'review', state: 'linked'}],
		]);
		const flat = path.join(configOf('codex', 'builder'), 'skills', 'review');
		expect(readlinkSync(flat)).toBe(skillLink('builder', 'review', 'codex'));
		expect(readlinkSync(flat)).toBe('../../../../configs/builder/skills/review');
		const deep = path.join(configOf('antigravity', 'builder'), '.gemini', 'config', 'skills', 'review');
		expect(readlinkSync(deep)).toBe('../../../../../../configs/builder/skills/review');
		for (const link of [flat, deep])
			expect(readFileSync(path.join(link, 'SKILL.md'), 'utf8')).toContain('name: review');
		// Its source gone, the link goes too, from the folder deep in .gemini/ as from skills/.
		rmSync(path.join(soloCrew, 'configs', 'builder', 'skills', 'review'), {recursive: true});
		await applyHere(config, named('builder'));
		expect(readdirSync(path.dirname(deep))).toEqual([]);
		expect(readdirSync(path.dirname(flat))).toEqual([]);
	});

	it('never writes, puts aside or links through a .gemini that is a link, even when SoloCrew’s is asked for', async () => {
		source('INSTRUCTIONS.md', 'Shared.\n');
		skill('builder', 'review');
		const theirs = path.join(home(), '.gemini');
		mkdirSync(theirs);
		writeFileSync(path.join(theirs, 'AGENTS.md'), 'Global, by hand.\n');
		mkdirSync(configOf('antigravity', 'builder'), {recursive: true});
		symlinkSync(theirs, path.join(configOf('antigravity', 'builder'), '.gemini'));
		for (const replaceEdited of [false, true]) {
			const result = await applyHere(config, named('builder'), replaceEdited, 'antigravity');
			expect(result).toMatchObject({outcome: 'applied', reason: null});
			expect(result.configs).toEqual([
				expect.objectContaining({instructions: 'edited', skills: [{skill: 'review', state: 'conflict'}]}),
			]);
		}
		expect(readdirSync(theirs)).toEqual(['AGENTS.md']);
		expect(readFileSync(path.join(theirs, 'AGENTS.md'), 'utf8')).toBe('Global, by hand.\n');
		expect(existsSync(path.join(soloCrew, 'configs', 'builder', 'INSTRUCTIONS.md'))).toBe(false);
	});

	it('stops at a .gemini made a link after it was read, before anything goes through it', async () => {
		const folder = configOf('antigravity', 'builder');
		mkdirSync(folder, {recursive: true});
		const theirs = path.join(home(), '.gemini');
		mkdirSync(theirs);
		symlinkSync(theirs, path.join(folder, '.gemini'));
		const plan = planConfig(
			folder,
			'builder',
			{
				file: {kind: 'missing', text: '', sum: 'missing', mode: 0o644},
				entries: new Map(),
				sources: new Set(['review']),
				linkable: true,
			},
			{shared: 'Shared.\n', own: null, skills: new Set(['review'])},
			false,
			'antigravity',
		);
		expect(plan.changes.map((change) => [change.kind, path.relative(folder, change.file)])).toEqual([
			['config', ''],
			['folder', '.gemini'],
			['put', '.gemini/AGENTS.md'],
			['folder', '.gemini'],
			['folder', '.gemini/config'],
			['folder', '.gemini/config/skills'],
			['link', '.gemini/config/skills/review'],
		]);
		await expect(changeHere(plan.changes)).rejects.toThrow('isn’t a folder');
		expect(readdirSync(theirs)).toEqual([]);
	});

	it('stops at a skills folder made a link after it was read, before any link goes into it', async () => {
		madeConfig('builder');
		const plan = planConfig(
			harness('builder'),
			'builder',
			{
				file: {kind: 'missing', text: '', sum: 'missing', mode: 0o644},
				entries: new Map(),
				sources: new Set(['review']),
				linkable: true,
			},
			{shared: '', own: null, skills: new Set(['review'])},
		);
		expect(plan.changes.map(({kind}) => kind)).toEqual(['config', 'folder', 'link']);
		const theirs = path.join(root, 'theirs');
		mkdirSync(theirs);
		symlinkSync(theirs, skills('builder'));
		await expect(changeHere(plan.changes)).rejects.toThrow('isn’t a folder');
		expect(readdirSync(theirs)).toEqual([]);
	});

	it('stops at a config folder made a link after it was read, before anything lands where it leads', async () => {
		madeConfig('builder');
		const plan = planConfig(
			harness('builder'),
			'builder',
			{
				file: {kind: 'missing', text: '', sum: 'missing', mode: 0o644},
				entries: new Map(),
				sources: new Set(['review']),
				linkable: true,
			},
			{shared: 'Shared.\n', own: null, skills: new Set(['review'])},
		);
		expect(plan.changes.map(({kind}) => kind)).toEqual(['config', 'put', 'folder', 'link']);
		// Someone's own folder takes the config folder's place: its CLAUDE.md and skills/ would be written there.
		const theirs = path.join(root, 'theirs');
		mkdirSync(theirs);
		rmSync(harness('builder'), {recursive: true});
		symlinkSync(theirs, harness('builder'));
		await expect(changeHere(plan.changes)).rejects.toThrow(`${harness('builder')} isn’t a folder`);
		expect(readdirSync(theirs)).toEqual([]);
	});
});
