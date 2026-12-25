import { ipcMain } from './app-ipc'
import { join, win32 } from 'node:path'
import { autoUpdater as nativeUpdater, BrowserWindow, dialog } from 'electron'
import type { App } from 'electron'
import type { AppUpdater, BaseUpdater } from 'electron-updater'
import { UPDATES_CHANNELS, type AfterTheUpdate } from '../shared/updates'
import { shownVersion } from './build-identity'
import { freeBytesOn } from './archive/native-io'
import { defaultDataFolder, workspaceOf } from './data-folder'
import { feedOfTheApp } from './release-feed'
import { otherDataFolder, PERSONS_TITLE } from './launch-presentation'
import { macAppProcesses, otherBroBotsRunning } from './other-brobots'
import { processRuns } from './process-tree'
import { readWorkspaceForUpdate, requestWorkspaceUpdate } from './one-host-gate'
import { readWorkspaceList, workspaceListFile } from './workspaces'
import { packagedWorkspaceOwners } from './workspace-routing-store'
import { workspaceUpdate, type UpdateWorkspace } from './update-workspaces'
import {
  installedForAllUsers,
  installerArgsFor,
  SHOWN_INSTALLER_ARGS,
  startTheInstaller,
  theWayBack,
} from './reopen-after-update'
import type { RuntimeHost } from './runtime/runtime-host'
import {
  forgetUpdateWorkspaces,
  readUpdateSettings,
  rememberUpdateWorkspaces,
  updateSettingsOf,
  writeUpdateSettings,
} from './update-settings'
import {
  createUpdates,
  SaidToThePerson,
  parseSettingsChange,
  theAutoUpdaterOf,
  type FoundUpdate,
  type Updates,
} from './updates'

declare const __BROCREW_RELEASE_BUILD__: boolean | undefined

const STOPPED_FOR_NOTHING =
  'This workspace has stopped its agents. Quit BroCrew and open it again to start them.'

/**
 * What the Windows installer needs free on the install drive, with the download already there: it
 * used 254 MB for a 1010 MB build, and at 200 MB left part of it uninstalled with exit 0.
 */
const ROOM_TO_INSTALL = 600_000_000

const NOBODY_IN_PARTICULAR = { 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' }

export function startUpdates(options: {
  readonly app: App
  readonly host: RuntimeHost
  readonly hidden: boolean
  readonly prepareForQuit: () => Promise<void>
  readonly quitting: () => boolean
  readonly tellWindowsItCloses: () => void
}): Updates & {
  drain(): Promise<void>
  workspaceUpdates: ReturnType<typeof workspaceUpdate>
  relaunching(): boolean
  finishQuit(): boolean
  /** Whether a close now is for an update, and how the app comes back after it. */
  closingToUpdate(): AfterTheUpdate | false
} {
  const { app } = options
  const feed = app.isPackaged ? feedOfTheApp(join(process.resourcesPath, 'app-update.yml')) : null
  const settings = updateSettingsOf({
    appData: app.getPath('appData'),
    userData: app.getPath('userData'),
    hidden: options.hidden,
  })

  const nativeFailure = (error: Error): void => updates.restartFailed(error)
  let loaded: Promise<AppUpdater> | null = null
  let updater: AppUpdater | null = null
  const theUpdater = (): Promise<AppUpdater> => {
    loaded ??= import('electron-updater').then(async (exported) => {
      const autoUpdater = theAutoUpdaterOf(exported)
      autoUpdater.autoDownload = false
      autoUpdater.autoInstallOnAppQuit = false
      if (process.platform === 'darwin') autoUpdater.autoInstallOnAppQuit = true
      autoUpdater.allowDowngrade = false
      // electron-updater offers prereleases to an install whose version has a prerelease part.
      autoUpdater.allowPrerelease = false
      autoUpdater.requestHeaders = NOBODY_IN_PARTICULAR
      const { publicUpdateFeed, websiteUpdatesEnabled, UPDATE_REQUEST_HEADERS } =
        await import('./update-feed')
      const publicFeed = publicUpdateFeed({
        feed,
        version: app.getVersion(),
        qa:
          typeof __BROCREW_RELEASE_BUILD__ === 'undefined' ||
          !__BROCREW_RELEASE_BUILD__ ||
          process.env.GITHUB_ACTIONS === 'true' ||
          process.env.BROCREW_QA === '1',
        mayUseWebsite: () =>
          websiteUpdatesEnabled(readUpdateSettings(settings.file, settings.defaults)),
      })
      if (publicFeed !== null) {
        autoUpdater.setFeedURL(publicFeed.provider)
        autoUpdater.requestHeaders = UPDATE_REQUEST_HEADERS
      }
      autoUpdater.logger = {
        info: (message?: unknown) => console.info(`updater: ${String(message)}`),
        warn: (message?: unknown) => console.warn(`updater: ${String(message)}`),
        error: (message?: unknown) => console.error(`updater: ${String(message)}`),
      }
      if (process.platform === 'darwin') autoUpdater.on('error', nativeFailure)
      updater = autoUpdater
      return autoUpdater
    })
    return loaded
  }

  let installOnTheWayOut = false
  let installer: string | null = null
  let stopNativePreparation: (() => void) | undefined
  const userData = app.getPath('userData')
  let nativeInstallOnQuit = false
  let nativeInstalled = false
  const installNative = (): void => {
    if (nativeInstalled) return
    nativeInstalled = true
    updater!.quitAndInstall()
  }
  const workspaceUpdates: ReturnType<typeof workspaceUpdate> = workspaceUpdate({
    self: {
      folder: userData,
      pid: process.pid,
      startedAt: performance.timeOrigin,
      executable: process.execPath,
      // Read each time it is asked, so a rename after start is the name Update all shows.
      get name() {
        return workspaceOf(userData, userData === defaultDataFolder(app.getPath('appData'))).name
      },
    },
    ready: () => {
      const state = updates.snapshot().state
      return state.kind === 'ready' || state.kind === 'waiting-to-restart'
    },
    discover: async (): Promise<readonly UpdateWorkspace[]> => {
      const list = workspaceListFile({
        appData: app.getPath('appData'),
        userData,
        hidden: options.hidden,
        packaged: app.isPackaged,
      })
      const folders = new Set([
        userData,
        ...readWorkspaceList(list).map((row) => row.path),
        ...(options.hidden ? [] : packagedWorkspaceOwners(app.getPath('appData'))),
      ])
      const peers = (
        await Promise.all(
          [...folders].map((folder) =>
            folder === userData ? workspaceUpdates.details() : readWorkspaceForUpdate(folder),
          ),
        )
      ).filter(
        (peer): peer is UpdateWorkspace => peer !== null && peer.executable === process.execPath,
      )
      const pids = await macAppProcesses(process.execPath)
      if (
        pids.length !== peers.length ||
        pids.some((pid) => !peers.some((peer) => peer.pid === pid))
      ) {
        throw new Error('A running copy of BroCrew could not be matched to its workspace')
      }
      return peers
    },
    request: requestWorkspaceUpdate,
    prepare: options.prepareForQuit,
    givenUp: options.tellWindowsItCloses,
    quitting: options.quitting,
    running: ({ pid }) => processRuns(pid),
    // A later turn, so the reply to the workspace that asked is written before this one quits.
    reopen: () =>
      setImmediate(() => {
        app.relaunch()
        app.quit()
      }),
    stayStopped: () => {
      if (options.hidden) return
      void dialog.showMessageBox({
        type: 'warning',
        // Without one, Windows shows the app's internal name.
        title: PERSONS_TITLE,
        message: 'BroCrew did not update',
        detail: `${STOPPED_FOR_NOTHING} Quitting it installs the update this workspace downloaded.`,
      })
    },
    remember: (version, folders) =>
      rememberUpdateWorkspaces(settings.file, { executable: process.execPath, version, folders }),
    forget: () => forgetUpdateWorkspaces(settings.file),
    report: (error) => console.error('BroCrew update could not confirm a workspace reply:', error),
    quit: () => app.quit(),
    install: installNative,
  })
  const wayBack = theWayBack(
    userData,
    otherDataFolder(userData, defaultDataFolder(app.getPath('appData'))) === null,
  )
  let installerStarted = false
  /** The default workspace of an install in Program Files: its installer is shown, not run silently. */
  const installerShows = (): boolean =>
    wayBack.on !== 'a-folder' && installedForAllUsers(process.execPath, process.env)
  // Started once our own shutdown is done, not from Electron's `quit`: a slow Electron exit is
  // stopped by the last-resort closer before that event, and no installer would ever start.
  const startTheInstallerOnce = (): void => {
    if (!installOnTheWayOut || updater === null || installerStarted) return
    installerStarted = true
    const silently = (): void => void (updater as BaseUpdater).install(true, true)
    // Another workspace's folder is reopened by the installer itself, silently. The default
    // workspace's all-users install shows the installer, so its administrator prompt is seen.
    let args: readonly string[] | null = null
    if (wayBack.on === 'a-folder') args = installerArgsFor(wayBack.folder)
    else if (installerShows()) args = SHOWN_INSTALLER_ARGS
    if (installer === null || args === null) {
      silently()
      return
    }
    console.info(
      wayBack.on === 'a-folder'
        ? `updates: installing ${installer}, then reopening BroCrew with --user-data-dir=${wayBack.folder}`
        : `updates: showing the installer ${installer}, for an install in Program Files`,
    )
    try {
      const pid = startTheInstaller({ installer, args, env: process.env })
      if (pid === undefined) throw new Error('the installer did not start')
    } catch (error) {
      console.error(`updates: ${String(error)}; the installer starts BroCrew again instead`)
      silently()
    }
  }
  app.on('quit', startTheInstallerOnce)

  const updates = createUpdates({
    updateNow: process.platform === 'darwin',
    installerShows: () => process.platform === 'win32' && installerShows(),
    version: shownVersion(app.getVersion(), app.isPackaged),
    notHere: !app.isPackaged ? 'a-development-build' : feed === null ? 'no-release-feed' : null,
    settings: {
      read: () => readUpdateSettings(settings.file, settings.defaults),
      write: (chosen) => writeUpdateSettings(settings.file, chosen),
    },
    check: async (): Promise<FoundUpdate | null> => {
      if (process.env.BROCREW_SKIP_UPDATE_CHECK === '1') return null
      const autoUpdater = await theUpdater()
      const result = await autoUpdater.checkForUpdates()
      if (result === null || !result.isUpdateAvailable) return null
      return {
        version: result.updateInfo.version,
        files: result.updateInfo.files.map((file) => ({
          url: file.url,
          sha512: file.sha512,
          ...(file.size === undefined ? {} : { size: file.size }),
        })),
      }
    },
    download: async (_found, onPercent) => {
      const autoUpdater = await theUpdater()
      const progress = (info: { percent: number }): void => onPercent(info.percent)
      autoUpdater.on('download-progress', progress)
      try {
        if (process.platform === 'darwin') {
          let ready!: () => void
          let failed!: (error: Error) => void
          const staged = new Promise<void>((resolve, reject) => {
            ready = resolve
            failed = reject
          })
          nativeUpdater.once('update-downloaded', ready)
          autoUpdater.once('error', failed)
          stopNativePreparation = () => failed(new Error('BroCrew is closing'))
          try {
            await Promise.all([autoUpdater.downloadUpdate(), staged])
          } finally {
            nativeUpdater.off('update-downloaded', ready)
            autoUpdater.off('error', failed)
            stopNativePreparation = undefined
          }
          return
        }
        const downloaded = await autoUpdater.downloadUpdate()
        installer =
          downloaded.find((file) => file.toLowerCase().endsWith('.exe')) ?? downloaded[0] ?? null
      } finally {
        autoUpdater.off('download-progress', progress)
      }
    },
    install: () => {
      if (process.platform === 'darwin') {
        nativeInstallOnQuit = true
        app.quit()
        return
      }
      const drive = win32.parse(process.execPath).root
      const free = process.platform === 'win32' ? freeBytesOn(drive) : null
      if (free !== null && free < ROOM_TO_INSTALL) {
        throw new SaidToThePerson(
          'Not enough free space to update. Free some space, then try again.',
        )
      }
      installOnTheWayOut = true
      app.quit()
    },
    conversationsARestartWouldStop: () => options.host.whatARestartWouldStop(),
    otherWorkspacesRunning: () =>
      otherBroBotsRunning(
        process.execPath,
        new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]),
      ),
    now: () => Date.now(),
    later: (run, ms) => {
      const timer = setTimeout(run, ms)
      timer.unref()
      return () => clearTimeout(timer)
    },
    publish: (snapshot) => {
      for (const window of BrowserWindow.getAllWindows()) {
        try {
          if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
            window.webContents.send(UPDATES_CHANNELS.changed, snapshot)
          }
        } catch (error) {
          console.error('BroCrew could not tell a window about updates:', error)
        }
      }
    },
    log: (line) => console.info(line),
  })

  const stop = (): void => {
    stopNativePreparation?.()
    if (process.platform === 'darwin') updater?.off('error', nativeFailure)
    updates.stop()
  }
  app.on('before-quit', stop)
  ipcMain.handle(UPDATES_CHANNELS.read, () => updates.snapshot())
  ipcMain.handle(UPDATES_CHANNELS.checkNow, () => updates.checkNow())
  ipcMain.handle(UPDATES_CHANNELS.set, (_event, change: unknown) =>
    updates.set(parseSettingsChange(change)),
  )
  ipcMain.handle(UPDATES_CHANNELS.download, () => updates.download())
  ipcMain.handle(UPDATES_CHANNELS.restartWhenQuiet, () => updates.restartWhenQuiet())
  ipcMain.handle(UPDATES_CHANNELS.restartPlan, async () =>
    (await workspaceUpdates.plan()).map(({ folder, name }) => ({ path: folder, name })),
  )
  ipcMain.handle(UPDATES_CHANNELS.restartNow, async () => {
    const state = updates.snapshot().state
    if (
      process.platform !== 'darwin' ||
      (state.kind !== 'ready' && state.kind !== 'waiting-to-restart')
    )
      return updates.snapshot()
    try {
      await workspaceUpdates.restart(state.version)
    } catch (error) {
      console.error('BroCrew could not update its workspaces:', error)
      const reason = error instanceof Error ? error.message : String(error)
      if (!options.hidden)
        dialog.showErrorBox(
          'BroCrew could not update',
          workspaceUpdates.stoppedWithoutUpdate() ? `${reason}\n\n${STOPPED_FOR_NOTHING}` : reason,
        )
      throw error
    }
    return updates.snapshot()
  })
  ipcMain.handle(UPDATES_CHANNELS.cancelRestart, () => updates.cancelRestart())
  updates.start()
  return {
    ...updates,
    workspaceUpdates,
    relaunching: () => nativeInstallOnQuit || installOnTheWayOut,
    finishQuit: () => {
      if (workspaceUpdates.finishQuit()) return true
      startTheInstallerOnce()
      if (!nativeInstallOnQuit) return false
      installNative()
      return true
    },
    closingToUpdate: () =>
      installOnTheWayOut && installerShows()
        ? 'an-installer-shows'
        : nativeInstallOnQuit || installOnTheWayOut || workspaceUpdates.details().owner !== null
          ? 'it-opens-by-itself'
          : false,
    stop,
    drain: () => {
      stop()
      return Promise.resolve()
    },
  }
}
