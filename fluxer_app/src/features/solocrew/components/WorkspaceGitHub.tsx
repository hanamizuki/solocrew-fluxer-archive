// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the SoloCrew folder's sync (SoloCrewContract): connecting it to a private GitHub repository with
// the GitHub CLI's sign-in on this Mac, which Add a Device, the Devices tab and the Folder tab offer, and
// what its sync last did, which the Folder tab shows.

import {CONTINUE_DESCRIPTOR, TRY_AGAIN_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {Command} from '@app/features/solocrew/components/Command';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {
	isConnected,
	keyRefused,
	signInCommands,
	switchAccount,
	syncStopped,
	workspaceConnect,
} from '@app/features/solocrew/WorkspaceSync';
import {Button} from '@app/features/ui/button/Button';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {getRelativeDateString} from '@app/features/user/utils/DateFormatting';
import {
	isRepositoryName,
	SOLOCREW_LEFT_OUT,
	type SoloCrewDesktopAPI,
	type SoloCrewGitHub,
	type SoloCrewLeftOut,
	type SoloCrewSyncHeld,
	type SoloCrewWorkspaceRemote,
	type SoloCrewWorkspaceSync,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import type {MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useEffect, useState} from 'react';

const DEFAULT_REPOSITORY = 'solocrew-workspace';

const LEFT_OUT: Readonly<Record<SoloCrewLeftOut, MessageDescriptor>> = {
	repository: M.LEFT_OUT_REPOSITORY_DESCRIPTOR,
	large: M.LEFT_OUT_LARGE_DESCRIPTOR,
	key: M.LEFT_OUT_KEY_DESCRIPTOR,
	config: M.LEFT_OUT_CONFIG_DESCRIPTOR,
	secret: M.LEFT_OUT_SECRET_DESCRIPTOR,
	rule: M.LEFT_OUT_RULE_DESCRIPTOR,
};

const HELD: ReadonlyArray<readonly [keyof SoloCrewSyncHeld, MessageDescriptor]> = [
	['inTheWay', M.SYNC_HELD_DESCRIPTOR],
	['kept', M.SYNC_HELD_KEPT_DESCRIPTOR],
	['locked', M.SYNC_HELD_LOCKED_DESCRIPTOR],
];

// The job runs every minute: read again as often, while the view shows.
const REREAD_MS = 60_000;

/**
 * Where the SoloCrew folder syncs to and what its sync last did, read when the view shows, every minute
 * while it does, on `reload`, and again whenever a connect ends: null until the first read answers,
 * `failed` while it couldn't be. Call it in an observer, which a connect's end then renders again.
 */
export function useWorkspaceSync(desktop: SoloCrewDesktopAPI): {
	readonly sync: SoloCrewWorkspaceSync | null;
	readonly failed: boolean;
	readonly reload: () => void;
} {
	const [sync, setSync] = useState<SoloCrewWorkspaceSync | null>(null);
	const [failed, setFailed] = useState(false);
	const [reads, setReads] = useState(0);
	const connecting = workspaceConnect.running;
	useEffect(() => {
		// Only the latest read counts.
		let latest = true;
		desktop.workspaceSync().then(
			(read) => {
				if (!latest) return;
				setSync(read);
				setFailed(false);
			},
			() => latest && setFailed(true),
		);
		return () => {
			latest = false;
		};
	}, [desktop, reads, connecting]);
	useEffect(() => {
		const timer = setInterval(() => setReads((count) => count + 1), REREAD_MS);
		return () => clearInterval(timer);
	}, []);
	return {sync, failed, reload: () => setReads((count) => count + 1)};
}

/** That the sync's status couldn't be read, and Try again. */
export function SyncReadFailed({onRetry}: {onRetry: () => void}) {
	const {i18n} = useLingui();
	return (
		<>
			<p className={styles.problem} role="alert" data-flx="solocrew.workspace-git-hub.sync-read-failed.problem">
				{i18n._(M.SYNC_READ_FAILED_DESCRIPTOR)}
			</p>
			<div className={styles.actions} data-flx="solocrew.workspace-git-hub.sync-read-failed.actions">
				<Button
					variant="secondary"
					small
					onClick={onRetry}
					data-flx="solocrew.workspace-git-hub.sync-read-failed.button"
				>
					{i18n._(TRY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		</>
	);
}

interface ConnectProps {
	readonly desktop: SoloCrewDesktopAPI;
	/** The connection config.json records, unfinished or done; null while there is none. */
	readonly remote: SoloCrewWorkspaceRemote | null;
}

/**
 * Connecting the SoloCrew folder to a private GitHub repository with the GitHub CLI's sign-in on this
 * Mac: the commands to install it and sign it in while it can't, and once it can, the account, the
 * repository's name and Connect to GitHub, or Continue for a connection that stopped part way. With the
 * folder connected, it adds this Mac's key again. The connect itself is workspaceConnect's, so it goes on
 * when this view closes, and shows in the next.
 */
export const ConnectGitHub = observer(({desktop, remote}: ConnectProps) => {
	const {i18n} = useLingui();
	const [github, setGitHub] = useState<SoloCrewGitHub | null>(null);
	const [checks, setChecks] = useState(0);
	const [name, setName] = useState(DEFAULT_REPOSITORY);
	useEffect(() => {
		let latest = true;
		setGitHub(null);
		desktop.github().then(
			(read) => latest && setGitHub(read),
			(error: unknown) => latest && setGitHub({state: 'failed', reason: errorReason(error)}),
		);
		return () => {
			latest = false;
		};
	}, [desktop, checks]);
	const {running, outcome} = workspaceConnect;
	const checkAgain = (
		<div className={styles.actions} data-flx="solocrew.workspace-git-hub.connect-git-hub.check-again">
			<Button
				variant="secondary"
				small
				onClick={() => setChecks((count) => count + 1)}
				data-flx="solocrew.workspace-git-hub.connect-git-hub.button.check-again"
			>
				{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
			</Button>
		</div>
	);
	if (github === null) {
		return (
			<div className={styles.row} data-flx="solocrew.workspace-git-hub.connect-git-hub.checking">
				<Spinner data-flx="solocrew.workspace-git-hub.connect-git-hub.spinner" />
				<p className={styles.description} data-flx="solocrew.workspace-git-hub.connect-git-hub.checking-text">
					{i18n._(M.GITHUB_CHECKING_DESCRIPTOR)}
				</p>
			</div>
		);
	}
	if (github.state !== 'signed-in') {
		let said: string;
		if (github.state === 'failed') said = i18n._(M.GITHUB_FAILED_DESCRIPTOR, {reason: github.reason});
		else if (github.state === 'no-repo-scope')
			said = i18n._(M.GITHUB_NO_REPO_SCOPE_DESCRIPTOR, {account: github.account});
		else if (github.state === 'missing') said = i18n._(M.GITHUB_MISSING_DESCRIPTOR);
		else said = i18n._(M.GITHUB_SIGNED_OUT_DESCRIPTOR);
		return (
			<>
				<p
					className={github.state === 'failed' ? styles.problem : styles.description}
					role={github.state === 'failed' ? 'alert' : undefined}
					data-flx="solocrew.workspace-git-hub.connect-git-hub.sign-in"
				>
					{said}
				</p>
				{signInCommands(github).map((command) => (
					<Command key={command} value={command} data-flx="solocrew.workspace-git-hub.connect-git-hub.command" />
				))}
				{checkAgain}
			</>
		);
	}
	// Begun with another account: back to it first, which the main process insists on too.
	if (remote !== null && remote.account !== github.account) {
		return (
			<>
				<p className={styles.description} data-flx="solocrew.workspace-git-hub.connect-git-hub.other-account">
					{i18n._(M.GITHUB_OTHER_ACCOUNT_DESCRIPTOR, {account: remote.account, current: github.account})}
				</p>
				<Command
					value={switchAccount(remote.account)}
					data-flx="solocrew.workspace-git-hub.connect-git-hub.command--2"
				/>
				{checkAgain}
			</>
		);
	}
	const typed = name.trim();
	let action: React.ReactNode;
	if (remote?.state === 'connected') {
		action = (
			<div className={styles.actions} data-flx="solocrew.workspace-git-hub.connect-git-hub.actions">
				<Button
					small
					submitting={running}
					onClick={() => void workspaceConnect.connect(desktop)}
					data-flx="solocrew.workspace-git-hub.connect-git-hub.button.add-key"
				>
					{i18n._(M.ADD_KEY_AGAIN_DESCRIPTOR)}
				</Button>
			</div>
		);
	} else if (remote !== null) {
		action = (
			<>
				<p className={styles.description} data-flx="solocrew.workspace-git-hub.connect-git-hub.unfinished">
					{i18n._(M.CONNECT_UNFINISHED_DESCRIPTOR, {repository: remote.repository})}
				</p>
				<div className={styles.actions} data-flx="solocrew.workspace-git-hub.connect-git-hub.continue-actions">
					<Button
						small
						submitting={running}
						onClick={() => void workspaceConnect.connect(desktop)}
						data-flx="solocrew.workspace-git-hub.connect-git-hub.button.continue"
					>
						{i18n._(CONTINUE_DESCRIPTOR)}
					</Button>
				</div>
			</>
		);
	} else {
		action = (
			<>
				<Input
					label={i18n._(M.GITHUB_REPOSITORY_DESCRIPTOR)}
					value={name}
					maxLength={100}
					autoComplete="off"
					spellCheck={false}
					disabled={running}
					error={typed === '' || isRepositoryName(typed) ? null : i18n._(M.GITHUB_REPOSITORY_INVALID_DESCRIPTOR)}
					onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
					data-flx="solocrew.workspace-git-hub.connect-git-hub.input.set-name"
				/>
				<p className={styles.description} data-flx="solocrew.workspace-git-hub.connect-git-hub.repository-note">
					{i18n._(M.GITHUB_REPOSITORY_NOTE_DESCRIPTOR, {account: github.account})}
				</p>
				<div className={styles.actions} data-flx="solocrew.workspace-git-hub.connect-git-hub.connect-actions">
					<Button
						small
						submitting={running}
						disabled={!isRepositoryName(typed)}
						onClick={() => void workspaceConnect.connect(desktop, typed)}
						data-flx="solocrew.workspace-git-hub.connect-git-hub.button.connect"
					>
						{i18n._(M.CONNECT_DESCRIPTOR)}
					</Button>
				</div>
			</>
		);
	}
	let problem: string | null = null;
	if (outcome?.outcome === 'not-empty') {
		problem = i18n._(M.CONNECT_NOT_EMPTY_DESCRIPTOR, {repository: outcome.repository});
	} else if (outcome?.outcome === 'public') {
		problem = i18n._(M.CONNECT_PUBLIC_DESCRIPTOR, {repository: outcome.repository});
	} else if (outcome?.outcome === 'failed') {
		problem = i18n._(M.CONNECT_FAILED_DESCRIPTOR, {reason: outcome.reason});
	}
	return (
		<>
			<p className={styles.description} data-flx="solocrew.workspace-git-hub.connect-git-hub.account">
				{i18n._(M.GITHUB_ACCOUNT_DESCRIPTOR, {account: github.account})}
			</p>
			{action}
			{running && (
				<p
					className={styles.description}
					role="status"
					data-flx="solocrew.workspace-git-hub.connect-git-hub.connecting"
				>
					{i18n._(M.CONNECTING_DESCRIPTOR)}
				</p>
			)}
			{!running && problem !== null && (
				<p className={styles.problem} role="alert" data-flx="solocrew.workspace-git-hub.connect-git-hub.problem">
					{problem}
				</p>
			)}
		</>
	);
});

/**
 * The line the Folder and Devices tabs show while the folder isn't connected and devices are paired (they
 * were paired before this existed) or a connection stopped part way, and Connect to GitHub, which opens
 * the steps.
 */
export const NotSyncedLine = observer(({desktop, sync}: {desktop: SoloCrewDesktopAPI; sync: SoloCrewWorkspaceSync}) => {
	const {i18n} = useLingui();
	const [open, setOpen] = useState(false);
	return (
		<div className={styles.choice} data-flx="solocrew.workspace-git-hub.not-synced-line.choice">
			<p className={styles.problem} data-flx="solocrew.workspace-git-hub.not-synced-line.problem">
				{i18n._(M.SYNC_NOT_CONNECTED_DESCRIPTOR)}
			</p>
			{open || sync.remote !== null || workspaceConnect.running ? (
				<ConnectGitHub
					desktop={desktop}
					remote={sync.remote}
					data-flx="solocrew.workspace-git-hub.not-synced-line.connect-git-hub"
				/>
			) : (
				<div className={styles.actions} data-flx="solocrew.workspace-git-hub.not-synced-line.actions">
					<Button small onClick={() => setOpen(true)} data-flx="solocrew.workspace-git-hub.not-synced-line.button">
						{i18n._(M.CONNECT_DESCRIPTOR)}
					</Button>
				</div>
			)}
		</div>
	);
});

/**
 * What the SoloCrew folder's sync last did, for the Folder tab: where it syncs to, when it last did, that
 * it stopped running, why the last run failed (after GitHub dropped this Mac's key, the way to add it
 * again), what holds the merge back, what stays on this Mac and why, and the conflict copies it made.
 */
export const WorkspaceSyncStatus = observer(
	({desktop, sync}: {desktop: SoloCrewDesktopAPI; sync: SoloCrewWorkspaceSync}) => {
		const {i18n} = useLingui();
		const [repairing, setRepairing] = useState(false);
		const {remote, status} = sync;
		const connected = isConnected(sync);
		let last = i18n._(M.SYNC_NEVER_DESCRIPTOR);
		if (status?.lastSuccess != null) {
			last = i18n._(connected ? M.SYNC_LAST_DESCRIPTOR : M.SYNC_LAST_LOCAL_DESCRIPTOR, {
				time: getRelativeDateString(status.lastSuccess, i18n),
			});
		}
		const leftOut =
			status === null ? [] : SOLOCREW_LEFT_OUT.flatMap((why) => status.leftOut[why].map((file) => ({why, file})));
		const held =
			status === null ? [] : HELD.flatMap(([why, said]) => status.held[why].map((file) => ({why, said, file})));
		return (
			<>
				<p className={styles.description} data-flx="solocrew.workspace-git-hub.workspace-sync-status.where">
					{connected && remote !== null
						? i18n._(M.SYNC_REPOSITORY_DESCRIPTOR, {repository: remote.repository})
						: i18n._(M.SYNC_LOCAL_DESCRIPTOR)}
				</p>
				<p
					className={styles.description}
					role="status"
					data-flx="solocrew.workspace-git-hub.workspace-sync-status.last"
				>
					{last}
				</p>
				{status !== null && syncStopped(sync) && (
					<p
						className={styles.problem}
						role="alert"
						data-flx="solocrew.workspace-git-hub.workspace-sync-status.stopped"
					>
						{i18n._(M.SYNC_STOPPED_DESCRIPTOR, {time: getRelativeDateString(status.lastRun, i18n)})}
					</p>
				)}
				{status?.lastError != null && (
					<p className={styles.problem} role="alert" data-flx="solocrew.workspace-git-hub.workspace-sync-status.failed">
						{i18n._(M.SYNC_FAILED_DESCRIPTOR, {reason: status.lastError})}
					</p>
				)}
				{keyRefused(sync) && (
					<div className={styles.choice} data-flx="solocrew.workspace-git-hub.workspace-sync-status.key">
						<p className={styles.description} data-flx="solocrew.workspace-git-hub.workspace-sync-status.key-gone">
							{i18n._(M.SYNC_KEY_GONE_DESCRIPTOR)}
						</p>
						{repairing || workspaceConnect.running ? (
							<ConnectGitHub
								desktop={desktop}
								remote={remote}
								data-flx="solocrew.workspace-git-hub.workspace-sync-status.connect-git-hub"
							/>
						) : (
							<div className={styles.actions} data-flx="solocrew.workspace-git-hub.workspace-sync-status.key-actions">
								<Button
									variant="secondary"
									small
									onClick={() => setRepairing(true)}
									data-flx="solocrew.workspace-git-hub.workspace-sync-status.button.repair"
								>
									{i18n._(M.ADD_KEY_AGAIN_DESCRIPTOR)}
								</Button>
							</div>
						)}
					</div>
				)}
				{held.length > 0 && (
					<>
						{held.map(({why, said, file}) => (
							<p
								key={`${why}\n${file}`}
								className={styles.problem}
								data-flx="solocrew.workspace-git-hub.workspace-sync-status.held"
							>
								{i18n._(said, {path: file})}
							</p>
						))}
						<p className={styles.description} data-flx="solocrew.workspace-git-hub.workspace-sync-status.held-note">
							{i18n._(M.SYNC_HELD_NOTE_DESCRIPTOR)}
						</p>
					</>
				)}
				{leftOut.length > 0 && (
					<>
						<p className={styles.description} data-flx="solocrew.workspace-git-hub.workspace-sync-status.left-out">
							{i18n._(M.SYNC_LEFT_OUT_DESCRIPTOR)}
						</p>
						{leftOut.map(({why, file}) => (
							<p
								key={`${why}\n${file}`}
								className={styles.description}
								data-flx="solocrew.workspace-git-hub.workspace-sync-status.left-out-line"
							>
								{i18n._(LEFT_OUT[why], {path: file})}
							</p>
						))}
					</>
				)}
				{status !== null && status.conflicts.length > 0 && (
					<>
						<p className={styles.description} data-flx="solocrew.workspace-git-hub.workspace-sync-status.conflicts">
							{i18n._(M.SYNC_CONFLICTS_DESCRIPTOR)}
						</p>
						{status.conflicts.map((file) => (
							<p
								key={file}
								className={styles.description}
								data-flx="solocrew.workspace-git-hub.workspace-sync-status.conflict"
							>
								<code className={styles.path} data-flx="solocrew.workspace-git-hub.workspace-sync-status.conflict-path">
									{file}
								</code>
							</p>
						))}
					</>
				)}
			</>
		);
	},
);
