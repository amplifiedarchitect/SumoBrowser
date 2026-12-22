/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * A Windows network or device path (\\host\share, //host/share, \\?\, \\.\).
 * Windows signs in to the host the moment such a path is looked at, so a path
 * from a model or a page never reaches the file system in this form.
 */
export function isNetworkPath(path: string): boolean {
  return /^[\\/]{2}/.test(path)
}
