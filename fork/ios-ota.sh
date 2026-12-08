#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Builds the iOS app with this fork's signing identity, packages it as an IPA
# and publishes it to our over-the-air install page, in one go.
#
#   fork/ios-ota.sh                 build, package and publish
#   fork/ios-ota.sh --no-publish    build and package only (flutter_client/build/ota/Fluxer.ipa)
#
# Needs a Mac with Xcode signed in to the team in ios/Runner.xcodeproj, plus
# flutter, cocoapods, rustup and cmake. Run it in a desktop session or a tmux
# whose login keychain is unlocked: codesign fails over a plain SSH session
# with errSecInternalComponent.
#
# This repository is public, so our server and where to publish come from a
# private env file, FLUXER_FORK_ENV (default ~/Agents/references/fluxer-fork.env).
# It must define:
#   FLUXER_PUBLIC_URL           our instance's https origin, without a trailing slash;
#                               the app opens on it (also with --no-publish)
# and to publish:
#   fluxer_remote "<command>"   runs <command> on the install page's host, stdin passed through
#   FLUXER_OTA_DIR              the page's folder there, relative to the user's home
#   FLUXER_OTA_URL              the page's https address, without a trailing slash
set -euo pipefail
# The app lives in flutter_client/, a subtree of fluxerapp/flutter_client.
cd "$(dirname "$0")/../flutter_client"

publish=1
if [[ "${1:-}" == --no-publish ]]; then
  publish=0
elif [[ -n "${1:-}" ]]; then
  echo "usage: fork/ios-ota.sh [--no-publish]" >&2
  exit 64
fi
env_file="${FLUXER_FORK_ENV:-$HOME/Agents/references/fluxer-fork.env}"
# shellcheck source=/dev/null
source "$env_file"
: "${FLUXER_PUBLIC_URL:?set it in $env_file}"
if ((publish)); then
  : "${FLUXER_OTA_DIR:?set it in $env_file}" "${FLUXER_OTA_URL:?set it in $env_file}"
fi

# An upstream pull can bring back "Fluxer" in permission prompts and Siri text; stop before the slow part.
python3 ../fork/ios-brand-strings.py --check

# The native build hooks run cargo. Homebrew's rustup is keg-only, so its cargo isn't on PATH by default.
command -v cargo >/dev/null || PATH="$(brew --prefix rustup)/bin:$PATH"

# dart_sdk is a path dependency and fluxer holds the native markdown parser; a fresh clone or worktree has neither.
git submodule update --init dart_sdk fluxer
# Writes the gitignored module switch files (billing on, FCM off), as upstream's iOS CI does;
# ios-store is the same profile as dev.
dart tool/configure_build.dart --profile=ios-store
flutter pub get
# Riverpod's generated *.g.dart files aren't committed (CONTRIBUTING.md, "Build generated files").
dart run build_runner build

# iOS only replaces an installed app when the build number goes up, and a timestamp always does.
# FLUXER_BASE_URL makes a fresh install open on our server instead of Fluxer's. <origin>/api is the
# API base our instance announces in /.well-known/fluxer (api_client), as a self-hosted one does.
# SOLOCREW_PUSH_RELAY_ORIGIN registers message pushes with our server, which sends them with its
# own APNs key ("Push notifications" in fork/README.md).
build_number="$(date +%Y%m%d.%H%M)"
flutter build ios --release --flavor stable \
  --dart-define-from-file=tool/dart_defines/stable.json \
  --dart-define="SOLOCREW_SOURCE_URL=https://github.com/hanamizuki/solocrew-fluxer/tree/$(git rev-parse HEAD)" \
  --dart-define="FLUXER_BASE_URL=${FLUXER_PUBLIC_URL}/api" \
  --dart-define="SOLOCREW_PUSH_RELAY_ORIGIN=${FLUXER_PUBLIC_URL}" \
  --build-number="$build_number"

app=build/ios/iphoneos/Runner.app
codesign --verify --deep --strict "$app"
# Without the APNs entitlement the app builds fine and never gets a push. Redoing the identity
# commit's edits after an upstream pull would drop it again ("Push notifications" in fork/README.md).
aps="$(codesign -d --entitlements - --xml "$app" 2>/dev/null | plutil -extract aps-environment raw - 2>/dev/null || true)"
[[ "$aps" == development ]] || { echo "Runner.app isn't signed for push (aps-environment: ${aps:-none})" >&2; exit 1; }
bundle_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")"
version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist")"

out=build/ota
rm -rf "$out"
mkdir -p "$out/Payload"
cp -R "$app" "$out/Payload/"
(cd "$out" && zip -qry Fluxer.ipa Payload && rm -rf Payload)
echo "==> $out/Fluxer.ipa: $bundle_id $version ($build_number)"
((publish)) || exit 0

cat >"$out/manifest.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key><string>software-package</string>
          <key>url</key><string>${FLUXER_OTA_URL}/Fluxer.ipa</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key><string>${bundle_id}</string>
        <key>bundle-version</key><string>${version}</string>
        <key>kind</key><string>software</string>
        <key>title</key><string>SoloCrew</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
EOF

# Upload next to the live files first, then swap, so the page never serves half a file.
# The previous IPA stays as Fluxer.prev.ipa for a rollback (see fork/README.md).
dir="~/${FLUXER_OTA_DIR}"
fluxer_remote "cat > ${dir}/.Fluxer.ipa.new" <"$out/Fluxer.ipa"
fluxer_remote "cat > ${dir}/.manifest.plist.new" <"$out/manifest.plist"
size="$(stat -f %z "$out/Fluxer.ipa")"
fluxer_remote "cd ${dir} && test \"\$(stat -c %s .Fluxer.ipa.new)\" = ${size} && { test ! -f Fluxer.ipa || mv -f Fluxer.ipa Fluxer.prev.ipa; } && mv -f .Fluxer.ipa.new Fluxer.ipa && mv -f .manifest.plist.new manifest.plist" </dev/null
echo "==> published; install it from ${FLUXER_OTA_URL}/"
