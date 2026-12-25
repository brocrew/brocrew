import { ipcMain } from './app-ipc'
import { MOCK_KEYCHAIN_SWITCH } from './test-start'
import { claimPackagedWorkspace } from './workspace-routing-store'
import {
  requiresWorkspacePolicy,
  workspaceLaunchMessage,
  workspaceRouting,
} from './workspace-routing'
import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { shell, type App, type IpcMainInvokeEvent } from 'electron'
import {
  WORKSPACES_CHANNELS,
  type WorkspaceChanged,
  type WorkspaceDeleted,
  type WorkspaceDeleteVerdict,
  type WorkspaceFolderVerdict,
  type WorkspaceOpened,
  type WorkspaceRow,
} from '../shared/workspaces'
import { builtEnvironment } from './built-launch'
import { defaultDataFolder } from './data-folder'
import { deleteVerdict, deleteWorkspace, type DeleteContext } from './delete-workspace'
import { whoIsOn } from './one-host-gate'
import {
  argumentsToOpen,
  asStartedOn,
  aWorkspaceName,
  checkWorkspaceFolder,
  createFirstWorkspaceDatabase,
  folderForANewWorkspace,
  forgetWorkspace,
  howToStart,
  isWithin,
  makeWorkspaceFolder,
  nameWorkspace,
  readWorkspaceList,
  rememberWorkspace,
  workspaceListFile,
  workspaceRows,
} from './workspaces'
import { expandHome } from './runtime/scratch-cwd'
import { sameFolder, samePath } from './same-folder'
import { DEFAULT_THEME_ID } from './themes/defaults'
import { writeActiveTheme } from './themes/state'

/**
 * Registers the workspace IPC handlers on the folder Electron already uses. Called after the
 * database opens and does not pick this launch's folder; returns openOn, which index.ts uses
 * to reopen workspaces after an update.
 */
export function startWorkspaces(options: {
  readonly app: App
  /**
   * A hidden launch (--brobot-hidden): it keeps its own list inside its data folder, does not
   * add itself to it, and may act only on folders beside its own (outOfReach).
   */
  readonly hidden: boolean
  /** The folder picker, on the window that asked (a hidden launch answers cancelled). */
  readonly pickFolder: (event: IpcMainInvokeEvent) => Promise<string | null>
}): (folder: string) => Promise<string | null> {
  const { app } = options
  const userData = app.getPath('userData')
  const requiredPolicy = app.isPackaged && requiresWorkspacePolicy(app.getAppPath())
  const listFile = workspaceListFile({
    appData: app.getPath('appData'),
    userData,
    hidden: options.hidden,
    packaged: app.isPackaged,
  })
  const defaultFolder = defaultDataFolder(app.getPath('appData'))
  const home = app.getPath('home')
  /**
   * Where new workspaces are suggested: `<home>/BroBot workspaces/`, or for a hidden launch the
   * same folder name next to its data folder, so a test does not write into the person's home.
   */
  const newWorkspacesHome = options.hidden ? dirname(userData) : home

  // A person's launch lists its own folder, so one started from a script appears too.
  // A failed list write is logged and does not stop the launch.
  if (!options.hidden) {
    try {
      rememberWorkspace(listFile, userData, Date.now())
    } catch (error) {
      console.error(`BroCrew could not add this workspace to its list (${listFile}):`, error)
    }
  }

  const buildRefusal = (folder: string, toMake = false): string | null => {
    const routing = workspaceRouting(app.getPath('appData'), app.isPackaged, requiredPolicy, {
      readOnly: options.hidden || toMake,
    })
    return toMake ? routing.creationRefusal(folder) : routing.refusal(folder)
  }
  const listed = (): string[] =>
    readWorkspaceList(listFile)
      .map((one) => one.path)
      .filter((folder) => buildRefusal(folder) === null)
  /**
   * The list's spelling of `folder` or of its real path (asStartedOn), compared by samePath.
   */
  const listedAs = (folder: string): string | null => {
    const started = asStartedOn(folder)
    return listed().find((one) => samePath(one, folder) || samePath(one, started)) ?? null
  }
  const check = (folder: string, toMake: boolean): WorkspaceFolderVerdict => {
    const refusal = buildRefusal(folder, toMake)
    return refusal
      ? { path: folder, ok: false, refusal, warning: null, exists: false, isBroBots: false }
      : checkWorkspaceFolder(folder, { toMake, listed: listed(), platform: process.platform })
  }
  /**
   * A hidden launch may open, make, rename or delete only folders beside its own data
   * folder, and never the default folder, whatever path its window sends.
   */
  const outOfReach = (folder: string, toMake = false): string | null =>
    buildRefusal(folder, toMake) ??
    (options.hidden && (sameFolder(folder, defaultFolder) || !isWithin(folder, dirname(userData)))
      ? `A hidden copy of BroCrew works only on the folders beside its own: ${folder}`
      : null)
  /**
   * Built per request. A hidden launch passes Node's homedir() and an empty env, so
   * delete-workspace's anchor checks use the test's environment, not the account's
   * provider folders. A folder this window just started a BroBot on answers 'open' while
   * it has no gate yet.
   */
  const deleting = (): DeleteContext => ({
    listed: listed(),
    thisOne: userData,
    defaultFolder,
    home: options.hidden ? homedir() : home,
    env: options.hidden ? {} : process.env,
    cwd: process.cwd(),
    platform: process.platform,
    ask: async (folder) => (startingHere(folder) ? 'open' : whoIsOn(folder)),
    outOfReach,
  })
  /**
   * Folders this window started a BroBot on, kept until whoIsOn answers 'open' or
   * 30 s pass, so a delete in between treats them as open. On macOS and Linux the app starts
   * through a shell that leaves at once, so this window cannot see it exit; the 30 s keep a
   * start that quit before opening its gate from holding its folder as open for good.
   */
  const starting = new Set<string>()
  const STARTING_MS = 30_000
  const watchTheStart = (folder: string): void => {
    starting.add(folder)
    const until = Date.now() + STARTING_MS
    const look = async (): Promise<void> => {
      if ((await whoIsOn(folder)) === 'open' || Date.now() > until) {
        starting.delete(folder)
        return
      }
      setTimeout(() => void look(), 500).unref()
    }
    void look()
  }
  const startingHere = (folder: string): boolean =>
    [...starting].some((one) => samePath(one, folder) || samePath(one, asStartedOn(folder)))
  /**
   * The folder being deleted, if any: open and rename refuse it (beingDeleted) while the
   * delete runs.
   */
  let deletingNow: string | null = null
  const beingDeleted = (folder: string): string | null =>
    deletingNow !== null &&
    (samePath(deletingNow, folder) || samePath(asStartedOn(deletingNow), asStartedOn(folder)))
      ? `This workspace is being deleted: ${folder}`
      : null

  /**
   * Start a detached BroBot on `folder` (it outlives this process) and list it at once.
   * If one already holds that folder, Electron's single-instance lock makes the new one
   * bring it forward and exit. A development build passes ELECTRON_RENDERER_URL through
   * so the new window has a page.
   */
  const openOn = async (folder: string): Promise<string | null> => {
    const refusal = buildRefusal(folder)
    if (refusal) return refusal
    if (app.isPackaged && !options.hidden) {
      try {
        claimPackagedWorkspace(app.getPath('appData'), folder)
      } catch (error) {
        return workspaceLaunchMessage(error)
      }
    }
    const start = howToStart(
      process.execPath,
      argumentsToOpen(folder, {
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        hidden: options.hidden,
        mockKeychain: app.commandLine.hasSwitch(MOCK_KEYCHAIN_SWITCH),
      }),
      process.platform,
    )
    const failed = await new Promise<Error | null>((settle) => {
      try {
        const started = spawn(start.command, start.args, {
          detached: true,
          stdio: 'ignore',
          env: builtEnvironment(process.env, app.isPackaged ? [] : ['ELECTRON_RENDERER_URL']),
        })
        started.once('spawn', () => settle(null))
        started.once('error', settle)
        started.unref()
      } catch (error) {
        settle(error as Error)
      }
    })
    if (failed !== null) {
      console.error(`BroCrew could not open ${folder}:`, failed)
      return `BroCrew could not start on this folder: ${failed.message}`
    }
    watchTheStart(folder)
    try {
      rememberWorkspace(listFile, folder, Date.now())
    } catch (error) {
      console.error(`BroCrew could not add ${folder} to its list (${listFile}):`, error)
    }
    return null
  }

  ipcMain.handle(WORKSPACES_CHANNELS.list, (): Promise<WorkspaceRow[]> =>
    workspaceRows({
      listed: readWorkspaceList(listFile).filter((row) => buildRefusal(row.path) === null),
      thisOne: userData,
      defaultFolder,
      ask: (folder) => whoIsOn(folder),
    }),
  )

  ipcMain.handle(
    WORKSPACES_CHANNELS.open,
    async (_event, path: unknown): Promise<WorkspaceOpened> => {
      const folder = aPath(path)
      if (folder === null) return { opened: false, refusal: 'A workspace is a folder’s path.' }
      const outside = outOfReach(folder) ?? beingDeleted(folder)
      if (outside !== null) return { opened: false, refusal: outside }
      if (sameFolder(folder, userData)) return { opened: true, path: userData, warning: null }
      const verdict = check(folder, false)
      if (!verdict.ok) return { opened: false, refusal: verdict.refusal ?? 'It cannot be opened.' }
      // ⚑ Started as the list spells it, so its gate and its window are the ones already there; a
      // folder not listed yet, as the BroBot there will spell it, so it is listed once.
      const as = listedAs(verdict.path) ?? asStartedOn(verdict.path)
      const refusal = await openOn(as)
      return refusal === null
        ? { opened: true, path: as, warning: verdict.warning }
        : { opened: false, refusal }
    },
  )

  ipcMain.handle(
    WORKSPACES_CHANNELS.create,
    async (_event, asked: unknown): Promise<WorkspaceOpened> => {
      const input =
        typeof asked === 'object' && asked !== null ? (asked as Record<string, unknown>) : {}
      const name = typeof input.name === 'string' ? aWorkspaceName(input.name) : null
      if (name === null) return { opened: false, refusal: 'A new workspace needs a name.' }
      const chosen = input.path === undefined ? null : aPath(input.path)
      if (input.path !== undefined && chosen === null) {
        return { opened: false, refusal: 'A workspace is a folder’s path.' }
      }
      const folder = chosen ?? folderForANewWorkspace(newWorkspacesHome, name)
      const outside = outOfReach(folder, true)
      if (outside !== null) return { opened: false, refusal: outside }
      const verdict = check(folder, true)
      if (!verdict.ok) return { opened: false, refusal: verdict.refusal ?? 'It cannot be made.' }
      if (verdict.isBroBots) {
        return { opened: false, refusal: 'This folder is a workspace already: open it instead.' }
      }
      try {
        await makeWorkspaceFolder(verdict.path, name)
        // Written before createFirstWorkspaceDatabase: a folder with a database and no theme
        // choice starts in the classic look (themeDefaultsFor).
        await writeActiveTheme(verdict.path, DEFAULT_THEME_ID).catch((error: unknown) => {
          console.warn(
            `BroCrew made ${verdict.path}, but could not keep its starting look: ${(error as Error).message}`,
          )
        })
        if (
          app.isPackaged &&
          workspaceRouting(app.getPath('appData'), true, requiredPolicy, {
            readOnly: options.hidden,
          }).configured
        ) {
          createFirstWorkspaceDatabase(verdict.path)
        }
      } catch (error) {
        return {
          opened: false,
          refusal: `BroCrew could not make this folder: ${(error as Error).message}`,
        }
      }
      const as = asStartedOn(verdict.path)
      const refusal = await openOn(as)
      return refusal === null
        ? { opened: true, path: as, warning: verdict.warning }
        : { opened: false, refusal }
    },
  )

  ipcMain.handle(WORKSPACES_CHANNELS.rename, (_event, asked: unknown): WorkspaceChanged => {
    const input =
      typeof asked === 'object' && asked !== null ? (asked as Record<string, unknown>) : {}
    const folder = aPath(input.path)
    const name = typeof input.name === 'string' ? aWorkspaceName(input.name) : null
    if (folder === null || name === null) {
      return { done: false, refusal: 'A workspace’s new name needs its folder and a name.' }
    }
    // ⛔ Only this workspace or one in the list: a name is written into the folder.
    const as = sameFolder(folder, userData) ? userData : listedAs(folder)
    if (as === null) return { done: false, refusal: `This folder is not in the list: ${folder}` }
    const outside = as === userData ? null : (outOfReach(as) ?? beingDeleted(as))
    if (outside !== null) return { done: false, refusal: outside }
    if (!isAFolder(as)) return { done: false, refusal: `Not found — ${as}` }
    try {
      nameWorkspace(as, name)
    } catch (error) {
      return {
        done: false,
        refusal: `BroCrew could not write the new name: ${(error as Error).message}`,
      }
    }
    return { done: true }
  })

  ipcMain.handle(WORKSPACES_CHANNELS.remove, (_event, path: unknown): WorkspaceChanged => {
    const folder = aPath(path)
    if (folder === null) return { done: false, refusal: 'A workspace is a folder’s path.' }
    if (sameFolder(folder, userData)) {
      return { done: false, refusal: 'This is the workspace this window runs on.' }
    }
    try {
      forgetWorkspace(listFile, folder, Date.now())
    } catch (error) {
      return {
        done: false,
        refusal: `BroCrew could not change its list: ${(error as Error).message}`,
      }
    }
    return { done: true }
  })

  ipcMain.handle(
    WORKSPACES_CHANNELS.checkFolder,
    (_event, path: unknown, toMake: unknown): WorkspaceFolderVerdict | null => {
      const folder = aPath(path)
      return folder === null ? null : check(folder, toMake === true)
    },
  )

  ipcMain.handle(WORKSPACES_CHANNELS.folderFor, (_event, name: unknown): string =>
    folderForANewWorkspace(
      newWorkspacesHome,
      (typeof name === 'string' ? aWorkspaceName(name) : null) ?? 'Workspace',
    ),
  )

  ipcMain.handle(WORKSPACES_CHANNELS.chooseFolder, (event) => options.pickFolder(event))

  ipcMain.handle(
    WORKSPACES_CHANNELS.checkDelete,
    async (_event, path: unknown): Promise<WorkspaceDeleteVerdict> => {
      const folder = aPath(path)
      if (folder === null) return { ok: false, refusal: 'A workspace is a folder’s path.' }
      return deleteVerdict(folder, deleting())
    },
  )

  /** Deleted folders go to the system Trash (shell.trashItem) so they can be restored. */
  ipcMain.handle(
    WORKSPACES_CHANNELS.delete,
    async (_event, path: unknown): Promise<WorkspaceDeleted> => {
      const folder = aPath(path)
      if (folder === null) return { deleted: false, refusal: 'A workspace is a folder’s path.' }
      // ⛔ One at a time: a second ask while one runs would find its folder already gone.
      if (deletingNow !== null) {
        return { deleted: false, refusal: 'A workspace is being deleted. Try again in a moment.' }
      }
      deletingNow = folder
      try {
        return await deleteWorkspace(folder, {
          ...deleting(),
          trash: (one) => shell.trashItem(one),
          listFile,
          now: Date.now(),
        })
      } finally {
        deletingNow = null
      }
    },
  )
  return openOn
}

/**
 * A path from the window: a non-blank string of at most 4096 characters, with a
 * leading ~ expanded (expandHome), or null.
 */
function aPath(said: unknown): string | null {
  return typeof said === 'string' && said.trim() !== '' && said.length <= 4096
    ? expandHome(said)
    : null
}

function isAFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
