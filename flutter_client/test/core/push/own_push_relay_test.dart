// fork: what a build for our own server does with message pushes
// ("Push notifications" in fork/README.md). It needs the define fork/ios-ota.sh
// passes, so run it as
//   flutter test --dart-define=SOLOCREW_PUSH_RELAY_ORIGIN=https://chat.example.org \
//     test/core/push/own_push_relay_test.dart
// Without the define it is skipped; the upstream tests beside it cover that build.
import 'package:flutter_test/flutter_test.dart';
import 'package:fluxer_app/core/build/push_provider_kind.dart';
import 'package:fluxer_app/core/push/delivery/display.dart';
import 'package:fluxer_app/core/push/relay_consent/push_relay_consent_logic.dart';
import 'package:fluxer_app/core/push/relay_consent/push_relay_consent_provider.dart';
import 'package:fluxer_app/core/push/web_push/web_push_relay.dart';

void main() {
  test(
    'message pushes register with our server and need no relay consent',
    () {
      final String url = apnsRelayUrl(
        appId: 'stable',
        environment: 'development',
        deviceTokenHex: 'ab12',
      );
      // The path the server's own-relay shortcut parses (own_relay.rs).
      expect(url, '$kOwnPushRelayOrigin/relay/v1/apns/stable/development/ab12');
      expect(isFluxerPushRelayUrl(url), isFalse);
      expect(
        isPushRelayConsentRequired(
          relayUrl: url,
          isConsentGranted: false,
          isOfficialInstance: false,
        ),
        isFalse,
      );
      // No "Use the Fluxer push relay" switch in Notifications settings, and
      // its status row says "Not used", even with consent left over.
      expect(pushRelayConsentIsAvailable(), isFalse);
      expect(
        resolveFluxerRelayDeliveryStatus(
          kind: PushProviderKind.apple,
          isOfficialInstance: false,
          relayConsentGranted: true,
        ),
        FluxerRelayDeliveryStatus.notUsed,
      );
    },
    skip: usesOwnApnsRelay
        ? false
        : 'needs --dart-define=SOLOCREW_PUSH_RELAY_ORIGIN=<https origin>',
  );
}
