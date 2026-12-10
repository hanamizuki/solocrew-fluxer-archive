// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: where sign-in opens on a desktop launch: the development `--fluxer-instance` override, else the
// instance the build was made for (SOLOCREW_INSTANCE_URL, our server in builds from fork/desktop-mac.sh),
// else nowhere, so the user picks one, as upstream.

import {afterEach, describe, expect, it, vi} from 'vitest';

vi.mock('electron', () => ({app: {}, ipcMain: {}}));
// The build defines it; BuildChannel reads it when the module loads, so before the import below.
vi.stubGlobal('__FLUXER_BUILD_CHANNEL__', 'stable');

const {desktopRuntimeInitialInput} = await import('@electron/main/DesktopRuntimeDiscovery');

const argv = process.argv;

afterEach(() => {
	process.argv = argv;
	Reflect.deleteProperty(process, 'defaultApp');
	vi.unstubAllEnvs();
});

describe('desktopRuntimeInitialInput', () => {
	it("opens on the build's instance", () => {
		vi.stubEnv('SOLOCREW_INSTANCE_URL', 'https://chat.example.com/api');
		expect(desktopRuntimeInitialInput()).toBe('https://chat.example.com/api');
	});

	it('lets the development override win', () => {
		vi.stubEnv('SOLOCREW_INSTANCE_URL', 'https://chat.example.com/api');
		process.argv = [...argv, '--fluxer-instance', 'http://localhost:8088/api'];
		Object.defineProperty(process, 'defaultApp', {value: true, configurable: true});
		expect(desktopRuntimeInitialInput()).toBe('http://localhost:8088/api');
	});

	it('names no instance without either', () => {
		vi.stubEnv('SOLOCREW_INSTANCE_URL', '');
		expect(desktopRuntimeInitialInput()).toBeNull();
	});
});
