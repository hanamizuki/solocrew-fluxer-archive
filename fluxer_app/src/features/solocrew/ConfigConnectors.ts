// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the Connectors section of a config's page on the Configs tab makes of the Mac app's answers
// (SoloCrewContract): each server's line and what can be done with it, by its source and status; the catalog by
// category; and the page's readings and sign-ins, kept outside the component, so the node tests reach them.

import {checkKey} from '@app/features/solocrew/ConfigsTab';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {
	catalogUrl,
	SOLOCREW_CONNECTOR_CATALOG,
	type SoloCrewCatalogCategory,
	type SoloCrewCatalogConnector,
} from '@fluxer/desktop_ipc/src/SoloCrewConnectorCatalog';
import type {
	SoloCrewConnectorInput,
	SoloCrewConnectorLoginStatus,
	SoloCrewConnectorServer,
	SoloCrewConnectorSource,
	SoloCrewConnectorStatus,
	SoloCrewConnectors,
	SoloCrewDesktopAPI,
	SoloCrewDevice,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

type Listed = Extract<SoloCrewConnectors, {readonly outcome: 'listed'}>;

// Connector names compare ignoring case, as the Mac app compares them (they are ASCII).
const fold = (name: string) => name.toLowerCase();

/** A host as the page shows it: an https server's host alone; one over http (a local server) keeps its scheme. */
export function shownHost(host: string): string {
	return host.replace(/^https:\/\//i, '');
}

/** A server's name as the page shows it: a plugin's server without `plugin:<plugin>:`, a claude.ai connector's own. */
export function serverLabel(server: Pick<SoloCrewConnectorServer, 'name' | 'source'>): string {
	if (server.source === 'plugin') return server.name.split(':').slice(2).join(':') || server.name;
	if (server.source === 'claude.ai') return server.name.replace(/^claude\.ai /, '') || server.name;
	return server.name;
}

/** One line of a config's connectors on its Mac: a server Claude Code reaches there, or a list entry it doesn't. */
export interface ConnectorRow {
	/** The name Claude Code knows it by, which Sign in and Let SoloCrew manage name; null for an entry not there. */
	readonly server: string | null;
	readonly name: string;
	readonly source: SoloCrewConnectorSource;
	/** With `plugin`, the plugin's name. */
	readonly plugin: string | null;
	readonly host: string;
	/** What Claude Code says of it; null for a list entry it doesn't reach there. */
	readonly status: SoloCrewConnectorStatus | null;
	readonly reason: string | null;
	/**
	 * What the name's list makes of it there, unless it is written as the list has it: `missing`, a list entry not
	 * written yet (or written as the list had it before), and `removed`, SoloCrew's server the list no longer has,
	 * both of which Apply puts right; `conflict`, a server of the user's own by a list entry's name, which SoloCrew
	 * left as it is.
	 */
	readonly entry: 'missing' | 'removed' | 'conflict' | null;
	/** The list entry Remove takes off: SoloCrew's alone. */
	readonly remove: string | null;
	readonly signIn: boolean;
	/** Let SoloCrew manage: a server of the user's own in a config SoloCrew manages. */
	readonly adopt: boolean;
}

/**
 * The lines of a config's connectors on one Mac: each server Claude Code reaches, in its order, then each entry of the
 * name's list it doesn't reach as SoloCrew's. A config SoloCrew doesn't manage (no list) offers nothing to do.
 */
export function connectorRows(answer: Listed): Array<ConnectorRow> {
	const managed = answer.connectors !== null;
	// By Claude Code's names, as the Mac app joins them: FIGMA and figma are two servers there.
	const entries = new Map((answer.connectors ?? []).map((entry) => [entry.name, entry]));
	// ponytail: a list with a problem (one that can't be read, or skips an entry whose server an apply keeps) calls
	// none of SoloCrew's servers removed; the Mac app naming the servers an apply removes would tell each apart.
	const removable = managed && answer.problems.length === 0;
	const rows = answer.servers.map((server): ConnectorRow => {
		// Only SoloCrew's server is its entry's: an entry named as a server of the user's own (a conflict) has a line of
		// its own, with Remove.
		const entry = server.source === 'solocrew' ? entries.get(server.name) : undefined;
		if (entry !== undefined) entries.delete(server.name);
		let state: ConnectorRow['entry'] = entry === undefined || entry.state === 'written' ? null : entry.state;
		if (removable && server.source === 'solocrew' && entry === undefined) state = 'removed';
		return {
			server: server.name,
			name: serverLabel(server),
			source: server.source,
			plugin: server.plugin,
			host: shownHost(server.host),
			status: server.status,
			reason: server.reason,
			entry: state,
			remove: entry?.name ?? null,
			signIn: managed && server.status === 'needs-sign-in',
			adopt: managed && server.source === 'user',
		};
	});
	for (const entry of entries.values()) {
		if (entry.state === 'written') continue;
		rows.push({
			server: null,
			name: entry.name,
			source: 'solocrew',
			plugin: null,
			host: shownHost(entry.host),
			status: null,
			reason: null,
			entry: entry.state,
			remove: entry.name,
			signIn: false,
			adopt: false,
		});
	}
	return rows;
}

const listedOf = (readings: Iterable<SoloCrewConnectors>) =>
	[...readings].filter((answer): answer is Listed => answer.outcome === 'listed');

/** What of the name's list was skipped, or couldn't be read, once each: every Mac's reading reads this Mac's one file. */
export function listProblems(readings: Iterable<SoloCrewConnectors>): Array<string> {
	return [...new Set(listedOf(readings).flatMap((answer) => answer.problems))];
}

/** The names on the name's list, folded, as the readings have it: a catalog connector by one of them is there already. */
export function listedNames(readings: Iterable<SoloCrewConnectors>): ReadonlySet<string> {
	return new Set(listedOf(readings).flatMap((answer) => (answer.connectors ?? []).map((entry) => fold(entry.name))));
}

// Each category has its place: a new one fails the typecheck until it is given one.
const CATEGORY_ORDER: Readonly<Record<SoloCrewCatalogCategory, number>> = {
	coding: 0,
	monitoring: 1,
	docs: 2,
	design: 3,
	sales: 4,
	mail: 5,
};

/** The catalog by category, in the page's order, each with its connectors in the catalog's order. */
export function catalogGroups(
	catalog: ReadonlyArray<SoloCrewCatalogConnector> = SOLOCREW_CONNECTOR_CATALOG,
): Array<{readonly category: SoloCrewCatalogCategory; readonly connectors: ReadonlyArray<SoloCrewCatalogConnector>}> {
	const groups = new Map<SoloCrewCatalogCategory, Array<SoloCrewCatalogConnector>>();
	for (const entry of catalog) groups.set(entry.category, [...(groups.get(entry.category) ?? []), entry]);
	return [...groups]
		.sort(([a], [b]) => CATEGORY_ORDER[a] - CATEGORY_ORDER[b])
		.map(([category, connectors]) => ({category, connectors}));
}

/**
 * What adding a catalog connector sends, its blank filled with `value` (a site picked, or a host typed: none for the
 * vendor's own); null for a value the Mac app wouldn't take, as the catalog's catalogUrl checks it.
 */
export function catalogInput(entry: SoloCrewCatalogConnector, value = ''): SoloCrewConnectorInput | null {
	const variable = value.trim();
	if (catalogUrl(entry, variable) === null) return null;
	return variable === '' ? {catalog: entry.id} : {catalog: entry.id, variable};
}

/** A connector's sign-in on a config's page: its config, Mac and server, and how far it got. */
interface SignInOf {
	readonly device: SoloCrewDevice;
	readonly path: string;
	/** The server's name as Claude Code knows it. */
	readonly server: string;
	/** The server's name as the page shows it. */
	readonly label: string;
}

export type SignIn = SignInOf &
	(
		| {readonly phase: 'starting'; readonly attempt: number}
		// Cancelled before its ID came: the Mac app holds the config's one sign-in until it answers and is cancelled.
		| {readonly phase: 'cancelling'; readonly attempt: number}
		| {
				readonly phase: 'waiting';
				readonly attempt: number;
				readonly loginId: string;
				/** The port its redirect comes back to: http://localhost:<port>/callback. */
				readonly port: number;
				/** A device's sign-in whose redirect this Mac couldn't listen for: the page asks for it. */
				readonly needsPaste: boolean;
				readonly pasting: boolean;
				/** Why the address pasted wasn't taken. */
				readonly pasteProblem: string | null;
		  }
		| {readonly phase: 'ended'; readonly state: 'signed-in' | 'failed' | 'expired'; readonly reason: string | null}
	);

type ConnectorsDesktop = Pick<
	SoloCrewDesktopAPI,
	| 'connectors'
	| 'startConnectorLogin'
	| 'openConnectorLogin'
	| 'pasteConnectorLogin'
	| 'connectorLoginStatus'
	| 'cancelConnectorLogin'
>;

const ignore = () => undefined;

/**
 * A config page's connectors, each config on its Mac read on its own (only the latest read counts, and none once the
 * page is gone), and their sign-ins, one at a time per config and Mac: started, opened in the browser, asked about
 * until they end, and cancelled when the page goes away while one is still under way.
 */
export class ConfigConnectors {
	/** Each config's answer, by checkKey: none until it is first read; one read again keeps its answer meanwhile. */
	readings: ReadonlyMap<string, SoloCrewConnectors> = new Map();
	/** The configs being read. */
	reading: ReadonlySet<string> = new Set();
	signIns: ReadonlyMap<string, SignIn> = new Map();
	private readonly runs = new Map<string, number>();
	private attempts = 0;
	private closed = false;

	constructor(private readonly desktop: ConnectorsDesktop) {
		// paste takes the address the browser went to, which holds the sign-in's code: not an action, as MobX hands an
		// action's arguments to its spies.
		makeAutoObservable<ConfigConnectors, 'runs' | 'attempts' | 'closed' | 'desktop'>(
			this,
			{paste: false, runs: false, attempts: false, closed: false, desktop: false},
			{autoBind: true, deep: false},
		);
	}

	/** Whether the config on that Mac was read, or is being read. */
	known(device: SoloCrewDevice, path: string): boolean {
		const key = checkKey(device, path);
		return this.readings.has(key) || this.reading.has(key);
	}

	/** Reads a config's connectors on its Mac (again). */
	async read(device: SoloCrewDevice, path: string): Promise<void> {
		if (this.closed) return;
		const key = checkKey(device, path);
		const run = (this.runs.get(key) ?? 0) + 1;
		this.runs.set(key, run);
		this.reading = new Set(this.reading).add(key);
		const answer = await this.desktop
			.connectors(device, path)
			.catch((error: unknown): SoloCrewConnectors => ({outcome: 'failed', reason: errorReason(error)}));
		if (this.closed || this.runs.get(key) !== run) return;
		runInAction(() => {
			this.readings = new Map(this.readings).set(key, answer);
			const reading = new Set(this.reading);
			reading.delete(key);
			this.reading = reading;
		});
	}

	/** Whether a sign-in of that config on that Mac is under way: one at a time each, as the Mac app takes them. */
	signingIn(device: SoloCrewDevice, path: string): boolean {
		const phase = this.signIns.get(checkKey(device, path))?.phase;
		return phase !== undefined && phase !== 'ended';
	}

	private put(key: string, signIn: SignIn | null): void {
		const next = new Map(this.signIns);
		if (signIn === null) next.delete(key);
		else next.set(key, signIn);
		this.signIns = next;
	}

	/** Whether sign-in `attempt` of `key` still starts: not cancelled, nor its page gone. */
	private starting(key: string, attempt: number): boolean {
		const signIn = this.signIns.get(key);
		return !this.closed && signIn?.phase === 'starting' && signIn.attempt === attempt;
	}

	/**
	 * Starts Claude Code's sign-in to `server` of a config on its Mac and opens its address in the browser (the Mac app
	 * opens it: the page never shows or opens it). One cancelled before it answered, or whose page went away, is
	 * cancelled once it does, and is under way until then.
	 */
	async start(device: SoloCrewDevice, path: string, server: string, label: string): Promise<void> {
		if (this.closed || this.signingIn(device, path)) return;
		const key = checkKey(device, path);
		const attempt = ++this.attempts;
		const of = {device, path, server, label};
		this.put(key, {...of, phase: 'starting', attempt});
		let loginId: string | null = null;
		try {
			const login = await this.desktop.startConnectorLogin(device, path, server);
			loginId = login.loginId;
			if (this.starting(key, attempt)) await this.desktop.openConnectorLogin(loginId);
			if (this.starting(key, attempt)) {
				const waiting = {loginId, port: login.port, needsPaste: login.needsPaste, pasting: false, pasteProblem: null};
				runInAction(() => this.put(key, {...of, phase: 'waiting', attempt, ...waiting}));
				return;
			}
			await this.desktop.cancelConnectorLogin(loginId).catch(ignore);
			runInAction(() => this.drop(key, attempt));
		} catch (error) {
			// A browser that didn't open leaves nothing to sign in with: that sign-in ends here.
			if (loginId !== null) await this.desktop.cancelConnectorLogin(loginId).catch(ignore);
			runInAction(() => {
				if (this.starting(key, attempt))
					this.put(key, {...of, phase: 'ended', state: 'failed', reason: errorReason(error)});
				else this.drop(key, attempt);
			});
		}
	}

	/** Forgets sign-in `attempt` of `key` once it is cancelled, unless another took its place. */
	private drop(key: string, attempt: number): void {
		const signIn = this.signIns.get(key);
		if (signIn !== undefined && signIn.phase !== 'ended' && signIn.attempt === attempt) this.put(key, null);
	}

	/** Cancels the sign-in of that config on its Mac, or forgets how the last one ended. */
	cancel(device: SoloCrewDevice, path: string): void {
		const key = checkKey(device, path);
		const signIn = this.signIns.get(key);
		if (signIn === undefined || signIn.phase === 'cancelling') return;
		// One starting has no ID yet: it is cancelled once it answers (start), and is under way until then.
		if (signIn.phase === 'starting') {
			this.put(key, {...signIn, phase: 'cancelling'});
			return;
		}
		this.put(key, null);
		if (signIn.phase !== 'waiting') return;
		// One that signed in before the cancel reached the Mac app stays signed in: its config is read again.
		void this.desktop.cancelConnectorLogin(signIn.loginId).then((status) => {
			if (status.state === 'signed-in') void this.read(device, path);
		}, ignore);
	}

	/** A waiting sign-in once the Mac app says it changed; `signed-in` reads the config's connectors again. */
	private settle(key: string, loginId: string, status: SoloCrewConnectorLoginStatus): void {
		const signIn = this.signIns.get(key);
		if (this.closed || signIn?.phase !== 'waiting' || signIn.loginId !== loginId || status.state === 'waiting') return;
		const {device, path, server, label} = signIn;
		if (status.state === 'cancelled') this.put(key, null);
		else this.put(key, {device, path, server, label, phase: 'ended', state: status.state, reason: status.reason});
		if (status.state === 'signed-in') void this.read(device, path);
	}

	/** Asks the Mac app once how each waiting sign-in is doing; one it forgot (it restarted, say) has failed. */
	async poll(): Promise<void> {
		const waiting = [...this.signIns].flatMap(([key, signIn]) => (signIn.phase === 'waiting' ? [{key, signIn}] : []));
		await Promise.all(
			waiting.map(async ({key, signIn}) => {
				const status = await this.desktop
					.connectorLoginStatus(signIn.loginId)
					.catch((error: unknown): SoloCrewConnectorLoginStatus => ({state: 'failed', reason: errorReason(error)}));
				runInAction(() => this.settle(key, signIn.loginId, status));
			}),
		);
	}

	/** Hands a device's waiting sign-in the address the browser went to after authorizing; a refusal says why. */
	async paste(device: SoloCrewDevice, path: string, url: string): Promise<void> {
		const key = checkKey(device, path);
		const signIn = this.signIns.get(key);
		if (this.closed || signIn?.phase !== 'waiting' || signIn.pasting) return;
		const {loginId} = signIn;
		const update = (pasting: boolean, pasteProblem: string | null) =>
			runInAction(() => {
				const now = this.signIns.get(key);
				if (!this.closed && now?.phase === 'waiting' && now.loginId === loginId) {
					this.put(key, {...now, pasting, pasteProblem});
				}
			});
		update(true, null);
		try {
			const status = await this.desktop.pasteConnectorLogin(loginId, url.trim());
			update(false, null);
			runInAction(() => this.settle(key, loginId, status));
		} catch (error) {
			update(false, errorReason(error));
		}
	}

	/** The page went away: each sign-in still under way is cancelled, and nothing answered later lands. */
	close(): void {
		this.closed = true;
		// One starting is cancelled once it answers (start).
		for (const signIn of this.signIns.values()) {
			if (signIn.phase === 'waiting') void this.desktop.cancelConnectorLogin(signIn.loginId).catch(ignore);
		}
	}
}
