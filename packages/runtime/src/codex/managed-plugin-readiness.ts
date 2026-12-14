import type { CodexTransport } from './codex-transport'
import { wrapUnknown, type RuntimeEvent } from '../events'
import { sameManagedRoute, type ManagedPluginMcpServer } from '../managed-plugin-mcp'
import { observeManagedPlugins, type ManagedPluginObserver } from '../managed-plugin-observation'

type ManagedPluginReadiness = 'ready' | 'unavailable' | 'cancelled'

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Observe this thread's connections; a failed plugin never makes the turn fail. */
function waitForManagedPluginTools(
  transport: Pick<CodexTransport, 'request' | 'closedSignal'>,
  threadId: string,
  names: readonly string[],
  turnSignal: AbortSignal,
  observer?: ManagedPluginObserver,
): Promise<ManagedPluginReadiness> {
  const signal = transport.closedSignal
    ? AbortSignal.any([turnSignal, transport.closedSignal])
    : turnSignal
  if (signal.aborted) return Promise.resolve('cancelled')
  if (names.length === 0) return Promise.resolve('ready')
  return new Promise((resolve) => {
    let settled = false
    const observed = new Set<string>()
    const observe: ManagedPluginObserver = (event) => {
      if (observed.has(event.server)) return
      observed.add(event.server)
      observeManagedPlugins(observer, event)
    }
    const pauses = new Set<() => void>()
    const finish = (outcome: ManagedPluginReadiness): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', cancelled)
      for (const wake of pauses) wake()
      for (const name of names)
        if (!observed.has(name))
          observe({
            server: name,
            tools: [],
            outcome: outcome === 'cancelled' ? outcome : 'unavailable',
          })
      resolve(outcome)
    }
    const cancelled = (): void => finish('cancelled')
    signal.addEventListener('abort', cancelled, { once: true })
    const pause = (): Promise<void> =>
      new Promise((wake) => {
        const done = (): void => {
          clearTimeout(timer)
          pauses.delete(done)
          wake()
        }
        const timer = setTimeout(done, 50)
        timer.unref?.()
        pauses.add(done)
      })
    void Promise.all(
      names.map(async (name): Promise<boolean> => {
        try {
          while (!settled) {
            const response = await transport.request('mcpServerStatus/list', {
              threadId,
              serverName: name,
              detail: 'toolsAndAuthOnly',
            })
            if (settled) return false
            const rows = record(response) && Array.isArray(response.data) ? response.data : []
            const server: unknown = rows.find((one: unknown) => record(one) && one.name === name)
            if (!record(server)) {
              observe({ server: name, tools: [], outcome: 'unavailable' })
              return false
            }
            if (server.runtimeStatus === 'connected') {
              const ready = server.toolsError === null && record(server.tools)
              try {
                observe({
                  server: name,
                  tools: ready ? Object.keys(server.tools as Record<string, unknown>) : [],
                  outcome: ready ? 'discovered' : 'unavailable',
                })
              } catch {
                /* Inventory observation cannot change the existing readiness result. */
              }
              return ready
            }
            if (server.runtimeStatus !== 'starting' && server.runtimeStatus !== 'notStarted') {
              observe({ server: name, tools: [], outcome: 'unavailable' })
              return false
            }
            await pause()
          }
        } catch {
          // Provider error text can contain addresses or authentication details.
          observe({ server: name, tools: [], outcome: 'unavailable' })
        }
        return false
      }),
    ).then((ready) => finish(ready.every(Boolean) ? 'ready' : 'unavailable'))
  })
}

/** A fresh thread-scoped read, separate from first-turn discovery. */
async function failedManagedPluginConnections(
  transport: Pick<CodexTransport, 'request'>,
  threadId: string,
  names: readonly string[],
): Promise<readonly string[] | undefined> {
  const failed: string[] = []
  let unknown = false
  for (const name of names) {
    try {
      const response = await transport.request('mcpServerStatus/list', {
        threadId,
        serverName: name,
        detail: 'toolsAndAuthOnly',
      })
      const rows = record(response) && Array.isArray(response.data) ? response.data : []
      const row: unknown = rows.find((one: unknown) => record(one) && one.name === name)
      if (record(row) && row.runtimeStatus === 'failed') failed.push(name)
      else if (
        !record(row) ||
        row.runtimeStatus !== 'connected' ||
        row.toolsError !== null ||
        !record(row.tools)
      )
        unknown = true
    } catch {
      unknown = true
    }
  }
  return failed.length || !unknown ? failed : undefined
}

interface ManagedPluginReadinessSession {
  threadId(): string | undefined
  turnId(): number | undefined
  isIdle(): boolean
  isShuttingDown(): boolean
  emit(event: RuntimeEvent): void
}

export class ManagedPluginSessionReadiness {
  private checkedScope: string | undefined
  private observationVersion = 0
  private failureReported = false
  private waiting: {
    localId: number
    controller: AbortController
  } | null = null
  private selectedNames?: readonly string[]

  constructor(
    private readonly transport: Pick<CodexTransport, 'request' | 'closedSignal'>,
    private readonly configuredRoutes: readonly ManagedPluginMcpServer[] | undefined,
    private readonly observe: ManagedPluginObserver | undefined,
    private readonly session: ManagedPluginReadinessSession,
  ) {}

  async health(servers: readonly ManagedPluginMcpServer[]): Promise<readonly string[] | undefined> {
    const threadId = this.session.threadId()
    if (threadId === undefined || !this.session.isIdle()) return undefined
    const scope = this.scope()
    const version = ++this.observationVersion
    const checked = this.checkedScope
    this.checkedScope = undefined
    const failed = await failedManagedPluginConnections(
      this.transport,
      threadId,
      servers.map((server) => server.name),
    )
    if (
      !this.session.isShuttingDown() &&
      this.session.isIdle() &&
      this.observationVersion === version &&
      this.scope() === scope
    )
      this.checkedScope = failed?.length === 0 ? checked : undefined
    return failed
  }

  updateAwaitedRoutes(servers: readonly ManagedPluginMcpServer[]): void {
    const configured = this.configuredRoutes ?? []
    this.selectedNames = servers
      .filter((served) => configured.some((one) => sameManagedRoute(one, served)))
      .map((served) => served.name)
  }

  private awaitedNames(): readonly string[] {
    return (
      this.selectedNames ??
      this.configuredRoutes?.filter((server) => !server.retained).map((server) => server.name) ??
      []
    )
  }

  private scope(): string {
    return JSON.stringify([this.session.threadId(), [...this.awaitedNames()].sort()])
  }

  dispatchAfterDiscovery(localId: number, dispatch: () => void): void {
    this.observationVersion++
    const scope = this.scope()
    const served = this.awaitedNames()
    if (this.checkedScope === scope || !served.length) {
      dispatch()
      return
    }
    const waiting = { localId, controller: new AbortController() }
    this.waiting = waiting
    void waitForManagedPluginTools(
      this.transport,
      this.session.threadId()!,
      served,
      waiting.controller.signal,
      this.observe,
    ).then((outcome) => {
      if (this.waiting !== waiting) return
      this.waiting = null
      if (
        this.session.isShuttingDown() ||
        this.transport.closedSignal?.aborted ||
        this.session.turnId() !== localId ||
        this.scope() !== scope ||
        outcome === 'cancelled'
      )
        return
      if (outcome === 'ready') this.checkedScope = scope
      else if (!this.failureReported) {
        this.failureReported = true
        this.session.emit(
          wrapUnknown(
            'codex',
            {
              method: 'managed-plugin/discovery',
              outcome,
              message: 'Plugin unavailable. Try again.',
            },
            'lifecycle',
            'managed-plugin/discovery',
          ),
        )
      }
      dispatch()
    })
  }

  cancelPendingDispatch(localId: number | undefined): boolean {
    if (this.waiting === null || this.waiting.localId !== localId) return false
    this.cancel()
    return true
  }

  cancel(): void {
    const waiting = this.waiting
    if (!waiting) return
    this.waiting = null
    this.checkedScope = undefined
    waiting.controller.abort()
  }
}
