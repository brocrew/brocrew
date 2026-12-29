import { randomUUID } from 'node:crypto'
import type { ManagedPluginDiscovery } from './managed-plugin-observation'
import { TurnInProgress } from './turn-in-progress'
import type { AgentRuntime, ResumeOptions, SessionHandle, StartOptions } from './runtime'
import { ResumeError, startRefusalOf, type StartRefused } from './runtime'
import { wrapUnknown, type RuntimeEvent } from './events'
import type { ManagedPluginMcpServer } from './managed-plugin-mcp'
import { managedPluginHttpServers, sameManagedRoute } from './managed-plugin-mcp'
import { AsyncQueue } from './internal/async-queue'
import { ManagedPluginOwnership } from './managed-plugin-ownership'
import { RejectedSessionLaunch } from './rejected-session-launch'
import type { RemoteCalls } from './remote/runtime'
import { RemoteSessionDisconnected } from './remote/errors'
import {
  ManagedPluginFailure,
  managedPluginFailure,
  type PluginFailureStage,
} from './managed-plugin-failure'

export interface ManagedPluginAttachment {
  readonly revision: string
  readonly servers: readonly ManagedPluginMcpServer[]
  /**
   * Present only when the reply named each plugin: those still starting, those committed state
   * says are off, and whether the scope could be read at all. Without it, `servers` is the
   * complete set. With it, a route already attached for a plugin still starting or unknown stays;
   * only an off plugin, or a new route for it, replaces it. A route attached without a plugin
   * stays until a route is served under its name.
   */
  readonly plugins?: {
    readonly pending: readonly string[]
    readonly none: readonly string[]
    readonly unknown: boolean
  }
}
/** The routes to keep configured: a partial reply keeps what it could not speak for. */
function retained(
  previous: readonly ManagedPluginMcpServer[],
  next: ManagedPluginAttachment,
): readonly ManagedPluginMcpServer[] {
  const plugins = next.plugins
  if (plugins === undefined) return next.servers
  const served = new Set(next.servers.map((one) => one.pluginId))
  const names = new Set(next.servers.map((one) => one.name))
  const off = new Set(plugins.none)
  // Only an explicit off, or a new route for the same plugin, removes an attached route. A route
  // from a reply that named no plugin can be replaced only by a route served under its name.
  const kept = previous.filter((one) =>
    one.pluginId === undefined
      ? !names.has(one.name)
      : !served.has(one.pluginId) && !off.has(one.pluginId),
  )
  return [...next.servers, ...kept.map((one) => ({ ...one, retained: true as const }))]
}
type ManagedPluginLaunchObservation = {
  readonly launch: string
  readonly provider: string
  readonly stage: 'initial-read' | 'before-send-read' | 'provider-discovery' | 'provider-launch'
  readonly outcome:
    | 'configured'
    | 'empty'
    | 'failed'
    | 'discovered'
    | 'unavailable'
    | 'timeout'
    | 'cancelled'
    | 'unknown'
  readonly servers: readonly Pick<ManagedPluginMcpServer, 'name' | 'url' | 'pluginId'>[]
  readonly pending?: readonly string[]
  readonly off?: readonly string[]
  readonly unknown?: boolean
  readonly failureStage?: PluginFailureStage
  readonly discovery?: ManagedPluginDiscovery
}
type PermissionRequest = Extract<RuntimeEvent, { type: 'permission_request' }>
export interface ManagedPluginAttachmentSource {
  observe?(event: ManagedPluginLaunchObservation): void
  /**
   * What the plugin says a question's tool does, for the question to say it in plain words.
   * `undefined` for anything but a tool of these `servers`, and where the plugin says nothing.
   */
  wantsTo?(
    asked: PermissionRequest,
    servers: readonly ManagedPluginMcpServer[],
  ): Promise<string | undefined>
  read(): Promise<ManagedPluginAttachment>
  close(): Promise<void>
}
const signature = (value: ManagedPluginAttachment) =>
  JSON.stringify(
    value.servers
      .map(({ name, url, capability }) => ({ name, url, capability }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  )
export const PLUGIN_ATTACHMENT_WAIT_MS = 1500
/** A cancelled message must not be redelivered when its handle is retired. */
export class StoppedBeforeSend extends Error {
  constructor() {
    super("Your message wasn't sent. Press Send to try again.")
  }
}
async function bounded<T>(
  work: Promise<T>,
  signal?: AbortSignal,
  within: number | null = PLUGIN_ATTACHMENT_WAIT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop!: () => void
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        stop = () => reject(new ManagedPluginFailure('wrapper-wait', 'cancelled'))
        if (within !== null)
          timer = setTimeout(
            () => reject(new ManagedPluginFailure('wrapper-wait', 'timeout')),
            within,
          )
        signal?.addEventListener('abort', stop, { once: true })
        if (signal?.aborted) stop()
      }),
    ])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}
/**
 * What a provider says, in its order. A question waits here for its plugin's words, and what comes
 * after it waits behind it, so the provider itself is never held up.
 */
class SaidInOrder {
  private held: { asked: PermissionRequest; behind: RuntimeEvent[]; wait: AbortController } | null =
    null

  constructor(
    private readonly out: AsyncQueue<RuntimeEvent>,
    private readonly wordsFor: (
      asked: PermissionRequest,
    ) => Promise<string | undefined> | undefined,
  ) {}

  say(event: RuntimeEvent): void {
    if (this.held) {
      this.held.behind.push(event)
      return
    }
    const words = event.type === 'permission_request' ? this.wordsFor(event) : undefined
    if (event.type !== 'permission_request' || !words) {
      this.out.push(event)
      return
    }
    const held = { asked: event, behind: [] as RuntimeEvent[], wait: new AbortController() }
    this.held = held
    void bounded(words, held.wait.signal)
      .catch(() => undefined)
      .then((wantsTo) => {
        if (this.held !== held) return
        this.held = null
        this.out.push(wantsTo === undefined ? event : { ...event, wantsTo })
        for (const one of held.behind) this.say(one)
      })
  }

  /** Nothing waits any longer: the question goes on as it came, and all behind it. */
  letGo(): void {
    const { held } = this
    if (!held) return
    this.held = null
    held.wait.abort()
    for (const one of [held.asked, ...held.behind]) this.out.push(one)
  }
}
/** One attachment source per provider incarnation. No provider-home writes or person surface. */
export function withManagedPluginAttachments(
  runtime: AgentRuntime,
  source: ManagedPluginAttachmentSource,
): AgentRuntime {
  async function open(
    options: StartOptions | ResumeOptions,
    ref?: NonNullable<SessionHandle['ref']>,
  ): Promise<SessionHandle> {
    let closed = false
    let launchId = ''
    try {
      launchId = randomUUID().replaceAll('-', '')
    } catch {
      /* A diagnostic identity is not a launch requirement. */
    }
    function observe(event: Omit<ManagedPluginLaunchObservation, 'launch' | 'provider'>) {
      if (closed) return
      try {
        source.observe?.({ ...event, launch: launchId, provider: runtime.provider })
      } catch {
        /* Observation never changes a launch or send. */
      }
    }
    let unavailable: unknown
    let attachment: ManagedPluginAttachment = { revision: '', servers: [] }
    // At most one source read at a time. One that outlived a send's wait keeps running; the next
    // send does not wait for it again, and adopts its result once it has settled.
    let outstanding:
      { work: Promise<ManagedPluginAttachment>; settled: boolean; outlived: boolean } | undefined
    async function read(
      signal?: AbortSignal,
      within?: number,
      stage: 'initial-read' | 'before-send-read' = 'initial-read',
    ) {
      if (!outstanding) {
        const one = { work: source.read(), settled: false, outlived: false }
        void one.work.then(
          () => (one.settled = true),
          () => (one.settled = true),
        )
        outstanding = one
      }
      const one = outstanding
      let next: ManagedPluginAttachment
      try {
        if (one.outlived && !one.settled)
          throw new ManagedPluginFailure('attachment-read', 'pending')
        next = await bounded(one.work, signal, within)
      } catch (error) {
        if (!one.settled && !signal?.aborted) one.outlived = true
        throw managedPluginFailure(error, 'attachment-read')
      } finally {
        if (one.settled && outstanding === one) outstanding = undefined
      }
      try {
        if (next.revision.length > 256 || next.servers.length > 32)
          throw new ManagedPluginFailure('attachment-schema', 'invalid-reply')
        managedPluginHttpServers(next.servers)
      } catch {
        throw new ManagedPluginFailure('attachment-schema', 'invalid-reply')
      }
      observe({
        stage,
        outcome: next.servers.length ? 'configured' : 'empty',
        servers: next.servers,
        pending: next.plugins?.pending,
        off: next.plugins?.none,
        unknown: next.plugins?.unknown,
      })
      return {
        revision: next.revision,
        servers: retained(attachment.servers, next).map((one) => ({ ...one })),
      }
    }
    try {
      attachment = await read(options.signal)
    } catch (error) {
      unavailable = error
      observe({
        stage: 'initial-read',
        outcome: 'failed',
        servers: [],
        failureStage: managedPluginFailure(error, 'attachment-read').pluginStage,
      })
    }
    const discoveryObserver =
      (servers: readonly ManagedPluginMcpServer[]) => (discovery: ManagedPluginDiscovery) =>
        observe({
          stage: 'provider-discovery',
          outcome: discovery.outcome,
          servers:
            discovery.route === undefined
              ? servers
              : discovery.route === null
                ? []
                : [discovery.route],
          discovery,
        })
    let currentDiscoveryObserver = discoveryObserver(attachment.servers)
    const launch = {
      ...options,
      managedPluginMcp: attachment.servers,
      observeManagedPlugins: (discovery: ManagedPluginDiscovery) =>
        currentDiscoveryObserver(discovery),
    }
    let inner: SessionHandle
    try {
      if (ref) inner = await runtime.resume(ref, launch)
      else if (launch.cwd !== undefined) inner = await runtime.start({ ...launch, cwd: launch.cwd })
      else throw new Error('Plugin unavailable. Try again.')
    } catch (error) {
      observe({ stage: 'provider-launch', outcome: 'failed', servers: attachment.servers })
      await bounded(source.close()).catch(() => undefined)
      throw error
    }
    const ownership = new ManagedPluginOwnership()
    ownership.track(inner)
    const events = new AsyncQueue<RuntimeEvent>()
    if (source.observe)
      events.push(
        wrapUnknown(
          runtime.provider,
          { method: 'plugin/launch', launch: launchId },
          'lifecycle',
          'plugin/launch',
        ),
      )
    let reported = false
    function noteUnavailable(
      error?: unknown,
      stage: PluginFailureStage = 'attachment-read',
      failed?: readonly string[],
    ) {
      if (failed === undefined) {
        if (reported) return
        reported = true
      }
      const failure = managedPluginFailure(error, stage)
      events.push(
        wrapUnknown(
          runtime.provider,
          {
            method: 'plugin/attachment',
            outcome: 'unavailable',
            ...(failed === undefined ? {} : { servers: failed }),
            stage: failure.pluginStage,
            cause: failure.pluginCause,
            message: failure.message,
          },
          'lifecycle',
          'plugin/attachment',
        ),
      )
    }
    if (unavailable) noteUnavailable(unavailable)
    let generation = 0,
      pending: AbortController | undefined
    let pendingSend: Promise<void> | undefined
    let closing: Promise<void> | undefined
    // Stop cancels the message, while the provider finishes its refresh. Later sends join it.
    let refreshing: Promise<void> | undefined
    let dispatched = false,
      providerActive = false,
      freshAttempted = false,
      // A reopen closed the provider and none took its place: this life has ended.
      lost = false
    const settings: Record<string, unknown> = {}
    let settingsRevision = 0
    let changingSettings = 0
    const savedSettings = new Map<string, number>()
    function rememberSetting(field: string, value: unknown, revision: number) {
      if (revision < (savedSettings.get(field) ?? 0)) return
      savedSettings.set(field, revision)
      if (field === 'planMode') {
        settings.planMode = true
        settings.planModeEnded = value === false
      } else settings[field] = value
    }
    const said = new SaidInOrder(events, (asked) => source.wantsTo?.(asked, attachment.servers))
    let lettingGo: Promise<unknown> | undefined
    const letGoOfPlugins = () => (lettingGo ??= bounded(source.close()).catch(() => undefined))
    function listen(handle: SessionHandle) {
      const current = ++generation
      void (async () => {
        try {
          for await (const event of handle.events())
            if (current === generation) {
              if (
                event.type === 'turn' ||
                event.type === 'provider_turn' ||
                event.type === 'assistant_delta' ||
                event.type === 'assistant_message' ||
                event.type === 'tool_call' ||
                event.type === 'tool_result' ||
                event.type === 'thinking' ||
                event.type === 'conversation_reset' ||
                event.type === 'permission_request' ||
                event.type === 'user_input_request' ||
                (event.type === 'status' && event.state === 'working')
              )
                providerActive = true
              said.say(event)
            }
        } catch (error) {
          // The provider's normalized events own its error reporting. A lost link to its host is
          // not the provider's: it passes on, so the conversation reads as disconnected. Whoever
          // meets the conversation again brings its plugins anew, so these are let go here; where
          // the link still holds, with the calls its agent makes there.
          if (current === generation && error instanceof RemoteSessionDisconnected) {
            const { letsGoWithItsCalls } = handle as Partial<RemoteCalls>
            if (letsGoWithItsCalls?.call(handle, letGoOfPlugins) !== true) void letGoOfPlugins()
            said.letGo()
            events.fail(error)
          }
        } finally {
          if (current === generation) {
            said.letGo()
            events.close()
          }
        }
      })()
    }
    listen(inner)
    const seed = { ...options }
    const proxy = new Proxy({} as SessionHandle, {
      // What its handle has, it has: a conversation on a server is known by its handle's key.
      has: (_target, key) => Reflect.has(inner, key),
      get(_target, key) {
        if (key === 'events') return () => events
        if (key === 'awaitProcessExit') return () => ownership.awaitProcessExit()
        if (key === 'status' && pending) return () => 'working'
        if (key === 'send')
          return (...args: Parameters<SessionHandle['send']>) => {
            const onWaitingToSend = args[3]
            if (onWaitingToSend) args.length = args[2] === undefined ? 2 : 3
            if (pending) return Promise.reject(new TurnInProgress())
            if (lost) return Promise.reject(new StoppedBeforeSend())
            if (closed || inner.status() !== 'idle') {
              dispatched = true
              return inner.send(...args)
            }
            const send = async () => {
              const wait = new AbortController()
              pending = wait
              let handedInput = false
              let waiting = onWaitingToSend
              const showWaiting = () => {
                waiting?.(() => {
                  if (pending !== wait) return false
                  wait.abort()
                  return true
                })
                waiting = undefined
              }
              try {
                if (refreshing) {
                  showWaiting()
                  await bounded(refreshing, wait.signal, null)
                }
                // Share a fresh attachment budget across reading routes and checking health.
                const until = performance.now() + PLUGIN_ATTACHMENT_WAIT_MS
                const left = () => Math.max(0, until - performance.now())
                let next: ManagedPluginAttachment | undefined
                try {
                  next = await read(wait.signal, left(), 'before-send-read')
                } catch (error) {
                  observe({
                    stage: 'before-send-read',
                    outcome: 'failed',
                    servers: attachment.servers,
                    failureStage: managedPluginFailure(error, 'attachment-read').pluginStage,
                  })
                  noteUnavailable(error)
                }
                let stale: readonly string[] = []
                // Retained routes stay configured while pending, but their retired endpoints
                // cannot authorize recovery. A newly served exact route is eligible again.
                const health =
                  next?.servers.filter(
                    (one) =>
                      !one.retained &&
                      attachment.servers.some(
                        (old) => sameManagedRoute(old, one) && old.pluginId === one.pluginId,
                      ),
                  ) ?? []
                if (health.length && inner.managedPluginHealth && !refreshing) {
                  try {
                    const failed = await bounded(
                      inner.managedPluginHealth(health),
                      wait.signal,
                      left(),
                    )
                    // Only names from this handle's admitted routes may authorize recovery.
                    stale = failed?.filter((name) => health.some((one) => one.name === name)) ?? []
                  } catch {
                    // An unreadable or late status is unknown, not a reason to replace a provider.
                  }
                }
                if (closed || wait.signal.aborted)
                  throw new Error('the turn was stopped before its message could be sent')
                if (inner.status() !== 'idle') throw new TurnInProgress()
                if (
                  next &&
                  !refreshing &&
                  (signature(next) !== signature(attachment) || stale.length)
                ) {
                  if (inner.refreshManagedPlugins) {
                    const offered = next
                    const applying = (
                      stale.length
                        ? inner.refreshManagedPlugins(offered.servers, stale)
                        : inner.refreshManagedPlugins(offered.servers)
                    )
                      .then(
                        (result) => {
                          if (!closed) {
                            attachment = offered
                            currentDiscoveryObserver = discoveryObserver(offered.servers)
                            if (result?.failed.length)
                              noteUnavailable(
                                new Error('Plugin unavailable. Try again.'),
                                'sdk-refresh',
                                result.failed,
                              )
                          }
                        },
                        (error: unknown) => {
                          noteUnavailable(error, 'sdk-refresh')
                        },
                      )
                      .finally(() => {
                        if (refreshing === applying) refreshing = undefined
                      })
                    refreshing = applying
                    showWaiting()
                    await bounded(applying, wait.signal, null)
                  } else if (
                    inner.ref &&
                    inner.status() === 'idle' &&
                    (await ownership.mayReopen()) &&
                    changingSettings === 0
                  ) {
                    // Codex has no per-thread MCP configuration update, and only one app-server
                    // at a time may write a thread: the old one closes before the thread is
                    // resumed with the new routes. Reopen only between turns.
                    const saved = inner.ref
                    const preparedSettings = settingsRevision
                    const resume = {
                      ...seed,
                      ...settings,
                      observeManagedPlugins: discoveryObserver(next.servers),
                      managedPluginMcp: next.servers,
                      signal: wait.signal,
                    }
                    async function reopen(
                      servers: readonly ManagedPluginMcpServer[],
                      fresh = false,
                    ) {
                      let allocated: SessionHandle | undefined
                      try {
                        const preparing = {
                          ...resume,
                          managedPluginMcp: servers,
                          observeManagedPlugins: discoveryObserver(servers),
                          // Retired above: what takes its place keeps what it was known by.
                          replaces: inner,
                          onSessionCreated: (handle: SessionHandle) => {
                            allocated = handle
                            ownership.track(handle)
                            options.onSessionCreated?.(handle)
                          },
                        }
                        const handle = fresh
                          ? await runtime.start({ ...preparing, cwd: (seed as StartOptions).cwd })
                          : await runtime.resume(saved, preparing)
                        ownership.track(handle)
                        return handle
                      } catch (error) {
                        if (error instanceof RejectedSessionLaunch) ownership.trackRefused(error)
                        if (allocated) await ownership.retire(allocated).catch(() => undefined)
                        throw error
                      }
                    }
                    // The old provider's end is not this conversation's end; what it said still counts.
                    said.letGo()
                    generation++
                    await ownership
                      .retire(inner)
                      .catch((error) => noteUnavailable(error, 'provider-retire'))
                    let replacement: SessionHandle | undefined
                    let failure: unknown
                    let threadMissing = false
                    let fellBack = false
                    let refusal: StartRefused | null = null
                    try {
                      replacement = await reopen(next.servers)
                    } catch (error) {
                      failure = error
                      threadMissing = error instanceof ResumeError && error.noSuchSession
                      // A thread that never took input has nothing to resume: start it afresh.
                      const missingUnusedThread =
                        !ref &&
                        runtime.canRecreateMissingUnusedSession === true &&
                        !dispatched &&
                        !providerActive &&
                        error instanceof ResumeError &&
                        error.noSuchSession &&
                        error.ref.provider === saved.provider &&
                        error.ref.sessionId === saved.sessionId &&
                        error.ref.cwd === saved.cwd &&
                        error.ref.rotation === saved.rotation
                      if (
                        missingUnusedThread &&
                        !freshAttempted &&
                        !closed &&
                        !wait.signal.aborted &&
                        (await ownership.mayReopen())
                      ) {
                        freshAttempted = true
                        replacement = await reopen(next.servers, true).catch((late: unknown) => {
                          failure = late
                          return undefined
                        })
                      }
                    }
                    // The new routes were refused: after the refused app-server's close, take the
                    // thread back on the routes it had, so the message still goes out.
                    if (!replacement && !threadMissing && !closed && !wait.signal.aborted) {
                      if (failure instanceof RejectedSessionLaunch)
                        await failure.closing.catch(() => undefined)
                      refusal = startRefusalOf(failure)
                      if (!refusal?.isOurWords) noteUnavailable(failure, 'provider-reopen')
                      fellBack = true
                      replacement = await reopen(attachment.servers).catch((late: unknown) => {
                        failure = late
                        return undefined
                      })
                    }
                    // A setting changed while no provider was open never reached one.
                    const settingMissed =
                      changingSettings !== 0 || settingsRevision !== preparedSettings
                    if (replacement && (closed || settingMissed)) {
                      await ownership.retire(replacement).catch(() => undefined)
                      replacement = undefined
                    }
                    if (closed) throw new StoppedBeforeSend()
                    if (!replacement) {
                      if (!wait.signal.aborted) noteUnavailable(failure, 'provider-reopen')
                      // No provider holds the thread now: this life ends, its message unsent.
                      lost = true
                      events.close()
                      throw new StoppedBeforeSend()
                    }
                    inner = replacement
                    if (!fellBack) attachment = next
                    // What the old program ran in the background ended with it.
                    events.push({ type: 'background_work', running: [], source: 'plugin/launch' })
                    listen(inner)
                    // This app itself says why it does not start with the new routes and what to do,
                    // so the message goes back with that, not out without them.
                    if (refusal?.isOurWords && refusal.said) {
                      const message = refusal.said
                      // A held message has no sender waiting for the error: the line tells them.
                      events.push({
                        type: 'error',
                        message,
                        fatal: false,
                        presentation: { message, level: 'error', repeat: 'same-message-once' },
                      })
                      throw new Error(message, { cause: refusal })
                    }
                  } else {
                    noteUnavailable(undefined, 'provider-reopen')
                  }
                }
                if (closed || wait.signal.aborted)
                  throw new Error('the turn was stopped before its message could be sent')
                // A marker-only change updates what the turn waits on without reopening it.
                if (next && signature(next) === signature(attachment)) attachment = next
                if (next) inner.awaitManagedPlugins?.(next.servers.filter((one) => !one.retained))
                pending = undefined
                dispatched = true
                handedInput = true
                return inner.send(...args)
              } catch (error) {
                if (!handedInput && wait.signal.aborted) throw new StoppedBeforeSend()
                throw error
              } finally {
                if (pending === wait) pending = undefined
              }
            }
            const work = send()
            const settled = work.then(
              () => undefined,
              () => undefined,
            )
            pendingSend = settled
            void settled.then(() => {
              if (pendingSend === settled) pendingSend = undefined
            })
            return work
          }
        if (key === 'interrupt')
          return async (...args: Parameters<SessionHandle['interrupt']>) => {
            pending?.abort()
            said.letGo()
            return inner.interrupt(...args)
          }
        if (key === 'close')
          return (...args: Parameters<SessionHandle['close']>) =>
            (closing ??= (async () => {
              closed = true
              pending?.abort()
              try {
                await ownership.closeAll(...args)
                await pendingSend
                await ownership.closeAll(...args)
              } finally {
                ownership.seal()
                await letGoOfPlugins()
                said.letGo()
                events.close()
              }
            })())
        const value = Reflect.get(inner, key, inner)
        if (typeof value !== 'function') return value
        if (key === 'carryOn' || key === 'compact')
          return (...args: unknown[]) => {
            dispatched = true
            return value.apply(inner, args)
          }
        const fields: Record<string, string> = {
          setModel: 'model',
          setReasoningEffort: 'reasoningEffort',
          setApprovalMode: 'approvalMode',
          setWorkFolders: 'workFolders',
        }
        const field =
          key === 'setPlanMode' ? 'planMode' : typeof key === 'string' ? fields[key] : undefined
        if (field)
          return (...args: unknown[]) => {
            const revision = ++settingsRevision
            const handle = inner
            const setter = Reflect.get(handle, key, handle) as (...args: unknown[]) => unknown
            if (key === 'setWorkFolders') {
              const folders = [...(args[0] as readonly string[])]
              const result = setter.apply(handle, [folders])
              rememberSetting(field, folders, revision)
              return result
            }
            changingSettings++
            return (async () => {
              try {
                const result = await setter.apply(handle, args)
                rememberSetting(field, args[0], revision)
                return result
              } finally {
                changingSettings--
              }
            })()
          }
        return (...args: unknown[]) => value.apply(inner, args)
      },
    })
    return proxy
  }
  return new Proxy(runtime, {
    get(target, key) {
      if (key === 'start') return (options: StartOptions) => open(options)
      if (key === 'resume')
        return (ref: NonNullable<SessionHandle['ref']>, options: ResumeOptions) =>
          open(options, ref)
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
