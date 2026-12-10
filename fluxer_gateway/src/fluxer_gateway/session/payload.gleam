// SPDX-License-Identifier: AGPL-3.0-or-later

import fluxer_gateway/core/raw_json.{type RawJson}
import fluxer_gateway/core/session
import fluxer_gateway/util/decode as edge
import gleam/bit_array
import gleam/dynamic.{type Dynamic}
import gleam/dynamic/decode.{type Decoder}
import gleam/json.{type Json}
import gleam/list
import gleam/option.{type Option, None, Some}
import gleam/result
import gleam/string

pub fn read(raw: RawJson, decoder: Decoder(a)) -> Result(a, Nil) {
  raw
  |> raw_json.to_bits
  |> json.parse_bits(decoder)
  |> result.replace_error(Nil)
}

pub fn id() -> Decoder(Option(Int)) {
  decode.one_of(edge.snowflake() |> decode.map(positive), [
    decode.success(None),
  ])
}

fn positive(value: Int) -> Option(Int) {
  case value > 0 {
    True -> Some(value)
    False -> None
  }
}

pub fn id_field(name: String) -> Decoder(Option(Int)) {
  decode.optional_field(name, None, id(), decode.success)
}

pub fn nested_id(outer: String) -> Decoder(Option(Int)) {
  decode.optional_field(
    outer,
    None,
    decode.one_of(id_field("id"), [decode.success(None)]),
    decode.success,
  )
}

pub fn int_field(name: String) -> Decoder(Option(Int)) {
  decode.optional_field(
    name,
    None,
    decode.one_of(decode.int |> decode.map(Some), [decode.success(None)]),
    decode.success,
  )
}

pub fn bool_field(name: String) -> Decoder(Bool) {
  decode.optional_field(
    name,
    False,
    decode.one_of(decode.bool, [decode.success(False)]),
    decode.success,
  )
}

pub fn raw() -> Decoder(RawJson) {
  decode.dynamic |> decode.map(dynamic_to_raw)
}

pub fn raw_field(name: String) -> Decoder(Option(RawJson)) {
  decode.optional_field(name, None, decode.optional(raw()), decode.success)
}

pub fn dynamic_to_raw(value: Dynamic) -> RawJson {
  value |> encode_term |> raw_json.from_json
}

pub fn raw_to_dynamic(raw: RawJson) -> Result(Dynamic, Nil) {
  read(raw, decode.dynamic)
}

@external(erlang, "json", "encode")
fn encode_term(value: Dynamic) -> Json

pub fn with_field(raw: RawJson, key: String, value: Json) -> RawJson {
  let field =
    raw_json.concat([
      raw_json.from_json(json.string(key)),
      raw_json.wrap(<<":">>),
      raw_json.from_json(value),
    ])
  case raw_json.to_bits(raw) {
    <<"{}">> ->
      raw_json.concat([raw_json.wrap(<<"{">>), field, raw_json.wrap(<<"}">>)])
    <<"{", rest:bits>> ->
      raw_json.concat([
        raw_json.wrap(<<"{">>),
        field,
        raw_json.wrap(<<",">>),
        raw_json.wrap(rest),
      ])
    _ -> raw
  }
}

pub fn mark_available(body: RawJson) -> RawJson {
  raw_json.with_field(body, "unavailable", raw_json.wrap(<<"false">>))
  |> result.unwrap(body)
}

/// A bot's Guild Create. Every bot gets the added Discord fields; only a session that asked for
/// Discord's version gets the shapes that change a type a Fluxer bot decodes.
pub fn bot_guild_create(body: RawJson, version: Int) -> RawJson {
  discord_guild(body) |> bot_stickers(version)
}

/// The `stickers` at the top level of a bot's Guild Create or Guild Stickers Update: only a session
/// that asked for Discord's version gets each sticker's tags as one string; a Fluxer bot keeps the
/// list it decodes.
pub fn bot_stickers(body: RawJson, version: Int) -> RawJson {
  case version == session.discord_api_version {
    True -> discord_stickers(body)
    False -> body
  }
}

/// A bot's Guild Create also carries its guild record at the top level, where Discord client
/// libraries read it, and the Discord fields that have no Fluxer meaning.
pub fn discord_guild(body: RawJson) -> RawJson {
  let present =
    raw_json.fields(body)
    |> result.unwrap([])
    |> list.map(fn(field) { field.0 })
  // Each key once: one already at the top level stays, and properties win over the defaults.
  let #(lifted, _) =
    raw_json.field(body, "properties")
    |> result.try(raw_json.fields)
    |> result.unwrap([])
    |> list.append(discord_only_guild_fields())
    |> list.fold(#([], present), fn(acc, field) {
      case list.contains(acc.1, field.0) {
        True -> acc
        False -> #([field, ..acc.0], [field.0, ..acc.1])
      }
    })
  let lifted = list.reverse(lifted)
  case present, lifted, raw_json.to_bits(body) {
    [_, ..], [_, ..], <<"{", rest:bits>> -> {
      let lifted = raw_json.to_bits(raw_json.object(lifted))
      case bit_array.slice(lifted, 0, bit_array.byte_size(lifted) - 1) {
        Ok(open) ->
          raw_json.concat([
            raw_json.wrap(open),
            raw_json.wrap(<<",">>),
            raw_json.wrap(rest),
          ])
        Error(Nil) -> body
      }
    }
    _, _, _ -> body
  }
}

// Discord client libraries read a sticker's tags as one comma-separated string, where Fluxer
// sends a list; Serenity drops the whole Guild Create or Guild Stickers Update otherwise.
fn discord_stickers(body: RawJson) -> RawJson {
  case raw_json.field(body, "stickers") |> result.try(raw_json.items) {
    Ok(stickers) ->
      raw_json.replace_field(
        body,
        key: "stickers",
        value: raw_json.array(list.map(stickers, discord_sticker)),
      )
      |> result.unwrap(body)
    Error(Nil) -> body
  }
}

fn discord_sticker(sticker: RawJson) -> RawJson {
  let tags =
    raw_json.field(sticker, "tags")
    |> result.try(raw_json.items)
    |> result.try(list.try_map(_, raw_json.string))
  case tags {
    Ok(tags) ->
      raw_json.replace_field(
        sticker,
        key: "tags",
        value: raw_json.from_json(json.string(string.join(tags, ", "))),
      )
      |> result.unwrap(sticker)
    Error(Nil) -> sticker
  }
}

/// A message event for a session that asked for Discord's version: each reaction on the message,
/// and on the message it refers to, carries the fields Discord client libraries require. `me`
/// false, where Fluxer leaves it out, would change a type a Fluxer client decodes.
pub fn discord_message(body: RawJson, event: String, version: Int) -> RawJson {
  case version == session.discord_api_version, event {
    True, "MESSAGE_CREATE" | True, "MESSAGE_UPDATE" -> {
      let body = discord_reactions(body) |> result.unwrap(body)
      // A thread's starter message refers to its source message, reactions and all.
      raw_json.field(body, "referenced_message")
      |> result.try(discord_reactions)
      |> result.try(raw_json.replace_field(body, "referenced_message", _))
      |> result.unwrap(body)
    }
    _, _ -> body
  }
}

fn discord_reactions(message: RawJson) -> Result(RawJson, Nil) {
  use reactions <- result.try(
    raw_json.field(message, "reactions") |> result.try(raw_json.items),
  )
  raw_json.replace_field(
    message,
    key: "reactions",
    value: raw_json.array(list.map(reactions, discord_reaction)),
  )
}

// The server has no burst (super) reactions, so every reaction is a normal one.
fn discord_reaction(reaction: RawJson) -> RawJson {
  case raw_json.field(reaction, "count") {
    Error(Nil) -> reaction
    Ok(count) -> {
      let me = read(reaction, bool_field("me")) == Ok(True)
      [
        #(
          "count_details",
          raw_json.object([
            #("burst", raw_json.wrap(<<"0">>)),
            #("normal", count),
          ]),
        ),
        #("me", raw_json.from_json(json.bool(me))),
        #("me_burst", raw_json.wrap(<<"false">>)),
        #("burst_colors", raw_json.wrap(<<"[]">>)),
      ]
      |> list.fold(reaction, fn(acc, field) {
        raw_json.with_field(acc, key: field.0, value: field.1)
        |> result.unwrap(acc)
      })
    }
  }
}

fn discord_only_guild_fields() -> List(#(String, RawJson)) {
  [
    #("premium_tier", raw_json.wrap(<<"0">>)),
    #("premium_progress_bar_enabled", raw_json.wrap(<<"false">>)),
    #("preferred_locale", raw_json.wrap(<<"\"en-US\"">>)),
    // A bot's Guild Create lists only its own member and those in voice, never every member.
    #("large", raw_json.wrap(<<"true">>)),
    #("stage_instances", raw_json.wrap(<<"[]">>)),
    #("guild_scheduled_events", raw_json.wrap(<<"[]">>)),
  ]
}

pub fn text(value: String) -> RawJson {
  raw_json.from_json(json.string(value))
}
