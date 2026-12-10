// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the client information at the foot of settings, and the text it copies, name the commit our desktop
// build comes from (fork/desktop-mac.sh). ClientInfo loads the app's i18n, build config and debug hooks, which
// only the app's build can, so they are mocked: run with
// `pnpm exec tsx --test --experimental-test-module-mocks <this file>`.

import assert from 'node:assert/strict';
import {mock, test} from 'node:test';

mock.module('@app/app/I18n', {exports: {default: {locale: 'en-US'}}});
mock.module('@app/features/app/config/Config', {
	exports: {default: {BUILD_VERSION: '2026.1128.359', RELEASE_CHANNEL: 'stable'}},
});
mock.module('@app/features/platform/types/Env', {
	exports: {IS_DEV: false, MODE: 'production', SOLOCREW_INSTANCE_URL: null, SOLOCREW_BUILD_COMMIT: 'abc1234'},
});
mock.module('@app/features/i18n/utils/TranslationDomGuard', {
	exports: {getTranslationDomGuardStats: () => ({insertBefore: 0, removeChild: 0, lastPath: null})},
});
mock.module('@app/features/platform/utils/AppLogger', {exports: {Logger: class {}}});
mock.module('@app/features/platform/utils/FluxerDebugGlobal', {exports: {getFluxerDebugObject: () => null}});
mock.module('@app/features/ui/utils/NativeUtils', {exports: {getElectronAPI: () => null, isDesktop: () => true}});

const {formatClientBuildInfo, formatDesktopVersion} = await import('@app/features/platform/utils/ClientInfo');

test('the desktop build is named with its commit, in the footer and in the text it copies', () => {
	// The footer's "Stable Desktop {version}" line takes this version.
	assert.equal(formatDesktopVersion('2026.1128.359'), '2026.1128.359 (abc1234)');
	assert.equal(
		formatClientBuildInfo({
			desktopVersion: '2026.1128.359',
			desktopChannel: 'stable',
			osName: 'macOS',
			osVersion: '26.1',
			desktopArch: 'arm64',
			browserName: 'Electron',
			desktopElectronVersion: '44.10.0',
		}),
		'Stable Desktop 2026.1128.359 (abc1234), Web 2026.1128.359, macOS 26.1 (arm64), Electron 44.10.0, Locale en-US',
	);
});
