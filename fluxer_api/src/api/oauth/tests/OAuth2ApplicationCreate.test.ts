// SPDX-License-Identifier: AGPL-3.0-or-later

import {createTestAccount, createUniqueUsername} from '@app/api/auth/tests/AuthTestUtils';
import {profileSubstringBlocklistCache} from '@app/api/middleware/ProfileSubstringBlocklistCache';
import {
	createOAuth2Application,
	createUniqueApplicationName,
	listOAuth2Applications,
} from '@app/api/oauth/tests/OAuth2TestUtils';
import {type ApiTestHarness, createApiTestHarness} from '@app/api/test/ApiTestHarness';
import {CAPTCHA_TEST_HEADER, useCheapCaptcha} from '@app/api/test/CaptchaTestUtils';
import {HTTP_STATUS} from '@app/api/test/TestConstants';
import {createBuilder} from '@app/api/test/TestRequestBuilder';
import {deriveUsernameFromDisplayName} from '@app/api/utils/UsernameSuggestionUtils';
import {APIErrorCodes} from '@fluxer/constants/src/ApiErrorCodes';
import type {ApplicationResponse} from '@fluxer/schema/src/domains/oauth/OAuthSchemas';
import {afterEach, beforeEach, describe, expect, test} from 'vitest';

interface ValidationErrorResponse {
	errors?: Array<{
		path: string;
		code: string;
		message: string;
	}>;
}

describe('OAuth2 Application Create', () => {
	let harness: ApiTestHarness;
	beforeEach(async () => {
		harness = await createApiTestHarness();
	});
	afterEach(async () => {
		profileSubstringBlocklistCache.remove('username', 'blockedslug');
		await harness?.shutdown();
	});
	test('requires captcha when creating a bot application', async () => {
		const account = await createTestAccount(harness);
		await useCheapCaptcha();
		await createBuilder(harness, account.token)
			.post('/oauth2/applications')
			.header(CAPTCHA_TEST_HEADER, 'true')
			.body({name: createUniqueApplicationName()})
			.expect(HTTP_STATUS.BAD_REQUEST, APIErrorCodes.CAPTCHA_REQUIRED)
			.execute();
	});
	test('rejects non-localhost http redirect URI hostnames', async () => {
		const account = await createTestAccount(harness);
		const json = await createBuilder<ValidationErrorResponse>(harness, account.token)
			.post('/oauth2/applications')
			.body({
				name: createUniqueApplicationName(),
				redirect_uris: ['http://example.com/callback'],
			})
			.expect(HTTP_STATUS.BAD_REQUEST)
			.execute();
		expect(json.errors?.some((error) => error.path === 'redirect_uris.0')).toBe(true);
	});
	test('makes the bot with the username given, even when the name would make a blocked one', async () => {
		const account = await createTestAccount(harness);
		profileSubstringBlocklistCache.add('username', 'blockedslug');
		// Without a username, the one made from this name is blocked.
		await createBuilder(harness, account.token)
			.post('/oauth2/applications')
			.body({name: 'blockedslug helper'})
			.expect(HTTP_STATUS.FORBIDDEN, APIErrorCodes.CONTENT_BLOCKED)
			.execute();
		const username = createUniqueUsername('Helper');
		const json = await createBuilder<ApplicationResponse>(harness, account.token)
			.post('/oauth2/applications')
			.body({name: 'blockedslug helper', username})
			.expect(HTTP_STATUS.OK)
			.execute();
		expect(json.bot?.username).toBe(username);
	});
	test('refuses a username given that is blocked', async () => {
		const account = await createTestAccount(harness);
		profileSubstringBlocklistCache.add('username', 'blockedslug');
		await createBuilder(harness, account.token)
			.post('/oauth2/applications')
			.body({name: 'Scout', username: 'myblockedslugbot'})
			.expect(HTTP_STATUS.FORBIDDEN, APIErrorCodes.CONTENT_BLOCKED)
			.execute();
		expect(await listOAuth2Applications(harness, account.token)).toEqual([]);
	});
	test('refuses a username given with no discriminator left, without making the bot another', async () => {
		const account = await createTestAccount(harness);
		const username = createUniqueUsername('Taken');
		// Every discriminator of the username claimed, as DiscriminatorService counts them.
		const claimed = Array.from({length: 9999}, (_, index) => String(index + 1));
		await harness.kvProvider.sadd(`discrim-claimed:${username.toLowerCase()}`, ...claimed);
		await createBuilder(harness, account.token)
			.post('/oauth2/applications')
			.body({name: 'Scout', username})
			.expect(HTTP_STATUS.BAD_REQUEST, APIErrorCodes.USERNAME_NOT_AVAILABLE)
			.execute();
		expect(await listOAuth2Applications(harness, account.token)).toEqual([]);
	});
	test('makes the username from the name when none is given', async () => {
		const account = await createTestAccount(harness);
		const name = createUniqueApplicationName('Dungeon Keeper');
		const {application} = await createOAuth2Application(harness, account.token, {name});
		expect(application.bot?.username).toBe(deriveUsernameFromDisplayName(name));
	});
});
