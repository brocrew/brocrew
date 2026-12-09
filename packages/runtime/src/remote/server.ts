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
import { remoteMethods, sessionState } from './state'
import { toolsOnServer, type RemoteTools } from './tools'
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
  handle: SessionHandle
  bridge: { current?: ToolLink }
  offered: RemoteTools | undefined
  approvals: Set<string>
  waits: Map<string, () => void>
  answer?: Extract<RuntimeEvent, { type: 'assistant_message' }>
  ending?: Extract<RuntimeEvent, { type: 'turn' }>
  reconnecting?: Promise<void>
}

const TOOL_INTERRUPTED = 'The BroCrew call was interrupted.'

function toolLink(link: RemoteLink, key: string, offered: RemoteTools | undefined): ToolLink {
  const closed = new AbortController()
  const removeClose = link.onClose(() => closed.abort(new Error(TOOL_INTERRUPTED)))
  return { link, closed, removeClose, tools: toolsOnServer(link, key, offered) }
}

async function toolCall<T>(signal: AbortSignal, invoke: () => Promise<T> | T): Promise<T> {
  signal.throwIfAborted()
  let cancelled!: () => void
  try {
    const interrupted = new Promise<never>((_resolve, reject) => {
      cancelled = () => reject(signal.reason)
      signal.addEventListener('abort', cancelled, { once: true })
    })
    const result = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return invoke()
    })
    return await Promise.race([interrupted, result])
  } finally {
    signal.removeEventListener('abort', cancelled)
  }
}

function attachedTools(bridge: Session['bridge']): AgentToolset | undefined {
  const initial = bridge.current?.tools
  if (!initial) return undefined
  return {
    ...initial,
    tools: initial.tools.map((tool, index) => ({
      ...tool,
      async call(args) {
        const current = bridge.current
        if (!current?.tools || current.closed.signal.aborted) return { text: TOOL_INTERRUPTED }
        try {
          return await toolCall(current.closed.signal, () =>
            current.tools!.tools[index]!.call(args),
          )
        } catch (error) {
          if (current.closed.signal.aborted) return { text: TOOL_INTERRUPTED }
          throw error
        }
      },
      ...(tool.beyondItsRailsWhen && {
        beyondItsRailsWhen(args: Readonly<Record<string, unknown>>) {
          const current = bridge.current
          if (!current?.tools) throw new Error(TOOL_INTERRUPTED)
          return toolCall(current.closed.signal, () =>
            current.tools!.tools[index]!.beyondItsRailsWhen!(args),
          )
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
    current.closed.abort(new Error(TOOL_INTERRUPTED))
  }
  for (const release of session.waits.values()) release()
  session.waits.clear()
}

function isWorking(session: Session): boolean {
  const status = session.handle.status()
  return status !== 'idle' && status !== 'ended' && status !== 'errored'
}

function recordEvent(session: Session, event: RuntimeEvent): void {
  if (event.type === 'permission_request' || event.type === 'user_input_request') {
    session.approvals.add(event.id)
  } else if (event.type === 'request_resolved') {
    session.approvals.delete(event.id)
  } else if (event.type === 'turn') {
    session.approvals.clear()
    session.ending = event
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
  return { status: 'finished' as const, answer: session.answer, ending: session.ending }
}

/** Live handles and the most recent result belong to the service, not a bridge. */
export function turnOperations(deps: {
  runtimeFor(provider: Provider): AgentRuntime
  afterStart?(provider: Provider, options: StartOptions): unknown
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
          if (session.bridge.current?.link === link) detach(session)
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
        if (!session) throw new Error('The server conversation is gone.')
        if (session.bridge.current?.link !== link)
          throw new Error('The server link was interrupted.')
        return session
      }
      const launch = async (raw: unknown, resume: boolean) => {
        const { key, provider, options, ref, tools } = raw as TurnRequest
        const runtime = deps.runtimeFor(provider)
        const controller = new AbortController()
        const bridge: Session['bridge'] = { current: toolLink(link, key, tools) }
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
            }
            tell({ ended: true })
          } catch (error) {
            if (error instanceof Error) tell({ error: error.message })
          }
        })()
        return { state: sessionState(handle), facts: deps.afterStart?.(provider, options) }
      }
      operation('turn.start', (raw) => launch(raw, false))
      operation('turn.resume', (raw) => launch(raw, true))
      operation('turn.cancel', (raw) => launching.get((raw as { key: string }).key)?.abort())
      operation('turn.status', (raw) => statusOf((raw as { key: string }).key))
      operation('turn.reconnect', async (raw) => {
        const { key } = raw as { key: string }
        const session = sessions.get(key)
        if (!session) return statusOf(key)
        if (session.bridge.current?.link !== link) {
          detach(session)
          if (session.approvals.size && !session.reconnecting) {
            session.reconnecting = session.handle.interrupt().finally(() => {
              session.reconnecting = undefined
            })
          }
          await session.reconnecting
          if (sessions.get(key) !== session) return turnStatus(undefined)
          const next = toolLink(link, key, session.offered)
          if (!next.closed.signal.aborted) {
            detach(session)
            session.bridge.current = next
          }
        }
        return { ...turnStatus(session), state: sessionState(session.handle) }
      })
      operation('turn.wait', (raw) => {
        const { key, wait, waiting } = raw as { key: string; wait: string; waiting: boolean }
        const session = attached(key)
        if (waiting) {
          if (!session.waits.has(wait)) session.waits.set(wait, session.handle.waitForAPerson())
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
        const session = attached(key)
        const { handle } = session
        if (!remoteMethods.includes(method) || typeof handle[method] !== 'function')
          throw new Error(`No such session operation: ${method}`)
        let value: unknown
        if (method === 'send') {
          value = await handle.send(
            args[0] as string,
            (args[1] as TurnProvenance | null) ?? undefined,
            () => {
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
