// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the community rail's button for SoloCrew's settings, next to the add-community button.
// Only the macOS app has the local half of these settings, so only it shows the button.

import {GuildListActionButton} from '@app/features/app/components/layout/sidebar_nav/GuildListActionButton';
import styles from '@app/features/app/components/layout/sidebar_nav/GuildListActionButton.module.css';
import {SoloCrewSettingsModal} from '@app/features/solocrew/components/SoloCrewSettingsModal';
import {soloCrewDesktop} from '@app/features/solocrew/SoloCrewDesktop';
import {SOLOCREW_SETTINGS_DESCRIPTOR} from '@app/features/solocrew/SoloCrewMessages';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {modal} from '@app/features/ui/commands/ModalCommands';
import {TooltipWithKeybind} from '@app/features/ui/keybind_hint/KeybindHint';
import {useLingui} from '@lingui/react/macro';
import {GearSixIcon} from '@phosphor-icons/react';
import {observer} from 'mobx-react-lite';
import type React from 'react';

export function hasSoloCrewSettings(): boolean {
	return soloCrewDesktop() !== null;
}

export const SoloCrewSettingsButton = observer(() => {
	const {i18n} = useLingui();
	const desktop = soloCrewDesktop();
	if (desktop === null) return null;
	const label = i18n._(SOLOCREW_SETTINGS_DESCRIPTOR);
	return (
		<GuildListActionButton
			label={label}
			tooltip={() => <TooltipWithKeybind label={label} data-flx="solocrew.settings-button.tooltip-with-keybind" />}
			icon={<GearSixIcon weight="bold" className={styles.iconText} data-flx="solocrew.settings-button.icon-text" />}
			onClick={() =>
				ModalCommands.push(
					modal(() => (
						<SoloCrewSettingsModal
							desktop={desktop}
							data-flx="solocrew.solo-crew-settings-button.solo-crew-settings-modal"
						/>
					)),
				)
			}
			onContextMenu={(event: React.MouseEvent) => event.preventDefault()}
			hasDialogPopup
			buttonDataFlx="solocrew.settings-button.button"
			data-flx="solocrew.settings-button"
		/>
	);
});
