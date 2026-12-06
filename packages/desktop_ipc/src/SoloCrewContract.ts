// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's own settings, the workspace folder and the default Sprite (a Claude Code
// session in tmux that talks to the server through Claude's Discord channel plugin). Only the
// macOS app exposes this API; the web app shows the settings button only when it exists.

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

export interface SoloCrewState {
	readonly workspace: string;
	readonly claudeConfigs: ReadonlyArray<string>;
	readonly sprite: SoloCrewSprite | null;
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
	/** A window with the Sprite's name that the app didn't open; it is left alone. */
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
	/** With `not-logged-in`: what to run in Terminal to sign the Steward's config in. */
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
}
