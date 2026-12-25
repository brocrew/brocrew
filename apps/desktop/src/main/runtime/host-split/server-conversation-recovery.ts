import type { AgentToolset, RuntimeEvent } from '@brobot2/runtime'
import {
  aServerNotReached,
  numberInRow,
  RemoteSessionDisconnected,
  rowOfEvent,
  rowsOfLife,
  wasStored,
  type ForwardedServer,
} from '@brobot2/runtime/remote'
import type { Provider } from '@brobot2/shared'
import { RemoteCallError } from '@brobot2/shared/remote-link'
import { AGENT_HOST_ANSWER_LIMIT_MS, NO_ANSWER_IN_TIME } from '@brobot2/shared/remote-server'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { withDeadline } from '@brobot2/runtime'
import {
  PROVIDER_NAME,
  type ResumedSession,
  type SessionLiveness,
} from '../../../shared/runtime-ipc'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { AGENT_TOOL_SERVER, agentCallerId } from '../agent-tools'
import { THE_APP_ITSELF, type Caller, type RuntimeEventSink } from '../conversation-caller'
import {
  ITS_SERVER_WAS_REMOVED,
  itsServerWasRemoved,
  NO_PROVIDER_CONFIG,
  recordedServerLaunch,
  serverStopIsPending,
  whichServerStarted,
} from '../host-connections'
import type { LeftOnAServer, RuntimeHostDeps } from '../host-dependencies'
import type { RestartCuts } from './restart-cuts'
import type { SessionEnding } from '../session-disclosures'
import { stoppedUnexpectedly } from '../session-unavailable'
import { livenessFor, TURN_ENDINGS, type HostedSession } from './hosted-session'
import { tellTheHandle } from './tell-the-handle'
import type { Launching } from './launching'
import { endOnItsServer, LeftByDeletes } from './left-by-deletes'
import { somethingRunnableIsHeld } from './deliveries'
import type { HeldQueue } from './held-queue'
import { settledWithin } from './host-waits'
import type { LaunchRegistry } from '../launch-registry'
import type { RegistrationAndLedger } from './registration-and-ledger'
import type { SessionSlot } from './session-slot'
import { externalMcpContext } from './server-requests'
import type { StallNotices } from './stall-notices'
import type { StartupAfterRestart } from './startup-after-restart'
import { NO_SURFACE } from './unclaimed-sessions'
import { agentCalling } from '../../plugins/agent-calling'

interface ConversationHost {
  launches(): LaunchRegistry
  closeDrainTimeoutMs(): number
  slot(id: string): SessionSlot | undefined
  slots(): Iterable<SessionSlot>
  quitting(): boolean
  assertMayControl(slot: SessionSlot, by: Caller): void
  reserve(id: string, held: Parameters<Launching['reserve']>[1]): SessionSlot
  finishReservation(slot: SessionSlot): Promise<void>
  register: RegistrationAndLedger['register']
  tools(id: string): AgentToolset
  pump(session: HostedSession): Promise<void>
  deliver(session: HostedSession, event: RuntimeEvent): void
  interruptRequest(session: HostedSession, requestId: string): void
  keepWhatItsServerCut: RestartCuts['keepWhatItsServerCut']
  reconcileWork(holders: ReadonlySet<string>): void
  tellWhoeverGaveTheWork: StallNotices['tellWhoeverGaveTheWork']
  sendTheStopStillOwed(session: HostedSession, stillWorking: boolean): void
  finalize(session: HostedSession, ending: SessionEnding): Promise<void>
  flushQueued(session: HostedSession): void
  terminate(id: string): Promise<boolean>
  /** The app's own close: what goes in meanwhile is kept for its next start. */
  close(id: string): Promise<void>
  whatAClosingReopenWaitsFor(session: HostedSession): string | null
  look(
    id: string,
    sink: RuntimeEventSink,
    claim: boolean,
    arrived?: Promise<void>,
  ): Promise<ResumedSession>
  recordedHandover(id: string, sink: RuntimeEventSink): ResumedSession
  /** Tells the windows showing its record, so they look again at what it is now. */
  recordChanged(id: string): void
  putBackWhatWaitedForThisStart: HeldQueue['putBackWhatWaitedForThisStart']
  /** Archived, or being archived or deleted: nothing may start it. */
  keptStopped(sessionId: string): boolean
  /** Whether the person paused every conversation: no new turn starts. */
  paused(): boolean
  /** Whether words that would start it wait in this conversation. */
  hasRunnableMessagesWaitingIn(id: string): boolean
  /**
   * Starts it for the words it holds or is owed, one conversation at a time as after a restart, if
   * `stillGoes` says so when its turn comes. Not one a person stopped, archived or deleted.
   */
  wakeForItsWords(id: string, stillGoes: () => boolean): Promise<unknown>
  tellAboutWorkItGaveOut: StallNotices['tellAboutWorkItGaveOut']
  endWhatItsServerEnded: StartupAfterRestart['endWhatItsServerEnded']
}

export class ServerConversationRecovery {
  private readonly checking = new Set<string>()
  /** For each conversation being checked, the question to its server under way, or the next one. */
  private readonly asking = new Map<string, () => Promise<boolean>>()
  private retryTimer: ReturnType<typeof setInterval> | undefined
  private closed = false
  private afterRestart: string[] = []
  /**
   * Stopped conversations with words to send whose server could not be reached to start them, in
   * this run: after a quit their words wait for the next message, as they do on this Mac.
   */
  private readonly waitingForTheirServer = new Set<string>()
  /** Those that could not be told that work they gave stopped, because their server was away. */
  readonly owedWord = new Set<string>()
  /** Ended by a person while their server was away: each is closed there once it is met again. */
  private readonly toClose = new Set<string>()
  private readonly leftByDeletes: LeftByDeletes
  /** Conversations met again on a new link, which carry no plugin refresh of their own. */
  private readonly metAgain = new WeakSet<HostedSession>()
  /** Met after a restart, but what was handed over could not all be written yet. */
  private readonly halfMet = new Set<string>()
  /**
   * The put-aways under way: whoever starts a conversation meanwhile waits for the same one, so
   * none is still closing by key once its next program is launched under it.
   */
  private readonly puttingAway = new Map<string, Promise<boolean>>()
  /**
   * What a window showing the record of a conversation says beside "disconnected": its server is
   * being asked, or why it gave no answer.
   */
  private readonly asked = new Map<string, Pick<SessionLiveness, 'checking' | 'detail'>>()
  /** Conversations whose server said, in this run, that nothing it ran for them is left. */
  private readonly askedThisRun = new Set<string>()

  constructor(
    private readonly readDeps: () => Pick<
      RuntimeHostDeps,
      'store' | 'door' | 'pluginAttachments' | 'leftOnServers'
    >,
    private readonly host: ConversationHost,
  ) {
    this.leftByDeletes = new LeftByDeletes(
      readDeps,
      () => host.closeDrainTimeoutMs() * 2,
      () => this.refreshRetry(),
    )
  }

  private get deps(): Pick<
    RuntimeHostDeps,
    'store' | 'door' | 'pluginAttachments' | 'leftOnServers'
  > {
    return this.readDeps()
  }

  private disconnected(): HostedSession[] {
    return Array.from(this.host.slots()).flatMap(({ phase, session }) =>
      phase === 'live' &&
      session?.liveness.current.state === 'disconnected' &&
      whichServerStarted(session.connection, session.handle).onServer
        ? [session]
        : [],
    )
  }

  async reattachAfterRestart(elsewhere: ReadonlySet<string>): Promise<void> {
    this.afterRestart = this.deps.store
      .startupRepairOwners('unfinished')
      .filter((id) => !elsewhere.has(id) && !this.host.slot(id) && this.needsStatus(id))
    for (const id of this.afterRestart) if (this.wasClosedSinceItsWords(id)) this.toClose.add(id)
    this.refreshRetry()
    await this.retryDisconnected()
  }

  /**
   * A close is the last thing asked of it: its program started before, and no words have reached
   * it since. Those that wait go to its next program.
   */
  wasClosedSinceItsWords(sessionId: string): boolean {
    const newest = this.deps.store.newestOfType
    const from = Math.max(
      newest?.(sessionId, 'launched')?.ordinal ?? 0,
      newest?.(sessionId, 'user_turn')?.ordinal ?? 0,
    )
    let row = newest?.(sessionId, 'user_command', undefined, from)
    while (row?.event.type === 'user_command' && row.event.command !== 'closed')
      row = newest?.(sessionId, 'user_command', row.ordinal, from)
    return row != null
  }

  private retryIds(): string[] {
    this.afterRestart = this.afterRestart.filter(
      (id) => this.checking.has(id) || this.needsStatus(id),
    )
    for (const id of this.waitingForTheirServer)
      if (!this.owedWord.has(id) && !this.host.hasRunnableMessagesWaitingIn(id))
        this.waitingForTheirServer.delete(id)
    return [
      ...new Set([
        ...this.afterRestart,
        ...this.disconnected().map((session) => session.id),
        ...this.waitingForTheirServer,
      ]),
    ]
  }

  /** The conversations a server may still run since before the restart, met again or not yet. */
  leftOnTheirServers(): readonly string[] {
    return this.afterRestart
  }

  isToBeClosedThere(sessionId: string): boolean {
    return this.toClose.has(sessionId)
  }

  /**
   * Emergency stop and Archive ask this before they close one. A lost link is noticed only after a
   * while, so its server is asked now. One that answers late, on the same link, has it closed then.
   * One that runs here is told apart at once, and waits for nothing.
   */
  closesOnceItsServerIsBack(sessionId: string): Promise<boolean> | false {
    const slot = this.host.slot(sessionId)
    const row = this.deps.store.recordedOne(sessionId)
    const launch = recordedServerLaunch(this.deps.store, sessionId)
    const server = row && launch && this.deps.door.serverFor?.(row.provider, launch.connectionId)
    // One already over there, or still being started, is closed as any other.
    const mayRunThere = slot
      ? slot.session !== null || this.checking.has(sessionId)
      : this.needsStatus(sessionId)
    if (!server || !mayRunThere) return false
    this.toClose.add(sessionId)
    return this.givesNoAnswer(sessionId, slot?.session, () =>
      server.runtime.checkStatus(launch.serverSessionKey),
    )
  }

  private async givesNoAnswer(
    sessionId: string,
    session: HostedSession | null | undefined,
    ask: () => Promise<unknown>,
  ): Promise<boolean> {
    if (!session) {
      this.host.recordChanged(sessionId)
      return true
    }
    // It is closed whatever its server answers: what waits is handed to its next program.
    session.holdingQueue += 1
    if (session.liveness.current.state !== 'disconnected') {
      let late = false
      const answered = ask().then(
        async () => {
          if (late && this.toClose.delete(sessionId)) await this.host.close(sessionId)
          return true
        },
        () => false,
      )
      if ((await settledWithin(answered, this.host.closeDrainTimeoutMs())) && (await answered)) {
        this.toClose.delete(sessionId)
        return false
      }
      late = true
    }
    this.refreshStop(session)
    return true
  }

  /** Emergency stop meant what the server ended by itself too: nobody is woken to start it again. */
  private endedThere(sessionId: string, aTurnWasCut: boolean, end: () => Promise<unknown>) {
    return this.toClose.has(sessionId)
      ? end()
      : this.host.endWhatItsServerEnded(sessionId, aTurnWasCut, end)
  }

  waitsForItsServer(sessionId: string): boolean {
    return this.waitingForTheirServer.has(sessionId)
  }

  /** A server that could not be reached is waited for. Any other refusal ends the wait. */
  aStartFailed(sessionId: string, error: unknown): void {
    if (aServerNotReached(error) === null) this.waitingForTheirServer.delete(sessionId)
    else this.startOnceItsServerIsBack(sessionId)
  }

  /** Its server could not be reached to start it for the words it holds: each check asks again. */
  startOnceItsServerIsBack(sessionId: string): void {
    this.waitingForTheirServer.add(sessionId)
    this.askedThisRun.delete(sessionId)
    this.refreshRetry()
  }

  /** It is told of work that stopped as it is met again, or by its start if it has ended. */
  tellOnceItsServerIsBack(sessionId: string): void {
    this.owedWord.add(sessionId)
    this.startOnceItsServerIsBack(sessionId)
  }

  /** One still running on its server is met again first, and starts for its words once it stops. */
  private async startIfItsServerIsBack(sessionId: string): Promise<void> {
    if (this.host.slot(sessionId) || this.needsStatus(sessionId) || this.host.paused()) return
    if (await this.putAwayWhatItLeftThere(sessionId)) return
    // One that never ran left nothing there to ask about: whether its server answers is enough.
    const store = this.deps.store
    const row = store.recordedOne(sessionId)
    if (row && !recordedServerLaunch(store, sessionId)) {
      const connectionId = store.connectionOf(sessionId)
      if (connectionId !== null)
        await this.deps.door.serverFor?.(row.provider, connectionId)?.runtime.checkStatus(sessionId)
    }
    // Tried once now that its server answers, as on this Mac. Losing it again asks again.
    let mayStart = false
    await this.host.wakeForItsWords(sessionId, () => {
      mayStart = true
      return (
        (this.owedWord.has(sessionId) || this.host.hasRunnableMessagesWaitingIn(sessionId)) &&
        !this.host.paused() &&
        this.waitingForTheirServer.delete(sessionId)
      )
    })
    // It still waits if everything is paused, or its server is away again.
    if (!mayStart || !this.waitingForTheirServer.has(sessionId)) this.owedWord.delete(sessionId)
  }

  refreshRetry(): void {
    const more = this.retryIds().length > 0 || this.leftByDeletes.any()
    if (!this.closed && !this.host.quitting() && more) {
      this.retryTimer ??= setInterval(() => {
        void this.retryDisconnected()
      }, 30_000)
      this.retryTimer.unref()
    } else if (this.retryTimer !== undefined) {
      clearInterval(this.retryTimer)
      this.retryTimer = undefined
    }
  }

  async retryDisconnected(): Promise<void> {
    if (this.closed || this.host.quitting()) return
    await Promise.all([
      this.leftByDeletes.endEach(),
      ...this.retryIds().map(async (id) => {
        try {
          const waits = this.waitingForTheirServer.has(id)
          if (!waits || this.needsStatus(id))
            await this.checkStatus(
              id,
              this.host.slot(id)?.session?.sink ?? NO_SURFACE,
              THE_APP_ITSELF,
            )
          if (waits) await this.startIfItsServerIsBack(id)
        } catch (error) {
          console.warn(`Could not recheck ${id}: ${errorMessage(error)}`)
        }
      }),
    ])
    this.refreshRetry()
  }

  whatADeleteLeaves(tree: readonly string[]): readonly LeftOnAServer[] {
    return this.leftByDeletes.of(tree)
  }

  /** Once their records are gone, not before: a delete that fails leaves them to work on. */
  endWhatADeleteLeft(tree: readonly string[], left: readonly LeftOnAServer[]): void {
    for (const id of tree) this.toClose.delete(id)
    this.leftByDeletes.end(left)
    this.refreshRetry()
  }

  /**
   * Has the conversations of a connection take in what its agent host kept for them, before it is
   * replaced and forgets it; says at the end whether there were any. `lacking` holds those not met
   * yet. One whose first question failed waits for the check that replaces it, so it is asked again
   * from here.
   */
  takeInAnswersFrom(connectionId: string) {
    const ids = this.retryIds().filter(
      (id) =>
        (this.checking.has(id) || this.needsStatus(id)) &&
        recordedServerLaunch(this.deps.store, id)?.connectionId === connectionId,
    )
    const lacking = new Set(ids)
    let refused = false
    const all = Promise.all(
      ids.map(async (id) => {
        if (!this.checking.has(id))
          void this.checkStatus(
            id,
            this.host.slot(id)?.session?.sink ?? NO_SURFACE,
            THE_APP_ITSELF,
          ).catch((error) => console.warn(`Could not recheck ${id}: ${errorMessage(error)}`))
        let asked: (() => Promise<unknown>) | undefined
        for (let ask = this.asking.get(id); ask && ask !== asked; ask = this.asking.get(id)) {
          asked = ask
          await ask().then(
            (isHere) => isHere && lacking.delete(id),
            (error) => {
              refused ||= error instanceof RemoteCallError
            },
          )
        }
        if (asked === undefined) lacking.delete(id)
      }),
    )
    const done = all.then(() => {
      // The conversations open there lose their link with it: they are met again once the check that
      // replaces it has its answer, not at the next look.
      void this.deps.door.ownStanding(connectionId)?.then(
        () => this.retryDisconnected(),
        () => {},
      )
      return ids.length > 0
    })
    return { done, lacking, refused: () => refused }
  }

  stop(): void {
    this.closed = true
    this.refreshRetry()
  }

  /**
   * What a conversation met again on a server reaches through its host's proxy: the profile's
   * plugin routes as they are now, each with its own capability, and the person's servers. Its
   * provider still holds the addresses and capabilities of its launch.
   */
  private reaches(provider: Provider, profileId: string, conversation: string) {
    const external =
      externalMcpContext(this.deps.store, provider, profileId).externalMcp?.servers ?? []
    let source: ReturnType<NonNullable<RuntimeHostDeps['pluginAttachments']>['agent']> | undefined
    let read: Promise<readonly ForwardedServer[]> | undefined
    return {
      servers: () =>
        (read ??= (async () => {
          let routes: Awaited<ReturnType<NonNullable<typeof source>['read']>>['servers'] = []
          try {
            source = this.deps.pluginAttachments?.agent(
              [AGENT_TOOL_SERVER, ...external.map((one) => one.name)],
              {
                conversation,
                label: conversation,
                agent: agentCalling(this.deps.store, profileId),
              },
            )
            routes = (await source?.read())?.servers ?? []
          } catch {
            // Plugins that cannot be read now are not reached; the person's servers still are.
          }
          return [
            ...routes.map((one) => ({
              name: one.name,
              url: one.url,
              ...(one.pluginId === undefined ? {} : { pluginId: one.pluginId }),
              bearer: one.capability,
            })),
            ...external,
          ]
        })()),
      release: () => {
        void source?.close().catch(() => {})
      },
    }
  }

  isAskedOfItsServer(sessionId: string): boolean {
    return this.checking.has(sessionId)
  }

  /** Its server was asked since the app was opened, and gave no answer. */
  isOutOfReach(sessionId: string): boolean {
    const said = this.asked.get(sessionId)
    return said !== undefined && said.checking !== true
  }

  whatItsServerSaid(sessionId: string): Pick<SessionLiveness, 'checking' | 'detail'> {
    return this.asked.get(sessionId) ?? {}
  }

  /**
   * The request itself waits as long as its server takes, and connects whenever that is. What the
   * conversation says about it ends after the time the app waits for any answer of a server.
   */
  private sayItIsAsked(sessionId: string): void {
    const asking = { checking: true } as const
    this.say(sessionId, asking)
    setTimeout(() => {
      if (this.asked.get(sessionId) === asking && !this.closed)
        this.sayWhyNot(sessionId, NO_ANSWER_IN_TIME)
    }, AGENT_HOST_ANSWER_LIMIT_MS).unref()
  }

  private sayWhyNot(sessionId: string, detail: string | undefined): void {
    this.say(sessionId, detail === undefined || detail === 'Disconnected.' ? {} : { detail })
  }

  /** Said to the window that has it open, or to those showing its record. */
  private say(sessionId: string, said: Pick<SessionLiveness, 'checking' | 'detail'>): void {
    this.asked.set(sessionId, said)
    const live = this.host.slot(sessionId)?.session
    if (!live) return this.host.recordChanged(sessionId)
    live.itsServerSaid = said
    if (live.sink.alive) live.sink.sendLiveness({ sessionId, liveness: livenessFor(live) })
  }

  async checkStatus(
    sessionId: string,
    sink: RuntimeEventSink,
    by: Caller = sink,
  ): Promise<ResumedSession> {
    // An automatic check keeps the existing owner and never attaches a departed window.
    const look = (claim = false, arrived?: Promise<void>) =>
      by === THE_APP_ITSELF
        ? Promise.resolve(this.host.recordedHandover(sessionId, sink))
        : this.host.look(sessionId, sink, claim, arrived)
    const store = this.deps.store
    const row = store.recordedOne(sessionId)
    const launch = recordedServerLaunch(store, sessionId)
    const slot = this.host.slot(sessionId)
    const live = slot?.session
    if (!row || !launch || row.status === 'ended' || row.status === 'errored') return look()
    if (this.checking.has(sessionId)) {
      if (by !== THE_APP_ITSELF) this.sayItIsAsked(sessionId)
      return look(true, slot?.session === null ? slot.arrived : undefined)
    }
    if (slot && live?.liveness.current.state !== 'disconnected') return look(true)
    if (slot) this.host.assertMayControl(slot, by)
    else if (this.host.launches().released(sessionId) !== null) {
      // Stopped while out of reach: once its server has put that away, check it afresh.
      this.checking.add(sessionId)
      try {
        await this.putAwayWhatItLeftThere(sessionId)
      } finally {
        this.checking.delete(sessionId)
      }
      if (this.host.launches().released(sessionId) === null)
        return this.checkStatus(sessionId, sink, by)
    }

    const parent = store.parentOf(sessionId)
    const profileId = row.profileId ?? DEFAULT_PROFILE_ID
    const held =
      slot ??
      this.host.reserve(sessionId, {
        ownerId: by === THE_APP_ITSELF ? null : sink.ownerId,
        ownerIsAPerson: by !== THE_APP_ITSELF && sink.aPersonIsBehindIt,
        commandedBy: parent === null ? null : agentCallerId(parent),
        spawnedBy: parent,
        anAgentAskedForIt: parent !== null,
        profileId,
        provider: row.provider,
        connectionId: launch.connectionId,
      })
    this.checking.add(sessionId)
    const stopped = () =>
      this.host.slot(sessionId) !== held || held.launch.signal.aborted || this.host.quitting()
    // Later checks by the app itself leave what the last one said until there is an answer.
    // In an open conversation they say nothing: the person there didn't ask.
    if (by !== THE_APP_ITSELF || (!live && !this.asked.has(sessionId))) this.sayItIsAsked(sessionId)
    let answered = false
    let isInTheRecord!: (is: boolean) => void
    const inTheRecord = new Promise<boolean>((resolve) => (isInTheRecord = resolve))
    let failure: string | undefined
    let cut: ReturnType<typeof store.theOpenTurn> = null
    try {
      const reconnect = async () => {
        if (stopped()) return null
        const server = this.deps.door.serverFor?.(row.provider, launch.connectionId)
        if (!server) {
          if (itsServerWasRemoved(this.deps.door, row.provider, launch.connectionId))
            failure = ITS_SERVER_WAS_REMOVED
          return null
        }
        const status = await server.runtime.checkStatus(launch.serverSessionKey)
        if (status.status === 'gone' || stopped()) return { status, server, session: undefined }
        // Kept from the last run: what of this start is in the record already.
        const newest = status.life && store.newestRowNamed?.(rowsOfLife(status.life))
        const connected = await server.runtime.reconnect(
          launch.serverSessionKey,
          this.host.tools(sessionId),
          row.cwd,
          this.reaches(row.provider, profileId, sessionId),
          live?.handle,
          newest ? numberInRow(newest) : undefined,
        )
        return { status: connected, server, session: connected.session }
      }
      const first = reconnect()
      /** Whether what was asked for came and is in the record. */
      const isHere = async (asked: typeof first) => (await asked) !== null && inTheRecord
      this.asking.set(sessionId, () => isHere(first))
      const result = await first
        .catch(async (error: unknown) => {
          if (stopped()) throw error
          const taken = new Promise<Awaited<typeof first>>((resolve) => {
            this.asking.set(sessionId, () => {
              const again = reconnect()
              again.then(resolve, () => {})
              return isHere(again)
            })
          })
          const check = this.deps.door.ownStanding(launch.connectionId)
          if (check === null) throw error
          const early = await Promise.race([taken, check.then(() => null)])
          if (early !== null) return early
          const standing = await check
          if (standing.auth.state !== 'usable') {
            const { reason } = standing.auth
            const hint = standing.auth.state === 'unknown' ? standing.auth.hint : undefined
            failure = hint === undefined ? reason : `${reason}. ${hint}`
            return null
          }
          return reconnect()
        })
        .catch((error: unknown) => {
          failure = errorMessage(error)
          return null
        })
      const quitting = this.host.quitting()
      if (stopped()) {
        if (quitting) await result?.session?.close('app-quit')
        else result?.session?.dispose()
        return this.host.recordedHandover(sessionId, sink)
      }
      answered = result !== null
      if (result?.status.status === 'gone') {
        isInTheRecord(true)
        cut = store.theOpenTurn(sessionId)
        if (cut) {
          // Kept before its ending is written, which has the lists of what waits read again.
          this.host.keepWhatItsServerCut(sessionId, cut)
          // Told to whoever gave the work. One already asked to stop ended as asked.
          const ending = store.howATurnEnded(sessionId, cut.id)?.stopAsked
            ? ({ type: 'turn', state: 'interrupted', wordOf: 'this-app' } as const)
            : ({
                type: 'turn',
                state: 'failed',
                wordOf: 'this-app',
                providerFailure: { message: stoppedUnexpectedly(PROVIDER_NAME[row.provider]) },
              } as const)
          if (live) this.host.deliver(live, ending)
          else store.append(sessionId, store.nextOrdinal(sessionId), ending, Date.now())
        }
        await this.endedThere(sessionId, cut !== null, async () => {
          if (live) {
            live.stopping = Promise.resolve(false)
            this.host.deliver(live, { type: 'status', state: 'ended' })
            await this.host.finalize(live, 'stream-ended')
          } else {
            // Its open cards end with it, as a live one's do: nothing is left to take their answers.
            const ended = { type: 'status', state: 'ended' } as const
            store.append(sessionId, store.nextOrdinal(sessionId), ended, Date.now())
            await this.host.terminate(sessionId)
          }
        })
        const handover = this.host.recordedHandover(sessionId, sink)
        return {
          ...handover,
          liveness: { ...handover.liveness, detail: 'Server session is gone.' },
        }
      }
      if (!result?.session) {
        const said = live?.itsServerSaid
        const removed = failure === ITS_SERVER_WAS_REMOVED
        if (!live) this.asked.set(sessionId, {})
        // A removed server is said without being asked, until it is added again.
        else if (said?.checking || removed !== (said?.detail === ITS_SERVER_WAS_REMOVED))
          this.sayWhyNot(sessionId, failure)
        const handover = await look()
        return failure === undefined
          ? handover
          : { ...handover, liveness: { ...handover.liveness, detail: failure } }
      }
      const handle = result.session
      // Its program ran on through the outage, so it never heard a model or effort saved since.
      const saved = store.whatItRunsOn(sessionId)
      if (!handle.released && saved?.model != null) {
        const { model, reasoningEffort } = handle.settings
        const effort = saved.reasoningEffort ?? undefined
        tellTheHandle(handle, sessionId, {
          ...(saved.model === model.requested ? {} : { model: saved.model }),
          ...(effort === reasoningEffort.requested ? {} : { effort: { value: effort } }),
        })
      }
      const start = store.nextOrdinal(sessionId)
      const session =
        live ??
        this.host.register(held, {
          id: sessionId,
          provider: row.provider,
          connection: result.server.connection,
          profileId,
          cwd: row.cwd,
          providerHome: '',
          configNow: () => NO_PROVIDER_CONFIG,
          // The server says them after a start, and this program started before.
          readSavedMethods: () => undefined,
          memoryNotes: { dir: null, names: new Set() },
          handedOnTheServer: result.server.files,
          createdApprovalMode: store.findLive(sessionId)?.approvalMode ?? 'ask',
          handle,
          sink,
          startingOrdinal: start,
          continuesARecording: true,
          reattachedLifeFrom: store.newestOfType?.(sessionId, 'launched')?.ordinal ?? start,
        })
      // Registered again after a restart, it has seen no status of its own. It starts from the
      // recorded one, before what the server kept is replayed, so a window attaching is told a
      // running turn is running and offers Stop.
      if (!live) session.beingDone.observe({ type: 'status', state: row.status }, Date.now())
      for (const id of result.status.answered ?? []) {
        session.openCards.delete(id)
        session.answersWithoutWord.get(id)?.()
      }
      session.answersWithoutWord.clear()
      const undelivered = result.status.events ?? []
      const turn = store.theOpenTurn(sessionId)
      const { status } = result
      const opening = turn && store.recordedTurnMessage(sessionId, turn.id)
      const last = turn
        ? store.newestOfType?.(sessionId, 'assistant_message', start, opening?.ordinal)?.event
        : undefined
      let recoveredFinished = false
      const recoverFinished = () => {
        if (recoveredFinished) return
        recoveredFinished = true
        if (
          turn &&
          status.status === 'finished' &&
          status.answer &&
          !undelivered.some(
            (event) =>
              event.type === 'assistant_message' &&
              event.phase !== 'commentary' &&
              event.parentToolCallId === undefined,
          ) &&
          (last?.type !== 'assistant_message' ||
            (status.answer.messageId === undefined
              ? last.text !== status.answer.text
              : last.messageId !== status.answer.messageId))
        )
          this.host.deliver(session, status.answer)
        if (
          turn &&
          status.status === 'finished' &&
          status.ending &&
          !undelivered.some((event) => event.type === 'turn')
        )
          this.host.deliver(session, status.ending)
      }
      const firstMeeting = !live || this.halfMet.has(sessionId)
      const takeIn = (event: RuntimeEvent) => {
        if (
          event.type === 'turn' ||
          (event.type === 'status' && TURN_ENDINGS.has(event.state)) ||
          (event.type === 'session' && event.state === 'ended')
        )
          recoverFinished()
        const kept = rowOfEvent(event)
        // One before it could not be written, so it is told again with that one.
        if (kept !== undefined && store.holdsRow?.(kept)) wasStored(event)
        else this.host.deliver(session, event)
      }
      try {
        for (const event of undelivered) takeIn(event)
      } catch (error) {
        if (!(error instanceof RemoteSessionDisconnected)) throw error
        // It is met again at the next look, which is handed the rest.
        handle.tookWhatWasHandedOver()
        if (live) live.handle = handle
        if (firstMeeting) this.halfMet.add(sessionId)
        session.liveness.disconnect()
        answered = false
        failure = error.message
        this.sayWhyNot(sessionId, failure)
        return look(true)
      }
      this.halfMet.delete(sessionId)
      recoverFinished()
      isInTheRecord(true)
      handle.tookWhatWasHandedOver()
      if (live) {
        live.handle = handle
        if (!handle.released) live.pump = this.host.pump(live)
      }
      if (!handle.released) this.metAgain.add(session)
      this.refreshStop(session)
      this.host.sendTheStopStillOwed(session, result.status.status === 'working')
      // A stop still owed ends them.
      const open = session.serverStopRequested ? [] : (result.status.open ?? [])
      for (const request of open) this.keepOpen(session, request)
      const stillOpen = new Set(open.map(({ id }) => id))
      const raised = store.questionsRaisedIn(sessionId)
      for (const request of store.routedRequestsOf(sessionId)) {
        if (
          !REQUEST_IS_OPEN[request.state] ||
          raised.get(request.requestId)?.raisedBy === 'this-app' ||
          stillOpen.has(request.requestId)
        )
          continue
        this.host.interruptRequest(session, request.requestId)
      }
      if (handle.released) {
        if (handle.ref && store.findLive(sessionId)?.ref?.sessionId !== handle.ref.sessionId) {
          this.host.deliver(session, { type: 'session', state: 'started', ref: handle.ref })
        }
        // The open window folds the terminal event before it can take a recorded handover.
        if (
          live &&
          !undelivered.some((event) => event.type === 'status' && event.state === 'ended')
        )
          this.host.deliver(session, { type: 'status', state: 'ended' })
        await this.endedThere(sessionId, false, () => this.host.finalize(session, 'stream-ended'))
        return this.host.recordedHandover(sessionId, sink)
      }
      const providerStatus = handle.status()
      const checkedStatus = { type: 'status', state: providerStatus } as const
      if (
        providerStatus !== row.status &&
        !undelivered.some((event) => event.type === 'status' && event.state === providerStatus)
      )
        this.host.deliver(session, checkedStatus)
      else session.liveness.observe(checkedStatus)
      if (providerStatus === 'ended' || providerStatus === 'errored')
        await this.host.finalize(
          session,
          providerStatus === 'errored' ? 'stream-failed' : 'stream-ended',
        )
      else {
        // Archived or stopped by Emergency stop while its server was away: its program ends now, as
        // it would have then, and what waits in it goes in once it is restored or resumed.
        const archived = this.host.keptStopped(sessionId)
        if (this.toClose.has(sessionId) || (firstMeeting && archived)) {
          // What waits is handed on to its next program, not to this one.
          session.holdingQueue += 1
          if (firstMeeting && !archived) this.host.putBackWhatWaitedForThisStart(session)
          await this.host.close(sessionId)
          return this.host.recordedHandover(sessionId, sink)
        }
        // What waited as BroCrew was closed goes in, as at any other start.
        if (firstMeeting) this.host.putBackWhatWaitedForThisStart(session)
        // Nothing else starts the queue of a conversation met again idle. A notice that work it gave
        // is unconfirmed goes whatever else is held.
        if (
          session.mailbox.some(
            ({ authorship }) => authorship.appNotice === 'a-given-brief-could-not-start',
          ) ||
          (live && somethingRunnableIsHeld(session))
        )
          this.host.flushQueued(session)
        if (this.owedWord.has(sessionId)) this.host.tellAboutWorkItGaveOut(session)
      }
      return look(true)
    } finally {
      isInTheRecord(false)
      this.checking.delete(sessionId)
      this.asking.delete(sessionId)
      if (!slot) {
        if (held.session === null) await this.host.finishReservation(held)
        held.settle()
      }
      // Nothing holds it any more, so a person is shown it now rather than at the next look.
      if (cut) this.host.reconcileWork(new Set([sessionId]))
      if (answered) {
        this.toClose.delete(sessionId)
        this.asked.delete(sessionId)
        if (live) delete live.itsServerSaid
        else this.host.recordChanged(sessionId)
      } else if (!live && !this.host.quitting()) this.sayWhyNot(sessionId, failure)
      if (cut || failure === ITS_SERVER_WAS_REMOVED) this.host.tellWhoeverGaveTheWork(sessionId)
      this.refreshRetry()
    }
  }

  /**
   * Its provider still waits on this request. Its card is open as it was recorded, or is opened
   * now if the link was lost on its way here. Ids are its program's own, so one recorded before
   * this program started is another request.
   */
  private keepOpen(
    session: HostedSession,
    request: Extract<RuntimeEvent, { type: 'permission_request' | 'user_input_request' }>,
  ): void {
    if (session.openCards.has(request.id)) return
    const store = this.deps.store
    const from = store.newestOfType?.(session.id, 'launched')?.ordinal
    let row = store.newestOfType?.(session.id, request.type, undefined, from)
    while (row?.event.type === request.type && row.event.id !== request.id)
      row = store.newestOfType?.(session.id, request.type, row.ordinal, from)
    if (row?.event.type !== request.type) return this.host.deliver(session, request)
    session.openCards.set(request.id, { asked: row.event, at: row.at, ordinal: row.ordinal })
    if (request.type === 'permission_request' && request.cancelStopsNothing === true)
      session.cancelsThatStopNothing.add(request.id)
  }

  /** Its server may have gone on with it all the same, so it is asked again before the next one. */
  aReopenFailed(sessionId: string): void {
    this.askedThisRun.delete(sessionId)
  }

  /**
   * A conversation this app stopped while its server could not be reached has no word that its
   * program there ended, and nothing starts onto its transcript until it has. Its server gives that
   * word: it runs nothing under the conversation's key, or put it away itself, or puts it away now
   * as the stop asked. Unreachable, it stays unsaid and the conversation stays held.
   *
   * The hold lives only in this run. A conversation this app ended in an earlier run may have left
   * its program running there just the same, so its server is asked once before it first starts
   * again in this run.
   *
   * Says whether that word is still owed: the server was asked and could not answer, so nothing
   * may start onto the transcript yet.
   */
  putAwayWhatItLeftThere(sessionId: string): Promise<boolean> {
    const already = this.puttingAway.get(sessionId)
    if (already !== undefined) return already
    const asked = this.askItsServerToPutItAway(sessionId).finally(() =>
      this.puttingAway.delete(sessionId),
    )
    this.puttingAway.set(sessionId, asked)
    return asked
  }

  private async askItsServerToPutItAway(sessionId: string): Promise<boolean> {
    if (this.host.slot(sessionId)) return false
    const held = this.host.launches().released(sessionId) !== null
    if (!held && this.askedThisRun.has(sessionId)) return false
    const store = this.deps.store
    const row = store.recordedOne(sessionId)
    const launch = recordedServerLaunch(store, sessionId)
    const server = row && launch && this.deps.door.serverFor?.(row.provider, launch.connectionId)
    if (!row || !launch || !server) return false
    // A conversation still recorded as running is met again, not put away.
    if (!held && row.status !== 'ended' && row.status !== 'errored') return false
    // One launched since then is known by the same key, and is not what was left there.
    const isAnother = () => this.host.slot(sessionId) !== undefined
    const asking = endOnItsServer(server, launch.serverSessionKey, row.cwd, isAnother)
    try {
      await withDeadline(asking, this.host.closeDrainTimeoutMs() * 2, 'the put-away on its server')
      this.host.launches().letGo(sessionId)
      this.askedThisRun.add(sessionId)
      return false
    } catch (error) {
      console.warn(
        `Could not put away what ${sessionId} left on its server: ${errorMessage(error)}`,
      )
      return true
    }
  }

  needsStatus(sessionId: string): boolean {
    const slot = this.host.slot(sessionId)
    if (slot) return slot.session?.liveness.current.state === 'disconnected'
    const launch = recordedServerLaunch(this.deps.store, sessionId)
    if (!launch) return false
    const row = this.deps.store.recordedOne(sessionId)
    return row !== null && row.status !== 'ended' && row.status !== 'errored'
  }

  /**
   * A conversation met again is closed once it is idle and nothing waits to go in, as the app
   * closes one of its own accord to open it again, and by the same test. Its next message reopens
   * it as any other's does, with its profile's plugins as they are then.
   */
  closeIfMetAgain(session: HostedSession): void {
    if (!this.metAgain.has(session) || session.mailbox.length > 0 || this.host.quitting()) return
    if (this.host.whatAClosingReopenWaitsFor(session) !== null) return
    this.metAgain.delete(session)
    void this.host.close(session.id).catch((error: unknown) => {
      console.warn(`Could not close ${session.id} after meeting it again: ${errorMessage(error)}`)
    })
  }

  refreshStop(session: HostedSession): void {
    if (!whichServerStarted(session.connection, session.handle).onServer) return
    const requested =
      this.toClose.has(session.id) || serverStopIsPending(this.deps.store, session.id)
    if (requested === (session.serverStopRequested ?? false)) return
    session.serverStopRequested = requested
    if (session.sink.alive)
      session.sink.sendLiveness({ sessionId: session.id, liveness: livenessFor(session) })
  }
}
