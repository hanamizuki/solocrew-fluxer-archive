// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: points Claude's official Discord channel plugin (server.ts) at a SoloCrew server. Four
// independent edits, each with its own marker:
//
// - endpoint: the plugin always talks to Discord; this teaches it DISCORD_API_URL from its state
//   folder's .env (the server's API address plus /v<n>, https or http on this Mac). The server
//   speaks Discord's v10 gateway and fills in the Ready and attachment fields discord.js needs
//   (docs/spec/discord-compat.md), so only the address is patched. The marker is the one an older
//   private patch uses, so either side treats the other's file as already patched.
// - token: SoloCrew keeps the bot token in that .env as SOLOCREW_BOT_TOKEN, a name the plugin as
//   shipped never reads, so a copy SoloCrew hasn't patched (an update a session loads with
//   /reload-plugins, say) finds no token and stops instead of sending ours to Discord. This hands it
//   to the plugin's own `const TOKEN = process.env.DISCORD_BOT_TOKEN`, which stays word for word: the
//   endpoint edit, and other patches of the plugin, find their place by it. It hands the token over
//   only once the server's address is read, so it never goes to Discord's own endpoint. A session that
//   sets DISCORD_BOT_TOKEN itself, such as another bot sharing the copy, keeps it while
//   SOLOCREW_BOT_TOKEN isn't set, in its environment or its state folder's .env. Else SoloCrew's name
//   wins, the safe side: the session's own token never goes to the server.
// - permission text: the plugin asks its owner for tool permissions with buttons, which the server
//   drops. When it talks to SoloCrew, the message itself carries the request and the reply that
//   answers it (`yes <code>` / `no <code>`, which the plugin already reads). It keys off
//   `fluxerEndpoint`, which both endpoint patches define, so Discord behaves as before.
// - thread fields: each message the plugin hands claude also says whether it came from a thread
//   (`is_thread`) and, from one, the thread's name (`thread_name`, a forum post's title) and its
//   parent channel (`parent_channel_id`), so a Forum agent sees which post it is in and one that
//   makes a thread for each message tells its main channel from a thread. It only adds information.
//   The marker and the edit are those of an older private patch, so either side treats the other's
//   file as already patched.

export const FLUXER_ENDPOINT_MARKER = '/*fluxer-endpoint*/';
export const BOT_TOKEN_MARKER = '/*solocrew-bot-token*/';
export const PERMISSION_TEXT_MARKER = '/*fluxer-permission-text*/';
export const THREAD_METADATA_MARKER = '/*thread-metadata*/';

// The plugin's token line, after its .env is loaded: the endpoint edit's check of the address and the
// token edit go right before it.
const TOKEN_LINE = 'const TOKEN = process.env.DISCORD_BOT_TOKEN';

const ENDPOINT_EDITS: ReadonlyArray<readonly [anchor: string, replacement: string]> = [
	[
		"const ENV_FILE = join(STATE_DIR, '.env')",
		`const ENV_FILE = join(STATE_DIR, '.env')
let fluxerApiUrl: string | undefined ${FLUXER_ENDPOINT_MARKER}`,
	],
	[
		// Keeps the address out of process.env, so only the state folder can set it.
		'    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]',
		`    if (m?.[1] === 'DISCORD_API_URL') {
      fluxerApiUrl ??= m[2]
      continue
    }
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]`,
	],
	[
		TOKEN_LINE,
		String.raw`const fluxerEndpoint = fluxerApiUrl?.match(/^((?:https:\/\/[^/\s]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]+)?)(?:\/[^/\s]+)*)\/v([0-9]+)\/?$/)
if (fluxerApiUrl !== undefined && !fluxerEndpoint) {
  process.stderr.write('discord channel: invalid DISCORD_API_URL in state .env (expected the server API address plus /v<number>, https or http://localhost)\n')
  process.exit(1)
}

${TOKEN_LINE}`,
	],
];

const CLIENT_OPTIONS = `  ...(fluxerEndpoint ? {
    rest: { api: fluxerEndpoint[1], version: fluxerEndpoint[2] },
    ws: { version: Number(fluxerEndpoint[2]) },
  } : {}),
`;

const CLIENT_BLOCK = /^const client = new Client\(\{\n[\s\S]*?^\}\)$/m;

// Only when set: process.env turns an undefined it is given into the string "undefined". And only with
// the server's address read (fluxerEndpoint, from the endpoint edit above it): without one the client
// keeps Discord's own endpoint, and the token would go there.
const BOT_TOKEN_EDIT = `if (process.env.SOLOCREW_BOT_TOKEN && fluxerEndpoint) process.env.DISCORD_BOT_TOKEN = process.env.SOLOCREW_BOT_TOKEN ${BOT_TOKEN_MARKER}
${TOKEN_LINE}`;

// biome-ignore lint/suspicious/noTemplateCurlyInString: plugin source, not a template
const PERMISSION_TEXT_ANCHOR = '    const text = `🔐 Permission: ${tool_name}`';
// The details are capped so the message stays under the 2000-character limit.
const PERMISSION_TEXT = [
	`    const text = fluxerEndpoint ${PERMISSION_TEXT_MARKER}`,
	// biome-ignore lint/suspicious/noTemplateCurlyInString: plugin source, not a template
	'      ? `🔐 Permission: ${tool_name}\\n${description.slice(0, 300)}\\n\\`\\`\\`\\n${input_preview.length > 1200 ? `${input_preview.slice(0, 1200)}…` : input_preview}\\n\\`\\`\\`\\nReply \\`yes ${request_id}\\` to allow or \\`no ${request_id}\\` to deny.`',
	// biome-ignore lint/suspicious/noTemplateCurlyInString: plugin source, not a template
	'      : `🔐 Permission: ${tool_name}`',
].join('\n');

// The inbound message's meta, where chat_id and message_id are next to each other only once.
const THREAD_METADATA_ANCHOR = '        chat_id,\n        message_id: msg.id,';
const THREAD_METADATA = [
	`        chat_id, ${THREAD_METADATA_MARKER}`,
	'        is_thread: String(msg.channel.isThread()),',
	"        ...(msg.channel.isThread() ? { thread_name: msg.channel.name ?? '', parent_channel_id: msg.channel.parentId ?? '' } : {}),",
	'        message_id: msg.id,',
].join('\n');

/** An edit the plugin works without: added now, there already, or its place in the plugin moved. */
export type OptionalEditResult = 'added' | 'present' | 'unsupported';

type OptionalEdits = {readonly permissionText: OptionalEditResult; readonly threadMetadata: OptionalEditResult};

export type DiscordPluginPatchResult =
	| ({readonly status: 'patched'; readonly source: string} & OptionalEdits)
	| ({readonly status: 'already-patched'} & OptionalEdits)
	| {readonly status: 'incompatible'};

function countOccurrences(source: string, needle: string): number {
	return source.split(needle).length - 1;
}

/**
 * One optional edit: present when its marker is there, else added when its anchor occurs exactly
 * once, else unsupported.
 */
function optionalEdit(
	source: string,
	marker: string,
	anchor: string,
	replacement: string,
): readonly [string, OptionalEditResult] {
	if (source.includes(marker)) return [source, 'present'];
	if (countOccurrences(source, anchor) !== 1) return [source, 'unsupported'];
	return [source.replace(anchor, () => replacement), 'added'];
}

function patchEndpoint(source: string): string | null {
	const client = CLIENT_BLOCK.exec(source);
	if (client === null || ENDPOINT_EDITS.some(([anchor]) => countOccurrences(source, anchor) !== 1)) return null;
	const closeAt = client.index + client[0].length - '})'.length;
	// The options are spread after the plugin's last option, which must end with a comma.
	if (!source.slice(0, closeAt).endsWith(',\n')) return null;
	let patched = source.slice(0, closeAt) + CLIENT_OPTIONS + source.slice(closeAt);
	for (const [anchor, replacement] of ENDPOINT_EDITS) {
		patched = patched.replace(anchor, () => replacement);
	}
	return patched;
}

/**
 * Patches the plugin's source, or reports why not. The endpoint and token edits are required, each
 * checked on its own marker: without the first the plugin can't reach the server, and without the
 * second it finds no token. The endpoint edit applies whole or not at all, and goes in first, so a
 * copy patched before the token edit ends up as one patched now. Every copy that passes talks to the
 * server: one with the endpoint marker but not its code is incompatible. The permission text and the
 * thread fields are optional: a version whose permission code moved simply keeps its buttons-only
 * message, and one whose message block moved hands claude messages without their thread.
 */
export function patchDiscordPluginSource(source: string): DiscordPluginPatchResult {
	let patched = source;
	if (!patched.includes(FLUXER_ENDPOINT_MARKER)) {
		const withEndpoint = patchEndpoint(patched);
		if (withEndpoint === null) return {status: 'incompatible'};
		patched = withEndpoint;
	}
	// The token a copy reads goes wherever it talks, so every copy that passes must talk to the server.
	// One with the endpoint marker but not the endpoint's code (the address it reads and the client
	// options that use it) would log in to Discord, whatever other markers it has. Both writers of the
	// marker add that code whole, so only a hand edit leaves it out.
	if (!patched.includes(CLIENT_OPTIONS) || !/\bconst fluxerEndpoint\b/.test(patched)) return {status: 'incompatible'};
	// The token marker sits on the line that hands the token over, so a copy with it has that line: only
	// a hand edit could keep one without the other, and such a copy finds no token and stops.
	if (!patched.includes(BOT_TOKEN_MARKER)) {
		if (countOccurrences(patched, TOKEN_LINE) !== 1) return {status: 'incompatible'};
		patched = patched.replace(TOKEN_LINE, () => BOT_TOKEN_EDIT);
	}
	const [withPermission, permissionText] = optionalEdit(
		patched,
		PERMISSION_TEXT_MARKER,
		PERMISSION_TEXT_ANCHOR,
		PERMISSION_TEXT,
	);
	const [withThreads, threadMetadata] = optionalEdit(
		withPermission,
		THREAD_METADATA_MARKER,
		THREAD_METADATA_ANCHOR,
		THREAD_METADATA,
	);
	if (withThreads === source) return {status: 'already-patched', permissionText, threadMetadata};
	return {status: 'patched', source: withThreads, permissionText, threadMetadata};
}
