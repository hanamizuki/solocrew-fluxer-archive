// SPDX-License-Identifier: AGPL-3.0-or-later

import fluxer_gateway/core/raw_json
import fluxer_gateway/core/session
import fluxer_gateway/session/control
import gleam/dynamic.{type Dynamic}
import gleam/dynamic/decode
import gleam/int
import gleam/json
import gleam/list
import gleam/string
import gleeunit/should
import support/session_fake_guild as fake_guild
import support/session_harness.{type Frame, Frame} as h

fn guild_ids(frames: List(Frame)) -> List(String) {
  list.filter_map(frames, fn(frame) {
    case frame {
      Frame(_, "GUILD_CREATE", payload) ->
        decode.run(payload, decode.at(["id"], decode.string))
        |> result_to_nil
      _ -> Error(Nil)
    }
  })
}

fn result_to_nil(result: Result(a, b)) -> Result(a, Nil) {
  case result {
    Ok(value) -> Ok(value)
    Error(_) -> Error(Nil)
  }
}

pub fn bot_guild_creates_replay_on_resume_test() {
  let first = h.unique_user()
  let second = h.unique_user()
  let a = fake_guild.start(first, fake_guild.Accept)
  let b = fake_guild.start(second, fake_guild.Accept)
  use <- h.with_api(
    h.session_api(h.session_data(h.unique_user(), True, [first, second])),
  )
  let socket = h.fake_socket()
  let assert Ok(ref) = h.start_session(h.identify("tok-bot"), socket)
  let frames = h.collect(socket, 400)
  let assert [Frame(ready_seq, "READY", ready), ..creates] = frames
  decode.run(
    ready,
    decode.at(["guilds"], decode.list(decode.at(["unavailable"], decode.bool))),
  )
  |> should.equal(Ok([True, True]))
  list.sort(guild_ids(creates), string.compare)
  |> should.equal(list.sort(
    [int.to_string(first), int.to_string(second)],
    string.compare,
  ))

  h.drop_socket(socket)
  h.wait_until(fn() { h.is_detached(ref) }, 2000) |> should.be_true
  let fresh = h.fake_socket()
  h.resume(ref, "tok-bot", ready_seq, fresh) |> should.equal(Ok(ref))
  let replayed = h.collect(fresh, 300)
  h.events(replayed)
  |> should.equal(["GUILD_CREATE", "GUILD_CREATE", "RESUMED"])
  guild_ids(replayed) |> should.equal(guild_ids(creates))

  let third = h.unique_user()
  let c = fake_guild.start(third, fake_guild.Accept)
  control.send(ref, control.GuildJoin(h.guild_id(third)))
  let assert Ok(Frame(_, "GUILD_CREATE", joined)) =
    h.await_event(fresh, "GUILD_CREATE", 2000)
  decode.run(joined, decode.at(["id"], decode.string))
  |> should.equal(Ok(int.to_string(third)))
  h.terminate(ref)
  fake_guild.crash(a)
  fake_guild.crash(b)
  fake_guild.crash(c)
}

// A member as the guild sends it, from a live Guild Create. A bot's Ready goes out before any guild
// answers (ReadyDeadline), so its first Guild Create keeps whole member users, which Discord
// client libraries need.
fn member_json(user: Int) -> String {
  "{\"user\":{\"id\":\""
  <> int.to_string(user)
  <> "\",\"username\":\"alice\",\"discriminator\":\"0001\",\"global_name\":\"Alice\",\"avatar\":null,\"avatar_color\":null,\"bot\":false,\"flags\":0},\"nick\":null,\"avatar\":null,\"banner\":null,\"accent_color\":null,\"roles\":[],\"joined_at\":\"2026-12-03T16:44:40.016Z\",\"mute\":false,\"deaf\":false,\"communication_disabled_until\":null,\"flags\":0}"
}

pub fn bot_first_guild_create_keeps_member_users_test() {
  let guild = h.unique_user()
  let bot = h.unique_user()
  let body =
    "{\"id\":\""
    <> int.to_string(guild)
    <> "\",\"name\":\"g\",\"members\":["
    <> member_json(bot)
    <> "]}"
  let a =
    fake_guild.start(guild, fake_guild.AcceptWith(raw_json.wrap(<<body:utf8>>)))
  use <- h.with_api(h.session_api(h.session_data(bot, True, [guild])))
  let socket = h.fake_socket()
  let assert Ok(ref) = h.start_session(h.identify("tok-bot-members"), socket)
  let assert Ok(Frame(_, "GUILD_CREATE", burst)) =
    h.await_event(socket, "GUILD_CREATE", 2000)
  decode.run(
    burst,
    decode.at(
      ["members"],
      decode.list(decode.at(["user", "username"], decode.string)),
    ),
  )
  |> should.equal(Ok(["alice"]))
  h.terminate(ref)
  fake_guild.crash(a)
}

fn first_guild_create(guild: Int, api_version: Int) -> Dynamic {
  let bot = h.unique_user()
  use <- h.with_api(h.session_api(h.session_data(bot, True, [guild])))
  let socket = h.fake_socket()
  let assert Ok(ref) =
    h.start_session_asking(
      h.identify("tok-bot-v" <> int.to_string(api_version)),
      socket,
      api_version,
    )
  let assert Ok(Frame(_, "GUILD_CREATE", created)) =
    h.await_event(socket, "GUILD_CREATE", 2000)
  h.terminate(ref)
  created
}

fn sticker_tags(inner: decode.Decoder(a)) -> decode.Decoder(List(a)) {
  decode.at(["stickers"], decode.list(decode.at(["tags"], inner)))
}

pub fn only_discord_bots_get_sticker_tags_as_a_string_test() {
  let guild = h.unique_user()
  let body =
    "{\"id\":\""
    <> int.to_string(guild)
    <> "\",\"name\":\"g\",\"stickers\":[{\"id\":\"5\",\"name\":\"wave\",\"tags\":[\"wave\",\"hi\"]}],\"members\":[]}"
  let a =
    fake_guild.start(guild, fake_guild.AcceptWith(raw_json.wrap(<<body:utf8>>)))
  // A Fluxer bot (v=1) keeps the list it decodes; a Discord client library (v=10) gets one string.
  decode.run(
    first_guild_create(guild, 1),
    sticker_tags(decode.list(decode.string)),
  )
  |> should.equal(Ok([["wave", "hi"]]))
  decode.run(
    first_guild_create(guild, session.discord_api_version),
    sticker_tags(decode.string),
  )
  |> should.equal(Ok(["wave, hi"]))
  fake_guild.crash(a)
}

fn delivered_message_create(message: String, api_version: Int) -> Dynamic {
  use <- h.with_api(h.session_api(h.session_data(h.unique_user(), True, [])))
  let socket = h.fake_socket()
  let assert Ok(ref) =
    h.start_session_asking(
      h.identify("tok-bot-reactions-v" <> int.to_string(api_version)),
      socket,
      api_version,
    )
  let assert Ok(Frame(_, "READY", _)) = h.await_event(socket, "READY", 8000)
  session.send(
    ref,
    session.Dispatch("MESSAGE_CREATE", raw_json.wrap(<<message:utf8>>)),
  )
  let assert Ok(Frame(_, "MESSAGE_CREATE", created)) =
    h.await_event(socket, "MESSAGE_CREATE", 2000)
  h.terminate(ref)
  created
}

pub fn only_discord_bots_get_discord_reaction_fields_test() {
  // A thread's starter message refers to its source message, reactions and all.
  let starter =
    "{\"id\":\"9\",\"type\":21,\"referenced_message\":{\"id\":\"8\",\"reactions\":[{\"emoji\":{\"name\":\"eyes\"},\"count\":1}]}}"
  // A Fluxer bot (v=1) gets the message as it was sent; a Discord client library (v=10) gets
  // Discord's reaction fields.
  json.parse(starter, decode.dynamic)
  |> should.equal(Ok(delivered_message_create(starter, 1)))
  decode.run(
    delivered_message_create(starter, session.discord_api_version),
    decode.at(
      ["referenced_message", "reactions"],
      decode.list({
        use normal <- decode.subfield(["count_details", "normal"], decode.int)
        use me <- decode.field("me", decode.bool)
        use me_burst <- decode.field("me_burst", decode.bool)
        decode.success(#(normal, me, me_burst))
      }),
    ),
  )
  |> should.equal(Ok([#(1, False, False)]))
}

pub fn bot_guild_creates_carry_discord_guild_fields_test() {
  let first = h.unique_user()
  let a = fake_guild.start(first, fake_guild.Accept)
  use <- h.with_api(
    h.session_api(h.session_data(h.unique_user(), True, [first])),
  )
  let socket = h.fake_socket()
  let assert Ok(ref) = h.start_session(h.identify("tok-bot-discord"), socket)
  let assert Ok(Frame(_, "GUILD_CREATE", burst)) =
    h.await_event(socket, "GUILD_CREATE", 2000)
  let second = h.unique_user()
  let b = fake_guild.start(second, fake_guild.Accept)
  control.send(ref, control.GuildJoin(h.guild_id(second)))
  let assert Ok(Frame(_, "GUILD_CREATE", joined)) =
    h.await_event(socket, "GUILD_CREATE", 2000)
  list.map([burst, joined], fn(created) {
    decode.run(created, decode.at(["premium_tier"], decode.int))
  })
  |> should.equal([Ok(0), Ok(0)])
  h.terminate(ref)
  fake_guild.crash(a)
  fake_guild.crash(b)
}

// A Guild Stickers Update as the guild sends it to a session, and as the session delivers it.
fn delivered_stickers_update(
  bot: Bool,
  api_version: Int,
) -> #(Dynamic, Dynamic) {
  let guild = h.unique_user()
  let a = fake_guild.start(guild, fake_guild.Accept)
  use <- h.with_api(
    h.session_api(h.session_data(h.unique_user(), bot, [guild])),
  )
  let socket = h.fake_socket()
  let assert Ok(ref) =
    h.start_session_asking(
      h.identify("tok-stickers-update"),
      socket,
      api_version,
    )
  let assert Ok(Frame(_, "READY", _)) = h.await_event(socket, "READY", 8000)
  let update =
    "{\"guild_id\":\""
    <> int.to_string(guild)
    <> "\",\"stickers\":[{\"id\":\"5\",\"name\":\"wave\",\"tags\":[\"wave\",\"hi\"]}]}"
  session.send(
    ref,
    session.guild_dispatch(
      h.guild_id(guild),
      "GUILD_STICKERS_UPDATE",
      raw_json.wrap(<<update:utf8>>),
    ),
  )
  let assert Ok(Frame(_, "GUILD_STICKERS_UPDATE", updated)) =
    h.await_event(socket, "GUILD_STICKERS_UPDATE", 2000)
  h.terminate(ref)
  fake_guild.crash(a)
  let assert Ok(sent) = json.parse(update, decode.dynamic)
  #(sent, updated)
}

pub fn only_discord_bots_get_sticker_tags_as_a_string_in_stickers_update_test() {
  // A Fluxer bot (v=1) and a user session, even one that asked for v=10, get the event as the guild
  // sent it, tags as a list; a Discord client library (v=10) gets one string, as in Guild Create.
  let #(sent, got) = delivered_stickers_update(True, 1)
  got |> should.equal(sent)
  let #(sent, got) =
    delivered_stickers_update(False, session.discord_api_version)
  got |> should.equal(sent)
  let #(_, got) = delivered_stickers_update(True, session.discord_api_version)
  decode.run(got, sticker_tags(decode.string))
  |> should.equal(Ok(["wave, hi"]))
}
