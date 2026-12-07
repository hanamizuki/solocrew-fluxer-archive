// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Add a Device's form outside React, so its rules can be tested on their own: which Macs can
// be chosen, what goes to the Mac app, and that the password lives only in the form and goes as soon
// as a try is sent, or when the Mac it was typed for is no longer the one chosen.

import {errorReason} from '@app/features/solocrew/SpriteSetup';
import type {
	SoloCrewDesktopAPI,
	SoloCrewDeviceRecord,
	SoloCrewDiscovery,
	SoloCrewKeyLeft,
	SoloCrewPairing,
	SoloCrewPairRequest,
	SoloCrewPeer,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

// The Mac app takes a portable POSIX account name, one ssh can't read as an option.
const DEVICE_USER = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,254}$/;

/** Whether the Mac app takes `value` as the account on a device. */
export function isDeviceUser(value: string): boolean {
	return DEVICE_USER.test(value);
}

export interface PairingForm {
	/** Counts the lookups of the Macs on the tailnet, so each one can be asked for again. */
	readonly look: number;
	/** The latest lookup's answer; null while it runs or when it failed. */
	readonly discovery: SoloCrewDiscovery | null;
	/** Why the Mac app couldn't look. */
	readonly lookFailed: string | null;
	/** The chosen Mac's address. */
	readonly chosen: string | null;
	/** The account typed for it; null until the user types one, which leaves the lookup's default. */
	readonly account: string | null;
	readonly password: string;
	/** A try is under way. */
	readonly pairing: boolean;
	/** What the last try came to. */
	readonly result: PairingResult | null;
}

/**
 * What a try came to: the Mac app's outcome, or `unknown` when the call itself failed, which can happen
 * after the device was recorded (writing config.json failed part way, say).
 */
export type PairingResult = SoloCrewPairing | {readonly outcome: 'unknown'; readonly reason: string};

export const NEW_PAIRING_FORM: PairingForm = {
	look: 0,
	discovery: null,
	lookFailed: null,
	chosen: null,
	account: null,
	password: '',
	pairing: false,
	result: null,
};

export type PairingFormAction =
	| {readonly type: 'look'}
	| {readonly type: 'found'; readonly discovery: SoloCrewDiscovery}
	| {readonly type: 'look-failed'; readonly reason: string}
	| {readonly type: 'choose'; readonly address: string}
	| {readonly type: 'account'; readonly value: string}
	| {readonly type: 'password'; readonly value: string}
	| {readonly type: 'pair'}
	| {readonly type: 'paired'; readonly result: PairingResult};

export function pairingForm(form: PairingForm, action: PairingFormAction): PairingForm {
	switch (action.type) {
		case 'look':
			// The list may change under the choice, so a password typed for it goes too.
			return {...form, look: form.look + 1, discovery: null, lookFailed: null, password: '', result: null};
		case 'found':
			return {...form, discovery: action.discovery};
		case 'look-failed':
			return {...form, lookFailed: action.reason};
		case 'choose':
			// A password typed for one Mac never goes to another.
			return action.address === chosenAddress(form)
				? form
				: {...form, chosen: action.address, password: '', result: null};
		case 'account':
			return {...form, account: action.value};
		case 'password':
			return {...form, password: action.value};
		case 'pair':
			// The request has it now: it is used for this one try, and the next asks for it again.
			return {...form, pairing: true, password: '', result: null};
		case 'paired':
			// Nothing can be typed while a try runs; cleared again all the same.
			return {...form, pairing: false, password: '', result: action.result};
	}
}

/** The Macs the latest lookup offers: those not added already. */
export function offeredPeers(form: PairingForm): Array<SoloCrewPeer> {
	return form.discovery?.peers.filter((peer) => !peer.paired) ?? [];
}

/** The chosen Mac's address: the one picked while it is on offer, else the only Mac on offer. */
function chosenAddress(form: PairingForm): string | null {
	const offered = offeredPeers(form);
	if (offered.some((peer) => peer.address === form.chosen)) return form.chosen;
	return offered.length === 1 ? offered[0].address : null;
}

/** The chosen Mac while the latest lookup offers it: listed, and not added already. */
export function chosenPeer(form: PairingForm): SoloCrewPeer | null {
	const address = chosenAddress(form);
	return offeredPeers(form).find((peer) => peer.address === address) ?? null;
}

/** The account field: the one typed, else this Mac's own account name, as the lookup gives it. */
export function accountName(form: PairingForm): string {
	return form.account ?? form.discovery?.user ?? '';
}

/** What the form would send now, exactly the fields the Mac app takes; null while it can't send. */
export function pairingRequest(form: PairingForm): SoloCrewPairRequest | null {
	const peer = chosenPeer(form);
	// A pasted name can bring a space along, which no account name has.
	const user = accountName(form).trim();
	if (form.pairing || peer === null || !isDeviceUser(user) || form.password === '') return null;
	return {address: peer.address, node: peer.node, user, password: form.password};
}

/** One try; a call that failed outright comes back as `unknown`, with its reason. */
export async function pairOnce(
	desktop: Pick<SoloCrewDesktopAPI, 'pairDevice'>,
	request: SoloCrewPairRequest,
): Promise<PairingResult> {
	try {
		return await desktop.pairDevice(request);
	} catch (error) {
		return {outcome: 'unknown', reason: errorReason(error)};
	}
}

/** What a removal came to: the device is gone, maybe with this Mac's key line left on it, or it failed. */
export type Removal =
	| {
			readonly name: string;
			readonly devices: ReadonlyArray<SoloCrewDeviceRecord>;
			readonly keyLeft: SoloCrewKeyLeft | null;
	  }
	| {readonly name: string; readonly error: string};

/** Removes `device`; a call the Mac app refused comes back with its reason, and the record may stay. */
export async function removeOnce(
	desktop: Pick<SoloCrewDesktopAPI, 'removeDevice'>,
	device: Pick<SoloCrewDeviceRecord, 'id' | 'name'>,
): Promise<Removal> {
	try {
		const {devices, keyLeft} = await desktop.removeDevice(device.id);
		return {name: device.name, devices, keyLeft};
	} catch (error) {
		return {name: device.name, error: errorReason(error)};
	}
}
