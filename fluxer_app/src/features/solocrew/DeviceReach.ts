// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the window says about a device outside React, so its rules can be tested on their own: why a
// call to a device failed, in the words for its reach when the device didn't answer rather than ssh's, and
// what a reachable device's row reminds the user of, its sleep and whether it logs in by itself.

import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {
	outOfReachOf,
	type SoloCrewDeviceSleep,
	type SoloCrewOutOfReach,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/** Why a call to a device failed: why the device is out of reach when it didn't answer, else the call's reason. */
export interface DeviceFailure {
	readonly outOfReach: SoloCrewOutOfReach | null;
	readonly reason: string;
}

export function deviceFailure(error: unknown): DeviceFailure {
	return {outOfReach: outOfReachOf(error), reason: errorReason(error)};
}

/** What a reachable device's row reminds the user of, from what the device said of its sleep and login. */
export interface DeviceReminders {
	/** The minutes without use after which it goes to sleep by itself; null when it doesn't, or can't tell. */
	readonly sleepMinutes: number | null;
	/**
	 * `auto-login`: nobody logs in there by itself after a restart, which automatic login would change.
	 * `file-vault`: FileVault keeps its account from logging in by itself. null: it does, or it can't tell.
	 */
	readonly login: 'auto-login' | 'file-vault' | null;
}

export function deviceReminders(sleep: SoloCrewDeviceSleep): DeviceReminders {
	let login: DeviceReminders['login'] = null;
	if (sleep.fileVault === true) login = 'file-vault';
	else if (sleep.autoLogin === false && sleep.fileVault === false) login = 'auto-login';
	const sleeps = sleep.sleepMinutes !== null && sleep.sleepMinutes > 0;
	return {sleepMinutes: sleeps ? sleep.sleepMinutes : null, login};
}
