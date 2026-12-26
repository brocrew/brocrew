import { randomUUID } from 'node:crypto'
import type { Provider } from '@brobot2/shared'
import {
  LINK_INTERRUPTED,
  RemoteCallError,
  type RemoteLink,
  type RemoteOperation,
} from '@brobot2/shared/remote-link'
import type { AgentToolAnswer, AgentToolset, HostedToolCheck } from '../agent-tools'
import type { RuntimeEvent } from '../events'
import type {
  AgentRuntime,
  ProviderRuntimeContext,
  SessionHandle,
  StartOptions,
  TurnProvenance,
} from '../runtime'
import type { SessionRef } from '../session-ref'
import {
  machineMethods,
  remoteMethods,
  sessionState,
  type LaunchCallback,
  type OpenRequest,
  type RemoteSessionState,
} from './state'
import { TOOL_INTERRUPTED, toolsOnServer, type CheckedAtTheHost, type RemoteTools } from './tools'
import { remoteFailure, withRuntimeFacts } from './errors'
import { toolProxy } from './forward'
import type { ManagedPluginMcpServer } from '../managed-plugin-mcp'

interface TurnRequest {
  key: string
  provider: Provider
  options: StartOptions & { callsBack?: readonly LaunchCallback[] }
  ref?: SessionRef
  tools?: RemoteTools
  /** What this launch's runtime starts on, as the app prepared it; a server's host has its own. */
  startsOn?: unknown
}

/** The app's own callbacks for one launch, each answered over the link. */
function callsBackOver(
  link: () => RemoteLink | undefined,
  key: string,
  names: readonly LaunchCallback[],
  created: (handle: SessionHandle) => void,
): Partial<Pick<StartOptions, LaunchCallback>> {
  return {
    ...(names.includes('startPhases') && {
      startPhases: (phase, detail) => link()?.tell(`phase:${key}`, { phase, detail }),
    }),
    ...(names.includes('observeManagedPlugins') && {
      observeManagedPlugins: (event) => link()?.tell(`plugins:${key}`, event),
    }),
    ...(names.includes('beforeSkillDiscovery') && {
      beforeSkillDiscovery: async () => {
        await link()?.ask(`skills:${key}`, {})
      },
    }),
    ...(names.includes('keepsNotice') && {
      keepsNotice: async (notice) => (await link()?.ask(`notice:${key}`, { notice })) === true,
    }),
    ...(names.includes('onSessionCreated') && { onSessionCreated: created }),
  }
}

interface ToolLink {
  link: RemoteLink
  closed: AbortController
  tools: AgentToolset | undefined
  removeClose: () => void
}

interface Session {
  /** Names this start: the numbers of its events begin again with the next one. */
  readonly life: string
  handle?: SessionHandle
  released?: RemoteSessionState
  awaitingEnding: boolean
  /**
   * Events the app has not said it took, by their number, with the link each was told on. A link
   * that is lost without a word takes what is told on it just the same. `at` is when it happened, on
   * the clock that no change of this machine's time moves.
   */
  untaken: Map<number, { event: RuntimeEvent; on: RemoteLink | undefined; at: number }>
  /** When each call still running began here: the app can hear of its end much later. */
  begun: Map<string, number>
  bridge: { current?: ToolLink }
  offered: RemoteTools | undefined
  /** What its provider asked and still waits on, by request id. */
  approvals: Map<string, OpenRequest>
  /** The requests of this turn its provider has taken an answer to. */
  answered: string[]
  waits: Map<string, () => void>
  /** Ends once every event of its handle has been told, the stream's end included. */
  told?: Promise<void>
  answer?: Extract<RuntimeEvent, { type: 'assistant_message' }>
  ending?: Extract<RuntimeEvent, { type: 'turn' }>
}

function toolLink(link: RemoteLink, key: string, offered: RemoteTools | undefined): ToolLink {
  const closed = new AbortController()
  const removeClose = link.onClose(() => closed.abort(TOOL_INTERRUPTED))
  const tools = toolsOnServer(link, key, offered, closed.signal)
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

function attachedTools(
  bridge: Session['bridge'],
  atHost: (server: string, check?: HostedToolCheck) => Promise<string>,
): AgentToolset | undefined {
  const initial = bridge.current?.tools
  if (!initial) return undefined
  return {
    ...initial,
    atHost: (check) => atHost(initial.server, check),
    tools: initial.tools.map((tool, index) => ({
      ...tool,
      call: (args) =>
        onTheCurrentMac(bridge, (tools) => tools.tools[index]!.call(args), {
          text: TOOL_INTERRUPTED.message,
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

/**
 * Says for each event which streamed words before it need not be told any more: a message takes the
 * place of the words it came in, as in the app's record. A turn that ends without one leaves them.
 */
function wordsAMessageReplaces(): (n: number, event: RuntimeEvent) => readonly number[] {
  let words: number[] = []
  let isOver = false
  return (n, event) => {
    if (event.type === 'assistant_delta') {
      if (isOver) words = []
      isOver = false
      words.push(n)
      return []
    }
    isOver = true
    const isTheMessage = event.type === 'assistant_message' && event.parentToolCallId === undefined
    const replaced = isTheMessage ? words : []
    if (isTheMessage || event.type === 'turn') words = []
    return replaced
  }
}

function forgetUpTo(session: Session, n: number): void {
  for (const one of session.untaken.keys()) if (one <= n) session.untaken.delete(one)
}

/**
 * Those events for an app on a new link that took all up to `received`, with their numbers and how
 * long ago each happened. They are kept until the app `confirms` that it took them: this answer can
 * be lost on its way. An older app does not confirm, and is given them once. One from before that
 * does not say how far it got, and is given what was told on no link.
 */
function handOver(
  session: Session,
  link: RemoteLink,
  { received, confirms }: { received?: number; confirms?: boolean },
) {
  const now = performance.now()
  if (received !== undefined) forgetUpTo(session, received)
  const missed = [...session.untaken].filter(
    ([, { on }]) => on === undefined || (received !== undefined && on !== link),
  )
  if (confirms !== true) session.untaken.clear()
  return {
    events: missed.map(([, { event }]) => event),
    ago: missed.map(([, { at }]) => now - at),
    numbers: missed.map(([n]) => n),
    clock: Date.now(),
  }
}

function isWorking(session: Session): boolean {
  const status = session.handle?.status()
  if (status === undefined) return false
  return session.awaitingEnding || (status !== 'idle' && status !== 'ended' && status !== 'errored')
}

function releaseIfIdle(session: Session, onTheAppsMachine: boolean): void {
  const handle = session.handle
  if (!handle || session.bridge.current || isWorking(session)) return
  session.released = { ...sessionState(handle, onTheAppsMachine), methods: [], status: 'ended' }
  session.handle = undefined
  void handle.close().catch((error: unknown) => {
    console.warn('Could not release the detached server conversation.', error)
  })
}

/** The ending of a call, with how long it took here unless its provider says so itself. */
function withItsTime(begun: Session['begun'], event: RuntimeEvent): RuntimeEvent {
  const took = (id: string | undefined) => {
    const from = id === undefined ? undefined : begun.get(id)
    if (id === undefined || from === undefined) return {}
    begun.delete(id)
    return { durationMs: performance.now() - from }
  }
  if (event.type === 'tool_call') begun.set(event.id, performance.now())
  else if (event.type === 'tool_result' && event.backgrounded !== true)
    return { ...took(event.id), ...event }
  else if (event.type === 'background_work' && event.ended !== undefined)
    return { ...event, ended: { ...took(event.ended.toolCallId), ...event.ended } }
  return event
}

function recordEvent(session: Session, event: RuntimeEvent): void {
  if (event.type === 'permission_request' || event.type === 'user_input_request') {
    session.approvals.set(event.id, event)
  } else if (event.type === 'request_resolved') {
    session.approvals.delete(event.id)
  } else if (event.type === 'status' && event.state !== 'waiting_permission') {
    // One can outlast its turn, as the app's own cards do.
    session.approvals.clear()
  } else if (event.type === 'turn') {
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
  const answered = session.answered.length > 0 ? { answered: session.answered } : {}
  if (isWorking(session)) return { status: 'working' as const, life: session.life, ...answered }
  return {
    ...answered,
    life: session.life,
    status: 'finished' as const,
    answer: session.answer,
    ending: session.ending,
    ...(session.released && { ref: session.released.ref }),
  }
}

/** Each server as the provider reaches it: through the proxy, at `at(name)`. */
function viaTheProxy<T extends { readonly name: string }>(
  servers: readonly T[],
  at: (server: string) => string,
): T[] {
  return servers.map((one) => ({ ...one, via: at(one.name) }))
}

/** The session calls whose first argument is the plugin routes the provider is given. */
const PLUGIN_ROUTE_CALLS = new Set<string>([
  'refreshManagedPlugins',
  'awaitManagedPlugins',
  'managedPluginHealth',
])

/**
 * Live handles and the most recent result belong to the service, not a bridge. The app on the other
 * end may be newer than this build: see AgentHostStatus before changing what is asked or answered.
 */
export function turnOperations(deps: {
  runtimeFor(provider: Provider, startsOn?: unknown): AgentRuntime
  afterStart?(provider: Provider, options: StartOptions): unknown
  /** Called at a launch; what it returns is told each of that conversation's events. */
  follow?(provider: Provider): (event: RuntimeEvent) => void
  /** This host runs on the app's machine. */
  onTheAppsMachine?: boolean
}) {
  const sessions = new Map<string, Session>()
  const launching = new Map<string, AbortController>()
  /** The check each provider handed over with its route, and the calls it is deciding. */
  const checks = new Map<string, HostedToolCheck>()
  const deciding = new Map<
    string,
    {
      readonly gone: AbortController
      ran?: (answer: AgentToolAnswer) => void
      failed?: (error: Error) => void
      finished?: Promise<CheckedAtTheHost>
    }
  >()
  const forget = (key: string) => {
    proxy.forget(key)
    checks.delete(key)
  }
  const listing = new Map<string, AbortController>()
  // On the app's machine a handle the app will ask its sign-in after closing it still answers its
  // machine calls, as it does called directly, until the app lets go of it.
  const closedHere = new Map<string, SessionHandle>()
  const onTheAppsMachine = deps.onTheAppsMachine === true
  const stateOf = (handle: SessionHandle) => sessionState(handle, onTheAppsMachine)
  // A provider reaches the plugin tools and the person's servers here, wherever its host runs.
  const proxy = toolProxy()
  const statusOf = (key: string) =>
    launching.has(key) ? { status: 'working' as const } : turnStatus(sessions.get(key))
  return {
    running: () => launching.size + [...sessions.values()].filter(isWorking).length,
    bind(link: RemoteLink): void {
      // Listening from here on either kind of host, so a call that gives routes keeps its place.
      void proxy.ready().catch(() => {})
      link.onClose(() => {
        proxy.lose(link)
        for (const session of sessions.values()) {
          if (session.bridge.current?.link !== link) continue
          detach(session)
          releaseIfIdle(session, onTheAppsMachine)
        }
      })
      const operation = (name: string, run: RemoteOperation) =>
        link.handle(name, async (args) => {
          try {
            return await run(args, link)
          } catch (error) {
            throw remoteFailure(error, onTheAppsMachine)
          }
        })
      const attached = (key: string) => {
        const session = sessions.get(key)
        if (!session?.handle) throw new Error('The server conversation is gone.')
        if (session.bridge.current?.link !== link) throw new Error(LINK_INTERRUPTED)
        return { session, handle: session.handle }
      }
      const launch = async (raw: unknown, resume: boolean) => {
        const { key, provider, options, ref, tools, startsOn } = raw as TurnRequest
        const { callsBack = [], ...given } = options
        const runtime = deps.runtimeFor(provider, startsOn)
        const controller = new AbortController()
        const follows = deps.follow?.(provider)
        const bridge: Session['bridge'] = {
          current: toolLink(link, key, tools),
        }
        // A handle the provider hands over early is the app's to close if the launch then fails.
        let session: Session | undefined
        const register = (handle: SessionHandle): Session => {
          if (session) return session
          const started: Session = {
            life: randomUUID(),
            handle,
            awaitingEnding: false,
            untaken: new Map(),
            begun: new Map(),
            bridge,
            offered: tools,
            approvals: new Map(),
            answered: [],
            waits: new Map(),
          }
          session = started
          if (bridge.current?.closed.signal.aborted) detach(started)
          sessions.set(key, started)
          const tell = (extra: object) =>
            bridge.current?.link.tell(`event:${key}`, { state: stateOf(handle), ...extra })
          let n = 0
          const replaced = wordsAMessageReplaces()
          started.told = (async () => {
            try {
              for await (const said of handle.events()) {
                const event = onTheAppsMachine ? said : withItsTime(started.begun, said)
                recordEvent(started, event)
                follows?.(event)
                const told = ++n
                const on = bridge.current?.link
                started.untaken.set(told, { event, on, at: performance.now() })
                for (const word of replaced(told, event)) started.untaken.delete(word)
                void on
                  ?.ask(`event:${key}`, {
                    state: stateOf(handle),
                    event,
                    n: told,
                    life: started.life,
                    clock: Date.now(),
                  })
                  .then(
                    () => started.untaken.delete(told),
                    (error: unknown) => {
                      // The app refused it though the link holds, so it is told again on any.
                      const one = started.untaken.get(told)
                      if (one && error instanceof RemoteCallError) one.on = undefined
                    },
                  )
                if (event.type === 'turn' || event.type === 'status')
                  releaseIfIdle(started, onTheAppsMachine)
              }
              tell({ ended: true })
            } catch (error) {
              if (error instanceof Error) tell({ error: error.message })
            } finally {
              started.awaitingEnding = false
              releaseIfIdle(started, onTheAppsMachine)
              // Its provider is gone, so nothing dials its addresses again. A session opened in
              // its place under the same key keeps its own.
              if (sessions.get(key) === started) forget(key)
            }
          })()
          return started
        }
        // What an earlier launch left under this key was let go of, and is not this one's.
        if (sessions.get(key)?.handle === undefined) sessions.delete(key)
        launching.set(key, controller)
        const reached = () => bridge.current?.link
        /** Every tool server is reached through the host's proxy. */
        const proxied = async (): Promise<typeof given> => {
          const plugins = given.managedPluginMcp ?? []
          const external = given.externalMcp?.servers ?? []
          if (plugins.length + external.length === 0) return given
          await proxy.ready()
          const at = proxy.serve(key, reached)
          return {
            ...given,
            managedPluginMcp: viaTheProxy(plugins, at),
            ...(given.externalMcp && {
              externalMcp: {
                ...given.externalMcp,
                servers: viaTheProxy(external, at),
              },
            }),
          }
        }
        const context = (launched: typeof given): ProviderRuntimeContext => ({
          ...launched,
          ...callsBackOver(
            () => bridge.current?.link,
            key,
            callsBack,
            (handle) => {
              register(handle)
              link.tell(`created:${key}`, { state: stateOf(handle) })
            },
          ),
          signal: controller.signal,
          agentTools: attachedTools(bridge, async (server, check) => {
            await proxy.ready()
            if (check === undefined) checks.delete(key)
            else checks.set(key, check)
            return proxy.serve(key, reached, server, check !== undefined)(server)
          }),
        })
        let handle: SessionHandle
        try {
          const launched = await proxied()
          handle = resume
            ? await runtime.resume(ref!, context(launched))
            : await runtime.start({ ...launched, ...context(launched) })
        } catch (error) {
          bridge.current?.removeClose()
          if (session === undefined) forget(key)
          throw onTheAppsMachine ? withRuntimeFacts(error, runtime) : error
        } finally {
          launching.delete(key)
        }
        const started = register(handle)
        const state = stateOf(handle)
        releaseIfIdle(started, onTheAppsMachine)
        return {
          state,
          facts: deps.afterStart?.(provider, given),
          // About the provider, not the machine: a conversation on a server is started afresh too.
          canRecreateMissingUnusedSession: runtime.canRecreateMissingUnusedSession,
        }
      }
      operation('turn.start', (raw) => launch(raw, false))
      operation('turn.resume', (raw) => launch(raw, true))
      // Asked by the endpoint on the app's machine before it runs a tool of a checked route.
      operation('turn.tool', (raw, from) => {
        const { key, id, ...call } = raw as {
          key: string
          id: string
          name: string
          arguments: Record<string, unknown>
          meta: unknown
        }
        const check = checks.get(key)
        // Its session ended meanwhile, and its check with it: the tool does not run.
        if (check === undefined)
          return { answer: { text: TOOL_INTERRUPTED.message } } satisfies CheckedAtTheHost
        const one: NonNullable<ReturnType<typeof deciding.get>> = { gone: new AbortController() }
        const removeClose = from.onClose(() => one.gone.abort(TOOL_INTERRUPTED))
        deciding.set(`${key}:${id}`, one)
        return new Promise<CheckedAtTheHost>((resolve) => {
          one.finished = check({ ...call, signal: one.gone.signal }, () => {
            if (one.gone.signal.aborted) return Promise.reject(TOOL_INTERRUPTED)
            return new Promise<AgentToolAnswer>((ran, failed) => {
              Object.assign(one, { ran, failed })
              one.gone.signal.addEventListener('abort', () => failed(TOOL_INTERRUPTED), {
                once: true,
              })
              // It may run now; the check goes on once it is told what the tool answered.
              resolve({ run: true })
            })
          })
            .then(
              (answer): CheckedAtTheHost => ({ answer }),
              (error: unknown): CheckedAtTheHost => ({
                error: error instanceof Error ? error.message : String(error),
              }),
            )
            .finally(() => {
              removeClose()
              deciding.delete(`${key}:${id}`)
            })
          void one.finished.then(resolve)
        })
      })
      operation('turn.ran', (raw) => {
        const { key, id, answer, error } = raw as CheckedAtTheHost & { key: string; id: string }
        const one = deciding.get(`${key}:${id}`)
        if (one?.ran === undefined || one.failed === undefined)
          return { error: TOOL_INTERRUPTED.message } satisfies CheckedAtTheHost
        if (answer === undefined) one.failed(new Error(error))
        else one.ran(answer)
        return one.finished
      })
      operation('turn.tool-gone', (raw) => {
        const { key, id } = raw as { key: string; id: string }
        deciding.get(`${key}:${id}`)?.gone.abort()
      })
      operation('turn.cancel', (raw) => {
        const { key } = raw as { key: string }
        const cancelled = launching.get(key) ?? listing.get(key)
        cancelled?.abort()
      })
      // A model list asked for a connection on the app's machine, with its own context.
      operation('turn.models', async (raw) => {
        const { key, provider, context, startsOn } = raw as {
          key: string
          provider: Provider
          context: ProviderRuntimeContext
          startsOn?: unknown
        }
        const controller = new AbortController()
        listing.set(key, controller)
        try {
          return await deps
            .runtimeFor(provider, startsOn)
            .listModels({ ...context, signal: controller.signal })
        } finally {
          listing.delete(key)
        }
      })
      operation('turn.status', (raw) => statusOf((raw as { key: string }).key))
      operation('turn.forget', (raw) => {
        closedHere.delete((raw as { key: string }).key)
      })
      operation('turn.reconnect', async (raw) => {
        const { key, keepsRequests, keepsCalls, ...taken } = raw as {
          key: string
          keepsRequests?: boolean
          /** The app met it on this link before, and still answers its agent's calls there. */
          keepsCalls?: boolean
          received?: number
          confirms?: boolean
        }
        const session = sessions.get(key)
        if (!session) return statusOf(key)
        if (!session.handle)
          return {
            ...turnStatus(session),
            released: session.released,
            ...handOver(session, link, taken),
          }
        const current = session.bridge.current
        const callsGoOn =
          keepsCalls === true && current?.link === link && !current.closed.signal.aborted
        if (!callsGoOn) {
          // Client registrations can be gone even when the shared link stays open.
          detach(session)
          // A link lost without a word still holds the calls that went into it.
          proxy.interrupt(key)
        }
        // An app that does not say it keeps them open would leave the provider waiting for good.
        if (session.approvals.size && keepsRequests !== true) await session.handle.interrupt()
        if (sessions.get(key) !== session) return turnStatus(undefined)
        if (!session.handle)
          return {
            ...turnStatus(session),
            released: session.released,
            ...handOver(session, link, taken),
          }
        const next = callsGoOn ? undefined : toolLink(link, key, session.offered)
        if (next && !next.closed.signal.aborted) {
          detach(session)
          session.bridge.current = next
        }
        return {
          ...turnStatus(session),
          state: stateOf(session.handle),
          open: [...session.approvals.values()],
          ...handOver(session, link, taken),
        }
      })
      operation('turn.took', (raw) => {
        const { key, life, n } = raw as { key: string; life: string; n: number }
        const session = sessions.get(key)
        if (session?.life === life) forgetUpTo(session, n)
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
          method: (typeof remoteMethods)[number] | (typeof machineMethods)[number]
          args: unknown[]
        }
        const closed = closedHere.get(key)
        if (
          closed !== undefined &&
          machineMethods.includes(method as (typeof machineMethods)[number])
        ) {
          const value: unknown = await Reflect.apply(
            closed[method] as (...args: unknown[]) => unknown,
            closed,
            args.map((one) => (one === null ? undefined : one)),
          )
          return { value, state: stateOf(closed) }
        }
        const { session, handle } = attached(key)
        // Kept from the start of its close, so a let-go before the close ends still holds.
        if (method === 'close' && onTheAppsMachine && args[0] === 'sign-in-asked-after')
          closedHere.set(key, handle)
        let value: unknown
        if (method === 'send') {
          value = await handle.send(
            args[0] as string,
            (args[1] as TurnProvenance | null) ?? undefined,
            () => {
              session.awaitingEnding = true
              session.answered = []
              session.answer = undefined
              session.ending = undefined
              link.tell(`event:${key}`, { state: stateOf(handle), accepted: args[2] })
            },
          )
        } else {
          // Positional arguments omitted in JSON arrive as null.
          const parameters = args.map((one) => (one === null ? undefined : one))
          // Plugin routes given later are reached through the proxy too.
          if (PLUGIN_ROUTE_CALLS.has(method) && Array.isArray(parameters[0])) {
            // Listening since the link was bound, so this keeps the call's place in order.
            if (!proxy.listening()) await proxy.ready()
            parameters[0] = viaTheProxy(
              parameters[0] as ManagedPluginMcpServer[],
              proxy.serve(key, () => session.bridge.current?.link),
            )
          }
          value = await Reflect.apply(
            handle[method] as (...args: unknown[]) => unknown,
            handle,
            parameters,
          )
        }
        if (method === 'respondPermission' || method === 'respondUserInput') {
          session.approvals.delete(args[0] as string)
          session.answered.push(args[0] as string)
        }
        if (method === 'close') {
          // The close's own last events, its `ended` among them, go out before its answer.
          await session.told
          sessions.delete(key)
          forget(key)
          // Closed once: its ended events must not close it again.
          session.handle = undefined
          detach(session)
        }
        return { value, state: stateOf(handle) }
      })
    },
  }
}
