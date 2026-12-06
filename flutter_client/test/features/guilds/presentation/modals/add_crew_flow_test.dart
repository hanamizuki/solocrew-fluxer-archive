// SPDX-License-Identifier: AGPL-3.0-or-later

import 'dart:async';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fluxer_app/core/providers/instance/well_known_provider.dart';
import 'package:fluxer_app/features/guilds/presentation/modals/add_guild_modal.dart';
import 'package:fluxer_app/features/settings/providers/view_models/user_settings_view_model.dart';
import 'package:fluxer_app/material_ui.dart';

import '../../../../helpers/fake_well_known.dart';
import '../../../../helpers/message_item_test_overrides.dart';
import '../../../../helpers/pump_fluxer_app.dart';

void main() {
  const Locale french = Locale('fr');
  const String open = 'Open add menu';

  for (final (String action, String heading, bool verified)
      in <(String, String, bool)>[
        ('Créer une équipe', 'Nom de l’équipe', true),
        ('Rejoindre l’équipe', 'Rejoindre une équipe', true),
        ('Créer une équipe', 'Vérifiez votre e-mail', false),
        if (!Platform.isIOS)
          ('Importer un modèle Discord', 'URL du modèle', true),
      ]) {
    testWidgets('add crew shows $heading after tapping $action', (
      tester,
    ) async {
      await tester.pumpWidget(
        pumpFluxerApp(
          locale: french,
          overrides: [
            wellKnownProvider.overrideWith(FakeWellKnown.new),
            userSettingsViewModelProvider.overrideWithValue(
              kMessageItemTestUserSettings.copyWith(
                email: 'member@example.test',
                verified: verified,
                isProfileLoaded: true,
              ),
            ),
          ],
          child: Scaffold(
            body: Consumer(
              builder: (BuildContext context, WidgetRef ref, Widget? child) =>
                  TextButton(
                    onPressed: () => unawaited(showAddGuildModal(context, ref)),
                    child: const Text(open),
                  ),
            ),
          ),
        ),
      );

      await tester.tap(find.text(open));
      await pumpFluxerFrames(tester);
      expect(find.text('Ajouter une équipe'), findsOneWidget);

      await tester.tap(find.text(action));
      await pumpFluxerFrames(tester);
      expect(find.text(heading), findsOneWidget);
    });
  }
}
