// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's own settings, the workspace folder, the default Sprite (a Claude Code
// session in tmux that talks to the server through Claude's Discord channel plugin) and the
// agents, more such sessions, each with a bot of its own, on this Mac or on a device, and the devices,
// other Macs this one reaches over SSH, each with a Steward of its own if the owner adds one, every Mac's
// configs, Claude Code's, Codex's, Grok's and Antigravity's, with the instructions and skills the app writes
// into those it manages and the connectors (MCP servers) it writes into its Claude ones, and the API keys the
// user types once, which agents get as environment variables when they start. Only the macOS app exposes
// this API; the web app shows the settings button only when it exists.

import type {SoloCrewProviderId} from '@fluxer/desktop_ipc/src/SoloCrewProviders';

export const SOLOCREW_CHANNELS = {
	state: 'solocrew:state',
	chooseWorkspace: 'solocrew:choose-workspace',
	addClaudeConfig: 'solocrew:add-claude-config',
	check: 'solocrew:check',
	saveSprite: 'solocrew:save-sprite',
	status: 'solocrew:status',
	start: 'solocrew:start',
	stop: 'solocrew:stop',
	restart: 'solocrew:restart',
	saveAgent: 'solocrew:save-agent',
	agentStatus: 'solocrew:agent-status',
	startAgent: 'solocrew:start-agent',
	stopAgent: 'solocrew:stop-agent',
	restartAgent: 'solocrew:restart-agent',
	listFolders: 'solocrew:list-folders',
	isMainFolder: 'solocrew:is-main-folder',
	createFolder: 'solocrew:create-folder',
	removeFolder: 'solocrew:remove-folder',
	chooseExtraFolder: 'solocrew:choose-extra-folder',
	devices: 'solocrew:devices',
	discoverDevices: 'solocrew:discover-devices',
	pairDevice: 'solocrew:pair-device',
	checkDevice: 'solocrew:check-device',
	removeDevice: 'solocrew:remove-device',
	deviceClaudeConfigs: 'solocrew:device-claude-configs',
	isDeviceFolder: 'solocrew:is-device-folder',
	installOnDevice: 'solocrew:install-on-device',
	installHomebrewOnDevice: 'solocrew:install-homebrew-on-device',
	newDeviceConfig: 'solocrew:new-device-config',
	saveDeviceSteward: 'solocrew:save-device-steward',
	deviceStewardStatus: 'solocrew:device-steward-status',
	startDeviceSteward: 'solocrew:start-device-steward',
	stopDeviceSteward: 'solocrew:stop-device-steward',
	restartDeviceSteward: 'solocrew:restart-device-steward',
	setResident: 'solocrew:set-resident',
	scanAgents: 'solocrew:scan-agents',
	claimAgents: 'solocrew:claim-agents',
	unclaimAgent: 'solocrew:unclaim-agent',
	saveClaim: 'solocrew:save-claim',
	joinCrewOnDevice: 'solocrew:join-crew-on-device',
	installGit: 'solocrew:install-git',
	deviceGit: 'solocrew:device-git',
	deviceSleep: 'solocrew:device-sleep',
	keepDeviceAwake: 'solocrew:keep-device-awake',
	configs: 'solocrew:configs',
	configNames: 'solocrew:config-names',
	configInstructions: 'solocrew:config-instructions',
	saveConfigInstructions: 'solocrew:save-config-instructions',
	applyConfig: 'solocrew:apply-config',
	keys: 'solocrew:keys',
	setKey: 'solocrew:set-key',
	removeKey: 'solocrew:remove-key',
	keysOn: 'solocrew:keys-on',
	checkConfig: 'solocrew:check-config',
	lmStudioModels: 'solocrew:lm-studio-models',
	github: 'solocrew:github',
	workspaceSync: 'solocrew:workspace-sync',
	connectWorkspace: 'solocrew:connect-workspace',
	connectors: 'solocrew:connectors',
	addConnector: 'solocrew:add-connector',
	previewConnector: 'solocrew:preview-connector',
	removeConnector: 'solocrew:remove-connector',
	adoptConnector: 'solocrew:adopt-connector',
	startConnectorLogin: 'solocrew:start-connector-login',
	openConnectorLogin: 'solocrew:open-connector-login',
	pasteConnectorLogin: 'solocrew:paste-connector-login',
	connectorLoginStatus: 'solocrew:connector-login-status',
	cancelConnectorLogin: 'solocrew:cancel-connector-login',
} as const;

/** What the user installs; the macOS app fetches bun itself when the Mac has none. */
export type SoloCrewTool = 'tmux' | 'claude';

/** What the Mac app installs on a device: those tools, and git, which nothing there waits for. */
export type SoloCrewDeviceTool = SoloCrewTool | 'git';

/**
 * Whether SoloCrew keeps the history of a SoloCrew folder, this Mac's or a device's. `repository`: in
 * ~/.solocrew/workspace.git there, a git repository whose work tree is the folder, kept outside it.
 * `missing`: git isn't installed there. `failed`: making it failed, or it can't be made; `reason` says why.
 */
export type SoloCrewGit =
	| {readonly state: 'repository'}
	| {readonly state: 'missing'}
	| {readonly state: 'failed'; readonly reason: string};

/** The Sprite as config.json records it. The bot token is kept only in the plugin's state folder. */
export interface SoloCrewSpriteRecord {
	readonly name: string;
	readonly claudeConfig: string;
	readonly applicationId: string | null;
	readonly botId: string | null;
	readonly guildId: string | null;
	/** The setup made that community, so a retry may reuse it rather than make another. */
	readonly guildCreated: boolean;
	readonly channelId: string | null;
	/** Once a bot is recorded, the owner and the server stay those it was made for. */
	readonly ownerId: string | null;
	/** The owner's tag at setup, to say whose Sprite it is. */
	readonly ownerName: string | null;
	readonly apiUrl: string | null;
	/** Starts claude with --dangerously-skip-permissions: it never asks before acting. */
	readonly skipPermissions: boolean;
}

export interface SoloCrewSprite extends SoloCrewSpriteRecord {
	readonly hasToken: boolean;
}

/**
 * What runs an agent: Claude Code, or Codex, Grok or Antigravity, each through OpenAB (SoloCrewHarnesses), with
 * a config of that platform.
 */
export type SoloCrewHarness = SoloCrewPlatform;

/**
 * What a config is for, also the name of its configs' folder in a SoloCrew folder's harness/: Claude Code,
 * Codex, Grok or Antigravity (whose CLI is agy). Codex's, Grok's and Antigravity's configs are for agents that
 * run through OpenAB (SoloCrewHarness).
 */
export type SoloCrewPlatform = 'claude' | 'codex' | 'grok' | 'antigravity';
export const SOLOCREW_PLATFORMS: ReadonlyArray<SoloCrewPlatform> = ['claude', 'codex', 'grok', 'antigravity'];

export function isPlatform(value: unknown): value is SoloCrewPlatform {
	return (SOLOCREW_PLATFORMS as ReadonlyArray<unknown>).includes(value);
}

/** Where an agent runs: `local` for this Mac, else the ID of a paired device. */
export type SoloCrewDevice = string;
export const THIS_MAC: SoloCrewDevice = 'local';

/** direct: no instructions. thread: a thread for each message in the main channel. forum: the channel is a forum. */
export type SoloCrewChatMode = 'direct' | 'thread' | 'forum';
export const SOLOCREW_CHAT_MODES: ReadonlyArray<SoloCrewChatMode> = ['direct', 'thread', 'forum'];
/** Claude Code's aliases, which follow the latest version. null on a record: the config's own model. */
export type SoloCrewModel = 'opus' | 'sonnet' | 'haiku' | 'fable';
export const SOLOCREW_MODELS: ReadonlyArray<SoloCrewModel> = ['opus', 'sonnet', 'haiku', 'fable'];
/**
 * An agent's model: without a model provider one of Claude Code's aliases (SoloCrewModel); with a cloud
 * provider one of its models; with LM Studio a model key as LM Studio names it (SoloCrewProviders).
 */
export type SoloCrewAgentModel = string;
export type SoloCrewEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const SOLOCREW_EFFORTS: ReadonlyArray<SoloCrewEffort> = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * An agent as config.json records it, its guildId being the crew its bot was added to. Like the
 * Sprite's, its bot token is kept only in its state folder.
 */
export interface SoloCrewAgentRecord extends Omit<SoloCrewSpriteRecord, 'guildCreated'> {
	/** Made by the macOS app when the agent is first saved; it names the agent's state folder. */
	readonly id: string;
	readonly harness: SoloCrewHarness;
	/** How many conversations OpenAB runs at once ([pool] max_sessions); null for a Claude Code agent. */
	readonly maxSessions: number | null;
	/** A folder inside the SoloCrew folder's workspace/, where claude runs. */
	readonly mainFolder: string;
	/** Folders anywhere on the Mac, each passed to claude with --add-dir. */
	readonly extraFolders: ReadonlyArray<string>;
	readonly device: SoloCrewDevice;
	readonly chatMode: SoloCrewChatMode;
	/**
	 * Where claude sends its model requests: a SoloCrewProviderId, or null for the Claude config's own
	 * account. One a later build knows and this one doesn't is kept as it is, and can't start.
	 */
	readonly provider: string | null;
	/** null: the config's own model, or the provider's default (LM Studio's start needs one). */
	readonly model: SoloCrewAgentModel | null;
	readonly effort: SoloCrewEffort;
}

export interface SoloCrewAgent extends SoloCrewAgentRecord {
	readonly hasToken: boolean;
}

/**
 * A Steward on a paired device, as config.json records it under `stewards`: Claude Code in that
 * device's SoloCrew folder, with a bot and channel of its own, run there as an agent on a device is.
 * It isn't an agent and is never listed with them. Like the others, its bot token is kept only in its
 * state folder.
 */
export interface SoloCrewDeviceStewardRecord extends Omit<SoloCrewSpriteRecord, 'guildCreated'> {
	/** Made by the macOS app when the Steward is first saved; it names its state folder. */
	readonly id: string;
	/** The paired device it runs on, never this Mac; a device has one Steward at most. */
	readonly device: SoloCrewDevice;
}

export interface SoloCrewDeviceSteward extends SoloCrewDeviceStewardRecord {
	readonly hasToken: boolean;
}

export interface SoloCrewState {
	readonly workspace: string;
	readonly claudeConfigs: ReadonlyArray<string>;
	readonly sprite: SoloCrewSprite | null;
	readonly agents: ReadonlyArray<SoloCrewAgent>;
	readonly stewards: ReadonlyArray<SoloCrewDeviceSteward>;
	/** The resident Steward: this Mac's (`local`), a device Steward's ID, or null while none is. */
	readonly resident: string | null;
	/** Whether SoloCrew keeps the SoloCrew folder's history, which reading the state starts when git is there. */
	readonly git: SoloCrewGit;
	/** The agents of OpenClaw and Hermes gateways the owner claimed, on this Mac or on devices. */
	readonly claimed: ReadonlyArray<SoloCrewClaimedAgent>;
	/** Whether agents can run through OpenAB on this Mac: its builds are for Apple silicon only. */
	readonly openAbHere: boolean;
}

/** What runs a gateway a scan finds: OpenClaw's or Hermes's, each started at login by launchd. */
export type SoloCrewGatewayHarness = 'openclaw' | 'hermes';
export const SOLOCREW_GATEWAY_HARNESSES: ReadonlyArray<SoloCrewGatewayHarness> = ['openclaw', 'hermes'];

/** A chat platform an agent of a gateway answers on; fields that don't apply to its harness are null. */
export interface SoloCrewGatewayPlatform {
	/** OpenClaw's channel (`discord`, `telegram`, `slack`, …) or Hermes's platform. */
	readonly platform: string;
	/** OpenClaw's account ID on that channel; null for Hermes. */
	readonly account: string | null;
	/** OpenClaw: neither the channel nor the account is turned off, and the account is there. */
	readonly on: boolean | null;
	/** Hermes: the platform's state in its gateway's status file (`connected`, `retrying`, …). */
	readonly state: string | null;
	/** Hermes: the code of the platform's last error (`token_in_use_elsewhere`, …), never its message, which can quote a token. */
	readonly error: string | null;
	/** A Discord account of an OpenClaw gateway whose server is the one the window asked about. */
	readonly onThisServer: boolean;
	/**
	 * OpenClaw's Discord application ID for the account, which is also its bot user's ID: the one its config
	 * names, which a token of this server's (`<application ID>.<secret>`) has to name too, else the token's.
	 */
	readonly applicationId: string | null;
	/**
	 * An OpenClaw Discord account's: whether a community added to its own settings would reach this agent,
	 * the account having an entry of its own under the channel's accounts, a token no other account that is
	 * on has (OpenClaw runs one account for a bot token), and OpenClaw routing a message in a community no
	 * binding names to this agent. Absent for other platforms.
	 */
	readonly newGuilds?: boolean;
	/**
	 * An OpenClaw Discord account's: the communities whose every channel a binding of the account gives
	 * another agent (one for the community or its members' roles, with no channel named), which OpenClaw
	 * routes by before the account's own binding, so this agent wouldn't answer there, or not to everyone.
	 * Community IDs, every one. Absent for other platforms.
	 */
	readonly boundGuilds?: ReadonlyArray<string>;
}

/** An agent a gateway serves: one of an OpenClaw gateway's agents, or a Hermes gateway's profile. */
export interface SoloCrewGatewayAgent {
	/** OpenClaw's agent ID, or Hermes's profile. */
	readonly key: string;
	readonly name: string;
	/** The folder it works in, null when the gateway's files don't say. */
	readonly mainFolder: string | null;
	/** null when unknown: a Hermes gateway without its status file. */
	readonly platforms: ReadonlyArray<SoloCrewGatewayPlatform> | null;
	/** The ID of this Mac's record for it, or null while it isn't claimed. */
	readonly claimed: string | null;
}

/** A gateway a user LaunchAgent starts, as a scan found it. */
export interface SoloCrewGateway {
	readonly harness: SoloCrewGatewayHarness;
	/** Its launchd label. */
	readonly label: string;
	/** `not-loaded`: launchd doesn't know the job. */
	readonly state: 'running' | 'stopped' | 'not-loaded';
	readonly pid: number | null;
	/** OpenClaw's state folder, or Hermes's home. */
	readonly home: string;
	/**
	 * OpenClaw only: the config file the scan read (`OPENCLAW_CONFIG_PATH`, else `openclaw.json` in the state
	 * folder), an absolute path. Adding an agent to a crew goes on only when OpenClaw's CLI uses that file.
	 */
	readonly configFile?: string;
	/** `config-unreadable`: OpenClaw's config couldn't be read, and its agents aren't listed; `reason` says why. */
	readonly problem: 'config-unreadable' | null;
	readonly reason: string | null;
	/** The server OpenClaw's Discord accounts talk to, null for Discord itself; always null for Hermes. */
	readonly discordApiUrl: string | null;
	readonly agents: ReadonlyArray<SoloCrewGatewayAgent>;
}

/** What scanning a Mac came to: its gateways, or why it couldn't be scanned (as other device calls say). */
export type SoloCrewScan =
	| {readonly outcome: 'scanned'; readonly gateways: ReadonlyArray<SoloCrewGateway>}
	| {readonly outcome: 'unreachable' | 'failed'; readonly reason: string};

/** An agent to claim: its gateway's label and its key there. */
export interface SoloCrewClaimPick {
	readonly gateway: string;
	readonly agent: string;
}

// An OpenClaw account ID that OpenClaw keeps as it is, apart from case, and that a quoted bracket key of a
// config path holds: 1 to 64 letters, digits, `_` and `-`, the first a letter or digit and the last not `-`
// (OpenClaw drops a leading or trailing `-` when it normalizes one). A `.` would be another ID once
// normalized, and OpenClaw takes __proto__, prototype and constructor for its default account. Nor one with a
// word OpenClaw's redaction hides the settings under (as its config's sensitive paths say): its read-back
// could never show the owner, so every later try would stop as `existing`.
const GATEWAY_ACCOUNT = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9_])?$/;
const RESERVED_ACCOUNTS = ['__proto__', 'prototype', 'constructor'];
const REDACTED_ACCOUNT = /password|secret|api.?key|encrypt.?key|private.?key/i;

/**
 * Whether `value` is an OpenClaw account ID a claimed agent may be added to a crew with, as the window and
 * the main process both check it.
 */
export function isGatewayAccount(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		GATEWAY_ACCOUNT.test(value) &&
		!RESERVED_ACCOUNTS.includes(value.toLowerCase()) &&
		!REDACTED_ACCOUNT.test(value)
	);
}

/**
 * A claimed agent as config.json records it under `claimed`: SoloCrew takes it in where it runs, and
 * nothing on its Mac changes until it is added to a crew. No token and no platforms: status reads those live.
 */
export interface SoloCrewClaimedAgent {
	/** Made by the macOS app when it is claimed. */
	readonly id: string;
	/** `local` or a paired device's ID; the record stays when that device is removed. */
	readonly device: SoloCrewDevice;
	readonly harness: SoloCrewGatewayHarness;
	/** The gateway's launchd label. */
	readonly gateway: string;
	/** The agent's key in that gateway. */
	readonly agent: string;
	readonly name: string;
	/** Wherever its gateway keeps it, which needn't be in the SoloCrew folder; null when unknown. */
	readonly mainFolder: string | null;
	/** The gateway's state folder or home. */
	readonly home: string;
	/** ISO 8601. */
	readonly claimedAt: string;
	// fork: the fields below are there once adding an OpenClaw agent to a crew has saved them, each as
	// SoloCrewClaimUpdate says; absent on a record that was only claimed.
	/** The OpenClaw account whose bot joins the crew. */
	readonly account?: string;
	/** That account's application ID on this server, which is also its bot user's. */
	readonly botId?: string;
	readonly guildId?: string;
	readonly channelId?: string;
	/** Whose crew it is: once recorded, the owner and the server stay those. */
	readonly ownerId?: string;
	readonly ownerName?: string;
	readonly apiUrl?: string;
	/** The account's OpenClaw setting was read back holding the crew: the agent answers there. */
	readonly joined?: boolean;
}

/**
 * What adding a claimed OpenClaw agent to a crew saves on its record, step by step, so a setup that stopped
 * resumes where it did: its account and bot, whose it is, then each server result. `joined` is the Mac
 * app's own, once its device step has read the setting back.
 */
export type SoloCrewClaimUpdate = Partial<
	Pick<SoloCrewClaimedAgent, 'account' | 'botId' | 'guildId' | 'channelId' | 'ownerId' | 'ownerName' | 'apiUrl'>
>;

/**
 * What the device step of adding a claimed agent to a crew came to, with what OpenClaw printed (`said`, empty
 * when it printed nothing for it). `checked`: the gateway's reload mode lets the change apply without a
 * restart, the change only adds the crew for the account, and OpenClaw's dry run of it passed; nothing was
 * written. `joined`: the account's settings were read back holding the crew, written now or by an earlier
 * try. `stopped`: at `step` (`device`: it couldn't be reached; `gateway`: its LaunchAgent no longer runs that
 * gateway as a scan finds it, or OpenClaw's command didn't answer; `apply`: written, but OpenClaw says the
 * gateway has to restart to apply it), with what it found there (`found`): for `reload-mode` the mode the
 * change isn't made under (`off`, `restart`, …), for `account` why the change wouldn't only add the crew, or
 * couldn't be made so (`no-entry`: the account has no settings of its own; `keyed`: its own list names a crew
 * by anything but its ID, by its name or `*`, whose settings a new entry for the ID would override; `shared`:
 * it takes its gateway's shared list of crews; `open`: it answers in every crew; `disabled`: in none;
 * `existing`: it has settings for this crew already; `changed`: a scan of its Mac just before the step no
 * longer lists it as the window offered it, on, on this server, reaching this agent from a new crew, with the
 * record's bot; `bound`: a binding gives this crew to another agent; `elsewhere`: OpenClaw's command line on
 * its Mac uses another config file than the one that scan read for its gateway; `old`: its gateway's
 * OpenClaw can't write a setting create-only, `config set --expect-current-absent`, which the check finds),
 * null when OpenClaw's answer couldn't be read.
 * Nothing was written before the `write` step.
 */
export type SoloCrewCrewJoin =
	| {readonly outcome: 'checked' | 'joined'; readonly said: string}
	| {
			readonly outcome: 'stopped';
			readonly step: 'device' | 'gateway' | 'reload-mode' | 'account' | 'dry-run' | 'write' | 'apply' | 'read-back';
			readonly found: string | null;
			readonly said: string;
	  };

/** What the setup step sends after each server call, so a failed setup resumes where it stopped. */
export interface SoloCrewSpriteUpdate {
	readonly name?: string;
	readonly claudeConfig?: string;
	readonly applicationId?: string;
	readonly botId?: string;
	readonly token?: string;
	readonly guildId?: string;
	readonly guildCreated?: boolean;
	readonly channelId?: string;
	readonly ownerId?: string;
	readonly ownerName?: string;
	readonly apiUrl?: string;
	readonly skipPermissions?: boolean;
}

/**
 * What the create-agent flow sends after each server call, so a failed setup resumes where it
 * stopped. Without an id it creates the agent, which then needs a name, a config and a main folder.
 */
export interface SoloCrewAgentUpdate extends Omit<SoloCrewSpriteUpdate, 'guildCreated'> {
	readonly id?: string;
	readonly mainFolder?: string;
	/** Replaces the whole list. */
	readonly extraFolders?: ReadonlyArray<string>;
	/** Only until the agent has its channel, and with its Claude config and main folder there. */
	readonly device?: SoloCrewDevice;
	/** With a config of that harness's in the same save when it changes. */
	readonly harness?: SoloCrewHarness;
	/** In its harness's range (SoloCrewHarnesses); null, or none, for a Claude Code agent. */
	readonly maxSessions?: number | null;
	readonly chatMode?: SoloCrewChatMode;
	/** null clears it: the Claude config's own account. With the model, it has to leave a model that fits it. */
	readonly provider?: SoloCrewProviderId | null;
	/** null clears it. */
	readonly model?: SoloCrewAgentModel | null;
	readonly effort?: SoloCrewEffort;
}

/**
 * What adding a Steward on a device sends after each server call, so a failed setup resumes where it
 * stopped. Without an id it creates the Steward, which then needs its device, a name and a Claude config
 * that device offers.
 */
export interface SoloCrewDeviceStewardUpdate extends Omit<SoloCrewSpriteUpdate, 'guildCreated'> {
	readonly id?: string;
	/** A paired device's ID, the one it is made on: a Steward stays there. */
	readonly device?: SoloCrewDevice;
}

/** Folders under the SoloCrew folder's workspace/, for choosing an agent's main folder. */
export interface SoloCrewFolders {
	/** The workspace/ folder itself. */
	readonly root: string;
	/** Paths relative to root, with / between folders. */
	readonly folders: ReadonlyArray<string>;
	/** More folders may match than the list holds: a narrower filter finds them. */
	readonly truncated: boolean;
}

export interface SoloCrewCheck {
	readonly missing: ReadonlyArray<SoloCrewTool>;
	/** null when claude itself is missing. */
	readonly loggedIn: boolean | null;
	/** `subscriptionType` from `claude auth status` while signed in (max, pro, team…), else null. */
	readonly subscription: string | null;
	readonly pluginInstalled: boolean | null;
	/** What to run in Terminal to sign this config in; for a device, a command that opens it over SSH. */
	readonly loginCommand: string;
	/** On a device only: whether it has Homebrew, which tmux is installed with. */
	readonly homebrew?: boolean;
	/**
	 * On a device only: whether it has git (Apple's Command Line Tools, or another git), which its
	 * SoloCrew folder's history needs; unlike `missing`, nothing waits for it.
	 */
	readonly git?: boolean;
	/** Whether that Mac has LM Studio (~/.lmstudio/bin/lms); nothing is run for it, so a check never starts it. */
	readonly lmStudio: boolean;
	/**
	 * The managed settings there that would keep an agent on another model provider from its channel (the
	 * file that decides), or null while they allow it.
	 */
	readonly providerChannelsBlockedBy: string | null;
}

/** An LLM LM Studio has on a Mac, for an agent there. */
export interface SoloCrewLmStudioModel {
	/** LM Studio's modelKey, which loads it. */
	readonly key: string;
	/** Its displayName. */
	readonly name: string;
}

/** The LLMs LM Studio has on a Mac, as `lms ls` lists them there. */
export interface SoloCrewLmStudioModels {
	/** false: that Mac has no LM Studio. */
	readonly installed: boolean;
	readonly models: ReadonlyArray<SoloCrewLmStudioModel>;
	/** Why the list is empty though LM Studio is there: lms failed, or didn't answer in time. */
	readonly reason: string | null;
}

/** A Codex, Grok or Antigravity config's check; a Claude config's is SoloCrewCheck. */
export interface SoloCrewConfigCheck {
	/** Where the platform's CLI is on that Mac, null when it isn't there. */
	readonly cli: string | null;
	/** Its version (X.Y.Z), null when it wasn't asked or didn't say one. */
	readonly version: string | null;
	/** null when that isn't known: `problem` says why. A config folder that isn't there isn't signed in. */
	readonly signedIn: boolean | null;
	/**
	 * What to run in this Mac's Terminal to sign the config in; for a device, a command that opens it over
	 * SSH. Codex on a device signs in with a device code, which the account has to allow first in ChatGPT's
	 * security settings: the window says so.
	 */
	readonly loginCommand: string;
	/**
	 * `missing-cli`: the CLI isn't on that Mac. `too-old`: an agy before 1.5.28, which can't say whether it
	 * is signed in and isn't asked. `unknown`: what the CLI said isn't one of the answers known.
	 */
	readonly problem: 'missing-cli' | 'too-old' | 'unknown' | null;
}

/**
 * `waiting`: claude is on its way in its window, or waits there for an answer. `starting`: a start
 * of an agent was asked for and isn't over, waiting its turn included, and it has no window of its
 * own yet; there is nothing to answer. `unreachable`: an agent's device doesn't answer, so whether it
 * runs there isn't known.
 */
export type SoloCrewSpriteState = 'running' | 'stopped' | 'waiting' | 'starting' | 'failed' | 'unreachable';

export type SoloCrewProblem =
	| 'not-set-up'
	| 'missing-tools'
	| 'not-logged-in'
	/** No bun on the Mac, and downloading Bun's release, unpacking or running it failed. */
	| 'bun-install-failed'
	| 'plugin-install-failed'
	| 'plugin-incompatible'
	| 'tmux-failed'
	/** A window with the Sprite's or agent's name that isn't its own; it is left alone. */
	| 'window-taken'
	/** Starting threw before tmux, for example a missing plugin file; `reason` says what. */
	| 'start-error'
	/** The agent's device doesn't answer over SSH, or is no longer paired; `reason` says why. */
	| 'device-unreachable'
	/** The API key of the agent's cloud model provider isn't there; `reason` names the provider. */
	| 'provider-key-missing'
	/** Managed settings there turn channels off for an agent on another model provider; `reason` names the file. */
	| 'channels-blocked';

export interface SoloCrewStatus {
	readonly state: SoloCrewSpriteState;
	/** The window's last lines, when it isn't healthy. */
	readonly lastLines: string | null;
	/** Empty while starting: before an agent has a window, any command would open another one. */
	readonly attachCommand: string;
	readonly problem: SoloCrewProblem | null;
	/** The error behind a `start-error`. */
	readonly reason: string | null;
	/** Whether the running claude has --dangerously-skip-permissions; null when claude isn't running. */
	readonly runningWithoutAsking: boolean | null;
	/** With `not-logged-in`: what to run in Terminal to sign the Steward's or agent's config in. */
	readonly loginCommand: string | null;
	/** With `device-unreachable`, when its device didn't answer at all: why (SoloCrewOutOfReach). */
	readonly outOfReach?: SoloCrewOutOfReach;
}

/**
 * Another Mac this one reaches over SSH through Tailscale, as config.json records it. The device
 * installs nothing: it has Remote Login on and this Mac's public key in its authorized_keys.
 */
export interface SoloCrewDeviceRecord {
	/** Made by the macOS app when the device is paired; it names the folder of its key pair. */
	readonly id: string;
	readonly name: string;
	/** Its Tailscale MagicDNS name, or its Tailscale IP when the tailnet has no MagicDNS. */
	readonly address: string;
	/** The account on the device. */
	readonly user: string;
	/** The device's host key fingerprint (SHA256:…), recorded at pairing; later connections require it. */
	readonly hostKey: string;
	/** ISO 8601. */
	readonly pairedAt: string;
}

/** A Mac on this Mac's tailnet, offered for pairing. */
export interface SoloCrewPeer {
	readonly name: string;
	readonly address: string;
	/** Tailscale's stable ID for that Mac; a pairing request names it so the address still means the same Mac. */
	readonly node: string;
	readonly online: boolean;
	/** A device with this address is paired already. */
	readonly paired: boolean;
}

export interface SoloCrewDiscovery {
	/** missing: no Tailscale on this Mac; off: Tailscale isn't running or connected. */
	readonly tailscale: 'missing' | 'off' | 'connected';
	readonly peers: ReadonlyArray<SoloCrewPeer>;
	/** This Mac's account name, the default for the account on the device. */
	readonly user: string;
}

export interface SoloCrewPairRequest {
	/** A peer's address from discovery. */
	readonly address: string;
	/** That peer's node from discovery: when another Mac has the address now, nothing is sent. */
	readonly node: string;
	readonly user: string;
	/** Used for this one pairing, never kept. */
	readonly password: string;
}

export type SoloCrewDeviceProblem =
	/** Not reachable now: asleep, shut down, off Tailscale or out of the network. */
	| 'offline'
	/** Tailscale isn't running or connected on this Mac, so no device can be reached. */
	| 'tailscale-off'
	/** The connection was refused: Remote Login is off on the device. */
	| 'remote-login-off'
	/** Pairing: wrong account or password. Afterwards: the device no longer takes this Mac's key. */
	| 'denied'
	/** Pairing: the password worked but the new key didn't, so nothing was paired. */
	| 'key-refused'
	/** The device doesn't show the host key recorded at pairing: another one, or none is recorded any more. */
	| 'host-key-changed'
	| 'failed';

/** Why this Mac's key line is still on a device. */
export interface SoloCrewKeyLeft {
	readonly problem: SoloCrewDeviceProblem;
	readonly reason: string | null;
}

export type SoloCrewPairing =
	| {readonly outcome: 'paired' | 'already-paired'; readonly device: SoloCrewDeviceRecord}
	| {
			readonly outcome: 'failed';
			readonly problem: SoloCrewDeviceProblem;
			readonly reason: string | null;
			/**
			 * The new key's line may still be on the device (it took the line but not the key, ssh ended
			 * badly around adding it, or this Mac couldn't save the device), and taking it off again wasn't
			 * confirmed.
			 */
			readonly keyLeft?: SoloCrewKeyLeft;
	  };

/** Whether this Mac can reach the device with its key right now. */
export type SoloCrewDeviceReach = 'reachable' | Exclude<SoloCrewDeviceProblem, 'key-refused'>;

/**
 * Why a device didn't answer: `offline` (asleep, shut down, off Tailscale or out of the network), with when
 * Tailscale on this Mac last saw it, or `tailscale-off`. The macOS app asks Tailscale only once ssh has
 * failed: its online flag can lag, so it never skips or shortens a connection.
 */
export type SoloCrewOutOfReach =
	/** `lastSeen`, ISO 8601: while Tailscale lists the device offline and says when it last saw it; else null. */
	| {readonly reach: 'offline'; readonly lastSeen: string | null}
	| {readonly reach: 'tailscale-off'; readonly lastSeen: null};

/** What a device's check found: its reach, and why when it didn't answer (SoloCrewOutOfReach). */
export type SoloCrewDeviceCheck =
	| SoloCrewOutOfReach
	| {readonly reach: Exclude<SoloCrewDeviceReach, SoloCrewOutOfReach['reach']>; readonly lastSeen: null};

// What the error of a device call that found its device out of reach starts with, then that
// SoloCrewOutOfReach as JSON: the window says why from it in its own words, never with ssh's.
const OUT_OF_REACH = 'solocrew:out-of-reach ';
// What Electron's IPC puts before the message of an error a handler threw, as the window gets it.
const IPC_PREFIX = /^Error invoking remote method '[^']+': (Error: )?/;

/** An error's message as the main process's handler threw it, without what Electron's IPC puts before it. */
export function ipcErrorMessage(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).replace(IPC_PREFIX, '');
}

/** The error a device call rejects with when its device didn't answer, which `outOfReachOf` reads back. */
export function outOfReachError(why: SoloCrewOutOfReach): Error {
	return new Error(`${OUT_OF_REACH}${JSON.stringify({reach: why.reach, lastSeen: why.lastSeen})}`);
}

/**
 * Why a device didn't answer, from an error that is outOfReachError's, also as the IPC hands it on; null for
 * any other, such as one whose message only quotes such a line (from what a device printed, say).
 */
export function outOfReachOf(error: unknown): SoloCrewOutOfReach | null {
	const message = ipcErrorMessage(error);
	if (!message.startsWith(OUT_OF_REACH)) return null;
	let parsed: {readonly reach?: unknown; readonly lastSeen?: unknown};
	try {
		// Taken apart below, where JSON's null would throw; any other value but an object has neither field.
		parsed = JSON.parse(message.slice(OUT_OF_REACH.length)) ?? {};
	} catch {
		return null;
	}
	const {reach, lastSeen} = parsed;
	if (reach === 'tailscale-off' && lastSeen === null) return {reach, lastSeen};
	if (reach !== 'offline') return null;
	if (lastSeen === null) return {reach, lastSeen};
	return typeof lastSeen === 'string' && !Number.isNaN(Date.parse(lastSeen)) ? {reach, lastSeen} : null;
}

/**
 * What keeps a device from answering by itself, as it says without an administrator; each part null when it
 * can't tell (a tool missing there, or an answer it can't read).
 */
export interface SoloCrewDeviceSleep {
	/** The minutes without use after which it goes to sleep by itself on power (its AC Power setting); 0: never. */
	readonly sleepMinutes: number | null;
	/** Whether the account this Mac uses there logs in by itself after a restart (automatic login). */
	readonly autoLogin: boolean | null;
	/** Whether FileVault is on there, which keeps any account from logging in by itself. */
	readonly fileVault: boolean | null;
}

/** What keeping a device awake on power came to. */
export interface SoloCrewKeepAwake {
	/**
	 * `done`: it no longer goes to sleep by itself on power (a laptop on battery still does). `wrong-password`:
	 * sudo didn't take the password there, and nothing changed. `not-admin`: the account isn't an administrator
	 * there, and nothing was asked. `unreachable`: ssh turned the login away before the script ran (no
	 * connection, Remote Login off, the key refused, another host key), so nothing changed. `unconfirmed`: it may
	 * have run there, but its answer didn't come back (this Mac's own time limit ended the login, or the
	 * connection dropped while it ran). `failed`: sudo or pmset failed.
	 */
	readonly outcome: 'done' | 'wrong-password' | 'not-admin' | 'unreachable' | 'unconfirmed' | 'failed';
	/** With `unreachable` or `unconfirmed`, ssh's last error line; with `failed`, the last lines of the error output. */
	readonly reason: string | null;
}

/** What installing Homebrew, then tmux, on a device came to. */
export interface SoloCrewHomebrewInstall {
	/**
	 * `wrong-password`: sudo didn't take the password there, and nothing was installed. `not-admin`: the
	 * account isn't an administrator there, and nothing was installed. `busy`: an install of Homebrew or
	 * tmux there, from an earlier try or another Mac, is still running. `unreachable`: ssh couldn't reach the device. `timeout`: no
	 * answer in 30 minutes; the install may still be running there. `failed`: the download, Homebrew's
	 * installer or brew failed.
	 */
	readonly outcome: 'installed' | 'wrong-password' | 'not-admin' | 'busy' | 'unreachable' | 'timeout' | 'failed';
	/** With `unreachable`, ssh's last error line; with `failed`, the last lines of the error output. */
	readonly reason: string | null;
}

// 1 to 40 ASCII letters, digits, - and _, not starting with -: a folder name every shell and file system
// there takes as it is.
const CONFIG_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,39}$/;

/**
 * Whether `value` is a config name: a config the app manages is a folder of that name in a SoloCrew
 * folder's harness/<platform>/, harness/claude/steward (the SoloCrew folder's own) among them, and configs
 * with one name, on any platform, share their instructions and skills.
 */
export function isConfigName(value: unknown): value is string {
	return typeof value === 'string' && CONFIG_NAME.test(value);
}

/**
 * Whether the Mac app makes harness/<platform>/<name> in a SoloCrew folder, on this Mac or a device, for a
 * new config, as the form and the main process both check it. Not steward, in any case (macOS's file system
 * ignores case by default), for any platform: that is only Claude's, the SoloCrew folder's own config, which
 * every Mac offers already.
 */
export function isNewConfigName(value: unknown): value is string {
	return isConfigName(value) && value.toLowerCase() !== 'steward';
}

/**
 * Whether the Mac app makes workspace/<value>/ for a new main folder, as the form and the main process
 * both check it: one to eight folder names joined by '/', so no empty part, '.', '..' or absolute path.
 * Each name is trimmed, 80 characters at most, without a control character, and not hidden.
 */
export function isFolderPath(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const names = value.split('/');
	return (
		names.length <= 8 &&
		names.every(
			(name) =>
				name !== '' && name === name.trim() && name.length <= 80 && !/\p{Cc}/u.test(name) && !name.startsWith('.'),
		)
	);
}

/**
 * What making a config on this Mac or a device came to. `created`: the folder was made there. `exists`: a
 * folder of that name is there already, and is the one to choose. Either way `configs` is what that Mac
 * offers now for that platform, `config` among them. `unreachable`: ssh couldn't reach the device.
 * `failed`: the folder (or a Grok config's config.toml) couldn't be made there.
 */
export type SoloCrewNewConfig =
	| {
			readonly outcome: 'created' | 'exists';
			readonly config: string;
			readonly configs: ReadonlyArray<string>;
	  }
	| {
			readonly outcome: 'unreachable' | 'failed';
			/** ssh's or mkdir's last error line. */
			readonly reason: string;
	  };

/**
 * A managed config's instructions file (CLAUDE.md, AGENTS.md or .gemini/AGENTS.md) next to its sources.
 * `current`: what the app writes. `stale`: the app would write something else now (or remove it, or adopt
 * one someone else wrote into the name's own part). `edited`: someone else wrote it, or changed it since
 * the app did, so the app leaves it; also one whose folder in the config (.gemini/) leads elsewhere, which
 * stays as it is even when SoloCrew's is asked for. `none`: no file and nothing to write.
 */
export type SoloCrewInstructionsState = 'current' | 'stale' | 'edited' | 'none';

/**
 * A skill of a managed config. `linked`: its link is there. `missing`: its source is on that Mac and
 * nothing is at its name yet. `not-here`: its source isn't on that Mac (a device, until the SoloCrew
 * folder's sync brings it). `conflict`: something else is at its name, which the app leaves.
 */
export type SoloCrewSkillState = 'linked' | 'missing' | 'not-here' | 'conflict';

export interface SoloCrewSkill {
	readonly skill: string;
	readonly state: SoloCrewSkillState;
}

/** Who uses a config: `steward`, this Mac's (ID `local`) or a Steward on a device (its ID), or an `agent`. */
export interface SoloCrewConfigUser {
	readonly kind: 'steward' | 'agent';
	readonly id: string;
	readonly name: string;
}

/** A config a Mac offers. */
export interface SoloCrewConfigEntry {
	readonly path: string;
	readonly platform: SoloCrewPlatform;
	/** Its name while the app manages it (a folder of the SoloCrew folder's harness/<platform>/), else null. */
	readonly name: string | null;
	/** Whether the folder is there. */
	readonly exists: boolean;
	/** null for a config the app doesn't manage. */
	readonly instructions: SoloCrewInstructionsState | null;
	/** null for a config the app doesn't manage. */
	readonly skills: ReadonlyArray<SoloCrewSkill> | null;
	readonly usedBy: ReadonlyArray<SoloCrewConfigUser>;
}

/** A Mac's configs, or why they couldn't be read: ssh's or the script's last line. */
export type SoloCrewConfigs =
	| {readonly outcome: 'listed'; readonly configs: ReadonlyArray<SoloCrewConfigEntry>}
	| {readonly outcome: 'unreachable' | 'failed'; readonly reason: string};

export interface SoloCrewConfigName {
	readonly name: string;
	/** configs/<name>/ has an own part or a skill. */
	readonly shared: boolean;
}

/** A part of the instructions: configs/INSTRUCTIONS.md, or configs/<name>/INSTRUCTIONS.md, in the SoloCrew folder. */
export interface SoloCrewInstructions {
	readonly text: string;
	/** The SHA-256 of the bytes read; null while the file is missing. */
	readonly revision: string | null;
}

export interface SoloCrewInstructionsSave {
	/** null: the shared part. */
	readonly name: string | null;
	/**
	 * UTF-8, 256 KB at most, without NUL. Empty removes the shared part's file, and leaves a name's own part
	 * an empty file: no own part on purpose, so an instructions file someone wrote isn't adopted into it.
	 */
	readonly text: string;
	/** The revision the text was edited from. */
	readonly revision: string | null;
	/**
	 * The SoloCrew folder the text was edited for (the state's `workspace`): a save for any other than the one now
	 * set is refused, as the window may still hold a draft for the folder it had.
	 */
	readonly workspace: string;
}

/** What applying configs came to on one Mac. */
export interface SoloCrewConfigApplied {
	/** `local` or a paired device's ID. */
	readonly device: SoloCrewDevice;
	/** `unreachable`: ssh couldn't reach the device. `failed`: reading or writing failed there, `reason` says why. */
	readonly outcome: 'applied' | 'unreachable' | 'failed';
	readonly reason: string | null;
	/** The configs applied, as `configs` lists them now. */
	readonly configs: ReadonlyArray<SoloCrewConfigEntry>;
}

/** A part saved, with what each Mac's apply came to; or `changed` since its revision, with what is there now. */
export type SoloCrewInstructionsSaved =
	| {
			readonly outcome: 'saved';
			readonly revision: string | null;
			readonly applied: ReadonlyArray<SoloCrewConfigApplied>;
	  }
	| ({readonly outcome: 'changed'} & SoloCrewInstructions);

export interface SoloCrewApplyOptions {
	/** That Mac's configs only: `local` or a paired device's ID. Without it, every Mac's. */
	readonly device?: SoloCrewDevice;
	/**
	 * Each of `platform`'s instructions files that someone else wrote or changed is put aside as
	 * <file>.edited-<time> (CLAUDE.md.edited-<time>, say), and SoloCrew's is written; the other platforms'
	 * stay as they are.
	 */
	readonly replaceEdited?: boolean;
	/**
	 * The platform whose edited instructions files `replaceEdited` puts aside and replaces: Claude Code's when
	 * not given, as the Configs tab asks about CLAUDE.md. Every platform's configs are applied either way.
	 */
	readonly platform?: SoloCrewPlatform;
}

// 1 to 64 capital letters, digits and _, starting with a letter: a file name on every Mac, and a word the
// window script reads as it is.
const KEY_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** Whether `value` is a key's name, as the form and the main process both check it. */
export function isKeyName(value: unknown): value is string {
	return typeof value === 'string' && KEY_NAME.test(value);
}

/** The most a key's value holds, in UTF-8 bytes. */
export const MAX_KEY_BYTES = 8192;

/**
 * Whether `value` is a key's value as the app keeps it, checked by the form and the main process alike: 1 to
 * 8,192 bytes of UTF-8, without a NUL or a line break, which the window script couldn't export as typed.
 */
export function isKeyValue(value: unknown): value is string {
	if (typeof value !== 'string' || value === '' || /[\0\n\r]/.test(value)) return false;
	const bytes = new TextEncoder().encode(value);
	// A lone surrogate has no UTF-8 form: it would be kept as U+FFFD, not as typed. ignoreBOM keeps a leading
	// U+FEFF, which TextDecoder otherwise drops, so a value that starts with one still reads back as typed.
	return bytes.length <= MAX_KEY_BYTES && new TextDecoder('utf-8', {ignoreBOM: true}).decode(bytes) === value;
}

/** A key on one Mac: `set`, that Mac holds it; `missing`, it doesn't. */
export interface SoloCrewKeyHeld {
	readonly key: string;
	readonly state: 'set' | 'missing';
}

/** Which of the keys asked about a Mac holds, or why it couldn't say: ssh's or the script's last line. */
export type SoloCrewKeysOn =
	| {readonly outcome: 'listed'; readonly keys: ReadonlyArray<SoloCrewKeyHeld>}
	| {readonly outcome: 'unreachable' | 'failed'; readonly reason: string};

/** What setting or removing a key came to on one Mac. */
export interface SoloCrewKeyChange {
	/** `local` or a paired device's ID. */
	readonly device: SoloCrewDevice;
	/**
	 * `set`: that Mac holds the new value. `removed`: it doesn't hold the key any more. `missing`: it didn't
	 * hold the key, so the new value wasn't sent there; a start there that needs it copies it. `unreachable`:
	 * ssh couldn't reach the device. `failed`: writing or removing failed there; `reason` says why.
	 */
	readonly outcome: 'set' | 'removed' | 'missing' | 'unreachable' | 'failed';
	readonly reason: string | null;
}

/** How Claude Code reaches an MCP server: over HTTP, server-sent events, or a program it starts. */
export type SoloCrewConnectorTransport = 'http' | 'sse' | 'stdio';

/**
 * Whose a server a config reaches is: `solocrew`, in the name's list and written there by the app; `user`,
 * one of the user's own user-scope servers; `plugin`, a plugin's; `claude.ai`, a connector of the
 * config's claude.ai account.
 */
export type SoloCrewConnectorSource = 'solocrew' | 'user' | 'plugin' | 'claude.ai';

/**
 * What `claude mcp list` says of a server. `not-checked`: Claude Code didn't start it (a program, in a
 * folder it doesn't trust). `pending-approval`: it waits for the user to approve it in Claude Code.
 */
export type SoloCrewConnectorStatus = 'connected' | 'needs-sign-in' | 'failed' | 'not-checked' | 'pending-approval';

/** A server Claude Code reaches from a config, never its full address: that can hold a token. */
export interface SoloCrewConnectorServer {
	readonly name: string;
	readonly source: SoloCrewConnectorSource;
	/** With `plugin`, the plugin's name, else null. */
	readonly plugin: string | null;
	readonly transport: SoloCrewConnectorTransport;
	/** An http or sse server's scheme and host, or the file name of a program's command. */
	readonly host: string;
	readonly status: SoloCrewConnectorStatus;
	/** With `failed`, why, with any address and anything after a `?` or `#` taken out; else null. */
	readonly reason: string | null;
}

/**
 * A connector of a config name's list, as a config the app manages has it. `written`: there as the app
 * writes it. `conflict`: a server of the user's own has its name there, which the app leaves. `missing`:
 * not written there yet, or written as the list had it before; the next apply writes it.
 */
export interface SoloCrewConnectorEntry {
	readonly name: string;
	readonly transport: SoloCrewConnectorTransport;
	/** As SoloCrewConnectorServer's `host`. */
	readonly host: string;
	/** The catalog ID it was added from, or null. */
	readonly catalog: string | null;
	readonly state: 'written' | 'conflict' | 'missing';
	/** The keys (`${NAME}` in its address, command, args, headers or env) it needs, in name order. */
	readonly keys: ReadonlyArray<string>;
}

/**
 * The servers one config reaches on its Mac, and for a config the app manages, its name's list there
 * (`connectors`, else null) and what of the list was skipped (`problems`, an entry that breaks its rules);
 * or why they couldn't be read: ssh's or claude's last line.
 */
export type SoloCrewConnectors =
	| {
			readonly outcome: 'listed';
			readonly servers: ReadonlyArray<SoloCrewConnectorServer>;
			readonly connectors: ReadonlyArray<SoloCrewConnectorEntry> | null;
			readonly problems: ReadonlyArray<string>;
	  }
	| {readonly outcome: 'unreachable' | 'failed'; readonly reason: string};

/**
 * What to add to a config name's list: a catalog connector (`variable`, its blank's value, when it has
 * one), or text, read and never run: an https address, a JSON server entry as Claude Code's mcpServers
 * holds them, or one `claude mcp add …` line. `name` names a connector the text doesn't.
 */
export type SoloCrewConnectorInput =
	| {readonly catalog: string; readonly variable?: string}
	| {readonly text: string; readonly name?: string};

/**
 * A list changed and applied, with what each Mac's apply came to; or why it wasn't changed. One exception: an
 * adoption whose record couldn't be written there is `refused` with its entry on the list already, unapplied;
 * adopting it again records it, so the window reads the list again after a refused adoption.
 */
export type SoloCrewConnectorChange =
	| {readonly outcome: 'saved'; readonly applied: ReadonlyArray<SoloCrewConfigApplied>}
	| {readonly outcome: 'refused'; readonly reason: string};

/**
 * What adding an input would add to a config name's list, as the window may show it before Add: its name, transport,
 * host (as SoloCrewConnectorServer's) and the keys it needs, never its whole address or a value; or why the add would
 * be refused.
 */
export type SoloCrewConnectorPreview =
	| {
			readonly outcome: 'understood';
			readonly name: string;
			readonly transport: SoloCrewConnectorTransport;
			readonly host: string;
			readonly keys: ReadonlyArray<string>;
	  }
	| {readonly outcome: 'refused'; readonly reason: string};

/** A sign-in begun: the address to open in the browser, and the port its redirect comes back to. */
export interface SoloCrewConnectorLogin {
	readonly loginId: string;
	readonly url: string;
	readonly port: number;
	/**
	 * On a device whose port couldn't be listened on here: the window asks for the address the browser shows
	 * after authorizing, for `pasteConnectorLogin`.
	 */
	readonly needsPaste: boolean;
}

/**
 * A sign-in's state. `signed-in`: claude ended well; the connectors read again say so. `failed`: claude's
 * last line, or ssh's, says why. `expired`: not done in 10 minutes.
 */
export interface SoloCrewConnectorLoginStatus {
	readonly state: 'waiting' | 'signed-in' | 'failed' | 'cancelled' | 'expired';
	readonly reason: string | null;
}

/** What removing a device did. */
export interface SoloCrewRemoval {
	/** The devices left. */
	readonly devices: ReadonlyArray<SoloCrewDeviceRecord>;
	/** Why this Mac's key line is still on the device, null when it came off or wasn't there. */
	readonly keyLeft: SoloCrewKeyLeft | null;
}

export interface SoloCrewDesktopAPI {
	state(): Promise<SoloCrewState>;
	chooseWorkspace(): Promise<SoloCrewState>;
	addClaudeConfig(): Promise<SoloCrewState>;
	/** Checks a Claude config on this Mac, or on a paired device (one `deviceClaudeConfigs` offers). */
	check(claudeConfig: string, device?: SoloCrewDevice): Promise<SoloCrewCheck>;
	saveSprite(update: SoloCrewSpriteUpdate): Promise<SoloCrewState>;
	status(): Promise<SoloCrewStatus>;
	start(): Promise<SoloCrewStatus>;
	stop(): Promise<SoloCrewStatus>;
	restart(): Promise<SoloCrewStatus>;
	/** Creates the agent when the update has no id, else merges into it; returns the saved agent. */
	saveAgent(update: SoloCrewAgentUpdate): Promise<SoloCrewAgent>;
	agentStatus(id: string): Promise<SoloCrewStatus>;
	startAgent(id: string): Promise<SoloCrewStatus>;
	stopAgent(id: string): Promise<SoloCrewStatus>;
	restartAgent(id: string): Promise<SoloCrewStatus>;
	/**
	 * Folders under workspace/ at any depth, those whose relative path contains `filter` (any case). With
	 * a device, under ~/SoloCrew/workspace/ there; the same goes for the next three.
	 */
	listFolders(filter?: string, device?: SoloCrewDevice): Promise<SoloCrewFolders>;
	/** Whether saving takes this as an agent's main folder: a folder inside workspace/ now. */
	isMainFolder(folder: string, device?: SoloCrewDevice): Promise<boolean>;
	/**
	 * Creates workspace/<name>/ with its parents, or leaves the one already there untouched, and returns
	 * its path under workspace/, for a link there the folder it leads to. `name` is one isFolderPath takes.
	 * One that isn't a folder inside workspace/ once links are resolved is refused, with what was made for
	 * it taken back.
	 */
	createFolder(name: string, device?: SoloCrewDevice): Promise<string>;
	/**
	 * Removes the folders of workspace/<name>/ that createFolder last made for it, the deepest first, each
	 * while no agent has it and it is still empty; a folder that was there already stays. For a setup
	 * whose first save failed.
	 */
	removeFolder(name: string, device?: SoloCrewDevice): Promise<void>;
	/** A folder picker for an extra folder, which may be anywhere; null when cancelled. */
	chooseExtraFolder(): Promise<string | null>;
	/** The paired devices. */
	devices(): Promise<ReadonlyArray<SoloCrewDeviceRecord>>;
	/** The Macs on this Mac's tailnet. */
	discoverDevices(): Promise<SoloCrewDiscovery>;
	/** Pairs a Mac from discovery with one password login; a paired address gives its device back. */
	pairDevice(request: SoloCrewPairRequest): Promise<SoloCrewPairing>;
	/** A key-only SSH check with a short timeout; when the device doesn't answer, why, as Tailscale on this Mac sees it. */
	checkDevice(id: string): Promise<SoloCrewDeviceCheck>;
	/**
	 * Takes this Mac's key off the device when it answers, then forgets the device either way; says
	 * why when the key line stayed on it.
	 */
	removeDevice(id: string): Promise<SoloCrewRemoval>;
	/**
	 * The Claude configs a device offers an agent or its Steward: its SoloCrew folder's own (listed before
	 * it exists), ~/.claude and the other folders in ~/SoloCrew/harness/claude/ there, and those its agents
	 * and its Steward use.
	 */
	deviceClaudeConfigs(device: string): Promise<ReadonlyArray<string>>;
	/** Whether `folder`, an absolute path, is a folder on the device: an extra folder typed in. */
	isDeviceFolder(device: string, folder: string): Promise<boolean>;
	/**
	 * Claude Code with Anthropic's native installer, or tmux or git with Homebrew, on a device over SSH;
	 * fails with the installer's or ssh's last error line.
	 */
	installOnDevice(device: string, tool: SoloCrewDeviceTool): Promise<void>;
	/**
	 * Homebrew with its official installer (and Apple's Command Line Tools when missing), then tmux, on a
	 * device over SSH. `password` is the device account's, for sudo there: used for this one install,
	 * never kept.
	 */
	installHomebrewOnDevice(device: string, password: string): Promise<SoloCrewHomebrewInstall>;
	/**
	 * Makes ~/SoloCrew/harness/<platform>/<name> on a device (0700) for a config of its own, or with `local`
	 * <SoloCrew folder>/harness/<platform>/<name> on this Mac, unless a folder of that name is there, and
	 * reads that platform's configs there again; then writes the name's instructions and skills into it. A
	 * Grok config gets a config.toml turning Grok's Claude Code and Cursor compatibility off, unless one is
	 * there. `platform` is `claude` when not given. Fails for a name isNewConfigName doesn't take, or a
	 * platform it doesn't know, before anything runs there.
	 */
	newDeviceConfig(device: SoloCrewDevice, name: string, platform?: SoloCrewPlatform): Promise<SoloCrewNewConfig>;
	/**
	 * Creates a Steward on a device when the update has no id, else merges into it; returns the saved
	 * Steward. Its permission choice alone is `{id, skipPermissions}`.
	 */
	saveDeviceSteward(update: SoloCrewDeviceStewardUpdate): Promise<SoloCrewDeviceSteward>;
	deviceStewardStatus(id: string): Promise<SoloCrewStatus>;
	startDeviceSteward(id: string): Promise<SoloCrewStatus>;
	stopDeviceSteward(id: string): Promise<SoloCrewStatus>;
	restartDeviceSteward(id: string): Promise<SoloCrewStatus>;
	/** Marks this Mac's Steward (`local`) or a device Steward (its ID) resident, or none (null). */
	setResident(resident: string | null): Promise<SoloCrewState>;
	/**
	 * Lists the OpenClaw and Hermes gateways that user LaunchAgents start on this Mac (`local`) or a paired
	 * device, and their agents, reading their files there without changing anything. `apiUrl` is the server
	 * the window is signed in to, for each Discord account's `onThisServer` (null: none is).
	 */
	scanAgents(device: SoloCrewDevice, apiUrl: string | null): Promise<SoloCrewScan>;
	/**
	 * Records the picked agents (1 to 50) as claimed, from a scan of that Mac the macOS app makes again: a
	 * pick that scan doesn't list, or a Mac it can't scan, refuses the whole call. One already claimed stays.
	 */
	claimAgents(device: SoloCrewDevice, picks: ReadonlyArray<SoloCrewClaimPick>): Promise<SoloCrewState>;
	/** Forgets a claimed agent's record; nothing on its Mac changes, a crew it was added to included. */
	unclaimAgent(id: string): Promise<SoloCrewState>;
	/**
	 * Saves what adding a claimed OpenClaw agent to a crew has so far on its record; refused once the owner,
	 * server, or the account, bot and crew of a channel made would change.
	 */
	saveClaim(id: string, update: SoloCrewClaimUpdate): Promise<SoloCrewState>;
	/**
	 * Adds the record's crew to its OpenClaw account's allowed crews on its Mac, with OpenClaw's own CLI and
	 * the gateway's own command line; with `dryRun`, only checks: the gateway's reload mode, that the change
	 * would only add the crew for the account, and OpenClaw's dry run of it, with a stand-in for a channel not
	 * made yet. Everything comes from the record, which needs its account, owner and crew saved.
	 */
	joinCrewOnDevice(id: string, options: {readonly dryRun: boolean}): Promise<SoloCrewCrewJoin>;
	/**
	 * Opens Apple's installer for the Command Line Tools, which include git, and returns at once: it runs
	 * in a window of its own. Fails with what `xcode-select --install` said.
	 */
	installGit(): Promise<void>;
	/** Makes a device's SoloCrew folder's history unless it is there, and says whether it is. */
	deviceGit(device: string): Promise<SoloCrewGit>;
	/** When a device goes to sleep by itself, and whether its account logs in by itself after a restart. */
	deviceSleep(device: string): Promise<SoloCrewDeviceSleep>;
	/**
	 * Keeps a device from going to sleep by itself while it's on power (`pmset -c sleep 0` as root there).
	 * `password` is the device account's, for sudo there: used for this one change, never kept.
	 */
	keepDeviceAwake(device: string, password: string): Promise<SoloCrewKeepAwake>;
	/**
	 * The configs a Mac offers (`local`, or a paired device's ID), Claude's first, then Codex's, Grok's and
	 * Antigravity's (the platform's own folder in the home when it is there, then those in the SoloCrew
	 * folder's harness/<platform>/), each with its platform, what the app makes of it when it manages it,
	 * and who uses it. Whether one is signed in is `check`'s for Claude, `checkConfig`'s for the others.
	 */
	configs(device: SoloCrewDevice): Promise<SoloCrewConfigs>;
	/** Every config name the app knows, for giving a config one already in use. */
	configNames(): Promise<ReadonlyArray<SoloCrewConfigName>>;
	/** A name's own part, or with null the shared part. */
	configInstructions(name: string | null): Promise<SoloCrewInstructions>;
	/**
	 * Saves a part unless it changed since its revision was read, then writes it into the configs it goes in; refused
	 * when the SoloCrew folder is no longer the one the text was edited for.
	 */
	saveConfigInstructions(save: SoloCrewInstructionsSave): Promise<SoloCrewInstructionsSaved>;
	/**
	 * Writes a name's instructions and skills into its configs, every platform's, and its connectors into its
	 * Claude configs, on one Mac or on every one.
	 */
	applyConfig(name: string, options?: SoloCrewApplyOptions): Promise<ReadonlyArray<SoloCrewConfigApplied>>;
	/** The names of the keys this Mac holds, never a value. */
	keys(): Promise<ReadonlyArray<string>>;
	/**
	 * Keeps `value` as key `key` on this Mac, then sends it to every paired Mac that answers and holds that key
	 * already, so a replaced key reaches the Macs that use it: each Mac's outcome, this Mac's first. A name
	 * isKeyName refuses, or a value isKeyValue refuses, is refused before anything is written, by an error that
	 * never repeats the value. The window clears the value from its state as it makes the call, whatever comes
	 * back.
	 */
	setKey(key: string, value: string): Promise<ReadonlyArray<SoloCrewKeyChange>>;
	/**
	 * Removes the key from this Mac and from every paired Mac that answers: each Mac's outcome, this Mac's first.
	 * Whether a key is still in use is for the code that uses it to check.
	 */
	removeKey(key: string): Promise<ReadonlyArray<SoloCrewKeyChange>>;
	/** For each of `keys` (100 at most), whether that Mac, `local` or a paired device, holds it. */
	keysOn(device: SoloCrewDevice, keys: ReadonlyArray<string>): Promise<SoloCrewKeysOn>;
	/**
	 * Checks a Codex, Grok or Antigravity config `configs` lists, on this Mac or a paired device: where its
	 * CLI is, its version, whether it is signed in, and the command that signs it in. Claude's are `check`'s.
	 */
	checkConfig(
		platform: Exclude<SoloCrewPlatform, 'claude'>,
		path: string,
		device?: SoloCrewDevice,
	): Promise<SoloCrewConfigCheck>;
	/** The LLMs LM Studio has on this Mac (`local`) or a paired device, for an agent there; 15 seconds at most. */
	lmStudioModels(device: SoloCrewDevice): Promise<SoloCrewLmStudioModels>;
	/** Whether this Mac's GitHub CLI is signed in, as whom, and may make repositories. */
	github(): Promise<SoloCrewGitHub>;
	/** Where the SoloCrew folder syncs to, and what its sync last did. */
	workspaceSync(): Promise<SoloCrewWorkspaceSync>;
	/**
	 * Connects the SoloCrew folder to the private GitHub repository `repository`, a name under the signed-in
	 * account; with none, goes on with the one being connected (or adds this Mac's key to it again), else
	 * the default one.
	 */
	connectWorkspace(repository?: string): Promise<SoloCrewConnect>;
	/** The servers one config (one `configs` lists) reaches on its Mac, with its name's list there when managed. */
	connectors(device: SoloCrewDevice, config: string): Promise<SoloCrewConnectors>;
	/** Adds a connector to a config name's list, then applies the name's configs. */
	addConnector(name: string, input: SoloCrewConnectorInput): Promise<SoloCrewConnectorChange>;
	/** What addConnector would make of `input`, checked as it checks it, with nothing written. */
	previewConnector(name: string, input: SoloCrewConnectorInput): Promise<SoloCrewConnectorPreview>;
	/** Takes a connector off a config name's list, then applies the name's configs, so it goes from each. */
	removeConnector(name: string, connector: string): Promise<SoloCrewConnectorChange>;
	/** Puts a server of the user's own in a managed config into its name's list, recorded as the app's there. */
	adoptConnector(device: SoloCrewDevice, config: string, server: string): Promise<SoloCrewConnectorChange>;
	/** Starts Claude Code's sign-in to a server of a config; fails with claude's or ssh's last line. */
	startConnectorLogin(device: SoloCrewDevice, config: string, server: string): Promise<SoloCrewConnectorLogin>;
	/** Opens a waiting sign-in's address in the browser. */
	openConnectorLogin(loginId: string): Promise<void>;
	/** Hands a sign-in the address the browser showed after authorizing; refused unless it is its redirect. */
	pasteConnectorLogin(loginId: string, url: string): Promise<SoloCrewConnectorLoginStatus>;
	connectorLoginStatus(loginId: string): Promise<SoloCrewConnectorLoginStatus>;
	cancelConnectorLogin(loginId: string): Promise<SoloCrewConnectorLoginStatus>;
}

// fork: the SoloCrew folder's sync with a private GitHub repository (SoloCrewSync).

/**
 * Whether this Mac is signed in to GitHub with the GitHub CLI (gh), whose sign-in makes the SoloCrew
 * folder's private repository and adds each Mac's key to it. `missing`: gh isn't installed. `signed-out`:
 * gh has no working sign-in for github.com. `no-repo-scope`: signed in, without the `repo` scope making a
 * repository needs. `failed`: gh couldn't say (GitHub didn't answer, or gh is too old); `reason` says why.
 */
export type SoloCrewGitHub =
	| {readonly state: 'missing' | 'signed-out'}
	| {readonly state: 'no-repo-scope' | 'signed-in'; readonly account: string}
	| {readonly state: 'failed'; readonly reason: string};

/** The SoloCrew folder's GitHub repository, as config.json records it, and how far connecting it got. */
export interface SoloCrewWorkspaceRemote {
	/** The GitHub account it was connected with. */
	readonly account: string;
	/** `owner/name`. */
	readonly repository: string;
	/** `repository`: it is there; `key`: this Mac's deploy key is on it; `connected`: the folder was pushed. */
	readonly state: 'repository' | 'key' | 'connected';
}

/**
 * Why the sync leaves a path out on this Mac. `repository`: a folder with a .git of its own. `large`: a
 * file over 100 MB. `key`: a file named as keys and sign-ins are. `config`: a Claude config the app knows,
 * inside the SoloCrew folder outside harness/claude/. `secret`: a config's settings.json with values in its
 * env, which stay on this Mac. `rule`: one a rule left out until another Mac's change to a .gitignore
 * stopped it, or a tracked one the folder's built-in rules leave out (committed by hand, say), kept here.
 */
export type SoloCrewLeftOut = 'repository' | 'large' | 'key' | 'config' | 'secret' | 'rule';
export const SOLOCREW_LEFT_OUT: ReadonlyArray<SoloCrewLeftOut> = [
	'repository',
	'large',
	'key',
	'config',
	'secret',
	'rule',
];

/** What holds the sync's merge back, and this Mac's commits with it, by why; each empty while nothing does. */
export interface SoloCrewSyncHeld {
	/** Paths the other Macs added where this Mac has something of its own: a file, a clone, a config folder. */
	readonly inTheWay: ReadonlyArray<string>;
	/** Paths this Mac keeps at its last committed version (too big, an env, a config) the other Macs changed. */
	readonly kept: ReadonlyArray<string>;
	/** Paths the other Macs changed that this Mac can't write: locked in Finder, or in a folder it can't write. */
	readonly locked: ReadonlyArray<string>;
}

/** What the SoloCrew folder's last sync did, from its status file. */
export interface SoloCrewSyncStatus {
	/** When the last run started (ISO). */
	readonly lastRun: string;
	/** When the last run that ended well ended, null before one did. */
	readonly lastSuccess: string | null;
	/** Why the last run failed, one line; null when it ended well. */
	readonly lastError: string | null;
	/**
	 * Whether GitHub turned this Mac's key away at the last run: it deletes a deploy key when the GitHub CLI
	 * sign-in that added it is revoked, and connecting again adds it back.
	 */
	readonly keyRefused: boolean;
	/** The paths, relative to the SoloCrew folder, the sync leaves out on this Mac, by why. */
	readonly leftOut: Readonly<Record<SoloCrewLeftOut, ReadonlyArray<string>>>;
	/** What holds the merge back this round; this Mac's commits wait with it. */
	readonly held: SoloCrewSyncHeld;
	/** The conflict copies the last run that made any made, relative to the SoloCrew folder. */
	readonly conflicts: ReadonlyArray<string>;
}

export interface SoloCrewWorkspaceSync {
	/** null while the folder isn't connected to GitHub, nor being connected. */
	readonly remote: SoloCrewWorkspaceRemote | null;
	/** null before the sync first ran. */
	readonly status: SoloCrewSyncStatus | null;
}

/**
 * What connecting the SoloCrew folder to GitHub came to. `not-empty`: the repository has something in it
 * already; `public`: it is public. Either way nothing was done, and another name may be tried. `failed`:
 * a step failed; trying again continues from it.
 */
export type SoloCrewConnect =
	| {readonly outcome: 'connected'}
	| {readonly outcome: 'not-empty' | 'public'; readonly repository: string}
	| {readonly outcome: 'failed'; readonly reason: string};

// A GitHub repository's name: letters, digits, ., - and _, 100 at most.
const REPOSITORY_NAME = /^[A-Za-z0-9._-]{1,100}$/;
// A GitHub login: letters, digits and inner hyphens, 39 at most.
const GITHUB_ACCOUNT = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/**
 * Whether GitHub takes `value` as a new repository's name as it is, as the form and the main process both
 * check it: not . or .., nor ending in .git.
 */
export function isRepositoryName(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		REPOSITORY_NAME.test(value) &&
		value !== '.' &&
		value !== '..' &&
		!value.toLowerCase().endsWith('.git')
	);
}

export function isGitHubAccount(value: unknown): value is string {
	return typeof value === 'string' && GITHUB_ACCOUNT.test(value);
}

/** `owner/name`, as GitHub names a repository. */
export function isRepositoryFullName(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const [owner, name, ...rest] = value.split('/');
	return rest.length === 0 && isGitHubAccount(owner) && isRepositoryName(name);
}
