// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: upstream writes "Fluxer" into some messages instead of the product name. This runs
// after `lingui compile` and puts PRODUCT_NAME there in every compiled catalog, so the .po
// catalogs stay exactly as upstream ships them. BrandCompiledCatalogs.reviewed.json decides,
// message by message, which ones keep the name. When an upstream sync adds, rewords or drops
// a message that names Fluxer, the build stops and lists it until the file is updated.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PRODUCT_NAME} from '@app/features/app/config/ProductConstants';

type Catalog = Record<string, unknown>;

interface ReviewedMessages {
	readonly keep: Record<string, string>;
	readonly rename: Record<string, string>;
}

const UPSTREAM_NAME = 'Fluxer';
const SOURCE_LOCALE = 'en-US';
const CREW_LOCALES = ['en-US', 'en-GB', 'zh-TW', 'zh-CN'];
const CREW_WORDS: Record<string, string> = {'en-US': 'crew', 'en-GB': 'crew', 'zh-TW': '團隊', 'zh-CN': '团队'};
// Upstream's English calls crews servers in these messages, where its translations say community.
const ENGLISH_SERVER_MESSAGES = ['4bBUYv'];

// Only a suggestion for a message nobody has reviewed yet. A message about Fluxer the company or
// something it runs keeps the name, because renaming it would misstate who provides it.
const KEEP_HINTS = [
	'Fluxer Sans',
	'Fluxer Labs',
	'Fluxer Platform AB',
	'Fluxer Team',
	'Fluxer release',
	'Fluxer profile',
	'Fluxer app for',
	'Fluxer apps for',
	'Fluxer mobile apps',
	'in the Fluxer app',
	'official Fluxer',
	'with Fluxer',
	'friends on Fluxer',
];

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const localesDir = path.resolve(scriptDir, '../src/features/i18n/locales');
const reviewedFile = path.join(scriptDir, 'BrandCompiledCatalogs.reviewed.json');
const crewFile = path.join(scriptDir, 'CrewTerminology.reviewed.json');

function renameCrew(text: string, locale: string): string {
	if (locale === 'zh-TW' || locale === 'zh-CN') {
		return text.replace(
			/(?:社群|社区|社區)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))|伺服器(?=側邊欄|成員)|服务器(?=边栏)/g,
			locale === 'zh-TW' ? '團隊' : '团队',
		);
	}
	return text.replace(/\bcommunit(y|ies)\b(?![ -](?:guidelines|team)\b)/gi, (term: string, ending: string) => {
		const crew = ending.toLowerCase() === 'ies' ? 'crews' : 'crew';
		if (term === term.toUpperCase()) return crew.toUpperCase();
		return term[0] === 'C' ? `C${crew.slice(1)}` : crew;
	});
}

// Compiled messages are a string or a list of text and argument tokens. An argument is
// [name, format?, options?]; plural and select options hold nested messages. Only text changes.
function renameText(message: unknown, rename: (text: string) => string): unknown {
	if (typeof message === 'string') return rename(message);
	if (!Array.isArray(message)) return message;
	return message.map((token) => (Array.isArray(token) ? renameArgument(token, rename) : renameText(token, rename)));
}

function renameArgument(argument: ReadonlyArray<unknown>, rename: (text: string) => string): unknown {
	const [name, format, options, ...rest] = argument;
	if (options === null || typeof options !== 'object' || Array.isArray(options)) return argument;
	return [
		name,
		format,
		Object.fromEntries(Object.entries(options).map(([key, value]) => [key, renameText(value, rename)])),
		...rest,
	];
}

// The crew rewrite of one message, shared by the review scan and the output.
function rewriteCrew(message: unknown, id: string, locale: string): unknown {
	const renamed = renameText(message, (text) => renameCrew(text, locale));
	return locale.startsWith('en-') && ENGLISH_SERVER_MESSAGES.includes(id)
		? renameText(renamed, (text) => text.replace(/\bservers\b/g, 'crews'))
		: renamed;
}

function nestedMessages(argument: ReadonlyArray<unknown>): Array<unknown> {
	const options = argument[2];
	return options !== null && typeof options === 'object' && !Array.isArray(options) ? Object.values(options) : [];
}

function plainText(message: unknown): string {
	if (typeof message === 'string') return message;
	if (!Array.isArray(message)) return '';
	return message
		.map((token) => (Array.isArray(token) ? nestedMessages(token).map(plainText).join(' ') : plainText(token)))
		.join('');
}

// The message as a reviewer reads it, with its arguments written back as {name}.
function sourceText(message: unknown): string {
	if (typeof message === 'string') return message;
	if (!Array.isArray(message)) return '';
	return message
		.map((token) => {
			if (!Array.isArray(token)) return sourceText(token);
			const [name, format, options] = token;
			if (format === undefined) return `{${name}}`;
			const branches = Object.entries(options !== null && typeof options === 'object' ? options : {})
				.map(([key, value]) => ` ${key} {${sourceText(value)}}`)
				.join('');
			return `{${name}, ${format},${branches}}`;
		})
		.join('');
}

function argumentNames(message: unknown): Array<string> {
	if (!Array.isArray(message)) return [];
	return message.flatMap((token) =>
		Array.isArray(token) ? [String(token[0]), ...nestedMessages(token).flatMap(argumentNames)] : [],
	);
}

async function load(locale: string): Promise<{file: string; messages: Catalog}> {
	const file = path.join(localesDir, locale, 'messages.mjs');
	const module = (await import(pathToFileURL(file).href)) as {messages: Catalog};
	return {file, messages: module.messages};
}

const source = (await load(SOURCE_LOCALE)).messages;
const reviewed = JSON.parse(fs.readFileSync(reviewedFile, 'utf8')) as ReviewedMessages;
const naming = Object.keys(source).filter((id) => plainText(source[id]).includes(UPSTREAM_NAME));
const unreviewed = naming.filter((id) => !(id in reviewed.keep) && !(id in reviewed.rename));
const gone = [...Object.keys(reviewed.keep), ...Object.keys(reviewed.rename)].filter((id) => !naming.includes(id));
if (unreviewed.length > 0 || gone.length > 0) {
	const entry = (treatment: string, id: string, text: string) =>
		`  ${treatment.padEnd(6)} ${JSON.stringify(id)}: ${JSON.stringify(text)}`;
	const suggestion = (id: string) =>
		KEEP_HINTS.some((hint) => plainText(source[id]).includes(hint)) ? 'keep' : 'rename';
	console.error(
		[
			`The en-US messages that name ${UPSTREAM_NAME} changed since ${path.basename(reviewedFile)} was last reviewed.`,
			...(unreviewed.length > 0
				? [
						'Added or reworded upstream, with the treatment the hints suggest:',
						...unreviewed.map((id) => entry(suggestion(id), id, sourceText(source[id]))),
					]
				: []),
			...(gone.length > 0
				? [
						'Reviewed before, now gone from the catalog:',
						...gone.map((id) =>
							id in reviewed.keep ? entry('keep', id, reviewed.keep[id]) : entry('rename', id, reviewed.rename[id]),
						),
					]
				: []),
			`Decide each one in ${path.relative(process.cwd(), reviewedFile)}: put it under "keep" or "rename", and delete the ones that are gone.`,
		].join('\n'),
	);
	process.exit(1);
}

const crewMessages = JSON.parse(fs.readFileSync(crewFile, 'utf8')) as Record<string, string>;
for (const id of ENGLISH_SERVER_MESSAGES)
	assert.ok(Object.hasOwn(crewMessages, id), `${id} is no longer reviewed; update ENGLISH_SERVER_MESSAGES`);
const pendingCrew = new Map<string, string>();
for (const locale of CREW_LOCALES) {
	const {messages} = await load(locale);
	for (const [id, message] of Object.entries(messages)) {
		const original = sourceText(message);
		const renamed = sourceText(rewriteCrew(message, id, locale));
		if (renamed !== original) pendingCrew.set(id, sourceText(source[id] ?? message));
	}
}
const guidelinesIds = Object.keys(crewMessages).filter((id) =>
	crewMessages[id]?.toLowerCase().includes('community guidelines</0>'),
);
assert.ok(guidelinesIds.length > 0, 'no reviewed message links the community guidelines');
const unreviewedCrew = [...pendingCrew].filter(([id, message]) => crewMessages[id] !== message);
const staleCrew = Object.keys(crewMessages).filter((id) => !pendingCrew.has(id));
if (unreviewedCrew.length || staleCrew.length) {
	console.error(`Review changes to crew terminology in ${path.basename(crewFile)}`);
	if (unreviewedCrew.length)
		console.error('New messages:', JSON.stringify(Object.fromEntries(unreviewedCrew), null, 2));
	if (staleCrew.length) console.error('Removed messages:', staleCrew.join(', '));
	process.exit(1);
}

const kept = new Set(Object.keys(reviewed.keep));
let renamedCount = 0;
for (const locale of fs.readdirSync(localesDir).sort()) {
	const {file, messages} = await load(locale);
	const branded: Record<string, unknown> = {};
	for (const [id, message] of Object.entries(messages)) {
		const brandedName = kept.has(id)
			? message
			: renameText(message, (text) => text.replaceAll(UPSTREAM_NAME, PRODUCT_NAME));
		let next = brandedName;
		// Only English and Chinese say crew for now; other languages keep upstream's wording.
		// A message Chinese hasn't translated yet shows the English source, so it takes the English rule.
		if (Object.hasOwn(crewMessages, id) && CREW_LOCALES.includes(locale)) {
			const ruleLocale = JSON.stringify(message) === JSON.stringify(source[id]) ? SOURCE_LOCALE : locale;
			next = rewriteCrew(brandedName, id, ruleLocale);
		}
		assert.deepEqual(argumentNames(next), argumentNames(message), `${locale} ${id}: arguments changed`);
		if (locale === SOURCE_LOCALE && !kept.has(id)) {
			assert.ok(!plainText(next).includes(UPSTREAM_NAME), `${id} still names ${UPSTREAM_NAME}`);
		}
		if (JSON.stringify(brandedName) !== JSON.stringify(message)) renamedCount++;
		branded[id] = next;
	}
	if (locale === SOURCE_LOCALE) {
		assert.ok(Object.values(branded).some((message) => sourceText(message) === 'Create a crew'));
	}
	if (locale === 'zh-TW') {
		assert.ok(Object.values(branded).some((message) => sourceText(message) === '建立團隊'));
	}
	// The linked Community Guidelines keep their title while the sentence around them says crew,
	// in English when the message isn't translated yet.
	if (CREW_LOCALES.includes(locale)) {
		for (const id of guidelinesIds) {
			const untranslated = JSON.stringify(messages[id]) === JSON.stringify(source[id]);
			const crewWord = CREW_WORDS[untranslated ? SOURCE_LOCALE : locale];
			const [before = '', title = '', after = ''] = sourceText(branded[id]).split(/<\/?0>/);
			assert.ok(
				`${before}${after}`.toLowerCase().includes(crewWord),
				`${locale} ${id}: the sentence doesn't say ${crewWord}`,
			);
			assert.ok(!title.toLowerCase().includes(crewWord), `${locale} ${id}: the guidelines title changed`);
		}
	}
	fs.writeFileSync(
		file,
		`/*eslint-disable*/export const messages=JSON.parse(${JSON.stringify(JSON.stringify(branded))});`,
	);
}
console.log(`Named ${PRODUCT_NAME} in ${renamedCount} compiled messages; kept ${UPSTREAM_NAME} in ${kept.size}.`);
