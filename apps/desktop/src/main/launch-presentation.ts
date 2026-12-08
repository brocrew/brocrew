import { basename, resolve } from 'node:path'
import { sameFolder } from './same-folder'

/**
 * A launch that is not a person's stays out of sight: another window on another data folder can
 * make a person's conversations look lost. `--brobot-hidden` is a switch, not an environment
 * variable, so it cannot be inherited into the person's own app. Only test and probe scripts pass
 * it.
 *
 * A hidden window renders and answers CDP like any other, but is never shown, titled for what it
 * is, has no Dock icon, dialogs or error box, and is not background-throttled (a hidden window's
 * timers otherwise slow to about one a minute).
 */

export const HIDDEN_LAUNCH_SWITCH = 'brobot-hidden'

/** The title on the default data folder. `one-title-bar.test.ts` pins it. */
export const PERSONS_TITLE = 'BroCrew'

/** So a hidden window brought forward is not mistaken for a person's. */
export const HIDDEN_TITLE = 'BroCrew — test'

export const KEPT_OUT_OF_SIGHT = '[695] hidden launch: kept out of sight —'

export interface LaunchPresentation {
  readonly hidden: boolean
}

export function launchPresentation(hasSwitch: (name: string) => boolean): LaunchPresentation {
  return { hidden: hasSwitch(HIDDEN_LAUNCH_SWITCH) }
}

export interface HideableWindow {
  setTitle(title: string): void
  on(event: 'page-title-updated', listener: (event: { preventDefault(): void }) => void): unknown
  readonly webContents: { setBackgroundThrottling(allowed: boolean): void }
}

/** Called once, only for a hidden launch. Not showing the window is the caller's job. */
export function keepOutOfSight(window: HideableWindow): void {
  window.setTitle(HIDDEN_TITLE)
  // Electron would otherwise retitle the window from the page's `<title>`.
  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.setBackgroundThrottling(false)
}

/**
 * The last segment of a data folder that is not the app's default, else `null`. Compared by file
 * identity, since one folder has several spellings. Only the last segment goes into a window title,
 * without control or format characters.
 */
export function otherDataFolder(userData: string, defaultUserData: string): string | null {
  if (sameFolder(userData, defaultUserData)) return null
  const folder = basename(resolve(userData)).replace(/[\p{Cc}\p{Cf}]/gu, '')
  return folder === '' ? A_FOLDER_WITH_NO_NAME : folder
}

const A_FOLDER_WITH_NO_NAME = 'another data folder'

/**
 * The window's own and OS title. Hidden wins over the folder name: that window may not be retitled.
 */
export function windowTitleFor(
  presentation: LaunchPresentation,
  dataFolder: string | null,
): string {
  if (presentation.hidden) return HIDDEN_TITLE
  return dataFolder === null ? PERSONS_TITLE : `${PERSONS_TITLE} — ${dataFolder}`
}
