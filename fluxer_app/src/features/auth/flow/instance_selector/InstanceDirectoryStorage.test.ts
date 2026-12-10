// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the sign-in instance picker suggests the server our build opens on (SOLOCREW_INSTANCE_URL from
// fork/desktop-mac.sh) and never Fluxer's hosted instance. Env holds values only the app's build defines, so it
// is mocked: run with `pnpm exec tsx --test --experimental-test-module-mocks <this file>`.

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mock, test} from 'node:test';
import type {InstanceInfo} from '@app/features/auth/flow/instance_selector/InstanceDirectoryStorage';

mock.module('@app/features/platform/types/Env', {
	exports: {
		IS_DEV: false,
		MODE: 'production',
		SOLOCREW_INSTANCE_URL: 'https://chat.example.com/api',
		SOLOCREW_BUILD_COMMIT: null,
	},
});

const {isOfficialInstanceInfo, resolveLocalDevelopmentInstance, shouldSaveKnownInstance} = await import(
	'@app/features/auth/flow/instance_selector/InstanceDirectoryStorage'
);

function recent(domain: string, instanceKey = `https://${domain}/api`): InstanceInfo {
	return {instanceKey, domain, name: 'Recent', lastUsed: 1};
}

test("the picker suggests the server the build opens on, keyed as its snapshot so it shows that server's name", () => {
	assert.deepEqual(resolveLocalDevelopmentInstance([recent('other.example')]), {
		instanceKey: 'https://chat.example.com/api',
		domain: 'chat.example.com/api',
		name: null,
		lastUsed: 0,
	});
});

test('a recent row for that server suggests it instead, once', () => {
	assert.equal(resolveLocalDevelopmentInstance([recent('chat.example.com')]), null);
	// Recorded under its web app's host, which may differ from the API's.
	assert.equal(resolveLocalDevelopmentInstance([recent('web.example.com', 'https://chat.example.com/api')]), null);
});

test('a development build still suggests its local instance', () => {
	Reflect.set(globalThis, 'window', {electron: {localDevelopmentInstanceUrl: 'http://localhost:8088'}});
	try {
		assert.deepEqual(resolveLocalDevelopmentInstance([]), {
			instanceKey: 'local-development',
			domain: 'http://localhost:8088',
			name: 'localhost:8088',
			lastUsed: 0,
		});
	} finally {
		Reflect.deleteProperty(globalThis, 'window');
	}
});

// The row itself is React with Lingui macros, which only the app's build compiles, so its switch is read as
// text: this fails if an upstream merge turns the official row back on.
test("Fluxer's hosted instance is never offered, though it can still be typed", () => {
	const rows = readFileSync(new URL('./InstancePickerRows.tsx', import.meta.url), 'utf8');
	assert.match(rows, /^const OFFERS_OFFICIAL_INSTANCE = false;$/m);
	// Typing it doesn't make it a recent row, and the picker leaves out any recent row of it.
	assert.equal(shouldSaveKnownInstance('fluxer.com'), false);
	assert.equal(isOfficialInstanceInfo(recent('fluxer.com')), true);
});
