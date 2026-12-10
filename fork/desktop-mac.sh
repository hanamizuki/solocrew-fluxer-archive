#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Builds the Mac desktop app as "SoloCrew.app" (our identity: CHANNELS.stable in
# fluxer_desktop/electron-builder.config.cjs) and stages it on this Mac, where the
# Mac that uses it installs it from, in one go.
#
#   fork/desktop-mac.sh               build, sign and stage
#   fork/desktop-mac.sh --no-stage    build and sign only (fluxer_desktop/dist-electron/mac*/)
#
# Staging keeps the previous build as "SoloCrew.prev.app" and writes install.sh,
# which the other Mac pipes from ssh into bash to install or roll back; the script
# prints that command (fork/README.md, "Desktop app").
#
# Needs Node 26, pnpm (the packageManager version in package.json), rustup with the
# rust-toolchain.toml toolchain and its wasm32-unknown-unknown target, Homebrew llvm
# (Xcode's clang can't target wasm32) and an Apple Development certificate in the
# login keychain. Run it in a desktop session or a tmux whose login keychain is
# unlocked: codesign fails over a plain SSH session with errSecInternalComponent.
#
# This repository is public, so our server and where to stage come from a private env file,
# FLUXER_FORK_ENV (default ~/Agents/references/fluxer-fork.env). It must define:
#   FLUXER_PUBLIC_URL    our instance's https origin, without a trailing slash; a new profile
#                        opens on it (also with --no-stage)
# and to stage:
#   FLUXER_DESKTOP_DIR   the staging folder on this Mac, relative to the home folder
#   FLUXER_DESKTOP_SSH   user@host the other Mac reaches this Mac at over ssh
set -euo pipefail
cd "$(dirname "$0")/.."

stage=1
if [[ "${1:-}" == --no-stage ]]; then
  stage=0
elif [[ -n "${1:-}" ]]; then
  echo "usage: fork/desktop-mac.sh [--no-stage]" >&2
  exit 64
fi
env_file="${FLUXER_FORK_ENV:-$HOME/Agents/references/fluxer-fork.env}"
# shellcheck source=/dev/null
source "$env_file"
: "${FLUXER_PUBLIC_URL:?set it in $env_file}"
if ((stage)); then
  : "${FLUXER_DESKTOP_DIR:?set it in $env_file}" "${FLUXER_DESKTOP_SSH:?set it in $env_file}"
fi

# cargo builds the native modules and the WebAssembly crates, and installs a missing
# wasm-bindgen-cli into ~/.cargo/bin. Homebrew's rustup is keg-only, so cargo isn't on PATH by default.
command -v cargo >/dev/null || PATH="$(brew --prefix rustup)/bin:$PATH"
PATH="$HOME/.cargo/bin:$PATH"
# Xcode 27's clang lists wasm32, so the build would pick it, but Xcode has no llvm-ar and
# Apple's ar doesn't index wasm objects, so rust-lld misses zstd's symbols. Use Homebrew's LLVM.
llvm="$(brew --prefix llvm)"
export CC_wasm32_unknown_unknown="$llvm/bin/clang" AR_wasm32_unknown_unknown="$llvm/bin/llvm-ar"

# Upstream doesn't keep the version in the tree. Use the upstream release this commit
# is based on, the same version the server built from it reports.
release="$(git describe --tags --abbrev=0 --match 'fluxer-release@*')"
export BUILD_VERSION="${release#fluxer-release@}"
export BUILD_CHANNEL=stable NODE_ENV=production
# Turns off upstream's updater, which would otherwise download upstream's web app over
# ours (fluxer_desktop/PACKAGING.md), and keeps the data in its own folder (SoloCrew).
export FLUXER_OFFLINE=1
# The app links to this revision, and its About panel and client information show the
# short commit, the link's end.
sha="$(git rev-parse HEAD)"
export SOLOCREW_SOURCE_URL="https://github.com/hanamizuki/solocrew-fluxer/tree/$sha"
# A new profile opens on our server, and the sign-in instance picker suggests it.
# <origin>/api is the API address our instance announces, as fork/ios-ota.sh gives the phone.
export SOLOCREW_INSTANCE_URL="${FLUXER_PUBLIC_URL%/}/api"

pnpm install --frozen-lockfile --filter 'fluxer_desktop...' --filter 'fluxer_app...'
rm -rf fluxer_desktop/dist-electron
pnpm --filter fluxer_desktop package:dir

name='SoloCrew'
app="$(echo fluxer_desktop/dist-electron/mac*/"$name.app")"
codesign --verify --deep --strict "$app"
echo "==> $app: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist") $BUILD_VERSION (${sha:0:7})"
plist="$app/Contents/Info.plist"
for pair in 'CFBundleIdentifier tw.hanamizuki.solocrew.desktop' 'CFBundleExecutable SoloCrew' 'CFBundleURLTypes:0:CFBundleURLSchemes:0 solocrew'; do
  read -r key expected <<<"$pair"
  actual="$(/usr/libexec/PlistBuddy -c "Print :$key" "$plist")"
  [[ "$actual" == "$expected" ]] || { echo "Unexpected $key: $actual" >&2; exit 1; }
done
((stage)) || exit 0

dir="$HOME/$FLUXER_DESKTOP_DIR/solocrew"
mkdir -p "$dir"
rm -rf "$dir/$name.prev.app"
if [[ -d "$dir/$name.app" ]]; then mv "$dir/$name.app" "$dir/$name.prev.app"; fi
ditto "$app" "$dir/$name.app"

{
  printf '# Written by fork/desktop-mac.sh in hanamizuki/solocrew-fluxer.\nsrc=%q\ndir=%q\n' "$FLUXER_DESKTOP_SSH" "$FLUXER_DESKTOP_DIR/solocrew"
  cat <<'EOF'
# Replaces /Applications/SoloCrew.app with the build staged on $src and starts it:
#   ssh <src> cat <dir>/install.sh | bash                # the latest build
#   ssh <src> cat <dir>/install.sh | bash -s -- --prev   # the build before it
# Everything sits in main so bash has read the whole script before ssh runs again.
main() {
  set -euo pipefail
  local name='SoloCrew' pick='SoloCrew.app'
  if [[ "${1:-}" == --prev ]]; then pick='SoloCrew.prev.app'; fi
  tmp="$(mktemp -d)" # global: the EXIT trap runs after main has returned
  trap 'rm -rf "$tmp"' EXIT
  # Copied with tar over ssh the app isn't quarantined, so Gatekeeper doesn't ask for the
  # notarization a build signed with an Apple Development certificate can't have.
  # gzip -1 halves the transfer and keeps up with a fast network.
  ssh -n "$src" "set -o pipefail; tar -C '$dir' -cf - '$pick' | gzip -1" | tar -C "$tmp" -xzf -
  if [[ "$pick" != "$name.app" ]]; then mv "$tmp/$pick" "$tmp/$name.app"; fi
  codesign --verify --deep --strict "$tmp/$name.app"
  local destination="/Applications/$name.app" id='tw.hanamizuki.solocrew.desktop'
  local plist='Contents/Info.plist'
  [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$tmp/$name.app/$plist")" == "$id" ]] || return 1
  if [[ -e "$destination" || -L "$destination" ]]; then
    if [[ -L "$destination" || "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$destination/$plist")" != "$id" ]]; then
      echo "Another app occupies $destination" >&2
      return 1
    fi
  fi
  # Quit the running copy first: helpers it starts later would come from the new bundle.
  if pkill -x "$name"; then
    for _ in {1..50}; do pgrep -xq "$name" || break; sleep 0.2; done
    pkill -9 -x "$name" || true
  fi
  rm -rf "/Applications/$name.app"
  mv "$tmp/$name.app" /Applications/
  open "/Applications/$name.app"
  echo "Installed $name $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "/Applications/$name.app/Contents/Info.plist")"
}
main "$@"
EOF
} >"$dir/install.sh"

echo "==> staged in ~/$FLUXER_DESKTOP_DIR; install it on the other Mac with:"
echo "    ssh $FLUXER_DESKTOP_SSH cat $FLUXER_DESKTOP_DIR/solocrew/install.sh | bash"
echo "==> SoloCrew $BUILD_VERSION (${sha:0:7})"
