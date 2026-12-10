// SPDX-License-Identifier: AGPL-3.0-or-later

import fluxer_gateway/core/raw_json
import fluxer_gateway/core/session
import fluxer_gateway/session/payload
import gleam/bit_array
import gleam/dynamic/decode
import gleam/json
import gleam/list
import gleeunit/should

fn raw(text: String) -> raw_json.RawJson {
  raw_json.wrap(bit_array.from_string(text))
}

fn text(value: raw_json.RawJson) -> String {
  let assert Ok(text) = bit_array.to_string(raw_json.to_bits(value))
  text
}

pub fn discord_guild_lifts_the_guild_record_test() {
  let body =
    payload.discord_guild(raw(
      "{\"unavailable\":false,\"id\":\"1\",\"properties\":{\"id\":\"1\",\"name\":\"g\",\"owner_id\":\"2\"},\"members\":[]}",
    ))
  let assert Ok(fields) = raw_json.fields(body)
  list.map(fields, fn(field) { field.0 })
  |> should.equal([
    "name", "owner_id", "premium_tier", "premium_progress_bar_enabled",
    "preferred_locale", "large", "stage_instances", "guild_scheduled_events",
    "unavailable", "id", "properties", "members",
  ])
  payload.discord_guild(body) |> text |> should.equal(text(body))
}

pub fn discord_guild_writes_each_key_once_test() {
  let body =
    payload.discord_guild(raw(
      "{\"id\":\"1\",\"properties\":{\"id\":\"1\",\"premium_tier\":2}}",
    ))
  let assert Ok(fields) = raw_json.fields(body)
  list.filter(fields, fn(field) { field.0 == "premium_tier" })
  |> list.map(fn(field) { text(field.1) })
  |> should.equal(["2"])
  list.filter(fields, fn(field) { field.0 == "id" })
  |> list.length
  |> should.equal(1)
}

pub fn bot_stickers_update_joins_tags_only_for_discord_test() {
  let update =
    raw(
      "{\"guild_id\":\"1\",\"stickers\":[{\"id\":\"5\",\"tags\":[\"wave\",\"hi\"]}]}",
    )
  json.parse(
    text(payload.bot_stickers(update, session.discord_api_version)),
    decode.at(["stickers"], decode.list(decode.at(["tags"], decode.string))),
  )
  |> should.equal(Ok(["wave, hi"]))
  // A Fluxer bot gets the event as it was.
  payload.bot_stickers(update, 1) |> text |> should.equal(text(update))
}

pub fn bot_guild_create_joins_sticker_tags_only_for_discord_test() {
  let guild =
    raw(
      "{\"id\":\"1\",\"stickers\":[{\"id\":\"5\",\"tags\":[\"wave\",\"hi\"]},{\"id\":\"6\",\"tags\":[]}]}",
    )
  let discord = payload.bot_guild_create(guild, session.discord_api_version)
  json.parse(
    text(discord),
    decode.at(["stickers"], decode.list(decode.at(["tags"], decode.string))),
  )
  |> should.equal(Ok(["wave, hi", ""]))
  payload.bot_guild_create(discord, session.discord_api_version)
  |> text
  |> should.equal(text(discord))
  // A Fluxer bot keeps the list it decodes.
  json.parse(
    text(payload.bot_guild_create(guild, 1)),
    decode.at(
      ["stickers"],
      decode.list(decode.at(["tags"], decode.list(decode.string))),
    ),
  )
  |> should.equal(Ok([["wave", "hi"], []]))
}
