// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew settings on the phone. On the Mac they set up and run agents
// on that Mac; the phone only shows what the server knows, so the screen works
// while the Mac is off: the bots the user owns, the crew and channel each one
// is in, and whether it is online. Nothing here changes the Mac or the bots.

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:fluxer_app/core/api/dio_error_message.dart';
import 'package:fluxer_app/core/api/fluxer_client_provider.dart';
import 'package:fluxer_app/core/database/fluxer_database.dart' as db;
import 'package:fluxer_app/core/media/fluxer_media_url.dart';
import 'package:fluxer_app/core/permissions/channel_permission_resolver.dart';
import 'package:fluxer_app/core/permissions/permission.dart';
import 'package:fluxer_app/core/providers/database_provider.dart';
import 'package:fluxer_app/core/providers/gateway/gateway_connection_provider.dart';
import 'package:fluxer_app/core/providers/gateway/gateway_session_recovery_provider.dart';
import 'package:fluxer_app/core/router/fluxer_router.dart';
import 'package:fluxer_app/core/router/navigate_to_content.dart';
import 'package:fluxer_app/core/router/route_names.dart';
import 'package:fluxer_app/core/talker.dart';
import 'package:fluxer_app/core/theme/fluxer_theme_extension.dart';
import 'package:fluxer_app/features/channels/domain/channel.dart'
    show ChannelType;
import 'package:fluxer_app/features/profile/domain/presence_status_labels.dart';
import 'package:fluxer_app/features/profile/providers/user_presence_provider.dart';
import 'package:fluxer_app/features/shell/utils/shell_popup_navigation.dart';
import 'package:fluxer_app/features/ui/avatar/fluxer_avatar.dart';
import 'package:fluxer_app/features/ui/button/fluxer_button.dart';
import 'package:fluxer_app/features/ui/fullscreen_flow/fluxer_fullscreen_flow.dart';
import 'package:fluxer_app/features/ui/list/fluxer_list_row.dart';
import 'package:fluxer_app/features/ui/spinner/fluxer_loading_spinner.dart';
import 'package:fluxer_app/l10n/generated/fluxer_localizations.dart';
import 'package:fluxer_app/l10n/solocrew_localizations.dart';
import 'package:fluxer_app/material_ui.dart';
import 'package:fluxer_dart/export.dart' hide ChannelType;
import 'package:fluxer_dart/gateway.dart';

/// A bot the user owns: its account, its application's name, and the crew and
/// channel it is in, if any.
typedef SoloCrewBot = ({
  ApplicationResponseBot user,
  String name,
  db.Server? crew,
  db.Channel? channel,
});

// The screen offers Retry instead of spinning through automatic retries.
Duration? _noRetry(int retryCount, Object error) => null;

/// The bots the signed-in user owns, located among the user's crews.
final FutureProvider<List<SoloCrewBot>> soloCrewBotsProvider =
    FutureProvider.autoDispose<List<SoloCrewBot>>((Ref ref) async {
      final FluxerClient client = ref.watch(fluxerClientProvider);
      final db.FluxerDatabase database = ref.watch(fluxerDatabaseProvider);
      // The client and the database stay the same when the user switches
      // accounts on a server, so load again for the new account.
      ref.watch(currentUserIdProvider);
      final List<SoloCrewBot> bots;
      try {
        // GET /users/@me/applications: for a user session the same list as
        // GET /oauth2/applications/@me, which the SDK can't decode from there.
        final List<ApplicationResponse> applications = await client.oAuth2
            .listUserApplications();
        // Switched meanwhile: the requests below would go out as the new
        // account, and this load's result is dropped anyway.
        if (!ref.mounted) {
          return const <SoloCrewBot>[];
        }
        bots = await Future.wait(<Future<SoloCrewBot>>[
          for (final ApplicationResponse application in applications)
            if (application.bot case final ApplicationResponseBot bot)
              _locate(client, database, application.name, bot),
        ]);
      } on Object catch (e, st) {
        // The screen only says it couldn't load them.
        talker.error('[SoloCrew] Failed to load the bots', e, st);
        rethrow;
      }
      if (ref.mounted) {
        _watchPresence(ref, bots);
      }
      return bots;
    }, retry: _noRetry);

Future<SoloCrewBot> _locate(
  FluxerClient client,
  db.FluxerDatabase database,
  String name,
  ApplicationResponseBot bot,
) async {
  // The crews the user and the bot share, among those this device knows.
  final UserProfileFullResponse profile = await client.users.getUserProfile(
    targetId: bot.id,
    withMutualGuilds: 'true',
  );
  final List<db.Server> crews = await database.guildDao
      .getServersByIds(<String>[
        for (final UserProfileFullResponseMutualGuilds crew
            in profile.mutualGuilds ??
                const <UserProfileFullResponseMutualGuilds>[])
          crew.id,
      ]);
  final List<(db.Server, List<db.Channel>)> channelsByCrew =
      <(db.Server, List<db.Channel>)>[
        for (final db.Server crew in crews)
          (crew, await database.channelDao.getChannels(crew.id)),
      ];
  // The channel the Mac made for the bot, an agent's or a Steward's, has the
  // bot's own overwrite, which a rename keeps: one also named after the bot
  // comes first, in any of its crews (an agent moved to a forum may keep the
  // overwrite on its old channel, renamed); then one called anything else (a
  // Steward's is `#steward` whatever it is called) whose overwrite also lets
  // the bot start and reply in threads, as the Mac's does now and a grant
  // added by hand seldom does. Only then a channel just named after the bot, as
  // an older Steward's, then one with the shorter overwrite the Mac gave the
  // first agents, then a private channel one of its roles is let into, which
  // other bots may share. A name equal but for case comes before one equal by
  // letters and digits only, whichever crew this device lists first.
  final List<String> names = <String>[name, bot.username];
  for (final String Function(String name) key in _nameKeys) {
    for (final (db.Server crew, List<db.Channel> channels) in channelsByCrew) {
      if (_ownChannel(
            _namedChannels(channels, names, key),
            bot.id,
            _agentChannelPermissions,
          )
          case final db.Channel channel) {
        return (user: bot, name: name, crew: crew, channel: channel);
      }
    }
  }
  for (final (db.Server crew, List<db.Channel> channels) in channelsByCrew) {
    if (_ownChannel(channels, bot.id, _setUpChannelPermissions)
        case final db.Channel channel) {
      return (user: bot, name: name, crew: crew, channel: channel);
    }
  }
  for (final String Function(String name) key in _nameKeys) {
    for (final (db.Server crew, List<db.Channel> channels) in channelsByCrew) {
      if (_namedChannels(channels, names, key).firstOrNull
          case final db.Channel channel) {
        return (user: bot, name: name, crew: crew, channel: channel);
      }
    }
  }
  for (final (db.Server crew, List<db.Channel> channels) in channelsByCrew) {
    if (_ownChannel(channels, bot.id, _agentChannelPermissions)
        case final db.Channel channel) {
      return (user: bot, name: name, crew: crew, channel: channel);
    }
  }
  for (final (db.Server crew, List<db.Channel> channels) in channelsByCrew) {
    final db.Channel? channel = _grantedChannel(
      channels,
      botId: bot.id,
      roleIds: await _roleIds(client, crew.id, bot.id),
      everyone: BigInt.from(
        everyoneRolePermissionsFromString(
          (await database.roleDao.getRoleById(crew.id))?.permissions,
        ),
      ),
    );
    if (channel != null) {
      return (user: bot, name: name, crew: crew, channel: channel);
    }
  }
  return (user: bot, name: name, crew: crews.firstOrNull, channel: null);
}

// A bot's roles in a crew. A crew that can't say, as while it is unavailable,
// gives none, so there only the bot's own overwrites count.
Future<Set<String>> _roleIds(
  FluxerClient client,
  String crewId,
  String botId,
) async {
  try {
    final GuildMemberResponse member = await client.guilds.getGuildMember(
      guildId: crewId,
      userId: botId,
    );
    return member.roles.toSet();
  } on Object catch (e) {
    talker.warning('[SoloCrew] Roles of bot $botId in $crewId failed: $e');
    return const <String>{};
  }
}

final RegExp _notLetterOrDigit = RegExp(r'[^\p{L}\p{N}]', unicode: true);

/// How a channel's name is compared with a bot's, in order: equal but for
/// case, then by letters and digits only, so spaces and punctuation don't
/// matter either.
final List<String Function(String name)> _nameKeys =
    <String Function(String name)>[
      (String name) => name.toLowerCase(),
      (String name) => name.toLowerCase().replaceAll(_notLetterOrDigit, ''),
    ];

/// The text channels and forums named after a bot, the way SoloCrew names the
/// Steward's (`steward`) and an agent's channels, with names compared by [key].
List<db.Channel> _namedChannels(
  Iterable<db.Channel> channels,
  Iterable<String> names,
  String Function(String name) key,
) {
  final Set<String> wanted = <String>{
    for (final String name in names) key(name),
  }..remove('');
  return channels
      .where(_isBotChannel)
      .where((db.Channel channel) => wanted.contains(key(channel.name)))
      .toList();
}

/// What the Mac's overwrite for an agent's bot allows on the agent's channel,
/// as `SPRITE_PERMISSIONS` in the desktop app's setup: seeing it, sending,
/// reading history, reacting, attaching files and embedding links. The first
/// agents got just this.
final BigInt _agentChannelPermissions = BigInt.from(
  Permission.viewChannel.value |
      Permission.sendMessages.value |
      Permission.readMessageHistory.value |
      Permission.addReactions.value |
      Permission.attachFiles.value |
      Permission.embedLinks.value,
);

/// What the Mac's overwrite for an agent's or a Steward's bot allows now, as
/// `AGENT_CHANNEL_ALLOW` in the desktop app's setup: [_agentChannelPermissions]
/// plus starting public threads and sending in them.
final BigInt _setUpChannelPermissions =
    _agentChannelPermissions |
    BigInt.from(
      Permission.createPublicThreads.value |
          Permission.sendMessagesInThreads.value,
    );

/// A text channel or forum with the overwrite the Mac gives an agent's or a
/// Steward's bot there, even where everyone sees it: one for the bot itself
/// allowing at least [least], [_agentChannelPermissions] or
/// [_setUpChannelPermissions], which a grant added by hand, such as letting
/// the bot see one more channel, doesn't. That overwrite applies last on the
/// server, so the bot sees the channel whatever else applies.
db.Channel? _ownChannel(
  Iterable<db.Channel> channels,
  String botId,
  BigInt least,
) => channels
    .where(_isBotChannel)
    .where(
      (db.Channel channel) =>
          parseChannelPermissionOverwritesJson(
            channel.permissionOverwritesJson,
          ).any(
            (ChannelOverwriteEntry overwrite) =>
                !overwrite.isRoleType &&
                overwrite.id == botId &&
                (overwrite.allow & least) == least,
          ),
    )
    .firstOrNull;

/// A private channel made for a bot: a text channel or forum everyone else is
/// kept out of, which its permission overwrites let the bot, or one of its
/// roles, see. They apply as on the server: on [everyone]'s permissions in the
/// crew, everyone's overwrite first and the bot's own last. A channel everyone
/// sees is no bot's own here, even if it also lets one of the bot's roles in;
/// only [_ownChannel] takes one, by an overwrite for the bot itself.
db.Channel? _grantedChannel(
  Iterable<db.Channel> channels, {
  required String botId,
  required Set<String> roleIds,
  required BigInt everyone,
}) {
  final BigInt view = BigInt.from(Permission.viewChannel.value);
  return channels.where(_isBotChannel).where((db.Channel channel) {
    final List<ChannelOverwriteEntry> overwrites =
        parseChannelPermissionOverwritesJson(channel.permissionOverwritesJson);
    bool sees(String userId, Set<String> userRoleIds) =>
        (applyChannelOverwriteStage(
              everyone,
              overwrites,
              guildId: channel.guildId,
              userId: userId,
              memberRoleIds: userRoleIds,
              memberRecordPresent: true,
            ) &
            view) !=
        BigInt.zero;
    // No member is '', so this is anyone without a role of their own.
    return !sees('', const <String>{}) && sees(botId, roleIds);
  }).firstOrNull;
}

/// Whether [channel] can be a bot's: a text channel, or the forum an agent
/// gets instead of one.
bool _isBotChannel(db.Channel channel) =>
    channel.type == ChannelType.guildText.wireValue ||
    channel.type == ChannelType.guildForum.wireValue;

// The app hears about the presence of friends and of the member list rows on
// screen, so the list asks the gateway for its bots' as well, and asks again
// whenever the session comes back while it is open (a request sent while
// disconnected is dropped). The subscription outlives the screen until the
// session ends: the gateway tells only subscribers about presence changes, a
// new subscription usually isn't told that a bot is offline, and a presence
// it already sent isn't sent again, so dropping it on close would show a bot
// that went offline meanwhile as online on the next visit. A new session
// starts afresh on both ends.
void _watchPresence(Ref ref, List<SoloCrewBot> bots) {
  final Map<String, List<String>> botIdsByCrew = <String, List<String>>{};
  for (final SoloCrewBot bot in bots) {
    if (bot.crew case final db.Server crew) {
      botIdsByCrew.putIfAbsent(crew.id, () => <String>[]).add(bot.user.id);
    }
  }
  if (botIdsByCrew.isEmpty) {
    return;
  }
  void subscribe() {
    if (!ref.read(gatewayHasAuthTokenProvider)) {
      return;
    }
    try {
      // Read each time: a new session may come with a new connection.
      ref
          .read(gatewayConnectionProvider)
          .sendLazyRequest(
            subscriptions: <String, LazyRequestSubscription>{
              for (final MapEntry<String, List<String>> crew
                  in botIdsByCrew.entries)
                crew.key: LazyRequestSubscription(members: crew.value),
            },
          );
    } on Object catch (e) {
      talker.warning('[SoloCrew] Bot presence request failed: $e');
    }
  }

  subscribe();
  ref.listen<int>(gatewaySessionRecoveryProvider, (_, _) => subscribe());
}

/// Opens SoloCrew settings over the app.
Future<void> showSoloCrewSettings(BuildContext context) =>
    FluxerFullscreenFlow.push<void>(
      context,
      builder: (BuildContext pageContext) => FluxerPushPage(
        title: FluxerLocalizations.of(pageContext).soloCrewSettings,
        useHostedAppBar: false,
        body: const SoloCrewSettingsList(),
      ),
    );

/// SoloCrew settings' content: the user's bots.
class SoloCrewSettingsList extends ConsumerWidget {
  const SoloCrewSettingsList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final FluxerLocalizations l10n = FluxerLocalizations.of(context);
    return ref
        .watch(soloCrewBotsProvider)
        .when(
          skipLoadingOnRefresh: false,
          data: (List<SoloCrewBot> bots) => bots.isEmpty
              ? _Notice(text: l10n.soloCrewSettingsNoBots)
              : ListView(
                  children: <Widget>[
                    for (final SoloCrewBot bot in bots) _BotRow(bot: bot),
                  ],
                ),
          error: (Object error, StackTrace _) => _Notice(
            text: userFacingErrorMessage(error, l10n.networkErrorMessage),
            action: FluxerButton.primary(
              label: l10n.retry,
              onPressed: () => ref.invalidate(soloCrewBotsProvider),
            ),
          ),
          loading: () => const Center(child: FluxerLoadingSpinner()),
        );
  }
}

class _BotRow extends ConsumerWidget {
  const _BotRow({required this.bot});

  final SoloCrewBot bot;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final FluxerLocalizations l10n = FluxerLocalizations.of(context);
    final String id = bot.user.id;
    final db.Server? crew = bot.crew;
    final db.Channel? channel = bot.channel;
    final String status =
        ref.watch(userPresenceProvider(id))?.status ?? 'offline';
    return FluxerListRow(
      leading: FluxerAvatar.userPresence(
        userId: id,
        imageUrl: FluxerMediaUrl.userAvatar(userId: id, hash: bot.user.avatar),
        fallbackText: bot.name,
        // Outside the user's crews the gateway doesn't say if it's online.
        showStatus: crew != null,
      ),
      title: bot.name,
      // The status leads the one-line subtitle, so a long crew name doesn't cut
      // it off, and a screen reader says it too.
      subtitle: crew == null
          ? l10n.soloCrewBotNotInCrew
          : <String>[
              presenceStatusLabel(status, l10n),
              crew.name,
              if (channel != null) '#${channel.name}',
            ].join(' · '),
      onTap: channel == null
          ? null
          : () {
              final ProviderContainer container = ref.container;
              popShellCoveringPages();
              navigateToContentViaContainer(
                container,
                RoutePaths.guildChannel(channel.guildId, channel.id),
              );
            },
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text, this.action});

  final String text;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final Widget? action = this.action;
    return Center(
      child: Padding(
        padding: EdgeInsets.all(context.layout.s4),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Text(
              text,
              textAlign: TextAlign.center,
              style: context.textStyles.bodyMedium.copyWith(
                color: context.colors.textSecondary,
              ),
            ),
            if (action != null) ...<Widget>[
              SizedBox(height: context.layout.s4),
              action,
            ],
          ],
        ),
      ),
    );
  }
}
