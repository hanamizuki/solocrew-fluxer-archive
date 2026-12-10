// fork: SoloCrew branding (lib/l10n/solocrew_localizations.dart).

import 'dart:convert';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fluxer_app/core/instance/instance_constants.dart';
import 'package:fluxer_app/core/instance/instance_endpoint_normalizer.dart';
import 'package:fluxer_app/l10n/fluxer_localizations_delegates.dart';
import 'package:fluxer_app/l10n/generated/fluxer_localizations.dart';
import 'package:fluxer_app/l10n/solocrew_localizations.dart';

typedef _Message = String Function(FluxerLocalizations l10n);

typedef _MessageWithValue =
    String Function(FluxerLocalizations l10n, String value);

// Of those, the ones that take a value: an instance's name or domain, a sound
// processor, a sign-in method. The value isn't rebranded.
final Map<String, _MessageWithValue> _rebrandedWithValue =
    <String, _MessageWithValue>{
      'audioAndVideoExternalProcessorWarning':
          (FluxerLocalizations l, String v) =>
              l.audioAndVideoExternalProcessorWarning(v),
      'instanceOutdatedForClient': (FluxerLocalizations l, String v) =>
          l.instanceOutdatedForClient(v),
      'instanceRequiresNewerClient': (FluxerLocalizations l, String v) =>
          l.instanceRequiresNewerClient(v),
      'instanceInsecureConnection': (FluxerLocalizations l, String v) =>
          l.instanceInsecureConnection(v),
      'appLockRowDescriptionWithBiometric': (FluxerLocalizations l, String v) =>
          l.appLockRowDescriptionWithBiometric(v),
      'systemPermissionMicrophoneMessage': (FluxerLocalizations l, String v) =>
          l.systemPermissionMicrophoneMessage(v),
      'systemPermissionCameraMessage': (FluxerLocalizations l, String v) =>
          l.systemPermissionCameraMessage(v),
    };

// Messages where "Fluxer" means this app or the server it talks to.
final Map<String, _Message> _rebranded = <String, _Message>{
  'gatewayOfflineToast': (FluxerLocalizations l) => l.gatewayOfflineToast,
  'matureContentAppLockedBody': (FluxerLocalizations l) =>
      l.matureContentAppLockedBody,
  'ageRangeUnderMinimumTitle': (FluxerLocalizations l) =>
      l.ageRangeUnderMinimumTitle,
  'ageRangeUnderMinimumBody': (FluxerLocalizations l) =>
      l.ageRangeUnderMinimumBody,
  'ageRangeUnderMinimumBodyGoogle': (FluxerLocalizations l) =>
      l.ageRangeUnderMinimumBodyGoogle,
  'ageRangeUnlockBody': (FluxerLocalizations l) => l.ageRangeUnlockBody,
  'ageRangeUnlockBodyGoogle': (FluxerLocalizations l) =>
      l.ageRangeUnlockBodyGoogle,
  'ageRangeUnlockUnderAdult': (FluxerLocalizations l) =>
      l.ageRangeUnlockUnderAdult,
  'ageRangeUnlockUnderAdultGoogle': (FluxerLocalizations l) =>
      l.ageRangeUnlockUnderAdultGoogle,
  'ageRangeUnlockFailed': (FluxerLocalizations l) => l.ageRangeUnlockFailed,
  'ageRangeUnlockDateOfBirthRequired': (FluxerLocalizations l) =>
      l.ageRangeUnlockDateOfBirthRequired,
  'sensitiveContentAppLockedHint': (FluxerLocalizations l) =>
      l.sensitiveContentAppLockedHint,
  'appIconAndroidChangeDescription': (FluxerLocalizations l) =>
      l.appIconAndroidChangeDescription,
  'observabilityReportingConsentSubtitle': (FluxerLocalizations l) =>
      l.observabilityReportingConsentSubtitle,
  'assistantNeedsLogin': (FluxerLocalizations l) => l.assistantNeedsLogin,
  'assistantNotFound': (FluxerLocalizations l) => l.assistantNotFound,
  'assistantFailed': (FluxerLocalizations l) => l.assistantFailed,
  'assistantOkOpened': (FluxerLocalizations l) => l.assistantOkOpened,
  'appLockSettingDescription': (FluxerLocalizations l) =>
      l.appLockSettingDescription,
  'appLockTurnOffConfirmBody': (FluxerLocalizations l) =>
      l.appLockTurnOffConfirmBody,
  'appLockUnlockTitle': (FluxerLocalizations l) => l.appLockUnlockTitle,
  'appLockBiometricReason': (FluxerLocalizations l) => l.appLockBiometricReason,
  'appLockRowDescription': (FluxerLocalizations l) => l.appLockRowDescription,
  'appLockRowDescriptionEnabledImmediately': (FluxerLocalizations l) =>
      l.appLockRowDescriptionEnabledImmediately,
  'reconnectingTitle': (FluxerLocalizations l) => l.reconnectingTitle,
  for (final MapEntry<String, _MessageWithValue> message
      in _rebrandedWithValue.entries)
    message.key: (FluxerLocalizations l) => message.value(l, 'Acme'),
};

// Messages that name Fluxer's own services or files, so they keep the name:
// the error tracker, the push relay, Plutonium, Fluxer Labs and releases, the
// official instance, the Google Play app, the fluxer-verification file and the
// app privacy policy, which is Fluxer's, about data Fluxer receives.
const Set<String> _keepFluxer = <String>{
  'advancedCrashReportingDescription',
  'advancedCrashReportingSectionDescription',
  'connectionSaveTokenDialogTitle',
  'connectionTokenSavedToast',
  'notificationsPushDeliveryRelayLabel',
  'notificationsPushRelayConsentLabel',
  'notificationsPushRelaySectionDescription',
  'observabilityReportingConsentBody',
  'operatorPassLabsDescription',
  'operatorPassLabsTitle',
  'operatorPassWallReleaseListDescription',
  'premiumClaimAccountToPurchase',
  'premiumCompletePaymentBody',
  'premiumDisclaimerRefund',
  'premiumExistingSubscriptionBody',
  'premiumVerifyEmailToPurchase',
  'pushRelayConsentDescription',
  'resetToDefaultInstance', // SoloCrew in builds that open on our server
  'sensitiveContentInstallFromPlayHint',
  'storePlutoniumAlreadySubscribed',
  'storePlutoniumDonatePrompt',
  'storePlutoniumHighlightsLead',
  'storePlutoniumOwnedByOtherAccount',
  'storePlutoniumTagFootnote',
  'userSettingsJoinFluxerLabs',
  'userSettingsNavFluxerAppPrivacyPolicy',
  'userSettingsNavFluxerPlutonium',
};

void main() {
  test('every app locale loads the rebranded messages', () {
    for (final Locale locale in FluxerLocalizations.supportedLocales) {
      final FluxerLocalizations branded = lookupSoloCrewLocalizations(locale);
      expect(branded, isA<SoloCrewProductName>(), reason: '$locale');
      expect(
        branded.localeName,
        lookupFluxerLocalizations(locale).localeName,
        reason: '$locale',
      );
    }
  });

  test('the app is called SoloCrew in every locale', () {
    for (final Locale locale in FluxerLocalizations.supportedLocales) {
      final FluxerLocalizations upstream = lookupFluxerLocalizations(locale);
      final FluxerLocalizations branded = lookupSoloCrewLocalizations(locale);
      for (final MapEntry<String, _Message> message in _rebranded.entries) {
        // The terminology suite checks the message that also renames crews.
        if (message.key != 'matureContentAppLockedBody') {
          expect(
            message.value(branded),
            message.value(upstream).replaceAll('Fluxer', 'SoloCrew'),
            reason: '$locale ${message.key}',
          );
        }
        expect(
          message.value(branded),
          isNot(contains('Fluxer')),
          reason: '$locale ${message.key}',
        );
      }
    }
  });

  test('a name put into a message keeps its own words', () {
    for (final Locale locale in FluxerLocalizations.supportedLocales) {
      final FluxerLocalizations branded = lookupSoloCrewLocalizations(locale);
      for (final MapEntry<String, _MessageWithValue> message
          in _rebrandedWithValue.entries) {
        expect(
          message.value(branded, 'Fluxer Community'),
          message.value(branded, 'Acme').replaceAll('Acme', 'Fluxer Community'),
          reason: '$locale ${message.key}',
        );
      }
    }
  });

  // Also run with --dart-define=FLUXER_BASE_URL=https://chat.example.com/api,
  // like a build from fork/ios-ota.sh, which opens on that instance.
  test('the instance field suggests the default instance, as one types it', () {
    final String? input = buildDefaultInstanceInput;
    expect(
      input,
      InstanceConstants.buildDefaultApiBaseUrl.isEmpty
          ? isNull
          : 'chat.example.com',
    );
    for (final Locale locale in FluxerLocalizations.supportedLocales) {
      final FluxerLocalizations upstream = lookupFluxerLocalizations(locale);
      final FluxerLocalizations branded = lookupSoloCrewLocalizations(locale);
      for (final _Message message in <_Message>[
        (FluxerLocalizations l) => l.instanceUrlPlaceholder,
        (FluxerLocalizations l) => l.instanceUrlHelper,
      ]) {
        // The swap in a build with FLUXER_BASE_URL relies on every translation
        // naming it as written.
        expect(
          message(upstream),
          contains(InstanceConstants.defaultInstanceInputUrl),
          reason: '$locale',
        );
        if (input == null) {
          expect(message(branded), message(upstream), reason: '$locale');
        } else {
          expect(message(branded), contains(input), reason: '$locale');
          expect(
            message(branded),
            isNot(contains('fluxer.com')),
            reason: '$locale',
          );
        }
      }
    }
  });

  test('the app loads its messages through the branded delegate', () async {
    expect(
      fluxerLocalizationsDelegates
          .whereType<LocalizationsDelegate<FluxerLocalizations>>(),
      <LocalizationsDelegate<FluxerLocalizations>>[
        soloCrewLocalizationsDelegate,
      ],
    );
    expect(
      (await soloCrewLocalizationsDelegate.load(
        const Locale('en'),
      )).appLockUnlockTitle,
      'Unlock SoloCrew',
    );
  });

  // Fails when an upstream update adds or changes a message that says Fluxer:
  // add it to _rebranded and the mixin, or to _keepFluxer.
  test('every catalog message that says Fluxer has been decided on', () {
    final Set<String> sayFluxer = <String>{};
    for (final FileSystemEntity file in Directory('lib/l10n').listSync()) {
      if (!file.path.endsWith('.arb')) {
        continue;
      }
      final Map<String, dynamic> arb =
          jsonDecode(File(file.path).readAsStringSync())
              as Map<String, dynamic>;
      for (final MapEntry<String, dynamic> entry in arb.entries) {
        final Object? value = entry.value;
        if (!entry.key.startsWith('@') &&
            value is String &&
            value.contains('Fluxer')) {
          sayFluxer.add(entry.key);
        }
      }
    }
    // Guards against passing because no catalog was read.
    expect(sayFluxer, contains('appLockUnlockTitle'));
    expect(
      sayFluxer.difference(<String>{..._rebranded.keys, ..._keepFluxer}),
      isEmpty,
    );
  });
}
