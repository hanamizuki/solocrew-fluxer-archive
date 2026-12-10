// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the agents and Stewards that got a new bot because their token was lost after their channel was
// made, until a try has added that bot to their crew and, a Steward's, let it into its private channel. The
// bot is saved before it joins the crew, and from then the record has its token, crew and channel, so this
// is all that keeps it unfinished (isSetUp) and has the next try send the invite and that overwrite again
// once the try that made the bot is forgotten. Apart from those (botsToFinish), the ones whose channel exists
// and whose bot a try has yet to have in its crew with its username: any try once the channel exists, one
// whose channel was saved late included, as an earlier try made it but couldn't save it. And the username the
// user typed for each one's bot, from the try that typed it until a try finishes the setup, so the form that
// continues it shows that username and Try again sends it, not the one the name gives. The settings window
// keeps all three in the app's storage, outside any account's, so a restart or signing out does too.

import {makeAutoObservable} from 'mobx';

class NewBots {
	/**
	 * Each one's key, as setResident names a Steward: an agent's or a Steward on a device's ID, or
	 * THIS_MAC for this Mac's Steward. Named as when it held only Stewards on devices, so what the app's
	 * storage kept then still loads.
	 */
	botsToAdd: ReadonlyArray<string> = [];
	/** By the same key, the ones a try has yet to finish once their channel exists (its username given). */
	botsToFinish: ReadonlyArray<string> = [];
	/** By the same key, the username typed for each one's bot, until a try finishes its setup. */
	typedUsernames: Readonly<Partial<Record<string, string>>> = {};

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	/** Remembers that the one `key` names has a new bot to add to its crew, or, with `toAdd` false, forgets it. */
	mark(key: string, toAdd: boolean): void {
		// Only a change is written: each write goes to the app's storage at once and redraws what reads it.
		if (this.botsToAdd.includes(key) === toAdd) return;
		this.botsToAdd = toAdd ? [...this.botsToAdd, key] : this.botsToAdd.filter((known) => known !== key);
	}

	/** Remembers that a try has yet to finish the one `key` names, or, with `toFinish` false, forgets it. */
	markToFinish(key: string, toFinish: boolean): void {
		if (this.botsToFinish.includes(key) === toFinish) return;
		this.botsToFinish = toFinish ? [...this.botsToFinish, key] : this.botsToFinish.filter((known) => known !== key);
	}

	/** Remembers the username typed for the bot of the one `key` names, or, with null, forgets it. */
	keepUsername(key: string, username: string | null): void {
		if ((this.typedUsernames[key] ?? null) === username) return;
		// A new object each time: the field is kept shallow, so only a new one is seen and stored.
		const {[key]: _kept, ...others} = this.typedUsernames;
		this.typedUsernames = username === null ? others : {...others, [key]: username};
	}
}

export const newBots = new NewBots();
