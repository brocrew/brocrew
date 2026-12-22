import type { AgentToolset, RuntimeEvent } from '@brobot2/runtime'
import type { ForwardedServer } from '@brobot2/runtime/remote'
import type { Provider } from '@brobot2/shared'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { withDeadline } from '@brobot2/runtime'
import type { ResumedSession } from '../../../shared/runtime-ipc'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { AGENT_TOOL_SERVER, agentCallerId } from '../agent-tools'
import { THE_APP_ITSELF, type Caller, type RuntimeEventSink } from '../conversation-caller'
import {
  NO_PROVIDER_CONFIG,
  recordedServerLaunch,
  serverStopIsPending,
  whichServerStarted,
} from '../host-connections'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionEnding } from '../session-disclosures'
import { livenessFor, TURN_ENDINGS, type HostedSession } from './hosted-session'
import type { Launching } from './launching'
import type { LaunchRegistry } from '../launch-registry'
import type { RegistrationAndLedger } from './registration-and-ledger'
import type { SessionSlot } from './session-slot'
import { externalMcpContext } from './server-requests'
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
  sendTheStopStillOwed(session: HostedSession, stillWorking: boolean): void
  finalize(session: HostedSession, ending: SessionEnding): Promise<void>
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
  reattached(session: HostedSession): void
  heldAtAStop(): ReadonlyMap<string, unknown>
}

export class ServerConversationRecovery {
  private readonly checking = new Set<string>()
  private retryTimer: ReturnType<typeof setInterval> | undefined
  private closed = false
  private afterRestart: string[] = []
  /** The start each stopped conversation is owed for the words it held, once its server is back. */
  private readonly startsOwed = new Map<string, () => Promise<void>>()
  /** Conversations met again on a new link, which carry no plugin refresh of their own. */
  private readonly metAgain = new WeakSet<HostedSession>()
  /** Conversations whose server said, in this run, that nothing it ran for them is left. */
  private readonly askedThisRun = new Set<string>()

  constructor(
    private readonly readDeps: () => Pick<RuntimeHostDeps, 'store' | 'door' | 'pluginAttachments'>,
    private readonly host: ConversationHost,
  ) {}

  private get deps(): Pick<RuntimeHostDeps, 'store' | 'door' | 'pluginAttachments'> {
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
    this.refreshRetry()
    await this.retryDisconnected()
  }

  private retryIds(): string[] {
    this.afterRestart = this.afterRestart.filter(
      (id) => this.checking.has(id) || this.needsStatus(id),
    )
    for (const id of this.startsOwed.keys())
      if (this.host.slot(id) || !this.host.heldAtAStop().has(id)) this.startsOwed.delete(id)
    return [
      ...new Set([
        ...this.afterRestart,
        ...this.disconnected().map((session) => session.id),
        ...this.startsOwed.keys(),
      ]),
    ]
  }

  startOnceItsServerIsBack(sessionId: string, start: () => Promise<void>): void {
    this.startsOwed.set(sessionId, start)
    this.askedThisRun.delete(sessionId)
    this.refreshRetry()
  }

  refreshRetry(): void {
    if (!this.closed && !this.host.quitting() && this.retryIds().length > 0) {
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
    await Promise.all(
      this.retryIds().map(async (id) => {
        try {
          const start = this.startsOwed.get(id)
          if (start !== undefined) {
            await start()
            // Its server has answered for the stop: tried once from here, as on this Mac.
            if (this.askedThisRun.has(id)) this.startsOwed.delete(id)
            return
          }
          await this.checkStatus(
            id,
            this.host.slot(id)?.session?.sink ?? NO_SURFACE,
            THE_APP_ITSELF,
          )
        } catch (error) {
          console.warn(`Could not recheck ${id}: ${errorMessage(error)}`)
        }
      }),
    )
    this.refreshRetry()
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
    try {
      let failure: string | undefined
      const reconnect = async () => {
        if (stopped()) return null
        const server = this.deps.door.serverFor?.(row.provider, launch.connectionId)
        if (!server) return null
        const status = await server.runtime.checkStatus(launch.serverSessionKey)
        if (status.status === 'gone' || stopped()) return { status, server, session: undefined }
        const connected = await server.runtime.reconnect(
          launch.serverSessionKey,
          this.host.tools(sessionId),
          row.cwd,
          this.reaches(row.provider, profileId, sessionId),
          live?.handle,
        )
        return { status: connected, server, session: connected.session }
      }
      const result = await reconnect()
        .catch(async (error: unknown) => {
          if (stopped()) throw error
          const standing = await this.deps.door.ownStanding(launch.connectionId)
          if (standing === null) throw error
          if (standing.auth.state !== 'usable') {
            failure = 'reason' in standing.auth ? standing.auth.reason : undefined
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
      if (result?.status.status === 'gone') {
        if (store.theOpenTurn(sessionId)) {
          const ending = {
            type: 'turn',
            state: 'failed',
            wordOf: 'this-app',
            providerFailure: {
              message: 'The agent host no longer has this turn, so it ended without an answer.',
            },
          } as const
          if (live) this.host.deliver(live, ending)
          else store.append(sessionId, store.nextOrdinal(sessionId), ending, Date.now())
        }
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
        const handover = this.host.recordedHandover(sessionId, sink)
        return {
          ...handover,
          liveness: { ...handover.liveness, detail: 'Server session is gone.' },
        }
      }
      if (!result?.session) {
        const handover = await look()
        return failure === undefined
          ? handover
          : { ...handover, liveness: { ...handover.liveness, detail: failure } }
      }
      const handle = result.session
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
          memoryNotes: { dir: null, names: new Set() },
          handedOnTheServer: result.server.files,
          createdApprovalMode: store.findLive(sessionId)?.approvalMode ?? 'ask',
          handle,
          sink,
          startingOrdinal: start,
          continuesARecording: true,
          reattachingServerSession: true,
        })
      // Registered again after a restart, it has seen no status of its own. It starts from the
      // recorded one, before what the server kept is replayed, so a window attaching is told a
      // running turn is running and offers Stop.
      if (!live) session.beingDone.observe({ type: 'status', state: row.status }, Date.now())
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
      for (const event of undelivered) {
        if (
          event.type === 'turn' ||
          (event.type === 'status' && TURN_ENDINGS.has(event.state)) ||
          (event.type === 'session' && event.state === 'ended')
        )
          recoverFinished()
        this.host.deliver(session, event)
      }
      recoverFinished()
      if (live) {
        live.handle = handle
        if (!handle.released) live.pump = this.host.pump(live)
      }
      if (!handle.released) this.metAgain.add(session)
      this.refreshStop(session)
      this.host.sendTheStopStillOwed(session, result.status.status === 'working')
      const raised = store.questionsRaisedIn(sessionId)
      for (const request of store.routedRequestsOf(sessionId)) {
        if (
          !REQUEST_IS_OPEN[request.state] ||
          raised.get(request.requestId)?.raisedBy === 'this-app'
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
        await this.host.finalize(session, 'stream-ended')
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
      if (!live && parent === null) this.host.reattached(session)
      return look(true)
    } finally {
      this.checking.delete(sessionId)
      if (!slot) {
        if (held.session === null) await this.host.finishReservation(held)
        held.settle()
      }
      this.refreshRetry()
    }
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
  async putAwayWhatItLeftThere(sessionId: string): Promise<boolean> {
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
    // An agent host that answers but never reports the program's exit would hold every reopen.
    const asking = (async () => {
      const { status } = await server.runtime.checkStatus(launch.serverSessionKey)
      if (status !== 'gone') {
        const { session } = await server.runtime.reconnect(
          launch.serverSessionKey,
          undefined,
          row.cwd,
        )
        if (session && !session.released) {
          const exited = session.awaitProcessExit?.()
          await session.close()
          await exited
        } else session?.dispose()
      }
    })()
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
    const requested = serverStopIsPending(this.deps.store, session.id)
    if (requested === (session.serverStopRequested ?? false)) return
    session.serverStopRequested = requested
    if (session.sink.alive)
      session.sink.sendLiveness({ sessionId: session.id, liveness: livenessFor(session) })
  }
}
