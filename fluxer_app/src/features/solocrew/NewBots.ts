// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the agents and Stewards whose channel exists and whose bot a try has yet to have in its crew with
// its username and, a Steward's bot made because its token was lost, let into its private channel: one that
// got a new bot because its token was lost after its channel was made, or one a try is finishing, one whose
// channel was saved late included, as an earlier try made it but couldn't save it. Once such a record has its
// token, crew and channel, this is all that keeps it unfinished (isSetUp) and has the next try send the
// invite, the username and that overwrite again once the try that marked it is forgotten. The settings
// window keeps it in the app's storage, outside any account's, so a restart or signing out does too.
// The Stewards whose new bot is yet to get that overwrite are kept apart (botsToLetIn): other tries
// mark a Steward unfinished too, and a bot that has its overwrite, maybe one its owner changed since,
// mustn't get the default again.

import {makeAutoObservable} from 'mobx';

class NewBots {
	/**
	 * Each one's key, as setResident names a Steward: an agent's or a Steward on a device's ID, or
	 * THIS_MAC for this Mac's Steward. Named as when it held only Stewards on devices, so what the app's
	 * storage kept then still loads.
	 */
	botsToAdd: ReadonlyArray<string> = [];
	/** The Stewards, by the same key, whose bot made because the token was lost is yet to see their channel. */
	botsToLetIn: ReadonlyArray<string> = [];

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/**
	 * Remembers that the one `key` names has its bot yet to have in its crew with its username, or, with
	 * `toAdd` false, forgets it.
	 */
	mark(key: string, toAdd: boolean): void {
		// Only a change is written: each write goes to the app's storage at once and redraws what reads it.
		if (this.botsToAdd.includes(key) === toAdd) return;
		this.botsToAdd = toAdd ? [...this.botsToAdd, key] : this.botsToAdd.filter((known) => known !== key);
	}

	/** Remembers that the Steward `key` names has a new bot to let into its channel, or forgets it. */
	markLetIn(key: string, toLetIn: boolean): void {
		if (this.botsToLetIn.includes(key) === toLetIn) return;
		this.botsToLetIn = toLetIn ? [...this.botsToLetIn, key] : this.botsToLetIn.filter((known) => known !== key);
	}
}

export const newBots = new NewBots();
