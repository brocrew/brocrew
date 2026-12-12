import type { Provider } from '@brobot2/shared'
import type { RemoteLink, RemoteOperation } from '@brobot2/shared/remote-link'
import type { AgentToolset } from '../agent-tools'
import type { RuntimeEvent } from '../events'
import type {
  AgentRuntime,
  ProviderRuntimeContext,
  SessionHandle,
  StartOptions,
  TurnProvenance,
} from '../runtime'
import type { SessionRef } from '../session-ref'
import { remoteMethods, sessionState, type RemoteSessionState } from './state'
import { TOOL_INTERRUPTED, toolsOnServer, type RemoteTools } from './tools'
import { remoteFailure } from './errors'

interface TurnRequest {
  key: string
  provider: Provider
  options: StartOptions
  ref?: SessionRef
  tools?: RemoteTools
}

interface ToolLink {
  link: RemoteLink
  closed: AbortController
  tools: AgentToolset | undefined
  removeClose: () => void
}

interface Session {
  handle?: SessionHandle
  released?: RemoteSessionState
  awaitingEnding: boolean
  bridge: { current?: ToolLink }
  offered: RemoteTools | undefined
  approvals: Set<string>
  waits: Map<string, () => void>
  answer?: Extract<RuntimeEvent, { type: 'assistant_message' }>
  ending?: Extract<RuntimeEvent, { type: 'turn' }>
}

function toolLink(
  link: RemoteLink,
  key: string,
  offered: RemoteTools | undefined,
  callsWait: boolean,
): ToolLink {
  const closed = new AbortController()
  const removeClose = link.onClose(() => closed.abort(TOOL_INTERRUPTED))
  const tools = toolsOnServer(link, key, offered, closed.signal, callsWait ? null : undefined)
  return { link, closed, removeClose, tools }
}

/** Runs on the Mac the bridge reaches now; a lost bridge gives the interrupted value. */
async function onTheCurrentMac<T>(
  bridge: Session['bridge'],
  run: (tools: AgentToolset) => Promise<T>,
  interrupted: T,
): Promise<T> {
  const current = bridge.current
  if (!current?.tools || current.closed.signal.aborted) return interrupted
  try {
    return await run(current.tools)
  } catch (error) {
    if (current.closed.signal.aborted || error === TOOL_INTERRUPTED) return interrupted
    throw error
  }
}

function attachedTools(bridge: Session['bridge']): AgentToolset | undefined {
  const initial = bridge.current?.tools
  if (!initial) return undefined
  return {
    ...initial,
    tools: initial.tools.map((tool, index) => ({
      ...tool,
      call: (args) =>
        onTheCurrentMac(bridge, (tools) => tools.tools[index]!.call(args), {
          text: TOOL_INTERRUPTED.message,
        }),
      // An interrupted check lets the call say that it was interrupted.
      ...(tool.inputIssues && {
        inputIssues: (args: unknown) =>
          onTheCurrentMac(bridge, (tools) => tools.tools[index]!.inputIssues!(args), []),
      }),
      ...(tool.beyondItsRailsWhen && {
        beyondItsRailsWhen(args: Readonly<Record<string, unknown>>) {
          const current = bridge.current
          if (!current?.tools) throw TOOL_INTERRUPTED
          return current.tools.tools[index]!.beyondItsRailsWhen!(args)
        },
      }),
    })),
  }
}

function detach(session: Session): void {
  const current = session.bridge.current
  if (current) {
    session.bridge.current = undefined
    current.removeClose()
    current.closed.abort(TOOL_INTERRUPTED)
  }
  for (const release of session.waits.values()) release()
  session.waits.clear()
}

function isWorking(session: Session): boolean {
  const status = session.handle?.status()
  if (status === undefined) return false
  return session.awaitingEnding || (status !== 'idle' && status !== 'ended' && status !== 'errored')
}

function releaseIfIdle(session: Session): void {
  const handle = session.handle
  if (!handle || session.bridge.current || isWorking(session)) return
  session.released = { ...sessionState(handle), methods: [], status: 'ended' }
  session.handle = undefined
  void handle.close().catch((error: unknown) => {
    console.warn('Could not release the detached server conversation.', error)
  })
}

function recordEvent(session: Session, event: RuntimeEvent): void {
  if (event.type === 'permission_request' || event.type === 'user_input_request') {
    session.approvals.add(event.id)
  } else if (event.type === 'request_resolved') {
    session.approvals.delete(event.id)
  } else if (event.type === 'turn') {
    session.approvals.clear()
    session.ending = event
    session.awaitingEnding = false
  } else if (
    event.type === 'assistant_message' &&
    event.phase !== 'commentary' &&
    event.parentToolCallId === undefined
  ) {
    session.answer = event
  }
}

function turnStatus(session: Session | undefined) {
  if (!session) return { status: 'gone' as const }
  if (isWorking(session)) return { status: 'working' as const }
  return {
    status: 'finished' as const,
    answer: session.answer,
    ending: session.ending,
    ...(session.released && { ref: session.released.ref }),
  }
}

/** Live handles and the most recent result belong to the service, not a bridge. */
export function turnOperations(deps: {
  runtimeFor(provider: Provider): AgentRuntime
  afterStart?(provider: Provider, options: StartOptions): unknown
  /**
   * This host runs on the app's machine: a BroCrew call waits for its answer.
   * Absent: a server's host, with a server's limit.
   */
  onTheAppsMachine?: boolean
}) {
  const sessions = new Map<string, Session>()
  const launching = new Map<string, AbortController>()
  const statusOf = (key: string) =>
    launching.has(key) ? { status: 'working' as const } : turnStatus(sessions.get(key))
  return {
    running: () => launching.size + [...sessions.values()].filter(isWorking).length,
    bind(link: RemoteLink): void {
      link.onClose(() => {
        for (const session of sessions.values()) {
          if (session.bridge.current?.link !== link) continue
          detach(session)
          releaseIfIdle(session)
        }
      })
      const operation = (name: string, run: RemoteOperation) =>
        link.handle(name, async (args) => {
          try {
            return await run(args, link)
          } catch (error) {
            throw remoteFailure(error)
          }
        })
      const attached = (key: string) => {
        const session = sessions.get(key)
        if (!session?.handle) throw new Error('The server conversation is gone.')
        if (session.bridge.current?.link !== link)
          throw new Error('The server link was interrupted.')
        return { session, handle: session.handle }
      }
      const launch = async (raw: unknown, resume: boolean) => {
        const { key, provider, options, ref, tools } = raw as TurnRequest
        const runtime = deps.runtimeFor(provider)
        const controller = new AbortController()
        const bridge: Session['bridge'] = {
          current: toolLink(link, key, tools, deps.onTheAppsMachine === true),
        }
        launching.set(key, controller)
        const context: ProviderRuntimeContext = {
          ...options,
          signal: controller.signal,
          agentTools: attachedTools(bridge),
        }
        let handle: SessionHandle
        try {
          handle = resume
            ? await runtime.resume(ref!, context)
            : await runtime.start({ ...options, ...context })
        } catch (error) {
          bridge.current?.removeClose()
          throw error
        } finally {
          launching.delete(key)
        }
        const session: Session = {
          handle,
          awaitingEnding: false,
          bridge,
          offered: tools,
          approvals: new Set(),
          waits: new Map(),
        }
        if (bridge.current?.closed.signal.aborted) detach(session)
        sessions.set(key, session)
        const tell = (extra: object) =>
          bridge.current?.link.tell(`event:${key}`, { state: sessionState(handle), ...extra })
        void (async () => {
          try {
            for await (const event of handle.events()) {
              recordEvent(session, event)
              tell({ event })
              if (event.type === 'turn' || event.type === 'status') releaseIfIdle(session)
            }
            tell({ ended: true })
          } catch (error) {
            if (error instanceof Error) tell({ error: error.message })
          } finally {
            session.awaitingEnding = false
            releaseIfIdle(session)
          }
        })()
        const state = sessionState(handle)
        releaseIfIdle(session)
        return { state, facts: deps.afterStart?.(provider, options) }
      }
      operation('turn.start', (raw) => launch(raw, false))
      operation('turn.resume', (raw) => launch(raw, true))
      operation('turn.cancel', (raw) => launching.get((raw as { key: string }).key)?.abort())
      operation('turn.status', (raw) => statusOf((raw as { key: string }).key))
      operation('turn.reconnect', async (raw) => {
        const { key } = raw as { key: string }
        const session = sessions.get(key)
        if (!session) return statusOf(key)
        if (!session.handle) return { ...turnStatus(session), released: session.released }
        // Client registrations can be gone even when the shared link stays open.
        detach(session)
        if (session.approvals.size) await session.handle.interrupt()
        if (sessions.get(key) !== session) return turnStatus(undefined)
        if (!session.handle) return { ...turnStatus(session), released: session.released }
        const next = toolLink(link, key, session.offered, deps.onTheAppsMachine === true)
        if (!next.closed.signal.aborted) {
          detach(session)
          session.bridge.current = next
        }
        return { ...turnStatus(session), state: sessionState(session.handle) }
      })
      operation('turn.wait', (raw) => {
        const { key, wait, waiting } = raw as { key: string; wait: string; waiting: boolean }
        const { session, handle } = attached(key)
        if (waiting) {
          if (!session.waits.has(wait)) session.waits.set(wait, handle.waitForAPerson())
        } else {
          session.waits.get(wait)?.()
          session.waits.delete(wait)
        }
      })
      operation('turn.call', async (raw) => {
        const { key, method, args } = raw as {
          key: string
          method: (typeof remoteMethods)[number]
          args: unknown[]
        }
        const { session, handle } = attached(key)
        let value: unknown
        if (method === 'send') {
          value = await handle.send(
            args[0] as string,
            (args[1] as TurnProvenance | null) ?? undefined,
            () => {
              session.awaitingEnding = true
              session.answer = undefined
              session.ending = undefined
              link.tell(`event:${key}`, { state: sessionState(handle), accepted: args[2] })
            },
          )
        } else {
          // Positional arguments omitted in JSON arrive as null.
          const parameters = args.map((one) => (one === null ? undefined : one))
          value = await Reflect.apply(
            handle[method] as (...args: unknown[]) => unknown,
            handle,
            parameters,
          )
        }
        if (method === 'respondPermission' || method === 'respondUserInput') {
          session.approvals.delete(args[0] as string)
        }
        if (method === 'close') {
          sessions.delete(key)
          detach(session)
        }
        return { value, state: sessionState(handle) }
      })
    },
  }
}
