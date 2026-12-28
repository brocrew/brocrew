import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { providerSchema } from '@brobot2/shared'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { SpeechPlugin } from '../shared/speech-choice'
import type { LeftOnServersKept } from './runtime/host-dependencies'

/**
 * Update settings are per computer (`<appData>/@brobot2/settings.json`), not per workspace.
 * A hidden launch uses its own file in its data folder, with automatic checks off by
 * default, so it cannot change the person's choice.
 */
export interface UpdateSettings {
  readonly checkAutomatically: boolean
}

export const UPDATE_DEFAULTS: UpdateSettings = { checkAutomatically: true }
export const HIDDEN_UPDATE_DEFAULTS: UpdateSettings = { checkAutomatically: false }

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
 * Whether the Dock, taskbar and badge show that something needs the person; on unless the
 * file sets it off.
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

/** The plugin that turns speech into text on this computer; none is this computer's own way. */
export function writeDictationChoice(file: string, plugin: SpeechPlugin | null): void {
  const settings = settingsToKeep(file)
  if (plugin) settings.dictation = plugin
  else delete settings.dictation
  writeSettingsObject(file, settings)
}

/** Who speaks on this computer, and what the plugins that speak have said of themselves. */
export function writeSpeakingChoice(
  file: string,
  speaking: {
    readonly chosen?: SpeechPlugin | null
    readonly before?: readonly string[]
    readonly met: readonly string[]
    readonly unready: readonly string[]
  },
): void {
  writeSettingsObject(file, { ...settingsToKeep(file), speaking })
}

/** The person's pause, kept in this data folder so each workspace keeps its own. */
export function pauseKeptIn(userData: string): { read(): boolean; write(paused: boolean): void } {
  const file = join(userData, 'pause.json')
  return {
    read: () => readSettingsObject(file).paused === true,
    write: (paused) => writeSettingsObject(file, { paused }),
  }
}

/** The conversation the person chose as their assistant, one for each workspace. */
export function assistantKeptIn(userData: string): {
  read(): string | null
  write(sessionId: string | null): void
} {
  const file = join(userData, 'assistant.json')
  return {
    read: () => {
      const { sessionId } = readSettingsObject(file)
      return typeof sessionId === 'string' ? sessionId : null
    },
    write: (sessionId) => writeSettingsObject(file, { sessionId }),
  }
}

/** Where deleted conversations may still run. A file that does not read as that is empty. */
export function leftOnServersKeptIn(userData: string): LeftOnServersKept {
  const file = join(userData, 'left-on-servers.json')
  return {
    read: () => leftOnServersSchema.catch([]).parse(readSettingsObject(file).left),
    write: (left) => writeSettingsObject(file, { left }),
  }
}

const leftOnServersSchema = z.array(
  z.object({ provider: providerSchema, connectionId: z.string(), serverSessionKey: z.string() }),
)

/** The file's JSON, or `undefined` (which JSON never is) when it cannot be read or parsed. */
function parseSettingsFile(file: string): unknown {
  try {
    const text = readSettingsText(file)
    return text === undefined ? undefined : (JSON.parse(text) as unknown)
  } catch {
    return undefined
  }
}

/**
 * A file that cannot be read or parsed, or that is not a JSON object, reads as an empty
 * object.
 */
export function readSettingsObject(file: string): Record<string, unknown> {
  return asObject(parseSettingsFile(file))
}

/**
 * Any read failure other than a missing file throws, so a save does not replace a file it
 * could not read. A file that is not JSON starts empty.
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

/**
 * The set is returned only to the executable and version it was recorded for, and only if
 * its folders are strings.
 */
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

/** At launch, before the data folder is pinned: the settings file, and what an update reopens. */
export function updateAtLaunch(app: {
  readonly isPackaged: boolean
  readonly commandLine: { hasSwitch(name: string): boolean }
  getPath(name: 'appData' | 'userData'): string
  getVersion(): string
}) {
  const settingsFile = updateSettingsOf({
    appData: app.getPath('appData'),
    userData: app.getPath('userData'),
    hidden: false,
  }).file
  const updateReopenAtLaunch =
    app.isPackaged && !app.commandLine.hasSwitch('brobot-hidden')
      ? updateWorkspacesToReopen(settingsFile, process.execPath, app.getVersion())
      : null
  return { settingsFile, updateReopenAtLaunch }
}

/**
 * True when the recorded set is empty (the person quit every workspace before the update)
 * and clearing it succeeded; the caller then exits. If clearing fails, this launch opens
 * normally. The caller checks the version first.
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

/** Only the launch on the set's first folder takes the set, and it tries to clear it. */
export function takeUpdateWorkspaces(
  file: string,
  executable: string,
  version: string,
  primary: string,
): readonly string[] {
  const reopen = updateWorkspacesToReopen(file, executable, version)
  if (reopen === null || reopen.folders[0] !== primary) return []
  // A failure to clear the list does not stop this launch reopening what it found.
  try {
    forgetUpdateWorkspaces(file)
  } catch (error) {
    console.error('BroCrew could not clear the reopen list after updating:', error)
  }
  return reopen.folders
}
