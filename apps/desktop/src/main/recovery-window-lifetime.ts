import { app, BrowserWindow, shell } from 'electron'
import type { ProgressListener, RecoveryService, StartupVerdict } from '../shared/recovery'
import { ipcMain } from './app-ipc'
import { sayAtOnce } from './logging/log'
import { openRecoveryWindow, registerRecoveryIpc, tellTheWindow } from './recovery-window'
import type { WorkingOn } from './recovery/coordinator'
import { createHistoryReader } from './recovery/history-reader'
import { CLOSED_WHILE_CHECKING, FAIL_LINE } from './recovery/log-lines'
import { createRecoveryCalls, type RecoveryCalls } from './recovery/window-calls'
import { readTheSystemZoneNow } from './system-zone'

const SAY_WORKING_AFTER_MS = 2000

interface RecoveryWindowOptions {
  hidden(): boolean
  actions(): RecoveryService
  endProcess(code: number): void
}

export function createRecoveryWindowLifetime({
  hidden,
  actions,
  endProcess,
}: RecoveryWindowOptions) {
  let recoveryCalls: RecoveryCalls | null = null
  let recoveryWindow: BrowserWindow | null = null
  let workingOnNow: WorkingOn | null = null
  let workingTimer: ReturnType<typeof setTimeout> | null = null
  let workingShown: WorkingOn | null = null
  let step: { done: number; total: number } | null = null
  let checkingTheData = false
  let closedWhileCheckingSaid = false

  function checking(): void {
    checkingTheData = true
  }

  const progress: ProgressListener = (done, total) => recoveryCalls?.progress(done, total)

  function stopCheckingTheData(): void {
    checkingTheData = false
    if (workingTimer !== null) clearTimeout(workingTimer)
    workingTimer = null
    workingOnNow = null
    step = null
  }

  /** The update's verdict says which index is being built, so a window that opens late still shows it. */
  function working(what: WorkingOn): StartupVerdict {
    return what === 'update' && step !== null
      ? { kind: 'working', what, step }
      : { kind: 'working', what }
  }

  function sayStep(done: number, total: number): void {
    step = { done, total }
    if (recoveryCalls !== null && workingShown === 'update') showRecovery(working('update'))
  }

  function sayWorkingIfItTakesLong(what: WorkingOn): void {
    if (recoveryCalls !== null) {
      if (workingShown !== null && workingShown !== what) showRecovery(working(what))
      return
    }
    workingOnNow = what
    if (hidden()) return
    // A copy before an upgrade takes long enough that the window says so at once.
    if (what === 'checkpoint') {
      if (workingTimer !== null) clearTimeout(workingTimer)
      workingTimer = null
      showRecovery(working(what))
      return
    }
    if (workingTimer !== null) return
    workingTimer = setTimeout(() => {
      workingTimer = null
      if (workingOnNow !== null && recoveryCalls === null) {
        showRecovery(working(workingOnNow))
      }
    }, SAY_WORKING_AFTER_MS)
  }

  function sayClosedWhileChecking(): void {
    if (closedWhileCheckingSaid) return
    closedWhileCheckingSaid = true
    sayAtOnce(FAIL_LINE)
    sayAtOnce(CLOSED_WHILE_CHECKING)
  }

  function showRecovery(verdict: StartupVerdict): void {
    workingShown = verdict.kind === 'working' ? verdict.what : null
    if (recoveryCalls !== null) {
      recoveryCalls.settle(verdict)
    } else {
      recoveryCalls = createRecoveryCalls({
        service: actions(),
        verdict,
        openReader: (database) => createHistoryReader(database),
        zone: () => readTheSystemZoneNow(),
        sendVerdict: (settled) => tellTheWindow(recoveryWindow, { verdict: settled }),
        sendProgress: (done, total) => tellTheWindow(recoveryWindow, { done, total }),
        quit: () => quitFromRecovery(),
        relaunch: () => relaunchIntoANormalStart(),
        reveal: (path) => shell.showItemInFolder(path),
      })
      registerRecoveryIpc(ipcMain, () => recoveryWindow, recoveryCalls)
    }
    openTheRecoveryWindow()
  }

  function openTheRecoveryWindow(): void {
    if (recoveryWindow !== null) return
    const opened = openRecoveryWindow({
      hidden: hidden(),
      openExternal: (url) => void shell.openExternal(url),
      release: () => recoveryCalls?.close(),
      onClosed: () => {
        if (recoveryWindow !== opened) return
        recoveryWindow = null
        quitFromRecovery()
      },
    })
    recoveryWindow = opened
  }

  function quitFromRecovery(): void {
    noteQuit()
    recoveryCalls?.close()
    endProcess(1)
  }

  function relaunchIntoANormalStart(): void {
    recoveryCalls?.close()
    app.relaunch()
    endProcess(0)
  }

  function handOverToTheAppWindow(): void {
    const handed = recoveryWindow
    if (handed === null) return
    recoveryWindow = null
    recoveryCalls?.close()
    handed.close()
  }

  function showFailure(verdict: StartupVerdict): void {
    showRecovery(verdict)
    for (const window of BrowserWindow.getAllWindows()) {
      if (window !== recoveryWindow) window.destroy()
    }
  }

  function showAgain(): void {
    if (recoveryCalls !== null) openTheRecoveryWindow()
  }

  function noteQuit(): void {
    if (checkingTheData) sayClosedWhileChecking()
  }

  return {
    checking,
    stopCheckingTheData,
    sayWorkingIfItTakesLong,
    sayStep,
    progress,
    showFailure,
    showAgain,
    handOverToTheAppWindow,
    noteQuit,
    get closedWhileChecking() {
      return closedWhileCheckingSaid
    },
  }
}
