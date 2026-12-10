// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the agents and Stewards that got a new bot because their token was lost after their channel was
// made, until a try has added that bot to their crew and, a Steward's, let it into its private channel. The
// bot is saved before it joins the crew, and from then the record has its token, crew and channel, so this
// is all that keeps it unfinished (isSetUp) and has the next try send the invite and that overwrite again
// once the try that made the bot is forgotten. The settings window keeps it in the app's storage, outside
// any account's, so a restart or signing out does too.

import {makeAutoObservable} from 'mobx';

class NewBots {
	/**
	 * Each one's key, as setResident names a Steward: an agent's or a Steward on a device's ID, or
	 * THIS_MAC for this Mac's Steward. Named as when it held only Stewards on devices, so what the app's
	 * storage kept then still loads.
	 */
	botsToAdd: ReadonlyArray<string> = [];

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/** Remembers that the one `key` names has a new bot to add to its crew, or, with `toAdd` false, forgets it. */
	mark(key: string, toAdd: boolean): void {
		// Only a change is written: each write goes to the app's storage at once and redraws what reads it.
		if (this.botsToAdd.includes(key) === toAdd) return;
		this.botsToAdd = toAdd ? [...this.botsToAdd, key] : this.botsToAdd.filter((known) => known !== key);
	}
}

export const newBots = new NewBots();
