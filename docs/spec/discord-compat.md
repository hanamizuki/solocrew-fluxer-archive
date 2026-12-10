# Discord client compatibility

Bots written with a Discord client library connect to a SoloCrew server when the
library is pointed at the server's address. Nothing else in the bot changes. This covers
connecting, Ready, the guilds after it, messages, reactions, files and threads for
discord.py 2.7.1, Serenity 0.12.5 and discord.js 14, and OpenClaw's own client, which asks
for the same gateway version.

## Pointing a library at the server

The server's address is its public origin, such as `https://chat.example.com`.

- discord.js: the client's `rest.api` option is the origin followed by `/api`. Its default
  version, 10, stays.
- discord.py: `discord.http.Route.BASE` is the origin followed by `/api/v10`, and
  `discord.gateway.DiscordWebSocket.DEFAULT_GATEWAY` is the gateway URL, the origin with
  `ws` or `wss` in place of `http` or `https`, followed by `/gateway`. discord.py has no
  option for either, so the bot sets them before it starts the client.
- Serenity: the HTTP client is built with `proxy` set to the origin and its ratelimiter
  turned off. Serenity applies the proxy only with the ratelimiter off; with it on, every
  request still goes to Discord, the bot token included. The server's own rate limits
  still apply, and a request over them gets a 429.
- Serenity: after `ClientBuilder` resolves and before `start`, the bot reads
  `client.ws_url` and starts only when it is the server's gateway URL, the origin with `ws`
  or `wss` and `/gateway`. When `GET /gateway` fails or is rate limited, Serenity 0.12.5
  puts Discord's gateway there instead, and its Identify would send the bot token to
  Discord.
- OpenClaw: `DISCORD_API_URL` is the origin followed by `/api/v1`.

## What the server does for them

- The gateway takes `v=10`, the version Discord client libraries ask for, as another name
  for its protocol version `1`, and the session keeps the version the client asked for. Any
  other value still closes the connection with `4012`.
- The HTTP API serves the same routes under `/v10` as under `/v1`, because some libraries
  build Discord's versioned paths and can't be told otherwise.
- `GET /v1/gateway` returns the gateway URL with no authentication. Serenity reads it
  before it connects.
- Ready carries `v`, the same as `version`, the version the client asked for, and
  `resume_gateway_url`, the URL
  `GET /v1/gateway` returns. A bot's Ready also carries `application`: its ID, which is
  the bot's user ID, and `flags`, always `0`.
- A bot's Guild Create carries the guild record at the top level as well as in
  `properties`, and the Discord fields that have no meaning on this server: `premium_tier`
  `0`, `premium_progress_bar_enabled` `false`, `preferred_locale` `en-US`, empty
  `stage_instances` and `guild_scheduled_events`, and `large` `true`, because a bot's
  Guild Create lists only its own member and those in voice. User sessions get Guild Create
  as before. A bot's Ready goes out before any of its guilds answers, so every Guild Create a
  bot gets has whole member users.
- Guild members carry `flags`, always `0`.
- Roles carry `colors`, with `primary_color` the same as `color` and the other two null,
  and `managed`, always `false`.
- Stickers carry `type`, always `2`, a guild sticker, `format_type`, `guild_id` and
  `available`, always `true`. `format_type` is the format the sticker was uploaded in: `1`
  for PNG, `2` for APNG, however many frames it has, and `4` for GIF; a PNG that moves counts
  as APNG. A sticker in WebP, JPEG, AVIF or SVG, which Discord has no type for, or one made
  before the server recorded formats, is `4` when it is animated and `1` when it is not.
- Emoji carry `roles`, always empty.
- Guild Member Remove, Guild Ban Add and Guild Ban Remove carry the whole public user, not
  only its ID. discord.py stops its client on a user without a username. A ban builds it
  from the account it has loaded; leaving, kicking, unbanning and removing a temporary
  member look it up before they change anything, and when the lookup fails the event
  carries the ID alone and the action still finishes.
- Message Reaction Add, Remove and Remove Emoji carry `type`, always `0`, a normal
  reaction, and `burst`, always `false`.
- In a new multipart message or forum post, an `attachments` entry without `filename` takes
  the name of the file sent in its `files[N]` field, as Discord does. The entry's `id` is
  read as the schema reads it, so `"00"` names `files[0]`, and an `id` the schema refuses
  is left to validation, which answers 400. An edit already took an entry without
  `filename` and names the file after validation, as before.
- Starting a thread or a forum post takes null for `auto_archive_duration` and
  `rate_limit_per_user` and uses the default, as it does when they are left out.

Every addition is a field or a route clients didn't have before, and clients that connect
with `v=1` get the same events with these extra fields.

## Only for sessions that asked for `v=10`

A shape that would change a type, rename or remove something for a client that connects
with `v=1` goes only to sessions that asked for `v=10`, and over HTTP only to requests under
`/v10`:

- Each sticker's `tags` is one comma-separated string, as Discord sends it, where Fluxer
  sends a list: in a bot's Guild Create and Guild Stickers Update, and under `/v10` in every
  guild sticker the HTTP API returns: the stickers listed, created, bulk created, cloned and
  edited, and those of the guild `GET /guilds/{guild_id}` returns to a member or a visitor.
  Requests still take the tags as a list.
- Ready's `version` and `v` are `10`.
- Each reaction on a message carries `count_details`, with `burst` `0` and `normal` its
  `count`, `me`, `false` when the requester hasn't reacted with it, where Fluxer leaves `me`
  out, `me_burst` `false` and an empty `burst_colors`. The server has no burst reactions.
  Serenity can't read a message with a reaction without these. Under `/v10` this holds for
  every message the HTTP API returns: in a list, on its own, in search results, and the
  message a create or edit returns; pinned messages are listed without reactions. On the
  gateway it holds for the message in Message Create and Message Update and the message it
  refers to; today only a thread's starter message carries reactions there, those of the
  message the thread was started from. Under `/v1` and without a prefix, and for sessions
  that asked for `v=1`, reactions stay as they were.

## What they still can't do

These need changes on the bot's side, or aren't on this server:

- Buttons, select menus and other message components are dropped from messages without an
  error, and slash commands, application command sync and interactions don't exist.
- Voice uses LiveKit and doesn't speak Discord's voice gateway.
- Error codes are strings, such as `UNKNOWN_MESSAGE`, where Discord uses numbers, so
  Serenity can't decode an error response and reports only that the request failed. A
  form error's `errors` is a list of `{path, message, code}`, where discord.py expects
  Discord's nested object, so discord.py raises `AttributeError` for it instead of
  `HTTPException`.
- Serenity can't read `GET /v1/oauth2/applications/@me`, whose `description` can be null,
  or a guild from `GET /v1/guilds/{guild_id}`, which lacks Discord-only fields such as
  `premium_tier`.
- Serenity drops Guild Update, which has no `roles`, so its cache keeps the old guild
  settings until the next Guild Create. It drops events it can't read without a warning.
- A sticker's `tags` is a list under `/v1` and without a prefix. A library can't create a
  sticker: the server takes JSON with the tags as a list and the image as base64, where
  Discord takes a multipart form with the tags as one string and the image as a file. An
  edit also takes the tags as a list, and always `name`: one that sends the tags as a string
  or leaves out `name` gets 400, and one that sends only `name` clears the sticker's
  description and tags. No route reads a single sticker, so a library can't fetch one.
- On the gateway, the reactions in a thread starter's `referenced_message` carry `me` for the
  member who started the thread, in every session, so a bot can't tell from them whether it
  reacted; reading the message over HTTP under `/v10` answers for the bot.
- An embed refers to a file attached to the same message by the file's name as the server
  stores it, after its filename rules: runs of dots become one dot, whitespace and slashes
  become `_`, and characters such as `<>:"|?*` are dropped. An `attachment://` reference
  to the name as sent, when the rules changed it, gets 400 with
  `REFERENCED_ATTACHMENT_NOT_FOUND`. This is the server's rule whether the client sends
  `filename` or the server takes it from the file.
- Guild Member Remove still carries only the user's ID when an account is deleted or an
  application's bot leaves with its application. discord.py stops its client on those.
- Links, avatars, emoji and attachment URLs a library builds itself point at Discord's
  hosts. URLs the server sends in payloads are its own.
