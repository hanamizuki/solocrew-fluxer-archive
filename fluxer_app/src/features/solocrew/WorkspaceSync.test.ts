// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: what the SoloCrew folder's sync shows and the one connect under way (WorkspaceSync).

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
	ADD_REPO_SCOPE,
	INSTALL_GH,
	isConnected,
	keyRefused,
	offersConnecting,
	SIGN_IN,
	signInCommands,
	switchAccount,
	syncStopped,
	WorkspaceConnect,
} from '@app/features/solocrew/WorkspaceSync';
import type {
	SoloCrewConnect,
	SoloCrewDesktopAPI,
	SoloCrewSyncStatus,
	SoloCrewWorkspaceRemote,
	SoloCrewWorkspaceSync,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';

const remote = (state: SoloCrewWorkspaceRemote['state']): SoloCrewWorkspaceRemote => ({
	account: 'someone',
	repository: 'someone/solocrew-workspace',
	state,
});

const status = (lastRun: string, refused = false): SoloCrewSyncStatus => ({
	lastRun,
	lastSuccess: lastRun,
	lastError: refused ? 'git@github.com: Permission denied (publickey).' : null,
	keyRefused: refused,
	leftOut: {repository: [], large: [], key: [], config: [], secret: [], rule: []},
	held: {inTheWay: [], kept: [], locked: []},
	conflicts: [],
});

const sync = (value: Partial<SoloCrewWorkspaceSync> = {}): SoloCrewWorkspaceSync => ({
	remote: null,
	status: null,
	...value,
});

describe('the SoloCrew folder’s sync', () => {
	it('gives the commands to copy until this Mac’s GitHub sign-in can make the repository', () => {
		assert.deepEqual(signInCommands({state: 'missing'}), [INSTALL_GH, SIGN_IN]);
		assert.deepEqual(signInCommands({state: 'signed-out'}), [SIGN_IN]);
		assert.deepEqual(signInCommands({state: 'no-repo-scope', account: 'someone'}), [ADD_REPO_SCOPE]);
		assert.deepEqual(signInCommands({state: 'signed-in', account: 'someone'}), []);
		assert.deepEqual(signInCommands({state: 'failed', reason: 'GitHub didn’t answer'}), []);
		// Only github.com, whatever gh's own default is.
		for (const command of [SIGN_IN, ADD_REPO_SCOPE, switchAccount('someone')]) {
			assert.match(command, / --hostname github\.com /);
		}
	});

	it('offers connecting while the folder isn’t connected and devices are paired, or a connect stopped part way', () => {
		assert.equal(offersConnecting(null, [{}]), false);
		assert.equal(offersConnecting(sync(), null), false);
		assert.equal(offersConnecting(sync(), []), false);
		assert.equal(offersConnecting(sync(), [{}]), true);
		assert.equal(offersConnecting(sync({remote: remote('key')}), []), true);
		assert.equal(isConnected(sync({remote: remote('key')})), false);
		assert.equal(offersConnecting(sync({remote: remote('connected')}), [{}]), false);
		assert.equal(isConnected(sync({remote: remote('connected')})), true);
	});

	it('says the job stopped once its last run is over 15 minutes old, and when GitHub turned this Mac’s key away', () => {
		const now = Date.parse('2026-12-11T12:00:00Z');
		assert.equal(syncStopped(sync({status: status('2026-12-11T11:50:00Z')}), now), false);
		assert.equal(syncStopped(sync({status: status('2026-12-11T11:40:00Z')}), now), true);
		assert.equal(syncStopped(sync(), now), false);
		const refused = status('2026-12-11T11:59:00Z', true);
		assert.equal(keyRefused(sync({remote: remote('connected'), status: refused})), true);
		// Not before the folder was ever connected: there is no key yet to add again.
		assert.equal(keyRefused(sync({remote: remote('key'), status: refused})), false);
	});

	it('runs one connect at a time, keeps what it came to until the next, and forgets it for another folder', async () => {
		const calls: Array<string | undefined> = [];
		let finish: (outcome: SoloCrewConnect) => void = () => {};
		const desktop: Pick<SoloCrewDesktopAPI, 'connectWorkspace'> = {
			connectWorkspace: (repository) => {
				calls.push(repository);
				return new Promise((resolve) => {
					finish = resolve;
				});
			},
		};
		const connect = new WorkspaceConnect();
		const first = connect.connect(desktop, 'solocrew-workspace');
		assert.equal(connect.running, true);
		// A second click while one runs does nothing.
		await connect.connect(desktop);
		assert.deepEqual(calls, ['solocrew-workspace']);
		finish({outcome: 'not-empty', repository: 'someone/solocrew-workspace'});
		await first;
		assert.equal(connect.running, false);
		assert.deepEqual(connect.outcome, {outcome: 'not-empty', repository: 'someone/solocrew-workspace'});
		connect.forget();
		assert.equal(connect.outcome, null);
		// A call that fails outright comes back as its reason.
		await connect.connect({
			connectWorkspace: async () => {
				throw new Error('The SoloCrew folder changed meanwhile; connect it again');
			},
		});
		assert.deepEqual(connect.outcome, {
			outcome: 'failed',
			reason: 'The SoloCrew folder changed meanwhile; connect it again',
		});
	});
});
