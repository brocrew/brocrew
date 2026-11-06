import { randomUUID } from 'node:crypto'
import {
  type WorkspacePluginEnabled,
  workspacePluginKey,
  ActivationSnapshot,
  Event,
  OperationRequest,
  equalState,
  frozen,
  refuseState,
  stateInput,
  Operation,
} from './format'
import { PluginStateDisk, readInstalledPluginDescriptor, type PluginDiskOptions } from './disk'
import { newLifecycle, planOperation, type LifecycleState } from './machine'

/** Persistent installation selection and independent workspace preferences. */
export class GlobalPluginState {
  private constructor(private readonly disk: PluginStateDisk) {}
  static create(options: PluginDiskOptions): GlobalPluginState {
    const disk = new PluginStateDisk(options, true)
    try {
      disk.append(newLifecycle(), { kind: 'created', rootId: randomUUID(), epoch: randomUUID() })
      return new GlobalPluginState(disk)
    } catch (error) {
      disk.close()
      throw error
    }
  }
  static open(options: PluginDiskOptions): GlobalPluginState {
    const disk = new PluginStateDisk(options)
    try {
      disk.reclaim()
      return new GlobalPluginState(disk)
    } catch (error) {
      disk.close()
      throw error
    }
  }
  /** Read-only installation display; never repairs or starts a plugin. */
  static observeInstallations(options: PluginDiskOptions) {
    const disk = new PluginStateDisk(options, false, true)
    try {
      const state = disk.loadForObservation()
      return {
        installed: [...state.admitted.keys()],
        pending: state.pending?.request.consent.pluginId ?? null,
      }
    } finally {
      disk.close()
    }
  }
  /** Read the selected release without mutating state or executing plugin code. */
  static readInstalledPackage(options: PluginDiskOptions, id: string) {
    return readInstalledPluginDescriptor(options, id)
  }
  close(): void {
    this.disk.close()
  }
  /** FIFO async ownership; synchronous calls by this owner stay reentrant across awaits. */
  withExclusive<T>(run: () => Promise<T>): Promise<T> {
    return this.disk.withExclusive(run)
  }
  /** The supervisor retains this only while it holds its actual lifetime lease. */
  retainOwnerReadSnapshot(): () => void {
    return this.disk.retainOwnerReadSnapshot()
  }
  /** A view belongs to one synchronous decision and is reacquired after every await. */
  readView() {
    return this.disk.read((state) => {
      const choice = (
        field: 'workspaceEnabled' | 'workspaceTitlesEnabled',
        workspace: string,
        id: string,
      ) => {
        const row = state[field].get(workspacePluginKey(workspace, id))
        return Object.freeze(
          row
            ? { enabled: row.enabled, revision: row.revision }
            : { enabled: field === 'workspaceEnabled', revision: 0 },
        )
      }
      const current = (id: string) => frozen(this.selected(state, id))
      return Object.freeze({
        sequence: state.sequence,
        inspect: () => this.inspectView(state),
        guard: (id: string) => frozen(state.guards.get(id) ?? null),
        pending: () => frozen(state.pending),
        currentInstallation: current,
        currentInstallations: () =>
          frozen([...state.admitted.values()].filter((entry) => current(entry.pluginId))),
        getEnabled: (workspace: string, id: string) => choice('workspaceEnabled', workspace, id),
        getTitlesEnabled: (workspace: string, id: string) =>
          choice('workspaceTitlesEnabled', workspace, id),
      })
    })
  }
  inspect() {
    return this.disk.read((state) => this.inspectView(state))
  }
  private inspectView(state: LifecycleState) {
    const current = frozen({
      rootId: state.rootId,
      epoch: state.epoch,
      sequence: state.sequence,
      guards: [...state.guards.values()],
      pending: state.pending,
      reservation: state.reservation,
    })
    const disk = this.disk
    let history: ReturnType<PluginStateDisk['operationHistory']> | undefined
    return Object.freeze({
      ...current,
      get operations() {
        return frozen((history ??= disk.operationHistory(state)))
      },
    })
  }
  getEnabled(workspaceId: string, pluginId: string): WorkspacePluginEnabled {
    return this.readView().getEnabled(workspaceId, pluginId)
  }
  setEnabled(workspaceId: string, pluginId: string, enabled: boolean): WorkspacePluginEnabled {
    return frozen(this.disk.setWorkspaceChoice('workspaceEnabled', workspaceId, pluginId, enabled))
  }
  getTitlesEnabled(workspaceId: string, pluginId: string): WorkspacePluginEnabled {
    return this.readView().getTitlesEnabled(workspaceId, pluginId)
  }
  setTitlesEnabled(
    workspaceId: string,
    pluginId: string,
    enabled: boolean,
  ): WorkspacePluginEnabled {
    return frozen(
      this.disk.setWorkspaceChoice('workspaceTitlesEnabled', workspaceId, pluginId, enabled),
    )
  }
  currentInstallation(pluginId: string) {
    return this.readView().currentInstallation(pluginId)
  }
  currentInstallations() {
    return this.readView().currentInstallations()
  }

  private selected(state: LifecycleState, pluginId: string) {
    const pending = state.pending?.request.consent
    if (pending && (pending.action === 'global-restore' || pending.pluginId === pluginId))
      return null
    return state.admitted.get(pluginId) ?? null
  }
  /** Indexed retry lookup; ordinary operations do not scan retained history. */
  operation(operationId: string) {
    return frozen(this.disk.operation(operationId))
  }
  /** Only each plugin's latest selected operation can need filesystem recovery. */
  recoveryOperations() {
    return frozen(this.disk.recoveryOperations())
  }

  /** Kept for callers upgrading from the journal format; no reader floor is written. */
  requireUpdateReader(): void {}
  /** Persist the operation and its allocation before installer effects. */
  prepare(input: unknown): Readonly<Operation> {
    const request = stateInput(input, OperationRequest)
    const state = this.disk.load()
    const previous = this.disk.operation(request.operationId)
    if (previous !== undefined) {
      if (!equalState(previous.operation.request, request)) refuseState('conflict')
      if (
        previous.status === 'prepared' &&
        state.pending &&
        state.pending.request.operationId !== request.operationId
      )
        refuseState('busy')
      if (previous.status === 'prepared' && !state.pending) {
        if (
          request.consent.action === 'global-restore' &&
          request.consent.expectedSequence !== state.sequence
        )
          refuseState('conflict')
        const planned = Operation.parse(
          planOperation(
            state,
            { ...request, consent: { ...request.consent, expectedSequence: state.sequence } },
            previous.operation.allocated,
          ),
        )
        if (!equalState(planned.next, previous.operation.next)) refuseState('conflict')
        this.disk.prepare(state, previous.operation)
      }
      return frozen(previous.operation)
    }
    if (request.consent.action !== 'global-restore') this.active(state)
    const allocated = { installId: randomUUID(), incarnation: randomUUID(), epoch: randomUUID() }
    const operation = planOperation(state, request, allocated)
    this.disk.prepare(state, operation)
    return frozen(operation)
  }
  /** Select a completed installation after its caller finishes the filesystem operation. */
  complete(operationId: string): void {
    this.resolve(operationId, true)
  }
  /** Abort keeps the previous selected installation; caller cleans only its unpublished code. */
  abort(operationId: string): void {
    this.resolve(operationId, false)
  }
  private resolve(operationId: string, success: boolean): void {
    const state = this.disk.load()
    if (state.pending?.request.operationId === operationId) {
      this.disk.resolve(state, success)
      return
    }
    const operation = this.disk.operation(operationId)
    if (operation?.status === (success ? 'completed' : 'aborted')) return
    refuseState('conflict')
  }

  private active(state: LifecycleState): ActivationSnapshot {
    if (state.pending !== null) refuseState('busy')
    return {
      format: 1,
      rootId: state.rootId,
      epoch: state.epoch,
      entries: [...state.admitted.values()],
    }
  }
  /** Export the selected installations for backup. */
  exportActivation(): Readonly<ActivationSnapshot> {
    const state = this.disk.load()
    return frozen(this.active(state))
  }
}
