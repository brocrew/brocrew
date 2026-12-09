import { spawn } from 'node:child_process'
import { builtEnvironment } from './built-launch'

/**
 * After a Windows update the installer restarts the app from its shortcut with `--updated`
 * alone, which opens the default workspace. For a launch on another data folder, the app
 * starts the installer itself with `--brobot-reopen=<folder>`, and `build/installer.nsh`
 * starts the app on that folder, if it is there, after installing.
 */

export type TheWayBack =
  { readonly on: 'the-default-workspace' } | { readonly on: 'a-folder'; readonly folder: string }

export function theWayBack(userData: string, isTheDefault: boolean): TheWayBack {
  return isTheDefault ? { on: 'the-default-workspace' } : { on: 'a-folder', folder: userData }
}

/** Must match the string `build/installer.nsh` looks for, including its 16-character length. */
export const REOPEN_SWITCH = '--brobot-reopen='

/**
 * A folder with a space arrives quoted, and the installer reads it up to the closing quote.
 * A trailing backslash (a drive root) gets a `.` after it: the installer wraps the folder
 * in quotes for the app, and a backslash before the closing quote would escape it.
 */
export function installerArgsFor(folder: string): string[] {
  const named = folder.endsWith('\\') ? `${folder}.` : folder
  return ['--updated', '/S', `${REOPEN_SWITCH}${named}`]
}

/**
 * Detached and unref'd so it outlives the app; runs in the built environment, which drops
 * BROBOT_*, ELECTRON_* and NODE_OPTIONS. Returns undefined when the installer did not
 * start, and the caller then falls back to the updater's own install.
 */
export function startTheInstaller(options: {
  readonly installer: string
  readonly folder: string
  readonly env: NodeJS.ProcessEnv
}): number | undefined {
  const installer = spawn(options.installer, installerArgsFor(options.folder), {
    detached: true,
    stdio: 'ignore',
    env: builtEnvironment(options.env),
  })
  installer.on('error', () => {})
  installer.unref()
  return installer.pid
}
