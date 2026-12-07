// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: a command or value for the user to copy from SoloCrew's settings, such as the command that
// signs a Claude config in or a device's host key fingerprint: selectable, with a copy button.

import {COPY_TEXT_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors';
import styles from '@app/features/solocrew/components/SoloCrewSettingsModal.module.css';
import {CopyButton} from '@app/features/ui/components/CopyButton';

export function Command({value}: {value: string}) {
	return (
		<div className={styles.command} data-flx="solocrew.solo-crew-settings-modal.command.command">
			<code className={styles.commandText} data-flx="solocrew.solo-crew-settings-modal.command.command-text">
				{value}
			</code>
			<CopyButton
				value={value}
				label={COPY_TEXT_DESCRIPTOR}
				buttonClassName={styles.copyButton}
				iconClassName={styles.copyIcon}
				data-flx="solocrew.solo-crew-settings-modal.command.copy-button"
			/>
		</div>
	);
}
