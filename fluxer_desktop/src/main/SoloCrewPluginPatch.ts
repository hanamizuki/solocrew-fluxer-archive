// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: points Claude's official Discord channel plugin (server.ts) at a SoloCrew server. Three
// independent edits, each with its own marker:
//
// - endpoint: the plugin always talks to Discord; this teaches it DISCORD_API_URL from its state
//   folder's .env (the server's API address plus /v<n>, https or http on this Mac). The server
//   speaks Discord's v10 gateway and fills in the Ready and attachment fields discord.js needs
//   (docs/spec/discord-compat.md), so only the address is patched. The marker is the one an older
//   private patch uses, so either side treats the other's file as already patched.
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
export const PERMISSION_TEXT_MARKER = '/*fluxer-permission-text*/';
export const THREAD_METADATA_MARKER = '/*thread-metadata*/';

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
		'const TOKEN = process.env.DISCORD_BOT_TOKEN',
		String.raw`const fluxerEndpoint = fluxerApiUrl?.match(/^((?:https:\/\/[^/\s]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]+)?)(?:\/[^/\s]+)*)\/v([0-9]+)\/?$/)
if (fluxerApiUrl !== undefined && !fluxerEndpoint) {
  process.stderr.write('discord channel: invalid DISCORD_API_URL in state .env (expected the server API address plus /v<number>, https or http://localhost)\n')
  process.exit(1)
}

const TOKEN = process.env.DISCORD_BOT_TOKEN`,
	],
];

const CLIENT_OPTIONS = `  ...(fluxerEndpoint ? {
    rest: { api: fluxerEndpoint[1], version: fluxerEndpoint[2] },
    ws: { version: Number(fluxerEndpoint[2]) },
  } : {}),
`;

const CLIENT_BLOCK = /^const client = new Client\(\{\n[\s\S]*?^\}\)$/m;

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

export type DiscordPluginPatchResult =
	| {
			readonly status: 'patched';
			readonly source: string;
			readonly permissionText: OptionalEditResult;
			readonly threadMetadata: OptionalEditResult;
	  }
	| {
			readonly status: 'already-patched';
			readonly permissionText: OptionalEditResult;
			readonly threadMetadata: OptionalEditResult;
	  }
	| {readonly status: 'incompatible'};

function countOccurrences(source: string, needle: string): number {
	return source.split(needle).length - 1;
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
 * Patches the plugin's source, or reports why not. The endpoint edit applies whole or not at all,
 * and without it the plugin can't reach the server. The permission text and the thread fields are
 * optional: a version whose permission code moved simply keeps its buttons-only message, and one
 * whose message block moved hands claude messages without their thread.
 */
export function patchDiscordPluginSource(source: string): DiscordPluginPatchResult {
	let patched = source;
	if (!patched.includes(FLUXER_ENDPOINT_MARKER)) {
		const withEndpoint = patchEndpoint(patched);
		if (withEndpoint === null) return {status: 'incompatible'};
		patched = withEndpoint;
	}
	let permissionText: OptionalEditResult = 'present';
	if (!patched.includes(PERMISSION_TEXT_MARKER)) {
		const usable = countOccurrences(patched, PERMISSION_TEXT_ANCHOR) === 1 && /\bconst fluxerEndpoint\b/.test(patched);
		permissionText = usable ? 'added' : 'unsupported';
		if (usable) patched = patched.replace(PERMISSION_TEXT_ANCHOR, () => PERMISSION_TEXT);
	}
	let threadMetadata: OptionalEditResult = 'present';
	if (!patched.includes(THREAD_METADATA_MARKER)) {
		const usable = countOccurrences(patched, THREAD_METADATA_ANCHOR) === 1;
		threadMetadata = usable ? 'added' : 'unsupported';
		if (usable) patched = patched.replace(THREAD_METADATA_ANCHOR, () => THREAD_METADATA);
	}
	if (patched === source) return {status: 'already-patched', permissionText, threadMetadata};
	return {status: 'patched', source: patched, permissionText, threadMetadata};
}
