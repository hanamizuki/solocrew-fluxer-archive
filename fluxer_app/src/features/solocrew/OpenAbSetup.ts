// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what Create an Agent and an agent's edit do for an agent that runs through OpenAB (Antigravity, Grok or
// Codex): which harnesses the Runs with field offers where, the configs it lists, when a config's check lets
// Create go ahead, and the settings a save sends for each harness. The Mac app holds a save to the same rules
// (SoloCrewOpenAb).

import type {AgentSettings} from '@app/features/solocrew/SpriteSetup';
import {
	type SoloCrewConfigCheck,
	type SoloCrewConfigs,
	type SoloCrewDevice,
	type SoloCrewHarness,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {
	defaultMaxSessions,
	isOpenAbHarness,
	type OpenAbHarness,
	SESSION_LIMITS,
} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';

/** The harnesses' names, which stay as they are in every language, in the order the field offers them. */
export const HARNESS_NAMES: Readonly<Record<SoloCrewHarness, string>> = {
	claude: 'Claude Code',
	antigravity: 'Antigravity',
	grok: 'Grok',
	codex: 'Codex',
};
export const HARNESS_ORDER: ReadonlyArray<SoloCrewHarness> = ['claude', 'antigravity', 'grok', 'codex'];

/** Each CLI's program name, for what the form says about it. */
export const OPENAB_CLIS: Readonly<Record<OpenAbHarness, string>> = {antigravity: 'agy', grok: 'grok', codex: 'codex'};

/**
 * Why the Runs with field doesn't offer Antigravity, Grok and Codex: `device`, they run on This Mac only for
 * now; `chip`, this Mac has no Apple silicon, the only chip OpenAB's builds run on, so they aren't listed.
 */
export type HarnessLimit = 'device' | 'chip' | null;

export function harnessLimit(device: SoloCrewDevice, openAbHere: boolean): HarnessLimit {
	if (!openAbHere) return 'chip';
	return device === THIS_MAC ? null : 'device';
}

/** The harnesses the field lists, each with whether it can be chosen. */
export function harnessChoices(
	device: SoloCrewDevice,
	openAbHere: boolean,
): ReadonlyArray<{readonly harness: SoloCrewHarness; readonly available: boolean}> {
	const limit = harnessLimit(device, openAbHere);
	return HARNESS_ORDER.filter((harness) => !(limit === 'chip' && isOpenAbHarness(harness))).map((harness) => ({
		harness,
		available: !isOpenAbHarness(harness) || limit === null,
	}));
}

/** Whether an agent may be saved with `harness` there. */
export function harnessAllowed(harness: SoloCrewHarness, device: SoloCrewDevice, openAbHere: boolean): boolean {
	return !isOpenAbHarness(harness) || harnessLimit(device, openAbHere) === null;
}

/**
 * The configs an OpenAB agent may have, from what `configs('local')` listed: that platform's configs the app
 * manages on this Mac (its name set), never the platform's own folder (~/.codex, ~/.grok, ~/.gemini).
 */
export function openAbConfigs(listed: SoloCrewConfigs, harness: OpenAbHarness): ReadonlyArray<string> | null {
	if (listed.outcome !== 'listed') return null;
	return listed.configs.flatMap((entry) => (entry.platform === harness && entry.name !== null ? [entry.path] : []));
}

/**
 * The config chosen: the pick while it is listed, and the first listed only while nothing is picked. A pick that
 * isn't listed (a config just made, whose list read again is still on its way, or an edited agent's config that is
 * gone) chooses none, so Create and Save wait for it, and no other config, maybe another account's, stands in.
 */
export function chosenOpenAbConfig(picked: string | null, configs: ReadonlyArray<string> | null): string | null {
	if (configs === null) return null;
	if (picked === null) return configs[0] ?? null;
	return configs.includes(picked) ? picked : null;
}

/** Whether a config's check lets Create go ahead: its CLI there and the config signed in, or not known to be. */
export function openAbCheckPassed(check: SoloCrewConfigCheck | null): boolean {
	return check !== null && check.cli !== null && (check.signedIn === true || check.problem === 'unknown');
}

/** The choices of Conversations at once: 1 to its harness's most. */
export function sessionChoices(harness: OpenAbHarness): ReadonlyArray<number> {
	return Array.from({length: SESSION_LIMITS[harness].most}, (_, index) => index + 1);
}

/**
 * The settings once Runs with changes to `harness`: its config chosen afresh, its conversations at once its
 * default; and back to Claude Code from OpenAB, asking before acting again, as an OpenAB agent's true was
 * never the user's choice.
 */
export function withHarness(settings: AgentSettings, harness: SoloCrewHarness): AgentSettings {
	if (settings.harness === harness) return settings;
	const next = {...settings, harness, claudeConfig: null, maxSessions: defaultMaxSessions(harness)};
	return isOpenAbHarness(settings.harness) && harness === 'claude' ? {...next, skipPermissions: false} : next;
}

/**
 * The settings a save sends for its harness: a Claude Code agent's have no conversations at once; an OpenAB
 * agent's no model and no extra folders, and it never asks before acting, as the Mac app saves it anyway.
 */
export function forHarness<S extends AgentSettings>(settings: S): S {
	if (!isOpenAbHarness(settings.harness)) return {...settings, maxSessions: null};
	return {...settings, model: null, extraFolders: [], skipPermissions: true};
}
