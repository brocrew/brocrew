import type { AppUpdater } from 'electron-updater'
import type {
  UpdateState,
  UpdatesSettingsChange,
  UpdatesSnapshot,
  WhatARestartWouldStop,
  WhatARestartWouldStopIn,
} from '../shared/updates'
import type { UpdateSettings } from './update-settings'

/** One file a release names in its update file. */
interface ReleaseFile {
  readonly url: string
  readonly sha512: string
  readonly size?: number
}

/** A newer release the feed offered. */
export interface FoundUpdate {
  readonly version: string
  readonly files: readonly ReleaseFile[]
}

export interface UpdatesDeps {
  readonly updateNow?: boolean
  /** Whether updating shows an installer to press through, rather than opening again by itself. */
  readonly installerShows?: () => boolean
  readonly version: string
  /** Why this build never checks, or null when it does. */
  readonly notHere: 'a-development-build' | 'no-release-feed' | null
  readonly settings: { read(): UpdateSettings; write(settings: UpdateSettings): void }
  /** Ask the release feed for a newer release, or null when there is none. */
  check(): Promise<FoundUpdate | null>
  /** Download the update the feed offered. */
  download(found: FoundUpdate, onPercent: (percent: number) => void): Promise<void>
  /** Quit the app so the downloaded update installs. */
  install(): void
  /** The conversations of this app a restart would stop now — read with no `await`. */
  conversationsARestartWouldStop(): readonly WhatARestartWouldStopIn[]
  /**
   * How many other BroCrew workspaces run on this computer, or null when the process list
   * cannot be read.
   */
  otherWorkspacesRunning(): Promise<number | null>
  now(): number
  /** Run `run` after `ms`; answers how to cancel it. */
  later(run: () => void, ms: number): () => void
  publish(snapshot: UpdatesSnapshot): void
  log(line: string): void
}

/** A failure whose message is already the line the person should read, whole. */
export class SaidToThePerson extends Error {}

/** Delay before the first automatic check after start, and after a settings change. */
export const FIRST_CHECK_AFTER_MS = 30_000
/** Then once a day. */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000
/** How often a restart that waits looks again. */
export const QUIET_LOOK_EVERY_MS = 10_000
/**
 * Cap on a failure's first line, which goes to the log and, for a failed restart, into the
 * message the window shows.
 */
const LONGEST_REASON = 200

/** What the window may ask to change, read at the wire: anything else is refused. */
export function parseSettingsChange(said: unknown): UpdatesSettingsChange {
  if (typeof said !== 'object' || said === null || Array.isArray(said)) {
    throw new Error('an update setting is an object')
  }
  const { checkAutomatically, ...rest } = said as Record<string, unknown>
  if (Object.keys(rest).length > 0)
    throw new Error(`unknown update settings: ${Object.keys(rest).join(', ')}`)
  if (checkAutomatically !== undefined && typeof checkAutomatically !== 'boolean') {
    throw new Error('checkAutomatically is true or false')
  }
  return checkAutomatically === undefined ? {} : { checkAutomatically }
}

/** Read electron-updater's singleton from its CommonJS or named export. */
export function theAutoUpdaterOf(exported: unknown): AppUpdater {
  const named = exported as { autoUpdater?: AppUpdater; default?: { autoUpdater?: AppUpdater } }
  const autoUpdater = named.default?.autoUpdater ?? named.autoUpdater
  if (autoUpdater === undefined) throw new Error('electron-updater has no autoUpdater')
  return autoUpdater
}

function nothingWouldStop(stops: WhatARestartWouldStop): boolean {
  return stops.conversations.length === 0 && stops.otherWorkspaces === 0
}

/** The first line of what a failure said, no longer than {@link LONGEST_REASON}. */
function firstLineOf(error: unknown): string {
  const said = error instanceof Error ? error.message : String(error)
  const line = said.split('\n')[0]!.trim()
  return line.length > LONGEST_REASON ? `${line.slice(0, LONGEST_REASON - 1)}…` : line
}

/** The network failures Node names by their code. */
const UNREACHABLE = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
])

/**
 * Classify an update error by electron-updater's code, Node's network code, or, when there
 * is no string code, a Chromium `net::ERR_*` message.
 */
function failureOf(error: unknown): 'no-release' | 'damaged' | 'unreachable' | 'other' {
  const { code, message } =
    typeof error === 'object' && error !== null
      ? (error as { code?: unknown; message?: unknown })
      : {}
  if (
    code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' ||
    code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS'
  )
    return 'no-release'
  // The downloaded file failed its checksum or signature check.
  if (code === 'ERR_CHECKSUM_MISMATCH' || code === 'ERR_UPDATER_INVALID_SIGNATURE') return 'damaged'
  const network =
    typeof code === 'string'
      ? UNREACHABLE.has(code)
      : typeof message === 'string' && message.startsWith('net::ERR_')
  return network ? 'unreachable' : 'other'
}

const UNREACHABLE_SAYS = "BroCrew couldn't reach its releases."

/**
 * What a failed check tells the person — or null when it did not fail at all: there is no release
 * yet, so this is the newest there is. The updater's own words go to the log.
 */
export function whyACheckFailed(error: unknown): string | null {
  const failure = failureOf(error)
  if (failure === 'no-release') return null
  return failure === 'unreachable' ? UNREACHABLE_SAYS : "BroCrew couldn't check for updates."
}

/** What a failed download tells the person. The updater's own words go to the log. */
function whyADownloadFailed(error: unknown): string {
  const failure = failureOf(error)
  if (failure === 'damaged') return 'The download was damaged.'
  return failure === 'unreachable' ? UNREACHABLE_SAYS : "The download didn't finish."
}

/** A line for the log: what the state now is. */
function said(state: UpdateState): string {
  switch (state.kind) {
    case 'not-here':
      return `not checked here (${state.why})`
    case 'idle':
      return state.upToDate ? 'up to date' : 'idle'
    case 'checking':
      return 'checking'
    case 'available':
      return `${state.version} is available`
    case 'downloading':
      return `downloading ${state.version} (${String(state.percent)}%)`
    case 'ready':
      return `${state.version} is ready: restart to update`
    case 'waiting-to-restart':
      return `${state.version} waits to restart until ${String(state.stops.conversations.length)} conversation(s) and ${state.stops.otherWorkspaces === null ? 'any' : String(state.stops.otherWorkspaces)} other workspace(s) are done`
    case 'error':
      return `error: ${state.message}`
  }
}

export interface Updates {
  snapshot(): UpdatesSnapshot
  /** Arm the automatic checks. */
  start(): void
  /** The app is quitting: cancel every timer, and a restart that waits never installs. */
  stop(): void
  checkNow(): Promise<UpdatesSnapshot>
  download(): Promise<UpdatesSnapshot>
  restartWhenQuiet(): UpdatesSnapshot
  cancelRestart(): UpdatesSnapshot
  restartFailed(error: unknown): void
  set(change: UpdatesSettingsChange): UpdatesSnapshot
}

export function createUpdates(deps: UpdatesDeps): Updates {
  let state: UpdateState =
    deps.notHere === null
      ? { kind: 'idle', checkedAt: null, upToDate: false }
      : { kind: 'not-here', why: deps.notHere }
  let found: FoundUpdate | null = null
  let cancelCheck: (() => void) | null = null
  let cancelLook: (() => void) | null = null
  /** Each choice to restart, and each cancel, starts a new one: a look from an older one stops. */
  let restartChoice = 0
  /** From the restart choice until the install begins: after that a cancel changes nothing. */
  let restartChosen = false
  /** The app is quitting: nothing more is armed, and nothing installs. */
  let stopped = false

  const snapshot = (): UpdatesSnapshot => {
    const settings = deps.settings.read()
    return {
      ...(deps.updateNow ? { updateNow: true } : {}),
      ...(deps.installerShows?.() ? { installerShows: true as const } : {}),
      version: deps.version,
      checkAutomatically: settings.checkAutomatically,
      state,
    }
  }
  const become = (next: UpdateState): void => {
    state = next
    deps.log(`updates: ${said(next)}`)
    deps.publish(snapshot())
  }
  /** A failure: the person reads `says`, and the log keeps the updater's own first line. */
  const failed = (doing: string, error: unknown, says: string): void => {
    deps.log(`updates: could not ${doing}: ${firstLineOf(error)}`)
    become({ kind: 'error', message: says, at: deps.now() })
  }
  const restartFailedWith = (error: unknown): void =>
    failed('restart to update', error, `BroCrew could not restart to update: ${firstLineOf(error)}`)
  /** The automatic check: only when the switch is on now, only from rest, and never a download. */
  const automatically = (): void => {
    cancelCheck = null
    const atRest = state.kind === 'idle' || state.kind === 'error'
    if (atRest && deps.settings.read().checkAutomatically) void checkNow()
    arm(CHECK_EVERY_MS)
  }
  const arm = (after: number): void => {
    cancelCheck?.()
    cancelCheck = null
    if (deps.notHere !== null || stopped) return
    cancelCheck = deps.later(automatically, after)
  }

  async function checkNow(): Promise<UpdatesSnapshot> {
    if (state.kind !== 'idle' && state.kind !== 'error' && state.kind !== 'available') {
      return snapshot()
    }
    become({ kind: 'checking' })
    try {
      found = await deps.check()
      become(
        found === null
          ? { kind: 'idle', checkedAt: deps.now(), upToDate: true }
          : { kind: 'available', version: found.version },
      )
    } catch (error) {
      found = null
      const why = whyACheckFailed(error)
      if (why === null) become({ kind: 'idle', checkedAt: deps.now(), upToDate: true })
      else failed('check for updates', error, why)
    }
    return snapshot()
  }

  async function download(): Promise<UpdatesSnapshot> {
    if (stopped || state.kind !== 'available' || found === null) return snapshot()
    let refreshed: FoundUpdate | null = found
    become({ kind: 'checking' })
    try {
      refreshed = await deps.check()
    } catch (error) {
      deps.log(`updates: could not refresh before download: ${firstLineOf(error)}`)
    }
    if (stopped) return snapshot()
    found = refreshed
    if (refreshed === null) {
      become({ kind: 'idle', checkedAt: deps.now(), upToDate: true })
      return snapshot()
    }
    const offered = refreshed
    // Publish once per whole percent, not once per progress event.
    let told = -1
    const progress = (percent: number): void => {
      const now = Math.round(percent)
      if (now === told) return
      told = now
      become({ kind: 'downloading', version: offered.version, percent: now })
    }
    progress(0)
    try {
      await deps.download(offered, progress)
      become({ kind: 'ready', version: offered.version, how: 'restart', path: null })
    } catch (error) {
      failed(`download ${offered.version}`, error, whyADownloadFailed(error))
    }
    return snapshot()
  }

  function restartWhenQuiet(): UpdatesSnapshot {
    const ready = state
    if (
      stopped ||
      !((ready.kind === 'ready' && ready.how === 'restart') || ready.kind === 'waiting-to-restart')
    ) {
      return snapshot()
    }
    const version = ready.version
    const choice = ++restartChoice
    restartChosen = true
    let otherWorkspaces = ready.kind === 'waiting-to-restart' ? ready.stops.otherWorkspaces : null
    const sayItWaits = (stops: WhatARestartWouldStop): void => {
      if (
        state.kind !== 'waiting-to-restart' ||
        JSON.stringify(state.stops) !== JSON.stringify(stops)
      ) {
        become({ kind: 'waiting-to-restart', version, stops })
      }
    }
    const lookAgainLater = (): void => {
      cancelLook = deps.later(() => void look(), QUIET_LOOK_EVERY_MS)
    }
    const look = async (): Promise<void> => {
      cancelLook = null
      if (choice !== restartChoice) return
      try {
        // This app's conversations first: while one is busy the computer's process list is not
        // read at all (on Windows that is a PowerShell, every look).
        const busy = deps.conversationsARestartWouldStop()
        // Said before the process list is read: that can take many seconds on a slow PC, and the
        // press must show at once.
        sayItWaits({ conversations: busy, otherWorkspaces })
        if (busy.length > 0) {
          lookAgainLater()
          return
        }
        otherWorkspaces = await deps.otherWorkspacesRunning()
        // Cancelled, chosen again, or quitting, while it looked: the latest word stands.
        if (choice !== restartChoice) return
        // A process list that could not be read is no reason to wait forever: it counts as none.
        if (otherWorkspaces === null) {
          deps.log('updates: other BroCrew windows could not be counted; restarting anyway')
          otherWorkspaces = 0
        }
        // Read the conversations again after the await and install in the same synchronous turn, so
        // a conversation that started during the process-list read is caught.
        const stops = { conversations: deps.conversationsARestartWouldStop(), otherWorkspaces }
        if (!nothingWouldStop(stops)) {
          sayItWaits(stops)
          lookAgainLater()
          return
        }
        restartChosen = false
        restartChoice += 1
        deps.log(`updates: restarting to install ${version}`)
        try {
          deps.install()
        } catch (error) {
          // The choice was just spent, so only this failure, said whole, still has its turn.
          if (!(error instanceof SaidToThePerson)) throw error
          failed('restart to update', error, error.message)
        }
      } catch (error) {
        if (choice !== restartChoice) return
        restartChosen = false
        restartFailedWith(error)
      }
    }
    cancelLook?.()
    void look()
    return snapshot()
  }

  function cancelRestart(): UpdatesSnapshot {
    if (!restartChosen) return snapshot()
    restartChosen = false
    restartChoice += 1
    cancelLook?.()
    cancelLook = null
    if (state.kind === 'waiting-to-restart') {
      become({ kind: 'ready', version: state.version, how: 'restart', path: null })
    }
    return snapshot()
  }

  function set(change: UpdatesSettingsChange): UpdatesSnapshot {
    const was = deps.settings.read()
    deps.settings.write({ checkAutomatically: change.checkAutomatically ?? was.checkAutomatically })
    arm(FIRST_CHECK_AFTER_MS)
    deps.publish(snapshot())
    return snapshot()
  }

  return {
    snapshot,
    start: () => arm(FIRST_CHECK_AFTER_MS),
    stop: () => {
      stopped = true
      restartChosen = false
      restartChoice += 1
      cancelCheck?.()
      cancelLook?.()
      cancelCheck = null
      cancelLook = null
    },
    checkNow,
    download,
    restartWhenQuiet,
    cancelRestart,
    restartFailed: (error) => {
      if (stopped || (state.kind !== 'ready' && state.kind !== 'waiting-to-restart')) return
      cancelRestart()
      restartFailedWith(error)
    },
    set,
  }
}
