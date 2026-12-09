import type { RuntimeEvent } from '../events'
import type { SessionHandle } from '../runtime'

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
  builtInSkillsConfirmed: boolean | undefined
  signInTag: string | null | undefined
  account: ReturnType<NonNullable<SessionHandle['account']>>
  methods: string[]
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
  'backgroundWork',
  'stopBackgroundWork',
  'childState',
  'childInput',
  'carryOn',
  'providerCommands',
  'awaitProcessExit',
  'commandOutput',
  'toolAnswer',
] as const satisfies readonly (keyof SessionHandle)[]

const methodsFor = new WeakMap<SessionHandle, string[]>()

export function sessionState(handle: SessionHandle): RemoteSessionState {
  let methods = methodsFor.get(handle)
  if (!methods) {
    methods = remoteMethods.filter(
      (name) =>
        typeof handle[name] === 'function' &&
        (name !== 'awaitProcessExit' || handle.awaitProcessExit?.() !== undefined),
    )
    methodsFor.set(handle, methods)
  }
  return {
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
    builtInSkillsConfirmed: handle.builtInSkillsConfirmed?.(),
    signInTag: handle.signInTag?.(),
    account: handle.account?.(),
    methods,
  }
}

export interface RemoteEvent {
  state: RemoteSessionState
  event?: RuntimeEvent
  accepted?: string
  ended?: true
  error?: string
}
