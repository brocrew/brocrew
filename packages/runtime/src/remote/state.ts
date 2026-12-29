import type { RuntimeEvent } from '../events'
import type { SessionHandle, StartOptions } from '../runtime'

/** A request of a provider that a person answers. */
export type OpenRequest = Extract<
  RuntimeEvent,
  { type: 'permission_request' | 'user_input_request' }
>

export interface RemoteSessionState {
  ref: SessionHandle['ref']
  launchedAs: SessionHandle['launchedAs']
  agentInfo: SessionHandle['agentInfo']
  instructionSources: SessionHandle['instructionSources']
  launchSettings: SessionHandle['launchSettings']
  approval: SessionHandle['approval']
  blanketGrants: SessionHandle['blanketGrants']
  settings: SessionHandle['settings']
  workFolders: SessionHandle['workFolders']
  planNeedsGoAhead: boolean
  status: ReturnType<SessionHandle['status']>
  retiring: boolean
  signInTag: string | null | undefined
  account: ReturnType<NonNullable<SessionHandle['account']>>
  methods: string[]
  /** Facts about the host's machine, sent only by a host on the app's machine. */
  machine?: {
    providerPid: SessionHandle['providerPid']
    signInSuperseded: SessionHandle['signInSuperseded']
    signInCopyAtLaunch: unknown
  }
}

export const remoteMethods = [
  'send',
  'compact',
  'respondPermission',
  'respondUserInput',
  'setApprovalMode',
  'setModel',
  'setReasoningEffort',
  'setPlanMode',
  'setWorkFolders',
  'interrupt',
  'close',
  'endEverythingTheTurnStarted',
  'stopBackgroundWork',
  'childState',
  'childInput',
  'carryOn',
  'providerCommands',
  'awaitProcessExit',
  'commandOutput',
  'toolAnswer',
  // The plugin routes a provider is given are reached through its host's proxy, wherever it runs.
  'refreshManagedPlugins',
  'awaitManagedPlugins',
  'managedPluginHealth',
] as const satisfies readonly (keyof SessionHandle)[]

/** A launch's callbacks into the app, answered over the host's link. */
export const launchCallbacks = [
  'startPhases',
  'beforeSkillDiscovery',
  'observeManagedPlugins',
  'keepsNotice',
  'onSessionCreated',
] as const satisfies readonly (keyof StartOptions)[]

export type LaunchCallback = (typeof launchCallbacks)[number]

/** About the host's machine, so offered only by a host on the app's machine. */
export const machineMethods = [
  'checkSignIn',
  'signInIsTheSameAccount',
  'signInCopyAtLaunch',
] as const satisfies readonly (keyof SessionHandle)[]

const methodsFor = new WeakMap<SessionHandle, string[]>()

export function sessionState(handle: SessionHandle, onTheAppsMachine = false): RemoteSessionState {
  let methods = methodsFor.get(handle)
  if (!methods) {
    methods = remoteMethods.filter(
      (name) =>
        typeof handle[name] === 'function' &&
        (name !== 'awaitProcessExit' || handle.awaitProcessExit?.() !== undefined),
    )
    methodsFor.set(handle, methods)
  }
  if (onTheAppsMachine) {
    methods = [...methods, ...machineMethods.filter((name) => typeof handle[name] === 'function')]
  }
  return {
    ...(onTheAppsMachine && {
      machine: {
        providerPid: handle.providerPid,
        signInSuperseded: handle.signInSuperseded,
        signInCopyAtLaunch: handle.signInCopyAtLaunch?.(),
      },
    }),
    ref: handle.ref,
    launchedAs: handle.launchedAs,
    agentInfo: handle.agentInfo,
    instructionSources: handle.instructionSources,
    launchSettings: handle.launchSettings,
    approval: handle.approval,
    blanketGrants: handle.blanketGrants,
    settings: handle.settings,
    workFolders: handle.workFolders,
    planNeedsGoAhead: handle.planNeedsGoAhead,
    status: handle.status(),
    retiring: handle.isRetiring?.() ?? false,
    signInTag: handle.signInTag?.(),
    account: handle.account?.(),
    methods,
  }
}

export interface RemoteEvent {
  state: RemoteSessionState
  event?: RuntimeEvent
  /** Which event of its session this is, counted from 1. An older host sends none. */
  n?: number
  /** Which start of its program numbers it. An older host does not say. */
  life?: string
  /** When it happened, by its host's clock, right or wrong. An older host does not say. */
  clock?: number
  accepted?: string
  ended?: true
  error?: string
}
