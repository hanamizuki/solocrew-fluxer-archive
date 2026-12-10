// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the SoloCrew folder's sync shows (SoloCrewContract), kept out of the components so tests can
// check it: the GitHub CLI commands to copy, when a view offers connecting the folder, and the one
// connect under way, which outlives the view that started it.

import {errorReason} from '@app/features/solocrew/SpriteSetup';
import type {
	SoloCrewConnect,
	SoloCrewDesktopAPI,
	SoloCrewGitHub,
	SoloCrewWorkspaceSync,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

// Copied by the user into Terminal, never run by the app.
export const INSTALL_GH = 'brew install gh';
// The web sign-in: it shows a code and opens GitHub's page (it also asks whether git may use it; either
// answer does).
export const SIGN_IN = 'gh auth login --hostname github.com --git-protocol https --web';
export const ADD_REPO_SCOPE = 'gh auth refresh --hostname github.com --scopes repo';
/** Back to the account a connect began with, when the GitHub CLI has it too. */
export function switchAccount(account: string): string {
	return `gh auth switch --hostname github.com --user ${account}`;
}

/** The commands to copy into Terminal before this Mac's GitHub sign-in can make the repository. */
export function signInCommands(github: SoloCrewGitHub): ReadonlyArray<string> {
	if (github.state === 'missing') return [INSTALL_GH, SIGN_IN];
	if (github.state === 'signed-out') return [SIGN_IN];
	if (github.state === 'no-repo-scope') return [ADD_REPO_SCOPE];
	return [];
}

/** Whether the folder syncs with GitHub: connected, and pushed once. */
export function isConnected(sync: SoloCrewWorkspaceSync | null): boolean {
	return sync?.remote?.state === 'connected';
}

/**
 * Whether the Folder or Devices tab offers to connect the folder: it isn't connected, and devices are
 * paired (paired before this existed) or a connection stopped part way.
 */
export function offersConnecting(sync: SoloCrewWorkspaceSync | null, devices: ReadonlyArray<unknown> | null): boolean {
	return sync !== null && !isConnected(sync) && (sync.remote !== null || (devices?.length ?? 0) > 0);
}

// Longer than a stale lock lasts (10 minutes), so a run that waited for one doesn't count.
const STALE_MS = 15 * 60_000;

/**
 * Whether the job has stopped running: its last run is over 15 minutes old. It runs every minute while
 * this Mac is awake, unless SoloCrew's background item is off in Login Items or launchd couldn't load it.
 */
export function syncStopped(sync: SoloCrewWorkspaceSync | null, now: number = Date.now()): boolean {
	const lastRun = sync?.status?.lastRun;
	return lastRun != null && now - Date.parse(lastRun) > STALE_MS;
}

/** Whether GitHub turned this Mac's key away at the last sync, so the Folder tab offers to add it again. */
export function keyRefused(sync: SoloCrewWorkspaceSync | null): boolean {
	return isConnected(sync) && sync?.status?.keyRefused === true;
}

/**
 * The connect under way and what the last one came to. One for the settings window: a connect goes on
 * when the view that started it closes (another tab, Add a Device left), and the view opened meanwhile
 * shows it rather than start another.
 */
export class WorkspaceConnect {
	running = false;
	/** What the last connect came to, until the next starts. */
	outcome: SoloCrewConnect | null = null;

	constructor() {
		// Shallow: a deep observable would turn what goes to the Mac app into a proxy, which IPC can't copy.
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/**
	 * Connects the folder to `repository`, or with none, goes on with the one being connected (Continue, or
	 * this Mac's key again); nothing while a connect runs. A call that failed outright comes back as its reason.
	 */
	async connect(desktop: Pick<SoloCrewDesktopAPI, 'connectWorkspace'>, repository?: string): Promise<void> {
		if (this.running) return;
		this.running = true;
		this.outcome = null;
		let outcome: SoloCrewConnect;
		try {
			outcome = await desktop.connectWorkspace(repository);
		} catch (error) {
			outcome = {outcome: 'failed', reason: errorReason(error)};
		}
		runInAction(() => {
			this.running = false;
			this.outcome = outcome;
		});
	}

	/** Forgets the last outcome: it was another folder's. */
	forget(): void {
		if (!this.running) this.outcome = null;
	}
}

export const workspaceConnect = new WorkspaceConnect();
