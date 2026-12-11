# SoloCrew on macOS

The stable macOS build uses the display and executable name SoloCrew, the bundle
ID `tw.hanamizuki.solocrew.desktop`, and the external URL scheme `solocrew://`.
The installer puts the signed bundle in `/Applications/SoloCrew.app` and
checks the identity of an existing app before replacing it.

In a normal launch the desktop profile lives in
`~/Library/Application Support/SoloCrew/`. A new profile starts at account
setup. Signing into an existing server account opens its existing conversations.
Subsequent SoloCrew installs reuse the profile. Portable launches keep the
profile beside the bundle under `data/SoloCrew/`.

Sign-in opens on the server the build was made for: ours, in builds from
`fork/desktop-mac.sh`. A new profile goes through the desktop setup (welcome,
language and theme, macOS permissions) and then signs in there. Choosing another
server goes through the instance picker, which suggests the build's server, by
its product name once the app has reached it, and never lists Fluxer's hosted
instance; any server's address can still be typed, and fluxer.com is then
called Fluxer. Until the app has reached the server once, an unreachable server
makes sign-in offer to try again or to choose a different instance; after that,
the app opens on the server details it remembered and refreshes them in the
background. A build without a server of its own starts at the instance picker,
as upstream.

The Help menu links to the build’s source revision, and the macOS About panel and
the client information at the foot of settings show its short commit, as in
`2026.1128.359 (abc1234)`. Signed builds and the previous installable bundle are
staged under the private staging directory’s `solocrew/` subdirectory. See the
[fork guide](../../fork/README.md) for commands.

## SoloCrew settings

On macOS the crew rail has a settings button after the Add a crew button. It
opens SoloCrew settings, with a Folder tab, a Steward tab, an Agents tab, a Configs tab and a Devices
tab. The Add a crew dialog also offers Create an Agent and Add a Device there (see Creating an agent and
The Devices tab), and an agent's channel settings have an Agent tab (see The Agent tab in channel
settings). Windows, Linux and the web app show none of them, because only the macOS app has the
local half.

### Files

`SOLOCREW_HOME`, by default `~/.solocrew`, holds:

- `config.json`: the SoloCrew folder, the Claude config folders the user added, the
  Steward (under `steward`; a file that still calls it `sprite` is read too): its name,
  Claude config folder, bot application and user IDs, community, channel, owner and the
  server's API address, and the agents (under `agents`; see Agents): each with the ID the
  Mac app gave it when it was first saved, its name, harness (`claude`, or `codex`, `grok` or
  `antigravity` for one through OpenAB; see Agents through OpenAB), config folder, conversations
  at once (`maxSessions`, for one through OpenAB), main folder, extra folders, device (`local` for
  this Mac, else a paired device's ID; see Agents on devices), chat mode, model provider, model,
  effort, bot
  application and user IDs, crew, channel, owner, the server's API address and whether it
  asks before each action, the paired devices (under `devices`; see Devices), the Stewards on
  them (under `stewards`), which Steward is resident (under `resident`; see Stewards on
  devices), the claimed agents of OpenClaw and Hermes gateways (under `claimed`; see Claimed
  agents) and the SoloCrew folder's GitHub repository (under `workspaceRemote`: the account,
  `owner/name` and how far connecting it got; see Syncing the SoloCrew folder). It never holds a bot
  token or a password. A save keeps what a later build wrote
  there and this one doesn't read: other top-level keys, and other fields of the Steward, an
  agent, a device, a Steward on a device or a claimed agent (matched by ID), so going back to an
  older build loses none of them. A whole record this build can't read is dropped, as reading it
  dropped it; a record or key this build removes stays removed, and a file that called the Steward
  `sprite` is written with it under `steward`.
- `data/steward/`, the state folder of Claude's Discord channel plugin: `.env` with
  `SOLOCREW_BOT_TOKEN` and `DISCORD_API_URL`, `access.json`, which lets only the owner
  through: by direct message on an allowlist, and in the Steward's channel without having
  to mention it, and `claude-settings.json`, present while "Don't ask before each action" is
  on so only this launch skips Claude Code's bypass-permissions warning. A token the build
  before the rename left in `data/sprite/.env` is still read; the next start writes it into
  `data/steward/` and removes the old file. The token's name is one only SoloCrew's patched
  plugin reads (see the patch's token part), so a copy of the plugin SoloCrew hasn't patched
  finds no token and stops rather than send it to Discord. A `.env` written by a build before
  that name holds `DISCORD_BOT_TOKEN`, which is still read; the next start writes the new name.
- `data/agents/<agent ID>/`: each agent's own state folder for the plugin, with the same
  `.env`, `access.json` (for that agent's owner and channel) and `claude-settings.json` as
  the Steward's. A Steward on a device keeps its `.env` in one too, under its own ID. For an
  agent or Steward on a device, no plugin reads this copy, and only a saved token rewrites
  it under the new name; each start writes the new name into the device's own `.env`. An agent
  through OpenAB keeps there `.env` as well, then `openab.toml`, OpenAB's own files (`.openab/`:
  its sessions and caches) and its control socket `ctl.sock`.
- `data/keys/`: the API keys the user typed in the app, one file each, named after the key, holding its
  value as typed (see Keys).
- `bin/`: the `bun` SoloCrew downloads when the Mac has none (see Running the Steward).
- `tools/`: what agents through OpenAB need, each in `tools/<tool>/releases/<version>/` with a
  `current` link to the release in use, only ever switched by moving a new link over it: `openab`
  and, for Codex agents, `codex-acp` (see Agents through OpenAB).
- `ssh/`: each device's key pair in `<device ID>/` (`id_ed25519` and `id_ed25519.pub`), the
  devices' host keys in `known_hosts`, and `askpass`, the script that hands ssh the password
  while a device is paired (see Devices), with an empty `askpass-<random>` file while each
  password login runs; this Mac's key for the SoloCrew folder's GitHub repository in
  `workspace/<owner>/<name>/`, and GitHub's host keys in `github_known_hosts`.
- `machine-name`, this Mac's name in the folder's commits; `workspace-sync.sh`, the sync's script
  (0700), and `workspace-sync.json`, what its last run did (see Syncing the SoloCrew folder).

Folders are readable by the owner only (0700) and so are the files (0600), except
`bin/bun` and the tools' programs, which are executable, `ssh/askpass` (0700), and the public keys and
`known_hosts` OpenSSH writes in `ssh/`, which may be 0644 inside those folders.

### Folder

The Folder tab shows the SoloCrew folder, by default `~/SoloCrew`, and changes it with a
folder picker. Like Dropbox, the folder is there as soon as the app knows it: the macOS app
creates it when it starts, again whenever settings open, and a newly picked one right away.
When it can't (a drive that isn't mounted, say), it logs that and settings still open, so
the user can pick another folder. The Steward runs in this folder. Each time, it also starts the
folder's history once git is there, kept outside the folder, and the tab says under the folder where
it is, or why there is none (see The SoloCrew folder's history).

When the folder changes and a recorded Steward's Claude config sits inside the old one (as
its own `harness/claude/steward` does; `~/.claude` never moves), the config follows to the same place in the new
folder when that is there or the old one is gone, as after moving the whole folder. While
only the old one is there it stays, so a config that is signed in isn't cut off. Each
agent's Claude config follows the same way, and so do its main folder and the extra folders
inside the old folder's `workspace/`, `workspace/` itself included; extra folders anywhere
else stay where they are. A main folder found at its new place follows only when it is a
folder inside the new `workspace/` once symbolic links are resolved, as saving requires, and
is saved as that folder; a link there that leads out leaves it at its old path.

### The SoloCrew folder's history

SoloCrew keeps the SoloCrew folder's git history, on this Mac and on every paired device, so its files
can be committed and the folder can later be synced between the Macs through git. Nothing waits for
git: the Steward and agents run, here and on devices, whether it is there or not.

The history is kept outside the folder, in `~/.solocrew/workspace.git` (on this Mac, in
`SOLOCREW_HOME`), a git repository whose work tree is the folder: its `core.worktree` records the
folder's real path. The SoloCrew folder itself is not a git repository: there is no `.git` in it, and
the app never passes `GIT_DIR` or `GIT_WORK_TREE` to an agent. Claude Code keys several things on the
git repository a folder is in: auto memory (all worktrees and subdirectories of one repository share
one auto memory directory; outside a repository, the project root is used), folder trust, the Bash
commands approved with "don't ask again" and a plugin's local scope. Were the SoloCrew folder a
repository, every agent in `workspace/` that uses the same Claude config would share one auto memory,
and lose the memory it kept before, and all of them would share their approvals. With the history
outside, nothing in the folder looks like a repository, so Claude Code, and anything an agent runs,
behaves as it would without it. To look at the history by hand:
`git --git-dir ~/.solocrew/workspace.git log` (git takes the work tree from `core.worktree`).

- What is tracked: everything in the folder except what the rules below leave out, which is the
  same on every Mac: sign-ins, conversation histories, caches and keys (`.env` and the like), and
  every folder's local Claude Code settings (`.claude/settings.local.json`), which hold one Mac's
  choices. A Claude config in `harness/claude/<name>/` is one config on every Mac with that name:
  its instructions, settings and skills are shared, its sign-ins, conversations and caches never
  are, so it is tracked by allowlist (`CLAUDE.md`, `settings.json`, `skills/`, `agents/`,
  `commands/`, `hooks/`, `output-styles/`), and a file a later Claude Code adds to a config stays on
  its Mac unless the rules name it. Other harnesses' folders aren't tracked yet. A repository inside
  the folder (a project an agent works on, say) stays its own: git doesn't track its files. Which
  folders each Mac keeps isn't chosen in these rules. A `.gitignore` further down can track a file
  the rules leave out, as git allows.
- The rules, after a comment that says what they are:

  ```
  /harness/*
  !/harness/claude/
  /harness/claude/*/*
  !/harness/claude/*/CLAUDE.md
  !/harness/claude/*/settings.json
  !/harness/claude/*/skills/
  /harness/claude/*/skills/synced/
  !/harness/claude/*/agents/
  !/harness/claude/*/commands/
  !/harness/claude/*/hooks/
  !/harness/claude/*/output-styles/
  .env
  .env.*
  *.pem
  *.key
  *.p8
  *.p12
  id_rsa*
  id_ed25519*
  .credentials.json
  **/.claude/settings.local.json
  .DS_Store
  node_modules/
  __pycache__/
  .cache/
  .venv/
  ```

  `skills/synced/` is where Claude Code keeps the skills synced from the signed-in claude.ai account
  (one folder per account bucket): that account's cache, never tracked. A link in `skills/` (to a
  skill kept elsewhere in the SoloCrew folder, say) is tracked as the link it is.
- git on this Mac: `/usr/bin/git` while `xcode-select -p` names Apple's Command Line Tools, or
  Xcode, with a git in them; else the first other git on the login shell's PATH (Homebrew's, say),
  never `/usr/bin/git` by another name (a link to it, or its folder spelled another way).
  `/usr/bin/git` is never run without them: it would open Apple's installer instead.
- Whenever the macOS app makes sure the folder is there (when it starts, whenever settings read
  its state, right after a folder is picked), once git is there it starts the folder's history
  unless git reads the one in `workspace.git` as the folder's already (its work tree compared by
  identity, as git may name it by another path): `git --git-dir=<history> --work-tree=<folder> init`
  on `main`, the rules as the folder's `.gitignore` (after the lines of a `.gitignore` already there,
  so the rules win where they differ), one commit with that file alone by
  `SoloCrew <noreply@solocrew.invalid>`, then `core.untrackedCache` turned on, as the folder can hold
  many thousands of files, and `core.fsmonitor` too when that git's `git version --build-options`
  lists `fsmonitor--daemon` and it is 2.48 or later (before 2.36 the setting names a hook to run,
  which makes an older git miss changes; the daemon's macOS fixes run to 2.48); the daemon watches a
  work tree whose history is kept elsewhere as well. The `.gitignore` already there is kept byte for
  byte, with its mode, the rules appended after its lines, and one that holds the rules already is
  left as it is; one that isn't a plain file of its own (a link, or a hard link another file shares)
  or can't be read is never changed, and no history is made. The history is made in a folder of that try's own in `~/.solocrew`
  (`.workspace-git-<random>`), its first commit taken from a `.gitignore` there, then renamed into
  place, the folder's `.gitignore` first and the history last, so a history in place always has the
  rules as its first commit, and a try cut short (the app quit midway) leaves nothing in the SoloCrew
  folder. When the `.gitignore` changed meanwhile (edited, or replaced by a link), or a `.git` or
  another try's history appeared, nothing is moved in and the tab says so (the next try starts over
  from them); where there was no `.gitignore`, the new one is copied in only while there still is
  none, and the history is renamed in, which never replaces a folder with something in it. A try
  removes only the folder it made. git runs without the account's own git settings (global and
  system), hooks or signing, with SHA-1 objects and plain refs, and these steps don't start the
  fsmonitor daemon.
- A folder that has a `.git` (a file or a folder) is a repository someone made by hand: SoloCrew
  makes no history for it, deletes nothing, and the Folder tab (or that device's status) says the
  folder is a git repository itself, so SoloCrew can't keep its history while that's there. A
  repository the folder is inside doesn't matter to the history, which is outside both; Claude Code
  then keys on that repository, as it did before SoloCrew kept a history. The home folder, the folder
  the history is kept in (`~/.solocrew`, or `SOLOCREW_HOME`), a folder holding either, or a folder
  inside the latter (the history itself, picked by mistake, is never set aside) never gets one, by
  identity rather than by path (macOS reaches one folder by more than one path, the Data volume's
  say), their parents walked by `..`. The folder's real path is read once and used for every step, so
  a link to it that leads elsewhere meanwhile makes none that time. What went wrong is logged (the
  step, not the path) and said.
- Another folder: `core.worktree` names the folder the history belongs to. When the app is pointed at
  a different SoloCrew folder, the history there (or anything at `workspace.git` git doesn't read as a
  history) is set aside as `~/.solocrew/workspace-<YYYYMMDD-HHMMSS>.git`, in this Mac's time (with
  `-2`, `-3`… added when that name is taken, so nothing set aside earlier is replaced), kept and never
  deleted, and a new history starts for the new folder. It is set aside only once the new one is made,
  right before that is moved in, so a switch that fails leaves it in use; only what was there when it
  was read is set aside, never a history another try put there since; when git gives no answer,
  nothing is set aside. A history is set aside only while the app holds its lock (`solocrew.lock`, as
  the sync and the task tool take it, with `"by": "solocrew"`), which goes aside with it, so no run is at
  work in it meanwhile; one left behind is taken over as the sync takes it over; held for 30 seconds by
  another, the switch fails and says to try again.
- Agents never see it: agent and Steward windows start with `GIT_DIR` and `GIT_WORK_TREE` removed from
  their environment, on this Mac and on devices, as does the device's login script, and the claude
  this Mac runs to list and install the plugin. An agent's own `git` in `workspace/<name>/` answers
  "not a git repository", unless its folder is in a repository of its own (a product's clone) or the
  SoloCrew folder sits inside one (a home folder kept in git, say).
- The Folder tab says under the folder where its history is (SoloCrew's own folder,
  `~/.solocrew/workspace.git` by default), or why there is none: git isn't installed on this Mac, with Install git, which runs `xcode-select --install`
  (Apple's installer opens in a window of its own and takes a few minutes; what `xcode-select` said
  shows when it can't), and Check again, which reads the state again and so starts the history once
  git is there; or what went wrong, with Check again.
- On a device, git is looked for the same way (`/usr/bin/git` while `xcode-select -p` there names
  the Command Line Tools with a git in them, else the first other git in the folders its tools are
  looked for in, looked for only then, never `/usr/bin/git` by another name). Its SoloCrew folder
  is always `~/SoloCrew` (made 0700 when missing), and its history `~/.solocrew/workspace.git`, made
  unless git reads the one there as `~/SoloCrew`'s (whatever its spelling), by a fixed script: in a
  folder of its own inside `~/.solocrew` (`.workspace-git-<random>`), one `git init` with
  `~/SoloCrew` as its work tree, from a template whose config turns `core.untrackedCache` on, and
  `core.fsmonitor` on the same terms as on this Mac, and whose `info/exclude` holds the rules, then
  `main` as its branch, without the account's own git settings; then, while nothing is at
  `~/.solocrew/workspace.git`, it is moved there by one rename, so it is there whole or not at all,
  and one someone else made meanwhile is never touched (one that appeared in the moment before the
  rename, which `mv` puts this one inside, gets it back out). A try cut short leaves nothing in
  `~/SoloCrew`. There is no `.gitignore` and no commit: the device's history starts when it joins the
  shared one, which brings the tracked `.gitignore`. Run again, it changes nothing, so rules a later
  build changes don't rewrite a device's exclude made earlier; a run that finds another one's there
  says it is there once git reads it so, while a branch it couldn't set stays a failure. A
  `~/SoloCrew` with a `.git` of its own gets none, as on this Mac, also when one appears while the
  history is made (it is looked for again right before the rename); something else at
  `~/.solocrew/workspace.git` (another folder's history) is left as it is, and said. A `~/SoloCrew`
  that is, or holds, `~/.solocrew` or the home folder (through a link, say), or is inside
  `~/.solocrew`, never gets one, by identity (`-ef`) up the parents of each, walked on their own (a
  `~/.solocrew` that is a link has the parents of where it leads). `~/SoloCrew`'s real path is read
  once and taken by every check and by `git init`, and the history isn't moved in when the link
  leads elsewhere by then. Each run first replaces a login script there (`~/.solocrew/start-agents.sh`)
  that isn't this build's, history or not; while it can't be, no history is made. It runs right
  after pairing (in the background; how it went is logged), at the start of every start of an agent
  or a Steward there (a start that can't make it logs that and goes on), and when the Devices tab
  shows the device.
- A device's check (Create an Agent, the form of a Steward on a device) says whether git is there,
  apart from the tools a start waits for. The form then says git is missing and offers to install
  it: with Homebrew there, `brew install git` over SSH after a confirmation, as tmux is installed;
  without it, installing Homebrew brings the Command Line Tools, and git with them, so the form
  says that and offers Homebrew's install (the line about tmux offers it when tmux is missing
  too). The Devices tab says, once a device is reachable, when git is missing there or why its
  folder has no history, with Check again; when the device can't be asked, it says the device
  couldn't be reached. The Folder tab's Install git shows it is opening the installer until
  `xcode-select` returns, and its Check again says when the settings couldn't be read.
- The Discord plugin in a repository: Claude Code keeps a folder's local scope in the
  `.claude/settings.local.json` of its checkout (the nearest folder at or above it with a `.git`),
  which every folder of the checkout reads. SoloCrew never makes the SoloCrew folder one, so unless
  the folder sits inside a repository of the user's own, the plugin a start turns on for the Steward
  is on in the SoloCrew folder alone, and an agent in `workspace/` gets a copy of its own; but an
  agent whose folder is in a repository (a product's clone in `workspace/`, say) shares the checkout's, and a manual Claude Code session there with a config that has the
  plugin installed starts it too. Without a token it stops right away (it reads
  `~/.claude/channels/discord/.env` and exits asking for `DISCORD_BOT_TOKEN`), and the session goes
  on without it. A start counts a copy installed for another folder of the same checkout as one
  Claude Code loads there, so it installs no other; a folder in a repository of its own inside the
  clone isn't in the same checkout. A folder's checkout is found from its real path, as Claude Code,
  run in it, finds it: an agent whose folder is in a clone through a link to a folder outside it isn't
  in the clone's checkout. On a device, the device finds the main folder's checkout (the nearest
  `.git` at or above its real path, or the folder itself outside one, a linked worktree counting as a
  checkout of its own there, so such a folder gets a copy of its own rather than share its main
  checkout's) and says which listed copies' folders are in the same one. The checks of the settings
  that add plugin folders read the checkout's `.claude/settings.json` and `.claude/settings.local.json`
  too (see Security).
- Trust in a repository: Claude Code keys a folder's trust on the top of its repository (a linked
  worktree's main checkout), so a start trusts that folder, where an agent whose folder is in a clone
  would otherwise stop at the trust dialog, as well as the main folder itself; on a device too, where
  the device finds a linked worktree's main checkout the same way. Agents in such a clone share its
  auto memory per Claude config and the Bash commands approved there with "don't ask again"; every
  other agent in `workspace/` keeps its own, as without SoloCrew's history.

### Syncing the SoloCrew folder

Like Dropbox, everything in the SoloCrew folder syncs between the owner's Macs, all the time, except what
the rules above leave out (sign-ins, conversation histories, caches, keys) and what each Mac's sync leaves
out as it finds it. With only this Mac, the history stays on this Mac: the sync commits the folder every
minute, and there is no remote. Adding the first other Mac connects the folder to a private GitHub
repository, made with this Mac's GitHub CLI sign-in; from then on the sync also merges the other Macs'
commits and pushes this Mac's. Every Mac gets a key of its own that can read and write only that
repository (a deploy key). Joining other Macs to the repository, and choosing which folders each Mac keeps,
come later.

- **This Mac's name**: commits, conflict copies and the deploy key's title name the Mac they come from,
  from `~/.solocrew/machine-name` (one line, 0600): this Mac's `scutil --get LocalHostName`, written once
  and never changed after (renaming the Mac doesn't rename its history), with `-2`, `-3`… while a paired
  device has that name (compared as device names are). One macOS can't give is `Mac`.
- **The job**: `~/.solocrew/workspace-sync.sh`, a fixed `/bin/sh` script whose second line names the git to
  run, and the LaunchAgent `tw.hanamizuki.solocrew.workspace-sync` in `~/Library/LaunchAgents`, which runs
  it every minute and when it loads, as a background job shown under the SoloCrew app in Login Items. The
  app writes them, with `<history>/info/solocrew-exclude` (the Claude configs below) and
  `<history>/info/solocrew-rules` (the folder's built-in rules), whenever it makes sure the folder has its
  history and the history is there, each only when it changed (the script by renaming a new file over it,
  so a run in progress keeps its own), and loads the LaunchAgent with `launchctl bootstrap gui/<uid>`
  unless `launchctl print` finds it loaded (after a change, `bootout` first). It never enables a job the
  user turned off. The app needn't be open for it to run. Only the account's own SoloCrew home
  (`~/.solocrew`) gets the job: one with another `SOLOCREW_HOME` gets the script, for the app's own runs.
  To stop it by hand: `launchctl bootout gui/$(id -u)/tw.hanamizuki.solocrew.workspace-sync`, then remove
  the plist. When the app can't write or load them, it puts why in the status file (`The sync couldn’t
  start: …`), over what the folder's last run wrote, so the Folder tab says so.
- **Each run** takes the SoloCrew folder's lock (`solocrew.lock` in the history, as the task tool takes
  it: `mkdir`, an `owner` with its process, host, start and a random ID, here with `"by":
  "workspace-sync"`; stale when its process is gone on this host or it is over 10 minutes old, except
  that the job never takes over a run of its own still at work on this Mac, by the mark and the process's
  command, however long a first push takes; taken over through `solocrew.lock.takeover`). Busy, the run
  gives its round up; the app's own run waits a minute. The lock is checked again before the commit, the
  switch and the push, and let go only while it is still the run's. Each run keeps its scratch files in a
  folder of its own in the history, `solocrew-sync.<process>`; one left by a run that is gone is
  removed. git runs as the history's other steps run it
  (`--git-dir`/`--work-tree` as arguments, none of the account's settings, hooks or signing), in the
  folder `core.worktree` names. A run fails, saying why, while a rebase, merge, cherry-pick or revert
  someone else started is under way (it never undoes one), when the history isn't on `main`, when the
  folder has become a repository itself (a `.git` in it, which the app refuses too), or when the
  app hasn't written its files yet; a lock file a killed git left over 10 minutes ago (`index.lock`,
  `HEAD.lock`, the branch's or the remote branch's) is removed; with
  `/usr/bin/git`, the Command Line Tools must be there (the stub would open their installer). Then:
  1. **Fetch** `origin`, when there is one, before committing, pruning what it no longer has (a repository
     deleted and made again gets this Mac's history pushed into it).
  2. **What stays on this Mac.** Left out, and listed in the status file: a folder holding a `.git` (a
     repository of its own; one this history tracks that became one since, `git init` there, stays at its
     last committed version, as a kept file does); a new or changed file over 100 MB (GitHub's limit); a file named as keys are
     (`id_ecdsa*`, `id_dsa*`, `.netrc`, `.git-credentials`, `.npmrc`, `.pypirc`, `*.jks`, `*.keystore`,
     `*.pfx`); each Claude config the app knows inside the folder other than right in `harness/claude/`
     (whose allowlist takes only instructions, settings and skills), the whole folder; a config that is the
     folder itself stops the sync; a `harness/claude/*/settings.json` or a project's `.claude/settings.json`,
     which Claude Code reads as well (by any case), with anything in its `env`, whatever its
     names and values, or any header an HTTP hook sends, or that can't be read as JSON, so the values stay
     on this Mac (the Folder tab says to move them out of `settings.json`); and what the keep list holds
     (below). The history's `info/exclude`, which is
     this Mac's own, holds them under a line of SoloCrew's that each run writes again (only when it
     changed), after the folder's built-in rules and the key names, so no change to a tracked
     `.gitignore` takes those away; lines above SoloCrew's are the user's. A tracked file over 100 MB, a
     settings.json with an env, a config's tracked files and a tracked file the built-in rules or key
     names match (committed by hand, say) stay at their last committed version.
  3. **Commit** the rest: `git add -A` (leaving out by pathspec what stays at its committed version,
     names with a line end, and a repository of its own a tracked `.gitignore` lets in), then, of what is staged: a blob over 100 MB, a settings.json with an env,
     a config folder made since the scan, and anything new the built-in rules or key names leave out,
     even where a tracked `.gitignore` lets it in (`!.env`, say), or with a line end in its name, are
     taken out again (the last kinds onto the keep list). One commit by
     `SoloCrew (<this Mac's name>)`, `sync <this Mac's name>: <n> files`. What the task tool commits as
     its agents is committed already.
  4. **Merge**, when both sides moved: in an index of its own, so nothing in the folder changes meanwhile
     and no merge is ever left in progress: git's three-way merge of whole files, then each file both
     sides changed: a text file through git's line merge (a `.gitignore`, by any case, keeps both sides'
     lines);
     otherwise, like Dropbox, the other Macs' version stays and this Mac's goes beside it as
     `<name> (conflict <this Mac's name> <YYYY-MM-DD HHMM>)<.ext>` (`… 2`, `… 3` while the name is taken;
     `<name>` cut at a character's end when the whole would pass the disk's 255 bytes;
     where a folder above it is a file on the other Macs, the folder takes the name). One merge commit
     with both sides as parents, so every commit and its author stays.
  5. **Held**: the folder doesn't move, nothing is pushed and this Mac's commits wait, with the paths in
     the status file, when the merge would overwrite, delete or write into something this Mac keeps to
     itself: a path the other Macs added where something here isn't tracked (a file, a clone of its own,
     a folder the rules leave out, a folder inside a repository of its own whatever a tracked
     `.gitignore` says; not a path that is, on this disk, the same file as one the merge deletes: that
     file renamed by case or Unicode form), a path this Mac keeps at its
     committed version that they changed, or
     a file it can't write (locked in Finder, in a folder it can't write). The next round tries again,
     once one of them is renamed or unlocked. A file the merge changes that was written in the last
     5 seconds (an agent at work) makes the switch wait a round too.
  6. **Switch**: when it changes a `.gitignore` (by any case: the disk and git find `.GitIgnore` for it),
     what the rules leave out is listed first, each by the rule
     it matches (a folder a rule leaves out as one, else each file), into `<history>/info/solocrew-kept.pending`,
     and the round stops when that can't be written. With the lock and its commit still the run's, `git
     checkout --no-overwrite-ignore -B main <merge>`, after setting aside the old name of a file renamed as
     above when it is as this Mac committed it (git folds only ASCII case, so it would take one renamed by
     Unicode case for an untracked file in its way), back in its place when the checkout fails and nothing
     took it (git refuses, changing nothing, when a file it would
     change was edited since the commit or an untracked file is in the way; the next round commits the
     edit and tries again). A file it said it switched and didn't write, or deleted and didn't, takes the
     folder back to this Mac's commit, the round held. However the run ends (also after a checkout that
     stopped once it wrote the folder), what the old rules left out and the new ones don't stays out on
     this Mac, on the keep list (`<history>/info/solocrew-kept`), listed as left out; a pending list a run
     that died left is finished at the next run's start, before anything is committed.
  7. **Push** `origin main` when this side is ahead, the lock still the run's, unless the repository is
     public now: its GitHub page answers signed out (a private one's isn't found), and the run fails
     saying so, this Mac's commits kept here; no answer proves nothing, and the push goes.
- **The status file**, `~/.solocrew/workspace-sync.json`, written at the end of every run that took the
  lock: `folder` (the work tree it ran in), `lastRun`, `lastSuccess` (kept from before when a run fails),
  `lastError` (one line: ssh's refusal or git's error first, with the files a refusal names), `keyRefused`
  (GitHub turned this Mac's key away), `leftOut` (`repository`, `large`, `key`, `config`, `secret`,
  `rule`), `held` (`inTheWay`, `kept`, `locked`) and `conflicts` (the copies the last switch that made any
  made). Nothing is kept from a status of another folder, and the app shows one only for the SoloCrew
  folder it has now.
- **What it can't keep from GitHub**: commits made by hand with git outside SoloCrew go as they are,
  with their history. A file a dropped rule left out, made while the switch runs, follows the new
  rules, and an agent's save that lands while git itself writes the folder can be overwritten. The task
  tool can take over a run's lock after 10 minutes; one that commits in the moment between the run's
  last check and its switch loses that commit from `main` (git's reflog keeps it).
- **Connecting** (once), where it is needed (below). The app asks the GitHub CLI, found on the login
  shell's PATH as tmux and claude are, with its own sign-in only (no token or host from the environment):
  `gh auth status --json hosts --hostname github.com` says whether this Mac is signed in, as whom, and
  whether the token has the `repo` scope. Not installed → `brew install gh`, then the sign-in, to copy;
  not signed in, or a token GitHub revoked → `gh auth login --hostname github.com --git-protocol https
  --web` (it shows a code and opens GitHub's page); without `repo` → `gh auth refresh --hostname
  github.com --scopes repo`; with Check again. A gh too old for `--json` (before 2.81) says how to update
  it. Signed in, the app shows the account and the repository's name, `solocrew-workspace` by default.
  The app never sees or stores the token: every GitHub call is a `gh api --hostname github.com` with
  fixed arguments. Each step is saved in `config.json` (`workspaceRemote`: the account, `owner/name` and
  how far it got: `repository`, `key`, `connected`) before the next, so trying again continues; a name
  given while one is recorded is refused, and a recorded repository deleted on GitHub since is made again:
  1. The repository `<account>/<name>`: an empty private one is used; one with anything in it, or a
     public one, is refused; a missing one is made private (one GitHub made for another account, the
     GitHub CLI's since it was asked, fails the connect).
  2. This Mac's key for that repository (GitHub takes a deploy key for one repository only):
     `~/.solocrew/ssh/workspace/<owner>/<name>/id_ed25519` (0700/0600), made unless it is there, added as
     a deploy key that may push, titled `SoloCrew <this Mac's name>`, unless the repository has it.
  3. GitHub's SSH host keys, from its API (`/meta`), written to `~/.solocrew/ssh/github_known_hosts`.
  4. In the history's own config: `core.sshCommand`: ssh with no ssh config, the deploy key alone, no
     agent, only those host keys, never a prompt, and a connection that stops answering dropped within a
     minute (each path quoted; a `SOLOCREW_HOME` ssh would misread is refused); `main`'s upstream; and
     last `origin` (`git@github.com:<owner>/<name>.git`), so a run of the job never sees a remote without
     the rest. With no commit yet, an empty first one. Then one run
     of the sync, which pushes.

  With a recorded remote it does the steps after the first again, so it also adds this Mac's key back:
  GitHub deletes a deploy key when the OAuth token that added it is revoked, and it revokes one by itself
  once an account has more than ten GitHub CLI tokens with the same scopes. The sync then fails with
  ssh's "Permission denied", and the Folder tab offers to add the key again. Pointed at another SoloCrew
  folder (not while a connect runs, nor once one began while its dialog was open), the app drops
  `workspaceRemote` and takes the remote off the current history, checking that it is gone (else the
  choice isn't saved; without git, one in the history's config fails it too; a choice that can't be
  saved puts a connected remote back), so nothing of the old folder is pushed even while the new one can't have a history
  yet; the new folder's history has no remote.
- **Where it shows**: the Folder tab says whether the folder syncs with GitHub (which repository) or only
  this Mac has it, when it last synced, that the sync hasn't run for 15 minutes (with where to allow it in
  Login Items), why the last sync failed, Add this Mac's key again after GitHub turned it away, what stays
  on this Mac and why, what holds the merge back, and the conflict copies. While the folder isn't
  connected and devices are paired, the Folder and Devices tabs say it doesn't sync with them and offer to
  connect it. Add a Device, while the folder isn't connected, first connects it. "Change…" asks first
  while the folder is connected, and waits while a connect runs and until the tab knows whether it is.

### Setting up the Steward

The Steward is Claude Code running in tmux on this Mac, connected to the server as a bot
through Claude's official Discord channel plugin.

- Claude configs: first the SoloCrew folder's own, `<SoloCrew folder>/harness/claude/steward`,
  chosen by default and listed even before it exists; then `~/.claude` when it exists; then
  the other folders in `<SoloCrew folder>/harness/claude/` (hidden ones left out), as a device
  lists its own; then the configs the recorded Steward and agents use, which stay on offer after
  the SoloCrew folder moves away from them; then folders the user adds with a folder picker. No
  other folder is searched. A choice the list no longer offers (the old folder's own config, after the
  SoloCrew folder changed) moves to the recorded Steward's config, or to the first one when
  there is none; any other choice stays. New config on This Mac… and the names other Macs have
  make a config here, as in Create an Agent (see Creating an agent); Create waits while one is made.
- The chosen config is checked: `tmux` and `claude` must be on the PATH of the user's login
  shell (an app opened from Finder gets a minimal PATH), the config must be signed in, and
  the plugin is installed or not. `bun` isn't asked for: starting fetches it when needed.
  A config folder that doesn't exist yet counts as not signed in without asking `claude`,
  which would create it; signing in with the command shown creates it. Missing tools are
  listed with a command to copy and a way to check again; a config that isn't signed in
  shows the command that signs it in. Create stays disabled until a finished check of the
  config chosen right now passes both.
- Crew. Choose an existing crew the user owns or name a new one.
- Username: the username of the Steward's bot, by Create an Agent's rule (see Creating an agent):
  until the user types in it, the Steward's name with each space, `-` and `.` as `_` when that is
  already a username (`Steward` by default), else empty, with a note asking for one, and Create waits
  for one the server's username rule takes. The bot has no nickname, so its channel and direct
  messages show this username. A failed try keeps whether it was typed: the setup opened again shows a
  typed one, and one that followed the name follows it again. A typed one is also kept until the
  Steward is set up, across a restart and signing out, as an agent's is, and its setup shows it while
  the Steward isn't set up and is this account's on this server.
- "Don't ask before each action", off by default: the Steward then starts with
  `--dangerously-skip-permissions`, and Claude does anything it decides to without asking,
  except what the config's own rules say to ask about. It can be changed later on the
  Steward page, which says why when the Mac app refuses the change. While a change is being
  saved, the page shows it, and the choice, Start and Restart can't be pressed until the save
  ends. A restart applies it, and until then the page says the running Steward still uses the
  other mode (read from the running claude's command line, anywhere among its
  arguments before the channel, the last one the launch fixes, since a wrapper named
  `claude` may put its own first, an `--add-dir` included).
- Create makes a bot application named after the Steward (`Steward` unless the user names it
  otherwise), whose bot the server makes with the username from the field, creates the crew if it
  is new, adds the bot to it with permission to view, send, read history, react, attach files and
  embed links, gives the bot the field's username again, makes a text channel `steward`, and starts
  the Steward. Every try gives that username once the bot is in its crew, before the channel, so one
  changed before Try again reaches a bot already made; the server keeps a username the bot has
  already as it is, without counting a change. When the server refuses the username itself, as it
  makes the bot or then, the field says why, as in Create an Agent, and the try stops with the
  Steward unfinished, so the tab keeps showing its setup. The channel is the user's and the bot's
  alone, as the Steward's replies
  may hold the user's paths and settings: its overwrites deny everyone in the crew View Channel,
  allow the user, as a member, the permissions the bot got, and allow the bot those plus Create
  Public Threads and Send Messages in Threads, the overwrite an agent's channel gives its bot, so
  the phone tells the channel is the bot's whatever the Steward is called. The crew's owner and
  its administrators see it as they see every channel, and the user can let others in later in
  the channel's permission settings. The server takes those overwrites from the crew's owner,
  which the user is in every crew the field offers. A Steward set up before the app kept its
  channel private keeps that channel as it is, seen by the whole crew; its owner can make it
  private in the channel's permission settings, letting in both themselves and the Steward's bot,
  which has no overwrite of its own there. Each result is saved
  on this Mac before the next request, so trying again after a failure continues where it
  stopped: no second bot, community or channel. The exception is a request the server
  carried out whose answer never arrived: with nothing to save, a retry makes that bot,
  community or channel again. Avoiding that needs the server's help and isn't done yet. A
  bot that is already in the community counts as added. When the token is gone but the
  record isn't (only `config.json` restored, say), setup makes a new bot and adds it to the
  recorded crew, then gives it the bot's overwrite on the recorded channel, which it couldn't see
  otherwise; the lost bot keeps its own, as it stays in the crew. Saved before it joins the crew,
  that bot makes the Steward look set up, so the
  window keeps it in the app's storage, outside any account's, as soon as a try finds the token
  lost, and until a try has added its bot, given it its username and given it that overwrite, also
  after a restart or signing out, the Steward counts as not set up: the Steward tab shows its setup
  rather than its status, without Make resident, and Create there sends only the invite, the
  username and the overwrite again, then starts it. This holds for any try once the channel exists: a
  channel an earlier try made but the Mac app couldn't save, which the next try saves first, doesn't
  make the Steward look set up before that try has given the username. Until the channel exists the user
  may switch to another crew: picking another one they own moves the Steward there,
  and picking a new one makes it, unless this setup already made one, which is reused.
- The Steward belongs to the account that made its bot, on that server. From then on the Mac
  app refuses any change of its owner or server, and a result it couldn't save is kept
  with the account and server it was made for. The finished Steward's page shows the
  current crew name and links to its channel. The page shows the crew ID if the name
  is unavailable. Signed in as another account or to another server, settings show whose
  Steward it is and where. A setup holds on to
  the account it started with: if the user switches accounts or servers part way, it sends
  nothing more and says why; what it already got stays recorded for the first account.
- The setup doesn't belong to the window: only one runs at a time, it keeps running when
  the user switches tabs or closes settings, and a result the Mac app couldn't save stays
  for the next try. Settings opened again show the setup still running, or its outcome.
- The bot token reaches the macOS app once and is written only to `.env`. It isn't logged
  and the window never gets it back.

### Running the Steward

- tmux session `solocrew`, window `steward`, on tmux's default socket.
  `SOLOCREW_TMUX_SOCKET` and `SOLOCREW_TMUX_SESSION` choose others, for tests. tmux targets
  name the session exactly, `=solocrew:`, and the Steward's window too, `=steward`: tmux
  otherwise takes a prefix, so `solocrew:steward` could open an agent's window named
  `steward-2`, and `solocrew:` another session whose name starts with `solocrew`. The app runs
  tmux with `-u`, so what tmux lists keeps its tabs and non-ASCII names even when the app,
  opened from Finder, has no UTF-8 locale, and it passes an argument ending in `;`, which
  tmux would take as the end of its command, with that `;` written as `\;`.
- The app marks the windows it opens with a tmux user option, `@solocrew_steward`; windows
  the build before the rename marked `@solocrew_sprite` count as its own too, so it can
  still stop or replace them. A window with the Steward's name but without a mark isn't the
  Steward: it is never closed, status reports the name
  as taken, and Start refuses until the user closes or renames it.
- The window runs the user's login shell in the SoloCrew folder, so the user's PATH
  applies. The shell then hands over to a fixed `/bin/sh` script that removes
  `DISCORD_BOT_TOKEN`, `SOLOCREW_BOT_TOKEN`, `DISCORD_ACCESS_MODE` and `CLAUDE_CONFIG_DIR`,
  whatever the tmux server or the user's startup files set (the plugin takes a `.env` value
  only for a name its environment doesn't set, so the token is the state folder's), puts
  SoloCrew's `bin/` folder last on PATH (the user's own `bun` comes first), changes into the
  folder claude is to run in, and stops there if it can't (tmux opens the window in the home
  folder when its folder is gone, and a startup file may change folders), so claude never
  runs anywhere else, and runs
  `claude --allowedTools mcp__plugin_discord_discord --channels plugin:discord@claude-plugins-official`,
  followed by one `--add-dir` for each extra folder an agent has (the Steward has none),
  then an agent's model and chat-mode instructions (see Agents), after the environment and
  the LM Studio step of an agent on a model provider (`SOLOCREW_PROVIDER_ENV`,
  `SOLOCREW_LMSTUDIO_MODEL` and `SOLOCREW_LMSTUDIO_STEP`, empty for every other agent and
  the Steward; see Model providers under Agents),
  with `DISCORD_STATE_DIR` set to the state folder and `CLAUDE_CONFIG_DIR` set to the chosen
  config, except for
  `~/.claude`, where it stays unset because Claude Code keeps that config's sign-in under
  the unset name. Last before claude runs, after a model provider's environment and step, the
  script hands it the start's keys (see Keys):
  `SOLOCREW_KEY_DIR` names the keys folder and `SOLOCREW_KEYS` holds the start's pairs as
  `env=key`, separated by spaces, both set even when empty and holding names only; for each pair
  it unsets `env`, whatever the tmux server or a startup file set, and, while
  `$SOLOCREW_KEY_DIR/<key>` is a file, exports `env` with the file's content once it has read it
  (unsetting and exporting with `command`, so a name the shell keeps read-only can't end the script
  whichever shell `/bin/sh` is, and reading with `/bin/cat`, never a `cat` on PATH): a file it can't
  read leaves `env` unset, never empty. Each value goes through a variable of the script's own that is
  never exported: the script first turns off tracing and exporting every variable it sets, which bash as
  `/bin/sh` turns on when `SHELLOPTS` in its environment names them (a trace would also print the value
  among the window's last lines), and unsets that variable before and after, since one by that name the
  environment gave would keep its export. An export that fails prints
  nothing: one of a name the shell reads as a number (dash's `OPTIND`, zsh's `SECONDS`) would print
  the value, or part of it, among the window's last lines.
  The values reach the script in variables of its own set by tmux, never
  inside it (the extra folders in one, separated by tabs, which the app doesn't accept in
  a folder path, and read with globbing off), and it works whatever the login shell is (sh,
  bash, zsh or fish). Aliases and
  shell functions named `claude` don't apply. `--allowedTools` lets every tool of the
  plugin's MCP server run without asking, so answering in its channel never waits for
  approval; anything else asks as the config's own permission settings say, unless the user
  chose not to be asked, which adds `--dangerously-skip-permissions` and `--settings`
  pointing to `data/steward/claude-settings.json`. The two command lines are fixed strings. When
  claude exits, the login shell takes over and the window stays. A `#` in the folder's or
  the window's name is passed to tmux as `##`, since tmux reads formats there.
- Before starting, the app checks the tools and the sign-in again and makes sure there is
  a `bun`, which Claude Code runs the plugin with: the one on the login shell's PATH, else
  `~/.solocrew/bin/bun` when it runs (`--version`), else it downloads Bun's latest macOS
  release for the Mac's chip (`bun-darwin-aarch64.zip` or `bun-darwin-x64.zip` from Bun's
  GitHub releases) with `/usr/bin/curl`, unpacks it with `/usr/bin/unzip` in a temporary
  folder under `SOLOCREW_HOME` that is removed afterwards, checks that it runs, and moves
  it to `bin/bun`. When the download, unpacking or that check fails, or Bun has no build
  for the chip, the start fails and says `bun` couldn't be installed; when `SOLOCREW_HOME`
  or `bin/` can't be created, it fails with that error. The app then creates the SoloCrew folder, installs the
  plugin into the config and turns it on for the SoloCrew folder only (Claude Code's local
  scope, kept in the `.claude/settings.local.json` of the folder, or of its git checkout when
  it is in one, a product's clone in `workspace/` say; never the SoloCrew folder's, whose history
  is kept outside it, see The SoloCrew folder's history), so the config's other sessions don't start it, patches the copy Claude Code
  runs (under the config's `plugins/cache/`), and writes `.env` and `access.json`. Claude Code
  lists every folder's copy of the plugin, each under the real path of the folder it was
  installed for, NFC-normalized, and in a folder loads the first one listed that applies
  there and whose folder still holds more than what Claude Code's cache leaves in a version's
  folder (`node_modules` and its own marker files such as `.orphaned_at`): the user's, one
  installed for that folder (the path compared exactly with the folder's real path in NFC, so
  a name the disk keeps decomposed still matches), or one installed for another folder of the
  same git repository (found by the nearest `.git` above a folder, a linked worktree counting
  as its main checkout while git's link back to it still holds). Another folder's copy, which
  can be another version, it never loads there, and a folder where the plugin is only turned
  on, without a copy that applies, loads none. So the app patches the first copy for the
  folder claude starts in that is the user's or the folder's own, together with every copy of
  its git repository listed before it, or every copy of its repository when there is no such
  copy, without following Claude Code's checks of a repository exactly: the copy Claude Code
  loads is among them. A folder with none of these gets one installed for it. When any of
  them can't be patched, the start fails, so claude never starts with a copy that would still
  send the bot token to Discord. Before installing, it adds the `claude-plugins-official`
  marketplace (`anthropics/claude-plugins-official`) when the config doesn't have it yet, as
  a new config doesn't. Every `claude` the app runs gets the login shell's PATH with `bin/`
  last.
- The patch has four parts, each with its own marker, and is applied on every start, so a
  plugin update gets it on the next start:
  - The address (`/*fluxer-endpoint*/`): the plugin reads `DISCORD_API_URL` only from the
    state folder's `.env`: the server's public API address plus `/v<n>`, where that address
    may have a path (`https://<host>/api`) or be a host of its own (`https://api.<host>`),
    and is `https` or, for a server on this Mac, `http://localhost` or `http://127.0.0.1`
    with an optional port. The plugin points its HTTP client and gateway there. The address uses `v10`: the server answers Discord's version
    10 and sends what discord.js needs ([Discord client compatibility](discord-compat.md)),
    so nothing else changes. A file that already has the marker is left alone. When the
    plugin has changed and any place this part expects is missing, nothing is written and
    the Steward fails to start with the plugin version reported as unsupported. So does a
    file with the marker but without this part's code (the address it reads and the client
    options that use it), whatever other markers it has: it would still log in to Discord
    with whatever token it reads.
  - The token (`/*solocrew-bot-token*/`): `.env` holds the bot token as `SOLOCREW_BOT_TOKEN`,
    a name the plugin as Anthropic ships it never reads; it reads `DISCORD_BOT_TOKEN`. This
    part hands the token over right before the plugin's own line that reads it, which stays
    as it is (the address part, and other patches of the plugin, find their place by it),
    and only once the plugin has read the server's address: a `.env` without
    `DISCORD_API_URL`, where the plugin would still talk to Discord, gives it no token.
    Without `SOLOCREW_BOT_TOKEN` the plugin keeps the `DISCORD_BOT_TOKEN` a session sets
    itself, as another bot sharing the copy does. So a copy SoloCrew hasn't patched, such as a
    plugin update that a running session loads with `/reload-plugins`, finds no token and
    stops, instead of sending the server's token to Discord. That holds for a session started
    since SoloCrew wrote the new name: one already running when SoloCrew was updated keeps the
    `.env` it started with, old name included, until it is stopped and started again (a start
    leaves a running window alone). Like the address, this part is required, and is checked
    on its own marker: a file that has only the address part, as an earlier SoloCrew left it,
    is given this part on the next start, and when its place in the plugin is missing, nothing
    is written and the start fails with the plugin version reported as unsupported.
  - Permission requests (`/*fluxer-permission-text*/`): when Claude needs the owner's
    permission, the plugin sends a direct message whose buttons the server drops. Talking
    to SoloCrew, that message instead names the tool, describes it, shows its input (cut to
    fit), and says to reply `yes <code>` or `no <code>`, which the plugin already reads.
    With Discord it is unchanged. It also applies to a file that has only the address
    part; when its place in the plugin has moved, it is skipped and the rest still applies.
  - Thread fields (`/*thread-metadata*/`): each message the plugin hands claude also says
    whether it came from a thread (`is_thread`, `"true"` or `"false"`) and, from one, the
    thread's name (`thread_name`, a forum post's title) and its parent channel
    (`parent_channel_id`). It only adds information, with Discord too. A file that already has
    the marker, as another patch making the same edit leaves it, isn't given the fields again.
    When the message block has moved, it is skipped with a warning in the log, since a Forum
    agent then can't see a post's title, and the rest still applies.
- Before opening the tmux window, the app writes the config's instructions and skills into it
  when it manages the config (see Configs), then marks onboarding complete and trusts the SoloCrew
  folder (by its NFC-normalized real path, unless the folder resolves to the user's home
  directory itself) in the chosen config's active state file (an
  in-use legacy `.config.json` in the config folder when present, else `.claude.json`, or
  `~/.claude.json` for `~/.claude`), so a new config or folder doesn't stop at Claude Code's
  theme, security or folder-trust prompts. Updates coordinate with Claude Code's bounded
  `<state file>.lock` directory lock, write through symlinks without breaking them, keep
  existing keys and file modes independently of `umask`, and skip writing when the flags are
  already set or when the file is unreadable, malformed, non-object or locked. When "Don't ask before each action" is on,
  `data/steward/claude-settings.json` accepts the bypass-permissions warning for the Steward
  launch alone, without modifying the workspace's or the config's settings files; turning
  that option off removes `claude-settings.json` on the next start.
- Status:
  - Running: claude runs in the window and, under it, the Discord plugin's own server
    (started from the plugin's folder, `.../claude-plugins-official/discord/<version>`).
  - Waiting for you: the shell is still starting claude, or claude runs without the plugin,
    at a prompt such as trusting the folder or signing in.
  - Stopped: there is no window of the Steward's.
  - Failed to start: a check before starting failed, starting threw before tmux (for
    example the plugin's `server.ts` is missing or the state folder can't be written; the
    error is shown), tmux couldn't open the window, or claude has exited. The reason a start
    failed stays until a start succeeds, the user stops the Steward, saves it again or
    changes the SoloCrew folder, any of which may have fixed it, also while an earlier
    window that failed is still there. When the config wasn't signed in, the page shows the
    command that signs it in, with a copy button.

  When the Steward isn't running, the window's last lines are shown. The command that opens
  the window, `tmux attach -t '=solocrew:<window id>'` (`'=solocrew:=steward'` before there is
  one, which fails rather than open another window; with `-L` for another socket; quoted
  because zsh reads a word that starts with `=` as a command's path), is shown with a copy
  button, next to Start, Stop, Restart and a link to the Steward's channel; the ID keeps it
  working after the user renames the window.
  While the Steward is running or waiting for you and asks before acting, the page adds that
  a permission request can also be answered in that window, for when its direct message
  doesn't arrive. Stop closes the
  window. Opening a window and closing one never overlap, so a stop can't end the session
  between a start finding it and opening its window there. The page asks for status every
  five seconds, never while a request is pending.

### Agents

Besides the Steward, the macOS app runs other agents, each a bot of its own in a crew: Claude Code
ones, on this Mac or on a paired device (see Agents on devices), and Antigravity, Grok or Codex
ones on this Mac (see Agents through OpenAB). What follows is a Claude Code agent's; one through
OpenAB differs where that section says. They are made with Create an
Agent and listed on the Agents tab, both through the settings API.

- Saving: like the Steward's setup, each save sends what the last step got and is merged
  into the agent's record, so a setup that stopped part way resumes where it stopped. The
  first save, without an ID, needs the agent's name, its Claude config (one of those offered
  for the Steward, or for an agent on a device one that device offers) and its main folder,
  and the Mac app gives the agent an ID. It also names the agent's device, This Mac (`local`)
  unless it names a paired device; the device's config and folders are checked there, and the
  agent stays on its device once its channel is made, which isn't recorded while that device is
  removed. Until then a save may move it to another device with a Claude config, main folder and
  extra folders of that device's. A bot is
  recorded only with the agent's owner and server, which then can't change, and a bot token
  is saved only with its bot, so it is held to them too; a save that records another bot
  needs that bot's token with it. No two of the agents, the Steward and the Stewards on
  devices have the same bot on one server, since its direct messages would reach them all
  (either of a bot's IDs names it, as a Fluxer bot's user has its application's ID); saving the
  Steward likewise refuses a bot an agent or a Steward on a device has on its server. A save is
  refused only when it gives the record
  that bot, so records an older build saved with one bot (it compared servers as written) can
  still be edited. For this check servers are compared by their address in one spelling, so a
  default port, a capital letter in the host, `localhost` for `127.0.0.1`, a trailing slash or
  another `/v<n>` is still the same one; an address that can't be read as a URL is compared as
  written. The
  token is written only to the agent's own `.env`, and a save that would replace one it can't
  read is refused, since it couldn't be put back. When the token or the record can't be
  written, a new agent's token is removed again, since nothing would point to it, an agent
  that had no token is left without one, and an agent given another bot gets back the token
  of the bot it keeps; one that can't be read still counts as saved, so a setup doesn't make
  another bot over it, and starting the agent says why. Each agent's window is named after
  it, so no two agents, nor an agent and a Steward on a device, share a name, compared ignoring
  case and Unicode form (`normalize('NFC')`, then lowercase), since such names also share a folder
  on the Mac's disk; none is called `steward` (exactly, as tmux compares it) and none has `#[` in
  it (tmux keeps a run of `#` before `[` as written, so the window wouldn't keep the name). Saving
  the Steward likewise refuses the name of a Steward on a device. Only a save that gives a record
  its name is refused, so two records an older build saved with names that differ only in case can
  still be edited. An agent can't be renamed or given another bot while its window is open, since
  the window keeps the name and the bot token it opened with. Its permission choice can be saved
  on its own at any time (for an agent on a device, while the device can be reached), and its next
  start uses it.
- Folders: the main folder is a folder inside the SoloCrew folder's `workspace/`, and claude
  runs there. One reached through a symbolic link is saved as the folder inside `workspace/`
  it leads to, so it follows the SoloCrew folder when that changes. That holds for the agents
  SoloCrew runs: a claimed agent's main folder stays wherever its gateway keeps it, and doesn't
  follow when the SoloCrew folder changes (see Claimed agents). Extra folders may be
  anywhere on the Mac and are passed to Claude Code with
  `--add-dir`. The app lists the folders under `workspace/` at any depth, in path order,
  optionally only those whose path below `workspace/` contains some text, in any case. It
  leaves out hidden folders and what is under them, and folders whose path a save wouldn't
  accept (a control character, or too long) and what is under them, never follows a symbolic link, and
  stops after 200 folders or after looking into 5,000, saying the list was cut short; a
  list cut short keeps the shallowest folders. A narrower filter finds more of a list cut
  short at 200 folders, not of one cut short at 5,000 looked into; then the folder picker
  that opens at `workspace/` can choose the main folder, which is saved if it's inside
  `workspace/`. It
  creates `workspace/<path>/` with its parents, for a path of one to eight folder names joined
  by `/`, each without `/` and not starting with `.` (otherwise like the Steward's name), so no
  empty part, `.`, `..` or absolute path, and returns a folder already there untouched; for a
  link there, the folder inside `workspace/` it leads to. One that isn't a folder inside
  `workspace/` once links are resolved (a file in the way, or a link out, through which `mkdir`
  made folders) is refused, and the folders it made go again. For a setup whose first save
  failed it takes back only the folders the last call for that path made, never one that was
  there already: those recorded folders themselves, not the path followed again, the deepest
  first, each while no agent has it (a folder an agent names stays even when spelled in
  another case), it is still that folder inside `workspace/` once links are resolved (a link
  changed since would lead elsewhere) and it is empty; one already gone is skipped. Extra
  folders come from a folder picker that opens at `workspace/`. It also says whether a folder
  is one a save takes as a main folder, a folder inside `workspace/` now, so editing an agent
  can say its main folder is gone; a value that isn't a path isn't one.
- Chat mode, model and effort: each agent also records how it chats in its channel, which
  model it uses and how hard it thinks. The chat mode is `direct`, `thread` (a thread for
  each message in its channel) or `forum` (its channel is a forum); the model is one of
  Claude Code's aliases `opus`, `sonnet`, `haiku` or `fable`, which follow the latest
  version, or none, for the Claude config's own model (with a model provider, that provider's;
  see Model providers); the effort is `low`, `medium`, `high`,
  `xhigh` or `max`. A save takes only these values. An agent record without these settings,
  or with a value the app doesn't know, reads as `direct`, no model and `max`, and
  so does a new agent whose first save names none of them. A channel is a text channel or a
  forum for good, so a save that keeps an agent's recorded channel but moves it between
  `forum` and `direct` or `thread` is refused; one that gives it a new channel along with the
  mode is taken, and an agent without a channel changes its mode freely. Like the permission
  choice, they can be saved while the agent runs, and its next start uses them. The check of
  a Claude config also says which plan a signed-in config is on: `subscriptionType` from
  `claude auth status` (`max`, `pro`, `team`, …), or none when `claude` is missing, the
  config folder doesn't exist yet, the config isn't signed in, or the answer names no plan in
  lowercase letters, digits and `_`.
- Starting with them: the window script sets the agent's effort as
  `CLAUDE_CODE_EFFORT_LEVEL`, over one the tmux server or a login shell exported, rather than
  pass `--effort`, which that variable outranks; passes its model with `--model`; and passes
  its chat mode's instructions with `--append-system-prompt`, so every turn carries them.
  With `fable`, once Fable would draw on usage credits (the plan's weekly share of it is used
  up, or the plan doesn't include it), Claude Code asks in the agent's window and waits there,
  so the agent says nothing in chat until someone answers in that window.
  They reach the script in variables of their own, as the other values do, set even when
  empty so nothing inherited adds one, and both flags come after `--channels`, where reading
  the permission mode off the running claude doesn't look. The instructions are fixed English
  text on one line, made by the Mac app with the channel's ID: none for `direct`; for
  `thread`, that a message from its main channel (that ID, `is_thread="false"`) gets a thread
  of its own, made with `create_thread` from that message with a short title in the user's
  language, and is answered in that thread, by its ID, in the same turn, that making the
  thread isn't a reply, that a message that already has a thread is answered in it (a thread
  started from a message has the message's ID), that when making the thread or replying there
  fails otherwise it replies in the main channel instead, and that a message from a thread or
  a DM is answered where it came from, after reading that thread's history with
  `fetch_messages` when it continues work the agent has no context for, as after a restart;
  for `forum`, that its channel is a forum where each post is a thread for one
  long-running piece of work (its messages have that ID as `parent_channel_id`) whose title is
  a message's `thread_name`, that it replies in the post a message came from, by the
  message's `chat_id`, and never calls `create_thread`, that when a message continues work it
  has no context for, as after a restart, it first reads that post's history with
  `fetch_messages` on that `chat_id`, and that a DM is answered in the DM. The Steward has none
  of these settings, so its window gets only the flags above, no `--model` or
  `--append-system-prompt`, and keeps whatever `CLAUDE_CODE_EFFORT_LEVEL` it inherits.
- Running: start, stop, restart and status work as for the Steward, with the same checks,
  `bun`, plugin installation and patch, first-run preparation and problems, and the
  agent's own values: a window in the `solocrew` session named after the agent and marked
  with `@solocrew_agent` set to its ID; its main folder as the folder claude starts in,
  where the plugin is turned on and which is trusted; one `--add-dir` for each extra
  folder; its own state folder; and its own Claude config. Agents that share a config still
  have their own state folders, bots and windows, and each start patches the plugin copy
  its own main folder loads. When the main folder is
  gone, starting refuses with a start error that says so, rather than create it again
  empty; it is checked again right before claude's folder is prepared, so one removed while
  the start waited on the sign-in check or `bun` fails it too. Starting refuses likewise
  when the extra folders together are too long for one tmux command, as they can become
  when the SoloCrew folder changes, and when the saved token was made for another bot (a
  Fluxer bot token starts with its application's ID, which is also its bot user's). A window with
  the agent's name that isn't its own, whether the user's, the Steward's or another agent's,
  counts as taken: it is left alone, status says the name is taken and starting refuses.
  Until an agent's window has an ID, the command offered opens just the `solocrew` session,
  `'=solocrew:'`, because tmux reads a window name in a target as a prefix or, even after `=`,
  as an index, a window ID or a window and pane. Why an agent's last start failed is kept apart
  from the Steward's and every other agent's, and dropped when the agent is saved again or
  the SoloCrew folder changes, either of which may have fixed it. Saving and starting still
  go one at a time, the Steward's and every agent's. An agent's starts, restarts and stops
  run in the order they were asked for, so the latest wins, and another agent's or the
  Steward's start holds up neither its stop nor its status. From its turn in that order (after
  the agent's saves asked before it) until it is over, waiting behind another agent's start
  included, a start or restart of an agent makes its status Starting unless its window is open, running or waiting for you: a start leaves such a
  window as it is, and a restart shows it until its stop closes it. Starting is a state of
  its own, since there is nothing to answer yet, with no problem, no last lines and no
  command to open a window, since before the agent has one of its own that command would open
  another. It says neither why an earlier start failed, nor an earlier window's last lines,
  nor that its name is taken by its own new window before the app marks it. A start asked for
  with a value that isn't an agent's ID is refused at once.
- Model providers: an agent's Claude Code can send its model requests to another provider's
  Anthropic-compatible endpoint, or to a model LM Studio serves on the agent's Mac, while everything else
  stays its own: the Claude config (instructions, skills, memory, sign-in), the Discord plugin, the
  channel and the window. Claude Code does this through environment variables. The Steward and the
  Stewards on devices have no provider.
  - The list, fixed and shared by the Mac app and the window (`SoloCrewProviders.ts` in
    `packages/desktop_ipc`), gives each provider its ID, its name, whether it bills per token, the key
    store's name for its API key and its models, the default first: `kimi` (Kimi, `KIMI_API_KEY`:
    `k3.1-pro` Kimi K3.1 Pro), `qwen` (Qwen, `QWEN_API_KEY`: `qwen3.8-max[1m]` Qwen3.8 Max,
    `qwen3.8-flash[1m]` Qwen3.8 Flash), `glm` (GLM, `GLM_API_KEY`: `glm-5.3[1m]` GLM-5.3,
    `glm-5.3-flash[1m]` GLM-5.3 Flash), `minimax` (MiniMax, `MINIMAX_API_KEY`: `MiniMax-M4[1m]`
    MiniMax-M4, `MiniMax-M3.1-Flash[1m]` MiniMax-M3.1 Flash), `deepseek` (DeepSeek, `DEEPSEEK_API_KEY`, the
    only one billed per token: `deepseek-flash[1m]` DeepSeek V4.1 Flash, `deepseek-v4-pro[1m]` DeepSeek V4
    Pro) and `lmstudio` (LM Studio, no key: the LLMs LM Studio has downloaded on that Mac). `[1m]` is
    Claude Code's own context marker, which it strips before a request. The cloud providers can be
    recorded but don't start yet: their endpoints and environment come in a later change, which hands each
    its key from the key store (see Keys).
  - Records and saves: an agent records its `provider`, one of those IDs, or none for the Claude config's
    own account (every agent before model providers, and a record without the field). An ID this build
    doesn't know is kept as it is, so the agent never quietly falls back to the Claude account: it can be
    edited but not started; a record whose provider is neither a string nor none isn't read, as one whose
    device isn't a string. With no provider the model is as above (an alias or none); with a cloud
    provider, one of its models, or none for its default; with LM Studio, a model key as LM Studio names
    it, 1 to 200 ASCII letters, digits and `. _ - / @ :`, not starting with `-`, which a start needs. A
    save takes a known ID or none as the provider, and as the model none, an LM Studio key or one of the
    listed models; a first save, and any save that changes the provider or the model, is refused when the
    record it leaves has a model that doesn't fit its provider, saying what fits. Omitting a field keeps
    it, none clears it. A record read with a model that doesn't fit keeps it, so an edit of other fields
    still saves, the form's too, which sends back the model it shows, and starting it is refused until a
    model that fits is saved. Like the model, the
    provider can be saved while the agent runs, and its next start uses it; for an agent on a device it is
    among what takes the agent off its device's login list (see Agents on devices).
  - The check of a Claude config, here and on a device, also says whether that Mac has LM Studio
    (`lmStudio`: its `~/.lmstudio/bin/lms` is an executable file; nothing is run for it, so a check never
    starts LM Studio) and `providerChannelsBlockedBy`: the managed settings there that would keep an agent
    on another provider from its channel, or none (below). `lmStudioModels(device)`, for the form once LM
    Studio is chosen, lists the LLMs `lms ls --llm --json` lists on that Mac, each with its key
    (`modelKey`) and name (`displayName`, else its key), in its order; those LM Link shares from another
    machine (their `deviceIdentifier` names it) are left out, as is a key a save wouldn't take. It waits 15
    seconds for `lms`, answers an empty list with a reason when `lms` fails or doesn't answer in time, and
    says when the Mac has no LM Studio. On a device it is a script of its own, so a slow `lms` never holds
    up the device's other reads, and the watchdog that ends `lms` there holds nothing of the connection.
  - Channels: on a Mac whose Claude Code managed settings are there but don't set `channelsEnabled: true`,
    a session authenticated with a key (`ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY`) shows `--channels
    blocked by org policy`: the plugin's server still runs, so the agent looks fine, but no message arrives
    (Claude Code's channels docs, "Enterprise controls"; a Claude account's agent there is unaffected, as
    Pro, Max and Ultra accounts skip that check). The managed settings that count are `MANAGED_SETTINGS`
    and each `*.json` in the `managed-settings.d` folder beside it (hidden ones left out), merged as Claude
    Code merges them: the file first, then the folder's files in name order, a later one winning a key.
    Channels are allowed when none of these is there, or when the merged `channelsEnabled` is `true`;
    otherwise the check names the file whose value decided (the last that set `channelsEnabled`, else
    `managed-settings.json`, else the folder). An empty file counts as `{}`, as Claude Code counts it; one
    that doesn't parse, or a file or folder that can't be read, blocks them and is named (Claude Code
    refuses to start on one that doesn't parse; what one that can't be read sets can't be told). A
    device's scripts report each of these as its text or unreadable, the names in base64, leave out what
    isn't there, and this Mac merges them. MDM profiles and server-managed settings aren't read.
  - Starting: an agent with a provider starts as any agent does (the window checks, the sign-in check,
    `bun`, the plugin and its patch, the state file, the window and a device's login list), with these
    additions. Its config must stay signed in to claude.ai: in one that isn't, `--channels` is ignored
    ("Channels are not currently available") whatever key is set, so the sign-in check stays as it is. At
    the point where that check refuses (after the window checks, so a running or waiting agent's start
    still just answers its status, and before `bun` and the plugin), the start is refused, kept as the
    agent's start problem as any other: for a provider this build doesn't know (`start-error`, "The
    agent’s model provider <id> isn’t one this version of SoloCrew knows"); for a cloud provider
    (`provider-key-missing`, "The <name> API key isn’t set"; the later change hands the key over from the
    key store, and refuses only when it lacks it); for LM Studio without a model that fits (`start-error`, "No LM Studio model is
    chosen for the agent") or on a Mac without LM Studio (`start-error`, "LM Studio isn’t installed on
    <This Mac or the device's name>"); while channels are blocked there (`channels-blocked`, naming the file
    and saying that `"channelsEnabled": true` there would allow them; for every provider, LM Studio
    included, as its placeholder token is a key to Claude Code); and when a settings file the agent's
    claude reads (those the plugin-folder check reads: the config's `settings.json`, the managed settings
    file, the main folder's and its checkout's project settings, and besides them the managed settings'
    drop-ins, read the same way here and from a device's inspection) sets in its `env`
    `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`,
    `ANTHROPIC_CUSTOM_HEADERS` (headers sent with every request, which may carry another credential),
    `ANTHROPIC_UNIX_SOCKET`, one of the `CLAUDE_CODE_USE_*` switches (`_BEDROCK`, `_VERTEX`, `_FOUNDRY`,
    `_GATEWAY`, `_ANTHROPIC_AWS`, `_ANTHROPIC_GOOGLE_CLOUD`, `_MANTLE`),
    `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `CLAUDE_CODE_DISABLE_FEATURE_FLAGS`, `DISABLE_GROWTHBOOK`,
    `DISABLE_TELEMETRY` or `DO_NOT_TRACK` (`start-error`, naming the file and the variable): Claude
    Code applies a settings file's `env` over the window's environment, and only command-line flags
    outrank it, so the window can't override them. Restart stops the agent first, as always, and a
    refused start leaves it stopped with the problem shown, as an expired sign-in does.
  - The window: the provider's environment reaches the window script as `NAME=value` entries separated by
    tabs (no value of the list, nor an LM Studio key, has a tab or a newline). The script first unsets
    what could send claude elsewhere, pick another credential or turn channels off (`ANTHROPIC_API_KEY`,
    `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, `ANTHROPIC_SMALL_FAST_MODEL`, the
    `ANTHROPIC_DEFAULT_*_MODEL` slots, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_PROFILE`,
    `ANTHROPIC_FEDERATION_RULE_ID`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_SUBAGENT_MODEL`, the
    `CLAUDE_CODE_USE_*` switches, `ANTHROPIC_UNIX_SOCKET`, `CLAUDE_CODE_MAX_CONTEXT_TOKENS`,
    `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS`,
    `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `CLAUDE_CODE_DISABLE_FEATURE_FLAGS`, `DISABLE_GROWTHBOOK`,
    `DISABLE_TELEMETRY`, `DO_NOT_TRACK`, `API_TIMEOUT_MS` and
    `LMS_SERVER_HOST`), whatever the tmux server or the user's startup files set, then exports each entry,
    with globbing off as the extra folders are read, then runs the LM Studio step; the start's keys come
    after all of it, so a key in a variable the unset names is never cleared again and the step never sees
    one. A cloud provider's key goes in `ANTHROPIC_AUTH_TOKEN`: `ANTHROPIC_API_KEY` makes an interactive
    Claude Code ask once whether to use the key, stopping the window at a prompt, while
    `ANTHROPIC_AUTH_TOKEN` outranks a claude.ai sign-in and
    doesn't ask (Claude Code's authentication docs, "Authentication precedence"), and every listed
    provider's own Claude Code guide uses it. The model goes with `--model`, as always (for LM Studio, its
    key). No provider's environment ever has `ANTHROPIC_MODEL`, `CLAUDE_CODE_EFFORT_LEVEL` (the agent's
    effort applies, as always) or one of the variables that skip the feature flags Claude Code fetches
    (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `CLAUDE_CODE_DISABLE_FEATURE_FLAGS`, its older name
    `DISABLE_GROWTHBOOK`, `DISABLE_TELEMETRY` and `DO_NOT_TRACK`; Claude Code's env-vars docs, "Features
    that need feature-flag fetching"): without those flags the channels switch defaults to off, and some
    providers' guides set one. An agent without a provider, and the Steward, get none of this: their
    environment and arguments are as before, but for the three variables, empty.
  - LM Studio's environment: every model slot (`ANTHROPIC_DEFAULT_FABLE_MODEL`, `_OPUS_`, `_SONNET_` and
    `_HAIKU_MODEL`) and `CLAUDE_CODE_SUBAGENT_MODEL` are the agent's model, so subagents and background
    work stay on that Mac; `ANTHROPIC_AUTH_TOKEN=lmstudio`, a fixed placeholder LM Studio doesn't check and
    no secret, so Claude Code never sends the config's claude.ai token to LM Studio instead;
    `CLAUDE_CODE_MAX_OUTPUT_TOKENS=16000`; `CLAUDE_CODE_TOTAL_TOKENS_REMINDER=off` and
    `CLAUDE_CODE_ATTRIBUTION_HEADER=0`, which keep LM Studio's prompt cache valid from turn to turn;
    `API_TIMEOUT_MS=3600000`, `API_FORCE_IDLE_TIMEOUT=0` and `CLAUDE_STREAM_IDLE_TIMEOUT_MS=1800000`, as LM
    Studio sends nothing until a tool call is complete. `ANTHROPIC_BASE_URL` and
    `CLAUDE_CODE_MAX_CONTEXT_TOKENS` come from the step, and `127.0.0.1` joins `NO_PROXY` and `no_proxy`, so
    a proxy the login shell exports stays for claude.ai but never comes between claude and LM Studio.
  - The LM Studio step, fixed text with no secret beside the window script, reaches the window in a
    variable of its own, so a device's login list replays it and an LM Studio agent started there at login
    loads its model the same way. The window runs it under a lock beside the agents' state folders
    (`lockf`, 10 minutes at most), so two agents' steps on one Mac never load a model twice, and with
    nothing on its standard input, so a question `lms` asked fails the step at once rather than waiting
    unseen. LM Studio needs the model loaded with a long enough context first: one it loads on the first
    request gets 8,192 tokens, and Claude Code's first request fails. So the step, with LM Studio's
    `~/.lmstudio/bin/lms`:
    fails when it isn't there; reads `lms server status --json` and, while the server isn't running,
    starts it with `--bind 127.0.0.1` (this Mac only, whatever `LMS_SERVER_HOST` says) and reads it again;
    reads `lms ps --json` for the model loaded under its key as the identifier, keeping one loaded with at
    least 65,536 tokens of context and failing for one loaded with less (never unloaded here, as another
    program may use it: the message asks to unload it in LM Studio); when it isn't loaded, takes its
    `maxContextLength` from `lms ls --llm --json` by its exact key (failing when LM Studio has no such
    model, or its context is under 65,536) and loads it with `--local`, `--identifier` its key, `-c` the
    smaller of 131,072 and that, and `-y`, with no TTL, so LM Studio keeps it; a failed load fails with
    LM Studio's last line; then it reads the context it loaded with. Only this Mac's own models count,
    loaded or not, never one LM Link shares from another machine. It then checks that Claude Code can talk
    to the server: a local GET of `/v1/models` with the placeholder token (no model request), where 401 or
    403 says to turn off Serve on Local Network, then Require Authentication, in LM Studio's server
    settings (so a server it leaves without a token answers this Mac alone) and no answer or another
    error says the server doesn't answer. It prints `<port> <context>`, which the window takes apart and
    checks, exporting `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>` and `CLAUDE_CODE_MAX_CONTEXT_TOKENS` of
    5/3 of the context: LM Studio reports cached tokens in both `input_tokens` and
    `cache_read_input_tokens`, which Claude Code adds up, so compaction starts at about half the real
    context, leaving room for 16,000 output tokens. Only that line goes to standard output; every message
    goes to standard error, and `lms`'s own output is kept out but for a failed load's last line. A failed
    step stops the script before claude: what it said stays in the window, the login shell takes over and
    the status is Failed with those last lines, as for any agent whose claude exited, on this Mac and on a
    device. JSON is read with `/usr/bin/plutil` from a temporary file the step removes, as a Mac needn't
    have `jq`. The step stays under 2 KB, so the window's tmux command, with 4 KB of extra folders, the
    longest chat-mode instructions, a 200-character model key and 1 KB of key pairs, stays under 14 KB, on this Mac and as a
    device's login list replays it; tmux refuses a command over about 16 KB. Efforts above medium make a
    local model think for minutes per turn.
  - Problems: `provider-key-missing` (a cloud provider's API key isn't there) and `channels-blocked`
    (managed settings there turn channels off for an agent on another provider; the reason names the
    file). The window shows both with the start-error copy and their reason for now.
  - Known limits: a device's login script doesn't check the provider again, so an agent started at login
    after its Mac's managed settings changed starts anyway, as an expired sign-in isn't checked there
    either; the next start from the app refuses it. Model slots a config's settings pin
    (`ANTHROPIC_DEFAULT_*_MODEL` in its `env`) outrank the provider's; only the main model is safe, through
    `--model`. A build before model providers reads an agent on one as an agent on its Claude config's own
    account and starts it there; when it saves SoloCrew's config it keeps the provider but clears a model
    that isn't one of Claude Code's aliases, so an LM Studio agent then waits for its model to be chosen
    again.

### Agents through OpenAB

An agent can run Antigravity (`agy`), Grok or Codex instead of Claude Code, through OpenAB
(`openab`), which connects one CLI speaking the Agent Client Protocol (ACP) to a Discord-style
server as one bot. SoloCrew runs builds of its own fork of OpenAB, which add what such an agent
needs: `[discord] base_url` (connect to this server: OpenAB refuses to start when the gateway it
gets isn't this server's, so the token never goes to Discord), `home_channels` and `home_reply`
(no mention needed in the bot's own channel, its threads and forum posts; answers in the channel or
in a thread per message) and `thread_history_messages` (a new session in a thread gets the thread's
earlier messages). In its own channel only its owner talks to it, without mentioning it; in any
other channel the bot can read, unlike a Claude agent, which answers in its own channel only, it
answers its owner's mention in a new thread it makes from that message (in place when the message
is already in a thread), and doesn't answer when it can't make that thread (it has no permission
there); and it answers its owner's direct messages too. For now it runs on this Mac only.

- Records: an agent's `harness` is `claude`, `codex`, `grok` or `antigravity` (the config
  platforms, see Configs), and every one but `claude` runs through OpenAB; a record without it, or
  with a value this build doesn't know, is `claude`, as before. An agent through OpenAB also has its
  harness under `openAbHarness`, which a build before such agents keeps, as it doesn't know it, while
  it writes `harness` as `claude`; this build reads `openAbHarness` first, so such a save loses
  nothing. `claudeConfig` keeps its name and holds the agent's config for its harness: for an agent
  through OpenAB, one the app manages of that
  platform on this Mac (`<SoloCrew folder>/harness/<platform>/<name>`). The platform's own folder
  (`~/.codex`, `~/.grok`, `~/.gemini`) isn't offered or accepted: an Antigravity agent there would
  use the account the Mac's keychain holds. `maxSessions` is how many conversations OpenAB runs at
  once (`[pool] max_sessions`): Antigravity 1 or 2, 1 by default (Google suspended accounts that
  ran 4 to 8 at once), Codex and Grok 1 to 5, 3 by default, and null for a Claude agent; a record
  with another value reads as its harness's default. Such an agent has no model provider, model or
  effort of its own (each CLI uses its own; its `provider` and `model` are saved null), no extra
  folders, and never asks before acting: OpenAB allows every tool request, so its
  `skipPermissions` is saved true whatever is sent. Its chat mode works as a Claude agent's, a channel being a text channel or a forum for
  good: `direct` answers in its channel, `thread` in a thread for each message, and for `forum` its
  forum is its home channel, whose posts are its threads.
- Saving refuses an agent through OpenAB on a paired device (a later version adds them), on a Mac
  without Apple silicon (the fork publishes Apple-silicon builds only), on a server whose API
  address isn't an origin OpenAB takes (https, or http to this Mac, and not on Discord's own hosts)
  followed by `/api/v<n>` (OpenAB's `base_url` is that origin, and it builds `/api/v10/...` on it),
  with extra folders, or
  with conversations at once outside its harness's range; and a Claude agent with any number of
  them. An agent keeps its harness once its channel is made, as it keeps its device; before that, a
  save that changes it takes a config of the new harness with it. An agent moved back to Claude Code
  then asks before acting again unless that save says otherwise.
- Tools, installed on the first start that needs them, and only when the right version isn't there
  or doesn't run: in `tools/<tool>/releases/<version>/`, with `current` linked to it.
  - `openab`: the pinned archive of SoloCrew's OpenAB release (its tag, archive name and SHA-256
    are in the code; a new release is a one-line change with its hash), downloaded with
    `/usr/bin/curl --disable`, so no `~/.curlrc` applies, into a folder under `SOLOCREW_HOME` that
    is removed afterwards, checked against the pinned SHA-256, unpacked with `/usr/bin/tar`, and
    moved into place once its `openab --version` prints the release's version. A failure fails the
    start, saying which step.
  - `codex-acp`, for Codex: Codex's ACP adapter, the Node package `@agentclientprotocol/codex-acp`
    pinned to `2.13.0`, which runs under the `bun` SoloCrew makes sure of for Claude's plugin (see
    Running the Steward), with a `bunfig.toml` of its own and no `.env` loading: OpenAB runs it in
    the main folder, and `bun` would otherwise load that folder's `.env` files and its
    `bunfig.toml`. It starts the Codex it carries directly, its Apple-silicon binary, which
    `CODEX_PATH` names, not through a second `bun`, which, without those flags, would load the main
    folder's `.env` files and `bunfig.toml`. That `bun` installs it (`bun add --exact`) in a folder
    of its own, given a `package.json` first so `bun` never installs into one it finds above, and
    that `bunfig.toml`, which also installs it flat (`linker = "hoisted"`) whatever the account's own
    `bun` settings say, so the Codex binary is where `CODEX_PATH` names it. That `bun` must be a build
    for Apple silicon, as it installs the Codex of its own chip: an Intel one fails the install,
    saying so. It is kept once its `--version` answers and the Codex at that path runs; the user's
    `codex` only signs a config in.
  - The CLIs (`agy`, `grok`, `codex`) are the user's, found as Configs finds them. One missing fails
    the start with `missing-tools`, naming it, as a missing tmux does.
- Starting: the same window machinery as a Claude agent's: a window in the `solocrew` session named
  after the agent and marked `@solocrew_agent=<id>`, the same queue and order, Start, Stop and
  Restart, `window-taken`, `start-error`, last lines and the command that opens the window. Before
  the window opens: the config must still be one the app manages in the SoloCrew folder (a move of
  the folder can leave it behind, or put a link in its place), else the start fails with
  `start-error` and the agent's edit asks for one; for Antigravity, the config's `.gemini` must be
  a folder of its own or not there yet, as a link (to the account's `~/.gemini`, say) or a file
  there would run the agent and its check on another profile, else the start fails with
  `start-error`; then the config's check (see Configs): not signed
  in fails the start with `not-logged-in` and the command that signs it in, one SoloCrew can't tell
  about goes on, and an `agy` too old to say fails it with a message to update it; then the tools,
  the config's instructions and skills (logged when they fail, never failing the start) and the main
  folder, which must be there. Its state folder, `data/agents/<id>/` (0700), gets `.env` as a Claude
  agent's (the bot token only there) and `openab.toml` (0600), written on every start from the
  record: `[discord]` with `bot_token = "${DISCORD_BOT_TOKEN}"`, `base_url`, its owner alone in
  `allowed_users`, its channel in `home_channels`, `home_reply` from its chat mode (`channel` for
  `direct`, `thread` for `thread`, none for a forum), `allow_dm = true`,
  `allow_user_messages = "mentions"` (a mention every time outside its home channel, in threads
  there too), `allow_bot_messages = "off"` and `thread_history_messages = 50`, and no
  `allowed_channels`, so every channel the bot can read is allowed; `[agent]` with the CLI's
  absolute path (for Codex, `bun` with codex-acp's `bunfig.toml`, `--no-env-file` and its entry
  point, all through `current`), its ACP arguments (`acp --stdio`
  for `agy`, `agent stdio` for Grok) and the main folder; `[agent.env]` with the config's
  environment (see Configs), `HOME`: the account's own for Codex and Grok, the config folder for
  `agy`, and for Codex `CODEX_PATH`, the Codex codex-acp carries, through `current`; and
  `[pool] max_sessions`. Every value is written as an escaped TOML string, with `$` as
  `\u0024`: OpenAB replaces each `${NAME}` in the raw text of its config with that variable before
  parsing it, so a folder with such a name can't bring a variable, the token included, into the
  file; it also reads an `[agent.env]` value that is all `${NAME}` from its environment, and no
  value starts so. A start fails before the window opens when the control socket's path (below) is
  104 bytes or more, macOS's limit.
- The window runs the login shell, which hands over through `/usr/bin/env -i` to a fixed
  `/bin/sh` script with nothing else of its environment: `HOME`, `USER`, `LOGNAME`, the window's
  own values and a `PATH` that isn't the shell's: the one the CLI's check runs with (see Configs:
  the login shell's folders that are absolute paths, then Homebrew's folders and `~/.local/bin`),
  then SoloCrew's `bin/`, so an empty or relative entry in the shell's own never finds a program in
  the main folder. So no variable the tmux server or a startup file sets reaches OpenAB, which
  starts another chat adapter (Telegram's, LINE's, Feishu's, …) when it finds that adapter's token
  in its environment. The values reach the script in variables of their own, set by tmux, never
  inside it. It changes into the main folder (and stops if it can't), reads the token from the
  state folder's `.env` into `DISCORD_BOT_TOKEN` (and stops without one), sets `HOME` to the state folder (OpenAB keeps its
  session map and caches in `$HOME/.openab/`, which several agents must not share) and
  `OPENAB_SOCK` to `<state folder>/ctl.sock` (OpenAB's default `/tmp/openab.sock` is every
  OpenAB's on the Mac), and runs `<SOLOCREW_HOME>/tools/openab/current/openab run -c
  <state folder>/openab.toml` by that path, never one found on PATH, where an OpenAB without
  `base_url` would connect to Discord. OpenAB clears the environment of the CLI it starts but for
  `HOME`, `PATH`, `USER` and `[agent.env]`, so the token doesn't reach the CLI either. When OpenAB
  exits, the login shell takes over, so the window keeps its last lines.
- Stopping, and a restart's stop: `openab` gets SIGTERM first, on which it keeps its sessions (a
  restarted agent resumes them) and ends its CLI's processes, and up to 10 seconds to exit; then
  the window closes as a Claude agent's does. A turn under way can hold OpenAB past that; closing
  the window then ends it, and its CLI ends when its input closes.
- Status: running while the `openab` in SoloCrew's tools runs in the window's pane, or the window's
  shell is still on its way to it; failed when the window is there without it (its last lines show
  why, OpenAB's own log included); stopped without a window. Nothing waits for an answer in such a
  window, so there is no waiting, and `runningWithoutAsking` is null.

### Creating an agent

The Add a crew dialog's Create an Agent makes an agent on one page. An instance in
single-community mode hides that dialog, so it offers no Create an Agent yet. The fields
follow, top to bottom. Each field says under
it what keeps Create from going ahead as soon as that applies, Create can be pressed only once
every field passes, and nothing on the page can change while a try runs. Back returns to the
dialog's menu.

1. Device: This Mac, then each paired device, checked when the form opens (Checking… until it
   answers, and Check again for one that can't be reached). Only a device this Mac reaches now
   can be chosen; another says why it is unavailable: one that didn't answer at all says it is
   offline (it may be asleep, shut down or not connected to Tailscale, with when Tailscale last
   saw it) or that Tailscale isn't connected on this Mac, never ssh's words. The agent's Claude config, main folder and
   extra folders are that device's, so choosing another device starts them afresh (see Agents
   on devices). Once a try has made the agent's channel, the device can't change, and the field
   says so.
2. Runs with: Claude Code, Antigravity, Grok or Codex, Claude Code by default. The three that run
   through OpenAB (see Agents through OpenAB) can be chosen on This Mac only: with a device chosen
   they are listed but unavailable, each saying under it that they come later, and choosing a device
   takes the agent back to Claude Code. On a Mac without Apple silicon they aren't listed at all, and the
   field says why. For those three it says under it that the agent runs through OpenAB, which allows
   every tool the agent asks for without asking, so it never asks before acting; for Antigravity
   also that running several conversations at once can get the Google account suspended, so the
   agents on one account should keep to two conversations at once in total, and that this Mac may
   be able to keep only one Antigravity account signed in. Changing it starts the config afresh, and
   back from one of the three to Claude Code it turns "Don't ask before each action" off.
   Once a try has made the agent's channel, it can't change.
3. Crew: the crews where the server lets the user add the agent's bot with the Steward's
   permissions, checked with the server's own rule (Manage Crew or Administrator, and every
   permission the bot gets) on the permissions the app has worked out for the user there.
   Making the bot's channel also takes Manage Channels and Manage Roles, and, since the server
   refuses an overwrite allowing what its maker lacks, Create Public Threads and Send Messages
   in Threads, and giving the bot its nickname there takes Manage Nicknames (Administrator
   implies them all), so a crew without them isn't offered either. The server also lets only
   someone who outranks the bot set its nickname, and it makes the bot's role the lowest, so
   a crew where the user is neither the owner nor has a role of their own isn't offered.
   With no such crew, the field says so and names those permissions. For an agent whose
   channel already exists the crew is the channel's: while none or another is picked, the
   field names that crew and says it stays there. Create needs the crew the setup uses to pass
   this check, and the field names it and says when it no longer does.
4. Name: one the Mac app takes for an agent (trimmed, not empty, at most 80 characters,
   no control characters and no `#[`, which tmux would read as a style in the window's
   name), checked before anything is made; not the Steward's window name (`steward`), another
   agent's nor a Steward on a device's, ignoring case and Unicode form since such names share a
   folder on the Mac's disk; and one the server accepts for a text channel in the chosen crew, by the
   server's own rules (without the crew's flexible channel names it lowercases the name,
   which can make it too long; a forum's name follows the same rules). The bot, its channel
   and its window are named after the agent, so once a try has made the bot, even one whose
   result the Mac app couldn't save yet, the name can't change, and a try asking for another
   name is refused before any request. If the Mac app can't give its state, the page says so
   where the Claude config waits for it, with Try again.
5. Username: the username of the agent's bot. Until the user types in it, it follows the name:
   the name with each space, `-` and `.` as `_`, when that is already a username by the server's
   rule (1 to 32 letters, digits or `_`, not `everyone` or `here`, nothing with `fluxer`). Nothing
   is transliterated, dropped or cut, so a name in Chinese, or with emoji or other symbols, leaves
   the field empty, with a note asking for one, and Create waits for it. What the field shows is
   checked with the server's username rule, which the field says under it until it passes. Unlike
   the name, it can still change after a try has made the bot. A username typed in the field
   stays while the form is open, whatever the name. A failed try keeps whether its username
   was typed: the form opened again shows a typed one, also when the name changes, and one
   that followed the name follows it again, but only for that try's agent or a new one; the
   name of another unfinished agent shows the username kept for that agent's bot instead. A
   typed username is also kept until the setup finishes, across a restart and signing out: each try
   records it with the agent, in the app's storage outside any account's, once it has saved the
   agent and before it makes the bot (a try whose username followed the name drops it), and the try
   that sets the agent up forgets it. So the form continuing an unfinished agent of this account's
   on this server shows the username last typed for its bot until one is typed in the field, a
   username the window's last try for that agent typed coming first, and Try again sends it as
   typed; one the server refused is kept too, and Try again says why again. In the crew the bot
   shows the agent's name, its nickname there; direct messages have no crew, so the bot's direct
   messages (its permission requests, for one) show this username.
6. Chat mode: Direct (it replies right in its channel), A thread for each message (it starts
   a thread on each message in its channel and answers there) or Forum (its channel is a
   forum, one post per piece of work); Forum by default. A channel is a text channel or a
   forum for good, so once a try has made the agent's channel, even one whose result the Mac
   app couldn't save yet, only the modes of that channel's kind are offered, and the others
   say why. Moving a text-channel agent to a forum isn't part of creating it.
7. Claude config, or the config of the platform it runs with: a Claude Code agent's is chosen and
   checked as for the Steward, with the same list, folder picker,
   missing tools and sign-in command; the plugin is turned on for the agent's main folder
   only. On a device the list is that device's configs, with New config on <device>… in place of
   the folder picker, and the check runs there (see Agents on devices). When the device's
   configs can't be read, or the check or a typed extra folder's can't run there, because the
   device didn't answer, the field says why as the Device field does (Try again reads the configs
   again; Check again and Add folder ask again); any other failure keeps the Mac app's reason. On
   This Mac, New config on This Mac… joins the folder picker: the same dialog, which makes
   `<SoloCrew folder>/harness/claude/<name>` (see Configs). Under the list, each name the app knows
   (`configNames`) that the Mac doesn't have yet, ignoring case and never `steward`, is a button
   saying where the window knows it from (`builder — from Studio`: This Mac's own configs, and those
   the agents and Stewards recorded on each device use; the SoloCrew folder when none of them has
   it). Pressing one makes that config on the Mac, as New config does, and chooses it; they are
   buttons rather than choices of the list, which the arrow keys move through. The folder picker waits
   while a config is made on This Mac: one made while it is open would be the new folder it finds, in
   place of the one chosen. An agent through OpenAB has its platform's config instead: the field lists
   that platform's configs the app manages on This Mac (`configs('local')`, the entries with a name),
   never the platform's own folder, and chooses the first one when none is chosen yet, as the Claude
   list does, but a chosen one that isn't listed (a config just made, until the list read again has
   it) chooses none, so Create waits for it. It has New config…, which asks for a name as a device's
   does, makes it with `newDeviceConfig('local', name, platform)` and chooses it, and Check again. It
   then shows what `checkConfig` found for the one chosen: the CLI missing or too old, signed in, or
   not signed in, with the command that signs it in; one SoloCrew can't tell about also shows that
   command. Create waits for a config whose check passed: signed in, or one it can't tell about.
8. Model: Default (the Claude config's own model, chosen at first), Opus, Sonnet, Haiku or
   Fable, Claude Code's aliases for each one's latest version. It comes after the Claude
   config because Fable is offered only when the check of the chosen config says its plan is
   Max or Ultra, which count Fable toward the plan up to half of the weekly limit, and the
   field says so. On any other plan, and on one the check can't name (an API key, say), it
   isn't offered, and the field says the plan may bill Fable as extra usage: Pro does from the
   first message, and a Team or Enterprise seat may, which the check can't tell apart. While
   the config isn't signed in, the field says to sign in to find out; while it is being
   checked, it says nothing about Fable. A Fable that a kept try or an unfinished agent brings
   back, with a config whose plan doesn't include it, is shown as the field's problem, and
   Create waits for another model or config.
9. Effort: low, medium, high, xhigh or max, max by default; a model that doesn't support a
   level uses its highest one. An agent through OpenAB has neither a model nor an effort (each CLI
   uses its own), and in their place Conversations at once: 1 or 2 for Antigravity, 1 by default,
   and 1 to 5 for Grok and Codex, 3 by default.
10. Main folder: by default a new folder named after the agent, `workspace/<name>/`, made
   when the agent is created and offered when the name has no `/` and doesn't start with
   `.`; for another name the field says to choose a folder. Otherwise a folder under
   `workspace/` from the Mac app's list, narrowed by typing part of its path in Search or
   make a folder (a list cut short says so), or one chosen with the folder picker that opens
   at `workspace/`, which saving refuses when it is elsewhere. Search or make a folder trims
   what is typed and drops a leading `workspace/`, `workspace/`'s full path once a list has
   given it, or on a device `~/SoloCrew/workspace/`, and a trailing `/`, so a path typed
   either way finds the folder it names. When what is left is a path a new folder can have
   (one to eight folder names joined by `/`, as the Mac app makes them; not one starting with
   `~`, which names a home folder, nor one too long for the disk, whose full paths stop at
   1,023 bytes) and no folder in the list shown is that path, ignoring case and Unicode form
   as the Mac's disk does, the list offers "New folder: workspace/<path>/" right after the
   folder named after the agent. The folder named after the agent and a typed folder already
   chosen aren't offered twice, compared as the Mac's disk compares names. The list shown
   counts while the one for what was just typed is on its way, so the option doesn't come and
   go with each key; one offered for a folder that is there after all makes nothing, as making
   it finds it. Typing never chooses it: choosing it makes that folder, its parents included,
   when the agent is created, and the agent works there. A typed folder once chosen stays on
   offer while the search names another. When the list for what is typed holds nothing and
   that can't be a new folder, the field says no folder in `workspace/` matches. The folder's
   full path, as it is saved, shows beside the field once the list gives `workspace/`'s;
   Create waits for that list, and one the Mac app couldn't give says so, with Try again (on a
   device that didn't answer, it says why as the Device field does). An
   existing folder, a new one included, keeps what is in it. When the Mac app then refuses the
   agent's first save, the very folders that try made for the new folder go again, the
   deepest first, each while no agent has it (even spelled in another case), it is still that
   folder inside `workspace/` and it is still empty; one that was there already stays, and one
   already gone is skipped. On a device, `workspace/` is that device's `~/SoloCrew/workspace/`,
   listed and made there, and there is no folder picker.
11. Extra folders: optional, added with the folder picker and removable until the agent is
   created. On a device each is typed as its full path there and added once the device says
   it is a folder the account can list over SSH. A Claude Code agent's only.
12. "Don't ask before each action", off by default. A Claude Code agent's only: one through OpenAB
   never asks.

Create saves the agent before any request, with its name, device, harness, config, folders, owner,
server, permission choice, chat mode, model, effort and conversations at once; the Mac app saves
what its harness doesn't have as Agents through OpenAB says (no model for an agent through OpenAB,
no conversations at once for a Claude agent). The app then makes a bot application
named after it, whose bot the server makes with the username from the field (so a name the server
would make a blocked username of doesn't matter), adds the bot to the crew with the Steward's
permissions, gives the bot the username from the field again, and makes its channel, named after
the agent (the server turns the name into a channel name, as for any channel): a
forum for a Forum agent, whose posts archive after a week without messages (a default
auto-archive duration of 10080 minutes, the longest the server takes), else a text channel. In
it the bot also gets a member overwrite allowing those permissions plus Create Public Threads
and Send Messages in Threads, whatever the chat mode, so clients can tell the channel is the
bot's, and the agent can start threads and reply in threads and posts in any mode it may later
switch to. It then gives the bot in the crew a nickname, the
agent's name as the server reads a nickname (without the invisible characters it strips), cut to
the server's 32 characters as it counts them (UTF-16 units, without splitting a character).
Then it starts the agent. It gives both names on every try, so a retry after any failure ends as
the first try does, with a username changed before Try again; the server keeps a username the bot
already has as it is, without counting it as a change. The username is given once the bot is in
its crew, before its channel, by the setup the agent shares with the Stewards; the nickname after
the channel, by the agent's own. When the server refuses the
username itself (one it blocks or finds taken, say, or after five changes in three hours), as it
makes the bot or then, the try stops there and says why under the Username field while it holds
that username; the field stays open to change for Try again. When the bot is made, the server
answers a blocked application name as it answers a blocked username, so the field then says the
server didn't take the name or the username, as either may be what it blocked. When it
refuses the nickname (one it blocks, or one the user may not give), which no retry could change,
the agent's name being its bot's for good, the try goes on without it: the crew shows the bot's
username, the page says why once the agent is set up, and Edit's Save gives the nickname again.
A try that stops at the username for any other reason hasn't made the agent's channel, so asking
for its name again continues it.
One that stops at the nickname for any other reason has made the agent's channel but not
started it: Try again finishes it, and after the app quits it is on the Agents tab, where Start
starts it and Edit's Save gives its bot the agent's name as its nickname (a username typed in
Create isn't kept there; type it in Edit). As for the Steward, each result is saved before the
next request, so trying again continues where it stopped without a second bot or channel; as
for the Steward, a request the
server carried out whose answer never arrived is made again. A
channel already made is kept, whatever chat mode a retry asks for; the Mac app refuses a mode
of the other kind for it, and the page doesn't offer one. Trying again continues the user's
own agent on this server whose setup didn't finish under the name asked for, else the one the
failed try saved, also after the user changed its name before its bot was made or, until its
channel exists, its crew (the bot stays in a crew it already joined; once the server has made
the channel, even one whose result the Mac app couldn't save yet, the agent stays in that
channel's crew). So after the app quits, asking for the name of an unfinished agent continues
it, and the fields after the name start from its saved chat mode, Claude config, model,
effort, folders and permission choice, which can still be changed. Those settings belong to
the agent the name picks: another name puts back what the form had for it, a new agent never
gets an old one's settings, and only a change of name switches them, so reopening a failed try
keeps what it asked for. A switch of account or server starts the form afresh. Another
account's agent, or one that is set up, is left alone, and the Mac app refuses a second agent
with its name. Each retry adds the bot to the crew again once the channel exists, a bot
already there counting as added. After a failure the page says why at its top, or under the
Username field when the server refused the username, and brings that into view, and also
offers Create a different agent, which starts the form afresh: the agent that failed stays
unfinished, and asking for its name again finishes it, unless the try had made its channel (it
stopped at the nickname or the start): that agent is set up, so its name is taken, and the
Agents tab has it, where Start starts it and Edit gives its bot its names. A server result the
Mac app couldn't save is kept until it is saved, its agent is gone, or the user starts over,
which tries it once more and then lets it go, as quitting the app would, so a save the Mac app
keeps refusing can't hold up another agent; the new form doesn't wait for that try, which the
Mac app still handles before the form's own reads. A kept bot that replaces the lost one of an
agent that already has its channel, as the tries saw the agent last, is let go unsaved, on
starting over and when a try for another agent comes first: saved without the setup that adds
it to the crew, it would make the agent look set up with its bot outside the crew. The agent
stays unfinished, and its name finishes it with another bot. Without a channel yet, the kept
bot is saved, and the agent's next setup adds it before making the channel.

Once the agent is made, the page shows its status, as on the Agents tab but without its
permission choice, with the button that opens its channel, so a start that failed says why
and can be tried again. The same fields edit an agent once it is set up (The Agents tab).

One agent is created at a time. Its creation is bound to the account and server it started
with, as the Steward's setup is, and keeps running when the dialog closes; opening Create an
Agent again shows it while it runs or after it failed, with Try again, and its status once it
is made. Another account or server doesn't see it, and its own creation starts afresh; a
result the Mac app couldn't save for the first account is still saved for that account first.
A bot made because an agent's token was lost joins its crew, on a retry too if adding it
failed. Saved before it joins the crew, that bot makes the agent look set up, so the window keeps
it in the app's storage, outside any account's, as soon as a try finds the token lost, and until a
try has added its bot and given it its username, also after the app restarts, the user signs out
or starts over, the agent counts as unfinished: the Agents tab says it isn't fully set up and has
neither its permission choice, Edit, Start nor Restart, and Create an Agent with its name continues it without
making another bot or channel. This holds for any try once the channel exists: a channel an earlier
try made but the Mac app couldn't save, which the next try saves first, doesn't make the agent look
set up before that try has given the username. Once the bot is in the crew with its username it
counts as set up again, so a try that then stops at the nickname leaves it to Edit.
The Mac app doesn't give a running agent another bot, so a window still open on the
lost bot is stopped once the server has made the new one, right before it is saved: a failure
before then leaves the agent running, and a stop that fails keeps the new bot to save on the
next try. A kept result whose bot the agent already has stops nothing. If the agent's channel
isn't made yet, the channel is made with that bot's member overwrite; a channel already made
keeps the lost bot's overwrite and doesn't get one for the new bot. A server result the Mac
app couldn't save stays in the window's memory, not on disk, since it may hold the bot's
token; quitting before a retry saves it makes the next try repeat that request.

### The Agents tab

The Agents tab lists the agents in `config.json`. Each shows its name and status (Device
unreachable while the Mac it runs on can't be reached), its device (This Mac, a paired device's
name, or a device removed since), its crew,
why it didn't start (the Steward's problems, naming the agent; an agent of this account whose
setup didn't finish, and isn't being created right now, says so, and how to finish it; an
unfinished one, also while it is being created, offers neither Start nor Restart, as the Mac app
would run what is saved; another account's says whose it is from its first save), why the
Mac app refused a Start, Stop, Restart or permission change, the sign-in command when its config isn't signed
in, Start, or Stop and Restart (only Stop while it is Starting…, before it has a window,
unless an edit asked for a restart, below;
Stop is offered as soon as a Start is pressed and can be pressed while a Start or Restart is
under way, and the Mac app runs it after them), the window's last lines when it isn't running, the command that opens its window once
it has one, a button that opens its channel once it has one, and, once the agent is set up,
its "Don't ask before each action" choice, the one Create an Agent asks for (an unfinished
agent's is made when Create an Agent finishes it). The choice is saved as soon as it changes,
and can't change while a Start, Stop or Restart pressed there is under way. While it is being
saved, the tab shows the new choice, and the choice, Start, Restart and Edit can't be pressed
until the save ends. As on the Steward
page, a restart applies it, and until then the tab says the running agent still uses the
other mode; while the agent asks before acting, the tab says that its permission requests
come to its owner by direct message and, while it is running or waiting for you, that they
can also be answered in its window. An agent made by another
account or on another server shows whose it is instead of its crew and channel. Each
agent's status is asked for every five seconds, never while a request is pending. An agent through
OpenAB (see Agents through OpenAB) has no "Don't ask before each action" choice: the tab says
instead that it runs through OpenAB, which allows every tool the agent asks for, so it never asks
before acting, with Antigravity's warning for an Antigravity agent; and its problems name its CLI,
or bun for Codex, where a Claude agent's name Claude Code.

An agent of the signed-in account on this server that is set up (its bot token, crew and
channel saved, and not one whose new bot is yet to join its crew) also has Edit, which puts its form in the tab's place, with Back; another
account's agent, one on another server and one whose setup didn't finish, which Create an
Agent finishes, have none. The form is Create an Agent's page for that agent: the device, its
crew and name as text, since its bot and channel were made with them, then the same fields,
filled with its settings, and Save at the end. The Username field shows the bot's username as
the server has it, read with its member in the crew when the form opens (a read that fails says
why under the field, with Try again, and until it works the field can't change and Save leaves
the bot's names alone, still saying what the last save couldn't change on them). The form the
page opens right after a save the server didn't take a username for shows the username tried,
with the reason while the field holds it; a reset of the
page's edits, or any later opening, starts from the bot's own. A forum agent's chat mode offers
Forum alone; a
text-channel agent's offers Direct, A thread for each message and Forum, which moves it to a
forum (below), and never back. The Claude config is checked when
the form opens and whenever another is chosen, and Fable follows the chosen config's plan, as
when creating; Save waits for both. The main folder starts as the agent's. When the Mac app
says it isn't a folder inside `workspace/` any more (it was removed, or the SoloCrew folder
moved without it), the field says so and Save waits for another; a new folder, named after
the agent or typed in Search or make a folder, is made when saving, and taken back if the Mac
app then refuses the save, as when creating, while a move to a forum (below) that then fails
keeps it, and its Try again finds it. An agent through OpenAB's form has its config, chat mode,
Conversations at once and main folder, as Create an Agent shows them for it, and neither a model,
an effort, extra folders nor a permission choice; what it runs with stays. Save is one save with the
agent's ID and every setting on the page (Claude config, main folder, extra folders, none for an agent
through OpenAB, even ones a build before them gave it, chat mode, model and effort, conversations at
once for an agent through OpenAB, and the permission choice when it changed,
so one the agent's status is saving meanwhile isn't put back), never its crew,
name, bot or channel. Before it, with the user's sign-in, Save changes the bot's username when
the field differs from the bot's, then sets the bot's nickname in the crew to the agent's name
when the member's isn't that already (an agent set up before the setup gave one) or the username
changed: the server publishes a bot's new username only through the bot's own connection, which
a stopped agent hasn't, while the member update a nickname makes carries the bot's user, which the
crew's clients, its owner's included, take as its latest (a passive session in a crew of over 250
members doesn't get it, so the window that saved also takes the new username and nickname from
the server's answers, as Create an Agent's does; a window that gets the member update shows the
new username on the bot's messages everywhere, its direct messages included). Neither call stops
the other or the save; each that fails says why under its field (the nickname's under the name),
for example the server's limit of five username changes in three hours, and the Agents tab then
opens the form again on what was saved.
After a save whose call failed, the next Save sends the nickname again: it may have been taking a
new username to the crew, or a rename whose answer was lost may have landed. Otherwise Save makes
no request to the server,
unless it moves the agent to a forum (below). While it runs, Save shows progress
and nothing on the page can change, Back included, since the save may wait behind another
agent's start and only the form can say it was refused; a refused save says why above Save
and keeps the form as it was. A save returns to the list, which shows what was saved, the permission choice
included. When it changed anything else the agent starts with while the agent was starting,
running or waiting for you, its status says to restart it for this to take effect, once when
the permission note already says so (the permission choice has that note alone, which follows
what the running window was started with), until it is started or restarted from the tab or seen
stopped or failed. A save during a start may or may not reach that start, so the note shows
then too, with Restart, which the Mac app runs after that start. The note is kept in the app's memory only: reloading the app forgets it, and a
restart made outside the app doesn't clear it.

Moving to a forum: the server turns a text channel into an announcement channel at most, never
into a forum, so a text-channel agent moves to a new one. Choosing Forum for it says under the
field what Save will do: make a forum named like the old channel in the agent's crew, move the
agent there and restart it, and keep the old channel and its messages, renamed `<name>-old`. The
forum takes the old channel's name as the app knows it now, else the agent's. Save then works
with the user's sign-in, bound to the account and server it starts with, as the setup is: it
stops the agent, makes the forum as Create an Agent makes a Forum agent's (the bot's member
overwrite, posts archiving after a week), saves it as the agent's channel in one save with
Forum and the page's other settings, renames the old channel, takes the bot's own member
overwrite off it and restarts the agent, which then listens in the forum only, since the plugin's
access list is written from the record at each start. It is restarted, not started: a Start or
Restart pressed on the Agents tab while it moved may have opened a window on the old channel,
which a start would leave running. The phone finds an agent's channel by the bot's own
overwrite first, preferring among channels with it one named after the agent, and only then by
its name alone, and a new forum sorts after the old channel. Without the overwrite there, the old
channel no longer wins, whether its rename failed, the forum is renamed later or both. The bot still
sees the old channel if everyone in the crew does. The overwrite goes with the server's call for one overwrite, so the old channel's others stay as they
are. The old channel's new name is cut so it stays within the server's 100 characters; a name that
already ends in `-old` stays as it is, and a channel the server no longer has, or no longer shows
the user, is left alone. One move runs at a time, whichever agent's, and the agent is read
from the Mac app first, so a second Save, or a form opened before the move, makes no second
forum; an agent another form moved already is only started if it isn't running. While it runs
the page shows progress instead of what Save will do, and nothing on it can change. If it stops
part way, the page says why, with Try again, which continues: a stop that failed, that left
the agent's window open (the page then says to stop it first), or that couldn't reach the agent's
device, which may still run it, has made nothing; a forum the
server refused (the crew no longer lets the user manage its channels, say) leaves the agent
stopped, as its status says; and a forum the Mac app couldn't save is kept in the app's memory
and saved first on the next try, with that try's settings, never made again; that try restarts
the agent too, so one started in between doesn't stay on the old channel, as does the try after a
restart that failed (its device out of reach, say). Quitting the app
before then makes the next try make another forum, as a setup makes another channel. A forum the
server made whose answer never arrived (as when the account switches during that request, which
aborts it) is made again on the next try, as for the setup. A rename or
an overwrite that fails doesn't stop the move, and each is tried whether the other worked: for its
owner, the agent's status says what is left on its old channel, and why, with Rename again (Try
again when only the overwrite is left), which redoes only that, until it works. That is kept in
the app's memory too, one at a time, so a second move whose old channel fails too replaces it. The forum is made at the
crew's top level with only the bot's overwrite, so an old channel kept private by its own or its
category's overwrites gives way to a forum everyone in the crew sees (the page says so under the
chat mode, before Save, when the old channel has a category or overwrites besides its bot's, or
the app doesn't know it); and
an old channel whose name already ends in `-old` gives the forum that name too.

Below the agents, under the heading OpenClaw and Hermes, the tab lists the claimed agents (see Claimed
agents), each with its name; OpenClaw or Hermes, its device (This Mac, a paired device's name, or a
device removed since), its gateway's label and its status; its main folder, or that OpenClaw or Hermes
decides where it works when the record has none; its platforms from the latest scan, one line each: the
platform's name (Discord, Telegram, Slack and the like, else its key as written), OpenClaw's account ID,
Off for one that is off, on SoloCrew for a Discord account on this server that is on, and Hermes's
state (the states Hermes writes worded, any other as written), then its error code as it is; and
Remove from SoloCrew. Its status is its gateway's run state (Running, Stopped or Not loaded), with why that
gateway's agents can't be listed when its config can't be read; Checking… until the first scan of its
device answers; Device unreachable, with the reason; Couldn't check, with the reason, when the scan
failed; Gateway not found when the device no longer has that job; and Not in this gateway any more when
the gateway no longer lists that agent. When the tab opens, and every 15 seconds while it stays open,
the window scans each device that has a claimed agent (`scanAgents` with the server it is signed in
to), one call per device at a time and never while that device's call is pending, as agent statuses
are polled; a device removed since isn't scanned, and its agents show Device unreachable. Remove from
SoloCrew asks first, naming the agent and saying it stays as it is on its Mac and only
SoloCrew's record of it goes; for one added, or being added, to a crew, also that its bot stays in
that crew and what SoloCrew changed in its OpenClaw settings stays, and that the bot is removed in
the crew's own settings. Confirming calls `unclaimAgent`; meanwhile the button shows it working,
and a refusal says why under the agent. It can't be pressed while a try adds that agent to a crew:
without its record, what the try then made on the server couldn't be resumed or tracked.

A claimed OpenClaw agent added to a crew by the signed-in account on this server shows In <crew> and a
button that opens its channel; one another account, or this one on another server, added or is adding
shows whose it is. Any other whose latest scan lists a Discord account it can join with (see Claimed
agents) has Add to a crew (zh-TW 「加進團隊」), which puts a page in the tab's place, with Back, as Edit
does. The page says what adding does: a channel of its own in a crew, where it answers the owner. Its
Crew field is Create an Agent's (the crews where the user can create an agent, with the same checks),
without a new crew, and a chosen crew the user can't create an agent in any more says so; once a try has
made the agent's channel (saved, or kept in the window's memory for the next try), the crew is that
channel's, and the field says so. It names the bot as the server has it (its name and ID, read when the
page opens, which Add waits for; once a try has made the channel, the account and bot of its record). A
first try needs that read: when it fails, the page says why, with Try again, which reads it again, and
Add can't be pressed until the channel is made. When the server lets only the bot's owner add it (a bot
another account made that isn't public), it says so and Add can't be pressed; so too when the server
can't name a channel after the agent in that crew, until its channel is made. What happens is said
before anything is sent: on this server, the bot joins the crew with the permissions agents get and a
text channel named after the agent is made there; on its Mac, the account gets the crew among its
allowed ones, where it listens only to the owner, answers every message in its channel and, in the
crew's other channels, when mentioned, changed with OpenClaw's own command only under a reload mode that
applies it without a restart, when that only adds the crew for the account, and after OpenClaw's dry run
of it; current OpenClaw applies it at once, and an older one may reload its Discord connection, dropping
the gateway's Discord accounts, listed from the scan with their agents, for a few seconds. Add to <crew>
runs the try (see Claimed agents): while it runs the page says its step and, once the check passed, what
OpenClaw's dry run said; a failure says why, at which step and for which crew (stopped before anything
was sent, for the check; what in the account's settings the change would do besides adding the crew,
that the account isn't as the page read it any more, that a binding gives the crew to another agent,
that OpenClaw's command line on its Mac uses another settings file than SoloCrew read, or that its
gateway's OpenClaw can't add the setting create-only),
with Try again; once the agent is in the crew, it says so, with what OpenClaw printed of the write and
the button that opens its channel. What OpenClaw or the device said keeps its lines. The try goes on
when the page or the window closes, and one at a time: the page of another agent meanwhile waits for it.
The window reads the settings again when a try starts or ends.

Add existing agents, under the list and in the tab's empty state (no agents and no claimed agents),
puts a page in the tab's place, with Back, as Edit does. The page says once what adding does: SoloCrew
records where each agent is and shows its status; nothing on that Mac changes and nothing restarts;
starting, stopping and connecting them to SoloCrew come later. Its Device field offers This Mac, then
each paired device by name. Choosing one scans it at once (Looking for agents…), and Scan again scans
it again, each waiting for a scan of that device still under way (the list's, say) rather than
starting a second; a device the scan can't reach says so, with the reason, as does a scan that failed.
The results are grouped by gateway: a header with OpenClaw or Hermes, the label and its run state, and why
a gateway's config can't be read (its agents aren't listed then). Under it, each agent has a checkbox,
its name, its main folder and its platforms, as in the list; one claimed already (as SoloCrew's
records say now, not the scan) shows Added and can't be checked. With no gateway, the page says no
OpenClaw or Hermes gateway that starts at login was found on that Mac, as only those launchd starts
are found. Add, with how many are checked, calls `claimAgents` with the device and each checked
agent's gateway label and key, 50 at a time, the most one call takes, then returns to the list,
which shows them; while it runs, nothing on the page can change. A refusal (the gateway changed
since the scan, say) says why above Add and keeps the checks, with Scan again beside Add; after one
part way, the agents the calls before it added show Added. Another device clears the checks, and Add
sends only the checked agents the latest scan lists that aren't claimed. A claim or a removal goes on
when the settings window closes, and a window opened before it ends reads the settings once it has.

### The Agent tab in channel settings

In the macOS app, the settings of an agent's channel have an Agent tab after Webhooks, for the
agent's owner: it shows on the channel of an agent on this Mac that is set up and was made by the
signed-in account on this server, the agents that have Edit on the Agents tab. No permission
decides it, but channel settings open only for those who can manage the channel (or change a voice
channel's region), so an owner who no longer can reaches the agent on the Agents tab. An agent's
settings live on the Mac that runs it, so Windows, Linux, the web app and the phone have no such
tab, and its code isn't loaded there; another account's agent isn't this one's to change, and the
Steward's channel and every other channel have none either.

The tab list is decided at once, so the window keeps the agents it last read from the Mac app and
reads them again whenever channel settings open. The tab follows that read once it answers (the
first time after the app starts, the tab shows only then), and a read that fails keeps the list
from before for the tab list only. Opened while that read is under way, the tab waits for it, and
after a read that failed it says it couldn't load, with Try again, which reads again: its form
never starts from older settings, which its save would put back.

The tab holds the agent's status as the Agents tab shows it (its problems, Start, Stop and
Restart, the command that opens its window, its "Don't ask before each action" choice and the note
to restart it), without Edit or the button that opens its channel, which is this one, and under it
the agent's form, as Edit opens it but without Back and without the permission choice, which the
status has already, so the page has one control for it, and a change there keeps the form's
unsaved edits. Edits not saved yet, or a save under way, hold the tab as the other channel
settings tabs hold theirs: leaving it or closing the settings first shows their unsaved-changes
banner, which resets or saves them; a username typed counts. A save from the form opens the form
again on what was saved, still saying why the server didn't take the bot's names, if it didn't. A
move to a forum made anywhere updates the agents the window keeps. A text-channel agent moved to a
forum from the tab shows the move's progress in the form, which holds the tab, until the move
ends; the old channel's settings then say that the agent moved to another channel, above its
status, without the form: its button opens the new channel, a rename of the old channel that
failed is offered again there, and a later step that failed, such as the restart, is said too,
with the status's own Start or Restart, as is what the save couldn't change on the bot's names,
whether the move finished or not. The tab stays while it is open; once the user leaves it the old channel has none, while the
forum's settings have it.

SoloCrew settings' Agents tab stays, listing every agent, even one whose channel is gone or that
the user can't see.

### Security

- Only the app's own top-level document may call the settings API. A message's embed, an
  iframe or a page opened from a link can't.
- The macOS app validates every value the window sends: IDs are digits, the API address is
  `https`, or `http` to this Mac, and ends in `/v<n>`, the token has only token characters,
  folders are absolute paths without control characters, names have none either, the
  permission and created-community choices are booleans, an agent's chat mode, model provider
  and effort come from fixed lists, its model from a fixed list or, with LM Studio, the shape of
  an LM Studio model key, and the Claude config is one it offered. A config name is 1 to 40
  ASCII letters, digits, `-` and `_`, not starting with `-`; a part of the instructions is UTF-8,
  256 KB at most, without NUL, and its revision a SHA-256 in hex (see Configs); a key's name and
  value are checked as Keys says, and an error never repeats the value. Agent IDs are ones
  the Mac app made. An agent's main folder is a folder inside
  `workspace/` once symbolic links are resolved, never `workspace/` itself; its extra
  folders are existing folders, together short enough for one tmux command (4 KB); a new
  folder's path is one to eight names joined by `/`, none of them empty or starting with `.`,
  checked before anything is made here or on a device. Once a bot is recorded, the owner and
  the API address can't change, and an agent's bot, or a device Steward's, is recorded only with
  both and only for that record: no agent, Steward or Steward on a device has another's bot on
  that server.
- On this Mac, commands are fixed programs with argument lists. Values never go into a shell
  string, but for the password login's `ProxyCommand`, which ssh runs with `/bin/sh`: it
  holds only the interface name (letters and digits) and this Mac's Tailscale address (an
  IP), both checked as it is made, and ssh's `%h` and `%p` for the peer's Tailscale IP and
  port. The login shell is asked only for its PATH.
- Devices: the address to pair is one Tailscale lists for a Mac at that moment, under the
  node ID the request names (letters and digits, 64 at most), so a Mac that took the address
  since the window listed it never gets the password. That is checked against a fresh
  listing right before the pairing starts; the login follows once the key pair is made
  (`ssh-keygen`, usually well under a second), and a node that took the address in that
  moment would get the password. Moving an address to another node takes a tailnet admin; the account name is a portable POSIX
  name (letters, digits, `.`, `_` and `-`, not starting with `-`), the password at most
  1,023 bytes without a line break or NUL, and device IDs ones the Mac app made. What runs
  on a device is a fixed `/bin/sh` script whose one value, this Mac's public key line for
  it, is checked (`ssh-ed25519`, base64, `solocrew@` and the host name) and passed as an
  argument in single quotes, which hold it as it is in any login shell. The script starts
  through `/usr/bin/env -i HOME="$HOME"`, with nothing from the account's environment but
  `HOME`: not a function bash exports (macOS `/bin/sh` is bash, which takes such functions
  in, so a `grep` adding `-n` would number the lines a removal keeps), nor `GREP_OPTIONS`.
- Agents on devices: every script there is fixed, and every value reaches it as an argument
  in single quotes (see Agents on devices). A device's config is one it offers or one of its
  agents uses; a new config's name is checked before anything runs there (ASCII letters, digits,
  `-` and `_`, not starting with `-`, so it names one folder in `harness/claude/`); its folders
  are checked there; device IDs are ones the Mac app made, and only
  paired devices are reached. The bot token goes only into the agent's `.env` there (0600).
  The same holds for a Steward on a device, whose IDs the Mac app makes too, whose config is one
  its device offers, and whose instructions are fixed text with the device's name as pairing
  recorded it.
- The password for installing Homebrew on a device, or for keeping it awake: the window asks for it
  in a `type=password` field kept only in that dialog's state, which Install (or Keep it awake)
  clears as it hands the password over (to the macOS app, not to what the window keeps of the
  device's installs or of its row), and
  the macOS app takes it as pairing's (1,023 bytes at most, without a line break or NUL). It reaches
  the device only inside the script on ssh's standard input, as one of its single-quoted values, so
  it is in neither Mac's process arguments; the app doesn't log or keep it, and masks it in what
  comes back should anything there print it. On the device it stays a variable of the script's shell,
  put only in the environment of `sudo -A -k -v` and of `lockf` running Homebrew's installer, and so
  of what the installer starts (processes of the account whose password it is), whose sudo runs the
  askpass helper: a script made for that install, mode 0700, in a new `mktemp -d` folder that a trap
  removes on every exit, which holds none of the password: it takes it out of its own environment
  first, so the `rm` it runs doesn't get it, then prints it. The login shell's PATH probe,
  `dseditgroup`, the installer's download and `brew install tmux` don't get it, and nothing writes
  it to a file. Keeping a device awake takes the same path, with one
  difference: the password goes only into the environment of the one `sudo -A -k` that runs
  `pmset -c sleep 0`, which `env -u` starts without it (and without the helper's variables),
  whatever sudoers keeps.
- Claimed agents: a scan is a fixed script, on this Mac as on a device, whose values (launchctl's
  path and the program it runs) are its arguments. It only reads files and asks `launchctl list`
  about the labels it found, and keeps launchctl's answer there but for the PID. Its program reads
  only the plist keys, environment keys and config fields Claimed agents lists, and prints nothing
  else: no token, password or other environment value leaves that Mac. A config's problem is a code,
  never a parser's message, which could quote the file, and the program's error output is dropped for
  the same reason; a Hermes platform's state and error leave the Mac only as codes, never the error's
  message, which can quote a token; a server address keeps only its scheme, host, port and path, and
  one that doesn't read cleanly as such an address prints none. A claim records what the macOS app's
  own scan says, never values the window sends besides the picks' names.
- Adding a claimed agent to a community runs OpenClaw's own CLI on its Mac, with its gateway's own
  command line read from its LaunchAgent there at that moment and checked to be the gateway a scan
  takes, never a command the window sends; its values come from the record, checked as it is read (the
  label and account by pattern, IDs digits), and reach the script only as its single-quoted values, each
  passed to the CLI as one argument. The CLI reads the plist's environment, folder and state folder as
  the gateway does. What comes back is OpenClaw's own output: in full for the reload mode and the
  community's entry (the owner and channel IDs SoloCrew wrote, or, for an entry it didn't, OpenClaw's
  settings for that community, which `config get` keeps redacted of secrets and the window doesn't show),
  otherwise the last lines of the dry run and the write, and the error output of the other reads, whose
  settings stay on that Mac. What the window shows has its control characters dropped, and anything
  shaped like a bot token or a long secret masked, as a validation error can quote a value. It changes
  one setting through OpenClaw, never editing `openclaw.json` itself, only by adding settings for one
  community that weren't there (a write OpenClaw refuses once they are), only under a reload mode that
  applies it without restarting the gateway, and only after the macOS app's own scan of that Mac lists
  the account as the window offered it, from the config file OpenClaw's CLI there uses.
- What a device downloads to run (Claude Code's and Homebrew's installers, bun) comes through
  `curl --disable`, so the account's `~/.curlrc` there, which could turn TLS checks off, isn't read.
- A start, here or on a device, refuses a Claude config whose settings (`settings.json` in it,
  the Mac's managed settings, or the main folder's own `.claude/settings.json` and
  `.claude/settings.local.json`, and those of its checkout when it is in one, a product's clone say)
  set `CLAUDE_CODE_PLUGIN_DIRS` or `CLAUDE_CODE_PLUGIN_SEED_DIR` in
  their `env` (a file that isn't JSON counts when it names either): claude would load plugins from folders it doesn't list as installed copies, where a Discord
  plugin isn't patched and would send the bot token to Discord. The window also unsets those
  variables, and `CLAUDE_CODE_PLUGIN_CACHE_DIR`, from the login shell's startup files.
- Agents through OpenAB: OpenAB allows every tool request its CLI makes, so such an agent never asks
  before acting, as a Claude agent with "Don't ask before each action" on; the form and the tab say
  so. Only its owner reaches it (`allowed_users`), and no other bot does. A new session in a thread or
  forum post still gets that thread's earlier messages (`thread_history_messages`), whoever wrote them,
  so what other members posted there reaches an agent that never asks before acting. Its config is one
  the app manages, never the platform's own folder. The bot token is only in the agent's `.env` (0600):
  OpenAB reads it from its environment, which the window's script sets from that file, never from
  its command line or `openab.toml`, and the CLI OpenAB starts doesn't get it. Nothing of the tmux
  server's or the startup files' environment reaches OpenAB (`env -i`). The `openab` it runs is
  the pinned release, checked against its SHA-256 and run by its path in SoloCrew's tools, never one
  found on PATH, and it refuses to start unless the server at `base_url` gives its own gateway.
  Every value in `openab.toml` is an escaped string OpenAB can't expand, and the folders and
  sockets of one agent are its own.

### Devices

Only this Mac runs SoloCrew. A device is another Mac it reaches over SSH through Tailscale:
the device installs nothing, and its user turns on Remote Login once (System Settings →
General → Sharing → Remote Login). Agents can run there (see Agents on devices). The window
reaches devices through the settings API, from the Devices tab and Add a Device (see The Devices
tab).

- Finding Macs: the app reads this Mac's Tailscale peers with `tailscale status --json`,
  from the `tailscale` on the login shell's PATH, else the one inside
  `/Applications/Tailscale.app`, trying the other when one isn't connected, and with
  `TAILSCALE_BE_CLI=1`, without which the app's binary, run from an app opened in Finder,
  would open Tailscale's app instead. It returns the peers whose system is macOS, named as
  Tailscale shows them (the first part of the DNS name, else the host name), each with its
  node ID (Tailscale's stable ID for that Mac, which stays with it when another Mac takes
  its name), online or not as Tailscale sees it, and with `paired: true` when a device has
  its address. Of a Mac's Tailscale IPs, pairing connects to one of a family (IPv4 or IPv6)
  this Mac also has a Tailscale address of, the IPv4 one when there are both; a Mac with no
  such IP isn't returned, nor is one without a node ID of letters and digits (64 at most),
  nor another user's Mac this one is only shared with. Without Tailscale, or while it isn't
  running or connected, discovery says `missing` or `off`, and agents on this Mac work as
  before. It also gives this Mac's account name, the default to offer for the account on the
  device.
- Pairing: a request names a Mac from discovery by its address and node ID, the account name
  on it and its password, once. The app makes a new ed25519 key pair for the device with
  `/usr/bin/ssh-keygen`, commented `solocrew@<this Mac's host name>`. With one password
  login it adds the public key to the device's `~/.ssh/authorized_keys` as one line unless
  the line is there, making `~/.ssh` (0700) and the file (0600, by appending, so a line
  another program adds meanwhile stays) when they are missing, and ending a last line that
  has no newline first. It then signs in with the key alone; when the device refuses the key
  (a home folder others can write to, say), the line comes off again over a second password
  login and nothing is paired; when it can't be taken off (the Mac went away, the edit failed
  there, or no host key was recorded to log in under), the outcome's `keyLeft` says why.
  Whatever fails removes the new key pair (should deleting it fail, the call rejects with
  that error instead, and the key pair can stay in `ssh/`), and the outcome says why:
  `remote-login-off` (the connection was refused), `denied` (wrong account or password:
  ssh's own refusal for that account and the host it was given, not the same words from
  the account's shell files), `offline` (the Mac isn't reachable), `tailscale-off` (Tailscale
  isn't up on this Mac), `key-refused`, `host-key-changed` or `failed`, with ssh's or the
  script's last error line as its reason. A paired outcome carries the device's record; once the record is written, the
  app starts the device's SoloCrew folder's history with its key, in the background (see
  The SoloCrew folder's history). While Tailscale isn't connected on this Mac, a request fails
  as `tailscale-off`, without a reason, before anything is made or sent. When the address now belongs to another
  node than the one named (another Mac took that name since discovery), it fails as
  `failed`, also before anything is made or sent; looking for Macs again shows the Mac that
  has the address now. So does a request whose address Tailscale doesn't list now (the Mac
  was renamed or left the tailnet since).
- The password login goes to the Mac's Tailscale IP, so the host key the password is sent
  under comes over Tailscale and never from a DNS answer, and only from this Mac's own
  Tailscale address of that family, out of the network interface that has it: ssh connects
  through `/usr/bin/nc -b <interface> -s <address>` (a `ProxyCommand`, run by `/bin/sh`),
  which binds its socket to that interface and to that address as its source. The interface
  is looked up right before each password login, the one that takes a refused key's line
  off again included. While Tailscale is down, even with another tunnel under its
  interface's name, or while another route claims the device's address, nothing is sent.
  When more than one interface has this Mac's address, there is no telling which is
  Tailscale's, so pairing fails (`failed`) before it makes a key or sends anything. The app
  doesn't check which program's tunnel an interface is, so a tunnel that has this Mac's own
  Tailscale address alone after Tailscale drops, or takes Tailscale's interface name in the
  moment between that lookup and nc's connect, would still carry the login.
- The password reaches ssh only through `SSH_ASKPASS` with `SSH_ASKPASS_REQUIRE=force`:
  `ssh/askpass` prints the variable `SOLOCREW_SSH_PASSWORD`, which only the pairing's ssh
  gets in its environment (its nc runs through `env -u`, without it), for a password prompt
  and no other: only a prompt shaped as OpenSSH words the account's password prompt
  (`(<user>@<host>) Password:` for keyboard-interactive, `<user>@<host>'s password: ` for
  password, matched by shape: the account and host in it aren't compared, since ssh puts
  them there and the server asking is the one being paired), never one
  with "new" before "password:", which asks for a new password, nor anything else a second
  check asks in the same exchange, such as a one-time password. It answers once per login:
  the answer removes the empty file named in `SOLOCREW_ASKPASS_ONCE`, which the app makes for
  that login alone, and without the file there is no answer, whatever the prompt says. The
  password is never in an argument, a file, a log or `config.json`, and nothing keeps it
  once the pairing ends. The login tries keyboard-interactive, then password, one prompt
  each, and offers no key.
- Host keys: the pairing's first login records the device's host key in `ssh/known_hosts`
  under its address (`HostKeyAlias`, `StrictHostKeyChecking=accept-new`), after dropping any
  key recorded for that address, which only a pairing that didn't finish or a device removed
  since can have left. Every later login requires that key (`StrictHostKeyChecking=yes`),
  the second password login that takes a refused key's line off again included. ssh goes on
  without recording the key when it can't write the file, so a pairing whose `ssh/known_hosts`
  can't be opened to be read and added to (a read-only file, a folder by that name) sends
  nothing (`failed`). Should a key still go unrecorded (a full disk,
  say), that second login doesn't run: the line stays on the device, where it opens nothing
  once the key pair is deleted, and `keyLeft` says so; should the add's word be lost as well
  (the connection dropping right after the append), nothing tells that login from one that
  never got in, so no `keyLeft` comes. A changed key is an error, never accepted.
- Every login runs `/usr/bin/ssh` with `-F /dev/null`, so neither the user's nor the
  system's ssh config applies, with `ssh/known_hosts` as the only known hosts file and no
  agent (`IdentityAgent=none`). After pairing it connects to the address and uses the
  device's key alone (`BatchMode=yes`, `IdentitiesOnly=yes` and the key as `IdentityFile`,
  which, unlike `-i`, keeps ssh from trying `~/.ssh/id_*` when the key file is missing).
  ssh would split or expand a path with whitespace, a quote, `%` or `$` in these options,
  so with such a `SOLOCREW_HOME` devices fail; `~/.solocrew` has none.
- On the device, each change to `authorized_keys` holds `~/.ssh/.solocrew-lock` with
  `/usr/bin/lockf`, so another Mac changing the same account's file at the same moment
  waits its turn, for 10 seconds at most. The lock goes with the process holding it, so a
  change cut short never leaves the file locked; the empty lock file stays. Both scripts
  make `~/.ssh` (0700) when it is missing and look at the file only while they hold the
  lock, so a removal waits for an add still running (its connection dropped, say) rather
  than find the file without its line a moment too early. Other programs
  don't take that lock: one editing `authorized_keys` in the few milliseconds between a
  removal's read of the file and its rename can lose that edit. The scripts use the system's
  tools (`PATH` set to `/usr/bin:/bin:/usr/sbin:/sbin` in the cleared environment), and read
  the file as text
  (`grep -a`), so every other line, one with a NUL byte in it included, is kept as it is. A
  file grep can't read is an error, never taken for one without the line, and so is a
  link to a file that can't be reached: only no file at all is nothing to take off, and
  the add makes the file only where nothing is, never through a link to nothing. Each
  script prints `solocrew-done` on a line of its own, after an empty line (so what the
  account's shell files print without a newline can't run into it), once it has done its
  part; a login that ends well
  without it (the account's logins run another command, sshd's `ForceCommand`, say) counts
  as `failed`, for pairing and for removal alike, while one that said it is taken at its word
  however ssh ends (the connection can drop after it). A pairing whose add didn't end well
  takes the line off again when the add said it was done before ssh ended badly, and also
  when its word may have been lost: in a login that ended well without it (the account's
  shell files can send what it prints nowhere, as a forced command would run something
  else), or when ssh failed or timed out after recording the host key. When that isn't
  confirmed, the failed outcome's `keyLeft` says why.
- Records: `config.json` keeps each device under `devices`: the ID the Mac app gave it, its
  name, its address (its MagicDNS name while the tailnet has MagicDNS, else the Tailscale IP
  pairing uses), the account, the host key fingerprint and when it was paired. There is one
  record per address: pairing an address already paired gives that device back without
  signing in. Records go by address, not Tailscale's node ID, which changes when the same
  Mac signs in to Tailscale again; another Mac given a paired Mac's name gets that record
  back, and its first check fails on the pinned host key (`host-key-changed`), so it is
  removed and paired again. A Mac renamed in Tailscale has a new address, so it is offered
  as a new one, and a Mac that doesn't use Tailscale's DNS (`--accept-dns=false`) can't
  reach devices by their MagicDNS names. When writing a new record fails, the device comes
  off as a removal takes it (its line taken off with its key, then the key pair and host key
  deleted) and the outcome is `failed`, with `keyLeft` when the line stays; unless
  `config.json` was written with the record before the error, or can't be read to tell,
  when the key pair stays and the call rejects with the error.
  Quitting the app during a pairing can leave that pairing's key pair in `ssh/` with no
  record naming it, and its line on the device.
- Status: a key-only login with a 5-second connect timeout says whether the device is
  reachable now, offline, has Remote Login off, no longer takes this Mac's key, or doesn't
  show the host key recorded at pairing (another one, or none recorded any more); a name that
  doesn't resolve while Tailscale is connected on this Mac is a check that failed, not an offline
  device (see Out of reach). A device that can't be reached stays listed.
- Out of reach: when a login gets no answer at all (ssh's connection timed out or failed, or
  this Mac's own time limit for the call ran out), and only then, the app asks this Mac's
  Tailscale why, with `tailscale status --json` as discovery runs it, but giving each CLI 5
  seconds, as this follows every failed call: `tailscale-off` when Tailscale isn't there, or
  its CLI says it isn't connected on this Mac (a status that isn't Running, or that it can't
  reach a local Tailscale service), else `offline`, with when Tailscale last saw the device
  when it lists it as offline (its `LastSeen`; an online peer's is Go's zero time and says
  nothing, and a time ahead of this Mac's clock is said as now). The device is matched by the
  address it was paired under, as discovery builds it, or by its Tailscale IP, which a device
  paired while the tailnet had no MagicDNS is recorded under. Anything else a CLI says (another
  error, or something that isn't a status), or no answer in time, leaves ssh's diagnosis:
  `offline`, without a time. A device Tailscale lists as online that
  still didn't answer is `offline` without a time. What Tailscale says never skips or shortens
  a login: each one tries ssh first. The status check returns that (`reach` and
  `lastSeen`); the calls that read a device for the forms and the Devices tab (its configs, a
  config's check, its folders, its SoloCrew folder's history, its sleep), which otherwise reject
  with `Couldn’t reach <name>: <ssh's reason>`, reject with a marker the contract's
  `outOfReachOf` reads back, so the window says why in its own words, never ssh's; an agent's or
  a Steward on a device's `unreachable` status carries it as `outOfReach`, and so does a Restart
  refused because its device didn't answer. The status check always says why a login got no
  answer, unless its name didn't resolve (below); the other calls say it only where Tailscale
  explains it, and otherwise keep their reason. A login this Mac's own time limit ended got
  through (the connect timeout covers the connection and its handshake), so it says why only
  when Tailscale says the device went offline, with a time, or isn't connected here; else it
  says No answer in time. And unless Tailscale says it isn't connected here, a name that
  doesn't resolve isn't a device asleep, as Tailscale's MagicDNS answers for an offline one too
  (this Mac isn't using Tailscale's DNS, or the device was renamed since pairing): the status
  check says it failed (`failed`), not `offline`, whatever Tailscale lists, and the other calls
  keep ssh's reason. Making a config there, installs and the claimed agents' scan keep ssh's
  reason.
- Sleep and login: once the Devices tab shows a device as reachable, it asks the Mac app what
  could keep its agents from answering, read there without an administrator: after how many
  minutes without use it goes to sleep by itself on power (`sleep` in the AC Power part of
  `pmset -g custom`, a desktop Mac's only part; a laptop's Battery Power part is left out; 0 is
  never), whether the account this Mac uses there logs in by itself after a restart
  (`defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser` names that account;
  no such key is nobody, and a preference it can't read is unknown: `defaults` fails the same way
  for both, so the key is missing only when its error names the key), and whether FileVault is
  on (`fdesetup status`), which keeps any account from logging in by itself. What a tool doesn't
  say cleanly is unknown, never a problem.
- Keep it awake: `pmset -c sleep 0` as root there, with the password of the account this Mac
  uses there, so the device no longer goes to sleep by itself while it's on power (a laptop on
  battery still does). One `sudo -A -k` runs `pmset` itself, once `dseditgroup` says the
  account is an administrator there, with the askpass helper Homebrew's install uses (see
  Security); `-k` leaves no cached credential behind, so one sudo does it all. The outcome is
  `done`, `wrong-password` (sudo counted a wrong one, tried once), `not-admin` (before anything
  is asked), `unreachable` (ssh turned the login away before the script ran, so nothing
  changed; said only when ssh's own words show it: Remote Login off, this Mac's key refused,
  another host key, or no connection made, as ssh words a connect that timed out or found no
  route, or a name it couldn't resolve), `unconfirmed` (any other way ssh failed, as the script
  may have run there although its answer didn't come back: this Mac's own time limit ended a
  login that got through, as the connect timeout covers the connection and its handshake; a
  session that timed out or dropped later, while it ran; or ssh failing in no known way) or
  `failed` with the last lines of sudo's or `pmset`'s error output.
- Removing: the app takes exactly its line off the device's `authorized_keys` when the
  device answers (the file without it is written beside it and moved over it, so it ends up
  0600; a link is followed to its file, through eight links at most, and that file is
  replaced the same way, so the link stays), then deletes the key pair, the host key it knew
  and the record. The call returns the devices left and, when this Mac's line stays on the
  device, why, so the window can say so: the device couldn't be reached or the edit failed
  there (`offline`, `remote-login-off`, `denied`, `host-key-changed` or `failed`, with ssh's
  or the script's last error line), or this Mac no longer has the key's public half to name
  the line by (`failed`; nothing is sent then). The device is forgotten here either way: a
  line left there opens nothing without the private key, and using the device again takes
  pairing again. Should the host key it knew not come out of `ssh/known_hosts`, that is only
  logged: pairing that address again drops it first. Should deleting the key pair or writing
  `config.json` fail, the call rejects with that error and the record can stay, to be
  removed again; when the key pair went before the error, that second removal can't name
  the line, so it reports it as left (`failed`) whatever the first did there. When
  `config.json` was replaced before its write failed (syncing its folder, say), the record
  is gone already, and what the first try did on the device isn't reported.
- Pairings and removals go one at a time, apart from the Steward's and the agents' queue,
  in which their records are written. Like every write to `config.json`, that order holds
  within one app process: two processes on the same `SOLOCREW_HOME` (a portable launch
  beside the installed app) pairing the same Mac at the same moment could both add a key
  line, with one record naming only one of them.

### The Devices tab

The Devices tab lists the paired devices, each with its name, `<account>@<address>`, its host key
fingerprint under the label Host key (copyable, for reference: nothing asks the user to check it)
and whether this Mac reaches it now: the tab asks the Mac app's status check once for each device it shows, says
Checking… until that answers (a check that fails counts as failed), and keeps a device it can't
reach listed. Reachable and offline are said beside the address; anything else (Remote Login off,
this Mac's key refused, another host key, Tailscale not connected on this Mac) on a line of its own
with what to do, and a device that isn't reachable has Check again. An offline device also says,
on a line of its own, that it may be asleep, shut down or not connected to Tailscale, with when
Tailscale last saw it (how long ago, as the app says times, kept up as time passes while the row
shows) when Tailscale says; a device that
stops answering while its history or sleep is read is said the same way. Once a device is reachable, the tab asks the Mac app to make its
SoloCrew folder's history unless it is there, and says on a line of its own when git isn't
installed there (creating an agent or a Steward there offers to install it) or why the folder has
no history, with Check again; a history read that fails while the device answers is said as the
history's failure, and the device still shows as reachable, but the row asks the Mac app's status
check once more, so a device that has turned this Mac away since (Remote Login off, this Mac's key
refused, another host key), or stopped answering, shows that instead. Only a check that finds such a
problem replaces what the row shows: one that finds the device reachable, or that fails, changes
nothing, and the row keeps the history's failure and what its sleep read says. It also
reads the device's sleep and login (see Devices) and,
under what the device shows, warns when it goes to sleep after some minutes without use, since its
agents don't answer while it sleeps, with Keep it awake; reminds, when the account this Mac uses
there doesn't log in by itself after a restart and FileVault is off, that its agents come back only
once that account logs in, and to turn on automatic login for it in System Settings → Users &
Groups; and, with FileVault on, that the device can't log in by itself, so that account has to log
in there after a restart. Both name the account, as the agents start with its login: another account
logging in doesn't bring them back. With automatic login on, or what it can't tell, it says nothing;
it never turns automatic login on. A read of the sleep and login that fails while the device answers
says nothing either, but asks the status check once more, as the history read does.
Keep it awake asks for the password of the account there in a dialog, as installing Homebrew does,
and shows the button working until the Mac app answers, even when Check again is pressed meanwhile,
so no second try starts: done says the device no longer goes to sleep by itself while
it's plugged in, and the sleep is read again, which takes the warning away; a wrong password opens
the dialog again saying so, and the row says so too until the next try; an account that isn't an
administrator there, or anything else that failed, says why. A login refused before it ran changed
nothing there: the row says so, that it couldn't reach the device and to try again, while it checks
the device again, which says why; that stays until Check again, as the other outcomes do, so a
device that answers by then still says the setting didn't change. Only an answer that may have been
lost, as `pmset` may have run there all the same, makes the row say it couldn't confirm the change,
with Check again, and check the device again, which says why. That stays until a read of the sleep says
whether it took: done when the device no longer goes to sleep by itself; otherwise the warning,
with its button, offers another try; a sleep it can't tell leaves it unconfirmed. Leaving the tab,
or opening Add a Device, while Keep it awake runs doesn't stop it: the device's row shown again
meanwhile shows it running and says its outcome when it ends, as the row that started it would but
without opening the dialog again after a wrong password, and done reads the sleep again there too.
One that ends while no row shows it isn't said; the row shown next reads the device afresh.
Add a Device is there, also while there are none, and in the Add a
crew dialog next to Create an Agent (an instance in single-community mode hides that dialog, so
there only the tab offers it); both open the same form.

- Finding Macs: Add a Device asks for the Macs on the tailnet. Without Tailscale, or while it isn't
  running or connected, it says how to install or connect it and that agents on this Mac work
  without it; with no other Mac, or none that isn't added already, it says so. Look again asks
  again. Otherwise it lists the Macs by name, each Online or Offline, and those paired already as
  Already added, which can't be chosen; when only one can be, it is chosen. A Mac paired since the
  list was read drops out of the choice when the list is read again, and a pairing request for an
  address already paired comes back as already added.
- Pairing: for the chosen Mac the form asks the account name there, this Mac's own account name
  until the user types another (without the spaces a paste can bring; a name the Mac app wouldn't
  take is said before anything is sent), and that account's password, in a password field. Add,
  or Return in either field, sends one pairing request, with the address and node of the latest
  list, and says that adding can take up to a minute. It then shows the outcome: added, saying only
  that the Mac is added and that from now on this Mac uses its own key to connect to it, without
  the password, above Done; already added; or why it failed: Remote Login off, with where to turn it on, a
  wrong account or password, the Mac out of reach, the Mac taking the password but not the key,
  another host key showing up, or anything else, with the Mac app's reason under it, announced to
  screen readers, and the keyboard back in the password field. Nothing asks the user to compare the
  host key: the first login, which records the key the Mac presents, goes over Tailscale to the
  Tailscale IP of the chosen node, never to a name from DNS (Security, and the password login under
  Devices, say when another node or tunnel could still answer it), and every later connection
  requires that key.
  A call that fails outright says the
  form couldn't tell whether the Mac was added, with the error, since the Mac app can fail after it
  recorded the device: looking again shows such a Mac as Already added. When a failure has
  `keyLeft`, the form says the new key's line may stay in the Mac's `~/.ssh/authorized_keys`, how
  to recognize it (it ends in `solocrew@` and this Mac's host name), and that it opens nothing since
  this Mac deleted the private key. Try again sends a new request. Closing the form or leaving the
  tab while a try runs doesn't stop it, and its outcome isn't shown; a Mac it added shows on the
  Devices tab the next time the tab reads the list.
- The password: the form keeps it in its own state in the window only, never in a store, a log,
  `config.json` or a message, and clears it as soon as it sends a try, whatever comes back, so each
  try asks for it again. It also clears it when another Mac is chosen or the Macs are looked up
  again, so a password typed for one Mac never goes to another, and when Back leaves the form.
  Closing the form drops it. Each Mac gets its own password field, so one shown as text for one Mac
  starts hidden for the next.
- Removing: Remove asks first, naming the device, and the agents and the Steward on it, which keep
  running there with their data but which this Mac can't reach any more. Confirming closes the
  question at once, and the device's Remove shows it
  working until the Mac app answers; meanwhile the other devices' Remove waits, since the Mac app
  removes one at a time. Opening Add a Device or another tab meanwhile doesn't stop it, and a list
  shown before it ends reads the devices once it has. The tab then shows the devices the Mac app has
  left and says the device is removed; with `keyLeft`, it says this Mac's key line may stay on the
  device (it couldn't be reached, or the Mac app's reason), how to recognize the line, and that it
  opens nothing since this Mac deleted the private key. A removal the Mac app refuses says why, and
  the tab reads the devices again and checks each one again, since a removal that failed part way
  can have deleted the key.

### Agents on devices

An agent can run on a paired device instead of this Mac. Only this Mac runs SoloCrew: everything on
the device happens over its key-only SSH login (see Devices), and the agent runs there as it would
here, with the same window, values and plugin patch.

- Scripts: each step is a fixed `/bin/sh` script sent on ssh's standard input. The device's login
  shell only ever runs `/usr/bin/env -i HOME="$HOME" SHELL="$SHELL" USER="$USER" LOGNAME="$LOGNAME"
  /bin/sh -s`, which holds no value; the script's values come first, as `set -- '<value>' …`, each
  in single quotes, so no login shell reads any of them, and the script runs as one block that reads
  nothing from standard input, so no command in it takes the rest. It ends with a line of its own
  saying it ran to its end. ssh's own failure (exit 255), or no answer in 30 seconds (a minute for
  a window change, 10 minutes for a start, 15 for an install), means the device can't be reached;
  installing Homebrew waits 30 minutes, and no answer by then means it may still be running there.
  Tools are looked for on the login shell's PATH, probed as this Mac probes its own, then in
  `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin` (Claude Code's installer's) and
  `~/.solocrew/bin`, which are also last on the agent window's PATH.
- Claude configs: a device offers its SoloCrew folder's own (`~/SoloCrew/harness/claude/steward`,
  listed before it exists), `~/.claude` when it exists, the other folders in
  `~/SoloCrew/harness/claude/`, and those its agents and its Steward use. The check runs there as here and also
  says whether Homebrew and git are there (see The SoloCrew folder's history). Over SSH the device's keychain is locked, so `claude auth login`
  there keeps the sign-in in the config's `.credentials.json` (Anthropic's authentication docs); the
  check gives a command for this Mac's Terminal that opens an SSH session to the device with this
  Mac's key for it and runs `claude auth login` with that config (for `~/.claude`, with
  `CLAUDE_CONFIG_DIR` unset, whatever the account's shell files set). The user signs in with this Mac's
  browser and pastes the code back. Claude Code run on that Mac outside SoloCrew, where the keychain
  is open, moves a config's sign-in into the keychain when it next writes it, where SSH can't read
  it, so the form asks for a config only agents use there. Signing in with a Console API key needs a
  writable keychain and doesn't work there.
- New config on <device>…, in Create an Agent and an agent's edit alike, asks for a name in a dialog:
  1 to 40 ASCII letters, digits, `-` and `_`, not starting with `-`, and not `steward` in any case
  (the SoloCrew folder's own config, offered already), checked as it is typed and again by the macOS
  app before anything runs there. Create closes the dialog at once, and the field says while the
  device makes `~/SoloCrew/harness/claude/<name>`, 0700, with any parent it lacks (0700 too), and
  reads its configs again in the same script; meanwhile the list is held, and Create an Agent and
  Save wait. The form takes that list and chooses the new config, whose check then gives the
  sign-in command (checked again when it was the one chosen already). A folder of that name already there (in any case, on a
  volume that ignores case, as macOS's does by default) is left as it is and chosen instead, and the
  field says so while it is chosen. Nothing is made through a link or a file at `harness/` or
  `harness/claude/` (the SoloCrew folder itself may be a link), which would put the config in someone
  else's folder. A device that can't be reached, a folder on the way that isn't the SoloCrew folder's own,
  and a folder that can't be made (with mkdir's error), are said under the field. The new config, or the
  one there already, then gets its name's instructions and skills (see Configs). A name offered under the
  list (see Creating an agent) is made the same way, without the dialog.
- Installing: Claude Code with Anthropic's native installer (`https://claude.ai/install.sh`,
  downloaded first, then run with bash), and tmux and git with Homebrew (`brew install tmux`,
  `brew install git`), each only after
  the user confirms, run there as its account with umask 022; when one fails, the form says why, with
  the installer's last line. Without Homebrew, the form offers to install Homebrew there, then tmux
  (Apple's Command Line Tools too, which Homebrew's installer installs when they're missing), and
  asks for the password of the device's account in a dialog (see Security). The device's script
  stops before installing anything when the account isn't an administrator there
  (`dseditgroup -o checkmember`), checks the password with `sudo -A -k -v`, asked afresh whatever
  sudo has cached and tried once, so a wrong one fails once: the form says so and, unless it was
  closed or showed another device meanwhile, the dialog asks again (only sudo's
  own count of an incorrect password attempt is a wrong password; any other refusal, before asking
  or after a right password, is a failure with sudo's message), then downloads
  Homebrew's official installer
  (`https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh`) and runs it with bash,
  `NONINTERACTIVE=1` and `SUDO_ASKPASS`, then `brew install tmux` with the brew it finds, and
  `sudo -k`. It doesn't change the account's shell files. When Homebrew is there by then, only
  `brew install tmux` runs. It can take many minutes. It ends
  installed, stopped for a wrong password or an account that isn't
  an administrator, unable to reach the device, failed (the download, the installer or brew, with
  the last lines of their error output, kept in memory there, never in a file), or without an answer
  in 30 minutes, when it may still be running there. An account `dseditgroup` can't look up is a
  failure, with its message, not an account that isn't an administrator. Homebrew's installer and
  every `brew install tmux` or `brew install git` there run under `~/.solocrew/.homebrew-lock` (`lockf -k -t 0`, each step
  on its own: older macOS versions' `lockf` can't lock a descriptor for the whole script), so while
  one is still running (from a try this Mac stopped waiting for, or another Mac's), a new one stops
  and says so. One install runs on a device at a time from this Mac; another asked for meanwhile is
  refused. The window keeps each device's installs outside the form until it reloads: which one
  runs there and how the last one ended, never the password. So closing the form, or choosing
  another device, while one runs loses neither: a form that shows the device while it runs says so,
  also while the device's configs can't be read, and none of its install buttons can be pressed, so
  no password is asked. When one ends, every form showing that device checks the config shown then
  again (one that shows it later checks it as it opens), and while the tool is still missing, or no
  check says otherwise (one failed, or the configs can't be read), every form showing it says why it
  failed, until the next install there starts; while a check is under way or yet to run (the configs
  still being read), it waits for the result, as the check's own results do. A reload of the window
  while the macOS app still installs forgets the install, so its button can be pressed again, and
  the install it asks for is refused as another under way there.
- Folders: the main folder is a folder inside the device's `~/SoloCrew/workspace/` once links are
  resolved there, whose real path a save would accept; the list offers what this Mac's list would
  (hidden folders left out, links not followed but a linked workspace itself, the folders in those
  it looks into, 5,000 at most, the shallowest first). The device
  sends them all and this Mac filters them, keeping them half a minute while a filter is typed;
  making or removing a folder there from this Mac reads them again. A new main folder is made there
  with its parents and taken back as here, by fixed scripts that get paths only as their values:
  making it gets the path and says which of its folders it made, and taking it back gets those
  very folders and removes only them, the deepest first, each while it is still that folder
  inside the workspace and empty, skipping one already gone; one an agent there names stays, even
  spelled in another case. Extra folders are full paths of folders the account can list over
  SSH: macOS keeps Desktop, Documents, Downloads and iCloud from SSH sessions unless Remote
  Login's "Allow full disk access for remote users" is on, and from the login script unless the
  user allows it.
- Starting: a start first makes the device's SoloCrew folder's history unless it is there
  (going on when it can't), then checks the window, tools and sign-in there, downloads bun into
  `~/.solocrew/bin` as this Mac does, installs or turns on the plugin for the main folder (installing
  it again when the copy claude lists for that folder lost its files, as here; a copy installed for
  another folder of its checkout counts, see The SoloCrew folder's history), then reads
  every copy of the plugin in the config's cache, and any other copy claude lists, over SSH, patches
  each here with the same code and writes it back, each only while it is what was read; before the
  window opens, every copy has to carry the patch's address and token parts. It then prepares
  Claude's state file (onboarding done, the main folder trusted; the config's legacy
  `.config.json` where Claude Code still keeps it, picked as here) under Claude Code's own lock,
  writing it only over what it read and
  reading it again after another session's change, three tries at most; writes the agent's state
  folder (`~/.solocrew/data/agents/<agent ID>/`, 0700, with `.env`, `access.json` and, while it
  doesn't ask before each action, `claude-settings.json`, all 0600); and opens the window with the
  same values as here. An agent whose server is `http://` (one on this Mac) isn't saved on a device,
  which can't reach it: the setup's first save is refused, before a bot or channel is made; nor does
  a record that has one start there.
- tmux: agents on a device run in a tmux server of their own, `tmux -L solocrew`, session
  `solocrew`, which gets umask 022 like this Mac's agents. Every change of its windows (a start, a
  stop, the login script) holds `~/.solocrew/.windows-lock` (lockf, 15 seconds at most), so no two
  open a window for one agent. The command that opens the agent's window is an ssh command for this
  Mac's Terminal.
- At login: a start also writes the agent's entry, `~/.solocrew/autostart/<agent ID>` (the claude,
  tool folders and main folder its check of the plugin runs with, the folder where that start trusted
  the main folder for Claude Code, and the window's values, the start's key pairs among them, by name,
  so a start at login exports its keys the same way, and for an agent on LM Studio its model, the step and
  LM Studio's placeholder token, no secret; 0600),
  `~/.solocrew/start-agents.sh`, and the LaunchAgent
  `~/Library/LaunchAgents/tw.hanamizuki.solocrew.agents.plist`, the last only when it changed;
  launchd loads it at the next login, with SessionCreate, so it sees the keychain locked as SSH does.
  For each entry it checks that the agent's state folder's `.env` holds the token as
  `SOLOCREW_BOT_TOKEN` and has no `DISCORD_BOT_TOKEN` line (one an earlier SoloCrew wrote holds
  `DISCORD_BOT_TOKEN`, which an unpatched copy loaded later would read, even once another agent's start
  with the same config has patched the copies; so would one edited to hold both). It checks that
  Claude Code keys the main folder's trust where the start trusted it (the main folder's checkout's
  main checkout, else the folder itself; an entry an older app wrote counts as trusted in the folder
  itself), so an agent whose folder is in a repository since (a product's clone made around it, say)
  never stops at the trust dialog but waits for a start from the app, which trusts it there. And it checks the
  plugin as the start left it: no settings file (the config's `settings.json`, the Mac's managed
  settings, the main folder's own and its checkout's) names `CLAUDE_CODE_PLUGIN_DIRS`,
  `CLAUDE_CODE_PLUGIN_SEED_DIR` or `CLAUDE_CODE_PLUGIN_CACHE_DIR`, and every copy claude lists for the
  main folder now, and every one in the config's cache, where an update puts a new version, has the
  patch's address and token parts, with at least one there. An agent that fails any of these (an
  update, or a change of its config, since, or a copy patched by a SoloCrew before the token part, or
  a `.env` an earlier SoloCrew wrote or one with both names; a config whose settings move the plugin
  cache always does) waits for a start from the app, which patches the copies and writes the `.env`,
  and what it skips goes to `~/.solocrew/autostart.log`. Then, under the window lock, it reads the
  entry again, so a start or stop meanwhile is never undone, and opens the window unless the agent
  has one. Stop takes the agent off the list, and fails when it can't, since the agent would start
  again. So does a save that changes what the agent starts with there (its name, bot, channel, Claude
  config, folders, permission choice, model provider, model, effort or chat mode), before it is saved, so the next
  login doesn't start it with the old values, and puts it back as it was when the save is refused;
  while the device can't be reached, such a save is refused, as it is while a start of the agent is
  under way, until that start ends. The agent's next start puts it back with the new values. macOS lists the LaunchAgent in
  Login Items as `sh`, and agents don't come back at login once it is turned off there; it runs only
  once the device's user is logged in (by hand, or with automatic login, which FileVault doesn't
  allow).
- Status, Start, Stop and Restart go over SSH. While the device can't be reached, or after it was
  removed, the agent's status is Device unreachable, and it can't be renamed or given another bot,
  since it may be running there; nor can it while a start of it is under way. A restart that can't
  reach the device to stop the agent fails instead of starting it, as the old window may run there
  still. When the device didn't answer at all, the status, and a Restart refused for it, say why as
  the Devices tab does (offline, with when Tailscale last saw it, or Tailscale not connected on this
  Mac), never ssh's words; the status asks again every few seconds, so it needs no Check again, and
  a Restart refused that way stops saying so once the next status comes, which says how the device
  is then.
- Waiting: the settings API's calls take turns in one queue, which a device's SSH would hold up for
  seconds or minutes. So a save asks the device before its turn, about the config and folders it
  sends and, when it renames the agent or gives it another bot, about its window (a start asked
  since then has the save made again); an agent's saves go one at a time. A device's folder is made
  or removed outside the queue. A start waits for that agent's saves asked before it, reads its
  record in the queue, after every save asked before it, then runs in that agent's order and its
  device's, apart from the queue; another device's start, or this Mac's, doesn't wait for it.
- Removing the device leaves its agents running there, with their state folders and bot tokens; this
  Mac can't reach them any more.

### Stewards on devices

Besides this Mac's Steward, each paired device can have a Steward of its own: Claude Code in that
device's SoloCrew folder, with a bot and a channel of its own, which keeps running while this Mac is
closed and looks after that device's agents. It runs there as an agent on a device does (see Agents
on devices); the main process and the settings API run it, and the Steward tab lists the Stewards on
devices and adds one (see The Steward tab).

- Records: `config.json` keeps them under `stewards`, apart from the agents: each with the ID the Mac
  app gave it at its first save, its device (a paired device's ID, never `local`), name, Claude config,
  bot application and user IDs, crew, channel, owner, owner name, the server's API address and whether
  it asks before each action. They aren't agents and are never listed with them. A device has one
  Steward at most: reading `config.json` drops a second one for a device, one whose ID another record
  has, and one that doesn't validate.
- Saving: as an agent's, each save sends what the last setup step got and is merged in, so a setup that
  stopped part way resumes; the first, without an ID, needs the device, a name and a Claude config that
  device offers (asked over SSH before the save's turn, as for an agent), and the Mac app gives the
  Steward its ID. A save is refused for a device that isn't paired, for this Mac, for a device that has
  a Steward already and for a config the device doesn't offer; the device can't change afterwards, and
  its first channel is recorded only while that device is paired, as an agent's. The bot rules are an
  agent's: a bot is recorded only with the owner and server, which then can't change, a token only with
  its bot and another bot only with its token, a server on this Mac (`http://`), which the device can't
  reach, is refused, and no two of the agents, this Mac's Steward and the Stewards on devices have one
  bot on one server. It can't be renamed or given another bot while its window there may be open, and a
  save that changes what it starts with (its name, bot, channel, Claude config or permission choice)
  takes it off the device's login list first, or is refused while the device can't be reached, and puts
  it back when the save is refused, as for an agent. Its permission choice can be saved on its own. The
  token is written to `data/agents/<Steward ID>/.env` on this Mac and sent to the device by each start.
- Names: an agent's rules (see Agents): not `steward`, and not the name of an agent, another Steward on
  a device or this Mac's Steward (they are listed together as Stewards), ignoring case and Unicode form.
  Saving this Mac's Steward likewise refuses the name of a Steward on a device, only when the save gives
  it that name.
- Folder: the device's SoloCrew folder, `~/SoloCrew` there, which a start makes when it's missing (0700,
  as the device's other scripts make it); no extra folders. The plugin is turned on for that folder,
  which is trusted, as an agent's main folder is.
- Running: start, stop, restart and status work as for an agent on a device, with the same checks,
  scripts and problems (Device unreachable included), the command that opens its window for this Mac's
  Terminal, and its entry `~/.solocrew/autostart/<Steward ID>`, which brings it back at login. Its
  window, in `tmux -L solocrew`, session `solocrew`, is named after it and marked as an agent's,
  `@solocrew_agent` set to its ID, so the device's scripts treat it as one, and its plugin state folder
  is `~/.solocrew/data/agents/<Steward ID>/` there, written as an agent's. A restart that can't reach
  the device to stop it fails instead of starting it.
- Window values: as this Mac's Steward's, no `--model`, no effort (it keeps what it inherits) and no
  `--add-dir`; but `--append-system-prompt` with fixed English instructions on one line, made by the Mac
  app with the device's name, which reach the window as an agent's chat-mode instructions do: that it is
  the SoloCrew Steward on that Mac, and the app runs on the owner's main Mac; that it looks after
  SoloCrew's agents there, which run in tmux (`env -u TMUX_TMPDIR tmux -L solocrew`, as the attach
  command names it, session `solocrew`, one window each named after the agent, its own among them);
  that `~/.solocrew/start-agents.sh`, run with the clean environment the app's scripts get (`/usr/bin/env
  -i HOME="$HOME" SHELL="$SHELL" USER="$USER" LOGNAME="$LOGNAME" /bin/sh ~/.solocrew/start-agents.sh`, so
  its own window's `CLAUDE_CONFIG_DIR` doesn't change which plugin copies the script checks), opens the
  window of each agent listed in `~/.solocrew/autostart/` that has none, so closing an agent's window and
  running that restarts it, except one whose plugin may no longer be patched or whose `.env` an
  earlier SoloCrew wrote, which waits for a start from the app and is noted in
  `~/.solocrew/autostart.log`; that their plugin state is in
  `~/.solocrew/data/agents/`; and that making bots or channels, adding them to crews and changing who
  can see a forum need the owner's account in the app on the main Mac, so it says those wait until that
  Mac is open.
- Settings API: `saveDeviceSteward` (with only its ID and `skipPermissions` for the permission choice),
  `deviceStewardStatus`, `startDeviceSteward`, `stopDeviceSteward` and `restartDeviceSteward` by the
  Steward's ID, and `setResident`. The state lists the Stewards on devices, each with whether its token
  is saved, and the resident choice. Their saves, starts, stops and restarts take turns as an agent's
  on a device do (see Agents on devices); a start also waits for that device's other starts.
- Resident: `config.json` records which Steward is resident under `resident`: this Mac's (`local`), a
  Steward on a device (its ID), or none, the default. `setResident` takes `local` only while this Mac's
  Steward has its crew, channel and token saved (the window, which alone knows when its new bot is yet to
  join its crew and channel, doesn't offer it then either), a device Steward's ID
  only while that record exists, and null for none. A Steward whose device was removed keeps the mark.
  Nothing runs differently on the resident Steward yet.
- Removing the device leaves its Steward running there, as its agents are; this Mac can't reach it any
  more.

### The Steward tab

The Steward tab shows this Mac's Steward as before: its setup until it is set up, and while its new bot is
yet to join its crew and channel (see Setting up the Steward), then its status (see Running the Steward), which also names its device, This Mac. Below it,
each Steward on a device (see Stewards on devices) has its status as an agent has on the Agents tab: its
name and status (Running, Waiting for you, Starting…, Stopped, Failed to start or Device unreachable),
its crew, its device (a paired device's name, or a device removed since), why it didn't start (an
agent's problems, naming it, with missing tools said as missing on the Mac it runs on rather than this
one; one of this account whose setup didn't finish, and isn't being added right now, says so, and that
adding a Steward on its device again finishes it), why the Mac app refused a
Start, Stop, Restart or permission change, the sign-in command when its config isn't signed in, Start,
Stop and Restart as an agent's, the window's last lines when it isn't running, the command that opens
its window from this Mac's Terminal, the button that opens its channel and, once it is set up, its
"Don't ask before each action" choice, saved as soon as it changes, as an agent's is. Another account's
Steward, or one on another server, shows whose it is instead of its crew and channel. Each Steward's
status is asked for every five seconds, never while a request is pending.

- Resident: every Steward that is set up (its bot token, crew and channel saved, and not one
  whose new bot is yet to join its crew and channel), this Mac's included, has Make resident, except the resident
  one, which says Resident instead; a line under the list says what the mark is for: the resident
  Steward does the jobs only one Steward should do, so they aren't done twice (keeping project forums in
  step with the task files, posting tasks that need the owner to their inbox, passing a decision card's
  pick on to its agent); it belongs on a Mac that stays on, as those jobs stop while its Mac sleeps; one
  Steward is resident at a time; and nothing uses the mark until those jobs arrive. Make resident moves the mark with
  one call (`setResident`), and the tab then shows the state the Mac app answers with; while it runs,
  every Make resident waits, and a refusal is said under the list, also after a visit to another tab
  meanwhile. Nothing is resident until the owner picks one. A Steward no longer set up, or whose device
  was removed, keeps the mark it has and still shows it; this Mac's Steward shows it above its setup.
- Add a Steward on another device, under the list, puts a form in the tab's place, on one page as
  Create an Agent is, with Back above it (held while a try runs); while this account's try runs,
  opening the tab shows the form. Each field says under it what keeps Create from going ahead:
  1. Device: the paired devices that have no Steward, and one whose Steward of this account on this
     server didn't finish its setup, or is the one the last try saved, which a try there continues;
     checked as in Create an Agent, so only one this Mac reaches now can be chosen. This Mac isn't
     offered. With none left, the field says so and points to the Devices tab.
  2. Crew: the crews that pass Create an Agent's permission check (adding the bot with the Steward's
     permissions, making its channel, whose overwrites keeping it private take nothing more, and Manage
     Nicknames, which only an agent's bot uses), with this
     Mac's Steward's crew chosen first when it is one of them. The bot gets no nickname, so unlike
     Create an Agent the user needn't outrank it. A Steward being finished whose channel exists stays
     in that channel's crew, which the field names instead. Every try adds the bot to the crew again,
     so Create needs the crew the setup uses, the channel's included, to pass that check, and the field
     says when it no longer does.
  3. Name: `<device name>-steward`, or the name of the Steward being finished, until the user types
     another: one the Mac app takes (trimmed, at most 80 characters, no control characters and no `#[`)
     and the server accepts for a text channel in the chosen crew, not `steward`, and not the name of an
     agent, another Steward on a device or this Mac's Steward, ignoring case and Unicode form. Once a try
     has made its bot, which is named after it, the name stays.
  4. Username: its bot's username, by Create an Agent's rule (see Creating an agent): until the user
     types in it, the name with each space, `-` and `.` as `_` when that is already a username
     (`mini-steward` gives `mini_steward`), else empty, with a note asking for one; open to change after
     a try has made the bot. The bot has no nickname, so its channel and direct messages show it. A
     failed try keeps whether it was typed, as the name's, for the device it was for: choosing another
     device starts the username afresh, and choosing that one again brings it back. A typed one is also
     kept until the Steward is set up, across a restart and signing out, as an agent's is, so choosing
     the device of this account's unfinished Steward shows the username last typed for its bot until one
     is typed in the field.
  5. Claude config: the device's configs, read and checked there as for an agent on that device (tools,
     sign-in, the Homebrew and tmux installs), with New config on <device>… and the names other Macs
     have, as in Create an Agent; first the config of a
     Steward being finished, else the device's SoloCrew folder's own. Create waits for a check of the
     chosen config that passes, and for a config being made on the chosen device; one still being made
     on a device chosen before doesn't hold it.
  6. "Don't ask before each action", off by default; for a Steward being finished it starts as that
     Steward has it, and choosing another device starts it afresh, as it does the Claude config.

  Create saves the Steward (its device, name, Claude config, owner, owner name, server and permission
  choice), makes a bot application named after it, whose bot the server makes with the username from
  the field, adds the bot to the crew with the Steward's permissions, gives the bot the field's username
  again, as every try does once the bot is in its crew, makes a text channel named after it, the user's
  and the bot's alone with the overwrites this Mac's Steward's channel gets (see Setting up the
  Steward), and starts it. The server refusing the username, as it makes the bot or then, stops the try
  before the channel is made and is said under the field, as in Create an Agent, instead of above
  Create. One set up before the app kept its channel private keeps that channel as it is, seen by the
  whole crew, with the bot's overwrite already, so its owner can make it private in the channel's
  permission settings. As for an agent, each result is saved before the next request, so Try
  again continues where it stopped without a second bot or channel, and a request the server carried out
  whose answer never arrived is made again. A try continues this account's Steward on the chosen device,
  since a device has one: one whose setup didn't finish, or the one the last try saved, so Try again
  after the Mac app refused its start starts it again; a start that failed on the device shows on its
  status, with Start, as for an agent. When a Steward being finished lost its bot token, the setup
  makes it a new bot and stops its window on the old one right before saving it, as for an agent,
  then adds it to the crew and gives it the bot's overwrite on the channel, as this Mac's Steward's.
  Saved before it joins the crew, that bot makes the Steward look set up, so the window keeps which
  Stewards have such a bot in the app's storage, outside any account's, as soon as a try finds the
  token lost, and each counts as unfinished (on its status, which then has neither its permission
  choice, Make resident, Start nor Restart, and in the Device field) until a try has added its bot,
  given it its username and given it that overwrite, also after a try on another device, a restart or
  signing out. This holds for any try once the channel exists: a channel an earlier try made but the
  Mac app couldn't save, which the next try saves first, doesn't make the Steward look set up before
  that try has given the username. A
  server result the Mac app couldn't save stays in the window's memory and is saved first by the next
  try for that Steward; one kept for another Steward is tried once and let go, as starting Create an
  Agent over does, unless saving it would make that Steward look set up with a bot outside its crew. The
  setup is bound to the account and server it started with and keeps running when the dialog closes; the
  Mac app's refusals (a device with a Steward already, a name or a bot another has, a server on this
  Mac) are said above Create, which then reads Try again. Once made, the form shows its status, without
  its permission choice, with the button that opens its channel.

### Claimed agents

Owners often run OpenClaw or Hermes gateways on their Macs already, each started at login by launchd
and serving one or more agents on chat platforms (Discord, Telegram, Slack, …). SoloCrew takes those
agents in where they run: it scans a Mac, this one or a paired device, lists its gateways and their
agents, and records the ones the owner claims. Claiming changes nothing on that Mac: no file is
written there, and no gateway is started, stopped, loaded or reloaded. The main process and the
settings API do this; the Agents tab shows the claimed agents and adds more (see The Agents tab). A
claimed OpenClaw agent whose bot is on this server can then be added to a community of the owner's,
which changes one setting of its gateway, with OpenClaw's own command (below).

- Where a scan runs: on a device, as a fixed script over its key-only SSH login, in the clean
  environment every device script gets, with 30 seconds to answer (see Agents on devices); on this
  Mac, `/bin/sh` reading the same script on its standard input, in a clean environment holding only
  `HOME`, `SHELL`, `USER` and `LOGNAME`, its values as the script's arguments. It only reads: it asks
  `launchctl list <label>` and reads files, and never writes a file, starts, stops, loads or kicks a
  job, or runs `openclaw`, `hermes` or `node`, whose commands write while they read a config and take
  seconds to start. The files are read by one fixed JavaScript for Automation program (`osascript -l
  JavaScript`) that uses Foundation alone, never Apple events, so nothing asks for automation
  permission, and that prints one JSON document with only the fields below. It gets only the plists
  whose label a gateway may have; one whose files it can't make sense of is left out, not the whole
  scan.
- Which gateways: the user LaunchAgents in `~/Library/LaunchAgents` whose file name ends in `.plist`
  (a backup such as `*.plist.bak-…` isn't read) and that are property lists. A Hermes gateway's label
  is `ai.hermes.gateway` or starts with `ai.hermes.gateway-`; an OpenClaw gateway's starts with
  `ai.openclaw.` and one of its program arguments is exactly `gateway` (OpenClaw's node host and its
  other jobs aren't gateways). A folder of agent data that no such job starts isn't listed. One gateway
  per label: when two plists have one label, the one named `<label>.plist` wins, else the first by
  name. Its run state is launchctl's: running with its PID, stopped (launchd knows the job, which has
  no PID), or not loaded (launchd doesn't know it).
- An OpenClaw gateway's environment is its plist's `EnvironmentVariables`, then, when the job runs
  OpenClaw's env wrapper (`/bin/sh`, a path ending in `-env-wrapper.sh`, then its env file, or the
  wrapper and env file alone, as older versions wrote it), the env file's `KEY=value` and
  `export KEY=value` lines, which win, as the wrapper sources the file before it starts the gateway.
  Only `OPENCLAW_STATE_DIR`, `OPENCLAW_CONFIG_PATH`, `OPENCLAW_PROFILE`, `OPENCLAW_WORKSPACE_DIR`,
  `DISCORD_API_URL` and `DISCORD_BOT_TOKEN` (whether it is set, and its value on that Mac only for the
  application ID a token of this server's names and whether another account has that token) are read,
  and a leading `~/` is the home folder. Every env file the scan reads is read as the shell, dotenv and
  python-dotenv read one, Windows line endings too: one pair of quotes around a value comes off, a
  comment after them allowed, and in single quotes `'\''` is a quote, as OpenClaw writes one; outside
  quotes, a `#` after whitespace starts a comment. A `.env` file, which dotenv or python-dotenv reads, may also
  have spaces around the `=`; the env wrapper's file, which the shell sources, may not, as there
  such a line assigns nothing. `--profile <name>` or `--profile=<name>` among its arguments
  sets the profile, over the environment's. Its state folder is `OPENCLAW_STATE_DIR`, else
  `~/.openclaw-<profile>` for a profile other than `default` (in any case), else `~/.openclaw`; its
  config is `OPENCLAW_CONFIG_PATH`, else `openclaw.json` in the state folder. It runs in its plist's
  `WorkingDirectory` (an absolute path), else in `/`, as launchd runs it.
- Its config is read as JSON. One that isn't there, can't be read (macOS keeps Desktop, Documents and
  Downloads from SSH sessions), isn't plain JSON (OpenClaw also reads JSON5) or has `$include`
  anywhere in it (OpenClaw follows one at any depth, so what is read here wouldn't be all of it)
  gives the gateway the problem `config-unreadable`, and none of its agents is listed. The device
  says which as a code, and the macOS app words it. OpenClaw writes the file back as plain JSON
  whenever it saves it.
- Its agents are the entries of `agents.entries` (current OpenClaw), else of `agents.list` (older
  OpenClaw), in their order, each an object (anything else is no agent), even when there are none;
  only a config with neither has one implicit agent `main`. Each agent's ID is its key in `entries`,
  or its `id` in `list`, as OpenClaw normalizes one (trimmed and in lowercase; any other run of
  characters than letters, digits, `_` and `-` made `-`; 64 characters at most; `main` when nothing is
  left), and only the first agent with an ID is listed. Each is named by its `name`, else its ID. The
  gateway's owner, OpenClaw's default agent, is the one entry with `default: true` when exactly one
  has it (as a boolean) and `agents.ownership` isn't `explicit`, else the only entry, else, in a
  config with neither roster, the implicit `main`; several entries without a single one marked, or an
  explicit empty roster, have no owner. An agent's main folder is its own `workspace`; for the owner
  without one, `agents.defaults.workspace`, else `OPENCLAW_WORKSPACE_DIR`, else `workspace` in the
  state folder (OpenClaw's default). Another agent without a workspace of its own has none: OpenClaw
  derives it from rules that depend on the config's history, and a wrong folder is worse than none.
- Its platforms: each of `bindings` whose `agentId` is the agent's, normalized the same way, names a
  channel (`match.channel`, in lowercase) and an account (`match.accountId`; `default` when absent,
  every account of the channel for `*`); an ACP binding (`type: "acp"`), which OpenClaw doesn't
  route by, names none. Account IDs compare as OpenClaw normalizes them, the way it normalizes agent
  IDs but `default` when nothing is left (so case and spaces around one don't count). The account a
  binding names is the channel's account of exactly that ID, else the first whose ID matches once
  normalized, as OpenClaw looks one up, listed as the channel spells it, or by its normalized ID when
  the channel has neither. The owner also has every account of every channel that no unscoped binding
  names, whatever agent the binding is for, even one the roster doesn't have. A binding scoped to a
  peer, a guild, a team or roles (a `match.peer` that isn't null, a `match.guildId` or
  `match.teamId` that isn't empty, or a `match.roles` list that isn't empty) gets its agent only
  some of the account's messages, and the owner the rest, so its account is listed under both. With
  no bindings at all, the owner has every account of every channel. Each channel and account is
  listed once. A channel's accounts are the keys of its `accounts`, and `default` when the channel
  itself has a non-blank `token`, `botToken`, `appToken` or `tokenFile` (OpenClaw counts any value
  but blank text or null, so a secret reference too), or, for `discord`, when
  `DISCORD_BOT_TOKEN` is set (not empty once read) in the environment above, else in the `.env` of the
  folder it runs in, the state folder's `.env` or `env.vars`, the first that sets it, as OpenClaw loads
  them (OpenClaw's Discord setup prefers that variable for a gateway a service manager starts). A
  channel the config doesn't have has no accounts, since OpenClaw's gateway doesn't start one from its
  environment alone, but for a gateway run with `--ambient-channels` (or its deprecated alias
  `--dev-ambient-channels`, which a service install never writes): there
  `DISCORD_BOT_TOKEN` set as above gives Discord its `default` account as though the config had the
  channel (no other channel's variables are read). Each platform says its
  channel, its account, whether it is on (neither the channel nor the account is turned off with
  `enabled: false`; an account a binding names that the channel doesn't have is off) and, for
  Discord, the account's application ID (or the channel's, which the account inherits) when it is 1
  to 20 digits. No token is printed: one that is set shows only as the `default` account it gives and the
  application ID a token of this server's names (see Adding to a community, below).
- Its server is `DISCORD_API_URL` from the environment above, else the `DISCORD_API_URL=` line of
  `.env` in the state folder, else `env.vars.DISCORD_API_URL` in the config, as OpenClaw takes them
  (never from the `.env` of the folder it runs in, which may not move a server in OpenClaw); none means
  Discord itself. Only its scheme (`http` or `https`), host, port and path are printed, trailing
  slashes dropped as OpenClaw drops them, never a user name, password, query or fragment,
  which could hold a secret; an address that doesn't read cleanly as one (a password with a space or a
  slash in it, say) prints none. It applies to every Discord account of the gateway, as OpenClaw has no
  setting per account. A Discord account is on this server when that address names the server the
  window asked about, compared as saving compares servers (one spelling; a trailing slash, or another
  `/v<n>` or none, is the same server); no other platform is. On a paired device a loopback address
  (`localhost`, `127.0.0.0/8` or `::1`) is that device, so it never names this server.
- A Hermes gateway's home is its plist's `HERMES_HOME`, else `~/.hermes/profiles/<name>` for a
  `--profile <name>` anywhere in its program arguments (Hermes's plist puts its whole command line
  in one `osascript -e` argument), else `~/.hermes`. It has one agent, its profile, keyed and named
  after the home's folder, but for the profile Hermes calls `default`, keyed `default` and named
  `hermes`: its gateway has the bare label `ai.hermes.gateway` (whose `HERMES_HOME` Hermes writes with
  symlinks resolved, so a linked `~/.hermes` names another folder), or its home is `~/.hermes`. Its
  main folder depends on where its terminal runs. The home's `config.yaml` is read for `backend`,
  `cwd`, `docker_mount_cwd_to_workspace` and `docker_volumes` right under its top-level `terminal:`
  block (at the block's first indent, the first of each; a key may be quoted, and have spaces before
  its colon, as YAML allows), each value read as an env file's: one pair of quotes off, a `#` after
  whitespace outside them starting a comment, Windows line endings too. Of the home's `.env`, only
  the `TERMINAL_ENV=`, `TERMINAL_CWD=` and `MESSAGING_CWD=` lines are read. The backend (in any
  case) is `terminal.backend`, else `TERMINAL_ENV=`, else `local`. For `local`, the main folder is
  `terminal.cwd`, else `TERMINAL_CWD=`, else `MESSAGING_CWD=`, skipping Hermes's placeholders `.`,
  `auto` and `cwd`; none when none is set (Hermes then works in its home). For `docker`, it is the
  folder on the Mac that the terminal works in, found as Hermes finds it. The cwd is `terminal.cwd`,
  else `TERMINAL_CWD=`, else, when `terminal.docker_mount_cwd_to_workspace` is on (`true`, `yes`,
  `on`, `y` or `1`, in any case, as Hermes reads YAML's true values), `MESSAGING_CWD=`, placeholders
  skipped; a leading `~/` is the home folder, `.` and `..` parts are resolved, empty parts and
  trailing slashes dropped, and a cwd that isn't an absolute path has none. With the mount on,
  Hermes mounts at `/workspace` a cwd it takes for a folder on the Mac, one under `/Users/` or
  `/home/` or an existing folder whose path doesn't start with `/workspace` or `/root`: that folder.
  With the mount off, Hermes drops a cwd under `/Users/` or `/home/`: none. Any other cwd is a path
  in the container, and the main folder is where it is on the Mac: the host side of the
  `terminal.docker_volumes` item holding it, the one with the longest container path, followed by
  the rest of the cwd; none without such an item, or when that item is a named volume (a host side
  that isn't an absolute path), which Docker keeps in its own storage and which hides any bind mount
  around it. An item is `host:container` or `host:container:mode`, its container path absolute, both
  read as the cwd is (a leading `~/` of the host being the home folder); one without a colon, which
  Hermes skips, is none; the list is a block list, its `- ` items at its key's indent (as PyYAML writes
  them) or deeper (as Hermes writes them), each read as a value, and a flow-style list (`[a, b]`)
  reads as none. Any other backend (`ssh`, `modal`, `singularity`, `daytona`, …) works elsewhere:
  none. Its platforms are those in the home's `gateway_state.json`, the status file a running Hermes
  gateway keeps, each with its state (`connected`, `retrying`, …) and its last error's code
  (`token_in_use_elsewhere`, …), both only as codes (a lowercase letter, then lowercase letters,
  digits and `_`, 64 characters at most; any other text is none), never the error's message, where
  Hermes keeps an exception's text, which can quote a token; except `api_server`, `webhook` and
  `msgraph_webhook`, which are local endpoints, not chats, and those a gateway serving several
  profiles lists as another's (`<profile>:<platform>`); without that file they aren't known. Hermes
  talks to Discord itself, so none of them is on this server. The other profiles a gateway serves
  aren't listed yet.
- What a scan returns: the gateways, or that the Mac can't be reached or the script failed, with
  why, as other device calls say. Each gateway has its harness (`openclaw` or `hermes`), label, run
  state and PID, state folder or home, config file (OpenClaw's: the one the scan read), problem and why,
  Discord server (OpenClaw's), and its agents,
  each with its key (OpenClaw's agent ID, Hermes's profile), name, main folder, platforms and, when
  this Mac has claimed it, that record's ID. The macOS app checks everything the device sends before
  using it, and drops what fails: labels and keys by pattern (letters, digits, `.`, `_` and `-`; 200
  and 128 characters at most), paths absolute and without control characters, names, platforms and
  account IDs without control characters and capped (200, 128 and 128 characters), PIDs digits,
  addresses parsed (`http` or `https`, without a user name or password), states and error codes by
  pattern; a config's problem is shown only as the macOS app words one of its codes.
- Records: `config.json` keeps claimed agents under `claimed`, written only while there is one: each
  with an ID the Mac app makes, its device (`local` or a paired device's ID; the record stays when
  that device is removed), harness, gateway (the label), agent (the key), name, main folder (absolute,
  or none), the gateway's state folder or home, and when it was claimed (ISO 8601). No token and no
  platforms: status reads those where it runs. Reading `config.json` drops a record that doesn't
  validate, and one that repeats another's agent (its device, gateway and agent) or ID. Adding it to a
  community saves, as each step has them: `account` (the OpenClaw account), `botId` (that account's
  application ID, its bot's), `ownerId`, `ownerName` and `apiUrl` (whose it is), `guildId` and
  `channelId`, and the Mac app's own `joined` once its device step read the setting back. Each is there
  only once saved, and one that doesn't validate (the account as an OpenClaw account ID SoloCrew takes,
  below; IDs digits; the server's address as a save's) is dropped, the record kept. No token: the bot's
  stays in OpenClaw's own config.
- Claiming: the window names a device and picks, 1 to 50, each only a gateway's label and an agent's
  key. The Mac app scans that Mac again itself and records each pick from that scan, never from
  anything else the window sends. A pick already claimed when the call comes stays as it is, and one
  forgotten while the call scans isn't claimed again. When the Mac can't be scanned, or the scan
  doesn't list a pick (its gateway or agent changed since), the whole call is refused, saying why, and
  nothing is recorded. The scan runs before the call takes its turn in the settings queue, since SSH
  takes seconds; the records are written in it, and a device removed meanwhile is refused. Forgetting
  a claimed agent removes its record and nothing else: a community it was added to keeps its bot and
  channel, and its gateway the setting. A claimed agent may have the name of an agent
  or a Steward: it has no window, state folder or bot of SoloCrew's.
- Settings API: `scanAgents(device, apiUrl)`, `apiUrl` being the server the window is signed in to
  (an address a save would take) or null for none; `claimAgents(device, picks)` and
  `unclaimAgent(id)`, which return the state, whose `claimed` lists the records. A device is `local`
  or a paired device's ID, and a record's ID is one the Mac app made. A scan reads and writes nothing
  here, so it runs outside the settings queue.
- Adding to a community: an OpenClaw agent whose device's latest scan lists, for it, a `discord`
  platform that is on, on this server, has an application ID and routes to it a message in a community
  no binding names (the scan's `newGuilds`, below), with an account ID of 1 to 64 ASCII letters, digits,
  `_` and `-`, the first a letter or digit and the last not `-` (OpenClaw drops a leading or trailing `-`
  when it normalizes one), that isn't `__proto__`, `prototype` or `constructor` (one OpenClaw keeps as it
  is, apart from case, and a bracketed key of its config paths holds) and has no word OpenClaw redacts the
  settings under (`password`, `secret`, or an API, encryption or private key: its read-back could never
  show the owner); with several, the first. Its bot is then
  already a bot of this server, the owner's, so nothing makes another, and its username stays as it is.
  One try at a time, bound to the account and server it starts with, as Create an Agent's is: its first
  save gives the account, the bot, the community and whose it is (once the channel is made, the record's
  account and bot); then, before any request to the server, the device step's check (below); then the server steps Create an Agent takes
  for a text-channel agent (the bot joins the community through the OAuth2 consent call with the
  permissions agents get, a bot already there counting as added, and a text channel named after the
  agent is made there with the bot's member overwrite), each result saved before the next request, so a
  try that stops part way continues without a second channel; then the device step for real, and the
  read-back. A server result the Mac app couldn't save is kept in the window's memory and saved, for its
  own agent, before the next try's first request, while that agent is still claimed (one that isn't any
  more is let go); a save of it that fails stops that try, and the result stays kept for its agent, whose
  page says why. The server lets only a bot application's owner add a
  bot that isn't public. Saves are held as an agent's bot is: each names its owner and server, which
  can't change once recorded; a community is recorded only with the account and bot it is for; once the
  channel is made, its community, account and bot stay; and one that is in its community takes no other
  save. A scan gives a Discord account of an OpenClaw gateway `newGuilds`: whether a community added to
  its own settings reaches this agent. The account has an entry of its own under the channel's
  `accounts` and a bot token (the token below, a secret reference counting, which the scan never
  resolves: OpenClaw never starts an account without one), no other account of the channel that is on
  has its token (OpenClaw runs one account for a bot token and turns the others with it off, the first by
  account ID of those whose token is the config's, else the environment's; neither is offered, as the
  scan doesn't follow that order), no binding of the account with roles but no community, for another
  agent, has no peer or one for every channel or group chat (OpenClaw tries such a binding in every
  community, with that peer in its tier for every chat, else in the account's or every account's, for
  members holding one of its roles, and the scan can't know the owner's roles), and
  OpenClaw's routing sends a message in a community's channel that no binding names to this agent (the
  first binding for every channel or group chat of the account, else the first for the
  account alone, else the first for every account, else the owner), as an account bound to the agent only
  for some communities or chats would answer as another agent there. It also gives it `boundGuilds`: the
  communities whose every channel a binding of the account gives another agent (one naming the
  community, with or without roles, and no peer or one for every channel or group chat; one for a
  channel it names can't name a channel SoloCrew makes), which OpenClaw's routing tries before the
  account's own binding, so there this agent wouldn't answer, or not to everyone; the Mac app keeps
  community IDs only, every one of them. Its application ID is the one the config
  names, which a token of this server's (`<application ID>.<secret>`) has to name too, else none; with
  none named, the token's. The token is the one OpenClaw takes: the account's own `token` key when it has
  one, alone (an empty one is none, and the channel's isn't taken), else the channel's, else, for the
  default account (its ID normalized), `DISCORD_BOT_TOKEN`, a `Bot ` prefix dropped, and only one in plain
  text is read.
- The device step: on the agent's device, as a fixed script over SSH (on this Mac, as a scan runs), with
  five minutes to answer, as OpenClaw's CLI starts node up to three times for each read; the script ends
  itself before the Mac app gives up, and the CLI it waits for with it, as over SSH no signal comes when
  the session drops (it has no terminal). One at a time for each gateway, the record read again once its
  turn comes. Before the check (so before any request to the server) and again before the write, the Mac
  app scans the device itself first, as a scan runs, for the record's server, as the window's scan may be
  out of date: the step goes on only when that scan lists the record's gateway with the config file it
  read and its agent with a `discord` platform of
  the record's account that is on, on this server, with `newGuilds`, `boundGuilds` (which a fresh scan
  always has: without it nothing says the community isn't bound) and the record's bot as its application
  ID (else what it found is `changed`: its bot, its server or the agent a new community reaches changed
  since), and whose `boundGuilds` don't hold the record's community (`bound`); a device
  that scan can't reach, or a scan that fails, stops it at the device or the gateway. Every value comes
  from the record, but for the config file that scan read, never from the window, and reaches the script
  as one of its single-quoted values: the
  gateway's label, the account's path (`channels.discord.accounts["<account>"]`, whose `guilds` the
  script reads), the community's entry in it, `guilds["<community ID>"]`, which it writes, and the
  community's setting, `{"users": ["<owner ID>"],
  "requireMention": true, "channels": {"<channel ID>": {"requireMention": false}, "*":
  {"requireMention": true}}}`, so there only the owner is listened to, and the bot answers every message
  in its own channel and, in the community's other channels (`*`: a community with a channel list
  answers in no other), when mentioned. The command line is the
  gateway's own, read again from its LaunchAgent at that moment, as a scan takes it: the first plist with
  the record's label whose `ProgramArguments` have an argument exactly `gateway`, with arguments before it
  (`<label>.plist` first, then the others by name), refused when it names a `Program`, which launchd runs
  instead, or has after `gateway` an option OpenClaw reads as its own root option (`--profile`,
  `--container`), which the CLI would then miss (`--dev` there is the gateway's own option, a dev config
  at the same path, and goes on); its
  `ProgramArguments` up to that argument (for OpenClaw's env wrapper, `/bin/sh <wrapper> <env file> <node>
  <entry>`, which sources the env file before it runs the rest), run as launchd runs the gateway: with the
  plist's `EnvironmentVariables` (each a portable variable name), in its `WorkingDirectory`, else `/`
  (OpenClaw reads a `.env` in the folder it runs in), and with colours and OpenClaw's notes off. SoloCrew
  never edits `openclaw.json`: OpenClaw's CLI makes the change, writing the file as any `config set`
  does (the whole file rewritten, its comments dropped, its backups rotated) or, in current OpenClaw,
  sending it to the running gateway that owns the state folder, guarded by the config's hash; the gateway
  applies it under its reload policy. First, before the dry run and again before the write, OpenClaw's
  `config file` (the file it reads and writes) has to name the config file the scan read, the same file by
  any path or link to it, else what it found is `elsewhere` and nothing else runs (one that fails stops it
  with what OpenClaw said): the scan picks the file by rules of its own, which don't follow every way
  OpenClaw does. Then, before the dry run, and again in the same script before the write,
  OpenClaw's `config get` reads:
  - `gateway.reload.mode`: only unset (OpenClaw's default, `hybrid`), `hybrid` or `hot` go on, as under
    those OpenClaw applies a change of an account's communities without restarting the gateway; `off`,
    `restart` or a mode it can't read stops there. Current OpenClaw reads an account's allowed
    communities live, without reconnecting; an older one may reload its Discord connection, which drops
    every Discord account of that gateway for a few seconds.
  - The account's communities. OpenClaw takes an account's settings over its channel's with a shallow
    merge, so an account's own `guilds` replaces the ones its gateway's Discord accounts share, and a
    list that isn't empty keeps the account from every community it doesn't name, whatever its group
    policy. The change has to only add this community: it goes on for an account whose own list isn't
    empty, which it is added to, and for one with no list, its own or shared, under a group policy of
    `allowlist` (the account's, else the channel's, else OpenClaw's default), in which it answers in no
    community yet. It stops, saying why, for an account with no settings of its own (a new entry would
    be a new account to OpenClaw, and would reconnect them all), for one whose own list names a community
    by anything but its ID (OpenClaw finds a community's entry by its ID, then by its name's slug, then
    `*`, and merges a name's entry into the ID's, so a new entry for the ID would override those settings
    for this community), for one that takes the shared list, for one with no list under `open` (it
    answers in every community it is in), and under `disabled`.
  - The community's own entry, read only when the account has a list of its own (without one it can't be
    there): the change is written only when there is none, so the step never changes settings it didn't
    write. One that is exactly what the write gives is an earlier try's (`config get` prints an entry as
    it was written, and a community's settings have no defaults): the agent is in its community without
    another write. Any other, even one with another channel's rule, a changed `*`, or another user or
    role, stops it, before any request to the server when the check finds it.
  Then, for the check, `config set --help`, whose usage (every option of `config set`) has to list
  `--expect-current-absent`, else it stops there (`old`), before any request to the server: the write
  needs that option, which OpenClaw refuses in a dry run; then `config set <entry> <setting> --strict-json
  --dry-run`, with a stand-in for a channel the server hasn't made yet, as OpenClaw's validation doesn't
  depend on it. For real, `config set <entry> <setting> --strict-json --expect-current-absent`, which only
  creates: OpenClaw refuses it once the entry is there, so it never replaces settings that appeared after
  the check, and a build without that option would refuse it and change nothing (a quoted bracket key of
  digits stays an object key, in the `guilds` the write makes for an account without one too). Then a read
  of the community's entry, which has to be exactly what the write gives (above), also after a write
  OpenClaw reports failed, which it may have applied. A write OpenClaw says applies only once the gateway
  restarts
  (`Restart the gateway to apply.`) stops there, as SoloCrew doesn't restart gateways; the next try finds
  it written. What OpenClaw printed (its output's last lines, its JSON error's message, else its error
  output's last lines) comes back with the step it stopped at and what it found there: the device out of
  reach, the gateway's LaunchAgent, the reload mode, the account's settings, the dry run, the write, its
  applying, or the read-back. Once the read-back is exactly what the write gives, the Mac app records
  `joined`, while the record is still the one the step was made from; it reads `joined` back only with
  the account, bot, community, channel and owner it took.
- Settings API: also `saveClaim(id, update)`, an update of the fields above but `joined`, each checked as
  an agent's bot fields are, which returns the state; and `joinCrewOnDevice(id, {dryRun})`, which takes
  everything from the record and the Mac app's own scan and says what the step came to (`checked`, `joined`, or `stopped` with its
  step, what it found there, and what OpenClaw or the device said). A save takes its turn in
  the settings queue; the device step runs outside it.
- In the window: the Agents tab lists the claimed agents, each with its gateway's status from a scan
  of its device every 15 seconds while the tab is open, and forgets one with Remove from SoloCrew; Add
  existing agents scans a Mac and claims the agents checked there; Add to a crew adds an OpenClaw
  agent whose bot is on this server to a crew (see The Agents tab).

### Configs

Configs with the same name are one config, on any Mac and for any platform: they share one set of
instructions and one set of skills, while each config folder keeps its own sign-in, conversation history
and caches. The settings API lists every Mac's configs, Claude Code's, Codex's, Grok's and Antigravity's,
and writes the instructions and skills into each config the app manages.

- Platforms: a config is for Claude Code (`claude`), Codex (`codex`), Grok (`grok`) or Antigravity
  (`antigravity`, whose CLI is `agy`), which also names its configs' folder in `harness/`. Codex's,
  Grok's and Antigravity's configs are for agents through OpenAB (see Agents through OpenAB), on this
  Mac the ones the app manages, which build on what the main process keeps for them:
  the table of platforms (`PLATFORMS` and `OTHER_PLATFORMS`, in `SoloCrewPlatforms`), the environment a
  CLI gets for a config folder (`platformEnvironment`), where a CLI is (`findPlatformCli` on this Mac, the
  device scripts' `find_cli` on a device) and a config's check (`checkConfig`). One row per platform:

  | | Claude Code | Codex | Grok | Antigravity |
  |---|---|---|---|---|
  | Managed config | `harness/claude/<name>/` | `harness/codex/<name>/` | `harness/grok/<name>/` | `harness/antigravity/<name>/` |
  | Its CLI's environment | `CLAUDE_CONFIG_DIR=<folder>` (none for `~/.claude`) | `CODEX_HOME=<folder>`, which must be there | `GROK_HOME=<folder>` | `HOME=<folder>`, `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true`, `AGY_CLI_DISABLE_AUTO_UPDATE=true` |
  | Instructions file | `CLAUDE.md` | `AGENTS.md` | `AGENTS.md` | `.gemini/AGENTS.md` |
  | Skills folder | `skills/` | `skills/` | `skills/` | `.gemini/config/skills/` |
  | The platform's own folder | `~/.claude` | `~/.codex` | `~/.grok` | `~/.gemini` |
  | Where else its CLI is | | | `~/.grok/bin` | `~/.local/bin` |
  | Signed in? | `claude auth status` (`check`) | `codex login status`: exit 0 yes, exit 1 with `Not logged in` no | `grok models`, exit 0 either way: `You are not authenticated.` no, `You are logged in with …` yes | `agy login --status`, from agy 1.5.28 on (`agy --version`): exit 0 yes, exit 1 with `Error: not signed in` no |
  | Signing in | `claude auth login` | `codex login`; on a device `codex login --device-auth` | `grok login --device-auth` | `agy login --no-browser` |

  Codex reads `AGENTS.override.md` in its folder instead of `AGENTS.md` when there is one (the app leaves
  it as it is), and skills from `skills/` and the account's `~/.agents/skills`; it keeps its sign-in in the
  folder's `auth.json`. Grok reads its folder's `AGENTS.md` and `skills/`, and keeps its sign-in in
  `auth.json` there; one signed in by other means (`XAI_API_KEY`, a deployment key) isn't the folder's
  sign-in, and its check is `unknown`. agy has no variable for its folder: with `HOME` set to a folder it
  uses `.gemini/` in it, and for its own `~/.gemini` it runs with the account's home. Every agy the app
  runs, checks included, has both variables: without the first, an agy with another `HOME` reads the Mac's
  keychain sign-in, which the Antigravity app and its IDE share, and can clear it; with it, a sign-in is
  kept in the folder alone and the keychain is left as it is, so a sign-in `~/.gemini` has only in the
  keychain doesn't count there. Without the second, agy updates itself. Each CLI is run by its absolute
  path, found on the account's login shell's PATH, then in Homebrew's folders and `~/.local/bin` (on a
  device also `~/.solocrew/bin`), which make the PATH it runs with, then in its own folders. On this Mac
  it runs with what names the account (`HOME`, `SHELL`, `USER`, `LOGNAME`), that PATH and the folder's
  variables, nothing of the app's own (an API key, `NODE_OPTIONS`); on a device, with the SSH session's
  environment, that PATH and the folder's variables.
- Grok's compatibility: whatever `GROK_HOME` is, Grok also reads the account's Claude Code and Cursor
  files by default (`~/.claude`'s skills, rules and instructions, MCP servers in `~/.claude.json`, hooks
  in `~/.claude/settings.json`, and `~/.cursor`'s). When the app makes a Grok config, or New config finds
  one there that the app manages, it writes `config.toml` in it (0644, whatever the app's umask) unless
  something is there by that name: every cell of Grok's `[compat.claude]` and `[compat.cursor]` (`skills`,
  `rules`, `agents`, `mcps`, `hooks` and `sessions`) set to `false`. It is written whole beside it and
  linked in place, so it is there only complete; it never goes over a file or through a link there, nor
  into a config folder that is itself a link; a `config.toml` already there is left as it is, and Grok
  adds sections of its own to it later. With them
  off, Grok 1.0.46 still reads the account's `~/.agents/skills` (as Codex does), the Claude Code plugins
  in `~/.claude/plugins/`, with their skills and agents, and the skills nested in `~/.claude/skills/synced/`:
  no cell turns those off, and they are the account's, not the app's to change.
- Sources, in the SoloCrew folder, which its git sync brings to every Mac: `configs/INSTRUCTIONS.md`, the
  shared part, for every config name; `configs/<name>/INSTRUCTIONS.md`, that name's own part; and
  `configs/<name>/skills/<skill>/`, each a skill (a folder with a `SKILL.md`). They are named
  `INSTRUCTIONS.md`, not `CLAUDE.md` or `AGENTS.md`, which harnesses load from folders they read. Names
  compare ignoring case, as macOS's default volume does: `configs/Builder/` serves `builder`, and a start
  given `harness/claude/steward` applies the config folder `Steward`. On a case-sensitive volume, where a
  folder is found only as it is spelled, a config folder and its folder in `configs/` must be spelled
  alike. A skill named `synced` (in any case) or starting with `anthropic-skills`, names Claude Code keeps
  for itself in a config's `skills/`, or a hidden one, is never linked, on any platform.
- Managed configs: a config whose folder is `<SoloCrew folder>/harness/<platform>/<name>` on this Mac, or
  `~/SoloCrew/harness/<platform>/<name>` on a paired device, with a name of 1 to 40 ASCII letters, digits,
  `-` and `_`, not starting with `-` (Claude's `steward`, the SoloCrew folder's own, among them; New
  config makes no `steward` for another platform, while a folder of that name made by hand there is
  managed like any other), whose folder isn't there yet or is, links resolved, that very folder of the
  SoloCrew folder. A link anywhere on the way to it (the config folder, `harness/` or
  `harness/<platform>/`) leads to someone's own files (`~/.claude`, `~/.codex`, another workspace), so such
  a config is listed but never written. The app writes into a managed config that is there its platform's
  instructions file and a link in its skills folder for each skill; it doesn't make a config to write into
  one, only the folders on the way inside it (Antigravity's `.gemini/` and `.gemini/config/`), each alone
  and only while nothing but a folder is there. A link or a file on the way inside it (`.gemini` a link to
  the account's `~/.gemini`, say) leads to someone else's files too: its instructions file there is never
  read, written or put aside, and is listed as `edited`, and its skills as `conflict`. Every other config
  (the platforms' own folders, a folder the user picked elsewhere) is listed with its path and who uses it,
  and the app never writes into it.
- The instructions file (`CLAUDE.md`, `AGENTS.md` or `.gemini/AGENTS.md`): a header line, then the shared
  part, a blank line and the own part, each without trailing whitespace and a blank one left out; with
  both blank there is no file. The header is an HTML comment, which Claude Code leaves out of what it
  reads, saying SoloCrew wrote the file from those two files in the SoloCrew folder, that changes belong
  there (or on the config's page in SoloCrew settings), and the SHA-256 of everything after it. The app
  never writes over what someone else wrote. A missing or blank file, or one with the header whose hash is
  that of the rest, is written (or, with nothing to write, a file the app wrote is removed and a blank one
  left). One without the header, while the name has no own part on this Mac yet (no
  `configs/<name>/INSTRUCTIONS.md`, not even an empty one), is adopted when its text is one the settings
  window could save as a part (UTF-8, without NUL, 256 KB at most): that text becomes the own part, saved
  on this Mac as the window saves one, only while the name still has none, and the file is written from
  it. On one Mac, a name's configs are applied Claude's first, then Codex's, Grok's and Antigravity's, so
  the first such file there is the one adopted, and one of another platform is then left as `edited`. Macs
  applied together (after the shared part is saved, say) each apply on their own, so between two Macs with
  such a file for one name, the one whose file is saved first as the own part wins, whatever its
  platform; the other's is left as `edited`. Any other (no header
  while there is an own part, or with a text no part could hold; a text changed since the app wrote it; a
  link or folder at its name; a file the app can't read) is left as it is and listed as `edited`, until the
  user asks for SoloCrew's (`replaceEdited`), which replaces such files of one platform's configs alone:
  Claude Code's `CLAUDE.md`, unless `applyConfig` names another platform; the other platforms' stay as they
  are. Each is then renamed `<file>.edited-<YYYYMMDD-HHMMSS>` (this Mac's time) beside it, a link as the
  link itself, and the file is written. Each write goes to a
  temporary file beside the file and is moved over it, keeps the file's mode (0644 for a new one), never
  goes through a link at the file's name, and happens only while the file is what was read. Claude Code
  reads the file when a session starts, so a running agent gets a change at its next start, and a line in
  the instructions that imports another file (`@path`) names it from the config folder, where the file is
  written.
- Skills: each skill whose source is on that Mac gets `<skills folder>/<skill>`, a relative link back to
  `configs/<name>/skills/<skill>` in the SoloCrew folder, right on every Mac:
  `../../../../configs/<name>/skills/<skill>` from `skills/`, `../../../../../../configs/<name>/skills/<skill>`
  from Antigravity's `.gemini/config/skills/`. The sources sync with the SoloCrew folder, and so do a Claude
  config's links, which the folder's history tracks; Codex's, Grok's and Antigravity's config folders aren't
  in it, so each Mac's apply makes their links again. A link is made when nothing is at that name (a name in another
  case counting, as the volume compares them), and left as it is when it is that link. Anything else there
  (a folder, a file, another link) is left and listed as `conflict`. The app removes only its own links,
  with exactly that target, whose source is gone on that Mac, never one at a name Claude Code keeps for
  itself, whatever it leads to; it removes them before it makes any, so a name one frees is free in the
  same apply, and a skill whose source is renamed only in case is linked again at once. Nothing else in
  the skills folder is touched, `skills/synced/` (the skills Claude Code syncs from a claude.ai account)
  and skills an agent wrote there included. It makes no link while the skills folder, or a folder on the
  way to it in the config, is itself a link (to a folder other configs share, say) or a file; its skills
  are listed as `conflict` then. The skills folder and each folder on the way to it are made when they
  aren't there and checked again right before a link is made or removed in them, so one made a link since
  it was read stops that config's changes there. On a device the links lead to its own `~/SoloCrew/configs/`, which comes
  with the SoloCrew folder's git sync: a source there counts when it is there by the config's own name,
  `configs/<name>/skills/<skill>/`, as its link will reach it (`configs/Builder/` serves `builder` only on
  a volume that ignores case), and a skill whose source isn't there yet isn't linked and is listed as
  `not-here`. Nothing is copied over SSH.
- When the app applies: after the shared part is saved, to every managed config on this Mac and on every
  paired device that answers; after an own part is saved, to the configs of that name, every platform's;
  to the config New config makes or finds, on this Mac or a device, that one alone (by its path as the disk
  spells it: on a volume where case counts, `Writer` and `writer` are two configs); before every start of
  this Mac's Steward, an agent or a Steward on a device whose config is managed, to that config alone (the
  managed config folder whose path is the start's, ignoring case), right before Claude's state file is
  prepared, where what it leaves undone (`edited`, a skill in the way, a write that failed) is only logged
  and the start goes on with what the config has; and when the window asks (`applyConfig`). A device's
  own start at login (its LaunchAgent) runs without the app, so the agents it starts use what their
  configs had from the last apply. On this Mac the app reads and writes the files itself, one apply or
  save at a time, and right before a config's changes checks that its folder is still a folder and not a
  link (one made a link since it was read stops them, so nothing goes where it leads); a config whose read
  or write fails doesn't stop the others, and that Mac's outcome is then `failed`, with the first reason,
  naming its config (a Codex, Grok or Antigravity one as
  `<platform>/<name>`), and the configs that were applied. On a device the same code decides here: one
  fixed script reads what is there (each instructions file with its `cksum`, taken before its text, each
  entry in its skills folder with its link target, and the skills in `~/SoloCrew/configs/<name>/skills/`),
  and a second fixed script makes the changes: before a config's, its folder is checked again to be, links
  resolved, that very folder of the SoloCrew folder, as the first script read it (one made a link since
  stops the script before anything goes where it leads); then each change only while what it changes is
  what was read (a file by its `cksum`, checked again right before SoloCrew's text, written beside it, is
  moved over it; a link by
  its target; a folder something goes into, the skills folder included, or one on the way to it, made,
  then checked to be a folder and not a link), with paths and texts
  only as its values (texts in base64), then reads them again for the answer; a change skipped because
  something else wrote first is decided again from that answer, three times at most. Each device answers
  on its own; one that doesn't is `unreachable` and the others still apply.
- Checking: a Codex, Grok or Antigravity config is checked with `checkConfig(platform, path, device)`
  (Claude's keep `check`): where its CLI is (`cli`, null when it isn't there, with the problem
  `missing-cli`), its `version`, whether the config is signed in (`signedIn`, null when that isn't known:
  `too-old` for an agy before 1.5.28, which is then not asked, `unknown` for an answer that isn't one of
  the table's) and `loginCommand`, for this Mac's Terminal: the platform's sign-in under `/usr/bin/env`
  with the PATH the CLI was found with and the folder's environment; for a device, ssh to it with a
  terminal, as for a Claude config there, running that there (Codex is a node script, and ssh's command
  doesn't read the account's login files). Codex signs in on a device with a device code, which the
  account has to allow first in ChatGPT's security settings: the window says so. Grok's sign-in shows a
  link and a code to open in this Mac's browser, agy's a link whose page gives a code to paste back. A
  folder that isn't there isn't asked about (the CLI would make it, or fail): it isn't signed in. Each CLI
  is asked `--version`, then the table's command, with nothing on its standard input, 30 seconds at most
  each on this Mac; on a device one fixed script does it all, a minute at most, and only for a config the
  device offers for that platform (a folder of `~/SoloCrew/harness/<platform>/`, or the platform's own
  folder). A version is read only from a `--version` that exits 0, so a CLI that fails to start reports
  none, and an agy whose version isn't read isn't asked its status. On this Mac only a config `configs`
  lists is checked. Asking writes what the CLI keeps in its folder (Codex a `tmp/`, Grok its caches and
  sections of `config.toml`); what a CLI prints is never logged or passed on, only what it comes to.
- Settings API:
  - `configs(device)`, for `local` or a paired device's ID: `listed`, with each config that Mac offers:
    its Claude configs, then for Codex, Grok and Antigravity in turn the platform's own folder when it is
    there, then the folders in `harness/<platform>/` (hidden ones, and one whose name has a control
    character, left out). Each with its `path`, `platform`, `name` while the app manages it, `exists`,
    `instructions`: `current`, `stale` (the app would write something else now), `edited` or `none` (no
    file and nothing to write), `skills`, each `linked`, `missing`, `not-here` or `conflict`, and `usedBy`:
    this Mac's Steward, the agents and the Stewards on devices recorded with that device and config, each
    with its kind, ID and name: on a Claude config the Steward, the Claude Code agents and the Stewards on
    devices, on another platform's config the agents through OpenAB of that platform, so a folder two
    platforms list has each of its users under its own platform only. Or `unreachable` or `failed`, with
    ssh's or the script's last line. Sign-in isn't in it: the window asks `check` per Claude config, as the
    forms do, and `checkConfig` per other one, which an agent's form calls and the Configs tab doesn't yet.
  - `configNames()`: every name the app knows (the managed configs on this Mac, every platform's, so not
    a link in `harness/<platform>/` that leads elsewhere, the folders in `configs/` and the names recorded
    for the Steward, agents and Stewards on devices), once
    each ignoring case, each `shared` when `configs/<name>/` has an own part that isn't empty, or a skill.
  - `configInstructions(name)`, or with null the shared part: its text and `revision`, the SHA-256 of the
    bytes read (null while the file is missing). `saveConfigInstructions({name, text, revision, workspace})`
    names the SoloCrew folder the text was edited for, and one for any other than the folder set now is
    refused with an error before any file is touched: the folder changes before the window's state follows,
    and a draft for the one before shares a revision with the new one when neither has the file. A save is
    also refused (`changed`, with the text and revision there now) when the file isn't at that revision any
    more (an agent, or another Mac's sync, changed it); else the text is written as an instructions file
    is, with `configs/` and `configs/<name>/` made 0755 as needed, and then applied as above; it answers
    with the new revision and what each Mac's apply came to. An empty text removes the shared part's file
    (with none there when read, one a sync made since stays), and leaves a name's own part an empty file:
    no own part on purpose, so an instructions file written by hand in one of its configs, which then
    stays as `edited`, isn't adopted again. A name is checked before any file is touched.
  - `applyConfig(name, {device, replaceEdited, platform})`: that name's managed configs on that Mac, every
    platform's, or on every Mac without a device, each Mac's outcome with its configs as listed afterwards.
    `replaceEdited` puts aside and replaces the `edited` instructions files of `platform`'s configs alone,
    Claude Code's `CLAUDE.md` without one (as the Configs tab asks about it); every platform's configs are
    applied either way. A `platform` not in the table is refused before anything runs.
  - `newDeviceConfig('local', name, platform)` makes `<SoloCrew folder>/harness/<platform>/<name>` (0700,
    with any parent it lacks; `claude` without a platform) unless a folder of that name is there, spelled
    so or else in any case, as a device's New config does (see Agents on devices), gives a Grok one its
    `config.toml` unless something is there by that name, and applies it; its `configs` are the ones this
    Mac offers for that platform. A name `steward`, in any case, or a platform not in the table is refused
    before anything is made, and a link or a file at `harness/` or `harness/<platform>/` makes it
    `failed`, naming `harness/<platform>/`.
  - `checkConfig(platform, path, device)`: see Checking. It is refused for Claude, a platform not in the
    table, or a path this Mac (or the device, whose script says so) doesn't offer for it, before any CLI
    runs.
- Records: nothing new in `config.json`. The sources are files in the SoloCrew folder, and which configs
  there are is read from the disk on this Mac and over SSH on a device.

### The Configs tab

The Configs tab, after the Agents tab, lists every Mac's configs through the settings API (see Configs): This
Mac first, then each paired device, in the Devices tab's order. Each Mac is asked for its configs on its own
when the tab opens, so a slow device holds up only its row, which says Checking… meanwhile; one that can't be
read says why (a device out of reach, or the Mac app's reason), with Check again. A Mac's configs show by
platform (Claude, or the ID of a platform the tab doesn't know yet), each by its name, or its path when
SoloCrew doesn't manage it, with its sign-in from `check`: ✓ signed in, ✗ not signed in, … while checking,
and ? when the tab can't tell (the check failed, Claude Code isn't installed there, or the config is another
platform's, which `check` doesn't cover); a line under the list says what the marks mean. A Mac's Claude
configs are checked one at a time once its configs are read, as this Mac's checks take turns with saves and
starts in the Mac app's queue and each of a device's opens an SSH session; reading a Mac again marks each of
them … until its new check answers, and an answer from before is dropped. A Mac read again keeps showing its
earlier configs meanwhile, with its Check again busy. Choosing a config opens its page in the tab's place, with
Back.

- Shared instructions, at the top: Edit opens the shared part's editor, a page of its own.
- New config, under the list, opens a page with Back: the Mac (This Mac, then each paired device this Mac
  reaches now, checked as in Create an Agent), the platform (Claude, the only one for now), and the name: one
  of the names the app knows (`configNames`) that the chosen Mac doesn't have for that platform, ignoring case
  and never `steward`, each saying which Macs the tab found it on ("same instructions and skills as on
  Studio"), or a new one, typed, with the config-name rule said under the field as it is typed, and not one that
  Mac has already. The field waits for that Mac's configs. Create makes it (`newDeviceConfig`); once it is
  made, or found there already, that Mac's configs are read again and the config's page opens, the one the list
  opens for that folder (a folder there already may be one SoloCrew doesn't manage, a link elsewhere, say),
  without waiting for the checks, the new config checked first, so its sign-in command follows; a device out of
  reach, or a folder that couldn't be made, is said above Create, which then reads Try again. A config made on
  This Mac also reads the window's state again, so the other tabs list it. One still being made when its page
  goes away (another tab, settings closed), and one a form's config choice is making (New config on <Mac>…, or a
  name other Macs have), has its Mac read again, the new config checked first, by the Configs tab open when it is
  made.
- A managed config's page: its name and platform, then each Mac that has a config of that name, each config
  with its sign-in, Sign in (when it isn't signed in, its command shows at once) or Sign in again, which shows
  the command from `check` with a copy button, and Check again, which reads that Mac's configs again and checks
  them. One listed before its folder is there (`harness/claude/steward` before its sign-in, say) says that
  signing it in makes it, and nothing else: no apply reaches it yet. A Mac whose `CLAUDE.md` is `stale` says
  so, and one with a skill not linked yet says that, each with Apply; one whose `CLAUDE.md` is `edited` says it
  was changed outside SoloCrew and left as it is, with Use SoloCrew's, which asks first (the file is kept beside
  the new one as `CLAUDE.md.edited-<date and time>`) and then applies with `replaceEdited`; an apply that doesn't
  apply says why. While the name has no own part, an apply makes one of a `CLAUDE.md` written by hand (it adopts
  it), so the page's editor reads that part again afterwards, unless text is typed there or a save runs, and the
  other Macs with that name are read again either way, as their configs are stale against a part it made. While
  one Mac applies, the other Macs' buttons wait. A Mac whose configs are still being read, or couldn't be, says so. Then:
  - Instructions: the shared part, read-only, its first lines with Show all and Edit shared, and this name's own
    part in a text field with Save.
  - Skills: each skill with its state on each Mac whose config is there (linked; arriving when the SoloCrew
    folder syncs there; that Mac has its own skill by that name, or a skills folder that is a link or a file,
    which SoloCrew left; not linked yet, which Apply does), or, with none, that skills go in
    `configs/<name>/skills/` in the SoloCrew folder, where the Steward can make them.
  - Connectors (see Connectors), under Skills, once a Claude config of that name is there on a Mac (without one,
    nothing could show what an add saved): for each Mac's Claude config of that name that is there (one
    listed before its folder is gets them at its first apply), the servers Claude Code reaches there, from
    `connectors`, each Mac read on its own when the page lists it (again when it lists it after it didn't, its Mac
    back in reach), Checking… until it answers, or why it couldn't
    be read, with Check again, which a Mac read again keeps busy while its earlier servers stay shown. Each
    server shows its name (a plugin's server without `plugin:<plugin>:`, a claude.ai connector's own), where it
    comes from (SoloCrew, Yours, Plugin <name>, claude.ai), its host (an `https` server's host alone, a local
    one's with `http://`, a program's command's file name) and what Claude Code says of it: Connected, Needs
    sign-in, Failed with its reason, Not checked (checked when an agent starts with that config: a program, in a
    folder Claude Code doesn't trust), Pending approval. A list entry not written there yet, or written as the
    list had it before, says so with Apply, as does SoloCrew's server the list no longer has (Apply removes it),
    while the list has no problem (one it can't read, or that skips an entry, may keep a server). Servers and
    entries are joined by Claude Code's names, exactly (`FIGMA` and `figma` are two servers there); an entry
    whose name a server of the user's own has there has a line of its own, which says SoloCrew left that
    server as it is, and so does one written there that Claude Code doesn't list, for its Remove. What of the list was skipped, or that it can't be read, is said once. The page never shows
    a server's or an entry's whole address, a header or a variable's value. Then, on each server's line:
    - Sign in, for one that needs it, whatever its source, starts Claude Code's sign-in (`startConnectorLogin`)
      and opens its address in the browser (`openConnectorLogin`: the page never shows or opens it itself), then
      says to finish signing in there, with Cancel (one that had signed in by then reads that config's
      connectors again), and asks `connectorLoginStatus` every two seconds: signed in
      reads that config's connectors again and says so; failed says why, and taking too long says that, each with
      Try again. For a device whose redirect this Mac couldn't listen for (`needsPaste`), the page also asks for
      the address the browser goes to after authorizing (`http://localhost:<port>/callback…`, whose page may not
      load), in a field that keeps it out of the page's DOM attributes (`sensitive`, as a password field does), and sends it (`pasteConnectorLogin`), saying why one isn't taken. One
      sign-in at a time per config and Mac: one cancelled before it answered is cancelled once it does, and holds
      the config's Sign in until then. Leaving the page (Back, Edit shared, another tab, settings closed) cancels a
      sign-in still under way.
    - Let SoloCrew manage, for a server of the user's own, adopts it (`adoptConnector`); a refusal says why, and
      every config is read again either way, as a refused adoption may have its entry on the list already.
    - Remove, for SoloCrew's (a list entry), asks first, naming it and saying it goes from every config of that
      name on every Mac, one that can't be reached now losing it when SoloCrew next starts an agent that uses it
      there, then takes it off the list (`removeConnector`).
    A change of the list runs one at a time and says what it came to: why it was refused, or each Mac whose apply
    didn't apply, out of reach or failed; once saved, its applies update the tab's configs as the page's other
    applies do, and every config is read again. Each of the page's other applies (Apply and Use SoloCrew's, and its
    instructions' Save, Apply again and Use SoloCrew's) reads the connectors of the Macs it ran on again once it
    ends, as an apply writes them too, and drops what an add's apply had said of those Macs; a change of the list
    that ends reads the configs the page lists then, a Mac listed meanwhile too. What the list holds and its
    problems come from the readings of the configs the page lists now. Add a connector, under the Macs, waits
    for the paired devices to be known, each Mac's configs to be listed and each config's first reading (an add
    is checked against the list as read and the addresses its configs reach as last read),
    then puts a page in the section's place, with Back: From the list, the catalog by category (coding,
    monitoring, docs and tasks, design, sales and support, mail and meetings), each with its name and line, one on
    the list already not offered; Datadog's and Intercom's site picked from theirs (by name and domain), GitLab's
    host typed, empty for GitLab.com; or Custom, one field taking a server's address, a JSON entry or a `claude
    mcp add` line, which the Mac app reads as typing rests (`previewConnector`), saying what it understood (its
    name, transport and host or command, and the keys it needs) or why it wouldn't add it, under the field, and
    Add takes only what it understood. Add (`addConnector`) says a refusal under the field, and once saved
    returns to the list, which reads every config again.
- An unmanaged config's page (`~/.claude`, a folder added from elsewhere): its path, its Mac, its sign-in and
  who uses it, and a line saying SoloCrew doesn't change files in that folder: only the configs in the SoloCrew
  folder's `harness/` share instructions, skills and connectors. While its Mac's configs are first read, or when
  they couldn't be, the page says so (with Check again) in place of its sign-in and users. Once its folder is
  there, a Claude config's Connectors are listed as on a managed config's page, read-only: no sign-in, change
  or Add.
- Editing a part, the shared one or a name's own: Save, once the text differs, sends it with the revision the
  editor opened with; a text the Mac app wouldn't save (over 256 KB, or with a NUL) is said under the field.
  When the file changed since (an agent, or another Mac's sync), the page says so and shows what it holds now
  under the user's text, with Use theirs (which loads it) and Keep mine (which saves again over that revision).
  Once saved, the page says so and what each Mac's apply came to, This Mac first: written (not said of a Mac
  where each config of that name was left, below); out of reach, with the reason, saying each config there gets
  the change when SoloCrew next starts an agent that uses it (a start applies only its agent's config, and the
  Mac's own start at login none), with Apply again;
  failed, with the reason and Apply again; and each config whose
  `CLAUDE.md` was changed outside SoloCrew, naming its Mac, with Use SoloCrew's, as above. A Mac without a config
  of that name isn't listed. The shared part's Apply again reads that Mac's configs again and applies each name
  there. An Apply again's answer takes that Mac's place in the results, so a config gone since isn't offered
  any more, and once it ends that Mac's configs are read again for the tab, as some may have come or gone; the
  shared part's Use SoloCrew's replaces one name's file alone, so that Mac's outcome stays as the save or its Apply
  again left it, and one that fails is said under that name's line, until a try of it applies or Apply again
  answers for that Mac; once one applies, that name's configs in the results are the ones it returned, so a
  config removed since isn't offered any more. One try at a time, and no save while one runs. An apply's answer updates the configs the
  tab lists; a Mac being read meanwhile is read again, and so is one that couldn't be read and has just applied,
  as it is back in reach, and one whose apply answered a config the tab hasn't listed there, made since it was
  read. An apply that ends after its page went away (another tab, settings closed) has its Mac
  read again by the Configs tab open then, as a config being made does. Back
  from a page whose text isn't saved asks first; Edit shared, switching tabs or closing settings keeps that text,
  with the revision it was edited from, for the page's next opening, until the app reloads, as it keeps a save
  under way, which Back and the field wait for; a tab opened again meanwhile reads each Mac that save reached
  again once it ends, as what it answers for a Mac can be older than what that tab read since. Text is kept for
  this Mac's SoloCrew folder, whose files a save writes (the Mac app refuses a save for another), so another
  folder chosen since starts from its own; the editors and the shared part's preview wait for the window's
  state, which names that folder, while the list doesn't. It is kept for a name as spelled, too, as a
  case-sensitive volume finds `configs/<name>/` only so. A part's preview and its editor read it once between them. A page that opens with
  neither reads its part afresh; what a save that ended meanwhile came to shows on the configs' pages, as each
  Mac's `CLAUDE.md` state.

### Keys

Some things an agent uses authenticate with an API key the user types: a connector's `Authorization`
header, a model provider's key. A key is typed once, in the app (never in a chat, never by an agent), kept
only in SoloCrew's state folder on the Macs that use it, and handed to an agent as an environment variable
when it starts. A vendor can issue a key again: when every Mac is lost, the user types it again.

- The store: `data/keys/<KEY>` in `SOLOCREW_HOME` on this Mac, `~/.solocrew/data/keys/<KEY>` on a paired
  device, the folder 0700 and each file 0600, holding the value's bytes as typed, no newline added. A key's
  name is 1 to 64 capital letters, digits and `_`, starting with a letter; its value is 1 to 8,192 bytes of
  UTF-8, without a NUL or a line break. This Mac keeps every key the user typed: it is where the app runs and
  where keys are copied from (it already holds every device's SSH key, so this adds no reach). A paired Mac
  gets the keys its starts need. On this Mac a key is written to a temporary file beside its own and moved
  over it; on a device a fixed script does the same (`mktemp` in the keys folder, then `mv`), with the value
  as one of its values, in base64, so it is never printed and never in a program's arguments. A folder by
  the key's name there fails that write, as it fails the device's other writes, rather than `mv` moving the
  key into it; the other keys sent with it are still written, and the script then fails, saying by name each
  key it couldn't write.
- Settings API: `keys()`, the names of the keys this Mac holds, never a value. `setKey(key, value)` is
  refused for a name or value the app doesn't take, before anything is written, by an error that never
  repeats the value; it writes the key on this Mac, then sends it to every paired Mac that answers and holds
  that key already, so a replaced key reaches the Macs that use it and no other, and answers each Mac's
  outcome, this Mac's first: `set`, `missing` (that Mac doesn't hold the key, so nothing was sent there; a
  start there that needs it copies it), `unreachable` or `failed`. When this Mac can't write the value, the
  call fails and no other Mac gets it, since they copy this Mac's. The window clears the value from its
  state as soon as it makes the call, whatever comes back. `removeKey(key)` removes the key from this Mac and
  from every paired Mac that answers, each Mac's outcome `removed`, `unreachable` or `failed`, this Mac's
  first; the paired Macs are asked even when this Mac can't remove its file, so none that answers keeps the
  key. A key this Mac couldn't remove is still one of its keys: a start on a paired Mac that needs it copies
  it there again, until it is removed here too. Refusing a key still in use is up to the code that uses it.
  `keysOn(device, keys)` says, for those names (100 at most), whether that Mac (`local` or a paired device)
  holds each (`set`, `missing`), or that it is `unreachable` or `failed`, with ssh's or the script's last
  line. A device without a keys folder holds none; one whose account can't search its keys folder, or a
  folder on the way there (`~/.solocrew`, its `data`), is `failed` rather than missing every key, so
  `setKey` answers `failed` there instead of skipping a Mac that may hold the old value. Setting and removing
  keys go one call at a time, outside the shared queue, and a start on a device copies its keys in the same
  turns, so neither an old value nor a key removed meanwhile comes back there.
- Pairs: a start (this Mac's Steward, an agent here or on a device, a Steward on a device) gets a list of
  pairs `{env, key}`: environment variable `env`, exported with the content of key `key`. The code that hands
  keys to starts (a connector's, a model provider's) adds a source with `addStartKeys` in the main process:
  for each start, the source gets whose start it is (`local` for this Mac's Steward, else the ID of the agent
  or of the Steward on a device), the Mac it runs on and its Claude config there, and gives its pairs, which
  join those of the sources added before it, each pair once. Connectors add one (see Connectors): a start gets
  the keys its config's connectors need, and one that needs none runs as before. `env` is 1 to 128 capital letters, digits and `_`, not starting with a digit, and never one
  the window script manages itself (`CLAUDE_CONFIG_DIR`, `DISCORD_STATE_DIR`, `DISCORD_BOT_TOKEN`,
  `DISCORD_ACCESS_MODE`, `CLAUDE_CODE_EFFORT_LEVEL`, `IFS`, anything starting with `SOLOCREW_` or
  `CLAUDE_CODE_PLUGIN_`, and `PWD` and `OLDPWD`, which its `cd` sets), nor `PATH`,
  `HOME`, `SHELL`, `USER`, `LOGNAME`, `TMPDIR`, `TMUX`, `TERM`, `LANG`, `NODE_OPTIONS`, `ENV`, `ZDOTDIR`,
  `SHELLOPTS`, `BASHOPTS`, `CLAUDE_ENV_FILE` or `CLAUDE_CODE_SHELL_PREFIX`,
  nor anything starting with `BUN_`, `BASH_`, `TMUX_`, `DYLD_`, `LC_` or `GIT_`: those would change how the
  shell, tmux, git, bun, Claude Code or the plugin run (`ENV`, `ZDOTDIR` and `BASH_ENV` name files a shell
  reads as it starts, `SHELLOPTS` and `BASHOPTS` options every bash an agent runs turns on, which only bash
  as `/bin/sh` keeps read-only, `CLAUDE_ENV_FILE` a script Claude Code runs before each Bash command,
  `CLAUDE_CODE_SHELL_PREFIX` a command it wraps each in, the plugin's server's start included, `BUN_OPTIONS`
  adds flags to every bun run, `TMUX_TMPDIR` moves the tmux server an agent's own tmux commands reach). An
  `ANTHROPIC_` variable is allowed, for the code that
  means to set one. A pair outside these rules, one variable given two keys (the window would keep whichever
  came last, or none), or pairs longer together than 1 KB, which one tmux command couldn't hold with the
  window's other values (4 KB of extra folders and an LM Studio agent's model and step; see Model providers),
  are a source's mistake: they fail the start, with a reason that repeats neither the
  pairs nor a value.
- The window: the start's pairs reach the window script, by name, in `SOLOCREW_KEYS`, and the keys folder in
  `SOLOCREW_KEY_DIR` (see Running the Steward). Values never pass through tmux's arguments, `ps`, an
  autostart entry or the script's text: only names do. A key a start on this Mac names that this Mac doesn't
  hold is logged by name, and the agent starts without it.
- Devices: before a start on a device opens its window, once the checks there pass (none when it runs
  already), the keys its pairs name are copied there from this Mac where missing, with the script that writes
  a key; one this Mac doesn't hold either, or can't read, is logged by name, and the agent starts without it. The device's autostart entry records the pairs, by name, with the window's other values, so an
  agent that starts at login gets its keys the same way. Removing a device leaves its keys there, as it
  leaves its bot tokens.
- Never written elsewhere: a key's value never goes into git, a log, `config.json`, the SoloCrew folder or a
  chat. Only the settings API writes keys: no agent tool, chat command or file in the SoloCrew folder can.

### Connectors

Connectors are the MCP servers a config's agents reach (Figma, Notion, Sentry…). Like its instructions and
skills, a config name has one list of them, and the app writes it into each Claude config of that name it
manages, with Claude Code's own commands; Claude Code signs in to each itself and keeps its tokens where it
keeps them, while the app walks the user through it. There is no local MCP proxy or gateway: a vendor such
as Figma lets only known clients like Claude Code sign in. Only Claude Code's user scope is written.

- The list: `configs/<name>/connectors.json` in the SoloCrew folder, beside the name's other sources, which
  its git sync brings to every Mac: `{"version": 1, "connectors": [...]}`, each entry a `name` of 1 to 64
  ASCII letters, digits, `-` and `_`, not starting with `-`, which claude would read as an option (so never
  a plugin's `plugin:…` server or a claude.ai `claude.ai …` connector), unique ignoring case; a
  `transport`, `http` or `sse` with a `url` (`https`, or `http` to
  `localhost` or `127.0.0.1` with a port, `:80` too, without a user or password in it) and maybe `headers`, or `stdio`
  with a `command` and `args`, kept as given, and maybe `env`; and `catalog`, the catalog ID it came from,
  if any. The list holds names, addresses, commands and key names, never a secret: each header's and
  variable's value holds at least one key, `${NAME}` (`NAME` a key's name as the key store has it: a
  capital letter, then up to 63 capital letters, digits and `_`), which Claude Code fills in from its
  environment, where an agent's start puts the keys the user set (see Keys), and around the keys
  at most 24 characters of letters, spaces and `:=,;._-` (`Bearer ${TOKEN}`, `${USER}:${PASS}`); any other
  value is refused, saying it needs a key. Claude Code fills keys in addresses and args too, so an address,
  a program's arg, or a word after its `command`'s first (a whole invocation put in `command`; its path alone
  isn't checked, as a Nix store path holds a hash), that looks like it holds a secret outside its keys is
  refused the same way: a password
  in an address, a UUID, or a run of 20 or more letters and digits with both (an API key, a token in a
  path); a heuristic, which a short password or a token without digits passes. A program's `command` that
  is an address (`https://…`, spaces before it too, as a `claude mcp add` line without `-t http` reads one)
  is refused, as the address would be kept whole. A header's or variable's name that isn't one, or that
  looks like a secret, is never quoted in a problem (it may be a whole header or a value put in its place),
  and a server's setting is named in a refusal of a pasted entry or an adoption only when it is a plain name. The file is read
  leniently: an entry that breaks a rule, or takes a name an earlier one has (that one skipped or not:
  the first entry by a name keeps it), is skipped and reported (a
  server the app wrote for an entry that breaks a rule stays as it is, and recorded, until the entry is
  fixed or taken away, its name compared ignoring case), and fields the app doesn't know, in an entry or around the list, are kept when it writes the file again. A
  file that isn't a list SoloCrew can read (not JSON, say, one whose `version` is there and isn't 1, as a list
  without one is read as version 1 and written with it, one without its
  `connectors` array, which is never read as an empty list, one that isn't a regular file, which is
  never waited on, or one that is there but can't be read, one it may not open or a link whose target is
  missing now, a path
  that can't be followed, `configs/<name>` a file, say, or one behind `configs/` or `configs/<name>/` as a
  link that doesn't resolve now) stops
  every change of it (refused, saying so), and an apply of its name, which reports it, and a reading lists the
  config's servers with it as the list's problem; only nothing at all at its path (its
  folder missing too), or `"connectors": []`, is an empty list. It is written beside itself
  and moved over itself, 0644 with `configs/` and `configs/<name>/` made 0755 as needed, only while it is
  what was read.
- The catalog (`SoloCrewConnectorCatalog.ts`, shared by the main process and the window): the vendors' own
  hosted MCP servers from Orca's list (Vercel, Sentry, Datadog, PostHog, Cloudflare, Supabase, Neon,
  Netlify, GitLab, Context7, Atlassian, Notion, Stripe, ClickUp, Airtable, Todoist, Zapier, Granola,
  Intercom, under its MIT license, kept in the file's header) and Figma. Each has an ID, a name, a line
  saying what it does, an `https` URL, a sign-in kind (`browser`, or `none` for Context7) and a category.
  Datadog and Intercom have a site to pick for their URL's blank, and GitLab a host to type
  (`host[:port]`, for a self-managed instance; GitLab.com by default). Adding one makes
  `{name: <ID>, transport: "http", url, catalog: <ID>}`.
- Writing it into Claude Code: one more step of applying a config (see Configs), so it happens after the
  list is changed (that name's configs), after New config makes or finds one, before every start of this
  Mac's Steward, an agent or a Steward on a device whose config is managed (what it leaves undone is only
  logged, and the start goes on), and when the window asks (`applyConfig`). In each managed config, the app
  compares the list with `mcpServers` in that config's Claude state file (its `.claude.json`, or the legacy
  file Claude Code still uses, picked as a start picks it), read only, and with
  `<config>/.solocrew-connectors.json`, the servers the app wrote there, each with a fingerprint of what it
  wrote (the SHA-256 of its settings as Claude Code reads them), `{"version":1,"written":{"<name>":
  "<fingerprint>"}}`, a file of that Mac's alone that the SoloCrew folder's git leaves out. A server there
  is the app's while it is recorded and still what the app wrote; one the user changed since, or added
  again by that name, is the user's own. A connector that isn't there is added (`claude mcp add-json -s
  user <name> <json>`); one of the app's that is now different is removed and added again; one the same is
  left; one of the user's own by that name is left and called a conflict; each server of the app's that
  the list no longer has is removed (`claude mcp remove -s user <name>`), and one of the user's own only
  leaves the record. The JSON is Claude Code's own form, `{"type":"http","url":…,"headers":…}` or
  `{"type":"stdio","command":…,"args":…,"env":…}`, the keys left as `${NAME}`. The record is written again
  around every step, so a server is never there without it however the apply ends (the app quitting, a
  device going away): it starts with what is kept and each server about to be removed, a removal that
  worked takes its name away, an add puts its fingerprint in before it runs and takes it out again when
  it fails (the fingerprint keeps it from claiming a server of the user's by that name; on this Mac an
  add claude says failed, or that timed out, whose server is there after all with that fingerprint, as
  claude may die after it wrote, is the app's and done, but never one claude refused as there already
  (`MCP server <name> already exists…`, or without the name, `MCP server already exists in user config`),
  which the user added meanwhile and is theirs however like the app's it is; a device's script can't tell,
  so there such a server is left the user's), and runs only
  once that record is saved (a record that can't be written, in a folder it may not write in say, adds
  nothing),
  and what couldn't be removed stays the app's, its replacement not added over it (that would fail as a
  duplicate and take its fingerprint away), so the next apply tries again. On this Mac a server is looked at again just before it is removed: one the user changed
  meanwhile is theirs, left there (with any replacement of it) and taken off the record; a device's script
  can't compute a fingerprint, so there a server the user changes between this Mac's read and its removal,
  seconds apart, is still removed. A step that fails makes that Mac's outcome `failed` with the first
  reason, naming its config and connector, and the others still run. claude runs with the
  config's environment, as the app's other claude calls run it, in an empty folder of the app's,
  `~/.solocrew/data/connector-check/` (0700), never an agent's folder: Claude Code doesn't trust it, so it
  starts no server's program to check it. Nothing runs, and nothing beyond the list and the record is
  read, for a name without connectors where the app wrote none. On a device the configs' read script says
  which managed configs have anything at the record's path there, and this Mac remembers the ones it gave one (that read comes
  before the device's turn, so an apply there just before it isn't missed; another Mac's still can be,
  until its next apply), so such a name costs no other SSH; for the rest one fixed
  script reads each record and state file, this Mac decides with the same code, and a second makes the
  changes and writes the records, with names, JSON and fingerprints only as its values; a record left
  empty is taken away, and a config whose record is a link, or that isn't that very folder of the SoloCrew
  folder there any more when the second script runs, is left as it is, none of its steps run (the apply
  fails, saying so). A record there that can't be read, which anything at its path but a file the script
  may read is (a link, a folder), is never taken for none (the app's servers would then be the user's, and a
  write would put a record without them in its place): this Mac plans nothing for that config, even one
  whose list is emptied, and the apply, a reading and an adoption fail, saying so. Only a config that is that very folder of the SoloCrew folder
  there is read at all.
  On this Mac too a record that is a link, or not a file, is never read or written through: the apply, a
  reading and an adoption fail, saying so, before claude runs. The configs' apply checks a config's folder
  before its own changes, and the connector step may wait for its turn after that: in its turn the folder
  is checked again before the record is read, and right before each write (a record saved, a claude
  command), to be a folder still and not a link, so one made a link or taken away since stops the step,
  saying so, and nothing goes where a link leads (what was written before stays recorded). A config's writes take
  turns in this Mac: this Mac's by the config folder's real path (one folder spelled two ways on a volume
  that ignores case takes one turn), a device's by the device (the lists read in that
  turn too, so an apply that waited writes them as they are then; one that can't be read fails its name
  alone), and an adoption reads the record again
  in its turn before it adds to it.
- Keys at a start: an agent's start, or a Steward's, this Mac's or a device's, gets the keys its config's
  connectors need from the key store (see Keys), each in the variable of its name, where Claude Code reads
  `${NAME}`: those of the list of the config name the app manages (on this Mac, a config that is that very
  folder of the SoloCrew folder's `harness/claude/`, never a link nor reached through one (`harness/` or
  `harness/claude/` a link), its name compared ignoring case, so a
  folder a volume that ignores case spells otherwise is that config, and a link by its name isn't, not even
  one to that config spelled otherwise on a volume that minds case; on a device, by the path's shape), and only the variables a start may hand a key in, a
  connector's `${HOME}` being the start's own. A sign-in gets its keys the same way. A list that can't be
  read gives none, and so does one whose keys are more than a start takes (1 KB of `NAME=NAME` pairs, see
  Keys), which the reading reports among what of the list was skipped; a start never fails for it.
- Reading (`connectors(device, config)`), for one config a Mac offers, managed or not, from `claude mcp
  list` run as above (90 seconds at most), with the keys its connectors need that Mac holds in the key
  store (see Keys) in claude's environment, as an agent's start has them, so a server that works with its
  key isn't reported as failing (on this Mac each of those variables is unset first, as a start unsets
  it, so one the app inherited never stands in for a key the store lacks; on a device each is read from its file there, never through a link, never
  printed, and only for that very managed folder there, never a link by a managed config's name): `listed`, with each server Claude Code sees there, its `name`,
  its `source` (`solocrew`: the app's, as above, in the list or taken off it and not yet removed there;
  `user`: a user-scope server of the user's own; `plugin`, with the plugin's name; `claude.ai`), its
  `transport`, its `host` (an http or sse
  server's scheme and host alone, a program's command's file name alone: a whole address can hold a token,
  as one claude.ai connector's path does; the key values taken out of a reason below go out of all of
  claude's output before it is read, so a key claude filled into an address or a command never reaches a
  host either) and its `status` (`connected`, `needs-sign-in`, `failed` with the
  reason, any address, anything after a `?` or `#`, what looks like a secret (a UUID, or a run of 20 or
  more letters and digits with both), and the value of each key its connectors need that this Mac holds
  (this Mac holds every key the user set, and a device copies of them; those of 6 bytes or more, so a
  short one takes no ordinary word out), as a server's error may echo the key it was given, taken out (on a
  device each value claude was given there is taken out there too, before its output leaves the device, as
  an old one a device that slept through a change still holds), 300 characters at most, `not-checked` or
  `pending-approval`; a status SoloCrew doesn't know is `failed`, with it as the reason); for a managed
  config, the list's connectors with their state there, `written`,
  `conflict` or `missing` (not written yet, or written as the list had it before: an apply writes it), and
  the keys each needs, and what of the list was skipped and why; or `unreachable` or `failed`, with ssh's or
  claude's last line. claude isn't run for a config folder that isn't there yet, which it would make.
- Changing: `addConnector(name, input)` takes a catalog pick (`{catalog, variable}`) or text, read and
  never run: an `https` address (an http server named after its host unless a name is given); a JSON server
  entry in Claude Code's `mcpServers` form, `{"name": {…}}`, `{"mcpServers": {"name": {…}}}` (one server)
  or a bare entry with a name (one whose `type`, `url` or `command` is text: a server can be named `type`,
  and `{"mcpServers": {"type": …}}` is one server named `mcpServers`);
  or one `claude mcp add …` line, with `-t`/`--transport`, `-e KEY=value…`,
  `-H "Name: value"…` (each, given its value as the next word, takes every word after it up to the next
  option or `--`, as Claude Code's do, each refused unless it is `KEY=value` or `Name: value`, so
  `-e A=1 one -- npx x` is refused, as Claude Code refuses it), `-s` (ignored), `--` before a program and its own flags, and shell quotes, backslashes
  and line continuations, anything else (another option, a substitution, a second command, on that line or
  a later one: only blank lines and comments may follow) refused. A
  setting the list doesn't keep (an `oauth`, say) is refused rather than lost. Refused too: a name an entry
  of the list has, ignoring case, one the list skips for breaking a rule too; an address that a config of that name, in this SoloCrew folder on this Mac or a
  device still paired, reaches already from a plugin or claude.ai, as the app last read it, a trailing `/`
  ignored; a value of its own in a header or variable; and one whose keys would make the list's more than a
  start takes (1 KB of `NAME=NAME` pairs). Then the
  list is saved and that name's configs applied on every Mac, as after its instructions are saved.
  `previewConnector(name, input)` says what such an add would add, refused as it is refused and in the same
  order, with nothing written and outside the list's turn: the connector's name, transport, host (as a
  reading's) and keys, never its whole address or a value. A refusal, as an add's, may quote the word of the
  text it refuses, which the window sent and shows already; neither is logged.
  `removeConnector(name, connector)` takes it off the list, by its name ignoring case (an entry skipped for
  breaking a rule too), and applies the name: the app's server goes from
  each config it reaches, and one it can't reach loses it at its next apply. `adoptConnector(device,
  config, server)`, "Let SoloCrew manage it", copies a `user` server of a managed config into the list as it
  is, then records it there as the app's, with the fingerprint of what is there, then applies the name;
  refused for a value of its own (synced with the list, it would be a secret in git), for a name an entry
  of the list has (one it skips too) with another server, or by that name in another case (another server to Claude Code), for keys that
  would make the list's more than a start takes, and for a server the app manages there already. With this very server by its very name in the list already
  (adopted before, its record not written then) it is recorded now; a record that can't be
  written answers `refused`, saying so, the list keeping the server, and adopting it again records it. On
  a device nothing of a folder that isn't a managed config's is read. A list's changes go one at a time in this Mac (read, change, write, apply), apart from the
  settings API's shared queue; each answers `saved`, with what every Mac's apply came to, or `refused` with
  why.
- Signing in: `startConnectorLogin(device, config, server)` runs `claude mcp login <server> --no-browser`,
  which refuses to run without a terminal, under one of its own (`/usr/bin/script -q /dev/null`, which reads
  without the 1024-byte line limit: `stty -icanon`, for a long redirect), in the same empty folder with the
  config's environment and the keys its connectors need that the Mac running it holds, as listing gets them
  (an address can name its tenant with one; never printed or logged): on this Mac with `/bin/sh` reading a
  fixed script (without the app's exported shell functions and shell settings), on a device as a fixed
  script over a long SSH (which notices a dropped connection within a minute), the keys exported there from
  the key store's files, never through a link, and only for that very managed folder there (a child of its
  `~/SoloCrew/harness/claude/` whose real path is itself: never a link by a managed config's name, nor a
  config in another SoloCrew folder inside that one). What comes
  on its standard input after the script goes to claude, through a pipe (`script` refuses a socket, and a
  FIFO is one on macOS), and nothing else in the script, or the shell, ever reads it; when it ends, claude
  is ended, and so it is after 10 minutes there whatever happens to the connection (the script's shell
  itself, holding no port, waits there until the device notices a connection that dropped). The app reads
  claude's output, escape sequences taken out, until the address it prints after "Visit this URL to authorize:", an
  `https` one with a `state` and a `redirect_uri` of exactly `http://localhost:<port>/callback`, and answers
  `{loginId, url, port, needsPaste}`; with none in a minute, or another kind, the sign-in fails. One sign-in
  waits per config per Mac (on this Mac per config folder by its real path, so one folder spelled two ways
  on a volume that ignores case can't have two). The window opens the address with `openConnectorLogin(loginId)`: the main process
  opens only that waiting sign-in's `https` address, with `shell.openExternal`. On this Mac claude listens on
  the port itself. For a device, this Mac listens on `127.0.0.1` and `::1` at that port before answering
  (a Mac without IPv6 has no `::1`); for one `GET /callback` whose `state` is the address's, it answers with
  a short page saying sign-in finished and the tab can be closed (or, for one that carries an `error` or no
  `code`, that the sign-in didn't finish, never in the redirect's own words), writes that whole URL and a
  newline to the device's sign-in, where claude ends it with its own reason when it carries an error, and
  stops listening; any other request gets 404 and changes nothing. When either address
  can't be listened on there, `needsPaste` is true and the window asks for the address the browser shows
  after authorizing; `pasteConnectorLogin(loginId, url)` writes it after the same checks (`http://localhost`,
  as claude gave it, that port, `/callback`, that state, no control character). `connectorLoginStatus(loginId)` says `waiting`,
  `signed-in` (claude ended well; the window then reads the connectors again), `failed` (claude's last
  line, cleaned as a reason is, the keys it was given taken out too, on a device those this Mac holds: an
  old value the device still holds of a key changed while it slept isn't; or ssh's), `cancelled` or `expired` (10 minutes);
  `cancelConnectorLogin(loginId)` ends it. When a sign-in ends, its listeners close, its input ends and its
  process is killed if it lingers; 10 minutes later it is forgotten.
- Never logged: a sign-in's address (its `state` and `code_challenge`), the redirect that comes back (its
  `code`), and anything claude prints while signing in; a whole server address, which the window never
  gets either.

### Not yet

The Steward doesn't start at login and can't be removed from these settings. On this Mac, the app
doesn't install tmux or Claude Code. The Configs tab neither removes nor renames a config, and it shows
Codex's, Grok's and Antigravity's configs only under their platform's ID, without their check, sign-in or
New config, which the settings API has (see Configs) and an agent's form uses. Agents
through OpenAB run on this Mac only (paired devices come next), with their CLI's own model (no model or
effort choice), and with no instructions of their own beyond their config's: a Claude agent's chat-mode
instructions have no OpenAB counterpart, where its home channel settings stand in for them. The app
doesn't install their CLIs. The OpenAB build they run checks conversations at once only after a new
conversation's session is open, so several that start together can run past it for a moment before
the extra ones are turned away; and it can't read a reaction as this server sends it, so a new
session in a thread with a reacted-to message gets none of the thread's earlier messages. Agents on this Mac
don't start at login, and agents can't be removed from these settings, where only their permission choice
can be changed. An agent stays on its device once its channel is
made: one whose device was removed then can't be moved or given another bot. Stewards on devices
can't be removed, moved, renamed or given another Claude config from these settings, and the resident
mark can move but not be taken off. Their bots have no nickname, so the crew shows their username.
A device whose Steward another account began, or set up on another server, stays that account's to
finish. A Mac removed and paired again is a new device, which may get a Steward of its own while the
old one still runs there, unreachable from this Mac. Claimed agents can't be started, stopped or
restarted from SoloCrew, and SoloCrew doesn't move their folders. Only an OpenClaw agent whose
Discord account is already on this server can be added to a community: a gateway whose Discord accounts
talk to Discord can't be moved here from SoloCrew (which would take all of them along), a Hermes agent
can't join one, nor can an account whose ID has other characters than ASCII letters, digits, `_` and
`-`, starts with `_` or `-` or ends in `-`, and the community is one of the user's that exists already.
Nor can an account without settings of its own, one whose own list names communities by name or with
`*`, one that takes its gateway's shared communities, one under `open` with no list or under
`disabled`, one with settings for that community SoloCrew didn't write, or one with a binding that gives
that community to another agent: SoloCrew doesn't copy the shared list into the account's, merge its
setting into another, or change a binding. A binding for one named channel of that community isn't
counted: it can't name the channel SoloCrew makes, though in the channel it names another agent answers
in this one's place. Removing a claimed agent doesn't undo adding it to a community, and the default
account of a channel's own token, without an entry of its own, isn't offered, nor is either of two
accounts with one bot token, though OpenClaw runs one of them, nor, for any community, an account where a
binding for another agent has roles but names no community or channel, though that binding reaches only
the communities where the owner holds one of its roles. A gateway whose Discord plugin isn't
loaded would restart to apply the setting even in hybrid mode; an account a scan reports on and on
this server is taken to have it loaded. An account whose ID has a word OpenClaw redacts the settings under (`secret`, say) isn't
offered, as its settings would never read back holding the owner. After a write OpenClaw said needs a
restart, the next try records the agent in its community whether or not the gateway restarted. Nothing
ties the write to the rest of the config the script checked, as OpenClaw's conditional writes take one
path and can't be batched: a shared community list added between the script's reads and its create-only
write would be shadowed by the account's new list. A scan doesn't follow every way OpenClaw picks its
config file (a root `--dev` before `gateway`, `OPENCLAW_HOME`, `OPENCLAW_PROFILE` without `--profile`), so
such a gateway's agents stop with `elsewhere` instead of being added to a community. It follows OpenClaw's
current layout, not the `~/.openclaw/workspace-<profile>` workspace OpenClaw 2026.5 gave a named
profile. A `--profile` given with another profile's standard paths inherited in the environment still
leaves `OPENCLAW_STATE_DIR` first. A Hermes `TERMINAL_CWD` set in its LaunchAgent's own environment
isn't read. A Hermes docker terminal with the mount on and no cwd at all works in the folder Hermes
runs in, which a scan doesn't know: it has no main folder. Keys are kept as typed, not encrypted, and
nothing in the window sets them yet. A device that can't be reached when a key is replaced keeps the old
value until the key is set again, and one that can't be reached when a key is removed keeps the key, which
its agents there still get, at login and at every start from this Mac (a start copies only the keys a
device is missing), until the key is removed again while that device can be reached; an agent that runs
has the values it started with until it starts again. An agent's model provider can't be chosen in the
form yet, and an agent on a cloud provider doesn't start until its start is handed the provider's key. Connectors are written into Claude Code alone,
in its user scope: not other harnesses, nor project or local scopes (`.mcp.json`); nothing signs a server out,
and an unmanaged config's are listed, never signed in to or changed, from the window. An agent on a device that starts at login there
keeps the keys of its last start from the app: a connector key added since reaches it at its next start
from the app.
