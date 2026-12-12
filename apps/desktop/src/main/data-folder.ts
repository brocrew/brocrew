import { requiresWorkspacePolicy, workspaceRouting } from './workspace-routing'
import { claimPackagedWorkspace } from './workspace-routing-store'
import { ExistingWorkspace, WorkspaceUnavailable } from './workspace-startup'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

/**
 * Default data folder under appData. It is pinned because Electron's default userData follows
 * the app's name, so renaming the app would otherwise move existing conversations, keys and
 * settings out of reach.
 */
export const DATA_FOLDER = ['@brobot2', 'desktop'] as const

export function defaultDataFolder(appData: string): string {
  return join(appData, ...DATA_FOLDER)
}

/**
 * A private build names its own data root in its bundle's package.json (`brocrewAppData`), so
 * everything it keeps, workspaces and plugins included, lives apart from an installed BroCrew's.
 * Absent, as in every released build: the machine's own appData.
 */
export function placeAPrivateBuildApart(app: {
  readonly isPackaged: boolean
  getAppPath(): string
  getPath(name: 'appData'): string
  setPath(name: 'appData', path: string): void
}): void {
  if (!app.isPackaged) return
  const { brocrewAppData: name } = JSON.parse(
    readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'),
  ) as { brocrewAppData?: unknown }
  if (typeof name !== 'string' || name === '') return
  const appData = join(app.getPath('appData'), name)
  // Electron refuses a path that is not there yet.
  mkdirSync(appData, { recursive: true })
  app.setPath('appData', appData)
}

/** The part of Electron's `app` the pin uses. */
export interface PinnableApp {
  getPath(name: 'appData' | 'userData'): string
  readonly isPackaged?: boolean
  getAppPath?(): string
  setPath(name: 'userData', path: string): void
  readonly commandLine: { hasSwitch(name: string): boolean }
}

const existingWorkspaces = new WeakMap<PinnableApp, ExistingWorkspace>()

export function workspaceStartup(app: PinnableApp): ExistingWorkspace | undefined {
  return existingWorkspaces.get(app)
}

/**
 * Choose the userData folder and refuse one the workspace routing policy forbids. Call it
 * before the single-instance lock or any database access, since both use userData.
 */
export function pinTheDataFolder(app: PinnableApp, reopen?: string): void {
  existingWorkspaces.delete(app)
  const explicit = app.commandLine.hasSwitch('user-data-dir')
  let folder: string
  if (typeof app.isPackaged === 'boolean') {
    const hidden = app.commandLine.hasSwitch('brobot-hidden')
    const appData = app.getPath('appData')
    const routing = workspaceRouting(
      appData,
      app.isPackaged,
      app.isPackaged && app.getAppPath ? requiresWorkspacePolicy(app.getAppPath()) : false,
      { readOnly: hidden },
    )
    folder = explicit
      ? app.getPath('userData')
      : (reopen ?? (app.isPackaged ? routing.first : undefined) ?? defaultDataFolder(appData))
    const refusal = routing.refusal(folder)
    if (refusal) throw new Error(refusal)
    const existing =
      app.isPackaged && (routing.configured || (explicit ? routing.known(folder) : routing.first))
    if (existing) {
      try {
        const root = statSync(folder)
        if (!root.isDirectory()) throw new Error('not a directory')
        if (routing.configured) existingWorkspaces.set(app, new ExistingWorkspace(folder))
      } catch (error) {
        throw new WorkspaceUnavailable(folder, error)
      }
    }
    if (app.isPackaged && !hidden) claimPackagedWorkspace(appData, folder)
    if (explicit) return
    if (existing) {
      app.setPath('userData', folder)
      return
    }
  } else {
    if (explicit) return
    folder = defaultDataFolder(app.getPath('appData'))
  }
  try {
    mkdirSync(folder, { recursive: true })
  } catch {
    // Reported where the folder is first used.
  }
  app.setPath('userData', folder)
}

/**
 * Must match `appId` in electron-builder.yml: it is the macOS bundle id and the id the
 * Windows installer's shortcuts carry.
 */
export const APP_ID = 'com.brobot2.desktop'

/**
 * On Windows, use the id the installer's shortcuts carry, so the taskbar groups the running
 * window with those shortcuts and their pins. No data is keyed by it.
 */
export function nameTheAppToWindows(
  app: {
    setAppUserModelId(id: string): void
  },
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'win32') app.setAppUserModelId(APP_ID)
}

/**
 * The workspace's name file inside its folder ({"name": "Research"}), so the name moves with
 * the folder.
 */
export const WORKSPACE_FILE = 'workspace.json'

/** What the default folder is called when it names nothing itself. */
export const DEFAULT_WORKSPACE_NAME = 'Default'

/** Longest workspace name, in code points. */
export const WORKSPACE_NAME_MAX = 64

/** A name as it may be shown: trimmed, no control or format characters, at most 64 code points. */
function shownName(raw: string): string {
  return [...raw.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, WORKSPACE_NAME_MAX).join('')
}

/** The name `<folder>/workspace.json` gives, or null when it gives none it can be shown with. */
function namedIn(folder: string): string | null {
  try {
    const said = JSON.parse(readFileSync(join(folder, WORKSPACE_FILE), 'utf8')) as unknown
    const name =
      typeof said === 'object' && said !== null ? (said as { name?: unknown }).name : undefined
    if (typeof name !== 'string') return null
    const shown = shownName(name)
    return shown === '' ? null : shown
  } catch {
    // Missing, unreadable or malformed: the folder names nothing.
    return null
  }
}

/**
 * The workspace a window runs on (AppInfo.workspace). Its name comes from the folder's
 * workspace.json, else 'Default' for the default folder, else the folder's last segment.
 */
export function workspaceOf(
  userData: string,
  isDefault: boolean,
): { readonly name: string; readonly path: string; readonly isDefault: boolean } {
  // A non-default folder whose last segment shows as empty (a root) is named by its full path.
  const segment = shownName(basename(resolve(userData)))
  const fallback = isDefault ? DEFAULT_WORKSPACE_NAME : segment === '' ? userData : segment
  return { name: namedIn(userData) ?? fallback, path: userData, isDefault }
}
