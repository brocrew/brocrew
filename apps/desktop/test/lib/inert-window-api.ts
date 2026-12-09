import type { ProviderSetupBridge } from '../../src/shared/provider-setup'
import type { UpdatesBridge } from '../../src/shared/updates'
import type { VoiceBridge } from '../../src/shared/voice'

/**
 * What the window reads as it mounts, for a test window or client that leaves it out:
 * subscriptions that never fire and reads that never answer, so a mount changes nothing.
 */
const never = <T>(): Promise<T> => new Promise<T>(() => {})
const quiet = (): (() => void) => () => {}

const inertUpdates: UpdatesBridge = {
  read: never,
  checkNow: never,
  set: never,
  download: never,
  restartPlan: never,
  restartNow: never,
  restartWhenQuiet: never,
  cancelRestart: never,
  onChanged: quiet,
}

/** Dictation on a computer that has none. */
export const inertVoice: VoiceBridge = {
  supported: false,
  start: never,
  stop: never,
  cancel: never,
  openSettings: never,
  onState: quiet,
}

/** The desktop members read at mount. */
export const inertDesktop = {
  updates: inertUpdates,
  onClosing: quiet,
  onNavigate: quiet,
  waitingCount: { read: never, onWaitingCount: quiet },
  attentionPreference: { read: never, write: never },
}

/** Provider setup, read as a Providers card mounts. */
export const inertSetup: ProviderSetupBridge = {
  state: never,
  onState: quiet,
  install: never,
  signIn: never,
  cancel: never,
}

/** The composer member read at mount. */
export const inertComposer = { voice: inertVoice }

/** The runtime and session members read at mount, and the paths a drawn message asks about. */
export const inertRuntime = {
  onChanged: quiet,
  onProvidersChanged: quiet,
  providerVersions: never,
  currentEpoch: never,
  listRecentConversations: never,
  resolveMessagePaths: never,
  revealMessagePath: never,
  openMessagePath: never,
}

/** A window's api with only what a mount reads. */
export const inertWindowApi = {
  ...inertDesktop,
  ...inertComposer,
  runtime: inertRuntime,
  providerSetup: inertSetup,
}

/** A plain test double inherits from `inert` whatever it leaves out; it is returned as given. */
export function withInert<T>(given: T, inert: object): T {
  if (
    given !== null &&
    typeof given === 'object' &&
    Object.getPrototypeOf(given) === Object.prototype &&
    given !== inert
  )
    Object.setPrototypeOf(given, inert)
  return given
}
