// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Discord client libraries decode some fields only in Discord's shape, and Fluxer's own clients
// decode Fluxer's, so only responses under the /v10 mount, the path those libraries build, are reshaped
// for them. The services build these objects for HTTP responses and gateway events alike, so they are
// reshaped here, as a /v10 response goes out, and nowhere else:
// - Every reaction of a message gets count_details, me, me_burst and burst_colors; Serenity can't read a
//   page of messages without them. Fluxer leaves `me` out when it is false.
// - A guild sticker's tags become one comma-separated string, as Discord sends them, where Fluxer sends a
//   list; Serenity can't read a guild's stickers otherwise.

import type {HonoEnv} from '@app/api/types/HonoEnv';
import {isJsonRecord, isStringArray} from '@app/api/utils/JsonBoundaryUtils';
import {createMiddleware} from 'hono/factory';

// The server has no burst (super) reactions, so every reaction is a normal one.
function addDiscordReactionFields(key: string, value: unknown): unknown {
	if (key !== 'reactions' || !Array.isArray(value)) return value;
	for (const reaction of value) {
		if (!isJsonRecord(reaction) || typeof reaction.count !== 'number') continue;
		reaction.count_details ??= {burst: 0, normal: reaction.count};
		reaction.me ??= false;
		reaction.me_burst ??= false;
		reaction.burst_colors ??= [];
	}
	return value;
}

// Only guild sticker objects carry format_type. Joined as the gateway joins them for v=10 sessions.
function joinStickerTags(value: unknown): unknown {
	if (isJsonRecord(value) && 'format_type' in value && isStringArray(value.tags)) {
		value.tags = value.tags.join(', ');
	}
	return value;
}

export const DiscordV10ResponseShapeMiddleware = createMiddleware<HonoEnv>(async (ctx, next) => {
	// Internal routes answer the server's own services, which read Fluxer's shape, even when one is pointed at /v10.
	if (ctx.req.path.startsWith('/v10/internal/')) return next();
	await next();
	// Only bodies ctx.json wrote: it never sets content-length, while the routes that stream a
	// stored file, which may be JSON, do.
	const {res} = ctx;
	if (res.status !== 200 || res.headers.has('content-length')) return;
	if (!res.headers.get('content-type')?.includes('application/json')) return;
	const text = await res.clone().text();
	// ponytail: each body that gets here is read and searched, and one with reactions or stickers is
	// parsed and written again, a few ms on 100 messages with 30 reactions each. Shaping them before
	// ctx.json means wrapping it and changing the schemas /v1's docs are built from, as outside
	// production a route's body must match its schema. Worth it if bot traffic grows.
	if (!text.includes('"reactions":[') && !/"format_type":\d/.test(text)) return;
	let body: unknown;
	try {
		body = JSON.parse(text, (key, value) => joinStickerTags(addDiscordReactionFields(key, value)));
	} catch {
		return;
	}
	ctx.res = new Response(JSON.stringify(body), res);
});
