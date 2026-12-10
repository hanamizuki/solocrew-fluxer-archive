// SPDX-License-Identifier: AGPL-3.0-or-later

export const IS_DEV = import.meta.env.DEV;
export const MODE = import.meta.env.MODE;
// fork: the instance our desktop builds open on (fork/desktop-mac.sh), and the short commit at the end of the
// source link (desktop builds and the server image's web app); null in a build without them.
export const SOLOCREW_INSTANCE_URL = import.meta.env.SOLOCREW_INSTANCE_URL || null;
export const SOLOCREW_BUILD_COMMIT = (import.meta.env.SOLOCREW_SOURCE_URL || '').split('/').pop()?.slice(0, 7) || null;
