// SPDX-License-Identifier: AGPL-3.0-or-later

part of 'solocrew_localizations.dart';

// fork: messages of SoloCrew's own screens, which upstream's catalogs don't
// have. Like the Mac app's, they are translated into Traditional Chinese;
// other languages show the English.
extension SoloCrewMessages on FluxerLocalizations {
  bool get _traditionalChinese => localeName == 'zh_Hant';

  /// The community rail's gear and the screen it opens, named like the Mac
  /// app's button.
  String get soloCrewSettings =>
      _traditionalChinese ? 'SoloCrew 設定' : 'SoloCrew settings';

  /// SoloCrew settings for an account that owns no bots.
  String get soloCrewSettingsNoBots => _traditionalChinese
      ? '在 Mac 上的「SoloCrew 設定」設定好小精靈，它就會出現在這裡。'
      : 'Set up the Steward in SoloCrew settings on a Mac, and it will show '
            'up here.';

  /// Where a bot is when it is in none of the user's crews.
  String get soloCrewBotNotInCrew =>
      _traditionalChinese ? '不在你的任何團隊裡' : 'Not in any of your crews';
}
