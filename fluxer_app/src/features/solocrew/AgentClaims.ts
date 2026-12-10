// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the Agents tab says of the OpenClaw and Hermes agents SoloCrew was told about (claimed
// agents) and of a scan for more, decided outside React so it can be tested on its own.

import type {
	SoloCrewClaimedAgent,
	SoloCrewClaimPick,
	SoloCrewGatewayHarness,
	SoloCrewGatewayPlatform,
	SoloCrewScan,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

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
