// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's own settings, the workspace folder, the default Sprite (a Claude Code
// session in tmux that talks to the server through Claude's Discord channel plugin) and the
// agents, more such sessions, each with a bot of its own. Only the macOS app exposes this API;
// the web app shows the settings button only when it exists.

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
	createFolder: 'solocrew:create-folder',
	chooseExtraFolder: 'solocrew:choose-extra-folder',
} as const;

/** What the user installs; the macOS app fetches bun itself when the Mac has none. */
export type SoloCrewTool = 'tmux' | 'claude';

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

/** What runs an agent; Claude Code is the only one so far. */
export type SoloCrewHarness = 'claude';

/** Where an agent runs; this Mac is the only choice so far. */
export type SoloCrewDevice = 'local';

/** An agent as config.json records it. Like the Sprite's, its bot token is kept only in its state folder. */
export interface SoloCrewAgentRecord {
	/** Made by the macOS app when the agent is first saved; it names the agent's state folder. */
	readonly id: string;
	readonly name: string;
	readonly harness: SoloCrewHarness;
	readonly claudeConfig: string;
	/** A folder inside the SoloCrew folder's workspace/, where claude runs. */
	readonly mainFolder: string;
	/** Folders anywhere on the Mac, each passed to claude with --add-dir. */
	readonly extraFolders: ReadonlyArray<string>;
	readonly device: SoloCrewDevice;
	readonly applicationId: string | null;
	readonly botId: string | null;
	/** The crew the agent's bot was added to. */
	readonly guildId: string | null;
	readonly channelId: string | null;
	/** Once a bot is recorded, the owner and the server stay those it was made for. */
	readonly ownerId: string | null;
	readonly ownerName: string | null;
	readonly apiUrl: string | null;
	/** Starts claude with --dangerously-skip-permissions: it never asks before acting. */
	readonly skipPermissions: boolean;
}

export interface SoloCrewAgent extends SoloCrewAgentRecord {
	readonly hasToken: boolean;
}

export interface SoloCrewState {
	readonly workspace: string;
	readonly claudeConfigs: ReadonlyArray<string>;
	readonly sprite: SoloCrewSprite | null;
	readonly agents: ReadonlyArray<SoloCrewAgent>;
}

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
export interface SoloCrewAgentUpdate {
	readonly id?: string;
	readonly name?: string;
	readonly claudeConfig?: string;
	readonly mainFolder?: string;
	/** Replaces the whole list. */
	readonly extraFolders?: ReadonlyArray<string>;
	readonly applicationId?: string;
	readonly botId?: string;
	readonly token?: string;
	readonly guildId?: string;
	readonly channelId?: string;
	readonly ownerId?: string;
	readonly ownerName?: string;
	readonly apiUrl?: string;
	readonly skipPermissions?: boolean;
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
	readonly pluginInstalled: boolean | null;
	/** What to run in Terminal to sign this config in. */
	readonly loginCommand: string;
}

export type SoloCrewSpriteState = 'running' | 'stopped' | 'waiting' | 'failed';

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
	| 'start-error';

export interface SoloCrewStatus {
	readonly state: SoloCrewSpriteState;
	/** The window's last lines, when it isn't healthy. */
	readonly lastLines: string | null;
	readonly attachCommand: string;
	readonly problem: SoloCrewProblem | null;
	/** The error behind a `start-error`. */
	readonly reason: string | null;
	/** Whether the running claude has --dangerously-skip-permissions; null when claude isn't running. */
	readonly runningWithoutAsking: boolean | null;
	/** With `not-logged-in`: what to run in Terminal to sign the Steward's or agent's config in. */
	readonly loginCommand: string | null;
}

export interface SoloCrewDesktopAPI {
	state(): Promise<SoloCrewState>;
	chooseWorkspace(): Promise<SoloCrewState>;
	addClaudeConfig(): Promise<SoloCrewState>;
	check(claudeConfig: string): Promise<SoloCrewCheck>;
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
	/** Folders under workspace/ at any depth, those whose relative path contains `filter` (any case). */
	listFolders(filter?: string): Promise<SoloCrewFolders>;
	/** Creates workspace/<name>/, or leaves the one already there untouched, and returns its path. */
	createFolder(name: string): Promise<string>;
	/** A folder picker for an extra folder, which may be anywhere; null when cancelled. */
	chooseExtraFolder(): Promise<string | null>;
}
