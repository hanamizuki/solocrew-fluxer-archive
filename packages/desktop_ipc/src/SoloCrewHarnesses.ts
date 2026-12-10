// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what runs an agent, Claude Code or a CLI that OpenAB connects to the server (Codex, Grok or
// Antigravity), and how many conversations OpenAB runs at once for each, which the Mac app and the
// settings window both hold an agent to.

import type {SoloCrewHarness} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/** The harnesses that run through OpenAB: every one but Claude Code. */
export type OpenAbHarness = Exclude<SoloCrewHarness, 'claude'>;

export function isOpenAbHarness(harness: SoloCrewHarness): harness is OpenAbHarness {
	return harness !== 'claude';
}

/**
 * How many conversations OpenAB may run at once (its [pool] max_sessions), from 1, and by default.
 * Antigravity's are few: Google suspended accounts that ran 4 to 8 at once.
 */
export const SESSION_LIMITS: Readonly<Record<OpenAbHarness, {readonly most: number; readonly byDefault: number}>> = {
	codex: {most: 5, byDefault: 3},
	grok: {most: 5, byDefault: 3},
	antigravity: {most: 2, byDefault: 1},
};

/** Whether an agent of `harness` may run `value` conversations at once: a Claude Code agent has none (null). */
export function isMaxSessions(harness: SoloCrewHarness, value: unknown): value is number | null {
	if (!isOpenAbHarness(harness)) return value === null;
	return (
		typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= SESSION_LIMITS[harness].most
	);
}

/** A new agent's conversations at once: OpenAB's default for its harness, none for Claude Code. */
export function defaultMaxSessions(harness: SoloCrewHarness): number | null {
	return isOpenAbHarness(harness) ? SESSION_LIMITS[harness].byDefault : null;
}
