// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: a Steward on a paired Mac, added from the Steward tab of SoloCrew settings. As for an agent, the
// setup needs the user's sign-in: it saves the Steward, makes its bot, adds the bot to the crew, makes
// its text channel and has the Mac app start it on its device, each result saved before the next call,
// so a try that stops part way resumes without a second bot or channel. A device has one Steward at
// most, so a try continues the Steward on the device it asks for, as Create an Agent continues an agent
// by its name. The setup outlives the form that started it, which may close while it runs.

import {
	givesAnotherBot,
	isSetUp,
	recorder,
	type SpritePost,
	setUpBot,
	strandsBot,
} from '@app/features/solocrew/SpriteSetup';
import {isOf, SetupState, withUnsaved} from '@app/features/solocrew/SpriteSetupState';
import type {
	SoloCrewDesktopAPI,
	SoloCrewDeviceRecord,
	SoloCrewDeviceSteward,
	SoloCrewDeviceStewardUpdate,
	SoloCrewSprite,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {makeAutoObservable, runInAction} from 'mobx';

/** The name the form offers a device's Steward, until the user types another. */
export function stewardName(deviceName: string): string {
	return `${deviceName}-steward`;
}

/**
 * What a Steward's status offers for the resident mark: `resident` for the one marked, `offer` (Make
 * resident) for one that is set up, not one whose new bot is yet to join its crew, else nothing. `key`
 * names it as setResident does: `local` for this Mac's Steward, else its ID.
 */
export function residentMark(
	record: SoloCrewSprite | SoloCrewDeviceSteward | null,
	key: string,
	resident: string | null,
): 'resident' | 'offer' | null {
	if (key === resident) return 'resident';
	return isSetUp(record) && !deviceStewardSetup.botsToAdd.includes(key) ? 'offer' : null;
}

/** What adding a Steward on a device asks for. */
export interface DeviceStewardSetupRequest {
	/** A paired device's ID: the Steward stays there. */
	readonly device: string;
	readonly name: string;
	/** Whether the user typed the name instead of taking `<device name>-steward`; only the form reads it. */
	readonly nameTyped?: boolean;
	readonly claudeConfig: string;
	/** The crew its bot joins, where its channel is made. */
	readonly guildId: string;
	readonly ownerId: string;
	/** The owner's tag, shown when another account opens the settings. */
	readonly ownerName: string;
	readonly apiUrl: string;
	readonly skipPermissions: boolean;
}

/**
 * Saves the Steward, then makes its bot, named after it, adds the bot to the crew with the Steward's
 * permissions and gives it a text channel named after it with the bot's member overwrite, as an agent's
 * text channel gets, so clients can tell the channel is the bot's. With `id` it continues that Steward,
 * whose saved bot, crew and channel it keeps.
 */
export async function setUpDeviceSteward(
	post: SpritePost,
	desktop: Pick<SoloCrewDesktopAPI, 'saveDeviceSteward' | 'stopDeviceSteward'>,
	request: DeviceStewardSetupRequest,
	options: {
		readonly id?: string;
		readonly unsaved?: SoloCrewDeviceStewardUpdate;
		/** The Stewards as the Mac app last gave them, to tell when a save gives one of them another bot. */
		readonly stewards?: ReadonlyArray<SoloCrewDeviceSteward>;
		/** Once `unsaved` is saved, or let go, so it isn't kept for the next try any more. */
		readonly onReplayed?: () => void;
		/** After each of this try's saves, with the Steward as saved. */
		readonly onSaved?: (steward: SoloCrewDeviceSteward) => void;
	} = {},
): Promise<SoloCrewDeviceSteward> {
	// The Mac app won't give a Steward whose window may be open another bot, so the save that does stops
	// the window first, the one still open on the bot whose token was lost; only then, as for an agent.
	const known = new Map((options.stewards ?? []).map((steward) => [steward.id, steward]));
	const save = recorder(async (update: SoloCrewDeviceStewardUpdate) => {
		if (update.id !== undefined && givesAnotherBot(known.get(update.id), update)) {
			await desktop.stopDeviceSteward(update.id);
		}
		const steward = await desktop.saveDeviceSteward(update);
		known.set(steward.id, steward);
		return steward;
	}, 'save the Steward');
	const record = async (update: SoloCrewDeviceStewardUpdate, keep: boolean): Promise<SoloCrewDeviceSteward> => {
		const steward = await save(update, keep);
		options.onSaved?.(steward);
		return steward;
	};
	const {unsaved} = options;
	if (unsaved !== undefined) {
		if (unsaved.id === undefined || unsaved.id === options.id) {
			// What the last try got for this Steward goes first: going on without it would make it again.
			await save(unsaved, true);
		} else if (!strandsBot(known.get(unsaved.id), unsaved)) {
			// Another Steward's is tried once and let go either way, as starting Create an Agent over does:
			// choosing another device is how this form moves on, so a save the Mac app keeps refusing
			// mustn't hold it up. A bot strandsBot says nothing would add to its crew is let go unsaved.
			await save(unsaved, true).catch(() => undefined);
		}
		options.onReplayed?.();
	}
	const {device, name, claudeConfig, guildId, ownerId, ownerName, apiUrl, skipPermissions} = request;
	const steward = await record(
		{
			...(options.id === undefined ? {} : {id: options.id}),
			device,
			name,
			claudeConfig,
			ownerId,
			ownerName,
			apiUrl,
			skipPermissions,
		},
		false,
	);
	return setUpBot(
		post,
		steward,
		// A Steward on a device never makes its crew, and the Mac app refuses a key it doesn't have. Each
		// result goes with its owner, so the Mac app never records it under another account.
		({guildCreated: _made, ...result}) => record({...result, id: steward.id, ownerId, apiUrl}, true),
		{
			name,
			community: {kind: 'existing', guildId},
			channelName: name,
			chatMode: 'direct',
			addAgain: true,
		},
	);
}

type Account = Pick<DeviceStewardSetupRequest, 'ownerId' | 'apiUrl'>;

/**
 * The Steward being added on a device. One at a time; what was asked for stays after a failure, so the
 * form opened again shows it and Try again continues it.
 */
export class DeviceStewardSetupState {
	readonly setup = new SetupState<SoloCrewDeviceStewardUpdate>();
	request: DeviceStewardSetupRequest | null = null;
	/** The Steward the last try saved, which the next try on its device continues, set up or not. */
	stewardId: string | null = null;
	/**
	 * The Stewards whose token was lost after their channel was made, until a try has added their new bot
	 * to their crew. That bot is saved before it joins the crew, and from then the Steward looks set up, so
	 * this is all that keeps a try on its device continuing it after a try on another device; the settings
	 * window keeps it in the app's storage, outside any account's, so a restart or signing out does too.
	 */
	botsToAdd: ReadonlyArray<string> = [];
	/** The Steward once it is set up and started, until the form that shows it is left. */
	created: SoloCrewDeviceSteward | null = null;

	constructor() {
		// Shallow: a deep observable would turn what goes to the Mac app into a proxy, which IPC can't copy.
		makeAutoObservable(this, {}, {autoBind: true, deep: false});
	}

	async create(
		post: SpritePost,
		desktop: Pick<SoloCrewDesktopAPI, 'state' | 'saveDeviceSteward' | 'startDeviceSteward' | 'stopDeviceSteward'>,
		request: DeviceStewardSetupRequest,
	): Promise<boolean> {
		if (this.setup.running) return false;
		this.request = request;
		this.created = null;
		return this.setup.run(
			async (unsaved) => {
				const {stewards} = await desktop.state();
				// A result kept for a Steward that is gone can never be saved, so it is let go.
				const kept =
					unsaved !== undefined && stewards.some((steward) => steward.id === unsaved.id) ? unsaved : undefined;
				if (kept === undefined) this.forgetUnsaved();
				const continued = this.continued(stewards, request);
				// The bot is named once, so a try that made it keeps its name, as the form shows.
				if (continued?.applicationId != null && continued.name !== request.name) {
					throw new Error(`The Steward’s bot was already made as ${continued.name}, so the Steward keeps that name.`);
				}
				// Its channel made and its token lost, it gets a new bot that is saved before it joins the crew.
				if (continued?.channelId != null && !continued.hasToken) this.markBotToAdd(continued.id, true);
				const made = await setUpDeviceSteward(post, desktop, request, {
					id: continued?.id,
					unsaved: kept,
					stewards,
					onReplayed: this.forgetUnsaved,
					// A result kept from another account's try is saved for that one, not continued.
					onSaved: (steward) =>
						runInAction(() => {
							if (isOf(steward, request)) this.stewardId = steward.id;
						}),
				});
				// Every try adds the bot to the crew once its channel exists, so this one just did.
				this.markBotToAdd(made.id, false);
				return made;
			},
			async (steward) => {
				await desktop.startDeviceSteward(steward.id);
				runInAction(() => {
					this.stewardId = null;
					this.created = steward;
				});
			},
		);
	}

	/**
	 * The Steward a try asking for `request` continues, with what the last try made that the Mac app has
	 * yet to save: this account's Steward on that device, one whose setup didn't finish, whether it
	 * stopped just now or before the app quit, one whose new bot isn't in its crew yet (`botsToAdd`), or
	 * the one the last try saved, so Try again after its start failed starts it again. Another account's,
	 * or a set-up one, is left alone.
	 */
	continued(
		stewards: ReadonlyArray<SoloCrewDeviceSteward>,
		request: Pick<DeviceStewardSetupRequest, 'device' | 'ownerId' | 'apiUrl'>,
	): SoloCrewDeviceSteward | undefined {
		const there = stewards.find((steward) => steward.device === request.device);
		if (there === undefined || !isOf(there, request)) return undefined;
		if (isSetUp(there) && !this.botsToAdd.includes(there.id) && there.id !== this.stewardId) return undefined;
		return withUnsaved(there, this.setup.unsaved);
	}

	/** The paired devices the form offers: those without a Steward, and those whose Steward a try continues. */
	offered(
		devices: ReadonlyArray<SoloCrewDeviceRecord>,
		stewards: ReadonlyArray<SoloCrewDeviceSteward>,
		account: Account,
	): Array<SoloCrewDeviceRecord> {
		return devices.filter(
			(device) =>
				!stewards.some((steward) => steward.device === device.id) ||
				this.continued(stewards, {...account, device: device.id}) !== undefined,
		);
	}

	private forgetUnsaved(): void {
		this.setup.unsaved = undefined;
	}

	private markBotToAdd(id: string, toAdd: boolean): void {
		const others = this.botsToAdd.filter((known) => known !== id);
		this.botsToAdd = toAdd ? [...others, id] : others;
	}

	/** Forgets the Steward made, once the form has shown it; nothing while a try runs. */
	reset(): void {
		if (this.setup.running) return;
		this.request = null;
		this.stewardId = null;
		this.created = null;
	}
}

export const deviceStewardSetup = new DeviceStewardSetupState();
