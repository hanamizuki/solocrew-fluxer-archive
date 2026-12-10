// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {deviceInstalls, gitInstall, stillMissing} from '@app/features/solocrew/DeviceInstalls';
import type {
	SoloCrewCheck,
	SoloCrewDesktopAPI,
	SoloCrewHomebrewInstall,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {reaction, spy} from 'mobx';

const PASSWORD = 'correct horse battery staple';

/** Lets the installs take in an answer. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The Mac app, whose installs end when the test answers them, oldest first; each call is in `calls`. */
function fakeMac() {
	const calls: Array<{device: string; install: string; password?: string}> = [];
	const open: Array<{resolve: (value: unknown) => void; reject: (error: unknown) => void}> = [];
	const waiting = <T>() =>
		new Promise<T>((resolve, reject) => open.push({resolve: resolve as (value: unknown) => void, reject}));
	const desktop: Pick<SoloCrewDesktopAPI, 'installOnDevice' | 'installHomebrewOnDevice'> = {
		installOnDevice: (device, tool) => {
			calls.push({device, install: tool});
			return waiting<void>();
		},
		installHomebrewOnDevice: (device, password) => {
			calls.push({device, install: 'homebrew', password});
			return waiting<SoloCrewHomebrewInstall>();
		},
	};
	return {
		desktop,
		calls,
		/** Ends the oldest install still running with `answer`. */
		answer: async (answer?: SoloCrewHomebrewInstall) => {
			open.shift()?.resolve(answer);
			await settle();
		},
		/** Fails the oldest install still running, as an IPC call does. */
		fail: async (message: string) => {
			open.shift()?.reject(new Error(`Error invoking remote method 'solocrew:install-on-device': Error: ${message}`));
			await settle();
		},
	};
}

describe('device installs', () => {
	it('keeps an install running for whichever form shows the device next, and starts no other there', async () => {
		const mac = fakeMac();
		const homebrew = deviceInstalls('mini-1').installHomebrew(mac.desktop, PASSWORD);
		// The form that asked is gone: one opened later, or with the device chosen again, reads the same.
		const shown = deviceInstalls('mini-1');
		assert.equal(shown.running, 'homebrew');
		assert.equal(await shown.installHomebrew(mac.desktop, PASSWORD), null);
		assert.equal(await shown.install(mac.desktop, 'claude'), null);
		assert.deepEqual(
			mac.calls.map(({device, install}) => `${device} ${install}`),
			['mini-1 homebrew'],
		);
		// Another device installs meanwhile.
		const claude = deviceInstalls('studio-1').install(mac.desktop, 'claude');
		assert.equal(deviceInstalls('studio-1').running, 'claude');

		await mac.answer({outcome: 'installed', reason: null});
		assert.equal(await homebrew, 'installed');
		assert.equal(shown.running, null);
		assert.equal(shown.failure, null);
		assert.equal(deviceInstalls('studio-1').running, 'claude');
		await mac.answer();
		assert.equal(await claude, 'installed');
		assert.equal(deviceInstalls('studio-1').running, null);
	});

	it('marks each end, which a form showing the device checks it again on, and keeps why it failed until the next', async () => {
		const mac = fakeMac();
		const installs = deviceInstalls('mini-2');
		// What the config check of a form showing this device follows.
		const checks: Array<number> = [];
		const stop = reaction(
			() => installs.ended,
			(ended) => checks.push(ended),
		);

		const tmux = installs.install(mac.desktop, 'tmux');
		await mac.fail('No available formula with the name "tmux"');
		assert.equal(await tmux, 'error');
		assert.deepEqual(checks, [1]);
		assert.deepEqual(installs.failure, {
			install: 'tmux',
			outcome: 'error',
			reason: 'No available formula with the name "tmux"',
		});

		// The next install there takes its place at once.
		const homebrew = installs.installHomebrew(mac.desktop, PASSWORD);
		assert.equal(installs.failure, null);
		await mac.answer({outcome: 'failed', reason: 'curl: (6) Could not resolve host'});
		assert.equal(await homebrew, 'failed');
		assert.deepEqual(checks, [1, 2]);
		assert.deepEqual(installs.failure, {
			install: 'homebrew',
			outcome: 'failed',
			reason: 'curl: (6) Could not resolve host',
		});

		const claude = installs.install(mac.desktop, 'claude');
		await mac.answer();
		assert.equal(await claude, 'installed');
		assert.deepEqual(checks, [1, 2, 3]);
		assert.equal(installs.failure, null);
		stop();
	});

	it('never keeps the password, while an install runs or once it ends', async () => {
		const mac = fakeMac();
		const installs = deviceInstalls('mini-3');
		const answers: Array<SoloCrewHomebrewInstall> = [
			{outcome: 'wrong-password', reason: null},
			{outcome: 'failed', reason: 'Failed during: /usr/bin/sudo'},
			{outcome: 'installed', reason: null},
		];
		// Every field of the device's state, as a form reads it.
		const kept = () => JSON.stringify(installs);
		// What MobX shows its spies: each action's arguments.
		const spied: Array<unknown> = [];
		const stopSpying = spy((event) => {
			if (event.type === 'action') spied.push(...event.arguments);
		});
		for (const answer of answers) {
			const install = installs.installHomebrew(mac.desktop, PASSWORD);
			assert.ok(!kept().includes(PASSWORD));
			await mac.answer(answer);
			assert.equal(await install, answer.outcome);
			assert.ok(!kept().includes(PASSWORD));
		}
		stopSpying();
		assert.ok(spied.length > 0);
		assert.ok(!spied.includes(PASSWORD));
		assert.equal(installs.failure, null);
		// The Mac app got it, once for each install.
		assert.deepEqual(
			mac.calls.map(({password}) => password),
			[PASSWORD, PASSWORD, PASSWORD],
		);
	});
});

describe('what an install on a device is for', () => {
	const check = (missing: SoloCrewCheck['missing'], homebrew: boolean, git: boolean): SoloCrewCheck => ({
		missing,
		loggedIn: true,
		subscription: null,
		pluginInstalled: true,
		loginCommand: 'claude',
		homebrew,
		git,
		lmStudio: false,
		providerChannelsBlockedBy: null,
	});

	it('installs git with brew, or with Homebrew’s own install without Homebrew, unless tmux’s line offers that', () => {
		assert.equal(gitInstall(null), null);
		assert.equal(gitInstall(check([], true, true)), null);
		assert.equal(gitInstall(check([], true, false)), 'git');
		assert.equal(gitInstall(check(['tmux'], true, false)), 'git');
		assert.equal(gitInstall(check([], false, false)), 'homebrew');
		assert.equal(gitInstall(check(['tmux'], false, false)), null);
	});

	it('says what an install was for is still missing: git apart from `missing`, and Homebrew’s for tmux or git', () => {
		assert.equal(stillMissing(check([], true, false), 'git'), true);
		assert.equal(stillMissing(check(['tmux'], true, true), 'git'), false);
		assert.equal(stillMissing(check([], false, false), 'homebrew'), true);
		assert.equal(stillMissing(check(['tmux'], false, true), 'homebrew'), true);
		assert.equal(stillMissing(check([], true, true), 'homebrew'), false);
		assert.equal(stillMissing(check(['claude'], true, false), 'claude'), true);
		assert.equal(stillMissing(check([], true, false), 'claude'), false);
	});
});
