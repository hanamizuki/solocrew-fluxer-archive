// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew calls a guild a crew in English and Chinese, and the server copy says so in the
// catalogs themselves. An upstream sync that adds or rewords a message about a community fails
// here instead of reaching people.

import {CONTENT_I18N_LOCALE_MESSAGES} from '@app/api/content_i18n/ContentI18nLocales';
import {CONTENT_I18N_MESSAGES} from '@app/api/content_i18n/ContentI18nMessages';
import {ERROR_I18N_LOCALE_MESSAGES} from '@fluxer/errors/src/i18n/ErrorI18nLocales';
import {ERROR_I18N_MESSAGES} from '@fluxer/errors/src/i18n/ErrorI18nMessages';
import {parse, type Token} from '@messageformat/parser';
import {EMAIL_I18N_LOCALE_MESSAGES} from '@pkgs/email/src/email_i18n/EmailI18nLocales';
import {EMAIL_I18N_MESSAGES} from '@pkgs/email/src/email_i18n/EmailI18nMessages';
import {describe, expect, it} from 'vitest';

// The Community Guidelines and the Community Team keep their names. Chinese also says server for
// the crew list and its members.
const ENGLISH = /\bcommunit(?:y|ies)\b(?![ -](?:guidelines|team)\b)/i;
const CHINESE =
	/(?:社群|社区|社區)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))|伺服器(?=側邊欄|成員)|服务器(?=边栏)/;

const CATALOGS: Array<[name: string, source: object, locales: Record<'en-GB' | 'zh-TW' | 'zh-CN', object>]> = [
	['errors', ERROR_I18N_MESSAGES, ERROR_I18N_LOCALE_MESSAGES],
	['content', CONTENT_I18N_MESSAGES, CONTENT_I18N_LOCALE_MESSAGES],
	['email', EMAIL_I18N_MESSAGES, EMAIL_I18N_LOCALE_MESSAGES],
];

// The words people read. Argument names such as {communityName} and select keys such as
// `community {…}` are code.
function words(tokens: ReadonlyArray<Token>): string {
	return tokens
		.map((token) => {
			if (token.type === 'content') return token.value;
			if (token.type === 'select' || token.type === 'plural' || token.type === 'selectordinal') {
				return token.cases.map((selectCase) => words(selectCase.tokens)).join(' ');
			}
			return ' ';
		})
		.join('');
}

// Email templates are objects of fields; the other catalogs map keys to strings.
function templates(value: unknown): Array<string> {
	if (typeof value === 'string') return [value];
	return value !== null && typeof value === 'object' ? Object.values(value).flatMap(templates) : [];
}

function mentions(catalog: object, term: RegExp): Array<string> {
	return Object.entries(catalog)
		.filter(([, value]) => templates(value).some((template) => term.test(words(parse(template)))))
		.map(([key]) => key);
}

describe('crew terminology in server copy', () => {
	for (const [name, source, locales] of CATALOGS) {
		it(`says crew in the English and Chinese ${name} messages`, () => {
			expect(mentions(source, ENGLISH)).toEqual([]);
			expect(mentions(locales['en-GB'], ENGLISH)).toEqual([]);
			expect(mentions(locales['zh-TW'], CHINESE)).toEqual([]);
			expect(mentions(locales['zh-CN'], CHINESE)).toEqual([]);
		});
	}
});
