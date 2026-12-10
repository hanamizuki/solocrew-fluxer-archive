# Fork notes (hanamizuki/solocrew-fluxer)

This fork holds everything we run: the self-hosted Fluxer server, the
mobile app, built for our own iPhone, and the Mac desktop app. The server and
the desktop app are this repository, a fork of
[fluxerapp/fluxer](https://github.com/fluxerapp/fluxer). The app lives in
`flutter_client/`, a `git subtree` of
[fluxerapp/flutter_client](https://github.com/fluxerapp/flutter_client), which
upstream keeps in its own repository.

Builds link to the exact source revision. To build the mobile client from that
revision, check it out and run `git submodule update --init flutter_client/dart_sdk flutter_client/fluxer`
to fetch its two pinned dependencies.

## Branches

| Branch | What it is |
|---|---|
| `main` | Exactly upstream's `main`, never a fork change. Fast-forwarded whenever we sync with upstream (`git push origin upstream/main:main`). |
| `dogfood` | The default branch: the upstream release we run, upstream's app under `flutter_client/`, and all our changes. The server and both apps are built from here, and every pull request targets it. |
| `fork/<topic>` | A change of our own, branched from `dogfood`, its commits titled `fork: …`. |
| `feat/<topic>`, `fix/<topic>` | An upstream candidate: a change useful to every Fluxer user. Branched from the upstream commit `dogfood` is on (`git merge-base origin/dogfood upstream/main`), holding only that change, written the way upstream writes code, and its pull request says it is an upstream candidate. Merged into `dogfood` with a merge commit and the branch kept; proposing it upstream is a separate decision for each change, and the branch is then rebased onto upstream's latest `main`. When it conflicts with `dogfood`, a `fork/merge-<topic>` branch from `dogfood` merges it and resolves the conflict, so the candidate stays clean. |
| `sync/<version>` | Taking an upstream release: from `dogfood`, merge the release tag and open a pull request into `dogfood` ([below](#take-a-new-upstream-release)). |

Files only the fork has live in `fork/`.

For the server we follow upstream **release tags** (`fluxer-release@<version>`),
not `main`. For the app we follow upstream's **`canary`** branch. Our own
changes are kept small and in their own commits (all titled `fork: …`), so
upstream merges stay clean. Today they are:

- `.github/workflows/fork-server-dist.yaml`: builds the server release tarball on GitHub.
- `fork/`: these notes, `deploy-server.sh`, `ios-ota.sh`, `desktop-mac.sh`,
  `apply-branding.sh`, `server-push.sh` and `branding/` (the SoloCrew images).
- SoloCrew branding ([specification](../docs/spec/solocrew-branding.md)): SoloCrew is
  the default product name of the server, the web app, the admin panel and the desktop
  title bar; the web app's build names SoloCrew where upstream's messages say Fluxer
  (`fluxer_app/scripts/BrandCompiledCatalogs.ts`, run after `lingui compile`); the
  default icons, favicons, logo, wordmark, avatars and the Mac menu bar icon are
  SoloCrew's; the Mac permission prompts name the app; a self-hosted instance doesn't
  offer Fluxer's downloads or Android app, and the sign-in instance picker doesn't list
  Fluxer's hosted instance; and the client information credits Fluxer next to the source
  link.
  - The picker's official row stays hidden (`OFFERS_OFFICIAL_INSTANCE` in
    `InstancePickerRows.tsx`).
- Our server and the build's commit on the Mac (`fork: open our builds on our server, and
  show the build's commit`): `SOLOCREW_INSTANCE_URL`, compiled into the shell
  (`fluxer_desktop/scripts/build.mjs`) and the web app (`fluxer_app/rspack.config.mjs`),
  is where sign-in opens (`desktopRuntimeInitialInput`) and the picker's pinned row
  (`resolveLocalDevelopmentInstance`); a new profile still gets the desktop setup first
  (`AuthLoginLayout.tsx`). The About panel and the client information show the short
  commit that ends `SOLOCREW_SOURCE_URL`.
- Discord client compatibility ([specification](../docs/spec/discord-compat.md)):
  discord.py, Serenity and discord.js bots connect when pointed at the server's
  address. The gateway takes `v=10`, the API answers under `/v10` and at
  `GET /v1/gateway`, and Ready, a bot's Guild Create, members, roles, reaction events
  and, under `/v10` and for `v=10` sessions, the reactions on messages carry the fields
  those libraries require; multipart attachments may leave out `filename`, and starting a
  thread takes null settings.
- `fix/temporary-member-kick-lock` (upstream candidate): removing a temporary member when
  their last session ends holds the member role lock, so a member given a role at that
  moment stays in the guild.
- Desktop identity (`fork: our own Mac app identity`): `SoloCrew`, app ID
  `tw.hanamizuki.solocrew.desktop`, signed for development, in `CHANNELS.stable`
  of `fluxer_desktop/electron-builder.config.cjs` and in
  `fluxer_desktop/src/common/DesktopIdentity.ts`.
- `fork: don't sign the bundled web app's files one by one` (`mac.sign.ignore`
  in the same file): signing them took ten minutes of every desktop build.
- Mac and iOS support selecting and managing multiple threads from the guild
  sidebar. Choose **Select threads** in a thread's context menu, then use
  **Close** or the **More options** menu. Each action shows how many selected
  threads it can affect. Failed actions leave those threads selected for retry.
- Thread member lists on Mac and iOS (the side panel, the members popout and
  sheet) show **Joined** first: everyone who joined the thread, whatever their
  role or status. Below it come the others who can see the thread, in the
  channel member list's groups (hoisted roles, Online, Offline). They come
  from the parent channel's member list; a private thread keeps only its
  thread moderators there. Only the parent list's first 100 rows are read.
- SoloCrew settings on the Mac ([specification](../docs/spec/solocrew-desktop.md#solocrew-settings)):
  a button in the community rail for the SoloCrew folder and the default Steward, Claude Code
  in tmux connected through Claude's Discord channel plugin. The code is new files
  (`fluxer_desktop/src/main/SoloCrew*.ts`, `fluxer_desktop/src/preload/SoloCrewPreload.ts`,
  `packages/desktop_ipc/src/SoloCrewContract.ts`, `fluxer_app/src/features/solocrew/`);
  upstream files only wire it in.
- `.gitmodules`, `.dockerignore`: the app's submodules, and keeping the app out of the server image.
- In `flutter_client/`:
  - iOS identity (`fork: sign the iOS app with our own Apple team`): bundle IDs
    `tw.hanamizuki.fluxer…`, team `Q9DF4CGJX3`, app group
    `group.tw.hanamizuki.fluxer`, and no entitlements our team can't use
    (associated domains, declared age range, App Attest, communication
    notifications). That commit also removed push (`aps-environment`), which
    the next item put back: keep it when you redo the commit's edits.
  - Push notifications through our own server ([below](#push-notifications)):
    `aps-environment` in `Runner.entitlements`, and builds with
    `SOLOCREW_PUSH_RELAY_ORIGIN` register message pushes with that server
    (`lib/core/push/web_push/web_push_relay.dart`), ask for no relay consent,
    show Fluxer's relay as not used and register no call pushes.
  - `fork: Discord-style sidebar on large touch screens`.
  - `fork: light up a held message before its menu opens`.
  - `fork: Discord-width bottom sheets on large touch screens`.
  - `fork: keep the screen still behind narrowed sheets`.
  - SoloCrew branding ([spec](../docs/spec/solocrew-mobile.md)): the iOS app's
    name (`Info.plist`), icon (`ios/Runner/AppIcon.icon`, the same file as
    `fork/macos/AppIcon.icon`), launch logo and CallKit mark; the share and
    screen-share extensions' names, permission prompts, Siri and Shortcuts text
    in every language (`fork/ios-brand-strings.py`);
    `InstanceConstants.defaultProductName` and the built-in symbol and
    placeholder wordmark, drawn from `fork/branding`; Fluxer's hosted instance
    called Fluxer until its branding loads, so its sign-in form never says
    SoloCrew; signing out of the last account and the instance picker's reset
    going back to the build's default instance (`FLUXER_BASE_URL`, our server in
    builds from `fork/ios-ota.sh`), and the instance field suggesting it where
    upstream suggests fluxer.com; messages that hardcode Fluxer as the app's
    name, rebranded where they load (`lib/l10n/solocrew_localizations.dart`);
    the app icon picker hidden, since its icons are Fluxer artwork, and an
    alternate icon a phone still shows replaced on start
    (`resetAlternateAppIcon`); the same name and icons on Android.
  - SoloCrew settings on the phone ([spec](../docs/spec/solocrew-mobile.md)):
    a gear in the community rail lists the bots the account owns, from the
    server. The code is new files (`lib/features/solocrew/`,
    `lib/l10n/solocrew_messages.dart`); `guild_navbar.dart` only wires it in.

Host names, addresses and paths of our machines never go into this
repository. The scripts read them from a private env file (`FLUXER_FORK_ENV`,
default `~/Agents/references/fluxer-fork.env`).

# Server

## Take a new upstream release

```sh
git fetch upstream --tags
git push origin "fluxer-release@<version>"          # the tag has to exist in the fork
git switch -c sync/<version> origin/dogfood
git merge "fluxer-release@<version>"                # resolve conflicts, if any
git push -u origin sync/<version>                   # then open a PR into dogfood
git push origin upstream/main:main                  # main follows upstream; a fast-forward
```

If the web app's build then stops at `BrandCompiledCatalogs.ts`, upstream added, reworded
or removed a message that says Fluxer. Decide for each listed message whether it keeps the
name (it is about Fluxer the company or something it runs) or says SoloCrew, and record it
in `fluxer_app/scripts/BrandCompiledCatalogs.reviewed.json`.

The same build checks crew terminology. Review newly listed messages and update
`fluxer_app/scripts/CrewTerminology.reviewed.json` when upstream changes the wording.
The server's English and Chinese errors, moderation copy and email say crew in their
catalogs; `fluxer_api/src/api/content_i18n/CrewTerminology.test.ts` lists the messages
an upstream release brings back to community, to reword in the catalog and its
`weblate` files.

## Build

Push a tag named after the upstream release the commit is based on. The
version must be that release's, because Fluxer orders releases and upgrades
its database by this version.

```sh
git tag "hana-server@<version>" <commit on dogfood>
git push origin "hana-server@<version>"
```

To ship fork changes again on the same upstream release, add a revision to
the tag: `hana-server@<version>-1`, then `-2`, and so on. Bump it every time
you build again on that release, and never move or reuse a tag: the server
keeps the image it built for each tag and doesn't build that tag again. A new
upstream release starts again without a revision. The build itself still
carries `<version>`, so Fluxer sees one release; the revision only names the
GitHub release and the server's image.

The `fork server dist` workflow builds `fluxer-<version>-linux-amd64.tar.zst`
inside `packaging/monolith/Dockerfile` (target `export`, as in
[Building from source](https://docs.fluxer.com/operator/build-from-source/))
and publishes it with its `SHA256SUMS` and the `Dockerfile` as the GitHub
release named after the tag. A build without cache takes one to two hours.

Upstream's workflows run in the fork too (on pull requests, for example), and
they need upstream's secrets and runners, so they are disabled here with
`gh workflow disable <name> --repo hanamizuki/solocrew-fluxer`. Only `fork server dist`
stays on; disable any other upstream workflow that shows up in Actions.

## Deploy

```sh
fork/deploy-server.sh <version>[-<n>]      # the part after hana-server@ in the tag
```

Run it on a machine where `gh` can read this repository. Unless the server
already built that release, the script downloads it there with `gh`, checks the
checksum and copies the tarball, `SHA256SUMS` and `Dockerfile` to the server.
So the server needs no GitHub access, and the fork may be private.

On the server it checks the checksum again, builds the
image `local/fluxer:fork-<version>[-<n>]` from the tarball, takes a backup with
`fluxerd backup` and copies it out of the data volume into `backups/`, points
`compose.yaml` at the new image (the old file is kept as
`compose.yaml.bak-<time>`), starts it and waits until it is healthy.

When Fluxer starts a newer release on older data, it also backs up and then
upgrades its database by itself
([Upgrades and rollbacks](https://docs.fluxer.com/operator/upgrades/)).

## Roll back

In the server's compose folder:

```sh
cp compose.yaml.bak-<time> compose.yaml
docker compose up -d
docker compose logs fluxer      # an older release on upgraded data waits and names the backup to restore
docker compose exec fluxer /opt/fluxer/current/bin/fluxerd restore /var/lib/fluxer/backups/<archive>
```

If the volume lost its backups, copy ours back first:
`docker compose cp backups/<archive> fluxer:/var/lib/fluxer/backups/`.
Anything posted after the upgrade is gone after a restore. Never use
`docker rm -f` on the fluxer container: it stops PostgreSQL uncleanly.

# Branding

The images are in `fork/branding/`: the SVG sources, and a PNG for each branding asset
kind the admin API accepts (icon, symbol, logo, wordmark, favicon, dark favicon, sign-in
backdrop). They derive from the monogram in `macos/AppIcon.icon`; the wordmark is a
placeholder in Fluxer Sans Bold.

```sh
fork/apply-branding.sh
```

It sets the name SoloCrew, the colour `#00584e` and those images on our running instance,
through the admin API's operator relay inside the container, as `rexctl branding set`
does, so it needs no token. It reads the server from the private env file
(`fluxer_remote`, `FLUXER_SERVER_DIR`) and needs `jq` where it runs. Running it again sets
the same values. Run it once on a new instance, and again after changing an image.

# Mobile app

## Take upstream app changes

```sh
git remote add upstream-app https://github.com/fluxerapp/flutter_client.git   # once
git fetch upstream-app canary
git switch -c sync/app-$(date +%Y%m%d) origin/dogfood
git subtree pull --prefix=flutter_client upstream-app canary --squash   # resolve conflicts, if any
git push -u origin HEAD                                                 # then open a PR into dogfood
```

The subtree started from upstream's own commit and our app changes sit on top
as ordinary commits, so a pull merges upstream's new work with ours instead of
replacing it. When an iOS file of the identity commit conflicts, keep
upstream's side and make the same edits again (`git show` on that commit lists
them); upstream changes `project.pbxproj` often. Build and try the result
(below) before merging the pull request.

Then make sure the app still says SoloCrew, and commit what that changes to the
sync branch and push it, so the pull request and the build from it have it.
`fork/ios-brand-strings.py` puts SoloCrew into the iOS permission prompts, Siri
and Shortcuts text and the share and screen-share extensions' names that
upstream added or changed (`fork/ios-ota.sh` won't build until it has); when one
of the String Catalogs (`*.xcstrings` under `ios/`) conflicts, keep upstream's
side and run it. In `flutter_client/`,
`flutter test test/l10n/solocrew_localizations_test.dart` fails when upstream
added an in-app message that says Fluxer: add it to the mixin in
`lib/l10n/solocrew_localizations.dart` and the test if it means this app, or to
the test's list of kept messages if it names one of Fluxer's own services.
`flutter test test/l10n/solocrew_terminology_test.dart` fails the same way for an
English or Chinese message about a community: add it to the mixin in
`lib/l10n/solocrew_terminology.dart`. `fork/ios-brand-strings.py` stops on Siri
and Shortcuts text that names a community until `crew_strings` covers it.

## Build and publish

```sh
fork/ios-ota.sh                 # build, package and publish to the install page
fork/ios-ota.sh --no-publish    # build and package only: flutter_client/build/ota/Fluxer.ipa
```

It fetches the app's submodules (`dart_sdk`, `fluxer`), writes the module
switch files (`dart tool/configure_build.dart --profile=ios-store`, as
upstream's iOS CI does), generates the Riverpod files (`dart run build_runner
build`), builds the `stable` flavor with a timestamp build number (so iOS
treats every build as an update), checks the signature, zips `Runner.app`
into `Fluxer.ipa`, writes `manifest.plist`, and swaps both into the install
page's folder. The previous IPA stays there as `Fluxer.prev.ipa`; to roll
back, move it back to `Fluxer.ipa` and install again.

The app opens on our server. The script reads its https origin,
`FLUXER_PUBLIC_URL`, from the private env file (`FLUXER_FORK_ENV`, as below),
with and without `--no-publish`, and builds the app with `<origin>/api`, the
API address our instance announces, as its default instance (`FLUXER_BASE_URL`).
Publishing also needs `fluxer_remote`, `FLUXER_OTA_DIR` and `FLUXER_OTA_URL`
from that file.

It needs a Mac with Xcode signed in to team `Q9DF4CGJX3` (the development
profile must list the phone), flutter, cocoapods, rustup (the 1.98.1
toolchain with its iOS targets) and cmake. Run it in a desktop session, or a
tmux whose login keychain is unlocked: over a plain SSH session codesign fails
with `errSecInternalComponent`. It stops when the app isn't signed for push.

## Push notifications

Fluxer's push relay sends with the Fluxer team's APNs key, which can't reach an
app signed by another team. So builds from `fork/ios-ota.sh` name our server as
their relay (`SOLOCREW_PUSH_RELAY_ORIGIN`, set to `FLUXER_PUBLIC_URL`): the app
registers `<origin>/relay/v1/apns/stable/development/<device token>`, and the
server, which lists its own host in `FLUXER_PUSH_SERVICE_OWN_RELAY_HOSTS`, takes
the token out of that address and sends the notification to Apple itself, with
our APNs key (upstream's own-relay shortcut, `fluxer_push/src/providers/own_relay.rs`).
Nothing serves that address; no relay runs anywhere. These builds show
Fluxer's relay as not used in Notifications settings, with no switch for it,
and don't register for call pushes, which only Fluxer's relay carries, so a
call rings only while the app is open. Apple sees the title and text of every
notification.

The app is signed for development, so its pushes go through Apple's sandbox.
Turning push on takes three steps, once:

1. Push Notifications on the App ID `tw.hanamizuki.fluxer`: the next
   `fork/ios-ota.sh` adds it, through Xcode's automatic signing, when the Apple
   account signed in to Xcode may change identifiers; then the development
   profile carries `aps-environment` too.
2. An APNs key: in Apple Developer, Certificates, Identifiers & Profiles → Keys
   → +, tick Apple Push Notifications service (APNs) and configure it for the
   Sandbox environment, Topic Specific, `tw.hanamizuki.fluxer`. Download
   `AuthKey_<key ID>.p8`; Apple offers it once.
3. `fork/server-push.sh <path to AuthKey_<key ID>.p8>`. It copies the key to the
   server (`secrets/apns-key.p8` next to `compose.yaml`), writes these settings
   to `compose.override.yaml` there, restarts Fluxer and checks that the
   container can read the key. `compose.yaml` and `fluxer.env` don't change;
   deleting `compose.override.yaml` and running `docker compose up -d` turns
   push off again.

| Setting | Value |
|---|---|
| `FLUXER_PUSH_APNS_ENABLED` | `true` |
| `FLUXER_PUSH_APNS_TEAM_ID` | `Q9DF4CGJX3` |
| `FLUXER_PUSH_APNS_KEY_ID` | the key ID, from the file name |
| `FLUXER_PUSH_APNS_PRIVATE_KEY_PATH` | `/run/secrets/apns-key` (a Compose secret) |
| `FLUXER_PUSH_APNS_APPS` | `[{"app_id":"stable","topic":"tw.hanamizuki.fluxer","environment":"development"}]` |
| `FLUXER_PUSH_SERVICE_OWN_RELAY_HOSTS` | the host of `FLUXER_PUBLIC_URL` |

Apple checks the key only when the first notification goes out. Send the phone
a message from another account while it's locked, then run
`fork/server-push.sh --check`: it prints the settings the container has and the
counters. `fluxer_push_sends_total{provider="apns",result="accepted"}` going up
means Apple took the notification; `permanent` or `token_invalid` going up means
it refused, and the reason is in the `push delivery failed` log lines printed
below the counters. A device whose token Apple refuses is dropped, and the app
registers it again the next time it starts.

# Desktop app

The Mac app is upstream's Electron shell (`fluxer_desktop/`) around the web
app (`fluxer_app/`), and it bundles the web app it's built with. It's built
from `dogfood`, so it's the same source as the server we run, and it comes along
with each upstream release we take for the server; there's nothing separate
to sync. Changes in `flutter_client/` don't show up in it.

It's our own app, installed next to the official one: `SoloCrew`, app ID
`tw.hanamizuki.solocrew.desktop`. Upstream's provisioning profile and the
entitlements that need it (application identifier, associated domains) belong
to the Fluxer team, and we have no Developer ID to notarize with, so it's
signed with an Apple Development certificate and the development channel's
entitlements. Upstream's updater is off (`FLUXER_OFFLINE=1`), since it would
download upstream's web app over ours. The app keeps its data in
`~/Library/Application Support/SoloCrew`, apart from the official app's
`fluxer`.

The app registers `solocrew://`. Browser sign-in uses the server’s code flow.
See the [macOS desktop specification](../docs/spec/solocrew-desktop.md) for install and profile paths.
Its preferences use `~/Library/Preferences/tw.hanamizuki.solocrew.desktop.plist`.
Electron stores encryption material in the login keychain. Future SoloCrew builds reuse this profile.

## Build and install

On the Mac that builds it:

```sh
fork/desktop-mac.sh               # build, sign and stage it for the Mac that uses it
fork/desktop-mac.sh --no-stage    # build and sign only: fluxer_desktop/dist-electron/mac-arm64/
```

It installs the dependencies as `fluxer_desktop/PACKAGING.md` does, builds the
stable channel offline with `BUILD_VERSION` set to the upstream release the
commit is based on, has electron-builder package and sign `SoloCrew.app`,
checks the signature and copies the app into the staging folder
(`FLUXER_DESKTOP_DIR/solocrew`), where the previous build stays as
`SoloCrew.prev.app`. It writes `install.sh` next to it and prints the
command for the other Mac:

```sh
ssh <build Mac> cat <staging folder>/solocrew/install.sh | bash                # install the latest build
ssh <build Mac> cat <staging folder>/solocrew/install.sh | bash -s -- --prev   # roll back to the one before
```

That copies the app over ssh, checks the signature, quits the running copy,
replaces `/Applications/SoloCrew.app` and opens it. Copied this way the app
isn't quarantined, so Gatekeeper opens it without notarization; downloaded
with a browser, it would be blocked. The Mac that uses the app has to reach
the build Mac over ssh, not the other way round.

A build from before the bot token's rename (#48) reads it only as
`DISCORD_BOT_TOKEN`: rolled back past it, the app shows the agents and
Stewards a later build started or saved as not set up. Before starting
anything, rename the line back in this Mac's state folders (`data/` under
`SOLOCREW_HOME`, by default `~/.solocrew`, which also keeps this Mac's copy
of each device agent's and device Steward's token). Only files with the new
name change, and one that also has an old `DISCORD_BOT_TOKEN` line loses it,
so exactly one token line, the newer, is left:

```sh
grep -rl --null --include=.env '^SOLOCREW_BOT_TOKEN=' "${SOLOCREW_HOME:-$HOME/.solocrew}/data" | xargs -0 sed -i '' -e '/^DISCORD_BOT_TOKEN=/d' -e 's/^SOLOCREW_BOT_TOKEN=/DISCORD_BOT_TOKEN=/'
```

Leave devices as they are: their agents keep running, and start again at
login, with the login script, plugin copies and `.env` the later build left
there, and the next start from the app writes the `.env` and login script
its own build expects.

The app opens on our server. The script reads its https origin,
`FLUXER_PUBLIC_URL`, from the private env file (`FLUXER_FORK_ENV`, as for the
phone), with and without `--no-stage`, and stops before building without it. It
compiles `<origin>/api`, the API address our instance announces, into the app
(`SOLOCREW_INSTANCE_URL`): a new profile goes through the desktop setup and then
signs in on that server, and the sign-in instance picker suggests it, never
Fluxer's hosted instance; any other server's address can still be typed.
Staging also needs `FLUXER_DESKTOP_DIR` and `FLUXER_DESKTOP_SSH` from that file.

The macOS About panel and the client information at the foot of settings show
the commit the app was built from, as in `2026.1128.359 (abc1234)`; the
script's last line prints it too.

The build needs Node 26, pnpm (the `packageManager` version), rustup with the
`rust-toolchain.toml` toolchain and its `wasm32-unknown-unknown` target,
Homebrew `llvm` (the script points the WebAssembly C builds at it, because
Xcode has no `llvm-ar`) and an Apple Development certificate in the login
keychain; the build installs `wasm-bindgen-cli` itself. Run it in a desktop
session, or a tmux whose login keychain is unlocked: over a plain SSH session
codesign fails with `errSecInternalComponent`.

# Sending changes upstream

Choose the destination before implementation. Dogfood-only changes start at `origin/dogfood`. For both destinations, isolate the general change on its upstream base and cherry-pick it into a Dogfood PR if needed before the next upstream release.

- **Server:** branch from `upstream/main`, put only the change there, push the
  branch here and open the pull request against `fluxerapp/fluxer`.
- **App:** GitHub only takes pull requests from a fork of the same repository.
  Use the existing `hanamizuki/flutter_client` fork for submission. Move the change over with
  `git format-patch --relative=flutter_client <commit>` and `git am` on a branch
  from upstream `canary`.
