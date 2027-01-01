import { randomUUID } from 'node:crypto'
import type { Provider } from '@brobot2/shared'
import { RemoteCallError, type RemoteLink } from '@brobot2/shared/remote-link'
import { AsyncQueue } from '../internal/async-queue'
import type { RuntimeEvent } from '../events'
import type { AgentToolset } from '../agent-tools'
import {
  type AgentRuntime,
  type ApprovalMode,
  type CompactResult,
  type ModelChoice,
  type ManagedPluginRefreshResult,
  phasesOf,
  type ProviderRuntimeContext,
  type ResumeOptions,
  type SessionHandle,
  type StartOptions,
  type StartPhase,
  type TurnProvenance,
} from '../runtime'
import { observeManagedPlugins, type ManagedPluginDiscovery } from '../managed-plugin-observation'
import type { PermissionDecision, UserInputResponse } from '../permission'
import type { SessionRef } from '../session-ref'
import {
  launchCallbacks,
  type LaunchCallback,
  type OpenRequest,
  type RemoteEvent,
  type RemoteSessionState,
} from './state'
import {
  checkAtTheHost,
  offerTools,
  openOwnTools,
  type AroundToolCall,
  type OwnTools,
} from './tools'
import { offerForwarding, type ForwardedServer, type PluginCallFiles } from './forward'
import type { ManagedPluginMcpServer } from '../managed-plugin-mcp'
import { localFailure, aServerLostBy, RemoteSessionDisconnected, type FailureTypes } from './errors'

/** These cross their own way: the signal as a cancel, the tools as the relay, callbacks as asks. */
const NOT_DATA = new Set<string>(['signal', 'agentTools', 'replaces', ...launchCallbacks])

/**
 * A host on the app's machine is given every launch value and the callbacks the app gave. A
 * server's host is given the selections and paths prepared on the server, and the plugin routes
 * and the person's servers its proxy reaches on this Mac.
 */
function launchOptions(
  options: ProviderRuntimeContext & { cwd?: string; systemHint?: string; ultracode?: boolean },
  onTheAppsMachine: boolean,
) {
  const callsBack = launchCallbacks.filter(
    (name) =>
      (options as Partial<Record<LaunchCallback, unknown>>)[name] !== undefined &&
      (onTheAppsMachine || ['startPhases', 'keepsNotice', 'onSessionCreated'].includes(name)),
  )
  if (onTheAppsMachine) {
    return {
      ...Object.fromEntries(Object.entries(options).filter(([name]) => !NOT_DATA.has(name))),
      callsBack,
    }
  }
  const {
    providerHome,
    cwd,
    startedByAgent,
    approvalMode,
    reasoningEffort,
    model,
    planMode,
    planModeEnded,
    systemHint,
    ultracode,
    builtInSkills,
    managedPluginMcp,
    externalMcp,
  } = options
  return {
    callsBack,
    providerHome,
    cwd,
    startedByAgent,
    approvalMode,
    reasoningEffort,
    model,
    planMode,
    planModeEnded,
    systemHint,
    ultracode,
    builtInSkills,
    // Reached through the host's proxy, so their addresses on this Mac are right for it too.
    managedPluginMcp,
    externalMcp,
  }
}

interface RemoteTurnStatus {
  readonly status: 'working' | 'finished' | 'gone'
  readonly events?: readonly RuntimeEvent[]
  readonly answer?: Extract<RuntimeEvent, { type: 'assistant_message' }>
  readonly ending?: Extract<RuntimeEvent, { type: 'turn' }>
  readonly ref?: SessionRef | null
  /** What its provider still waits on. A server that ends such a turn sends none. */
  readonly open?: readonly OpenRequest[]
  /** The requests of its latest turn whose answer its provider has taken. */
  readonly answered?: readonly string[]
  /** Which start of its program this is. An older host does not say. */
  readonly life?: string
}

/** What its host said of an event beside the event itself. */
interface Told {
  row?: string
  at?: number
  stored?: () => void
  /** The app takes neither it nor what comes after it. */
  refused?: () => void
}
const told = new WeakMap<RuntimeEvent, Told>()

/** When an event its server told only later happened, on this computer's clock. */
export const happenedAt = (event: RuntimeEvent): number | undefined => told.get(event)?.at

/** The rows of one start of a program, in the order of its events' numbers. */
export const rowsOfLife = (life: string): string => `evt_${life}_`
const rowOf = (life: string | undefined, n: number | undefined) =>
  life === undefined || n === undefined
    ? {}
    : { row: rowsOfLife(life) + String(n).padStart(12, '0') }
/** The number of the event kept in such a row. */
export const numberInRow = (row: string): number => Number(row.slice(-12))

/** The id an event's row has, so that one told twice is known; none from an older host. */
export const rowOfEvent = (event: RuntimeEvent): string | undefined => told.get(event)?.row

/** The event is in the record, or never goes there: its host need not keep it any more. */
export const wasStored = (event: RuntimeEvent): void => told.get(event)?.stored?.()

/**
 * The event could not be written just now. Whether its host tells it again, with all that comes
 * after it, once they meet again: until then the session gives out nothing more.
 */
export const isToldAgain = (event: RuntimeEvent): boolean => {
  const { row, refused } = told.get(event) ?? {}
  if (row === undefined || refused === undefined) return false
  refused()
  return true
}

/** The calls an agent on a server makes here, which can go on where its session does not. */
export interface RemoteCalls {
  /** It stopped taking on a link that still holds, so its agent's calls can go on there. */
  stoppedOn(link: RemoteLink): boolean
  /** What its agent calls here is answered for the session that takes its place on the same link. */
  givesItsCallsTo(next: SessionHandle): void
  /** Lets go of something those calls need once they end; false where they have. */
  letsGoWithItsCalls(release: () => void): boolean
}

interface RemoteSessionHandle extends SessionHandle, RemoteCalls {
  readonly serverSessionKey: string
  readonly released: boolean
  /** Release this client's registrations while the transport and server session stay open. */
  dispose(): void
  letGo(): void
  /** All events of its session up to this number are in the record. */
  readonly received: number
  /** How far this computer's clock is from its host's, as far as it was told. */
  readonly apart: number
  /** All that was handed over with it is in the record: its host need not keep that any more. */
  tookWhatWasHandedOver(): void
  readonly ownToolsRoute: OwnTools | undefined
  takeOwnTools(): OwnTools | undefined
}

export interface RemoteRuntime extends AgentRuntime {
  start(options: StartOptions): Promise<RemoteSessionHandle>
  resume(ref: SessionRef, options: ResumeOptions): Promise<RemoteSessionHandle>
  readonly waitingForFirstAnswer?: boolean
  checkStatus(key: string, signal?: AbortSignal): Promise<RemoteTurnStatus>
  reconnect(
    key: string,
    agentTools: AgentToolset | undefined,
    cwd: string,
    /**
     * The plugin routes and the person's servers its proxy reaches on this Mac now, read when the
     * first call arrives and let go when the conversation is.
     */
    reaches?: { servers(): Promise<readonly ForwardedServer[]>; release(): void },
    /** The handle already held in this app, whose own-tools MCP session stays open. */
    previous?: SessionHandle,
    /** The number of the last event in the record, where no handle knows it. */
    received?: number,
  ): Promise<RemoteTurnStatus & { session?: RemoteSessionHandle }>
}

class RemoteSession implements RemoteSessionHandle {
  private readonly queue = new AsyncQueue<RuntimeEvent>()
  private readonly accepted = new Map<string, () => void>()
  private state!: RemoteSessionState
  /** The events it was told that are not in the record yet, by number, and how each is refused. */
  private readonly lacking = new Map<number, (why: Error) => void>()
  private storedUpTo = 0
  /** All up to this number are in the record; one that could not be written holds it back. */
  get received(): number {
    // One told live can come before those handed over, so they are not in order here.
    let upTo = this.storedUpTo
    for (const n of this.lacking.keys()) if (n <= upTo) upTo = n - 1
    return upTo
  }
  startAt(received: number): void {
    this.storedUpTo = received
  }
  /** One more to put into the record; the answer is called once it is there. */
  awaits(n: number, stored = () => {}, refuse: (why: Error) => void = () => {}) {
    this.lacking.set(n, refuse)
    return {
      stored: () => {
        this.lacking.delete(n)
        this.storedUpTo = Math.max(this.storedUpTo, n)
        stored()
      },
      refused: () => this.takeNoMore(),
    }
  }
  /** Why it takes nothing more: one of its events could not be written. */
  private refuses: Error | undefined
  private takeNoMore(): void {
    this.refuses = new RemoteSessionDisconnected(new Error('An event could not be written.'))
    for (const refuse of this.lacking.values()) refuse(this.refuses)
    this.queue.abandon(this.refuses)
  }
  /**
   * This computer's clock less its host's, as the quickest of what it was told showed it. A link can
   * freeze for as long as this computer sleeps, and all that was on its way then arrives at once.
   */
  apart = Infinity
  /** When something its host's clock had at `clock` happened here; never after it arrived. */
  toldAt(clock: number | undefined): { at?: number } {
    // On this computer nothing is held up on the way.
    if (clock === undefined || this.onTheAppsMachine) return {}
    this.apart = Math.min(this.apart, Date.now() - clock)
    return { at: Math.round(clock + this.apart) }
  }
  stoppedOn(link: RemoteLink): boolean {
    return this.refuses !== undefined && this.link === link && !link.isOver
  }
  letsGoWithItsCalls(release: () => void): boolean {
    if (!this.stoppedOn(this.link)) return false
    this.whileItLives.push(release)
    return true
  }
  givesItsCallsTo(next: RemoteSession): void {
    next.removeTools = this.removeTools
    this.removeTools = () => {}
    next.whileItLives.push(...this.whileItLives.splice(0))
  }
  private detachedForQuit = false
  /**
   * Settles when the app's quit lets go of a session on a server, whose program keeps running
   * there: from then on its end is no longer this app's to wait for.
   */
  private letGoForQuit!: () => void
  private readonly quitLetGo = new Promise<void>((resolve) => {
    this.letGoForQuit = resolve
  })
  private releasedOnServer = false
  private readonly removeEvents: () => void
  private readonly removeClosed: () => void
  private removeTools: () => void = () => {}
  private adopted = false
  /** Answers to the launch's callbacks that live as long as the session, such as plugin sightings. */
  readonly whileItLives: (() => void)[] = []
  /** The plugin routes the provider was last given, which the app's end of the proxy reaches. */
  plugins: readonly ManagedPluginMcpServer[] = []
  /**
   * Its host on a server closed it when asked: it says nothing more under its key, which is free
   * for the session that takes its place. On the app's machine a closed handle is still asked its
   * sign-in until the app lets go of it, and no key is kept.
   */
  private closedThere = false
  /** What was next launched there under this one's key, in its place. */
  private inItsPlace: RemoteSession | undefined

  constructor(
    private readonly link: RemoteLink,
    private readonly key: string,
    /** What a failed call is, as the app reads it. */
    private readonly failure: (error: unknown) => unknown,
    private readonly onTheAppsMachine: boolean,
    private ownTools?: OwnTools,
  ) {
    this.removeEvents = link.handle(`event:${key}`, (raw) => {
      const message = raw as RemoteEvent
      this.state = message.state
      if (message.accepted) {
        const accepted = this.accepted.get(message.accepted)
        this.accepted.delete(message.accepted)
        accepted?.()
      }
      // A link that is over ended the queue, which takes nothing more.
      const { event, n = 0, life, clock } = message
      let taken: Promise<void> | undefined
      if (event && this.refuses) throw this.refuses
      if (event && !link.isOver) {
        // Answered once it is in the record: until then its host keeps it.
        taken = new Promise((resolve, reject) =>
          told.set(event, {
            ...rowOf(life, message.n),
            ...this.toldAt(clock),
            ...this.awaits(n, resolve, reject),
          }),
        )
        this.queue.push(event)
      }
      if (message.error) this.queue.fail(new Error(message.error))
      if (message.ended) this.queue.close()
      return taken
    })
    this.removeClosed = link.onClose((error) =>
      this.queue.fail(new RemoteSessionDisconnected(error)),
    )
  }

  adopt(state: RemoteSessionState, removeTools: () => void): void {
    this.state = state
    if (this.adopted) return
    this.adopted = true
    this.removeTools = removeTools
    for (const name of [
      'stopBackgroundWork',
      'childState',
      'childInput',
      'carryOn',
      'providerCommands',
      'commandOutput',
      'toolAnswer',
      'checkSignIn',
      'signInRenewedHere',
      'managedPluginHealth',
    ] as const) {
      if (state.methods.includes(name))
        Object.assign(this, { [name]: (...args: unknown[]) => this.call(name, args) })
    }
    if (state.methods.includes('refreshManagedPlugins')) {
      Object.assign(this, {
        refreshManagedPlugins: (
          servers: readonly ManagedPluginMcpServer[],
          reconnect?: unknown,
        ) => {
          const previous = this.plugins
          this.plugins = servers
          return this.call<ManagedPluginRefreshResult | void>('refreshManagedPlugins', [
            servers,
            reconnect,
          ]).catch((error: unknown) => {
            this.plugins = previous
            throw error
          })
        },
      })
    }
    if (state.methods.includes('awaitManagedPlugins')) {
      Object.assign(this, {
        awaitManagedPlugins: (servers: unknown) =>
          this.callAndGoOn('awaitManagedPlugins', [servers]),
      })
    }
    if (state.methods.includes('signInCopyAtLaunch')) {
      Object.assign(this, { signInCopyAtLaunch: () => this.state.machine?.signInCopyAtLaunch })
    }
    if (state.methods.includes('awaitProcessExit')) {
      // Whoever took it at the launch still holds it after the quit, so it settles then too.
      // A lost link says nothing of its end on a server, which stays open until that quit.
      const exited = Promise.race([
        this.call<void>('awaitProcessExit').catch((error: unknown) => {
          if (this.onTheAppsMachine || !this.link.lost(error)) throw error
          return this.quitLetGo
        }),
        this.quitLetGo,
      ])
      // A host may ask after close, when the server has released its session entry.
      Object.assign(this, {
        awaitProcessExit: () => (this.detachedForQuit ? undefined : exited),
      })
      void exited.catch(() => {})
    }
  }

  adoptReleased(state: RemoteSessionState): void {
    this.releasedOnServer = true
    this.state = state
    this.dispose()
  }

  /** Which start of its program handed something over with it, once one did. */
  handedBy: string | undefined
  tookWhatWasHandedOver(): void {
    const { key, handedBy: life, received: n } = this
    if (life !== undefined) void this.link.ask('turn.took', { key, life, n }).catch(() => {})
  }

  get released(): boolean {
    return this.releasedOnServer
  }

  get serverSessionKey(): string {
    return this.key
  }

  get ownToolsRoute(): OwnTools | undefined {
    return this.ownTools
  }

  takeOwnTools(): OwnTools | undefined {
    const tools = this.ownTools
    this.ownTools = undefined
    return tools
  }

  adoptOwnTools(tools: OwnTools | undefined): void {
    this.ownTools = tools
  }

  /** The last session launched there under this one's key: this one, if none was since. */
  private holdsItsKey(): RemoteSession {
    return this.inItsPlace?.holdsItsKey() ?? this
  }
  /**
   * The key a session that takes this one's place is known by: its own, once its host has closed
   * it and whatever was launched there in its place since.
   */
  keyForWhatReplacesIt(): string | undefined {
    const holder = this.holdsItsKey()
    return holder.closedThere ? holder.key : undefined
  }
  /**
   * `next` is being launched there. Given this one's key, it holds that key from now on; what is
   * returned lets go of it for a launch that came to nothing there.
   */
  replacedBy(next: RemoteSession): () => void {
    const holder = this.holdsItsKey()
    if (next.key === holder.key) holder.inItsPlace = next
    return () => {
      if (holder.inItsPlace === next) holder.inItsPlace = undefined
    }
  }

  get ref() {
    return this.state.ref
  }
  get launchedAs() {
    return this.state.launchedAs
  }
  get agentInfo() {
    return this.state.agentInfo
  }
  get instructionSources() {
    return this.state.instructionSources
  }
  get launchSettings() {
    return this.state.launchSettings
  }
  get approval() {
    return this.state.approval
  }
  get blanketGrants() {
    return this.state.blanketGrants
  }
  get settings() {
    return this.state.settings
  }
  get workFolders() {
    return this.state.workFolders
  }
  get planNeedsGoAhead() {
    return this.state.planNeedsGoAhead
  }
  get providerPid() {
    return this.state.machine?.providerPid
  }
  get signInSuperseded() {
    return this.state.machine?.signInSuperseded
  }
  isRetiring() {
    return this.state.retiring
  }
  signInTag() {
    return this.state.signInTag ?? null
  }
  account() {
    return this.state.account
  }
  status() {
    return this.state.status
  }
  events() {
    return this.queue
  }

  private async call<T>(method: string, args: unknown[] = []): Promise<T> {
    // Another session may be known by its key by now, and would take this for its own.
    if (this.closedThere) throw this.failure(new Error('The server conversation is gone.'))
    try {
      const reply = await this.link.ask<{ value: T; state: RemoteSessionState }>('turn.call', {
        key: this.key,
        method,
        args,
      })
      this.state = reply.state
      return reply.value
    } catch (error) {
      if (method === 'send' && this.link.lost(error))
        throw new RemoteSessionDisconnected(error as Error)
      throw this.failure(error)
    }
  }

  async send(text: string, origin?: TurnProvenance, onInputAccepted?: () => void): Promise<void> {
    const accepted = randomUUID()
    const left = !this.link.isOver
    if (onInputAccepted) this.accepted.set(accepted, onInputAccepted)
    try {
      await this.call('send', [text, origin, accepted])
    } catch (error) {
      this.accepted.delete(accepted)
      if (left && error instanceof RemoteSessionDisconnected)
        throw new RemoteSessionDisconnected(error, true)
      throw error
    }
  }
  compact(instructions?: string) {
    return this.call<CompactResult>('compact', [instructions])
  }
  respondPermission(id: string, decision: PermissionDecision) {
    return this.call<void>('respondPermission', [id, decision])
  }
  respondUserInput(id: string, response: UserInputResponse) {
    return this.call<void>('respondUserInput', [id, response])
  }
  setApprovalMode(mode: ApprovalMode) {
    return this.call<void>('setApprovalMode', [mode])
  }
  setModel(model: string | undefined) {
    return this.call<void>('setModel', [model])
  }
  setReasoningEffort(effort: string | undefined) {
    return this.call<void>('setReasoningEffort', [effort])
  }
  setPlanMode(on: boolean) {
    return this.call<void>('setPlanMode', [on])
  }
  setWorkFolders(folders: readonly string[]): void {
    // Grants name folders on the app's machine, so only a host there takes them.
    if (!this.onTheAppsMachine) return
    this.state = { ...this.state, workFolders: { ...this.state.workFolders, requested: folders } }
    this.callAndGoOn('setWorkFolders', [folders])
  }

  /** A call whose answer nothing waits for; its failure ends the event stream, as a turn's would. */
  private callAndGoOn(method: string, args: unknown[]): void {
    void this.call(method, args).catch((error) => this.queue.fail(error))
  }

  interrupt() {
    return this.call<void>('interrupt')
  }
  endEverythingTheTurnStarted() {
    if (this.state.methods.includes('endEverythingTheTurnStarted')) {
      this.callAndGoOn('endEverythingTheTurnStarted', [])
    }
  }
  waitForAPerson(): () => void {
    if (this.closedThere) return () => {}
    const wait = randomUUID()
    void this.link
      .ask('turn.wait', { key: this.key, wait, waiting: true })
      .catch((error) => this.queue.fail(error))
    let released = false
    return () => {
      if (released || this.closedThere) return
      released = true
      void this.link
        .ask('turn.wait', { key: this.key, wait, waiting: false })
        .catch((error) => this.queue.fail(error))
    }
  }
  async close(reason?: Parameters<SessionHandle['close']>[0]): Promise<void> {
    if (this.released || this.closedThere) return
    if (reason === 'app-quit' && !this.onTheAppsMachine) {
      this.detachedForQuit = true
      this.letGoForQuit()
      this.dispose()
      this.link.close()
      return
    }
    try {
      await this.call('close', [
        reason === 'conversation-close' && !this.onTheAppsMachine ? undefined : reason,
      ])
      this.closedThere = !this.onTheAppsMachine
    } finally {
      this.dispose()
    }
  }
  letGo(): void {
    this.takeOwnTools()?.dispose()
    if (this.onTheAppsMachine) void this.link.ask('turn.forget', { key: this.key }).catch(() => {})
  }
  dispose(): void {
    this.takeOwnTools()?.dispose()
    this.removeEvents()
    this.removeTools()
    this.removeClosed()
    for (const remove of this.whileItLives.splice(0)) remove()
    this.accepted.clear()
    this.queue.close()
  }
}

/** What the app's `onSessionCreated` threw, if it did. */
interface LaunchFate {
  threw?: { error: unknown }
}

/**
 * The app's callbacks for one launch, answered here when its host asks, each failing as it does
 * when the provider calls it on this machine:
 * - a phase report or a plugin sighting never fails, through the same helpers the providers use;
 * - the skills hook's failure goes back to the provider that asked for it;
 * - a throwing `onSessionCreated` ends the launch, and its later callbacks go unanswered.
 *
 * They stay answered while the session lives, as a callback given to a runtime on this machine
 * does; only the early handle is a launch's alone.
 */
function answerTheLaunch(
  link: RemoteLink,
  key: string,
  options: StartOptions | ResumeOptions,
  names: readonly LaunchCallback[],
  created: (state: RemoteSessionState) => void,
  fate: LaunchFate,
): { forTheLaunch: (() => void)[]; forTheSession: (() => void)[] } {
  const answer = (op: string, name: LaunchCallback, run: (raw: unknown) => unknown) =>
    !names.includes(name)
      ? []
      : [
          link.handle(`${op}:${key}`, async (raw) => {
            if (fate.threw !== undefined) throw fate.threw.error
            return run(raw)
          }),
        ]
  const reportPhase = phasesOf(options.startPhases)
  return {
    forTheLaunch: answer('created', 'onSessionCreated', (raw) =>
      created((raw as { state: RemoteSessionState }).state),
    ),
    forTheSession: [
      ...answer('phase', 'startPhases', (raw) => {
        const { phase, detail } = raw as { phase: StartPhase; detail?: { bytes?: number } }
        if (detail === undefined) reportPhase(phase)
        else reportPhase(phase, detail)
      }),
      ...answer('skills', 'beforeSkillDiscovery', () => options.beforeSkillDiscovery!()),
      ...answer('notice', 'keepsNotice', (raw) =>
        options.keepsNotice!((raw as { notice: string }).notice),
      ),
      ...answer('plugins', 'observeManagedPlugins', (raw) =>
        observeManagedPlugins(options.observeManagedPlugins, raw as ManagedPluginDiscovery),
      ),
    ],
  }
}

/** The key the next launch of a conversation is known by on its server, from its last one's. */
export function theKeyAfter(key: string): string {
  const [first, launch = '1'] = key.split('.')
  return `${first}.${Number(launch) + 1}`
}

export function createRemoteRuntime(
  provider: Provider,
  link: RemoteLink,
  callbacks: {
    onStarted?(facts: unknown): void
    /** How a BroCrew tool call from the server runs, given the folder the conversation is in. */
    toolCalls?(cwd: string): AroundToolCall
    /** The files a plugin call from the server names, given the folder the conversation is in. */
    pluginCalls?(cwd: string): PluginCallFiles
    /**
     * The host runs on the app's machine: the app's quit closes its conversations.
     * Absent: a server's host, where they keep running.
     */
    onTheAppsMachine?: boolean
    /**
     * The failure classes the app tells apart by type, built again as themselves from a host on
     * the app's machine: the agent host's `failureTypesOnThisMachine`.
     */
    failureTypes?: FailureTypes
    /** What each launch's runtime starts on, as this app prepared it; read at the launch. */
    startsOn?: () => unknown
  } = {},
): RemoteRuntime {
  const onTheAppsMachine = callbacks.onTheAppsMachine === true
  const failure = (error: unknown) =>
    localFailure(error, provider, onTheAppsMachine, callbacks.failureTypes)
  // Learnt from the host's answers; unknown until the first one, as a server's has always been.
  let canRecreateMissingUnusedSession: boolean | undefined
  const learn = (facts: Record<string, unknown> | undefined) => {
    if (facts !== undefined && 'canRecreateMissingUnusedSession' in facts)
      canRecreateMissingUnusedSession = facts['canRecreateMissingUnusedSession'] as boolean
  }
  /** The app's own tools for a route its adapter chose, checked at its host if it gave a check. */
  const ownRoute = (ownTools: OwnTools, key: string, checked: boolean) => {
    ownTools.check = checked ? checkAtTheHost(link, key) : undefined
    return ownTools.route()
  }

  const launch = async (options: StartOptions | ResumeOptions, ref?: SessionRef) => {
    options.signal?.throwIfAborted()
    // Read before anything is registered, so a launch cancelled meanwhile sends nothing.
    const startsOn = await callbacks.startsOn?.()
    options.signal?.throwIfAborted()
    const cwd = ref?.cwd ?? ('cwd' in options ? options.cwd : undefined)
    const around = cwd === undefined ? undefined : callbacks.toolCalls?.(cwd)
    const pluginFiles = cwd === undefined ? undefined : callbacks.pluginCalls?.(cwd)
    const ownTools = openOwnTools(options.agentTools, around)
    // Opened again in place on a server, it stays known by the key its conversation was recorded
    // under, which is how the app finds it after a lost link. One whose close did not succeed
    // keeps its key, and what is opened beside it gets a new one, as every launch did before.
    const replaced =
      !onTheAppsMachine && options.replaces instanceof RemoteSession ? options.replaces : undefined
    const last =
      onTheAppsMachine || options.replaces !== undefined || !('lastServerSessionKey' in options)
        ? undefined
        : options.lastServerSessionKey
    const key =
      replaced?.keyForWhatReplacesIt() ?? (last === undefined ? randomUUID() : theKeyAfter(last))
    const session = new RemoteSession(link, key, failure, onTheAppsMachine, ownTools)
    const tools = offerTools(link, key, options.agentTools, around)
    const cancel = () => {
      void link.ask('turn.cancel', { key }).catch(() => {})
    }
    // A handle the app took early is the app's to close if the launch then fails.
    let appHoldsIt = false
    const fate: LaunchFate = {}
    const offered = launchOptions(options, onTheAppsMachine)
    const answers = answerTheLaunch(
      link,
      key,
      options,
      offered.callsBack,
      (state) => {
        session.adopt(state, tools.dispose)
        try {
          options.onSessionCreated?.(session)
        } catch (error) {
          // As on this machine the launch ends here; the host still starting is asked to stop.
          fate.threw = { error }
          cancel()
          throw error
        }
        appHoldsIt = true
      },
      fate,
    )
    session.whileItLives.push(...answers.forTheSession)
    session.plugins = options.managedPluginMcp ?? []
    const external = options.externalMcp?.servers ?? []
    const forwarding = offerForwarding(
      link,
      key,
      async (server, selected, checked) =>
        selected && server === options.agentTools?.server && ownTools !== undefined
          ? [await ownRoute(ownTools, key, checked)]
          : [...session.plugins.map((one) => ({ ...one, bearer: one.capability })), ...external],
      pluginFiles,
    )
    session.whileItLives.push(() => forwarding.dispose())
    options.signal?.addEventListener('abort', cancel, { once: true })
    // Nothing was awaited since the key was chosen. It holds the key from here on, unless its
    // launch fails: refused there, it left nothing under the key, and a link that failed it
    // launches nothing more.
    let unanswered = replaced?.replacedBy(session)
    try {
      const answer = await link.ask<{
        state: RemoteSessionState
        facts?: unknown
        canRecreateMissingUnusedSession?: boolean
      }>(ref ? 'turn.resume' : 'turn.start', {
        key,
        provider,
        options: offered,
        ref,
        tools: tools.offered,
        startsOn,
      })
      unanswered = undefined
      learn(answer)
      session.adopt(answer.state, tools.dispose)
      // Its host went on, but here the launch ended at onSessionCreated.
      if (fate.threw !== undefined) throw fate.threw.error
      callbacks.onStarted?.(answer.facts)
      return session
    } catch (error) {
      unanswered?.()
      if (error instanceof RemoteCallError) learn(error.details)
      if (!appHoldsIt) {
        // A host keeps the session it made, even when its launch failed, for whoever took it early.
        // When onSessionCreated threw, nobody here did, so it is closed there.
        if (fate.threw !== undefined) await session.close().catch(() => {})
        else session.dispose()
        tools.dispose()
      }
      if (fate.threw !== undefined) throw fate.threw.error
      throw (onTheAppsMachine ? null : aServerLostBy(link, error)) ?? failure(error)
    } finally {
      for (const remove of answers.forTheLaunch) remove()
      options.signal?.removeEventListener('abort', cancel)
    }
  }
  /** A model list for a connection on the app's machine, asked with its context and cancellable. */
  const listModelsThere = async (context: ProviderRuntimeContext): Promise<ModelChoice[]> => {
    context.signal?.throwIfAborted()
    const startsOn = await callbacks.startsOn?.()
    context.signal?.throwIfAborted()
    const key = randomUUID()
    const cancel = () => {
      void link.ask('turn.cancel', { key }).catch(() => {})
    }
    context.signal?.addEventListener('abort', cancel, { once: true })
    try {
      return await link.ask<ModelChoice[]>('turn.models', {
        key,
        provider,
        startsOn,
        context: Object.fromEntries(
          Object.entries(context).filter(([name]) => !NOT_DATA.has(name)),
        ),
      })
    } catch (error) {
      throw failure(error)
    } finally {
      context.signal?.removeEventListener('abort', cancel)
    }
  }
  const reconnect: RemoteRuntime['reconnect'] = async (
    key,
    agentTools,
    cwd,
    reaches,
    previous,
    received = 0,
  ) => {
    const around = callbacks.toolCalls?.(cwd)
    const pluginFiles = callbacks.pluginCalls?.(cwd)
    const prior = previous as Partial<RemoteSessionHandle> | undefined
    const retained = prior?.ownToolsRoute
    const ownTools = retained ?? openOwnTools(agentTools, around)
    // Opened anew, they would cut a call under way, which its agent may then repeat. Asked of what
    // it can do: one the app launched is behind the session that keeps its plugins up to date.
    const keepsCalls = prior?.stoppedOn?.(link) === true
    const tools = keepsCalls ? { dispose: () => {} } : offerTools(link, key, agentTools, around)
    const session = new RemoteSession(link, key, failure, onTheAppsMachine)
    if (keepsCalls) reaches?.release()
    else if (reaches !== undefined || ownTools !== undefined) {
      // Its provider still dials its host's proxy; this link answers it from here on.
      const forwarding = offerForwarding(
        link,
        key,
        async (server, selected, checked) =>
          selected && server === agentTools?.server && ownTools !== undefined
            ? [await ownRoute(ownTools, key, checked)]
            : ((await reaches?.servers()) ?? []),
        pluginFiles,
      )
      session.whileItLives.push(
        () => forwarding.dispose(),
        () => reaches?.release(),
      )
    }
    let attached = false
    try {
      // Without a measure the ages count from about now: a long answer can take minutes to arrive.
      const asked = Date.now()
      const { state, released, ago, numbers, clock, ...status } = await link.ask<
        RemoteTurnStatus & {
          state?: RemoteSessionState
          released?: RemoteSessionState
          /** How many milliseconds ago each of the events happened. An older host does not say. */
          ago?: readonly number[]
          numbers?: readonly number[]
          clock?: number
        }
      >('turn.reconnect', {
        key,
        keepsRequests: true,
        keepsCalls,
        received: prior?.received ?? received,
        confirms: true,
      })
      session.startAt(prior?.received ?? received)
      // The last link's measure, within what this one allows if a clock was set since: a question or
      // its answer can be on its way for as long as this computer sleeps.
      if (clock !== undefined && prior?.apart !== undefined)
        session.apart = Math.max(asked - clock, prior.apart)
      const wasMeasured = session.apart !== Infinity
      const { at: answered } = session.toldAt(clock)
      const agesFrom = wasMeasured ? (answered ?? asked) : asked
      if (numbers?.length) session.handedBy = status.life
      status.events?.forEach((event, index) => {
        const [ms, n] = [ago?.[index], numbers?.[index]]
        told.set(event, {
          ...rowOf(status.life, n),
          ...(ms !== undefined && { at: Math.round(agesFrom - ms) }),
          ...(n !== undefined && session.awaits(n)),
        })
      })
      if (released !== undefined) {
        session.adoptOwnTools(prior?.takeOwnTools?.() ?? ownTools)
        prior?.dispose?.()
        session.adoptReleased(released)
        return { ...status, session }
      }
      if (state === undefined) return status
      session.adopt(state, tools.dispose)
      if (keepsCalls) prior?.givesItsCallsTo?.(session)
      session.adoptOwnTools(prior?.takeOwnTools?.() ?? ownTools)
      prior?.dispose?.()
      attached = true
      return { ...status, session }
    } catch (error) {
      throw failure(error)
    } finally {
      if (!attached) {
        if (retained === undefined) ownTools?.dispose()
        tools.dispose()
        session.dispose()
      }
    }
  }
  return {
    provider,
    get canRecreateMissingUnusedSession() {
      return canRecreateMissingUnusedSession
    },
    start: (options) => launch(options),
    resume: (ref, options) => launch(options, ref),
    listModels: (context) =>
      onTheAppsMachine ? listModelsThere(context) : link.ask<ModelChoice[]>('models', { provider }),
    get waitingForFirstAnswer() {
      return link.hasAnswered === false
    },
    checkStatus: (key, signal) => link.ask<RemoteTurnStatus>('turn.status', { key }, signal),
    reconnect,
  }
}
