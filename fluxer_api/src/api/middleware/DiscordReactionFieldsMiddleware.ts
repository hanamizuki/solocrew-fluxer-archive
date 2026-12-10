// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Discord client libraries require count_details, me, me_burst and burst_colors on every
// reaction of a message; Serenity can't read a page of messages without them. Fluxer leaves `me`
// out when it is false, and its own clients decode that shape, so only responses under the /v10
// mount get the fields. The message service builds reactions for HTTP responses and gateway
// events alike, so they are reshaped here, as a /v10 response goes out, and nowhere else.

import type {HonoEnv} from '@app/api/types/HonoEnv';
import {isJsonRecord} from '@app/api/utils/JsonBoundaryUtils';
import {createMiddleware} from 'hono/factory';

// The server has no burst (super) reactions, so every reaction is a normal one.
function addDiscordReactionFields(value: unknown): void {
	if (Array.isArray(value)) {
		for (const item of value) addDiscordReactionFields(item);
		return;
	}
	if (!isJsonRecord(value)) return;
	for (const [key, child] of Object.entries(value)) {
		if (key !== 'reactions' || !Array.isArray(child)) {
			addDiscordReactionFields(child);
			continue;
		}
		for (const reaction of child) {
			if (!isJsonRecord(reaction) || typeof reaction.count !== 'number') continue;
			reaction.count_details ??= {burst: 0, normal: reaction.count};
			reaction.me ??= false;
			reaction.me_burst ??= false;
			reaction.burst_colors ??= [];
		}
	}
}

export const DiscordReactionFieldsMiddleware = createMiddleware<HonoEnv>(async (ctx, next) => {
	await next();
	// Only bodies ctx.json wrote: it never sets content-length, while the routes that stream a
	// stored file, which may be JSON, do.
	const {res} = ctx;
	if (res.status !== 200 || res.headers.has('content-length')) return;
	if (!res.headers.get('content-type')?.includes('application/json')) return;
	const text = await res.clone().text();
	// ponytail: a body is parsed again only when it has reactions.
	if (!text.includes('"reactions":[')) return;
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return;
	}
	addDiscordReactionFields(body);
	ctx.res = new Response(JSON.stringify(body), res);
});
