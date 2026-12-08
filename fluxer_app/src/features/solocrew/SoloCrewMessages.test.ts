// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's strings go into the en-US and zh-TW catalogs by hand (`lingui extract` would reorder
// upstream's entries), and an entry whose msgid drifts from the source makes zh-TW fall back to English
// without any build step noticing. So every message in SoloCrewMessages.ts, with its context, must be in
// both catalogs: as itself in en-US, translated in zh-TW. `msg` only works compiled, so the file is read
// as text.

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** A catalog's translations by context and msgid; Lingui writes each of those fields on one line. */
function catalog(locale: string): Map<string, string> {
	const translations = new Map<string, string>();
	const po = read(`../i18n/locales/${locale}/messages.po`);
	for (const [, context, id, translation] of po.matchAll(/^(?:msgctxt (".*")\n)?msgid (".*")\nmsgstr (".*")$/gm)) {
		translations.set(
			`${context === undefined ? '' : JSON.parse(context)}\u0004${JSON.parse(id)}`,
			JSON.parse(translation),
		);
	}
	return translations;
}

test('every SoloCrew settings message is in both catalogs, translated in zh-TW', () => {
	// One chunk per msg({…}): a message that isn't one single-quoted literal fails here rather than being skipped.
	const messages = read('./SoloCrewMessages.ts')
		.split('msg({')
		.slice(1)
		.map((chunk) => {
			const message = /message:\s*'([^']*)'/.exec(chunk)?.[1];
			assert.ok(message !== undefined, `no single-quoted message in msg({${chunk.slice(0, 80)}`);
			return {key: `${/context:\s*'([^']*)'/.exec(chunk)?.[1] ?? ''}\u0004${message}`, message};
		});
	assert.ok(messages.length > 0);
	const english = catalog('en-US');
	const chinese = catalog('zh-TW');
	assert.deepStrictEqual(
		messages.filter(({key, message}) => english.get(key) !== message).map(({message}) => message),
		[],
	);
	assert.deepStrictEqual(
		messages.filter(({key}) => !chinese.get(key)).map(({message}) => message),
		[],
	);
});
