// SPDX-License-Identifier: AGPL-3.0-or-later

import {readFileSync} from 'node:fs';
import path from 'node:path';
import {spriteEnvText} from '@electron/main/SoloCrewHome';
import {
	BOT_TOKEN_MARKER,
	FLUXER_ENDPOINT_MARKER,
	PERMISSION_TEXT_MARKER,
	patchDiscordPluginSource,
	THREAD_METADATA_MARKER,
} from '@electron/main/SoloCrewPluginPatch';
import {transformSync} from 'esbuild';
import {describe, expect, it} from 'vitest';

const VANILLA = readFileSync(path.join(__dirname, '__fixtures__', 'discord-plugin-server.ts.txt'), 'utf8');
const ENV_LOOP = '    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]';
// The plugin's own token line, which every patch leaves as it is.
const TOKEN_LINE = 'const TOKEN = process.env.DISCORD_BOT_TOKEN';
const TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcDE.fake_token-for-tests_only';
const OTHER_TOKEN = 'OTg3NjU0MzIxMDk4NzY1NDMy.GxyzAB.another_bot-sharing-the-copy';
const API_URL = 'https://chat.example.com/api/v10';
// biome-ignore lint/suspicious/noTemplateCurlyInString: plugin source, not a template
const PERMISSION_LINE = '    const text = `🔐 Permission: ${tool_name}`';
// The inbound message's meta as the plugin has it, and with the thread fields.
const MESSAGE_META = '        chat_id,\n        message_id: msg.id,';
const THREAD_FIELDS = `        chat_id, /*thread-metadata*/
        is_thread: String(msg.channel.isThread()),
        ...(msg.channel.isThread() ? { thread_name: msg.channel.name ?? '', parent_channel_id: msg.channel.parentId ?? '' } : {}),
        message_id: msg.id,`;

function count(source: string, needle: string): number {
	return source.split(needle).length - 1;
}

function patched(source: string): string {
	const result = patchDiscordPluginSource(source);
	if (result.status !== 'patched') throw new Error(`expected a patch, got ${result.status}`);
	return result.source;
}

/** `source` without the token edit's line: what a SoloCrew before the token's name left. */
function withoutTokenEdit(source: string): string {
	return source.replace(/^.*\/\*solocrew-bot-token\*\/\n/m, '');
}

/** Our full patch without the token edit and the permission text: what the older private script leaves. */
function endpointOnly(): string {
	return withoutTokenEdit(patched(VANILLA)).replace(
		/ {4}const text = fluxerEndpoint [^\n]*\n[^\n]*\n[^\n]*`🔐 Permission: \$\{tool_name\}`/,
		PERMISSION_LINE,
	);
}

/**
 * Runs only the plugin's lines from its .env file's name through its token line, with `env` as the
 * state folder's .env and `environment` as what the session sets itself, and returns the token the
 * plugin would log in with.
 */
function tokenFrom(source: string, env: string, environment: Record<string, string> = {}): unknown {
	const start = source.indexOf("const ENV_FILE = join(STATE_DIR, '.env')");
	const end = source.indexOf(TOKEN_LINE);
	if (start === -1 || end < start) throw new Error('no .env loading before the token line');
	const {code} = transformSync(source.slice(start, end + TOKEN_LINE.length), {loader: 'ts'});
	const run = new Function('process', 'join', 'STATE_DIR', 'readFileSync', 'chmodSync', `${code}\nreturn TOKEN`);
	return run(
		{env: {...environment}},
		path.join,
		'/state',
		() => env,
		() => undefined,
	);
}

/** Evaluates the permission message the patched plugin builds. */
function permissionMessage(source: string, endpoint: unknown, input: string): string {
	const expression = /const text = (fluxerEndpoint[\s\S]*?`🔐 Permission: \$\{tool_name\}`)\n/.exec(source)?.[1];
	if (expression === undefined) throw new Error('no permission text in the source');
	const build = new Function(
		'fluxerEndpoint',
		'tool_name',
		'description',
		'input_preview',
		'request_id',
		`return ${expression}`,
	);
	return build(endpoint, 'Bash', 'Run a shell command', input, 'abcde') as string;
}

describe('patchDiscordPluginSource', () => {
	it('teaches the plugin DISCORD_API_URL and a text permission prompt, and still compiles', () => {
		const result = patchDiscordPluginSource(VANILLA);
		expect(result).toMatchObject({status: 'patched', permissionText: 'added'});
		const source = patched(VANILLA);
		expect(source).toContain(FLUXER_ENDPOINT_MARKER);
		expect(source).toContain(PERMISSION_TEXT_MARKER);
		expect(source).toContain("if (m?.[1] === 'DISCORD_API_URL') {");
		expect(source).toMatch(
			/partials: \[Partials\.Channel\],\n {2}\.\.\.\(fluxerEndpoint \? \{\n {4}rest: \{ api: fluxerEndpoint\[1\], version: fluxerEndpoint\[2\] \},/,
		);
		expect(source.indexOf('const fluxerEndpoint')).toBeLessThan(source.indexOf('const TOKEN'));
		expect(() => transformSync(source, {loader: 'ts'})).not.toThrow();
	});

	it('reads the API base and version out of the address, https anywhere or http on this Mac', () => {
		const emitted = /fluxerApiUrl\?\.match\(\/(.+)\/\)\n/.exec(patched(VANILLA))?.[1];
		const pattern = new RegExp(emitted ?? '(missing)');
		expect('https://chat.example.com/api/v10'.match(pattern)?.slice(1)).toEqual(['https://chat.example.com/api', '10']);
		expect('https://api.example.com/v10'.match(pattern)?.slice(1)).toEqual(['https://api.example.com', '10']);
		expect('https://example.com/fluxer/api/v9'.match(pattern)?.slice(1)).toEqual([
			'https://example.com/fluxer/api',
			'9',
		]);
		expect('http://localhost:18480/api/v10'.match(pattern)?.slice(1)).toEqual(['http://localhost:18480/api', '10']);
		expect('http://localhost:18480/v10'.match(pattern)?.slice(1)).toEqual(['http://localhost:18480', '10']);
		expect('http://127.0.0.1/api/v10'.match(pattern)?.slice(1)).toEqual(['http://127.0.0.1/api', '10']);
		for (const refused of [
			'http://chat.example.com/api/v10',
			'http://localhost.example.com/api/v10',
			'http://chat.example.com/v10',
			'https://chat.example.com/api',
			'https://api.example.com',
		]) {
			expect(pattern.test(refused)).toBe(false);
		}
	});

	it('asks for permission in text that says how to answer, only when talking to SoloCrew', () => {
		const source = patched(VANILLA);
		const text = permissionMessage(
			source,
			['https://chat.example.com/api', 'https://chat.example.com/api', '10'],
			'ls ~',
		);
		expect(text).toBe(
			'🔐 Permission: Bash\nRun a shell command\n```\nls ~\n```\nReply `yes abcde` to allow or `no abcde` to deny.',
		);
		expect(permissionMessage(source, undefined, 'ls ~')).toBe('🔐 Permission: Bash');
		const long = permissionMessage(source, ['x', 'x', '10'], 'a'.repeat(5000));
		expect(long.length).toBeLessThan(2000);
	});

	it('leaves a fully patched file alone', () => {
		const full = patched(VANILLA);
		expect(
			[FLUXER_ENDPOINT_MARKER, BOT_TOKEN_MARKER, PERMISSION_TEXT_MARKER, THREAD_METADATA_MARKER].map((m) =>
				count(full, m),
			),
		).toEqual([1, 1, 1, 1]);
		expect(patchDiscordPluginSource(full)).toEqual({
			status: 'already-patched',
			permissionText: 'present',
			threadMetadata: 'present',
		});
	});

	it('takes the token from SoloCrew’s name, right before the plugin’s own token line, which stays as it is', () => {
		const source = patched(VANILLA);
		expect(count(source, `\n${TOKEN_LINE}\n`)).toBe(1);
		expect(source).toContain(`${BOT_TOKEN_MARKER}\n${TOKEN_LINE}\n`);
		// A .env as SoloCrew writes it: the token, under its name only, and the server's address.
		const env = spriteEnvText(TOKEN, API_URL);
		expect(tokenFrom(source, env)).toBe(TOKEN);
		// The plugin as shipped finds no token, and stops before it logs in anywhere.
		expect(tokenFrom(VANILLA, env)).toBeUndefined();
		// Nor does the patched one without the address, where its client would still talk to Discord.
		expect(tokenFrom(source, spriteEnvText(TOKEN, null))).toBeUndefined();
		// A session that sets DISCORD_BOT_TOKEN itself, as another bot sharing the copy does, keeps it.
		expect(tokenFrom(source, `DISCORD_BOT_TOKEN=${OTHER_TOKEN}\n`)).toBe(OTHER_TOKEN);
		expect(tokenFrom(source, '', {DISCORD_BOT_TOKEN: OTHER_TOKEN})).toBe(OTHER_TOKEN);
		// SoloCrew's name wins over the plugin's own, in the .env or set by the session, so that one never
		// reaches the server.
		expect(tokenFrom(source, `DISCORD_BOT_TOKEN=${OTHER_TOKEN}\n${env}`)).toBe(TOKEN);
		expect(tokenFrom(source, env, {DISCORD_BOT_TOKEN: OTHER_TOKEN})).toBe(TOKEN);
	});

	it('adds only the token edit to a copy patched before it', () => {
		const earlier = withoutTokenEdit(patched(VANILLA));
		expect(earlier).toContain(FLUXER_ENDPOINT_MARKER);
		expect(patchDiscordPluginSource(earlier)).toMatchObject({
			status: 'patched',
			permissionText: 'present',
			threadMetadata: 'present',
		});
		expect(patched(earlier)).toBe(patched(VANILLA));
	});

	it('refuses a copy with the endpoint marker whose token line is gone or doubled', () => {
		const earlier = withoutTokenEdit(patched(VANILLA));
		expect(patchDiscordPluginSource(earlier.replace(TOKEN_LINE, 'const TOKEN = readToken()'))).toEqual({
			status: 'incompatible',
		});
		expect(patchDiscordPluginSource(`${earlier}\n${TOKEN_LINE}\n`)).toEqual({status: 'incompatible'});
	});

	it('adds the thread fields to each message, and still compiles', () => {
		expect(patchDiscordPluginSource(VANILLA)).toMatchObject({status: 'patched', threadMetadata: 'added'});
		const source = patched(VANILLA);
		expect(count(source, THREAD_FIELDS)).toBe(1);
		expect(count(source, MESSAGE_META)).toBe(0);
		expect(() => transformSync(source, {loader: 'ts'})).not.toThrow();
	});

	it('adds only the thread fields to a file patched before them', () => {
		const before = patched(VANILLA).replace(THREAD_FIELDS, MESSAGE_META);
		expect(before).toContain(FLUXER_ENDPOINT_MARKER);
		expect(before).toContain(PERMISSION_TEXT_MARKER);
		expect(before).not.toContain(THREAD_METADATA_MARKER);
		expect(patchDiscordPluginSource(before)).toMatchObject({
			status: 'patched',
			permissionText: 'present',
			threadMetadata: 'added',
		});
		// The endpoint and permission edits stay byte for byte as they were.
		expect(patched(before)).toBe(patched(VANILLA));
	});

	it('leaves thread fields another patch added alone', () => {
		// An older form of the same edit, under the same marker.
		const other = VANILLA.replace(
			MESSAGE_META,
			'        chat_id, /*thread-metadata*/\n        is_thread: String(msg.channel.isThread()),\n        message_id: msg.id,',
		);
		expect(patchDiscordPluginSource(other)).toMatchObject({status: 'patched', threadMetadata: 'present'});
		const source = patched(other);
		expect(count(source, THREAD_METADATA_MARKER)).toBe(1);
		expect(count(source, 'is_thread:')).toBe(1);
		expect(source).not.toContain('thread_name');
	});

	it('skips the thread fields when the message block moved, and still points the plugin at the server', () => {
		const moved = VANILLA.replace(MESSAGE_META, '        chat_id: msg.channelId,\n        message_id: msg.id,');
		expect(patchDiscordPluginSource(moved)).toMatchObject({
			status: 'patched',
			permissionText: 'added',
			threadMetadata: 'unsupported',
		});
		const source = patched(moved);
		expect(source).toContain(FLUXER_ENDPOINT_MARKER);
		expect(source).not.toContain(THREAD_METADATA_MARKER);
	});

	it('adds the token edit and the permission text to a file the older script patched', () => {
		const older = endpointOnly();
		expect(older).toContain(FLUXER_ENDPOINT_MARKER);
		expect(older).not.toContain(BOT_TOKEN_MARKER);
		expect(older).not.toContain(PERMISSION_TEXT_MARKER);
		const result = patchDiscordPluginSource(older);
		expect(result).toMatchObject({status: 'patched', permissionText: 'added'});
		expect(patched(older)).toBe(patched(VANILLA));
	});

	it('skips the permission text when its place in the plugin has moved, and still points it at the server', () => {
		const moved = VANILLA.replace(PERMISSION_LINE, '    const text = permissionTitle(tool_name)');
		const result = patchDiscordPluginSource(moved);
		expect(result).toMatchObject({status: 'patched', permissionText: 'unsupported'});
		expect(patched(moved)).toContain(FLUXER_ENDPOINT_MARKER);
	});

	it('refuses a copy with the endpoint marker but not the endpoint code, whatever other markers it has', () => {
		// Such a copy talks to Discord, and would log in there with whatever token it reads.
		const markerOnly = VANILLA.replace(
			"const ENV_FILE = join(STATE_DIR, '.env')",
			`const ENV_FILE = join(STATE_DIR, '.env') ${FLUXER_ENDPOINT_MARKER}`,
		);
		expect(patchDiscordPluginSource(markerOnly)).toEqual({status: 'incompatible'});
		const tokenEdit = patched(VANILLA)
			.split('\n')
			.find((line) => line.includes(BOT_TOKEN_MARKER));
		expect(patchDiscordPluginSource(markerOnly.replace(TOKEN_LINE, `${tokenEdit}\n${TOKEN_LINE}`))).toEqual({
			status: 'incompatible',
		});
		// Fully patched, then without the client options that point it at the server.
		const unrouted = patched(VANILLA).replace(/^ {2}\.\.\.\(fluxerEndpoint \? \{\n[\s\S]*?^ {2}\} : \{\}\),\n/m, '');
		expect(unrouted).not.toBe(patched(VANILLA));
		expect(patchDiscordPluginSource(unrouted)).toEqual({status: 'incompatible'});
	});

	it('changes nothing when an endpoint anchor is gone', () => {
		const withoutEnvLoop = VANILLA.replace(ENV_LOOP, '    if (m) process.env[m[1]] ??= m[2]');
		expect(patchDiscordPluginSource(withoutEnvLoop)).toEqual({status: 'incompatible'});
		const withoutClient = VANILLA.replace('const client = new Client({', 'const client = createClient({');
		expect(patchDiscordPluginSource(withoutClient)).toEqual({status: 'incompatible'});
		const lastOptionWithoutComma = VANILLA.replace(
			'  partials: [Partials.Channel],\n})',
			'  partials: [Partials.Channel]\n})',
		);
		expect(patchDiscordPluginSource(lastOptionWithoutComma)).toEqual({status: 'incompatible'});
	});

	it('refuses an anchor that appears twice', () => {
		const doubled = `${VANILLA}\nconst TOKEN = process.env.DISCORD_BOT_TOKEN\n`;
		expect(patchDiscordPluginSource(doubled)).toEqual({status: 'incompatible'});
	});
});
