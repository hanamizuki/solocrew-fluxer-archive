// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the community rail's SoloCrew settings gear
// (lib/features/guilds/presentation/widgets/guild_navbar.dart).

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fluxer_app/core/api/fluxer_client_provider.dart';
import 'package:fluxer_app/core/database/fluxer_database.dart';
import 'package:fluxer_app/core/providers/database_provider.dart';
import 'package:fluxer_app/features/guilds/presentation/widgets/guild_navbar.dart';
import 'package:fluxer_app/l10n/solocrew_localizations.dart';
import 'package:fluxer_app/material_ui.dart';
import 'package:fluxer_dart/export.dart' hide ChannelType;

import '../../../../helpers/open_test_database.dart';
import '../../../../helpers/pump_fluxer_app.dart';
import '../../../../helpers/test_l10n.dart';

class _NoApplications implements OAuth2Api {
  @override
  Future<List<ApplicationResponse>> listUserApplications() async =>
      const <ApplicationResponse>[];

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeClient extends FluxerClient {
  _FakeClient() : super(Dio());

  @override
  final OAuth2Api oAuth2 = _NoApplications();
}

void main() {
  testWidgets('the gear after add-a-crew opens SoloCrew settings', (
    WidgetTester tester,
  ) async {
    final FluxerDatabase database = openTestDatabase();
    await tester.pumpWidget(
      pumpFluxerApp(
        overrides: [
          fluxerDatabaseProvider.overrideWithValue(database),
          fluxerClientProvider.overrideWithValue(_FakeClient()),
        ],
        child: const Scaffold(body: Row(children: <Widget>[GuildNavbar()])),
      ),
    );
    await pumpFluxerFramesQuick(tester);

    final Finder addCrew = find.bySemanticsLabel(
      testL10n.guildNavbarAddCommunity,
    );
    final Finder gear = find.bySemanticsLabel(testL10n.soloCrewSettings);
    final Finder help = find.bySemanticsLabel(testL10n.guildNavbarHelp);
    expect(gear, findsOneWidget);
    expect(
      tester.getCenter(gear).dy,
      greaterThan(tester.getCenter(addCrew).dy),
    );
    expect(tester.getCenter(help).dy, greaterThan(tester.getCenter(gear).dy));

    await tester.tap(gear);
    await pumpFluxerFramesQuick(tester);
    expect(find.text(testL10n.soloCrewSettings), findsOneWidget);
    expect(find.text(testL10n.soloCrewSettingsNoBots), findsOneWidget);
  });
}
