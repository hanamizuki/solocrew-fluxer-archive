const String kPushRelayOrigin = 'https://push.fluxer.com';

const String kPushRelayNoticeUrl = 'https://fluxer.com/push-relay';

// fork: Fluxer's relay sends with the Fluxer team's APNs key, which can't reach
// an app signed by another team. A build for our own server names the server
// itself as the relay for message pushes (SOLOCREW_PUSH_RELAY_ORIGIN, the
// server's https origin, set by fork/ios-ota.sh). The server lists that host in
// FLUXER_PUSH_SERVICE_OWN_RELAY_HOSTS and sends those pushes itself, with its
// own APNs key (fluxer_push/src/providers/own_relay.rs). Fluxer's relay is never
// involved, so these builds ask for no relay consent and register no VoIP push,
// which that shortcut doesn't carry.
// ignore: do_not_use_environment -- compile-time build config
const String kOwnPushRelayOrigin = String.fromEnvironment(
  'SOLOCREW_PUSH_RELAY_ORIGIN',
);

bool get usesOwnApnsRelay => kOwnPushRelayOrigin.isNotEmpty;

String fcmRelayUrl({required String appId, required String deviceToken}) {
  return '$kPushRelayOrigin/relay/v1/fcm/${_segment(appId)}/${_segment(deviceToken)}';
}

String apnsRelayUrl({
  required String appId,
  required String environment,
  required String deviceTokenHex,
}) {
  final String origin = usesOwnApnsRelay
      ? kOwnPushRelayOrigin
      : kPushRelayOrigin;
  return '$origin/relay/v1/apns/'
      '${_segment(appId)}/${_segment(environment)}/${_segment(deviceTokenHex)}';
}

String apnsVoipRelayUrl({
  required String appId,
  required String environment,
  required String deviceTokenHex,
}) {
  return '$kPushRelayOrigin/relay/v1/apns-voip/'
      '${_segment(appId)}/${_segment(environment)}/${_segment(deviceTokenHex)}';
}

bool isFluxerPushRelayUrl(String token) {
  final Uri? parsed = Uri.tryParse(token);
  if (parsed == null) {
    return false;
  }
  final Uri origin = Uri.parse(kPushRelayOrigin);
  if (parsed.scheme != origin.scheme || parsed.host != origin.host) {
    return false;
  }
  if (parsed.hasPort && parsed.port != origin.port) {
    return false;
  }
  final List<String> segments = parsed.pathSegments;
  if (segments.length < 3) {
    return false;
  }
  if (segments[0] != 'relay' || segments[1] != 'v1') {
    return false;
  }
  return segments[2] == 'fcm' ||
      segments[2] == 'apns' ||
      segments[2] == 'apns-voip';
}

String _segment(String value) => Uri.encodeComponent(value);

const String kPushRelayProviderApple = 'Apple';
const String kPushRelayProviderGoogle = 'Google';

String pushRelayProviderName({required bool isApple}) =>
    isApple ? kPushRelayProviderApple : kPushRelayProviderGoogle;
