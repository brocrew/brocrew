import { strictPluginJson } from '../strict-json'
import {
  type Installation,
  type Operation,
  type OperationRequest,
  STATE_LIMITS,
  StateFile,
  refuseState,
} from './format'

export interface LifecycleState {
  rootId: string
  epoch: string
  /** Goes up by one with every change. A consent names the sequence it was given against. */
  sequence: number
  /** Every plugin ever installed, removed ones too. */
  guards: Map<string, Installation>
  admitted: Map<string, Installation>
  /** The latest operation of each plugin. */
  operations: Map<string, { operation: Operation; status: 'prepared' | 'completed' | 'aborted' }>
  pending: Operation | null
}
export function newLifecycle(rootId: string, epoch: string): LifecycleState {
  return {
    rootId,
    epoch,
    sequence: 0,
    guards: new Map(),
    admitted: new Map(),
    operations: new Map(),
    pending: null,
  }
}
export function planOperation(
  state: LifecycleState,
  request: OperationRequest,
  allocated: Operation['allocated'],
): Operation {
  if (state.pending !== null) refuseState('busy')
  const consent = request.consent
  if (consent.expectedSequence !== state.sequence) refuseState('conflict')
  if (consent.release !== null) {
    const known = [
      ...[...state.operations.values()].map(({ operation }) => operation.request.consent),
      ...state.guards.values(),
    ]
    if (
      known.some(
        (prior) =>
          prior.pluginId === consent.pluginId &&
          prior.release?.version === consent.release!.version &&
          (prior.release.archiveSha256 !== consent.release!.archiveSha256 ||
            prior.release.manifestSha256 !== consent.release!.manifestSha256),
      )
    )
      refuseState('conflict')
  }
  let next: Installation
  const before = state.guards.get(consent.pluginId)
  if (consent.expectedInstallId !== (before?.installId ?? null)) refuseState('conflict')
  const sequence = (before?.lifecycleSequence ?? 0) + 1
  if (!Number.isSafeInteger(sequence)) refuseState('limit')
  if (consent.action === 'install') {
    if (
      (before !== undefined && before.phase !== 'removed') ||
      consent.release === null ||
      (before === undefined && state.guards.size >= STATE_LIMITS.plugins)
    )
      refuseState('conflict')
    next = {
      pluginId: consent.pluginId,
      installId: allocated.installId,
      incarnation: allocated.incarnation,
      lifecycleSequence: sequence,
      releaseRevision: 1,
      configRevision: 0,
      release: consent.release,
      phase: 'prepared',
    }
  } else {
    if (before === undefined || before.phase !== 'active') refuseState('conflict')
    if (consent.action === 'uninstall') {
      if (consent.release !== null) refuseState('conflict')
      next = { ...before, lifecycleSequence: sequence, phase: 'removed' }
    } else {
      if (!state.admitted.has(consent.pluginId)) refuseState('conflict')
      if (
        consent.release === null ||
        !Number.isSafeInteger(before.releaseRevision + 1) ||
        consent.release.dataSchema !== before.release.dataSchema
      )
        refuseState('conflict')
      next = {
        ...before,
        incarnation: allocated.incarnation,
        lifecycleSequence: sequence,
        releaseRevision: before.releaseRevision + 1,
        release: consent.release,
        phase: 'prepared',
      }
    }
  }
  return { request, allocated, next }
}
/** What an operation leaves its plugin as. A failed update leaves the release it was replacing. */
function outcome(state: LifecycleState, operation: Operation, success: boolean): Installation {
  const next = operation.next,
    action = operation.request.consent.action
  if (!success && action === 'update') return state.admitted.get(next.pluginId)!
  return { ...next, phase: success && action !== 'uninstall' ? 'active' : 'removed' }
}
export function admitOperation(state: LifecycleState, operation: Operation): void {
  state.pending = operation
  state.operations.set(operation.request.operationId, { operation, status: 'prepared' })
  state.guards.set(operation.next.pluginId, operation.next)
}
/** The pending operation completes or aborts, and the admitted set follows its outcome. */
export function resolveOperation(state: LifecycleState, success: boolean): void {
  const pending = state.pending
  if (pending === null) refuseState('conflict')
  const resolved = outcome(state, pending, success)
  state.guards.set(resolved.pluginId, resolved)
  const active = [...new Map(state.admitted).set(resolved.pluginId, resolved)]
    .filter(([, entry]) => entry.phase === 'active')
    .sort(([left], [right]) => (left < right ? -1 : 1))
  state.admitted = new Map(active)
  state.pending = null
  state.operations.set(pending.request.operationId, {
    operation: pending,
    status: success ? 'completed' : 'aborted',
  })
}
export function keepLatestPerPlugin(state: LifecycleState): void {
  const latest = new Map<string, string>()
  for (const [id, { operation }] of state.operations)
    latest.set(operation.request.consent.pluginId, id)
  const kept = new Set(latest.values())
  for (const id of [...state.operations.keys()]) if (!kept.has(id)) state.operations.delete(id)
}
export function encodeStateFile(state: LifecycleState): Buffer {
  const file: StateFile = {
    format: 2,
    rootId: state.rootId,
    epoch: state.epoch,
    sequence: state.sequence,
    plugins: [...state.guards.values()],
    active: [...state.admitted.values()],
    pending: state.pending,
    operations: [...state.operations.values()],
  }
  const bytes = Buffer.from(JSON.stringify(file))
  if (bytes.length > STATE_LIMITS.stateBytes) refuseState('limit')
  return bytes
}
export function decodeStateFile(bytes: Uint8Array): LifecycleState {
  let file: StateFile
  try {
    const parsed = StateFile.safeParse(strictPluginJson(bytes, STATE_LIMITS.stateBytes))
    if (!parsed.success) refuseState('corrupt')
    file = parsed.data
  } catch {
    return refuseState('corrupt')
  }
  return {
    rootId: file.rootId,
    epoch: file.epoch,
    sequence: file.sequence,
    guards: new Map(file.plugins.map((entry) => [entry.pluginId, entry])),
    admitted: new Map(file.active.map((entry) => [entry.pluginId, entry])),
    operations: new Map(
      file.operations.map((entry) => [entry.operation.request.operationId, entry]),
    ),
    pending: file.pending,
  }
}
