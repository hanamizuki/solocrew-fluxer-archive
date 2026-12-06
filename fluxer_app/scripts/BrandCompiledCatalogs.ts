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
const CREW_REVIEW_LOCALES = ['en-US', 'en-GB', 'zh-TW', 'zh-CN'];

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
const crewTerms = JSON.parse(fs.readFileSync(path.join(scriptDir, 'CrewTerms.json'), 'utf8')) as Record<
	string,
	Record<string, string>
>;
const crewPatterns = Object.fromEntries(
	Object.entries(crewTerms).map(([locale, terms]) => {
		const alternatives = Object.keys(terms)
			.sort((a, b) => b.length - a.length)
			.map((word) => {
				const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				return word.includes(' ') ? `(?<![\\p{L}\\p{M}])${escaped}` : escaped;
			});
		return [locale, new RegExp(alternatives.join('|'), 'giu')] as const;
	}),
);

function matchCase(original: string, replacement: string): string {
	if (original === original.toUpperCase()) return replacement.toUpperCase();
	if (original.charAt(0) === original.charAt(0).toUpperCase()) {
		return `${replacement.charAt(0).toUpperCase()}${replacement.slice(1)}`;
	}
	return replacement;
}

function localizeCrewTerms(text: string, locale: string): string {
	const language = Object.hasOwn(crewTerms, locale) ? locale : (locale.split('-')[0] ?? locale);
	const pattern = crewPatterns[language];
	const terms = crewTerms[language];
	if (!pattern || !terms) return text;
	return text.replace(pattern, (original) => matchCase(original, terms[original.toLowerCase()] ?? original));
}

function renameCrew(text: string, locale: string): string {
	if (locale === 'zh-TW' || locale === 'zh-CN') {
		return text.replace(
			/(?:社群|社区)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))/g,
			locale === 'zh-TW' ? '團隊' : '团队',
		);
	}
	return text.replace(/\bcommunit(y|ies)\b(?![ -](?:guidelines|team)\b)/gi, (term: string, ending: string) => {
		const crew = ending.toLowerCase() === 'ies' ? 'crews' : 'crew';
		return matchCase(term, crew);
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

function renameCrewMessage(message: unknown, locale: string, source: string): unknown {
	if (CREW_REVIEW_LOCALES.includes(locale)) return renameText(message, (text) => renameCrew(text, locale));
	if (!source.includes('community guidelines</0>')) {
		return renameText(message, (text) => localizeCrewTerms(text, locale));
	}

	// The linked policy keeps its title even when the surrounding sentence calls the space a crew.
	let insideGuidelines = false;
	return renameText(message, (text) =>
		text
			.split(/(<\/?0>)/g)
			.map((part) => {
				if (part === '<0>') insideGuidelines = true;
				if (part === '</0>') insideGuidelines = false;
				return insideGuidelines ? part : localizeCrewTerms(part, locale);
			})
			.join(''),
	);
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
const pendingCrew = new Map<string, string>();
for (const locale of CREW_REVIEW_LOCALES) {
	const {messages} = await load(locale);
	for (const [id, message] of Object.entries(messages)) {
		const original = sourceText(message);
		const renamed = sourceText(renameText(message, (text) => renameCrew(text, locale)));
		if (renamed !== original) pendingCrew.set(id, sourceText(source[id] ?? message));
	}
}
// Some translations explicitly name the space where the source only inserts its name.
for (const id of Object.keys(crewMessages)) {
	if (Object.hasOwn(source, id)) pendingCrew.set(id, sourceText(source[id]));
}
const unreviewedCrew = [...pendingCrew].filter(([id, message]) => crewMessages[id] !== message);
const staleCrew = Object.keys(crewMessages).filter((id) => !pendingCrew.has(id));
if (unreviewedCrew.length || staleCrew.length) {
	console.error(`Review changes to crew terminology in ${path.basename(crewFile)}`);
	if (unreviewedCrew.length)
		console.error('New messages:', JSON.stringify(Object.fromEntries(unreviewedCrew), null, 2));
	if (staleCrew.length) console.error('Removed messages:', staleCrew.join(', '));
	process.exit(1);
}

const createAndJoinIds = Object.entries(crewMessages)
	.filter(([, text]) => text === 'Create a community' || text === 'Join a community')
	.map(([id]) => id);
assert.equal(createAndJoinIds.length, 2);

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
		const reviewedSource = crewMessages[id];
		if (typeof reviewedSource === 'string') {
			const messageLocale = JSON.stringify(message) === JSON.stringify(source[id]) ? SOURCE_LOCALE : locale;
			next = renameCrewMessage(brandedName, messageLocale, reviewedSource);
		}
		assert.deepEqual(argumentNames(next), argumentNames(message), `${locale} ${id}: arguments changed`);
		if (locale === SOURCE_LOCALE && !kept.has(id)) {
			assert.ok(!plainText(next).includes(UPSTREAM_NAME), `${id} still names ${UPSTREAM_NAME}`);
		}
		if (JSON.stringify(brandedName) !== JSON.stringify(message)) renamedCount++;
		branded[id] = next;
	}
	if (locale !== 'tok') {
		for (const id of createAndJoinIds) {
			assert.notEqual(sourceText(branded[id]), sourceText(messages[id]), `${locale}: ${crewMessages[id]}`);
		}
	}
	if (locale === 'fr') {
		assert.ok(
			Object.values(branded).some((message) => {
				const text = sourceText(message);
				return text.includes('En créant une équipe') && text.includes('règles de la communauté');
			}),
		);
	}
	if (locale === SOURCE_LOCALE) {
		assert.ok(Object.values(branded).some((message) => sourceText(message) === 'Create a crew'));
	}
	if (locale === 'zh-TW') {
		assert.ok(Object.values(branded).some((message) => sourceText(message) === '建立團隊'));
		assert.ok(
			Object.values(branded).some((message) => {
				const text = sourceText(message);
				return text.includes('建立團隊即表示') && text.includes('社群規範');
			}),
		);
	}
	fs.writeFileSync(
		file,
		`/*eslint-disable*/export const messages=JSON.parse(${JSON.stringify(JSON.stringify(branded))});`,
	);
}
console.log(`Named ${PRODUCT_NAME} in ${renamedCount} compiled messages; kept ${UPSTREAM_NAME} in ${kept.size}.`);
