// SPDX-License-Identifier: AGPL-3.0-or-later

import {createTestAccount} from '@app/api/auth/tests/AuthTestUtils';
import {
	createOAuth2Application,
	createUniqueApplicationName,
	getOAuth2Application,
} from '@app/api/oauth/tests/OAuth2TestUtils';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {HTTP_STATUS} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import type {ApplicationResponse} from '@fluxer/schema/src/domains/oauth/OAuthSchemas';
import {beforeEach, describe, expect, test} from 'vitest';

describe('OAuth2 Application Update', () => {
	let harness: ApiTestHarness;
	beforeEach(async () => {
		harness = await createApiTestHarness();
	});
	test('enforces access control', async () => {
		const owner = await createTestAccount(harness);
		const otherUser = await createTestAccount(harness);
		const createResult = await createOAuth2Application(harness, owner.token, {
			name: createUniqueApplicationName(),
		});
		await createBuilder(harness, otherUser.token)
			.patch(`/oauth2/applications/${createResult.application.id}`)
			.body({name: createUniqueApplicationName()})
			.expect(HTTP_STATUS.FORBIDDEN)
			.execute();
	});
	test('ignores a username, which only the bot profile changes', async () => {
		const owner = await createTestAccount(harness);
		const created = await createOAuth2Application(harness, owner.token, {name: createUniqueApplicationName()});
		const username = created.application.bot?.username;
		expect(username).toBeTruthy();
		const name = createUniqueApplicationName('Renamed');
		// One the username rules refuse, so the update can't have read it as a username either.
		const updated = await createBuilder<ApplicationResponse>(harness, owner.token)
			.patch(`/oauth2/applications/${created.application.id}`)
			.body({name, username: 'everyone'})
			.expect(HTTP_STATUS.OK)
			.execute();
		expect(updated.name).toBe(name);
		expect(updated.bot?.username).toBe(username);
		expect((await getOAuth2Application(harness, owner.token, created.application.id)).bot?.username).toBe(username);
	});
});
