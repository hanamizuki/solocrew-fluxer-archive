// SPDX-License-Identifier: AGPL-3.0-or-later

import 'dart:convert';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fluxer_app/l10n/generated/fluxer_localizations.dart';
import 'package:fluxer_app/l10n/solocrew_localizations.dart';

void main() {
  test('crew terminology covers creation, invites and ownership', () {
    final FluxerLocalizations en = lookupSoloCrewLocalizations(
      const Locale('en'),
    );
    final FluxerLocalizations zh = lookupSoloCrewLocalizations(
      const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
    );
    expect(
      en.matureContentAppLockedBody,
      allOf(contains('SoloCrew'), contains('crews')),
    );
    expect(en.addGuildCreateTitle, 'Create a crew');
    expect(en.addGuildCreateSubmit, 'Create crew');
    expect(en.inviteAcceptJoinButton, 'Join crew');
    expect(en.addGuildCreateSingleCommunityBlocked, contains('single crew'));
    expect(zh.addGuildCreateTitle, '建立團隊');
    expect(zh.inviteAcceptJoinButton, '加入團隊');
    expect(zh.addGuildCreateGuidelinesBefore, contains('建立團隊'));
    expect(zh.addGuildCreateGuidelinesLink('SoloCrew'), contains('社群指南'));
    expect(
      en.auditLogChangeRenamedCommunity('Garden Community'),
      allOf(contains('crew'), contains('Garden Community')),
    );
    expect(en.emojiPlutoniumUpsellCommunity(1), contains('crew'));
    expect(en.emojiPlutoniumUpsellCommunity(2), contains('crews'));
  });

  test('every supported locale uses crew wording on the add screen', () {
    for (final Locale locale in FluxerLocalizations.supportedLocales) {
      final FluxerLocalizations upstream = lookupFluxerLocalizations(locale);
      final FluxerLocalizations crew = lookupSoloCrewLocalizations(locale);
      expect(
        crew.addGuildCreateTitle,
        isNot(upstream.addGuildCreateTitle),
        reason: '$locale create',
      );
      expect(
        crew.addGuildJoinTitle,
        isNot(upstream.addGuildJoinTitle),
        reason: '$locale join',
      );
    }

    final FluxerLocalizations fr = lookupSoloCrewLocalizations(
      const Locale('fr'),
    );
    final FluxerLocalizations nb = lookupSoloCrewLocalizations(
      const Locale('nb'),
    );
    final FluxerLocalizations pl = lookupSoloCrewLocalizations(
      const Locale('pl'),
    );
    expect(fr.addGuildCreateTitle, 'Créer une équipe');
    expect(fr.addGuildCreateGuidelinesLink('SoloCrew'), contains('communauté'));
    expect(nb.addGuildCreateTitle, 'Opprett et lag');
    expect(pl.addGuildJoinTitle, 'Dołącz do drużyny');
  });

  test('new localization keys that mention a crew need review', () {
    final RegExp terms = RegExp(
      r'\bcommunit(?:y|ies)\b(?![ -](?:guidelines|team)\b)|'
      '(?:社群|社区)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))',
      caseSensitive: false,
    );
    final String overrides = File(
      'lib/l10n/solocrew_terminology.dart',
    ).readAsStringSync();
    final Set<String> reviewed = RegExp(
      r'@override\s+String (?:get )?(\w+)',
    ).allMatches(overrides).map((Match match) => match.group(1)!).toSet();
    for (final String locale in <String>[
      'en',
      'en_US',
      'en_GB',
      'zh',
      'zh_Hant',
    ]) {
      final Map<String, dynamic> arb =
          jsonDecode(File('lib/l10n/fluxer_$locale.arb').readAsStringSync())
              as Map<String, dynamic>;
      final Iterable<String> unreviewed = arb.entries
          .where(
            (MapEntry<String, dynamic> entry) =>
                !entry.key.startsWith('@') &&
                entry.value is String &&
                terms.hasMatch(entry.value as String),
          )
          .map((MapEntry<String, dynamic> entry) => entry.key)
          .where((String key) => !reviewed.contains(key));
      expect(unreviewed, isEmpty, reason: locale);
    }
  });
}
