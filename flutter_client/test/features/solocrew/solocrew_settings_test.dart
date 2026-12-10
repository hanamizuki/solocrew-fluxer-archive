// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew settings on the phone
// (lib/features/solocrew/solocrew_settings.dart).

import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:drift/drift.dart' show Value;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:fluxer_app/core/api/fluxer_client_provider.dart';
import 'package:fluxer_app/core/database/fluxer_database.dart';
import 'package:fluxer_app/core/gateway/presence_store.dart';
import 'package:fluxer_app/core/providers/database_provider.dart';
import 'package:fluxer_app/core/providers/gateway/gateway_connection_provider.dart';
import 'package:fluxer_app/core/providers/gateway/gateway_session_recovery_provider.dart';
import 'package:fluxer_app/core/router/fluxer_router.dart';
import 'package:fluxer_app/features/channels/domain/channel.dart'
    show ChannelType;
import 'package:fluxer_app/features/solocrew/solocrew_settings.dart';
import 'package:fluxer_app/l10n/solocrew_localizations.dart';
import 'package:fluxer_app/material_ui.dart';
import 'package:fluxer_dart/export.dart' hide ChannelType, Locale;
import 'package:fluxer_dart/gateway.dart';
import 'package:go_router/go_router.dart';

import '../../helpers/open_test_database.dart';
import '../../helpers/pump_fluxer_app.dart';
import '../../helpers/test_l10n.dart';

const String _crew = '100';
const String _stewardChannel = '101';
const String _denChannel = '102';
const String _annex = '110';
const String _forumChannel = '120';
const String _steward = '201';
const String _writer = '202';
const String _loner = '203';
const String _scout = '204';
const String _builder = '205';
const String _owl = '206';
const String _writerRole = '301';
const int _viewChannel = 1 << 10;
// What the Mac's overwrite lets an agent's bot do in its channel: react,
// view, send, embed, attach and read history.
const int _agentPermissions =
    1 << 6 | _viewChannel | 1 << 11 | 1 << 14 | 1 << 15 | 1 << 16;
final int _forum = ChannelType.guildForum.wireValue;

// An overwrite of the bot's own allowing the agent's permissions, plus
// creating public threads and sending in them: more than the minimum still
// counts.
String _ownOverwrite(String botId) => jsonEncode(<Map<String, Object>>[
  <String, Object>{
    'id': botId,
    'type': 1,
    'allow': '${_agentPermissions | 1 << 35 | 1 << 38}',
    'deny': '0',
  },
]);

ApplicationResponse _application(String botId, String name) =>
    ApplicationResponse(
      id: '1$botId',
      name: name,
      redirectUris: const <String>[],
      botPublic: false,
      botRequireCodeGrant: false,
      bot: ApplicationResponseBot(
        id: botId,
        username: name,
        discriminator: '0001',
        bio: null,
        flags: 0,
      ),
    );

UserPartialResponse _user(String id) => UserPartialResponse(
  id: id,
  username: id,
  discriminator: '0001',
  globalName: null,
  avatar: null,
  avatarColor: null,
  flags: 0,
  bot: true,
);

class _FakeOAuth2 implements OAuth2Api {
  _FakeOAuth2(this.applications, this.failures);

  final List<ApplicationResponse> applications;

  // How many calls fail before one succeeds.
  int failures;

  int calls = 0;

  // Holds the calls back while set.
  Completer<void>? gate;

  @override
  Future<List<ApplicationResponse>> listUserApplications() async {
    calls++;
    await gate?.future;
    if (failures > 0) {
      failures--;
      throw DioException(requestOptions: RequestOptions());
    }
    return applications;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeUsers implements UsersApi {
  _FakeUsers(this.crewsByBot);

  final Map<String, List<String>> crewsByBot;

  int calls = 0;

  @override
  Future<UserProfileFullResponse> getUserProfile({
    required String targetId,
    String? withMutualFriends = 'false',
    String? withMutualGuilds = 'false',
    String? guildId,
  }) async {
    calls++;
    return UserProfileFullResponse(
      user: _user(targetId),
      userProfile: const UserProfileFullResponseUserProfile(
        bio: null,
        pronouns: null,
        banner: null,
        accentColor: null,
      ),
      timezoneOffset: null,
      mutualGuilds: withMutualGuilds != 'true'
          ? null
          : <UserProfileFullResponseMutualGuilds>[
              for (final String crew
                  in crewsByBot[targetId] ?? const <String>[])
                UserProfileFullResponseMutualGuilds(id: crew, nick: null),
            ],
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeGuilds implements GuildsApi {
  _FakeGuilds(this.rolesByBot);

  final Map<String, List<String>> rolesByBot;

  // A bot without roles here stands for a crew that can't be asked.
  @override
  Future<GuildMemberResponse> getGuildMember({
    required String guildId,
    required String userId,
  }) async => GuildMemberResponse(
    user: _user(userId),
    roles:
        rolesByBot[userId] ??
        (throw DioException(requestOptions: RequestOptions())),
    joinedAt: DateTime.utc(2026),
    mute: false,
    deaf: false,
  );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeClient extends FluxerClient {
  _FakeClient({
    List<ApplicationResponse> applications = const <ApplicationResponse>[],
    Map<String, List<String>> crewsByBot = const <String, List<String>>{},
    Map<String, List<String>> rolesByBot = const <String, List<String>>{},
    int failures = 0,
  }) : oAuth2 = _FakeOAuth2(applications, failures),
       users = _FakeUsers(crewsByBot),
       guilds = _FakeGuilds(rolesByBot),
       super(Dio());

  @override
  final OAuth2Api oAuth2;

  @override
  final UsersApi users;

  @override
  final GuildsApi guilds;
}

// Records the presence subscriptions the list asks for.
class _FakeGateway extends Fake implements GatewayConnection {
  final List<Map<String, List<String>?>> sent = <Map<String, List<String>?>>[];

  @override
  void sendLazyRequest({
    required Map<String, LazyRequestSubscription> subscriptions,
  }) {
    sent.add(<String, List<String>?>{
      for (final MapEntry<String, LazyRequestSubscription> guild
          in subscriptions.entries)
        guild.key: guild.value.members,
    });
  }
}

// The user owns just this bot, which is in Garden.
_FakeClient _soleBot(String botId, String name) => _FakeClient(
  applications: <ApplicationResponse>[_application(botId, name)],
  crewsByBot: <String, List<String>>{
    botId: <String>[_crew],
  },
);

_FakeClient _stewardOnly() => _soleBot(_steward, 'Steward');

// A channel in Garden.
Future<void> _channel(
  FluxerDatabase database,
  String id,
  String name, {
  int type = 0,
  int position = 0,
  String? overwrites,
}) => database.channelDao.upsertChannel(
  ChannelsCompanion.insert(
    id: id,
    guildId: _crew,
    name: name,
    type: Value<int>(type),
    position: Value<int>(position),
    permissionOverwritesJson: Value<String?>(overwrites),
  ),
);

Future<FluxerDatabase> _seed() async {
  final FluxerDatabase database = openTestDatabase();
  await database.guildDao.upsertServer(
    ServersCompanion.insert(id: _crew, name: 'Garden'),
  );
  Map<String, Object> overwrite(
    String id, {
    required bool allow,
    int type = 0,
  }) => <String, Object>{
    'id': id,
    'type': type,
    'allow': allow ? '$_viewChannel' : '0',
    'deny': allow ? '0' : '$_viewChannel',
  };
  // Everyone sees these two, so they are no bot's own though the writer's
  // role is let in too: by default, and by an overwrite.
  await _channel(
    database,
    '103',
    'general',
    overwrites: jsonEncode(<Map<String, Object>>[
      overwrite(_writerRole, allow: true),
    ]),
  );
  await _channel(
    database,
    '106',
    'lobby',
    overwrites: jsonEncode(<Map<String, Object>>[
      overwrite(_crew, allow: true),
      overwrite(_writerRole, allow: true),
    ]),
  );
  await _channel(database, _stewardChannel, 'steward');
  // A voice channel named after the writer isn't its channel.
  await _channel(database, '104', 'writer', type: 2);
  // Its role is let in, but the writer itself is shut out.
  await _channel(
    database,
    '105',
    'cellar',
    position: 1,
    overwrites: jsonEncode(<Map<String, Object>>[
      overwrite(_crew, allow: false),
      overwrite(_writerRole, allow: true),
      overwrite(_writer, allow: false, type: 1),
    ]),
  );
  // The writer's private channel: everyone is shut out, its role let in.
  await _channel(
    database,
    _denChannel,
    'den',
    position: 2,
    overwrites: jsonEncode(<Map<String, Object>>[
      overwrite(_crew, allow: false),
      overwrite(_writerRole, allow: true),
    ]),
  );
  return database;
}

Future<void> _settle(WidgetTester tester) async {
  for (int i = 0; i < 5; i++) {
    await tester.pump();
  }
}

Future<GoRouter> _pump(
  WidgetTester tester, {
  required FluxerDatabase database,
  required FluxerClient client,
  Locale locale = kTestLocale,
  List<Override> overrides = const <Override>[],
  Widget child = const Scaffold(body: SoloCrewSettingsList()),
}) async {
  final GoRouter router = GoRouter(
    routes: <RouteBase>[
      GoRoute(
        path: '/',
        builder: (BuildContext _, GoRouterState _) => const SizedBox.shrink(),
      ),
      GoRoute(
        path: '/channels/:guildId/:channelId',
        builder: (BuildContext _, GoRouterState _) => const SizedBox.shrink(),
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    pumpFluxerApp(
      locale: locale,
      overrides: <Override>[
        fluxerDatabaseProvider.overrideWithValue(database),
        fluxerClientProvider.overrideWithValue(client),
        fluxerRouterProvider.overrideWithValue(router),
        ...overrides,
      ],
      child: child,
    ),
  );
  await _settle(tester);
  return router;
}

void main() {
  testWidgets('lists the bots with their crew, channel and presence', (
    WidgetTester tester,
  ) async {
    final FluxerDatabase database = await _seed();
    presenceStoreFor(database).set(_steward, status: 'online');
    await _pump(
      tester,
      database: database,
      client: _FakeClient(
        applications: <ApplicationResponse>[
          _application(_steward, 'Steward'),
          _application(_writer, 'Writer'),
          _application(_loner, 'Loner'),
          _application(_scout, 'Scout'),
        ],
        crewsByBot: <String, List<String>>{
          _steward: <String>[_crew],
          _writer: <String>[_crew],
          // A crew this device doesn't know.
          _loner: <String>['999'],
          // No channel is named after it, and its roles can't be fetched.
          _scout: <String>[_crew],
        },
        rolesByBot: <String, List<String>>{
          _writer: <String>[_writerRole],
        },
      ),
    );

    final String online = testL10n.statusOnline;
    expect(find.text('Steward'), findsOneWidget);
    expect(find.text('$online · Garden · #steward'), findsOneWidget);
    expect(find.text('Writer'), findsOneWidget);
    expect(
      find.text('${testL10n.statusOffline} · Garden · #den'),
      findsOneWidget,
    );
    expect(find.text('Loner'), findsOneWidget);
    expect(find.text(testL10n.soloCrewBotNotInCrew), findsOneWidget);
    expect(find.text('Scout'), findsOneWidget);
    expect(find.text('${testL10n.statusOffline} · Garden'), findsOneWidget);

    presenceStoreFor(database).set(_writer, status: 'online');
    await tester.pump();
    expect(find.text('$online · Garden · #den'), findsOneWidget);
  });

  testWidgets('without bots it says where to set up the Steward', (
    WidgetTester tester,
  ) async {
    await _pump(tester, database: await _seed(), client: _FakeClient());
    expect(find.text(testL10n.soloCrewSettingsNoBots), findsOneWidget);
  });

  testWidgets('after a failure Retry loads the bots again', (
    WidgetTester tester,
  ) async {
    await _pump(
      tester,
      database: await _seed(),
      client: _FakeClient(failures: 1),
    );
    expect(find.text(testL10n.networkErrorMessage), findsOneWidget);

    await tester.tap(find.text(testL10n.retry));
    await _settle(tester);
    expect(find.text(testL10n.soloCrewSettingsNoBots), findsOneWidget);
  });

  testWidgets(
    'a channel named after a bot wins in any of its crews, its exact name first',
    (WidgetTester tester) async {
      final FluxerDatabase database = await _seed();
      await database.guildDao.upsertServer(
        ServersCompanion.insert(id: _annex, name: 'Annex'),
      );
      for (final (String id, String crew, String name)
          in <(String, String, String)>[
            ('111', _annex, 'writer'),
            ('112', _crew, 'buildbot'),
            ('113', _annex, 'build-bot'),
          ]) {
        await database.channelDao.upsertChannel(
          ChannelsCompanion.insert(
            id: id,
            guildId: crew,
            name: name,
            position: Value<int>(int.parse(id)),
          ),
        );
      }
      await _pump(
        tester,
        database: database,
        client: _FakeClient(
          applications: <ApplicationResponse>[
            _application(_writer, 'Writer'),
            _application(_builder, 'build-bot'),
          ],
          crewsByBot: <String, List<String>>{
            // Garden, listed first, has the den granted to the writer's role
            // and #buildbot.
            _writer: <String>[_crew, _annex],
            _builder: <String>[_crew, _annex],
          },
          rolesByBot: <String, List<String>>{
            _writer: <String>[_writerRole],
          },
        ),
      );

      final String offline = testL10n.statusOffline;
      expect(find.text('$offline · Annex · #writer'), findsOneWidget);
      expect(find.text('$offline · Annex · #build-bot'), findsOneWidget);
    },
  );

  testWidgets(
    'finds a channel everyone sees by an overwrite for the bot itself first',
    (WidgetTester tester) async {
      final FluxerDatabase database = await _seed();
      // The scout's channel as the Mac makes an agent's, since renamed:
      // everyone sees it, and an overwrite of the scout's own lets it in with
      // the agent's permissions. It comes after the cellar and the den, which
      // the writer's role, also the scout's here, is let into, and after the
      // lounge, where someone only let the scout see it by hand.
      for (final (String id, String name, int position, int allow)
          in <(String, String, int, int)>[
            ('108', 'lounge', 0, _viewChannel),
            ('107', 'field-notes', 3, _agentPermissions),
          ]) {
        await database.channelDao.upsertChannel(
          ChannelsCompanion.insert(
            id: id,
            guildId: _crew,
            name: name,
            position: Value<int>(position),
            permissionOverwritesJson: Value<String?>(
              jsonEncode(<Map<String, Object>>[
                <String, Object>{
                  'id': _scout,
                  'type': 1,
                  'allow': '$allow',
                  'deny': '0',
                },
              ]),
            ),
          ),
        );
      }
      await _pump(
        tester,
        database: database,
        client: _FakeClient(
          applications: <ApplicationResponse>[_application(_scout, 'Scout')],
          crewsByBot: <String, List<String>>{
            _scout: <String>[_crew],
          },
          rolesByBot: <String, List<String>>{
            _scout: <String>[_writerRole],
          },
        ),
      );

      expect(
        find.text('${testL10n.statusOffline} · Garden · #field-notes'),
        findsOneWidget,
      );
    },
  );

  // The scout has no roles here, so only a name or its own overwrite can make
  // a channel its own.
  testWidgets('finds a forum named after the bot', (WidgetTester tester) async {
    final FluxerDatabase database = await _seed();
    await _channel(database, _forumChannel, 'scout', type: _forum);
    await _pump(tester, database: database, client: _soleBot(_scout, 'Scout'));

    expect(
      find.text('${testL10n.statusOffline} · Garden · #scout'),
      findsOneWidget,
    );
  });

  testWidgets("finds a forum with the bot's own overwrite", (
    WidgetTester tester,
  ) async {
    final FluxerDatabase database = await _seed();
    await _channel(
      database,
      _forumChannel,
      'field-notes',
      type: _forum,
      overwrites: _ownOverwrite(_scout),
    );
    await _pump(tester, database: database, client: _soleBot(_scout, 'Scout'));

    expect(
      find.text('${testL10n.statusOffline} · Garden · #field-notes'),
      findsOneWidget,
    );
  });

  testWidgets(
    'prefers the forum named after the bot over its renamed old channel',
    (WidgetTester tester) async {
      final FluxerDatabase database = await _seed();
      // An agent moved to a forum: its old text channel, renamed and listed
      // first, keeps the bot's overwrite; the forum has the overwrite and the
      // name.
      await _channel(
        database,
        '121',
        'night-owl-old',
        overwrites: _ownOverwrite(_owl),
      );
      await _channel(
        database,
        _forumChannel,
        'Night Owl',
        type: _forum,
        position: 1,
        overwrites: _ownOverwrite(_owl),
      );
      await _pump(
        tester,
        database: database,
        client: _soleBot(_owl, 'Night Owl'),
      );

      expect(
        find.text('${testL10n.statusOffline} · Garden · #Night Owl'),
        findsOneWidget,
      );
    },
  );

  testWidgets("prefers the bot's own channel to a forum with the same name", (
    WidgetTester tester,
  ) async {
    final FluxerDatabase database = await _seed();
    // Someone's forum came first; the Mac then made the scout's channel with
    // the same name and the scout's own overwrite.
    await _channel(database, _forumChannel, 'scout', type: _forum);
    await _channel(
      database,
      '121',
      'scout',
      position: 1,
      overwrites: _ownOverwrite(_scout),
    );
    final GoRouter router = await _pump(
      tester,
      database: database,
      client: _soleBot(_scout, 'Scout'),
    );
    await tester.tap(find.text('Scout'));
    await tester.pump();
    expect(
      router.routeInformationProvider.value.uri.path,
      '/channels/$_crew/121',
    );
  });

  testWidgets(
    "finds a renamed Steward's private channel before one named after it",
    (WidgetTester tester) async {
      final FluxerDatabase database = await _seed();
      // Someone's channel has the Steward's new name, and comes first; the Mac
      // keeps the Steward's #steward from the crew but for its owner and bot.
      await _channel(database, '121', 'atlas');
      await _channel(
        database,
        '122',
        'steward',
        position: 1,
        overwrites: jsonEncode(<Map<String, Object>>[
          <String, Object>{
            'id': _crew,
            'type': 0,
            'allow': '0',
            'deny': '$_viewChannel',
          },
          <String, Object>{
            'id': '900',
            'type': 1,
            'allow': '$_agentPermissions',
            'deny': '0',
          },
          <String, Object>{
            'id': _steward,
            'type': 1,
            'allow': '${_agentPermissions | 1 << 35 | 1 << 38}',
            'deny': '0',
          },
        ]),
      );
      final GoRouter router = await _pump(
        tester,
        database: database,
        client: _soleBot(_steward, 'Atlas'),
      );
      await tester.tap(find.text('Atlas'));
      await tester.pump();
      expect(
        router.routeInformationProvider.value.uri.path,
        '/channels/$_crew/122',
      );
    },
  );

  testWidgets(
    "keeps an older Steward's #steward before a channel granted to it by hand",
    (WidgetTester tester) async {
      final FluxerDatabase database = await _seed();
      // Someone let the Steward read and write in another channel, listed
      // first, without the thread permissions the Mac's overwrite has; its
      // #steward, made before the Mac kept it private, has no overwrite.
      await _channel(
        database,
        '121',
        'ops',
        position: -1,
        overwrites: jsonEncode(<Map<String, Object>>[
          <String, Object>{
            'id': _steward,
            'type': 1,
            'allow': '$_agentPermissions',
            'deny': '0',
          },
        ]),
      );
      await _pump(tester, database: database, client: _stewardOnly());

      expect(
        find.text('${testL10n.statusOffline} · Garden · #steward'),
        findsOneWidget,
      );
    },
  );

  testWidgets('still skips a voice channel named after the bot', (
    WidgetTester tester,
  ) async {
    final FluxerDatabase database = await _seed();
    await _channel(
      database,
      '121',
      'scout',
      type: ChannelType.guildVoice.wireValue,
    );
    await _pump(tester, database: database, client: _soleBot(_scout, 'Scout'));

    expect(find.text('${testL10n.statusOffline} · Garden'), findsOneWidget);
  });

  testWidgets('after an account switch it loads for the new account only', (
    WidgetTester tester,
  ) async {
    final _FakeClient client = _stewardOnly();
    final _FakeOAuth2 applications = client.oAuth2 as _FakeOAuth2;
    final _FakeUsers users = client.users as _FakeUsers;
    applications.gate = Completer<void>();
    await _pump(
      tester,
      database: await _seed(),
      client: client,
      overrides: <Override>[
        currentUserIdProvider.overrideWith(CurrentUserId.new),
      ],
    );

    // The first account's list is still on its way when the account changes.
    ProviderScope.containerOf(
      tester.element(find.byType(SoloCrewSettingsList)),
    ).read(currentUserIdProvider.notifier).set('2');
    await tester.pump();
    applications.gate!.complete();
    await _settle(tester);

    expect(applications.calls, 2);
    expect(users.calls, 1);
    expect(find.text('Steward'), findsOneWidget);
  });

  testWidgets('says it in Traditional Chinese', (WidgetTester tester) async {
    const Locale zhHant = Locale.fromSubtags(
      languageCode: 'zh',
      scriptCode: 'Hant',
    );
    await _pump(
      tester,
      database: await _seed(),
      client: _FakeClient(),
      locale: zhHant,
    );
    expect(find.text('在 Mac 上的「SoloCrew 設定」設定好小精靈，它就會出現在這裡。'), findsOneWidget);
    expect(lookupSoloCrewLocalizations(zhHant).soloCrewSettings, 'SoloCrew 設定');
    expect(
      lookupSoloCrewLocalizations(zhHant).soloCrewBotNotInCrew,
      '不在你的任何團隊裡',
    );
  });

  testWidgets('tapping a bot opens its channel', (WidgetTester tester) async {
    final GoRouter router = await _pump(
      tester,
      database: await _seed(),
      client: _stewardOnly(),
    );
    await tester.tap(find.text('Steward'));
    await tester.pump();
    expect(
      router.routeInformationProvider.value.uri.path,
      '/channels/$_crew/$_stewardChannel',
    );
  });

  testWidgets('tapping a forum bot opens its channel route', (
    WidgetTester tester,
  ) async {
    final FluxerDatabase database = await _seed();
    await _channel(database, _forumChannel, 'scout', type: _forum);
    final GoRouter router = await _pump(
      tester,
      database: database,
      client: _soleBot(_scout, 'Scout'),
    );
    await tester.tap(find.text('Scout'));
    await tester.pump();
    expect(
      router.routeInformationProvider.value.uri.path,
      '/channels/$_crew/$_forumChannel',
    );
  });

  testWidgets('subscribes to the presence of the bots for the session', (
    WidgetTester tester,
  ) async {
    final _FakeGateway gateway = _FakeGateway();
    final ValueNotifier<bool> open = ValueNotifier<bool>(true);
    addTearDown(open.dispose);
    await _pump(
      tester,
      database: await _seed(),
      client: _stewardOnly(),
      overrides: <Override>[
        gatewayHasAuthTokenProvider.overrideWithValue(true),
        gatewayConnectionProvider.overrideWithValue(gateway),
      ],
      child: Scaffold(
        body: ValueListenableBuilder<bool>(
          valueListenable: open,
          builder: (BuildContext _, bool isOpen, Widget? _) =>
              isOpen ? const SoloCrewSettingsList() : const SizedBox.shrink(),
        ),
      ),
    );
    final Map<String, List<String>?> watch = <String, List<String>?>{
      _crew: <String>[_steward],
    };
    expect(gateway.sent, <Map<String, List<String>?>>[watch]);

    // A new or resumed gateway session asks again.
    final ProviderContainer container = ProviderScope.containerOf(
      tester.element(find.byType(SoloCrewSettingsList)),
    );
    container.read(gatewaySessionRecoveryProvider.notifier).bump();
    expect(gateway.sent, <Map<String, List<String>?>>[watch, watch]);

    // Closing the screen keeps the subscription.
    open.value = false;
    await tester.pump();
    expect(container.read(soloCrewBotsProvider.exists), isFalse);
    expect(gateway.sent, hasLength(2));
  });
}
