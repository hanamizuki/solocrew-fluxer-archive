// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: why a device call failed, as the window says it, and the reminders a reachable device's row shows.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {deviceFailure, deviceReminders} from '@app/features/solocrew/DeviceReach';
import {outOfReachError, type SoloCrewDeviceSleep} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/** An error as the window gets it from a call the Mac app rejected: Electron keeps only its message. */
const rejected = (channel: string, error: Error) =>
	new Error(`Error invoking remote method '${channel}': Error: ${error.message}`);

describe('deviceFailure', () => {
	it('says why a device is out of reach from the Mac app’s marker, never from ssh’s words', () => {
		const lastSeen = '2026-12-08T10:21:41.100Z';
		assert.deepStrictEqual(
			deviceFailure(rejected('solocrew:device-claude-configs', outOfReachError({reach: 'offline', lastSeen}))),
			{outOfReach: {reach: 'offline', lastSeen}, reason: 'The device is offline'},
		);
		assert.deepStrictEqual(
			deviceFailure(rejected('solocrew:check', outOfReachError({reach: 'offline', lastSeen: null}))).outOfReach,
			{reach: 'offline', lastSeen: null},
		);
		assert.deepStrictEqual(
			deviceFailure(rejected('solocrew:check', outOfReachError({reach: 'tailscale-off', lastSeen: null}))),
			{outOfReach: {reach: 'tailscale-off', lastSeen: null}, reason: 'Tailscale isn’t connected on this Mac'},
		);
	});

	it('keeps the reason of any other failure, without the IPC’s prefix', () => {
		const refused = new Error('Couldn’t reach studio: ssh: connect to host studio port 22: Connection refused');
		assert.deepStrictEqual(deviceFailure(rejected('solocrew:device-claude-configs', refused)), {
			outOfReach: null,
			reason: 'Couldn’t reach studio: ssh: connect to host studio port 22: Connection refused',
		});
		assert.deepStrictEqual(deviceFailure(new Error('Unknown Claude config')), {
			outOfReach: null,
			reason: 'Unknown Claude config',
		});
		// A marker that doesn't read as one is any other error, as is one a message only quotes (a line a
		// device printed, say).
		for (const odd of [
			'Couldn’t reach studio: solocrew:out-of-reach {"reach":"offline","lastSeen":null}',
			'solocrew:out-of-reach {"reach":"offline","lastSeen":null}.',
			'solocrew:out-of-reach {"reach":"asleep","lastSeen":null}',
			'solocrew:out-of-reach {"reach":"offline","lastSeen":"yesterday"}',
			'solocrew:out-of-reach {"reach":"tailscale-off","lastSeen":"2026-12-08T10:21:41.100Z"}',
			'solocrew:out-of-reach not json',
		]) {
			assert.deepStrictEqual(deviceFailure(new Error(odd)), {outOfReach: null, reason: odd});
		}
	});
});

describe('deviceReminders', () => {
	const sleep = (changes: Partial<SoloCrewDeviceSleep>): SoloCrewDeviceSleep => ({
		sleepMinutes: 0,
		autoLogin: true,
		fileVault: false,
		...changes,
	});

	it('warns while the device sleeps by itself', () => {
		assert.strictEqual(deviceReminders(sleep({sleepMinutes: 10})).sleepMinutes, 10);
		assert.strictEqual(deviceReminders(sleep({sleepMinutes: 1})).sleepMinutes, 1);
		// Never by itself, or unknown: no warning.
		assert.strictEqual(deviceReminders(sleep({sleepMinutes: 0})).sleepMinutes, null);
		assert.strictEqual(deviceReminders(sleep({sleepMinutes: null})).sleepMinutes, null);
	});

	it('reminds of automatic login while nobody logs in by itself, and of FileVault when it is on', () => {
		assert.strictEqual(deviceReminders(sleep({autoLogin: false, fileVault: false})).login, 'auto-login');
		assert.strictEqual(deviceReminders(sleep({autoLogin: false, fileVault: true})).login, 'file-vault');
		// FileVault keeps it from logging in, whatever automatic login says.
		assert.strictEqual(deviceReminders(sleep({autoLogin: true, fileVault: true})).login, 'file-vault');
		assert.strictEqual(deviceReminders(sleep({autoLogin: null, fileVault: true})).login, 'file-vault');
		// Automatic login on, or what can't be told: nothing.
		assert.strictEqual(deviceReminders(sleep({autoLogin: true, fileVault: false})).login, null);
		assert.strictEqual(deviceReminders(sleep({autoLogin: null, fileVault: false})).login, null);
		assert.strictEqual(deviceReminders(sleep({autoLogin: false, fileVault: null})).login, null);
		assert.strictEqual(deviceReminders(sleep({autoLogin: null, fileVault: null})).login, null);
	});
});
