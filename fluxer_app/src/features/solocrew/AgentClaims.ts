// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the Agents tab says of the OpenClaw and Hermes agents SoloCrew was told about (claimed
// agents) and of a scan for more, and how a claimed OpenClaw agent whose bot is on this server is added to a
// crew, decided outside React so it can be tested on its own.

import {
	recorder,
	type SpritePatch,
	type SpritePost,
	SpriteSaveError,
	setUpBot,
} from '@app/features/solocrew/SpriteSetup';
import {isOf, SetupState} from '@app/features/solocrew/SpriteSetupState';
import {
	isGatewayAccount,
	type SoloCrewClaimedAgent,
	type SoloCrewClaimPick,
	type SoloCrewClaimUpdate,
	type SoloCrewCrewJoin,
	type SoloCrewDesktopAPI,
	type SoloCrewGateway,
	type SoloCrewGatewayHarness,
	type SoloCrewGatewayPlatform,
	type SoloCrewScan,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

/** The harnesses' names, which stay as they are in every language. */
export const HARNESS_NAMES: Readonly<Record<SoloCrewGatewayHarness, string>> = {openclaw: 'OpenClaw', hermes: 'Hermes'};

// Chat platforms' names, which stay as they are in every language; any other shows its key as written. A
// Map, so a key such as `constructor` is never read from an object's prototype.
const PLATFORM_NAMES: ReadonlyMap<string, string> = new Map([
	['discord', 'Discord'],
	['telegram', 'Telegram'],
	['slack', 'Slack'],
	['whatsapp', 'WhatsApp'],
	['signal', 'Signal'],
	['imessage', 'iMessage'],
	['line', 'LINE'],
	['matrix', 'Matrix'],
	['mattermost', 'Mattermost'],
	['msteams', 'Microsoft Teams'],
	['googlechat', 'Google Chat'],
	['feishu', 'Feishu'],
]);

/** The words a platform's line uses, in the window's language. */
export interface PlatformWords {
	readonly off: string;
	readonly onThisServer: string;
	/** Hermes's state of the platform, a code such as `connected`. */
	readonly state: (state: string) => string;
}

/**
 * A platform as an agent's line shows it: its name and OpenClaw's account, then Off for one turned off,
 * on SoloCrew for a Discord account on this server that is on (the scan marks one that is off as on this
 * server too), and Hermes's state, then its error code as it is (a code, never a message).
 */
export function platformLine(platform: SoloCrewGatewayPlatform, words: PlatformWords): string {
	const name = PLATFORM_NAMES.get(platform.platform) ?? platform.platform;
	const parts = [platform.account === null ? name : `${name} ${platform.account}`];
	if (platform.on === false) parts.push(words.off);
	if (platform.onThisServer && platform.on !== false) parts.push(words.onThisServer);
	if (platform.state !== null) parts.push(words.state(platform.state));
	if (platform.error !== null) parts.push(platform.error);
	return parts.join(' · ');
}

/** What a claimed agent's line says, from its Mac's latest scan. */
export interface ClaimedLine {
	/**
	 * Its gateway's run state, or: `checking` before the first scan answers, `unreachable` or `failed`
	 * when its Mac couldn't be scanned, `gateway-gone` when the Mac no longer has that gateway's job,
	 * `agent-gone` when the gateway no longer lists it.
	 */
	readonly status:
		| 'checking'
		| 'running'
		| 'stopped'
		| 'not-loaded'
		| 'unreachable'
		| 'failed'
		| 'gateway-gone'
		| 'agent-gone';
	/** Why the scan couldn't run, or why its gateway's config can't be read. */
	readonly reason: string | null;
	/** Its platforms as the scan found them; null when not known. */
	readonly platforms: ReadonlyArray<SoloCrewGatewayPlatform> | null;
}

/** A claimed agent's line from its Mac's latest scan, undefined until the first one answers. */
export function claimedLine(
	record: Pick<SoloCrewClaimedAgent, 'gateway' | 'agent'>,
	scan: SoloCrewScan | undefined,
): ClaimedLine {
	if (scan === undefined) return {status: 'checking', reason: null, platforms: null};
	if (scan.outcome !== 'scanned') return {status: scan.outcome, reason: scan.reason, platforms: null};
	const gateway = scan.gateways.find((each) => each.label === record.gateway);
	if (gateway === undefined) return {status: 'gateway-gone', reason: null, platforms: null};
	// A config that can't be read lists no agents, which doesn't mean this one left.
	if (gateway.problem !== null) return {status: gateway.state, reason: gateway.reason, platforms: null};
	const agent = gateway.agents.find((each) => each.key === record.agent);
	if (agent === undefined) return {status: 'agent-gone', reason: null, platforms: null};
	return {status: gateway.state, reason: null, platforms: agent.platforms};
}

/** A checkbox's key on the Add existing agents page: the agent's gateway label and its key there. */
export function pickKey(gateway: string, agent: string): string {
	// Labels and keys are letters, digits, `.`, `_` and `-`, so no newline is in either.
	return `${gateway}\n${agent}`;
}

/**
 * What Add sends: the checked agents of the latest scan, in its order, but none claimed already (Added)
 * and none the scan no longer lists, though its check stays for a later scan that lists it again.
 * `added` holds the pick keys of the agents SoloCrew's records have now: the records, not the scan,
 * which one begun before a removal or a claim doesn't know.
 */
export function checkedPicks(
	scan: SoloCrewScan | null,
	checked: ReadonlySet<string>,
	added: ReadonlySet<string>,
): Array<SoloCrewClaimPick> {
	if (scan?.outcome !== 'scanned') return [];
	return scan.gateways.flatMap((gateway) =>
		gateway.agents
			.filter((agent) => {
				const key = pickKey(gateway.label, agent.key);
				return !added.has(key) && checked.has(key);
			})
			.map((agent) => ({gateway: gateway.label, agent: agent.key})),
	);
}

/** The OpenClaw account a claimed agent joins a crew with, and its bot on this server. */
export interface CrewAccount {
	readonly account: string;
	readonly botId: string;
}

/**
 * The account a claimed OpenClaw agent can be added to a crew with, from its platforms in the latest scan:
 * the first Discord account that is on, on this server, has an application ID (its bot's) and routes a
 * community no binding names to this agent, named as the Mac app takes one (isGatewayAccount). None for any
 * other agent: an account bound to it only in some chats would answer as another agent in its channel.
 */
export function crewAccount(platforms: ReadonlyArray<SoloCrewGatewayPlatform> | null): CrewAccount | null {
	for (const {platform, account, on, onThisServer, applicationId, newGuilds} of platforms ?? []) {
		if (
			platform === 'discord' &&
			on === true &&
			onThisServer &&
			newGuilds === true &&
			applicationId !== null &&
			isGatewayAccount(account)
		) {
			return {account, botId: applicationId};
		}
	}
	return null;
}

/** Each Discord account of a gateway, with the names of the agents the scan lists it under, in its order. */
export function discordAccounts(
	gateway: SoloCrewGateway,
): Array<{readonly account: string; readonly agents: ReadonlyArray<string>}> {
	const accounts = new Map<string, Array<string>>();
	for (const agent of gateway.agents) {
		for (const {platform, account} of agent.platforms ?? []) {
			if (platform !== 'discord' || account === null) continue;
			const agents = accounts.get(account) ?? [];
			if (!agents.includes(agent.name)) accounts.set(account, [...agents, agent.name]);
		}
	}
	return [...accounts].map(([account, agents]) => ({account, agents}));
}

/**
 * Where a claimed agent is with a crew, for the account signed in: `joined`, its setting read back holding
 * the crew; `elsewhere`, being added or added by another account or on another server, whose it stays;
 * else `open`, which Add to a community starts or continues.
 */
export function crewOf(
	record: Pick<SoloCrewClaimedAgent, 'ownerId' | 'apiUrl' | 'joined'>,
	account: {readonly ownerId: string | null; readonly apiUrl: string},
): 'joined' | 'elsewhere' | 'open' {
	if (record.ownerId !== undefined && !isOf(record, account)) return 'elsewhere';
	return record.joined === true ? 'joined' : 'open';
}

/**
 * What Add to a community's page shows for a claimed agent, from its record and the last try (crewJoin):
 * `joined`, as the Mac app recorded it or as the try just said before the window read that; `running`, a
 * try for it; `busy`, a try for another agent, which this one waits for; `stopped`, its last try stopped,
 * for Try again; else `open`.
 */
export function joinPageState(
	record: Pick<SoloCrewClaimedAgent, 'id' | 'joined'>,
	join: {
		readonly running: boolean;
		readonly claimId: string | null;
		readonly failure: unknown;
		readonly wrote: string | null;
	},
): 'joined' | 'running' | 'busy' | 'stopped' | 'open' {
	const mine = join.claimId === record.id;
	if (record.joined === true || (mine && !join.running && join.failure === null && join.wrote !== null))
		return 'joined';
	if (join.running) return mine ? 'running' : 'busy';
	return mine && join.failure !== null ? 'stopped' : 'open';
}

/** What adding a claimed OpenClaw agent to a crew asks for. */
export interface CrewJoinRequest {
	/** The claimed agent's record, and its name, which its channel is named after. */
	readonly id: string;
	readonly name: string;
	/** Its OpenClaw account and bot, from the latest scan (crewAccount). */
	readonly account: string;
	readonly botId: string;
	/** The crew its bot joins. */
	readonly guildId: string;
	/** Whose it is, and on which server: the try's every save names them. */
	readonly ownerId: string;
	readonly ownerName: string;
	readonly apiUrl: string;
}

/** The steps a try goes through, which the page says while it runs and where it stopped. */
export type CrewJoinStep = 'checking' | 'server' | 'device';

/** The device step stopped, and why, as the Mac app said (SoloCrewCrewJoin). */
export class CrewJoinStopped extends Error {
	readonly join: Extract<SoloCrewCrewJoin, {outcome: 'stopped'}>;

	constructor(join: Extract<SoloCrewCrewJoin, {outcome: 'stopped'}>) {
		super(join.said);
		this.name = 'CrewJoinStopped';
		this.join = join;
	}
}

/** A device step that didn't come to `outcome`, as a CrewJoinStopped. */
function stoppedUnless(join: SoloCrewCrewJoin, outcome: 'checked' | 'joined'): string {
	if (join.outcome === 'stopped') throw new CrewJoinStopped(join);
	if (join.outcome !== outcome) throw new Error(`The Mac app answered ${join.outcome}`);
	return join.said;
}

/**
 * Adds a claimed OpenClaw agent whose bot is on this server to a crew: saves its account, bot, crew and whose
 * it is; checks on its Mac (the gateway's reload mode, that the change only adds the crew, and OpenClaw's dry
 * run) before anything is sent; then the server steps Create an Agent takes (setUpBot: the bot joins the crew
 * with an agent's permissions, a text channel named after the agent with the bot's overwrite), each result
 * saved before the next request, so a try that stops part way is continued without a second channel; then
 * the setting on its Mac for real, read back. Its bot is the owner's, so its username stays as it is.
 * Returns what OpenClaw said of the write, empty when an earlier try had made it.
 */
export async function joinCrew(
	post: SpritePost,
	patch: SpritePatch,
	desktop: Pick<SoloCrewDesktopAPI, 'saveClaim' | 'joinCrewOnDevice'>,
	request: CrewJoinRequest,
	options: {
		/** What an earlier try for this agent got from the server but couldn't save: saved first. */
		readonly unsaved?: SoloCrewClaimUpdate;
		readonly onStep?: (step: CrewJoinStep) => void;
		/** What OpenClaw said of its dry run. */
		readonly onChecked?: (said: string) => void;
	} = {},
): Promise<string> {
	const {id, ownerId, apiUrl} = request;
	const save = recorder(async (update: SoloCrewClaimUpdate) => {
		const record = (await desktop.saveClaim(id, update)).claimed.find((each) => each.id === id);
		if (record === undefined) throw new Error('The agent isn’t in SoloCrew any more');
		return record;
	}, 'save the agent');
	const bot = (record: SoloCrewClaimedAgent) => ({
		id,
		applicationId: request.botId,
		botId: request.botId,
		guildId: record.guildId ?? null,
		channelId: record.channelId ?? null,
		ownerId: record.ownerId ?? null,
		// Its token is OpenClaw's: setUpBot never makes it another bot.
		hasToken: true,
	});
	options.onStep?.('checking');
	if (options.unsaved !== undefined) await save(options.unsaved, true);
	// Its crew too, as Create an Agent's first save gives it, so the check below is for that crew.
	const record = await save(
		{
			account: request.account,
			botId: request.botId,
			guildId: request.guildId,
			ownerId,
			ownerName: request.ownerName,
			apiUrl,
		},
		false,
	);
	// Before anything is sent: its gateway's reload mode, that the change only adds this crew for the account,
	// and OpenClaw's dry run of it.
	const checked = stoppedUnless(await desktop.joinCrewOnDevice(id, {dryRun: true}), 'checked');
	options.onChecked?.(checked);
	options.onStep?.('server');
	// ponytail: setUpBot also marks the record's key in newBots while a try with a channel runs, which only
	// agents' and Stewards' setups read; a try that stops there leaves this agent's ID in it, one at most.
	await setUpBot(
		post,
		patch,
		bot(record),
		// A server result goes with whose it is, as an agent's does; the crew isn't made, so not guildCreated.
		async ({guildId, channelId}) =>
			bot(
				await save(
					{...(guildId !== undefined && {guildId}), ...(channelId !== undefined && {channelId}), ownerId, apiUrl},
					true,
				),
			),
		{
			name: request.name,
			username: null,
			community: {kind: 'existing', guildId: request.guildId},
			channelName: request.name,
			chatMode: 'direct',
		},
	);
	options.onStep?.('device');
	return stoppedUnless(await desktop.joinCrewOnDevice(id, {dryRun: false}), 'joined');
}

/**
 * The claimed agent being added to a crew: one at a time, outliving the window that asked, as Create an
 * Agent's agent does, with the step it is at or stopped at, what OpenClaw said, and a server result the Mac
 * app couldn't save yet, which the next try saves first.
 */
export class CrewJoinState {
	readonly setup = new SetupState<SoloCrewClaimUpdate>();
	/** The claimed agent the last try was for. */
	claimId: string | null = null;
	step: CrewJoinStep | null = null;
	/** What OpenClaw said of the last try's dry run, and of its write once the agent is in its crew. */
	checked: string | null = null;
	wrote: string | null = null;

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/** False when another try is running, or this one stopped. */
	join(
		post: SpritePost,
		patch: SpritePatch,
		desktop: Pick<SoloCrewDesktopAPI, 'state' | 'saveClaim' | 'joinCrewOnDevice'>,
		request: CrewJoinRequest,
	): Promise<boolean> {
		if (this.setup.running) return Promise.resolve(false);
		// A result kept from a try for another agent is that agent's: saved for it, never for this one.
		const otherId = this.claimId;
		const other = otherId !== request.id ? this.setup.unsaved : undefined;
		if (other !== undefined) this.setup.unsaved = undefined;
		this.claimId = request.id;
		this.step = null;
		this.checked = null;
		this.wrote = null;
		return this.setup.run(
			async (unsaved) => {
				// Saved first while that agent is still claimed, and let go once it isn't. One that can't be saved
				// stops this try and stays kept, for that agent, whose page says why.
				if (other !== undefined && otherId !== null) {
					try {
						if ((await desktop.state()).claimed.some((each) => each.id === otherId)) {
							await desktop.saveClaim(otherId, other);
						}
					} catch (error) {
						runInAction(() => {
							this.claimId = otherId;
						});
						throw new SpriteSaveError(other, error, 'save the agent');
					}
				}
				return joinCrew(post, patch, desktop, request, {
					unsaved,
					onStep: (step) =>
						runInAction(() => {
							this.step = step;
						}),
					onChecked: (said) =>
						runInAction(() => {
							this.checked = said;
						}),
				});
			},
			async (said) =>
				runInAction(() => {
					this.wrote = said;
				}),
		);
	}
}

export const crewJoin = new CrewJoinState();
