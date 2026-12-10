# SoloCrew on iPhone

The iOS app built from this fork is called SoloCrew under its icon, in
Settings, in notifications, in permission prompts and to Siri and Shortcuts.
The share sheet lists it as "Share to SoloCrew" and the screen broadcast picker
as "SoloCrew Screen Share". Its icon is the SoloCrew monogram on #00584E, the
same Icon Composer file as the Mac app. The launch screen shows the round mark
from `fork/branding` (the one the instance's branding uses), and the system call
screen uses the monogram as the app's mark.

A build from `fork/ios-ota.sh` opens on our server: a fresh install shows its
sign-in, signing out of the last account goes back to it, and the instance
picker's reset button, labelled "Reset to SoloCrew", returns to it, as does an
empty instance field. The field suggests our server, written as one types it,
where upstream's placeholder and help text suggest fluxer.com, in every
language. Fluxer's hosted instance can still be reached by typing its address.
A build without `FLUXER_BASE_URL` opens on Fluxer's hosted instance and suggests
it, as upstream.

Inside the app the product name and brand images come from the instance's
branding (`product_name`, `theme_color` and the uploaded images). Without
them, and before the app has reached an instance, it says SoloCrew and shows
the built-in SoloCrew mark, except on Fluxer's hosted instance, which is
called Fluxer: a sign-in form never shows a name other than its own server's.
The built-in wordmark is a placeholder: the mark next to the "SoloCrew"
lettering of `fork/branding/wordmark.svg`.

Messages that use the name for the app itself say SoloCrew in every language.
Messages that name Fluxer's own services keep "Fluxer": its push relay, its
error tracker, Plutonium, Fluxer Labs, its releases, the official instance, its
Google Play app and the app privacy policy, which is Fluxer's. The app icon
picker is hidden, because the alternate icons are Fluxer artwork, and on start
the iOS app puts the SoloCrew icon back on a phone that still shows one of
them; iOS confirms that with its "icon changed" alert.

The app calls its guild spaces crews in English and 團隊 or 团队 in Chinese.
Creation, invitations, settings and errors use the same terminology. Siri
and Shortcuts also ask which crew and voice channel to join.

The community rail has a gear right after the add-a-crew button (in its place
where crews can't be added), labelled "SoloCrew settings" as on the Mac. It
opens SoloCrew settings, which lists the bots the signed-in account owns. The
list comes from the server, so it is the same while the Mac that runs them is
off: each bot's name and avatar, the crew it is in among the user's crews, its
channel there and whether it is online. A bot's channel, in any of the crews it
shares with the user, is first a text channel or forum named after it where an
overwrite for the bot itself allows at least what the Mac's first agents got
(view, send, read history, react, attach files and embed links); or else any
text channel or forum where such an overwrite also allows starting public
threads and sending in them, as the Mac's overwrite on an agent's or a
Steward's channel does now (so a channel the Mac made is found after a rename,
even where everyone sees it, while a grant added by hand seldom counts); or
else one only named after it, like an older Steward's `#steward`; or else one
with the shorter overwrite; or else one kept from everyone that its permission
overwrites let the bot or one of its roles see. A name equal but for case comes
before one that also differs in spaces or punctuation, and a bot in several
crews is shown in the one with its channel.
The Mac names this Mac's Steward's channel `#steward` whatever the Steward is
called and gives it that overwrite, so a Steward set up under another name is
found by its `#steward`, even when another channel has the Steward's name. A
channel this Mac's Steward got before the Mac gave it that overwrite has none
until a bot replaces a lost token, so it is found by name only: such a Steward
set up under another name is shown in its crew without a channel unless another
channel matches it one of those ways. Tapping a bot opens its channel. A bot in none of
the user's crews is listed without a crew or status, and an account without
bots is told to set up the Steward in SoloCrew settings on a Mac. Nothing on
the screen changes the Mac or the bots. Its messages are in English and
Traditional Chinese, as on the Mac.

Builds from `fork/ios-ota.sh` get notifications from our own server once it
has our APNs key: a message the phone should be told about shows as a banner,
on the lock screen too, with the sender as the title and the message as the
text, grouped by conversation; tapping it opens that conversation at the
message, and holding it offers Reply and Mark as read. The server sends them to
Apple itself, so Fluxer's push relay isn't involved: Notifications settings
list it as not used and have no switch for it, the app never asks to use it,
and a call rings only while the app is open. Apple can read the title and text of each
notification on the way. The setup is in the
[fork guide](../../fork/README.md#push-notifications).

In builds from `fork/ios-ota.sh`, Settings → App licenses starts with
"SoloCrew source code", marked "Built on Fluxer", which opens the source
revision the build came from; the licenses of everything the app bundles
follow.

Bundle IDs, the app group, the `fluxer://` URL scheme, package names and the
`Fluxer.ipa` file name on the install page don't change. Android builds get the
same name and launcher, splash and notification icons. See the
[fork guide](../../fork/README.md) for commands.
