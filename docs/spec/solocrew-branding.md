# SoloCrew branding

The product people see is SoloCrew. Fluxer is the engine underneath and is named in
one place a user looks: the client information under the settings sidebar reads
"SoloCrew is built on Fluxer · Source code" and links to the build's source revision.
Copyright and license notices, the third-party license screens and the About panel's
copyright line keep their own wording.

## Product name

An instance's `branding.product_name` decides the name everywhere it reaches. When
nothing is configured, the fork's default is SoloCrew in each place that has one:

- the server's static configuration (`instance.branding.product_name`), and with it the
  discovery document, the served page title, the web app manifest, emails, system
  messages and device labels;
- the WebAuthn relying party name shown in passkey prompts, and the client name shown on
  the Bluesky consent screen;
- the web app's own default, used before an instance answers and for the bundled
  wordmark and logo;
- the edge's maintenance and start-up pages, and the title of a push notification that
  has none;
- the admin panel's default name and the placeholders on its branding page;
- the desktop app's title bar before the web app has loaded.

An instance whose stored name is "Fluxer" or empty still shows its web address in
server-sent text, as upstream does.

## Messages

Upstream writes "Fluxer" into some interface messages instead of the product name. After
`lingui compile`, the web app's build puts SoloCrew there in every compiled catalog; the
translation catalogs themselves are not edited. Messages that name Fluxer the company or
something it runs keep the name: Fluxer's hosted instance, its official mobile apps and
push relay, the Fluxer Labs community and staff, its releases, the seller of its paid
products and the Fluxer Sans font. Most of those only appear on Fluxer's hosted instance.

`fluxer_app/scripts/BrandCompiledCatalogs.reviewed.json` lists every English message that
names Fluxer, each under "keep" or "rename". When upstream adds, rewords or removes such a
message, the web app's build stops and lists it with a suggested treatment until the list
is updated.

## Crews

A space with its own channels, members and roles is called a crew in SoloCrew.
The English UI says “Create a crew” and “Join a crew”. Traditional Chinese uses
「建立團隊」 and 「加入團隊」, and Simplified Chinese uses「创建团队」 and「加入团队」.
The platform's Community Guidelines keep their title. Names people give their crews
and channels display as entered.

The term appears in the web and desktop clients, mobile apps, moderation messages,
API errors and email in these languages. Other languages keep their current
translations. Where one of them has no translation yet, the web and mobile apps show
upstream's English, while server messages fall back to the English that says crew.
The API represents crews as guilds, using the same routes, IDs and event names as the
Discord-compatible clients.

The web build checks `fluxer_app/scripts/CrewTerminology.reviewed.json` against
the source catalog and reports messages that need review after an upstream sync.
An API test fails when an English or Chinese server message still says community,
and `fork/ios-brand-strings.py` fails when English or Chinese Siri and Shortcuts
text names a community it doesn't cover yet.

## Images

Every default image derives from the SoloCrew monogram in `fork/macos/AppIcon.icon`: a
white "SC" on the colour `#00584e`. The wordmark is a placeholder that sets the name in
Fluxer Sans Bold (IBM Plex Sans) until a designed one exists.

- In the web app, the default app icon is the monogram on the theme colour, and the
  default logo, wordmark and lettering are SoloCrew's.
- The instance serves SoloCrew favicons, home screen icons and default avatars (the
  monogram on upstream's six avatar colours).
- The admin panel's branding preview uses the same defaults.
- The Mac app's menu bar icon is the monogram as a template image.

`fork/branding/` holds the SVG sources and one PNG for each branding asset kind the admin
API accepts: icon, symbol, logo, wordmark, favicon, dark favicon and sign-in backdrop.

## Things upstream offers that SoloCrew does not

On a self-hosted instance the web app does not offer Fluxer's desktop download page or
its Android app. The sign-in instance picker suggests the server the build opens on and
does not list Fluxer's hosted instance; people can still type any instance address.

## Applying the branding to an instance

`fork/apply-branding.sh` sets the name, the colour `#00584e` and the seven images on the
instance named in the private fork env file, through the admin API's operator relay.
It sends the same values every time, so running it again leaves the instance as it was.
