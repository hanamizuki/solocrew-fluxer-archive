// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the fields Create an Agent and an agent's edit have for an agent that runs through OpenAB: Runs with,
// which says what OpenAB allows, the config field, which lists that platform's configs on this Mac, makes one
// and shows its check, and Conversations at once; with what an OpenAB agent's status says differently
// from a Claude agent's. The rules are OpenAbSetup's.

import * as Modal from '@app/features/app/components/dialogs/Modal';
import {
	CANCEL_DESCRIPTOR,
	CREATE_DESCRIPTOR,
	TRY_AGAIN_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
import {isIMEComposing} from '@app/features/messaging/utils/IMECompositionUtils';
import {Command} from '@app/features/solocrew/components/Command';
import {trackCreation} from '@app/features/solocrew/components/Configs';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {
	HARNESS_NAMES,
	harnessChoices,
	harnessLimit,
	OPENAB_CLIS,
	openAbCheckPassed,
	openAbConfigs,
	sessionChoices,
} from '@app/features/solocrew/OpenAbSetup';
import * as M from '@app/features/solocrew/SoloCrewMessages';
import {errorReason} from '@app/features/solocrew/SpriteSetup';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {Combobox} from '@app/features/ui/components/form/FormCombobox';
import {Input} from '@app/features/ui/components/form/FormInput';
import {Spinner} from '@app/features/ui/components/Spinner';
import {RadioGroup} from '@app/features/ui/radio_group/RadioGroup';
import {usePopOwningModal} from '@app/features/ui/utils/ModalUtils';
import {
	isNewConfigName,
	type SoloCrewConfigCheck,
	type SoloCrewDesktopAPI,
	type SoloCrewDevice,
	type SoloCrewHarness,
	type SoloCrewProblem,
	THIS_MAC,
} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {isOpenAbHarness, type OpenAbHarness} from '@fluxer/desktop_ipc/src/SoloCrewHarnesses';
import type {MessageDescriptor} from '@lingui/core';
import {useLingui} from '@lingui/react/macro';
import type React from 'react';
import {useCallback, useEffect, useRef, useState} from 'react';

/** What an OpenAB agent's status says in place of a Claude agent's (AGENT_PROBLEMS). */
export const OPENAB_PROBLEMS: Partial<Readonly<Record<SoloCrewProblem, MessageDescriptor>>> = {
	'missing-tools': M.OPENAB_PROBLEM_MISSING_TOOL_DESCRIPTOR,
	'not-logged-in': M.OPENAB_PROBLEM_NOT_SIGNED_IN_DESCRIPTOR,
	'bun-install-failed': M.OPENAB_PROBLEM_BUN_DESCRIPTOR,
};

/** What OpenAB allows, under Runs with and on an OpenAB agent's status; with Antigravity's limit. */
export function OpenAbNote({harness}: {harness: OpenAbHarness}) {
	const {i18n} = useLingui();
	return (
		<>
			<p className={styles.description} data-flx="solocrew.open-ab-fields.open-ab-note.description">
				{i18n._(M.OPENAB_NOTE_DESCRIPTOR, {harness: HARNESS_NAMES[harness]})}
			</p>
			{harness === 'antigravity' && (
				<p className={styles.problem} data-flx="solocrew.open-ab-fields.open-ab-note.antigravity">
					{i18n._(M.ANTIGRAVITY_SESSIONS_NOTE_DESCRIPTOR)}
				</p>
			)}
		</>
	);
}

/**
 * Runs with: Claude Code, or Antigravity, Grok or Codex through OpenAB, those on This Mac only (on a device the
 * field says they come later) and not at all on a Mac without Apple silicon, saying why.
 */
export function HarnessField({
	value,
	device,
	openAbHere,
	onChange,
	disabled,
}: {
	value: SoloCrewHarness;
	device: SoloCrewDevice;
	openAbHere: boolean;
	onChange: (harness: SoloCrewHarness) => void;
	disabled: boolean;
}) {
	const {i18n} = useLingui();
	const limit = harnessLimit(device, openAbHere);
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.open-ab-fields.harness-field.heading">
				{i18n._(M.RUNS_WITH_DESCRIPTOR)}
			</h3>
			<RadioGroup<SoloCrewHarness>
				aria-label={i18n._(M.RUNS_WITH_DESCRIPTOR)}
				options={harnessChoices(device, openAbHere).map(({harness, available}) => ({
					value: harness,
					name: HARNESS_NAMES[harness],
					disabled: !available,
				}))}
				value={value}
				onChange={onChange}
				disabled={disabled}
				data-flx="solocrew.open-ab-fields.harness-field.radio-group"
			/>
			{limit !== null && (
				<p className={styles.description} data-flx="solocrew.open-ab-fields.harness-field.limit">
					{i18n._(limit === 'device' ? M.RUNS_WITH_DEVICE_DESCRIPTOR : M.RUNS_WITH_CHIP_DESCRIPTOR)}
				</p>
			)}
			{isOpenAbHarness(value) && <OpenAbNote harness={value} data-flx="solocrew.open-ab-fields.harness-field.note" />}
		</>
	);
}

/** Conversations at once, from 1 to its harness's most. */
export function SessionsField({
	harness,
	value,
	onChange,
	disabled,
}: {
	harness: OpenAbHarness;
	value: number;
	onChange: (maxSessions: number) => void;
	disabled: boolean;
}) {
	const {i18n} = useLingui();
	return (
		<Combobox<number>
			label={i18n._(M.SESSIONS_DESCRIPTOR)}
			value={value}
			options={sessionChoices(harness).map((count) => ({value: count, label: String(count)}))}
			onChange={onChange}
			isSearchable={false}
			disabled={disabled}
			description={i18n._(M.SESSIONS_DESCRIPTION_DESCRIPTOR)}
			data-flx="solocrew.open-ab-fields.sessions-field.combobox"
		/>
	);
}

interface ConfigCheck {
	/** The platform and folder it checked. */
	readonly key: string;
	readonly result: SoloCrewConfigCheck | null;
	readonly error: string | null;
}

/**
 * An OpenAB agent's config: the configs of its platform this Mac's app manages, read when the harness changes
 * and on `reload`; the one chosen while listed; and its check, whenever the choice changes and on `runCheck`.
 * Nothing runs for Claude Code, whose configs are ClaudeConfigChoice's.
 */
export function useOpenAbConfig(desktop: SoloCrewDesktopAPI, harness: SoloCrewHarness, picked: string | null) {
	const [listed, setListed] = useState<{
		readonly harness: SoloCrewHarness;
		readonly configs: ReadonlyArray<string> | null;
		readonly error: string | null;
	} | null>(null);
	const [reads, setReads] = useState(0);
	useEffect(() => {
		if (!isOpenAbHarness(harness)) return;
		let shown = true;
		desktop.configs(THIS_MAC).then(
			(answer) =>
				shown &&
				setListed({
					harness,
					configs: openAbConfigs(answer, harness),
					error: answer.outcome === 'listed' ? null : answer.reason,
				}),
			(error: unknown) => shown && setListed({harness, configs: null, error: errorReason(error)}),
		);
		return () => {
			shown = false;
		};
	}, [desktop, harness, reads]);
	const current = listed?.harness === harness ? listed : null;
	const config = picked !== null && current?.configs?.includes(picked) === true ? picked : null;
	const [check, setCheck] = useState<ConfigCheck | null>(null);
	const [checking, setChecking] = useState<string | null>(null);
	// Only the latest check counts: an earlier one that answers last mustn't replace its result.
	const latest = useRef(0);
	const runCheck = useCallback(
		async (folder: string) => {
			if (!isOpenAbHarness(harness)) return;
			const run = ++latest.current;
			const key = `${harness}\n${folder}`;
			setChecking(key);
			let result: ConfigCheck;
			try {
				result = {key, result: await desktop.checkConfig(harness, folder, THIS_MAC), error: null};
			} catch (error) {
				result = {key, result: null, error: errorReason(error)};
			}
			if (latest.current === run) {
				setCheck(result);
				setChecking(null);
			}
		},
		[desktop, harness],
	);
	useEffect(() => {
		if (config !== null) void runCheck(config);
	}, [config, runCheck]);
	const key = `${harness}\n${config}`;
	const done = checking === null && check?.key === key ? check : null;
	return {
		configs: current?.configs ?? null,
		error: current?.error ?? null,
		reload: () => setReads((count) => count + 1),
		config,
		checked: done?.result ?? null,
		checkError: done?.error ?? null,
		checking: checking === key,
		runCheck,
		passed: openAbCheckPassed(done?.result ?? null),
	};
}

/** Asks for the name of a config to make on this Mac, harness/<platform>/<name> in its SoloCrew folder. */
function NewOpenAbConfigModal({harness, onCreate}: {harness: OpenAbHarness; onCreate: (name: string) => void}) {
	const {i18n} = useLingui();
	const [typed, setTyped] = useState('');
	const field = useRef<HTMLInputElement>(null);
	const popSelf = usePopOwningModal();
	const name = typed.trim();
	const valid = isNewConfigName(name);
	const values = {harness: HARNESS_NAMES[harness], folder: harness};
	const create = () => {
		if (!valid) return;
		// Cleared first: a second Return while the dialog slides out finds no name.
		setTyped('');
		popSelf();
		onCreate(name);
	};
	return (
		<Modal.Root
			size="small"
			centered
			initialFocusRef={field}
			data-flx="solocrew.open-ab-fields.new-config-modal.modal-root"
		>
			<Modal.Header
				title={i18n._(M.NEW_OPENAB_CONFIG_TITLE_DESCRIPTOR, values)}
				data-flx="solocrew.open-ab-fields.new-config-modal.modal-header"
			/>
			<Modal.Content data-flx="solocrew.open-ab-fields.new-config-modal.modal-content">
				<Modal.ContentLayout data-flx="solocrew.open-ab-fields.new-config-modal.modal-content-layout">
					<Modal.Description data-flx="solocrew.open-ab-fields.new-config-modal.description">
						{i18n._(M.NEW_OPENAB_CONFIG_DESCRIPTION_DESCRIPTOR, values)}
					</Modal.Description>
					<Input
						ref={field}
						label={i18n._(M.NEW_CONFIG_NAME_DESCRIPTOR)}
						error={name === '' || valid ? null : i18n._(M.NEW_CONFIG_NAME_RULE_DESCRIPTOR)}
						value={typed}
						autoComplete="off"
						spellCheck={false}
						onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTyped(event.target.value)}
						// Return creates it, unless it only ends an input method's composition.
						onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
							if (event.key === 'Enter' && !isIMEComposing(event)) create();
						}}
						data-flx="solocrew.open-ab-fields.new-config-modal.input.name"
					/>
				</Modal.ContentLayout>
			</Modal.Content>
			<Modal.Footer data-flx="solocrew.open-ab-fields.new-config-modal.footer">
				<Button variant="secondary" onClick={popSelf} data-flx="solocrew.open-ab-fields.new-config-modal.button.cancel">
					{i18n._(CANCEL_DESCRIPTOR)}
				</Button>
				<Button disabled={!valid} onClick={create} data-flx="solocrew.open-ab-fields.new-config-modal.button.create">
					{i18n._(CREATE_DESCRIPTOR)}
				</Button>
			</Modal.Footer>
		</Modal.Root>
	);
}

/**
 * An OpenAB agent's config field: its platform's configs on this Mac, New config… to make one there (which
 * the Configs tab, if open, reads again), Check again, and what the chosen one's check found: its CLI missing
 * or too old, signed in, not signed in with the command that signs it in, or not known.
 */
export function OpenAbConfigChoice({
	desktop,
	harness,
	choice,
	onPick,
	onMaking,
	disabled,
}: {
	desktop: SoloCrewDesktopAPI;
	harness: OpenAbHarness;
	choice: ReturnType<typeof useOpenAbConfig>;
	onPick: (folder: string) => void;
	/** Told when a new config starts (1) and ends (-1) being made: saving waits for it. */
	onMaking: (step: number) => void;
	disabled: boolean;
}) {
	const {i18n} = useLingui();
	const {configs, config, checked} = choice;
	const name = HARNESS_NAMES[harness];
	const cli = OPENAB_CLIS[harness];
	const open = useRef(false);
	useEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);
	// The config last asked for, said under the field while it is made, when it was there already (while it is
	// the one chosen), or why it couldn't be made.
	const [asked, setAsked] = useState<{
		readonly state: 'making' | 'found' | 'failed';
		readonly text: string;
		readonly config?: string;
	} | null>(null);
	const thisMac = i18n._(M.THIS_MAC_DESCRIPTOR);
	const make = async (folderName: string) => {
		const values = {name: folderName, device: thisMac};
		setAsked({state: 'making', text: i18n._(M.NEW_CONFIG_MAKING_DESCRIPTOR, values)});
		onMaking(1);
		const made = await trackCreation(
			THIS_MAC,
			desktop
				.newDeviceConfig(THIS_MAC, folderName, harness)
				.catch((error: unknown) => ({outcome: 'failed' as const, reason: errorReason(error)})),
		);
		onMaking(-1);
		if (!open.current) return;
		if (!('config' in made)) {
			setAsked({state: 'failed', text: i18n._(M.NEW_CONFIG_FAILED_DESCRIPTOR, {...values, reason: made.reason})});
			return;
		}
		// Chosen once the list read again has it, which checks it.
		choice.reload();
		onPick(made.config);
		if (made.config === config) void choice.runCheck(made.config);
		const text = i18n._(M.NEW_CONFIG_EXISTS_DESCRIPTOR, values);
		setAsked(made.outcome === 'exists' ? {state: 'found', text, config: made.config} : null);
	};
	const newConfig = () =>
		ModalCommands.push(
			ModalCommands.modal(() => (
				<NewOpenAbConfigModal
					harness={harness}
					onCreate={(folderName) => void make(folderName)}
					data-flx="solocrew.open-ab-fields.open-ab-config-choice.new-config-modal"
				/>
			)),
		);
	return (
		<>
			<h3 className={styles.heading} data-flx="solocrew.open-ab-fields.open-ab-config-choice.heading">
				{i18n._(M.OPENAB_CONFIG_DESCRIPTOR, {harness: name})}
			</h3>
			<p className={styles.description} data-flx="solocrew.open-ab-fields.open-ab-config-choice.description">
				{i18n._(M.OPENAB_CONFIG_DESCRIPTION_DESCRIPTOR, {folder: harness})}
			</p>
			{configs === null && choice.error === null && (
				<Spinner data-flx="solocrew.open-ab-fields.open-ab-config-choice.spinner" />
			)}
			{choice.error !== null && (
				<div className={styles.row} data-flx="solocrew.open-ab-fields.open-ab-config-choice.read-failed">
					<p className={styles.problem} data-flx="solocrew.open-ab-fields.open-ab-config-choice.read-problem">
						{i18n._(M.OPENAB_CONFIGS_FAILED_DESCRIPTOR, {reason: choice.error})}
					</p>
					<Button
						variant="secondary"
						small
						onClick={choice.reload}
						data-flx="solocrew.open-ab-fields.open-ab-config-choice.button.read-again"
					>
						{i18n._(TRY_AGAIN_DESCRIPTOR)}
					</Button>
				</div>
			)}
			{configs !== null && configs.length === 0 && (
				<p className={styles.description} data-flx="solocrew.open-ab-fields.open-ab-config-choice.none">
					{i18n._(M.NO_OPENAB_CONFIG_DESCRIPTOR, {harness: name})}
				</p>
			)}
			{configs !== null && configs.length > 0 && (
				<RadioGroup
					aria-label={i18n._(M.OPENAB_CONFIG_DESCRIPTOR, {harness: name})}
					options={configs.map((folder) => ({value: folder, name: folder}))}
					value={config}
					onChange={onPick}
					// Held while a config is made, which is then chosen: no choice made meanwhile is lost.
					disabled={disabled || asked?.state === 'making'}
					data-flx="solocrew.open-ab-fields.open-ab-config-choice.radio-group.pick"
				/>
			)}
			<div className={styles.actions} data-flx="solocrew.open-ab-fields.open-ab-config-choice.actions">
				<Button
					variant="secondary"
					small
					submitting={asked?.state === 'making'}
					disabled={disabled}
					onClick={newConfig}
					data-flx="solocrew.open-ab-fields.open-ab-config-choice.button.new-config"
				>
					{i18n._(M.NEW_OPENAB_CONFIG_DESCRIPTOR)}
				</Button>
				{config !== null && (
					<Button
						variant="secondary"
						small
						submitting={choice.checking}
						disabled={disabled}
						onClick={() => void choice.runCheck(config)}
						data-flx="solocrew.open-ab-fields.open-ab-config-choice.button.check-again"
					>
						{i18n._(M.CHECK_AGAIN_DESCRIPTOR)}
					</Button>
				)}
			</div>
			{asked !== null && (asked.state !== 'found' || asked.config === config) && (
				<p
					className={asked.state === 'failed' ? styles.problem : styles.description}
					role={asked.state === 'failed' ? 'alert' : 'status'}
					data-flx="solocrew.open-ab-fields.open-ab-config-choice.new-config"
				>
					{asked.text}
				</p>
			)}
			{config !== null && choice.checking && (
				<p className={styles.description} data-flx="solocrew.open-ab-fields.open-ab-config-choice.checking">
					{i18n._(M.CHECKING_DESCRIPTOR)}
				</p>
			)}
			{config !== null && choice.checkError !== null && (
				<p className={styles.problem} data-flx="solocrew.open-ab-fields.open-ab-config-choice.check-failed">
					{i18n._(M.OPENAB_CHECK_FAILED_DESCRIPTOR, {reason: choice.checkError})}
				</p>
			)}
			{checked !== null && <CheckResult check={checked} cli={cli} data-flx="solocrew.open-ab-fields.check-result" />}
		</>
	);
}

/** What a config's check found, with the command that signs it in when it isn't, or may not be. */
function CheckResult({check, cli}: {check: SoloCrewConfigCheck; cli: string}) {
	const {i18n} = useLingui();
	if (check.cli === null) {
		return (
			<p className={styles.problem} data-flx="solocrew.open-ab-fields.check-result.missing">
				{i18n._(M.OPENAB_CLI_MISSING_DESCRIPTOR, {cli})}
			</p>
		);
	}
	if (check.problem === 'too-old') {
		return (
			<p className={styles.problem} data-flx="solocrew.open-ab-fields.check-result.too-old">
				{i18n._(M.OPENAB_CLI_TOO_OLD_DESCRIPTOR, {cli, version: check.version ?? ''})}
			</p>
		);
	}
	if (check.signedIn === true) {
		return (
			<p className={styles.description} data-flx="solocrew.open-ab-fields.check-result.signed-in">
				{i18n._(M.OPENAB_SIGNED_IN_DESCRIPTOR)}
			</p>
		);
	}
	return (
		<>
			<p
				className={check.signedIn === false ? styles.problem : styles.description}
				data-flx="solocrew.open-ab-fields.check-result.sign-in"
			>
				{i18n._(check.signedIn === false ? M.OPENAB_NOT_SIGNED_IN_DESCRIPTOR : M.OPENAB_SIGN_IN_UNKNOWN_DESCRIPTOR)}
			</p>
			<Command value={check.loginCommand} data-flx="solocrew.open-ab-fields.check-result.command" />
		</>
	);
}
