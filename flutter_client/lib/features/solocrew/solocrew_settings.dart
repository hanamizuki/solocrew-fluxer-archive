// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew settings on the phone. On the Mac they set up and run agents
// on that Mac; the phone only shows what the server knows, so the screen works
// while the Mac is off: the bots the user owns, the crew and channel each one
// is in, and whether it is online. Nothing here changes the Mac or the bots.

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:fluxer_app/core/api/fluxer_client_provider.dart';
import 'package:fluxer_app/core/database/fluxer_database.dart' as db;
import 'package:fluxer_app/core/media/fluxer_media_url.dart';
import 'package:fluxer_app/core/permissions/channel_permission_resolver.dart';
import 'package:fluxer_app/core/permissions/permission.dart';
import 'package:fluxer_app/core/providers/database_provider.dart';
import 'package:fluxer_app/core/providers/gateway/gateway_connection_provider.dart';
import 'package:fluxer_app/core/providers/gateway/gateway_session_recovery_provider.dart';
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

/// A bot the user owns, with the crew and channel it is in, if any.
typedef SoloCrewBot = ({
  String id,
  String name,
  String? avatar,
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
      // What GET /oauth2/applications/@me lists for a user session; the SDK
      // decodes that list from this route.
      final List<ApplicationResponse> applications = await client.oAuth2
          .listUserApplications();
      final List<SoloCrewBot> bots = await Future.wait(<Future<SoloCrewBot>>[
        for (final ApplicationResponse application in applications)
          if (application.bot case final ApplicationResponseBot bot)
            _locate(client, database, application.name, bot),
      ]);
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
  for (final db.Server crew in crews) {
    final List<db.Channel> channels = await database.channelDao.getChannels(
      crew.id,
    );
    final db.Channel? channel =
        soloCrewNamedChannel(channels, <String>[name, bot.username]) ??
        soloCrewGrantedChannel(
          channels,
          botId: bot.id,
          roleIds: (await client.guilds.getGuildMember(
            guildId: crew.id,
            userId: bot.id,
          )).roles.toSet(),
        );
    if (channel != null) {
      return (
        id: bot.id,
        name: name,
        avatar: bot.avatar,
        crew: crew,
        channel: channel,
      );
    }
  }
  return (
    id: bot.id,
    name: name,
    avatar: bot.avatar,
    crew: crews.firstOrNull,
    channel: null,
  );
}

/// The text channel named after a bot, the way SoloCrew names the Steward's
/// (`steward`) and an agent's channels. Names compare by their letters and
/// digits, since the server lowercases channel names and drops punctuation.
db.Channel? soloCrewNamedChannel(
  Iterable<db.Channel> channels,
  Iterable<String> names,
) {
  String letters(String name) => name.toLowerCase().replaceAll(
    RegExp(r'[^\p{L}\p{N}]', unicode: true),
    '',
  );
  final Set<String> wanted = <String>{
    for (final String name in names) letters(name),
  }..remove('');
  return channels
      .where(_isText)
      .where((db.Channel channel) => wanted.contains(letters(channel.name)))
      .firstOrNull;
}

/// The text channel whose permission overwrites let a bot, or one of its
/// roles, see it: a private channel made for the bot.
db.Channel? soloCrewGrantedChannel(
  Iterable<db.Channel> channels, {
  required String botId,
  required Set<String> roleIds,
}) {
  final BigInt view = BigInt.from(Permission.viewChannel.value);
  return channels.where(_isText).where((db.Channel channel) {
    return parseChannelPermissionOverwritesJson(
      channel.permissionOverwritesJson,
    ).any(
      (ChannelOverwriteEntry overwrite) =>
          (overwrite.allow & view) != BigInt.zero &&
          (overwrite.isRoleType
              ? roleIds.contains(overwrite.id)
              : overwrite.id == botId),
    );
  }).firstOrNull;
}

bool _isText(db.Channel channel) =>
    channel.type == ChannelType.guildText.wireValue;

// The app hears about the presence of friends and of the member list rows on
// screen, so while the list is open it asks the gateway for its bots' too. A
// request sent while disconnected is dropped, and a new session starts without
// it, so it goes again whenever the session comes back.
void _watchPresence(Ref ref, List<SoloCrewBot> bots) {
  final Map<String, List<String>> botIdsByCrew = <String, List<String>>{};
  for (final SoloCrewBot bot in bots) {
    if (bot.crew case final db.Server crew) {
      botIdsByCrew.putIfAbsent(crew.id, () => <String>[]).add(bot.id);
    }
  }
  if (botIdsByCrew.isEmpty || !ref.read(gatewayHasAuthTokenProvider)) {
    return;
  }
  final GatewayConnection gateway = ref.read(gatewayConnectionProvider);
  void subscribe({required bool watching}) {
    try {
      gateway.sendLazyRequest(
        subscriptions: <String, LazyRequestSubscription>{
          for (final MapEntry<String, List<String>> crew
              in botIdsByCrew.entries)
            crew.key: LazyRequestSubscription(
              members: watching ? crew.value : const <String>[],
            ),
        },
      );
    } on Object catch (e) {
      talker.warning('[SoloCrew] Bot presence request failed: $e');
    }
  }

  subscribe(watching: true);
  ref
    ..listen<int>(
      gatewaySessionRecoveryProvider,
      (_, _) => subscribe(watching: true),
    )
    ..onDispose(() => subscribe(watching: false));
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
          error: (Object _, StackTrace _) => _Notice(
            text: l10n.networkErrorMessage,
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
    final db.Server? crew = bot.crew;
    final db.Channel? channel = bot.channel;
    // Outside the user's crews the gateway doesn't tell whether it's online.
    final String? status = crew == null
        ? null
        : ref.watch(userPresenceProvider(bot.id))?.status ?? 'offline';
    return FluxerListRow(
      leading: FluxerAvatar.userPresence(
        userId: bot.id,
        imageUrl: FluxerMediaUrl.userAvatar(userId: bot.id, hash: bot.avatar),
        fallbackText: bot.name,
        showStatus: status != null,
      ),
      title: bot.name,
      subtitle: switch ((crew, channel)) {
        (null, _) => l10n.soloCrewBotNotInCrew,
        (final db.Server crew, null) => crew.name,
        (final db.Server crew, final db.Channel channel) =>
          '${crew.name} · #${channel.name}',
      },
      trailing: status == null
          ? null
          : Text(
              presenceStatusLabel(status, l10n),
              style: context.textStyles.bodySmall.copyWith(
                color: context.colors.textSecondary,
              ),
            ),
      onTap: crew == null || channel == null
          ? null
          : () {
              final ProviderContainer container = ProviderScope.containerOf(
                context,
              );
              popShellCoveringPages();
              navigateToContentViaContainer(
                container,
                RoutePaths.guildChannel(crew.id, channel.id),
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
