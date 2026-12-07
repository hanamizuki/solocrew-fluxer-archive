// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: SoloCrew's half on this computer, which only the macOS app exposes. The settings button
// and Create an Agent show only where it exists; kept out of the components so tests can check it.

import {isElectron} from '@app/features/ui/utils/ElectronRuntime';
import type {SoloCrewDesktopAPI} from '@fluxer/desktop_ipc/src/SoloCrewContract';

/** SoloCrew's desktop API, or null outside the macOS app. */
export function soloCrewDesktop(): SoloCrewDesktopAPI | null {
	if (!isElectron()) return null;
	return (window as {electron?: {soloCrew?: SoloCrewDesktopAPI}}).electron?.soloCrew ?? null;
}
