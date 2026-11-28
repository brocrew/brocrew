import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * 🔴 **W4.109 · B1 — how a computer's BroBot looks for updates**: whether it checks by itself. One
 * per computer, not per workspace: `<appData>/@brobot2/settings.json`, beside the default data
 * folder, never inside one.
 *
 * ⚑ **A hidden launch keeps its own** (`<userData>/update-settings.json`): every test, smoke and
 * probe is one, and none of them may change what a person chose for this computer. ⛔ It checks
 * only when asked, or when its own file says so, so no test reaches GitHub by running long.
 */
export interface UpdateSettings {
  readonly checkAutomatically: boolean
}

export const UPDATE_DEFAULTS: UpdateSettings = { checkAutomatically: true }
/** What a hidden launch starts with: checks off. */
export const HIDDEN_UPDATE_DEFAULTS: UpdateSettings = { checkAutomatically: false }

/** Where the settings live, and what they are until the file says otherwise. */
export function updateSettingsOf(where: {
  readonly appData: string
  readonly userData: string
  readonly hidden: boolean
}): { readonly file: string; readonly defaults: UpdateSettings } {
  return where.hidden
    ? { file: join(where.userData, 'update-settings.json'), defaults: HIDDEN_UPDATE_DEFAULTS }
    : { file: join(where.appData, '@brobot2', 'settings.json'), defaults: UPDATE_DEFAULTS }
}

/** The settings in `file`, or `defaults` for anything it does not say plainly. */
export function readUpdateSettings(file: string, defaults: UpdateSettings): UpdateSettings {
  const said = parseSettingsFile(file)
  if (said === undefined) return defaults
  const updates =
    typeof said === 'object' && said !== null ? (said as { updates?: unknown }).updates : undefined
  const read =
    typeof updates === 'object' && updates !== null ? (updates as Record<string, unknown>) : {}
  return {
    checkAutomatically:
      typeof read.checkAutomatically === 'boolean'
        ? read.checkAutomatically
        : defaults.checkAutomatically,
  }
}

export function writeUpdateSettings(file: string, settings: UpdateSettings): void {
  writeSettingsObject(file, { ...settingsToKeep(file), updates: settings })
}

/** The file's text, or `undefined` when there is no file. Any other failure to read it throws. */
function readSettingsText(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

const asObject = (said: unknown): Record<string, unknown> =>
  typeof said === 'object' && said !== null && !Array.isArray(said)
    ? (said as Record<string, unknown>)
    : {}

/**
 * 731 · whether the Dock, taskbar and badge say when something needs the person: on until the
 * person turns it off. The one home for the choice, so it holds with no window open.
 */
export function readAttentionPreference(file: string): boolean {
  const said = readSettingsObject(file).attention
  const signals =
    typeof said === 'object' && said !== null
      ? (said as Record<string, unknown>).signals
      : undefined
  return typeof signals === 'boolean' ? signals : true
}

export function writeAttentionPreference(file: string, signals: boolean): void {
  writeSettingsObject(file, { ...settingsToKeep(file), attention: { signals } })
}

/** The file's JSON, or `undefined` (which JSON never is) when it cannot be read or parsed. */
function parseSettingsFile(file: string): unknown {
  try {
    const text = readSettingsText(file)
    return text === undefined ? undefined : (JSON.parse(text) as unknown)
  } catch {
    return undefined
  }
}

/** What a reader makes of the file: anything it cannot read or parse is an empty object. */
export function readSettingsObject(file: string): Record<string, unknown> {
  return asObject(parseSettingsFile(file))
}

/**
 * The settings a save keeps. Only a file that is absent, or that is not JSON, starts empty. A file
 * that is there and cannot be read fails the save, so what it holds is never replaced unread.
 */
function settingsToKeep(file: string): Record<string, unknown> {
  const text = readSettingsText(file)
  if (text === undefined) return {}
  try {
    return asObject(JSON.parse(text))
  } catch {
    return {}
  }
}

export function writeSettingsObject(file: string, settings: Record<string, unknown>): void {
  mkdirSync(dirname(file), { recursive: true })
  writeAtomicallySync(file, `${JSON.stringify(settings, null, 2)}\n`)
}

export interface UpdateReopen {
  readonly executable: string
  readonly version: string
  readonly folders: readonly string[]
}

export function rememberUpdateWorkspaces(file: string, reopen: UpdateReopen): void {
  writeSettingsObject(file, { ...settingsToKeep(file), updateReopen: reopen })
}

export function forgetUpdateWorkspaces(file: string): void {
  const settings = settingsToKeep(file)
  delete settings.updateReopen
  writeSettingsObject(file, settings)
}

/** Only the installed target version reopens the captured workspace set. */
export function updateWorkspacesToReopen(
  file: string,
  executable: string,
  version: string,
): UpdateReopen | null {
  const value = readSettingsObject(file).updateReopen as UpdateReopen | undefined
  if (
    value?.executable !== executable ||
    value.version !== version ||
    !Array.isArray(value.folders) ||
    !value.folders.every((folder) => typeof folder === 'string')
  )
    return null
  return value
}

/**
 * Whether this launch is the new version an update started after the person quit every workspace:
 * it closes again once, by clearing that empty set. A set that cannot be cleared now is left for a
 * later launch, and this one opens as any launch does, so no launch is closed more than once.
 */
export function closesAfterAnUpdateThatOpensNone(file: string): boolean {
  const reopen = readSettingsObject(file).updateReopen as UpdateReopen | undefined
  if (!Array.isArray(reopen?.folders) || reopen.folders.length > 0) return false
  try {
    forgetUpdateWorkspaces(file)
    return true
  } catch (error) {
    console.error('BroCrew could not clear the reopen list after updating:', error)
    return false
  }
}

/** The primary workspace holds Electron's single-instance lock before consuming this set. */
export function takeUpdateWorkspaces(
  file: string,
  executable: string,
  version: string,
  primary: string,
): readonly string[] {
  const reopen = updateWorkspacesToReopen(file, executable, version)
  if (reopen === null || reopen.folders[0] !== primary) return []
  // Clearing the list is housekeeping: a file that cannot be read now is left as it is, and the
  // launch still reopens what it found. The entry goes at the next launch that can read it.
  try {
    forgetUpdateWorkspaces(file)
  } catch (error) {
    console.error('BroCrew could not clear the reopen list after updating:', error)
  }
  return reopen.folders
}
