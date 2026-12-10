// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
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
	mergeApplied,
	namedConfig,
	newNameProblem,
	offeredNames,
	partEdit,
	pendingSaves,
	platformLabel,
	withApplied,
} from '@app/features/solocrew/ConfigsTab';
import type {
	SoloCrewCheck,
	SoloCrewConfigApplied,
	SoloCrewConfigEntry,
	SoloCrewConfigs,
	SoloCrewDesktopAPI,
	SoloCrewInstructions,
	SoloCrewInstructionsSave,
	SoloCrewInstructionsSaved,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const HERE = '/Users/someone/SoloCrew';
/** Another SoloCrew folder this Mac may be switched to. */
const ELSEWHERE = '/Users/someone/Elsewhere';
const STUDIO = 'studio-id';

/** A config as `configs` lists it: managed when it has a name. */
function entry(path: string, fields: Partial<SoloCrewConfigEntry> = {}): SoloCrewConfigEntry {
	const name = fields.name === undefined ? configNameOf(path, HERE) : fields.name;
	return {
		path,
		platform: 'claude',
		name,
		exists: true,
		instructions: name === null ? null : 'current',
		skills: name === null ? null : [],
		usedBy: [],
		...fields,
	};
}

function check(loggedIn: boolean | null): SoloCrewCheck {
	return {
		missing: [],
		loggedIn,
		subscription: null,
		pluginInstalled: true,
		loginCommand: 'claude auth login',
		lmStudio: false,
		providerChannelsBlockedBy: null,
	};
}

const listed = (...configs: Array<SoloCrewConfigEntry>): SoloCrewConfigs => ({outcome: 'listed', configs});
/** Another platform's ID, which the contract doesn't name yet. */
const other = (platform: string) => platform as SoloCrewConfigEntry['platform'];

describe('platformLabel', () => {
	it('names Claude, and shows any other platform by its ID', () => {
		assert.strictEqual(platformLabel('claude'), 'Claude');
		assert.strictEqual(platformLabel('codex'), 'codex');
	});
});

describe('configNameOf', () => {
	it('names a config in this Mac’s SoloCrew folder’s harness/claude only', () => {
		assert.strictEqual(configNameOf(`${HERE}/harness/claude/builder`, HERE), 'builder');
		assert.strictEqual(configNameOf(`${HERE}/harness/claude/steward`, HERE), 'steward');
		assert.strictEqual(configNameOf('/Users/someone/Other/harness/claude/builder', HERE), null);
		assert.strictEqual(configNameOf('/Users/someone/.claude', HERE), null);
		assert.strictEqual(configNameOf(`${HERE}/harness/claude/-dash`, HERE), null);
		assert.strictEqual(configNameOf(`${HERE}/harness/claude/two words`, HERE), null);
	});
	it('names a device’s config in its ~/SoloCrew', () => {
		assert.strictEqual(configNameOf('/Users/mini/SoloCrew/harness/claude/writer', null), 'writer');
		assert.strictEqual(configNameOf('/Users/mini/.claude', null), null);
		assert.strictEqual(configNameOf('/Users/mini/Elsewhere/harness/claude/writer', null), null);
	});
});

describe('macRow', () => {
	const steward = entry(`${HERE}/harness/claude/steward`);
	const home = entry('/Users/someone/.claude');
	const codex = entry(`${HERE}/harness/codex/builder`, {platform: other('codex'), name: 'builder'});

	it('says it checks while its configs are read, and why they couldn’t be', () => {
		assert.deepStrictEqual(macRow('local', undefined, new Map()), {kind: 'checking'});
		assert.deepStrictEqual(macRow(STUDIO, {outcome: 'unreachable', reason: 'timed out'}, new Map()), {
			kind: 'unreachable',
			reason: 'timed out',
		});
	});

	it('shows each config by name, or path when unmanaged, by platform, with its sign-in', () => {
		const checks = new Map<string, CheckAnswer>([
			[checkKey('local', steward.path), check(true)],
			[checkKey('local', home.path), null],
		]);
		const row = macRow('local', listed(steward, home, codex), checks);
		assert.ok(row.kind === 'listed');
		assert.deepStrictEqual(
			row.groups.map(({platform, configs}) => [platform, configs.map(({label, signIn}) => [label, signIn])]),
			[
				[
					'claude',
					[
						['steward', 'yes'],
						['/Users/someone/.claude', 'checking'],
					],
				],
				// Not Claude's: `check` doesn't cover it, so it can't tell.
				['codex', [['builder', 'unknown']]],
			],
		);
	});

	it('can’t tell when the check failed or Claude Code is missing there', () => {
		const signIns = (answer: CheckAnswer) => {
			const row = macRow('local', listed(steward), new Map([[checkKey('local', steward.path), answer]]));
			return row.kind === 'listed' ? row.groups[0]?.configs[0]?.signIn : null;
		};
		assert.strictEqual(signIns({error: 'Unknown Claude config'}), 'unknown');
		assert.strictEqual(signIns(check(null)), 'unknown');
		assert.strictEqual(signIns(check(false)), 'no');
	});
});

describe('offeredNames', () => {
	const known = [
		{name: 'steward', shared: false},
		{name: 'Builder', shared: true},
		{name: 'writer', shared: false},
		{name: 'notes', shared: true},
	];

	it('offers the names a Mac doesn’t have, ignoring case, never steward', () => {
		assert.deepStrictEqual(
			offeredNames(known, ['steward', 'builder'], []).map(({name}) => name),
			['writer', 'notes'],
		);
	});

	it('says which Macs have each', () => {
		assert.deepStrictEqual(
			offeredNames(
				known,
				['steward'],
				[
					{label: 'This Mac', names: ['builder', 'steward']},
					{label: 'Studio', names: ['BUILDER', 'writer']},
				],
			),
			[
				{name: 'Builder', from: ['This Mac', 'Studio']},
				{name: 'writer', from: ['Studio']},
				// Only in the SoloCrew folder's configs/, or recorded on a Mac the tab doesn't know of.
				{name: 'notes', from: []},
			],
		);
	});
});

describe('newNameProblem', () => {
	it('takes a name the Mac app makes and the Mac doesn’t have, ignoring case', () => {
		assert.strictEqual(newNameProblem('', []), null);
		assert.strictEqual(newNameProblem(' reviewer ', ['builder']), null);
		assert.strictEqual(newNameProblem('Builder', ['builder']), 'taken');
		assert.strictEqual(newNameProblem('steward', []), 'rule');
		assert.strictEqual(newNameProblem('-x', []), 'rule');
		assert.strictEqual(newNameProblem('a'.repeat(41), []), 'rule');
	});
});

describe('instructionsProblem', () => {
	it('says what the Mac app would refuse to save: a NUL, or over 256 KB of UTF-8', () => {
		assert.strictEqual(instructionsProblem(''), null);
		assert.strictEqual(instructionsProblem('a\u0000b'), 'nul');
		assert.strictEqual(instructionsProblem('a'.repeat(256 * 1024)), null);
		assert.strictEqual(instructionsProblem('a'.repeat(256 * 1024 + 1)), 'too-long');
		// Three bytes each.
		assert.strictEqual(instructionsProblem('設'.repeat(87_382)), 'too-long');
	});
});

describe('managedNames', () => {
	it('lists each managed name once, ignoring case, of one platform when asked', () => {
		const configs = [
			entry(`${HERE}/harness/claude/builder`),
			entry('/Users/someone/.claude'),
			entry(`${HERE}/harness/codex/Builder`, {platform: other('codex'), name: 'Builder'}),
			entry(`${HERE}/harness/codex/notes`, {platform: other('codex'), name: 'notes'}),
		];
		assert.deepStrictEqual(managedNames(configs), ['builder', 'notes']);
		assert.deepStrictEqual(managedNames(configs, 'claude'), ['builder']);
	});
});

describe('namedConfig', () => {
	const studioBuilder = entry('/Users/mini/SoloCrew/harness/claude/Builder', {
		name: 'Builder',
		skills: [
			{skill: 'review-pr', state: 'not-here'},
			{skill: 'deploy', state: 'conflict'},
		],
		usedBy: [{kind: 'steward', id: 'steward-id', name: 'mini-steward'}],
	});
	const hereBuilder = entry(`${HERE}/harness/claude/builder`, {
		skills: [{skill: 'review-pr', state: 'linked'}],
		usedBy: [{kind: 'agent', id: 'agent-id', name: 'Writer'}],
	});

	it('gathers the config of that name on every Mac, ignoring case', () => {
		const page = namedConfig('builder', [
			{device: 'local', listing: listed(hereBuilder, entry('/Users/someone/.claude'))},
			{device: STUDIO, listing: listed(studioBuilder)},
			{device: 'mini-id', listing: listed(entry('/Users/x/SoloCrew/harness/claude/writer', {name: 'writer'}))},
		]);
		assert.deepStrictEqual(
			page.macs.map(({device, entries}) => [device, entries.map(({path}) => path)]),
			[
				['local', [hereBuilder.path]],
				[STUDIO, [studioBuilder.path]],
			],
		);
		assert.deepStrictEqual(page.skills, [
			{skill: 'deploy', states: [{device: STUDIO, state: 'conflict'}]},
			{
				skill: 'review-pr',
				states: [
					{device: 'local', state: 'linked'},
					{device: STUDIO, state: 'not-here'},
				],
			},
		]);
		assert.deepStrictEqual(page.usedBy, [
			{device: 'local', user: {kind: 'agent', id: 'agent-id', name: 'Writer'}},
			{device: STUDIO, user: {kind: 'steward', id: 'steward-id', name: 'mini-steward'}},
		]);
		assert.deepStrictEqual(page.unknown, []);
	});

	it('says no skill states for a config listed before it exists, which no apply reaches', () => {
		const notYet = entry('/Users/mini/SoloCrew/harness/claude/builder', {
			name: 'builder',
			exists: false,
			instructions: 'stale',
			skills: [{skill: 'review-pr', state: 'missing'}],
		});
		const page = namedConfig('builder', [{device: STUDIO, listing: listed(notYet)}]);
		assert.deepStrictEqual(page.skills, [{skill: 'review-pr', states: []}]);
	});

	it('says what each Mac’s configs of that name need, from the ones whose folder is there', () => {
		const older = entry(`${HERE}/harness/claude/builder`, {
			instructions: 'stale',
			skills: [{skill: 'deploy', state: 'missing'}],
		});
		const unmade = entry('/Users/mini/SoloCrew/harness/claude/builder', {
			name: 'builder',
			exists: false,
			instructions: 'stale',
			skills: [{skill: 'deploy', state: 'missing'}],
		});
		const changed = entry('/Users/x/SoloCrew/harness/claude/builder', {name: 'builder', instructions: 'edited'});
		const page = namedConfig('builder', [
			{device: 'local', listing: listed(older)},
			{device: STUDIO, listing: listed(unmade)},
			{device: 'mini-id', listing: listed(changed)},
		]);
		assert.deepStrictEqual(
			page.macs.map(({device, notYet, stale, edited, unlinked}) => ({device, notYet, stale, edited, unlinked})),
			[
				{device: 'local', notYet: false, stale: true, edited: false, unlinked: true},
				{device: STUDIO, notYet: true, stale: false, edited: false, unlinked: false},
				{device: 'mini-id', notYet: false, stale: false, edited: true, unlinked: false},
			],
		);
	});

	it('says which Macs it can’t tell about yet', () => {
		const page = namedConfig('builder', [
			{device: 'local', listing: undefined},
			{device: STUDIO, listing: {outcome: 'unreachable', reason: 'timed out'}},
		]);
		assert.deepStrictEqual(page.macs, []);
		assert.deepStrictEqual(page.unknown, [
			{device: 'local', row: {kind: 'checking'}},
			{device: STUDIO, row: {kind: 'unreachable', reason: 'timed out'}},
		]);
	});
});

describe('the outcomes of saving and applying', () => {
	const edited = entry(`${HERE}/harness/claude/builder`, {instructions: 'edited'});
	const current = entry(`${HERE}/harness/claude/writer`);
	const applied = (device: string, fields: Partial<SoloCrewConfigApplied> = {}): SoloCrewConfigApplied => ({
		device,
		outcome: 'applied',
		reason: null,
		configs: [],
		...fields,
	});

	it('lists each Mac in the tab’s order, with the configs it left as someone edited them', () => {
		assert.deepStrictEqual(
			appliedRows(
				[
					applied(STUDIO, {outcome: 'unreachable', reason: 'timed out'}),
					applied('local', {configs: [edited, current]}),
					applied('removed-id', {configs: [current]}),
					// No config of that name there: nothing to say.
					applied('mini-id'),
				],
				['local', STUDIO, 'mini-id'],
			),
			[
				{device: 'local', outcome: 'applied', reason: null, edited: ['builder'], written: true},
				{device: STUDIO, outcome: 'unreachable', reason: 'timed out', edited: [], written: false},
				{device: 'removed-id', outcome: 'applied', reason: null, edited: [], written: true},
			],
		);
	});

	it('doesn’t say a Mac was written when each config of it was left as someone edited it', () => {
		assert.deepStrictEqual(appliedRows([applied('local', {configs: [edited]})], ['local']), [
			{device: 'local', outcome: 'applied', reason: null, edited: ['builder'], written: false},
		]);
	});

	it('takes a whole try again on a Mac in place of the one before, a config gone since with it', () => {
		const fixed = {...edited, instructions: 'current' as const};
		assert.deepStrictEqual(
			mergeApplied(applied('local', {configs: [edited, current]}), applied('local', {configs: [fixed]})),
			applied('local', {configs: [fixed]}),
		);
		assert.deepStrictEqual(
			mergeApplied(applied(STUDIO, {configs: [edited]}), applied(STUDIO, {outcome: 'unreachable', reason: 'gone'})),
			applied(STUDIO, {outcome: 'unreachable', reason: 'gone'}),
		);
	});

	it('keeps a Mac’s outcome when one name of the many it is about is tried again', () => {
		const fixed = {...edited, instructions: 'current' as const};
		const failed = applied('local', {outcome: 'failed', reason: 'writer: denied', configs: [edited]});
		assert.deepStrictEqual(mergeApplied(failed, applied('local', {configs: [fixed]}), 'builder'), {
			...failed,
			configs: [fixed],
		});
		// One that fails doesn't take the place of the others' failure either: its own is kept by name.
		assert.deepStrictEqual(
			mergeApplied(failed, applied('local', {outcome: 'failed', reason: 'builder: denied'}), 'builder'),
			failed,
		);
		// Once it applies, that name's configs are the ones it returned, ignoring case: one removed since goes, and
		// the other names' stay.
		const both = applied('local', {outcome: 'failed', reason: 'writer: denied', configs: [edited, current]});
		assert.deepStrictEqual(mergeApplied(both, applied('local'), 'Builder'), {...both, configs: [current]});
	});

	it('makes one outcome of a Mac’s applies, name by name', () => {
		assert.deepStrictEqual(combineApplied(STUDIO, [applied(STUDIO, {configs: [edited]}), applied(STUDIO)]), {
			device: STUDIO,
			outcome: 'applied',
			reason: null,
			configs: [edited],
		});
		assert.deepStrictEqual(
			combineApplied(STUDIO, [
				applied(STUDIO, {configs: [current]}),
				applied(STUDIO, {outcome: 'failed', reason: 'builder: denied'}),
			]),
			{device: STUDIO, outcome: 'failed', reason: 'builder: denied', configs: [current]},
		);
	});

	it('puts what an apply returned into the Mac’s listing', () => {
		const fixed = {...edited, instructions: 'current' as const};
		assert.deepStrictEqual(
			withApplied(listed(edited, current), applied('local', {configs: [fixed]})),
			listed(fixed, current),
		);
		const unreachable: SoloCrewConfigs = {outcome: 'unreachable', reason: 'timed out'};
		assert.strictEqual(withApplied(unreachable, applied('local', {configs: [fixed]})), unreachable);
	});
});

describe('a part being edited', () => {
	/** The Mac app, whose answers the test gives; each save is in `saves`. */
	function fakeMac(read: SoloCrewInstructions) {
		const saves: Array<SoloCrewInstructionsSave> = [];
		let answer: (saved: SoloCrewInstructionsSaved | Error) => void = () => undefined;
		const desktop: Pick<SoloCrewDesktopAPI, 'configInstructions' | 'saveConfigInstructions'> = {
			configInstructions: async () => read,
			saveConfigInstructions: (save) => {
				saves.push(save);
				return new Promise((resolve, reject) => {
					answer = (saved) => (saved instanceof Error ? reject(saved) : resolve(saved));
				});
			},
		};
		return {desktop, saves, answer: (saved: SoloCrewInstructionsSaved | Error) => answer(saved)};
	}
	const settle = () => new Promise((resolve) => setImmediate(resolve));

	it('saves over the revision it was read at, and holds what each Mac’s apply came to', async () => {
		const mac = fakeMac({text: 'old', revision: 'a'.repeat(64)});
		const part = partEdit(HERE, 'saved-part');
		await part.open(mac.desktop);
		assert.strictEqual(part.unsaved, false);
		part.type('new');
		assert.strictEqual(part.unsaved, true);
		const saving = part.save(mac.desktop);
		assert.strictEqual(part.saving, true);
		// For a page opened meanwhile.
		assert.strictEqual(part.pending, saving);
		// With the SoloCrew folder it was edited for, which the Mac app checks is still the one set.
		assert.deepStrictEqual(mac.saves, [{name: 'saved-part', text: 'new', revision: 'a'.repeat(64), workspace: HERE}]);
		const applied = [{device: 'local', outcome: 'applied' as const, reason: null, configs: []}];
		mac.answer({outcome: 'saved', revision: 'b'.repeat(64), applied});
		assert.deepStrictEqual(await saving, applied);
		assert.deepStrictEqual(part.base, {text: 'new', revision: 'b'.repeat(64)});
		assert.strictEqual(part.unsaved, false);
		assert.strictEqual(part.pending, null);
		assert.deepStrictEqual(part.outcome, {kind: 'saved', applied, refused: new Map()});
		discardPart(HERE, 'saved-part');
	});

	it('shows what changed elsewhere, then uses theirs or saves again over their revision', async () => {
		const mac = fakeMac({text: 'old', revision: 'a'.repeat(64)});
		const part = partEdit(HERE, 'changed-part');
		await part.open(mac.desktop);
		part.type('mine');
		const theirs = {text: 'theirs', revision: 'c'.repeat(64)};
		const first = part.save(mac.desktop);
		mac.answer({outcome: 'changed', ...theirs});
		assert.strictEqual(await first, null);
		assert.deepStrictEqual(part.outcome, {kind: 'changed', theirs});
		assert.strictEqual(part.text, 'mine');
		// Keep mine: the same text over their revision.
		const again = part.save(mac.desktop, theirs.revision);
		assert.deepStrictEqual(mac.saves[1], {
			name: 'changed-part',
			text: 'mine',
			revision: theirs.revision,
			workspace: HERE,
		});
		mac.answer(new Error("Error invoking remote method 'solocrew:save-config-instructions': Error: Disk full"));
		assert.strictEqual(await again, null);
		assert.deepStrictEqual(part.outcome, {kind: 'failed', reason: 'Disk full'});
		part.useTheirs(theirs);
		assert.deepStrictEqual([part.text, part.unsaved, part.outcome], ['theirs', false, null]);
		discardPart(HERE, 'changed-part');
	});

	it('keeps unsaved text, and a save under way, when its page opens again, per SoloCrew folder and spelling', async () => {
		const mac = fakeMac({text: 'old', revision: null});
		const part = partEdit(HERE, 'Kept-Part');
		await part.open(mac.desktop);
		part.type('typed');
		await partEdit(HERE, 'Kept-Part').open(mac.desktop);
		assert.strictEqual(partEdit(HERE, 'Kept-Part').text, 'typed');
		// Another spelling is another folder on a case-sensitive volume, and another SoloCrew folder has parts of its own.
		assert.notStrictEqual(partEdit(HERE, 'kept-part'), part);
		assert.notStrictEqual(partEdit(ELSEWHERE, 'Kept-Part'), part);
		const saving = part.save(mac.desktop);
		// For a Configs tab opened meanwhile.
		assert.deepStrictEqual(pendingSaves(), [saving]);
		await part.open(mac.desktop);
		assert.strictEqual(part.saving, true);
		mac.answer({outcome: 'saved', revision: 'd'.repeat(64), applied: []});
		await saving;
		await settle();
		assert.deepStrictEqual(pendingSaves(), []);
		// Saved: the next opening reads the part afresh.
		await part.open(mac.desktop);
		assert.deepStrictEqual(part.base, {text: 'old', revision: null});
		discardPart(HERE, 'Kept-Part');
		assert.notStrictEqual(partEdit(HERE, 'Kept-Part'), part);
		discardPart(HERE, 'Kept-Part');
		discardPart(HERE, 'kept-part');
		discardPart(ELSEWHERE, 'Kept-Part');
	});

	it('reads a part once while a read runs, so no older answer lands over text typed since', async () => {
		let reads = 0;
		let answer: (read: SoloCrewInstructions) => void = () => undefined;
		const desktop: Pick<SoloCrewDesktopAPI, 'configInstructions'> = {
			configInstructions: () => {
				reads += 1;
				return new Promise((resolve) => {
					answer = resolve;
				});
			},
		};
		const part = partEdit(HERE, 'read-part');
		// Its preview and its editor open it together.
		const preview = part.open(desktop);
		const editor = part.open(desktop);
		assert.strictEqual(editor, preview);
		assert.strictEqual(reads, 1);
		answer({text: 'read', revision: null});
		await editor;
		part.type('typed');
		await part.open(desktop);
		assert.deepStrictEqual([reads, part.text], [1, 'typed']);
		discardPart(HERE, 'read-part');
	});

	it('puts another try on a Mac in place of that Mac’s outcome', async () => {
		const mac = fakeMac({text: '', revision: null});
		const part = partEdit(HERE, null);
		await part.open(mac.desktop);
		part.type('shared');
		const saving = part.save(mac.desktop);
		const edited = entry(`${HERE}/harness/claude/builder`, {instructions: 'edited'});
		mac.answer({
			outcome: 'saved',
			revision: 'e'.repeat(64),
			applied: [
				{device: 'local', outcome: 'applied', reason: null, configs: [edited]},
				{device: STUDIO, outcome: 'unreachable', reason: 'timed out', configs: []},
			],
		});
		await saving;
		const fixed = {...edited, instructions: 'current' as const};
		await part.retry('local', async () => ({device: 'local', outcome: 'applied', reason: null, configs: [fixed]}));
		await part.retry(STUDIO, async () => {
			throw new Error('Unknown device');
		});
		assert.deepStrictEqual(part.outcome, {
			kind: 'saved',
			applied: [
				{device: 'local', outcome: 'applied', reason: null, configs: [fixed]},
				{device: STUDIO, outcome: 'failed', reason: 'Unknown device', configs: []},
			],
			refused: new Map(),
		});
		assert.strictEqual(part.retrying, null);
		discardPart(HERE, null);
	});

	it('keeps a try of one name apart from its Mac’s outcome, and says that try’s failure by name', async () => {
		const mac = fakeMac({text: '', revision: null});
		const part = partEdit(HERE, null);
		await part.open(mac.desktop);
		part.type('shared');
		const saving = part.save(mac.desktop);
		const builder = entry(`${HERE}/harness/claude/builder`, {instructions: 'edited'});
		const row: SoloCrewConfigApplied = {
			device: 'local',
			outcome: 'failed',
			reason: 'writer: EACCES',
			configs: [builder],
		};
		mac.answer({outcome: 'saved', revision: 'e'.repeat(64), applied: [row]});
		await saving;
		const useSoloCrews = (answer: Partial<SoloCrewConfigApplied>) =>
			part.retry(
				'local',
				async () => ({device: 'local', outcome: 'applied', reason: null, configs: [], ...answer}),
				'builder',
			);
		// Use SoloCrew's on builder fails: the row still says writer's failure, and builder says its own.
		await useSoloCrews({outcome: 'failed', reason: 'builder: busy'});
		assert.deepStrictEqual(part.outcome, {
			kind: 'saved',
			applied: [row],
			refused: new Map([['local', new Map([['builder', 'builder: busy']])]]),
		});
		// Once it applies, builder's failure goes, and its config with it from the edited ones; writer's stays.
		const fixed = {...builder, instructions: 'current' as const};
		await useSoloCrews({configs: [fixed]});
		assert.deepStrictEqual(part.outcome, {kind: 'saved', applied: [{...row, configs: [fixed]}], refused: new Map()});
		// Apply again takes the row's place, and the failures by name on that Mac go with it.
		await useSoloCrews({outcome: 'failed', reason: 'builder: busy'});
		await part.retry('local', async () => ({device: 'local', outcome: 'applied', reason: null, configs: [fixed]}));
		assert.deepStrictEqual(part.outcome, {
			kind: 'saved',
			applied: [{device: 'local', outcome: 'applied', reason: null, configs: [fixed]}],
			refused: new Map(),
		});
		discardPart(HERE, null);
	});

	it('keeps a save and another try apart, and drops a try’s answer once the part has another outcome', async () => {
		const mac = fakeMac({text: '', revision: null});
		const part = partEdit(HERE, 'apart-part');
		await part.open(mac.desktop);
		part.type('one');
		const saving = part.save(mac.desktop);
		const tried = (device: string): Promise<SoloCrewConfigApplied> =>
			Promise.resolve({device, outcome: 'applied', reason: null, configs: []});
		// No try while it saves.
		assert.strictEqual(await part.retry('local', () => tried('local')), null);
		mac.answer({
			outcome: 'saved',
			revision: 'f'.repeat(64),
			applied: [{device: STUDIO, outcome: 'unreachable', reason: 'timed out', configs: []}],
		});
		await saving;
		let reach: (applied: SoloCrewConfigApplied) => void = () => undefined;
		const trying = part.retry(
			STUDIO,
			() =>
				new Promise((resolve) => {
					reach = resolve;
				}),
		);
		// No save while it tries.
		part.type('two');
		assert.strictEqual(await part.save(mac.desktop), null);
		assert.strictEqual(mac.saves.length, 1);
		// Its page opened afresh meanwhile, which has no outcome yet: the try's answer doesn't make one.
		part.type('one');
		await part.open(mac.desktop);
		reach({device: STUDIO, outcome: 'applied', reason: null, configs: []});
		assert.deepStrictEqual(await trying, {device: STUDIO, outcome: 'applied', reason: null, configs: []});
		assert.strictEqual(part.outcome, null);
		assert.strictEqual(part.retrying, null);
		discardPart(HERE, 'apart-part');
	});
});
