// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
	accountName,
	chosenPeer,
	isDeviceUser,
	NEW_PAIRING_FORM,
	type PairingForm,
	type PairingFormAction,
	type PairingResult,
	pairingForm,
	pairingRequest,
	pairOnce,
	removeOnce,
} from '@app/features/solocrew/DevicePairing';
import type {
	SoloCrewDeviceRecord,
	SoloCrewDiscovery,
	SoloCrewPairing,
	SoloCrewPairRequest,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const PASSWORD = 'correct horse battery';
const STUDIO = 'studio.example.ts.net';
const LAPTOP = 'laptop.example.ts.net';
const MINI = 'mini.example.ts.net';

const discovery: SoloCrewDiscovery = {
	tailscale: 'connected',
	user: 'someone',
	peers: [
		{name: 'laptop', address: LAPTOP, node: 'nLaptop1', online: false, paired: false},
		{name: 'mini', address: MINI, node: 'nMini1', online: true, paired: true},
		{name: 'studio', address: STUDIO, node: 'nStudio1', online: true, paired: false},
	],
};

const device: SoloCrewDeviceRecord = {
	id: '5f0c8a52-1d7e-4b8a-9c3e-2a6b7d8e9f01',
	name: 'studio',
	address: STUDIO,
	user: 'someone',
	hostKey: `SHA256:${'A'.repeat(43)}`,
	pairedAt: '2026-12-08T00:00:00.000Z',
};

const after = (...actions: Array<PairingFormAction>): PairingForm => actions.reduce(pairingForm, NEW_PAIRING_FORM);

/** The Macs found, `address` chosen and its password typed. */
const typed = (address = STUDIO): Array<PairingFormAction> => [
	{type: 'found', discovery},
	{type: 'choose', address},
	{type: 'password', value: PASSWORD},
];

describe('Add a Device', () => {
	it('sends exactly the fields the Mac app takes, for the Mac chosen from the latest lookup', () => {
		const request = pairingRequest(after(...typed()));
		assert.deepStrictEqual(request, {address: STUDIO, node: 'nStudio1', user: 'someone', password: PASSWORD});
		assert.deepStrictEqual(Object.keys(request ?? {}).sort(), ['address', 'node', 'password', 'user']);
		// Looked up again, the address now belongs to another node: the request names that one.
		const moved = {...discovery, peers: discovery.peers.map((peer) => ({...peer, node: `${peer.node}x`}))};
		const form = after(...typed(), {type: 'look'}, {type: 'found', discovery: moved}, {type: 'password', value: 'p'});
		assert.strictEqual(pairingRequest(form)?.node, 'nStudio1x');
	});

	it('offers this Mac’s account name until another is typed', () => {
		assert.strictEqual(accountName(after(...typed())), 'someone');
		assert.strictEqual(accountName(after(...typed(), {type: 'account', value: 'admin'})), 'admin');
		// Cleared by the user, it stays empty rather than coming back.
		assert.strictEqual(accountName(after(...typed(), {type: 'account', value: ''})), '');
		// A Mac account the Mac app wouldn't take offers none.
		assert.strictEqual(accountName(after({type: 'found', discovery: {...discovery, user: ''}})), '');
	});

	it('sends nothing without a Mac, a usable account or a password, or while a try runs', () => {
		assert.strictEqual(pairingRequest(after({type: 'found', discovery}, {type: 'password', value: PASSWORD})), null);
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'account', value: '-oProxyCommand=x'})), null);
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'account', value: ''})), null);
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'password', value: ''})), null);
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'pair'}, {type: 'password', value: PASSWORD})), null);
		// Nothing until the lookup answers.
		assert.strictEqual(pairingRequest(after({type: 'choose', address: STUDIO}, {type: 'password', value: 'p'})), null);
	});

	it('never lets a Mac that is added already be chosen, and drops a choice added since', () => {
		assert.strictEqual(chosenPeer(after(...typed(MINI))), null);
		assert.strictEqual(pairingRequest(after(...typed(MINI))), null);
		const addedSince = {...discovery, peers: discovery.peers.map((peer) => ({...peer, paired: true}))};
		const form = after(...typed(), {type: 'look'}, {type: 'found', discovery: addedSince});
		assert.strictEqual(chosenPeer(form), null);
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'look'}, {type: 'found', discovery: addedSince})), null);
		// A Mac gone from the tailnet since drops out the same way.
		assert.strictEqual(
			chosenPeer(after(...typed(), {type: 'look'}, {type: 'found', discovery: {...discovery, peers: []}})),
			null,
		);
	});

	it('chooses the only Mac on offer, and keeps what was typed when it is picked again', () => {
		const one = {...discovery, peers: discovery.peers.filter((peer) => peer.address !== LAPTOP)};
		const form = after({type: 'found', discovery: one}, {type: 'password', value: PASSWORD});
		assert.strictEqual(chosenPeer(form)?.address, STUDIO);
		assert.strictEqual(pairingRequest(form)?.node, 'nStudio1');
		assert.strictEqual(pairingForm(form, {type: 'choose', address: STUDIO}).password, PASSWORD);
		// With two on offer, none is chosen for the user.
		assert.strictEqual(chosenPeer(after({type: 'found', discovery})), null);
		// A choice added since gives way to the only Mac left on offer.
		const studioAdded = {
			...discovery,
			peers: discovery.peers.map((peer) => (peer.address === STUDIO ? {...peer, paired: true} : peer)),
		};
		const left = after(...typed(), {type: 'look'}, {type: 'found', discovery: studioAdded});
		assert.strictEqual(chosenPeer(left)?.address, LAPTOP);
	});

	it('sends the account name without the spaces a paste brings along', () => {
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'account', value: ' admin '}))?.user, 'admin');
		assert.strictEqual(pairingRequest(after(...typed(), {type: 'account', value: '   '})), null);
		// The field shows what was typed.
		assert.strictEqual(accountName(after(...typed(), {type: 'account', value: ' admin '})), ' admin ');
	});

	it('forgets the password as soon as a try is sent, whatever comes back', () => {
		const sent = after(...typed(), {type: 'pair'});
		assert.strictEqual(sent.password, '');
		assert.strictEqual(sent.pairing, true);
		const results: Array<PairingResult> = [
			{outcome: 'paired', device},
			{outcome: 'already-paired', device},
			{
				outcome: 'failed',
				problem: 'remote-login-off',
				reason: 'ssh: connect to host studio port 22: Connection refused',
			},
			{outcome: 'failed', problem: 'denied', reason: null},
			{outcome: 'failed', problem: 'key-refused', reason: null, keyLeft: {problem: 'offline', reason: null}},
			{outcome: 'unknown', reason: 'EIO: i/o error, fsync'},
		];
		for (const result of results) {
			const done = pairingForm(sent, {type: 'paired', result});
			assert.strictEqual(done.password, '');
			assert.strictEqual(done.pairing, false);
			assert.strictEqual(done.result, result);
			assert.ok(!JSON.stringify(done).includes(PASSWORD));
		}
	});

	it('asks for the password again to retry the same Mac after a failure', () => {
		const failed: SoloCrewPairing = {outcome: 'failed', problem: 'remote-login-off', reason: null};
		const form = after(...typed(), {type: 'pair'}, {type: 'paired', result: failed});
		assert.strictEqual(chosenPeer(form)?.address, STUDIO);
		assert.strictEqual(pairingRequest(form), null);
		const again = pairingForm(form, {type: 'password', value: PASSWORD});
		assert.deepStrictEqual(pairingRequest(again), {
			address: STUDIO,
			node: 'nStudio1',
			user: 'someone',
			password: PASSWORD,
		});
		// The failure stays shown until the next try starts.
		assert.strictEqual(again.result, failed);
		assert.strictEqual(pairingForm(again, {type: 'pair'}).result, null);
	});

	it('forgets the password when another Mac is chosen or the Macs are looked up again', () => {
		assert.strictEqual(after(...typed(), {type: 'choose', address: LAPTOP}).password, '');
		const looked = after(...typed(), {type: 'look'});
		assert.strictEqual(looked.password, '');
		assert.strictEqual(looked.discovery, null);
		assert.strictEqual(looked.look, 1);
		// Choosing the Mac already chosen keeps what was typed for it.
		assert.strictEqual(after(...typed(), {type: 'choose', address: STUDIO}).password, PASSWORD);
		// A failure belongs to the Mac it was for.
		const failed: SoloCrewPairing = {outcome: 'failed', problem: 'offline', reason: null};
		assert.strictEqual(
			after(...typed(), {type: 'pair'}, {type: 'paired', result: failed}, {type: 'choose', address: LAPTOP}).result,
			null,
		);
	});

	it('keeps why a lookup failed until the next one', () => {
		const failed = after({type: 'look-failed', reason: 'Unknown'});
		assert.strictEqual(failed.lookFailed, 'Unknown');
		assert.strictEqual(pairingForm(failed, {type: 'look'}).lookFailed, null);
	});
});

describe('pairOnce', () => {
	const request: SoloCrewPairRequest = {address: STUDIO, node: 'nStudio1', user: 'someone', password: PASSWORD};

	it('hands the Mac app the request once and returns its outcome as it is', async () => {
		const outcomes: Array<SoloCrewPairing> = [
			{outcome: 'paired', device},
			{outcome: 'already-paired', device},
			{
				outcome: 'failed',
				problem: 'failed',
				reason: 'ssh recorded no host key',
				keyLeft: {problem: 'failed', reason: 'x'},
			},
		];
		for (const outcome of outcomes) {
			const sent: Array<SoloCrewPairRequest> = [];
			const result = await pairOnce(
				{
					pairDevice: async (value) => {
						sent.push(value);
						return outcome;
					},
				},
				request,
			);
			assert.deepStrictEqual(sent, [request]);
			assert.strictEqual(result, outcome);
		}
	});

	it('says a call that failed outright may or may not have added the Mac, with the reason alone', async () => {
		// The Mac app can fail after recording the device (writing config.json, say), so this isn't a failure.
		const result = await pairOnce(
			{
				pairDevice: async () => {
					throw new Error("Error invoking remote method 'solocrew:pair-device': Error: EIO: i/o error, fsync");
				},
			},
			request,
		);
		assert.deepStrictEqual(result, {outcome: 'unknown', reason: 'EIO: i/o error, fsync'});
		const form = after(...typed(), {type: 'pair'}, {type: 'paired', result});
		assert.strictEqual(form.password, '');
		assert.strictEqual(chosenPeer(form)?.address, STUDIO);
	});
});

describe('removeOnce', () => {
	it('hands back the devices left and why this Mac’s key line stays, naming the device', async () => {
		const left: Array<SoloCrewDeviceRecord> = [{...device, id: 'a8f0c2b4-6d1e-4f3a-8b5c-7d9e0f1a2b3c', name: 'laptop'}];
		const asked: Array<string> = [];
		const removeDevice = (keyLeft: {problem: 'offline'; reason: string} | null) => async (id: string) => {
			asked.push(id);
			return {devices: left, keyLeft};
		};
		assert.deepStrictEqual(await removeOnce({removeDevice: removeDevice(null)}, device), {
			name: 'studio',
			devices: left,
			keyLeft: null,
		});
		// Offline, the device is still forgotten here and its line stays there.
		const offline = {problem: 'offline' as const, reason: 'ssh: Could not resolve hostname studio.example.ts.net'};
		assert.deepStrictEqual(await removeOnce({removeDevice: removeDevice(offline)}, device), {
			name: 'studio',
			devices: left,
			keyLeft: offline,
		});
		assert.deepStrictEqual(asked, [device.id, device.id]);
	});

	it('turns a refused removal into its reason alone', async () => {
		const removal = await removeOnce(
			{
				removeDevice: async () => {
					throw new Error("Error invoking remote method 'solocrew:remove-device': Error: Unknown device");
				},
			},
			device,
		);
		assert.deepStrictEqual(removal, {name: 'studio', error: 'Unknown device'});
	});
});

describe('isDeviceUser', () => {
	it('takes the portable account names the Mac app takes', () => {
		for (const name of ['someone', 'first.last', '_svc', 'a-b', '0day', 'a'.repeat(255)])
			assert.ok(isDeviceUser(name), name);
		for (const name of ['', '-x', 'a b', 'a/b', 'ü', 'a;b', 'a'.repeat(256)]) assert.ok(!isDeviceUser(name), name);
	});
});
