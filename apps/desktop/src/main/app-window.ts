import { join } from 'node:path'
import { app, BrowserWindow, Menu, powerMonitor, shell, type WebContents } from 'electron'
import { installRightClickMenu } from './app-menu'
import { installAppNavigation, installEscapeFromFrames } from './app-navigation'
import { keepOutOfSight } from './launch-presentation'
import { logWarn } from './logging/log'
import { windowAsksSays } from './window-read-askers'
import { PHONE_ACCESS_WINDOW_ARGUMENT } from '../shared/phone-access-setting'
import type { desktopPhoneAccess } from './phone/desktop-phone-access'
import { nativeTitleBarOptions } from './native-title-bar'
import { logWhenThePageStopsAnswering } from './page-answers'
import { createPlacedWindow } from './placed-window'
import { installQuitKey } from './quit-key'
import { aPageReceipt, pageHeardSays, type PageReceipt } from './runtime/page-performance'
import type { RuntimeHost } from './runtime/runtime-host'
import { sinkOwnerId } from './runtime/window-caller'
import {
  startStallWatch,
  startWatchHealth,
  WhatTheAppWasDoing,
  type MainThreadWork,
} from './stall-watch'
import { DEFAULT_THEME_BACKGROUND } from './themes/defaults'
import type { ThemeStore } from './themes/store'
import {
  installNavigationGuard,
  installSessionRelease,
  pressesWithoutAMouse,
  refusePermissionsToPages,
  type AppDocument,
} from './window-navigation'

interface AppWindowReaders {
  hidden: () => boolean
  themes: () => Pick<ThemeStore, 'titleBar' | 'background'> | null
  host: () => Pick<RuntimeHost, 'closeSessionsForOwner' | 'personDocuments'> | null
  phone?: Pick<
    ReturnType<typeof desktopPhoneAccess>,
    'keepAfterClose' | 'opened' | 'endLinks' | 'wake'
  >
}

export function createAppWindows({ hidden, themes, host, phone }: AppWindowReaders) {
  let signalFirstWindowLoad!: () => void
  const firstWindowLoad = new Promise<void>((resolve) => {
    signalFirstWindowLoad = resolve
  })
  const appSetupWindows = new WeakSet<WebContents>()
  const storageAppWindows = new WeakSet<WebContents>()

  const whatTheAppWasDoing = new WhatTheAppWasDoing(true)

  let thePageIsVisible = true

  let theScreenIsLocked = false

  let lookAtTheWindow: () => void = () => {}

  let thePageReceipt: PageReceipt | null = null

  function intoTheStallLog(line: string): void {
    logWarn('stall', line)
  }

  function createWindow(): void {
    if (BrowserWindow.getAllWindows().some((win) => appSetupWindows.has(win.webContents))) return
    const window = createPlacedWindow(hidden(), () => ({
      ...nativeTitleBarOptions(process.platform, themes()?.titleBar()),
      show: false,
      title: 'BroCrew',
      backgroundColor: themes()?.background() ?? DEFAULT_THEME_BACKGROUND,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
        ...(phone ? { additionalArguments: [PHONE_ACCESS_WINDOW_ARGUMENT] } : {}),
      },
    }))
    appSetupWindows.add(window.webContents)
    storageAppWindows.add(window.webContents)
    if (hidden()) keepOutOfSight(window)
    window.webContents.once('did-finish-load', () => signalFirstWindowLoad())
    thePageIsVisible = true
    const sight = (): void => {
      if (window.isDestroyed()) return
      const inUse =
        window.isVisible() &&
        !window.isMinimized() &&
        window.isFocused() &&
        thePageIsVisible &&
        !theScreenIsLocked
      if (inUse) whatTheAppWasDoing.inSight()
      else whatTheAppWasDoing.outOfSight()
    }
    lookAtTheWindow = sight
    window.on('show', sight)
    window.on('hide', sight)
    window.on('minimize', sight)
    window.on('restore', sight)
    window.on('focus', sight)
    window.on('blur', sight)
    window.on('closed', () => whatTheAppWasDoing.outOfSight())
    installAppNavigation(window)
    installEscapeFromFrames(window.webContents)
    logWhenThePageStopsAnswering(window, intoTheStallLog)
    if (process.platform === 'darwin') installQuitKey(window.webContents, () => app.quit())
    const entry = appDocument()
    refusePermissionsToPages(window.webContents.session)
    installNavigationGuard(
      window.webContents,
      entry,
      (url) => void shell.openExternal(url),
      (id, path) => host()?.personDocuments.openBeside(id, path) ?? false,
      pressesWithoutAMouse(window),
    )
    installRightClickMenu(window.webContents, (menu) =>
      Menu.buildFromTemplate(menu).popup({ window }),
    )

    const contents = window.webContents
    const ownerId = sinkOwnerId(contents)
    const releaseSessions = (): void => {
      void host()?.closeSessionsForOwner(ownerId)
    }
    const letGoOfSessions = (): void => {
      void host()?.closeSessionsForOwner(ownerId, 'it-comes-back')
    }
    installSessionRelease(contents, releaseSessions, () => {
      if (contents.isDestroyed() && phone?.keepAfterClose(contents, letGoOfSessions)) return
      letGoOfSessions()
    })
    phone?.opened(contents)

    if (entry.devServerUrl !== undefined) {
      void window.loadURL(entry.devServerUrl)
    } else {
      void window.loadFile(entry.indexHtml)
    }
  }

  function receivePageReports(closing: () => boolean): PageReceipt {
    thePageReceipt = aPageReceipt({
      closing,
      log: intoTheStallLog,
      visibility: (visible) => {
        thePageIsVisible = visible
        lookAtTheWindow()
      },
    })
    return thePageReceipt
  }

  function startWatching(work: MainThreadWork): void {
    try {
      const watch = startStallWatch({
        work,
        log: intoTheStallLog,
        lifecycle: whatTheAppWasDoing,
      })
      startWatchHealth({
        watch,
        log: intoTheStallLog,
        andAlso: () => {
          const page =
            thePageReceipt === null
              ? null
              : pageHeardSays(thePageReceipt.takeHeard(), performance.now())
          const asks = windowAsksSays()
          return page === null ? asks : asks === null ? page : `${page}; ${asks}`
        },
      })
      powerMonitor.on('lock-screen', () => {
        theScreenIsLocked = true
        lookAtTheWindow()
      })
      powerMonitor.on('unlock-screen', () => {
        theScreenIsLocked = false
        lookAtTheWindow()
      })
      powerMonitor.on('suspend', () => {
        phone?.endLinks()
        whatTheAppWasDoing.asleep()
      })
      powerMonitor.on('resume', () => {
        phone?.wake()
        whatTheAppWasDoing.awake()
      })
    } catch (error) {
      console.warn('the stall watch could not start:', error)
    }
  }

  return {
    firstWindowLoad,
    createWindow,
    receivePageReports,
    startWatching,
    appOverTheLast: (ms: number) => whatTheAppWasDoing.overTheLast(ms),
    isSetupWindow: (contents: WebContents) => appSetupWindows.has(contents),
    isStorageWindow: (contents: WebContents) => storageAppWindows.has(contents),
  }
}

function appDocument(): AppDocument {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  return {
    indexHtml: join(__dirname, '../renderer/index.html'),
    ...(devServerUrl ? { devServerUrl } : {}),
  }
}

export function isDevServer(): boolean {
  return appDocument().devServerUrl !== undefined
}
