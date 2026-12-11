// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the Connectors section of a config's page on the Configs tab: each server's line by its source and status,
// the catalog by category, and the page's readings and sign-ins against a Mac app whose answers the test gives.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
	ConfigConnectors,
	catalogGroups,
	catalogInput,
	connectorRows,
	listedNames,
	listProblems,
} from '@app/features/solocrew/ConfigConnectors';
import {checkKey} from '@app/features/solocrew/ConfigsTab';
import {SOLOCREW_CONNECTOR_CATALOG} from '@fluxer/desktop_ipc/src/SoloCrewConnectorCatalog';
import type {
	SoloCrewConnectorEntry,
	SoloCrewConnectorLogin,
	SoloCrewConnectorLoginStatus,
	SoloCrewConnectorServer,
	SoloCrewConnectors,
	SoloCrewDesktopAPI,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const CONFIG = '/Users/someone/SoloCrew/harness/claude/builder';
const STUDIO = 'studio-id';

function server(name: string, fields: Partial<SoloCrewConnectorServer> = {}): SoloCrewConnectorServer {
	return {
		name,
		source: 'solocrew',
		plugin: null,
		transport: 'http',
		host: `https://mcp.${name}.com`,
		status: 'connected',
		reason: null,
		...fields,
	};
}

function entry(name: string, fields: Partial<SoloCrewConnectorEntry> = {}): SoloCrewConnectorEntry {
	return {
		name,
		transport: 'http',
		host: `https://mcp.${name}.com`,
		catalog: null,
		state: 'written',
		keys: [],
		...fields,
	};
}

function listed(
	servers: Array<SoloCrewConnectorServer>,
	connectors: Array<SoloCrewConnectorEntry> | null,
	problems: Array<string> = [],
): SoloCrewConnectors {
	return {outcome: 'listed', servers, connectors, problems};
}

const rowsOf = (answer: SoloCrewConnectors) => {
	assert.strictEqual(answer.outcome, 'listed');
	return answer.outcome === 'listed' ? connectorRows(answer) : [];
};

describe('a config’s connectors on its Mac', () => {
	it('gives each server its source, host and status, and what can be done with it', () => {
		const rows = rowsOf(
			listed(
				[
					server('figma', {status: 'needs-sign-in'}),
					server('sentry'),
					server('bhuntr', {source: 'user', host: 'https://api.example.com', status: 'failed', reason: 'HTTP 401'}),
					server('claude.ai Claude Docs', {source: 'claude.ai', host: 'https://api.anthropic.com'}),
					server('plugin:context7:context7', {
						source: 'plugin',
						plugin: 'context7',
						host: 'https://mcp.context7.com',
						status: 'needs-sign-in',
					}),
					server('files', {source: 'user', transport: 'stdio', host: 'npx', status: 'not-checked'}),
					server('local', {source: 'user', host: 'http://localhost:3845', status: 'pending-approval'}),
				],
				[entry('figma', {catalog: 'figma'}), entry('sentry')],
			),
		);
		assert.deepStrictEqual(
			rows.map(({name, source, plugin, host, status, reason}) => ({name, source, plugin, host, status, reason})),
			[
				{name: 'figma', source: 'solocrew', plugin: null, host: 'mcp.figma.com', status: 'needs-sign-in', reason: null},
				{name: 'sentry', source: 'solocrew', plugin: null, host: 'mcp.sentry.com', status: 'connected', reason: null},
				{name: 'bhuntr', source: 'user', plugin: null, host: 'api.example.com', status: 'failed', reason: 'HTTP 401'},
				{
					name: 'Claude Docs',
					source: 'claude.ai',
					plugin: null,
					host: 'api.anthropic.com',
					status: 'connected',
					reason: null,
				},
				{
					name: 'context7',
					source: 'plugin',
					plugin: 'context7',
					host: 'mcp.context7.com',
					status: 'needs-sign-in',
					reason: null,
				},
				// A program's command's file name; a local server keeps its scheme.
				{name: 'files', source: 'user', plugin: null, host: 'npx', status: 'not-checked', reason: null},
				{
					name: 'local',
					source: 'user',
					plugin: null,
					host: 'http://localhost:3845',
					status: 'pending-approval',
					reason: null,
				},
			],
		);
		// Sign in for any source that needs it, by the name Claude Code knows; Remove for SoloCrew's, by the list entry's
		// name; Let SoloCrew manage for the user's own.
		assert.deepStrictEqual(
			rows.map(({server, signIn, remove, adopt, entry}) => ({server, signIn, remove, adopt, entry})),
			[
				{server: 'figma', signIn: true, remove: 'figma', adopt: false, entry: null},
				{server: 'sentry', signIn: false, remove: 'sentry', adopt: false, entry: null},
				{server: 'bhuntr', signIn: false, remove: null, adopt: true, entry: null},
				{server: 'claude.ai Claude Docs', signIn: false, remove: null, adopt: false, entry: null},
				{server: 'plugin:context7:context7', signIn: true, remove: null, adopt: false, entry: null},
				{server: 'files', signIn: false, remove: null, adopt: true, entry: null},
				{server: 'local', signIn: false, remove: null, adopt: true, entry: null},
			],
		);
	});

	it('says what the list makes of each server there: missing, a conflict, or SoloCrew’s server it no longer has', () => {
		const rows = rowsOf(
			listed(
				[
					server('linear', {source: 'user', status: 'needs-sign-in'}),
					// Another server to Claude Code than notion, whose entry it doesn't take.
					server('Notion', {source: 'user'}),
					server('notion', {status: 'needs-sign-in'}),
					server('old'),
				],
				[
					entry('linear', {state: 'conflict'}),
					entry('notion', {state: 'missing'}),
					entry('stripe', {state: 'missing', catalog: 'stripe'}),
					entry('gone', {state: 'conflict'}),
					// Written there, yet not listed by claude: a line for its Remove.
					entry('quiet'),
				],
			),
		);
		assert.deepStrictEqual(
			rows.map(({server, name, source, status, entry, remove, adopt, signIn}) => ({
				server,
				name,
				source,
				status,
				entry,
				remove,
				adopt,
				signIn,
			})),
			[
				// The user's own, by a listed name too: adopting it is the Mac app's to refuse or not.
				{
					server: 'linear',
					name: 'linear',
					source: 'user',
					status: 'needs-sign-in',
					entry: null,
					remove: null,
					adopt: true,
					signIn: true,
				},
				{
					server: 'Notion',
					name: 'Notion',
					source: 'user',
					status: 'connected',
					entry: null,
					remove: null,
					adopt: true,
					signIn: false,
				},
				// SoloCrew's, as the list had it before: Apply writes it as it is now.
				{
					server: 'notion',
					name: 'notion',
					source: 'solocrew',
					status: 'needs-sign-in',
					entry: 'missing',
					remove: 'notion',
					adopt: false,
					signIn: true,
				},
				// SoloCrew's, taken off the list and still there: Apply removes it; nothing on the list to remove.
				{
					server: 'old',
					name: 'old',
					source: 'solocrew',
					status: 'connected',
					entry: 'removed',
					remove: null,
					adopt: false,
					signIn: false,
				},
				// Entries not there as SoloCrew's: a conflict, which Remove takes off the list, not written yet (Apply), or a
				// conflict claude didn't list.
				{
					server: null,
					name: 'linear',
					source: 'solocrew',
					status: null,
					entry: 'conflict',
					remove: 'linear',
					adopt: false,
					signIn: false,
				},
				{
					server: null,
					name: 'stripe',
					source: 'solocrew',
					status: null,
					entry: 'missing',
					remove: 'stripe',
					adopt: false,
					signIn: false,
				},
				{
					server: null,
					name: 'gone',
					source: 'solocrew',
					status: null,
					entry: 'conflict',
					remove: 'gone',
					adopt: false,
					signIn: false,
				},
				{
					server: null,
					name: 'quiet',
					source: 'solocrew',
					status: null,
					entry: null,
					remove: 'quiet',
					adopt: false,
					signIn: false,
				},
			],
		);
	});

	it('calls none of SoloCrew’s servers removed while the list has a problem, as an apply may keep them', () => {
		const rows = rowsOf(listed([server('old')], [], ['SoloCrew can’t read the list of studio’s connectors']));
		assert.deepStrictEqual(
			rows.map(({server, entry, remove}) => ({server, entry, remove})),
			[{server: 'old', entry: null, remove: null}],
		);
	});

	it('offers nothing to do for a config SoloCrew doesn’t manage', () => {
		const rows = rowsOf(
			listed(
				[
					server('figma', {source: 'user', status: 'needs-sign-in'}),
					server('plugin:figma:figma', {source: 'plugin', plugin: 'figma', status: 'needs-sign-in'}),
				],
				null,
			),
		);
		assert.deepStrictEqual(
			rows.map(({name, signIn, remove, adopt, entry}) => ({name, signIn, remove, adopt, entry})),
			[
				{name: 'figma', signIn: false, remove: null, adopt: false, entry: null},
				{name: 'figma', signIn: false, remove: null, adopt: false, entry: null},
			],
		);
	});

	it('says the list’s problems once across Macs, and knows the names on it ignoring case', () => {
		const here = listed([], [entry('Figma')], ['Connector 2: needs a name']);
		const studio = listed([], [entry('figma'), entry('sentry')], ['Connector 2: needs a name']);
		const out: SoloCrewConnectors = {outcome: 'unreachable', reason: 'timed out'};
		assert.deepStrictEqual(listProblems([here, studio, out]), ['Connector 2: needs a name']);
		assert.deepStrictEqual([...listedNames([here, studio, out])].sort(), ['figma', 'sentry']);
		assert.deepStrictEqual([...listedNames([listed([], null)])], []);
	});
});

describe('the catalog on the add page', () => {
	it('groups the catalog by category in the page’s order, each connector once, in the catalog’s order', () => {
		const groups = catalogGroups();
		assert.deepStrictEqual(
			groups.map(({category}) => category),
			['coding', 'monitoring', 'docs', 'design', 'sales', 'mail'],
		);
		assert.deepStrictEqual(
			groups.flatMap(({connectors}) => connectors.map(({id}) => id)).sort(),
			SOLOCREW_CONNECTOR_CATALOG.map(({id}) => id).sort(),
		);
		assert.deepStrictEqual(
			groups.find(({category}) => category === 'design')?.connectors.map(({id}) => id),
			['figma'],
		);
		const coding = SOLOCREW_CONNECTOR_CATALOG.filter(({category}) => category === 'coding').map(({id}) => id);
		assert.deepStrictEqual(
			groups[0]?.connectors.map(({id}) => id),
			coding,
		);
		// A catalog without a category's connectors has no heading for it.
		assert.deepStrictEqual(
			catalogGroups(SOLOCREW_CONNECTOR_CATALOG.filter(({id}) => id === 'figma')).map(({category}) => category),
			['design'],
		);
	});

	it('sends a pick with its site or typed host, and nothing the Mac app wouldn’t take', () => {
		const byId = (id: string) => {
			const found = SOLOCREW_CONNECTOR_CATALOG.find((each) => each.id === id);
			assert.ok(found !== undefined);
			return found;
		};
		assert.deepStrictEqual(catalogInput(byId('figma')), {catalog: 'figma'});
		assert.strictEqual(catalogInput(byId('figma'), 'mcp.example.com'), null);
		assert.deepStrictEqual(catalogInput(byId('datadog'), 'datadoghq.eu'), {
			catalog: 'datadog',
			variable: 'datadoghq.eu',
		});
		assert.strictEqual(catalogInput(byId('datadog'), 'evil.example.com'), null);
		// Empty is GitLab.com; a self-managed host, with its port, as typed.
		assert.deepStrictEqual(catalogInput(byId('gitlab'), '  '), {catalog: 'gitlab'});
		assert.deepStrictEqual(catalogInput(byId('gitlab'), ' gitlab.example.com:8443 '), {
			catalog: 'gitlab',
			variable: 'gitlab.example.com:8443',
		});
		assert.strictEqual(catalogInput(byId('gitlab'), 'https://gitlab.example.com/group'), null);
		assert.strictEqual(catalogInput(byId('gitlab'), 'user@gitlab.example.com'), null);
	});
});

/** A promise the test settles. */
function deferred<T>() {
	let resolve: (value: T) => void = () => undefined;
	let reject: (error: unknown) => void = () => undefined;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return {promise, resolve, reject};
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The Mac app, whose answers the test gives: each call is in `calls`. */
function fakeMac() {
	const calls: Array<Array<unknown>> = [];
	const reads: Array<ReturnType<typeof deferred<SoloCrewConnectors>>> = [];
	const starts: Array<ReturnType<typeof deferred<SoloCrewConnectorLogin>>> = [];
	let statuses: Array<SoloCrewConnectorLoginStatus | Error> = [];
	let opened: Error | null = null;
	let pasted: SoloCrewConnectorLoginStatus | Error = {state: 'waiting', reason: null};
	let cancelled: SoloCrewConnectorLoginStatus = {state: 'cancelled', reason: null};
	const desktop: Pick<
		SoloCrewDesktopAPI,
		| 'connectors'
		| 'startConnectorLogin'
		| 'openConnectorLogin'
		| 'pasteConnectorLogin'
		| 'connectorLoginStatus'
		| 'cancelConnectorLogin'
	> = {
		connectors: (device, path) => {
			calls.push(['connectors', device, path]);
			const read = deferred<SoloCrewConnectors>();
			reads.push(read);
			return read.promise;
		},
		startConnectorLogin: (device, path, server) => {
			calls.push(['start', device, path, server]);
			const start = deferred<SoloCrewConnectorLogin>();
			starts.push(start);
			return start.promise;
		},
		openConnectorLogin: async (loginId) => {
			calls.push(['open', loginId]);
			if (opened !== null) throw opened;
		},
		pasteConnectorLogin: async (loginId, url) => {
			calls.push(['paste', loginId, url]);
			if (pasted instanceof Error) throw pasted;
			return pasted;
		},
		connectorLoginStatus: async (loginId) => {
			calls.push(['status', loginId]);
			const next = statuses.shift() ?? {state: 'waiting', reason: null};
			if (next instanceof Error) throw next;
			return next;
		},
		cancelConnectorLogin: async (loginId) => {
			calls.push(['cancel', loginId]);
			return cancelled;
		},
	};
	return {
		desktop,
		calls,
		reads,
		starts,
		answerCancel: (status: SoloCrewConnectorLoginStatus) => {
			cancelled = status;
		},
		answerStatus: (...next: Array<SoloCrewConnectorLoginStatus | Error>) => {
			statuses = next;
		},
		failOpen: (error: Error) => {
			opened = error;
		},
		answerPaste: (next: SoloCrewConnectorLoginStatus | Error) => {
			pasted = next;
		},
	};
}

const LOGIN: SoloCrewConnectorLogin = {
	loginId: 'login-1',
	url: 'https://example.com/authorize',
	port: 45555,
	needsPaste: false,
};
const KEY = checkKey(STUDIO, CONFIG);

describe('a config page’s connectors and sign-ins', () => {
	it('keeps each config’s latest reading, the earlier one meanwhile, and none once the page is gone', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		void store.read(STUDIO, CONFIG);
		assert.ok(store.reading.has(KEY));
		const first = listed([server('figma')], []);
		mac.reads[0]?.resolve(first);
		await settle();
		assert.strictEqual(store.readings.get(KEY), first);
		assert.strictEqual(store.reading.has(KEY), false);
		// Read again twice: the earlier answer stays meanwhile, and only the later read's lands.
		void store.read(STUDIO, CONFIG);
		void store.read(STUDIO, CONFIG);
		mac.reads[2]?.resolve(listed([], []));
		mac.reads[1]?.resolve(listed([server('stale')], []));
		await settle();
		assert.deepStrictEqual(store.readings.get(KEY), listed([], []));
		// A call that fails is a reading that failed, the IPC's own words taken out.
		void store.read(STUDIO, CONFIG);
		mac.reads[3]?.reject(new Error("Error invoking remote method 'solocrew:connectors': Error: Unknown Claude config"));
		await settle();
		assert.deepStrictEqual(store.readings.get(KEY), {outcome: 'failed', reason: 'Unknown Claude config'});
		void store.read(STUDIO, CONFIG);
		store.close();
		mac.reads[4]?.resolve(listed([], []));
		await settle();
		assert.deepStrictEqual(store.readings.get(KEY), {outcome: 'failed', reason: 'Unknown Claude config'});
		void store.read(STUDIO, CONFIG);
		assert.strictEqual(mac.reads.length, 5);
	});

	it('starts a sign-in, opens it in the browser, and follows it until it ends, one at a time per config', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		void store.start(STUDIO, CONFIG, 'claude.ai Claude Docs', 'Claude Docs');
		assert.strictEqual(store.signingIn(STUDIO, CONFIG), true);
		assert.strictEqual(store.signIns.get(KEY)?.phase, 'starting');
		// A second press while it starts starts nothing.
		void store.start(STUDIO, CONFIG, 'claude.ai Claude Docs', 'Claude Docs');
		assert.strictEqual(mac.starts.length, 1);
		mac.starts[0]?.resolve({...LOGIN, needsPaste: true});
		await settle();
		assert.deepStrictEqual(store.signIns.get(KEY), {
			device: STUDIO,
			path: CONFIG,
			server: 'claude.ai Claude Docs',
			label: 'Claude Docs',
			phase: 'waiting',
			attempt: 1,
			loginId: 'login-1',
			port: 45555,
			needsPaste: true,
			pasting: false,
			pasteProblem: null,
		});
		assert.deepStrictEqual(mac.calls, [
			['start', STUDIO, CONFIG, 'claude.ai Claude Docs'],
			['open', 'login-1'],
		]);
		// Still waiting, then signed in: the config's connectors are read again.
		await store.poll();
		assert.strictEqual(store.signIns.get(KEY)?.phase, 'waiting');
		mac.answerStatus({state: 'signed-in', reason: null});
		await store.poll();
		assert.deepStrictEqual([store.signIns.get(KEY)?.phase, store.signingIn(STUDIO, CONFIG)], ['ended', false]);
		assert.deepStrictEqual(mac.calls.at(-1), ['connectors', STUDIO, CONFIG]);
		// Another, which takes too long; then one the Mac app forgot, which failed.
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		mac.starts[1]?.resolve({...LOGIN, loginId: 'login-2'});
		await settle();
		mac.answerStatus({state: 'expired', reason: null});
		await store.poll();
		const expired = store.signIns.get(KEY);
		assert.deepStrictEqual(expired?.phase === 'ended' && [expired.state, expired.server], ['expired', 'figma']);
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		mac.starts[2]?.resolve({...LOGIN, loginId: 'login-3'});
		await settle();
		mac.answerStatus(
			new Error("Error invoking remote method 'solocrew:connector-login-status': Error: Unknown sign-in"),
		);
		await store.poll();
		const forgotten = store.signIns.get(KEY);
		assert.deepStrictEqual(forgotten?.phase === 'ended' && [forgotten.state, forgotten.reason], [
			'failed',
			'Unknown sign-in',
		]);
	});

	it('keeps a sign-in cancelled before it answered under way until it is cancelled in the Mac app', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		const starting = store.start(STUDIO, CONFIG, 'figma', 'figma');
		store.cancel(STUDIO, CONFIG);
		// The Mac app holds the config's one sign-in meanwhile: another can't start yet.
		assert.strictEqual(store.signIns.get(KEY)?.phase, 'cancelling');
		assert.strictEqual(store.signingIn(STUDIO, CONFIG), true);
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		assert.strictEqual(mac.starts.length, 1);
		mac.starts[0]?.resolve(LOGIN);
		await starting;
		assert.deepStrictEqual(mac.calls, [
			['start', STUDIO, CONFIG, 'figma'],
			['cancel', 'login-1'],
		]);
		assert.strictEqual(store.signIns.get(KEY), undefined);
		// One that fails to start once cancelled is simply gone.
		const again = store.start(STUDIO, CONFIG, 'figma', 'figma');
		store.cancel(STUDIO, CONFIG);
		mac.starts[1]?.reject(new Error('Claude Code didn’t say where to sign in within a minute'));
		await again;
		assert.strictEqual(store.signIns.get(KEY), undefined);
	});

	it('cancels a waiting sign-in, whose answers then change nothing, and ends one whose browser didn’t open', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		mac.starts[0]?.resolve(LOGIN);
		await settle();
		mac.answerStatus({state: 'signed-in', reason: null});
		const polling = store.poll();
		store.cancel(STUDIO, CONFIG);
		await polling;
		assert.strictEqual(store.signIns.get(KEY), undefined);
		assert.ok(mac.calls.some((call) => call[0] === 'cancel' && call[1] === 'login-1'));
		// Nothing read again for a sign-in cancelled meanwhile.
		assert.ok(!mac.calls.some((call) => call[0] === 'connectors'));
		mac.failOpen(new Error("Error invoking remote method 'solocrew:open-connector-login': Error: No browser"));
		await Promise.all([
			store.start(STUDIO, CONFIG, 'figma', 'figma'),
			mac.starts[1]?.resolve({...LOGIN, loginId: 'login-2'}),
		]);
		const failed = store.signIns.get(KEY);
		assert.deepStrictEqual(failed?.phase === 'ended' && [failed.state, failed.reason], ['failed', 'No browser']);
		assert.deepStrictEqual(mac.calls.at(-1), ['cancel', 'login-2']);
		// Cancel forgets how it ended.
		store.cancel(STUDIO, CONFIG);
		assert.strictEqual(store.signIns.get(KEY), undefined);
	});

	it('hands a device’s sign-in the address pasted, and says why one isn’t taken', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		mac.starts[0]?.resolve({...LOGIN, needsPaste: true});
		await settle();
		mac.answerPaste(
			new Error(
				"Error invoking remote method 'solocrew:paste-connector-login': Error: That isn’t the address this sign-in comes back to",
			),
		);
		await store.paste(STUDIO, CONFIG, ' http://localhost:1/callback?code=c&state=other ');
		const refused = store.signIns.get(KEY);
		assert.deepStrictEqual(refused?.phase === 'waiting' && [refused.pasting, refused.pasteProblem], [
			false,
			'That isn’t the address this sign-in comes back to',
		]);
		mac.answerPaste({state: 'waiting', reason: null});
		await store.paste(STUDIO, CONFIG, 'http://localhost:45555/callback?code=c&state=s');
		assert.deepStrictEqual(mac.calls.at(-1), ['paste', 'login-1', 'http://localhost:45555/callback?code=c&state=s']);
		const taken = store.signIns.get(KEY);
		assert.deepStrictEqual(taken?.phase === 'waiting' && [taken.pasting, taken.pasteProblem], [false, null]);
		// One that ended as it was handed over says so.
		mac.answerPaste({state: 'failed', reason: 'access_denied'});
		await store.paste(STUDIO, CONFIG, 'http://localhost:45555/callback?error=access_denied&state=s');
		const ended = store.signIns.get(KEY);
		assert.deepStrictEqual(ended?.phase === 'ended' && [ended.state, ended.reason], ['failed', 'access_denied']);
	});

	it('reads the config again when a sign-in cancelled had signed in already', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		mac.starts[0]?.resolve(LOGIN);
		await settle();
		// The Mac app keeps how a sign-in ended: one that signed in before the cancel answers so.
		mac.answerCancel({state: 'signed-in', reason: null});
		store.cancel(STUDIO, CONFIG);
		await settle();
		assert.strictEqual(store.signIns.get(KEY), undefined);
		assert.deepStrictEqual(mac.calls.at(-1), ['connectors', STUDIO, CONFIG]);
	});

	it('cancels each sign-in still under way when the page goes away, one that answers later too', async () => {
		const mac = fakeMac();
		const store = new ConfigConnectors(mac.desktop);
		const other = '/Users/someone/SoloCrew/harness/claude/writer';
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		mac.starts[0]?.resolve(LOGIN);
		await settle();
		const late = store.start('local', other, 'notion', 'notion');
		store.close();
		assert.deepStrictEqual(mac.calls.at(-1), ['cancel', 'login-1']);
		mac.starts[1]?.resolve({...LOGIN, loginId: 'login-2'});
		await late;
		assert.deepStrictEqual(mac.calls.at(-1), ['cancel', 'login-2']);
		assert.ok(!mac.calls.some((call) => call[0] === 'open' && call[1] === 'login-2'));
		void store.start(STUDIO, CONFIG, 'figma', 'figma');
		assert.strictEqual(mac.starts.length, 2);
	});
});
