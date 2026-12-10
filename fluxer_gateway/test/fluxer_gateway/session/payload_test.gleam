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

fn discord_reaction() -> decode.Decoder(#(Int, Int, Bool, Bool, List(String))) {
  use burst <- decode.subfield(["count_details", "burst"], decode.int)
  use normal <- decode.subfield(["count_details", "normal"], decode.int)
  use me <- decode.field("me", decode.bool)
  use me_burst <- decode.field("me_burst", decode.bool)
  use colors <- decode.field("burst_colors", decode.list(decode.string))
  decode.success(#(burst, normal, me, me_burst, colors))
}

pub fn discord_message_gives_reactions_discord_fields_only_for_discord_test() {
  // A thread's starter message, which refers to its source message and that message's reactions.
  let starter =
    raw(
      "{\"id\":\"9\",\"type\":21,\"referenced_message\":{\"id\":\"8\",\"reactions\":[{\"emoji\":{\"name\":\"a\"},\"count\":2,\"me\":true},{\"emoji\":{\"name\":\"b\"},\"count\":1,\"me\":null},{\"emoji\":{\"name\":\"c\"},\"count\":1}]}}",
    )
  let reactions = fn(body, path) {
    json.parse(text(body), decode.at(path, decode.list(discord_reaction())))
  }
  payload.discord_message(
    starter,
    "MESSAGE_CREATE",
    session.discord_api_version,
  )
  |> reactions(["referenced_message", "reactions"])
  |> should.equal(
    Ok([
      #(0, 2, True, False, []),
      #(0, 1, False, False, []),
      #(0, 1, False, False, []),
    ]),
  )
  let message = raw("{\"id\":\"7\",\"reactions\":[{\"count\":3}]}")
  payload.discord_message(
    message,
    "MESSAGE_UPDATE",
    session.discord_api_version,
  )
  |> reactions(["reactions"])
  |> should.equal(Ok([#(0, 3, False, False, [])]))
  // A Fluxer client (v=1), any other event and a message without reactions keep their bytes.
  let nothing = raw("{\"reactions\":null,\"referenced_message\":null}")
  [
    #(starter, "MESSAGE_CREATE", 1),
    #(starter, "SAVED_MESSAGE_CREATE", session.discord_api_version),
    #(nothing, "MESSAGE_CREATE", session.discord_api_version),
  ]
  |> list.each(fn(example) {
    payload.discord_message(example.0, example.1, example.2)
    |> text
    |> should.equal(text(example.0))
  })
}
