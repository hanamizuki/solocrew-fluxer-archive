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
    expect(zh.lookAndFeelGuildSidebarTitle, '團隊側邊欄');
    expect(zh.guildMembersIndexing, '正在為團隊成員建立索引…');
    final FluxerLocalizations zhHans = lookupSoloCrewLocalizations(
      const Locale('zh'),
    );
    expect(zhHans.voiceParticipantMenuCommunityMute, '团队静音');
    expect(zhHans.voiceParticipantTooltipCommunityMuted, '团队静音');
    expect(zhHans.voiceParticipantMenuCommunityDeafen, '团队拒听');
    expect(zhHans.voiceParticipantTooltipCommunityDeafened, '团队拒听');
    expect(zh.voiceParticipantTooltipCommunityMuted, '團隊靜音');
    for (final String country in <String>['US', 'GB']) {
      final FluxerLocalizations english = lookupSoloCrewLocalizations(
        Locale('en', country),
      );
      expect(english.lookAndFeelGuildSidebarTitle, 'Crew sidebar');
      expect(
        english.lookAndFeelCollapseDMsDescription('SoloCrew'),
        contains('crew sidebar'),
      );
    }
    expect(
      lookupSoloCrewLocalizations(
        const Locale('zh'),
      ).lookAndFeelGuildSidebarTitle,
      '团队边栏',
    );
    expect(
      en.auditLogChangeRenamedCommunity('Garden Community'),
      allOf(contains('crew'), contains('Garden Community')),
    );
    expect(en.emojiPlutoniumUpsellCommunity(1), contains('crew'));
    expect(en.emojiPlutoniumUpsellCommunity(2), contains('crews'));
  });

  test('other languages keep upstream wording', () {
    final FluxerLocalizations de = lookupSoloCrewLocalizations(
      const Locale('de'),
    );
    expect(de.embedInviteJoin, 'Community beitreten');
    expect(de.addGuildCreateTitle, 'Community erstellen');
    for (final Locale locale in FluxerLocalizations.supportedLocales) {
      if (locale.languageCode == 'en' || locale.languageCode == 'zh') {
        continue;
      }
      final FluxerLocalizations upstream = lookupFluxerLocalizations(locale);
      final FluxerLocalizations crew = lookupSoloCrewLocalizations(locale);
      expect(
        <String>[
          crew.addGuildCreateTitle,
          crew.addGuildJoinTitle,
          crew.embedInviteJoin,
          crew.lookAndFeelGuildSidebarTitle,
        ],
        <String>[
          upstream.addGuildCreateTitle,
          upstream.addGuildJoinTitle,
          upstream.embedInviteJoin,
          upstream.lookAndFeelGuildSidebarTitle,
        ],
        reason: '$locale',
      );
    }
  });

  test('new localization keys that mention a crew need review', () {
    final RegExp terms = RegExp(
      r'\bcommunit(?:y|ies)\b(?![ -](?:guidelines|team)\b)|\bguild(?= sidebar\b)|'
      '(?:社群|社区|社區)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))|'
      '伺服器(?=側邊欄|成員)|服务器(?=边栏)',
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
