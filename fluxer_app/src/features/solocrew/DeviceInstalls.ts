// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what this Mac installs on each paired device, kept outside the agent form: an install there
// can take many minutes, and the form can close, or show another device, meanwhile. A form that shows
// the device again sees the install running, and checks the device again when it ends; why the last
// one failed stays until the next one there starts. The password Homebrew's install takes goes on to
// the Mac app and is never kept here.

import {errorReason} from '@app/features/solocrew/SpriteSetup';
import type {SoloCrewDesktopAPI, SoloCrewHomebrewInstall, SoloCrewTool} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

/** What a device's install button installs: a tool, or Homebrew and then tmux, on a Mac without Homebrew. */
export type DeviceInstall = SoloCrewTool | 'homebrew';

/** How an install ended: as installing Homebrew can, or `error` when the Mac app gave an error instead. */
export type InstallOutcome = SoloCrewHomebrewInstall['outcome'] | 'error';

interface InstallEnd {
	readonly outcome: InstallOutcome;
	/** The Mac app's reason; with Homebrew's `failed`, the last lines of the error output. */
	readonly reason: string | null;
}

const INSTALLED: InstallEnd = {outcome: 'installed', reason: null};

/** How the last install on a device ended, when it didn't install. */
export interface InstallFailure extends InstallEnd {
	readonly install: DeviceInstall;
	readonly outcome: Exclude<InstallOutcome, 'installed'>;
}

/** One device's installs from this Mac: the one running there, how the last one ended, and how many have. */
export class DeviceInstallState {
	running: DeviceInstall | null = null;
	/** Why the last install didn't install, until the next one here starts. */
	failure: InstallFailure | null = null;
	/** Counts the installs that ended, so a form showing the device checks it again when one does. */
	ended = 0;

	constructor(private readonly device: string) {
		// The method that takes the password isn't an action: MobX hands an action's arguments to its spies.
		makeAutoObservable(this, {installHomebrew: false}, {autoBind: true, deep: false});
	}

	/** Claude Code or tmux; nothing while another install runs here. How it ended, or null then. */
	install(desktop: Pick<SoloCrewDesktopAPI, 'installOnDevice'>, tool: SoloCrewTool): Promise<InstallOutcome | null> {
		if (this.running !== null) return Promise.resolve(null);
		return this.track(
			tool,
			desktop.installOnDevice(this.device, tool).then(() => INSTALLED),
		);
	}

	/**
	 * Homebrew, then tmux, with the password of the account this Mac uses on the device; nothing while
	 * another install runs here. How it ended, or null then. Neither async nor an action, so nothing
	 * here holds the password once the Mac app has it.
	 */
	installHomebrew(
		desktop: Pick<SoloCrewDesktopAPI, 'installHomebrewOnDevice'>,
		password: string,
	): Promise<InstallOutcome | null> {
		if (this.running !== null) return Promise.resolve(null);
		return this.track('homebrew', desktop.installHomebrewOnDevice(this.device, password));
	}

	/** Shows `install` running here until `ending` ends, then how it ended. */
	private async track(install: DeviceInstall, ending: Promise<InstallEnd>): Promise<InstallOutcome> {
		this.running = install;
		this.failure = null;
		let end: InstallEnd;
		try {
			end = await ending;
		} catch (error) {
			end = {outcome: 'error', reason: errorReason(error)};
		}
		const {outcome, reason} = end;
		runInAction(() => {
			this.running = null;
			this.failure = outcome === 'installed' ? null : {install, outcome, reason};
			this.ended += 1;
		});
		return outcome;
	}
}

// Plain, not observable: each entry is made once, by whichever form asks first, and never replaced, so
// every form reads the same observable state, and making one during a render changes nothing observed.
// ponytail: a removed device keeps its few fields until the window reloads.
const devices = new Map<string, DeviceInstallState>();

/** The installs on `device`, the same whichever form asks, until the window reloads. */
export function deviceInstalls(device: string): DeviceInstallState {
	let installs = devices.get(device);
	if (installs === undefined) {
		installs = new DeviceInstallState(device);
		devices.set(device, installs);
	}
	return installs;
}
