import { WorkspaceAnswers } from './workspace-answers'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { RegistrationAndLedger } from './registration-and-ledger'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { ItsLedger } from '../work-records'
import { agentCallerId, type RuntimeEventSink } from '../conversation-caller'
import { type ArchivedConversations } from '../../archived-file'
import type { ArchiveOutcome } from '../../../shared/conversation-archive'
import {
  type ResumedSession,
  type ConversationStartChoice,
  type ResumableSessionInfo,
  type UnresumableSessionInfo,
} from '../../../shared/runtime-ipc'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import type { WindowReadCache } from '../../database/index'
import { aRowADeliveryCanStart, type RecordedSession } from '../../db/session-store'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { PieceRow } from '../../../shared/task-contracts'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import type { LastReported } from '../../../shared/who-called-whom'
import type { AgentState } from '../../../shared/agent-state-contracts'
import { NO_SURFACE } from './unclaimed-sessions'
import { type Startable } from './deliveries'
import { type ItsToolsMoved, type HostedSession } from './hosted-session'
import { theProviderLostIt, type SetAsideFor, SET_ASIDE_FOR, type BringingBack } from './reopens'
import { type WakeUp } from './wakes-and-restarts'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { LaunchRegistry } from '../launch-registry'
import type { FirstMessageStarts } from './first-message-starts'
import type { Launching } from './launching'
import type { ReopenAndAttach } from './reopen-and-attach'

type ResumingDeps = Pick<RuntimeHostDeps, 'store'>

/** What Resuming reaches in RuntimeHost, each read only when called. */
interface ResumingHost {
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  aRefusalAPersonReads(failed: unknown, id: string, reopening?: boolean): unknown
  afterTheModelLink(conversation: string): Promise<void> | null
  assertSurfaceIsStillThere: FirstMessageStarts['assertSurfaceIsStillThere']
  attachHeldSession: ReopenAndAttach['attachHeldSession']
  beginOwnedWait(ownerId: string): { readonly ownerId: string; released: boolean }
  bringBackFromTheArchive(sessionId: string): BringingBack | null
  canFirstStartAsANormalConversation(row: RecordedSession): boolean
  cleanUpAFailedStart(slot: SessionSlot): Promise<void>
  judgeItsWakeUpAgain(conversation: string): boolean | Promise<boolean>
  keptStopped(sessionId: string): boolean
  putBackWhatAFailedStartBroughtBack(sessionId: string, back: BringingBack): void
  refusalTranslated(error: unknown, refused?: string): unknown
  refusalsTranslated<T>(run: () => T, reopening?: boolean): T
  reopenSession(
    slot: SessionSlot,
    sink: RuntimeEventSink,
    because?: ReopenedEvent['because'],
    page?: 'handed-on' | 'not-read',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession>
  reopenWhenItsToolsMoved(session: HostedSession): boolean
  reserve: Launching['reserve']
  restoreConversation(sessionId: string): ArchiveOutcome
  runsNow(sessionId: string): boolean
  settleBeforeUse(owner: string): Promise<void>
  settleTeardown(sessionId: string, untilGone?: boolean): Promise<void>
  settleTheLastLaunch(sessionId: string, untilGone: boolean): Promise<void>
  startItAfresh(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null,
    page: 'handed-on' | 'not-read',
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession>
  tellTheAsker(conversation: string, text: string): boolean
  archived(): ArchivedConversations
  contextAsLastRead(): Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  >
  filesToSay(): { readonly piece: string; readonly resources: readonly string[] }[]
  heldAsLastRead(): Map<string, ReadonlyMap<string, string>>
  launches(): LaunchRegistry
  listingKept():
    | {
        readonly at: number
        readonly resumable: ResumableSessionInfo[]
        readonly unresumable: UnresumableSessionInfo[]
        readonly complete: boolean
      }
    | undefined
  ownedWaits(): Set<{ readonly ownerId: string; released: boolean }>
  profileOf(): (conversation: string) => string | null
  registration(): RegistrationAndLedger
  replacedBy(): Map<string, string>
  routedTo(): Map<string, Set<string>> | null
  settingAside(): Map<string, SetAsideFor>
  slots(): Map<string, SessionSlot>
  startingForADelivery(): Set<string>
  startsInFlight(): Map<string, Promise<string>>
  startupRepairs(): Set<string>
  stateSaid(): Map<string, { readonly key?: string; readonly state: AgentState | null }>
  waitAsLastRead(): Map<string, ItsLedger>
  wakeUps(): Map<string, WakeUp>
  wakingForItsJobs(): Set<string>
  windowReads(): WindowReadCache
  workOutAsLastRead(): Map<string, readonly PieceRow[]>
  workspaceAnswers(): WorkspaceAnswers
}

/**
 * Resuming a conversation, reopening it for a card or moved tools, and what can be started.
 */
export class Resuming {
  constructor(
    private readonly readDeps: () => ResumingDeps,
    private readonly host: ResumingHost,
  ) {}

  private get deps(): ResumingDeps {
    return this.readDeps()
  }

  private get archived(): ArchivedConversations {
    return this.host.archived()
  }

  private get contextAsLastRead(): Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  > {
    return this.host.contextAsLastRead()
  }

  private get filesToSay(): { readonly piece: string; readonly resources: readonly string[] }[] {
    return this.host.filesToSay()
  }

  private get heldAsLastRead(): Map<string, ReadonlyMap<string, string>> {
    return this.host.heldAsLastRead()
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get listingKept():
    | {
        readonly at: number
        readonly resumable: ResumableSessionInfo[]
        readonly unresumable: UnresumableSessionInfo[]
        readonly complete: boolean
      }
    | undefined {
    return this.host.listingKept()
  }

  private get ownedWaits(): Set<{ readonly ownerId: string; released: boolean }> {
    return this.host.ownedWaits()
  }

  private get profileOf(): (conversation: string) => string | null {
    return this.host.profileOf()
  }

  private get registration(): RegistrationAndLedger {
    return this.host.registration()
  }

  private get replacedBy(): Map<string, string> {
    return this.host.replacedBy()
  }

  private get routedTo(): Map<string, Set<string>> | null {
    return this.host.routedTo()
  }

  private get settingAside(): Map<string, SetAsideFor> {
    return this.host.settingAside()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startingForADelivery(): Set<string> {
    return this.host.startingForADelivery()
  }

  private get startsInFlight(): Map<string, Promise<string>> {
    return this.host.startsInFlight()
  }

  private get startupRepairs(): Set<string> {
    return this.host.startupRepairs()
  }

  private get stateSaid(): Map<
    string,
    { readonly key?: string; readonly state: AgentState | null }
  > {
    return this.host.stateSaid()
  }

  private get waitAsLastRead(): Map<string, ItsLedger> {
    return this.host.waitAsLastRead()
  }

  private get wakeUps(): Map<string, WakeUp> {
    return this.host.wakeUps()
  }

  private get wakingForItsJobs(): Set<string> {
    return this.host.wakingForItsJobs()
  }

  private get windowReads(): WindowReadCache {
    return this.host.windowReads()
  }

  private get workOutAsLastRead(): Map<string, readonly PieceRow[]> {
    return this.host.workOutAsLastRead()
  }

  private get workspaceAnswers(): WorkspaceAnswers {
    return this.host.workspaceAnswers()
  }

  reopenForItsTools(conversation: string, told: ItsToolsMoved): boolean {
    const starting = this.slots.get(conversation)
    if (starting !== undefined && starting.session === null && !onItsWayOut(starting)) {
      const again = (): void => {
        try {
          // A start that never registered is not waited for again: the words are held for the next.
          const neverRegistered =
            this.slots.get(conversation) === starting && starting.session === null
          if (neverRegistered) this.host.tellTheAsker(conversation, told.reopened)
          else this.reopenForItsTools(conversation, told)
        } catch (error) {
          console.warn(
            `runtime host could not reopen ${conversation} with its new tools: ${errorMessage(error)}`,
          )
        }
      }
      void starting.arrived.then(again, again)
      return true
    }
    const session = this.slots.get(conversation)?.session ?? null
    if (
      session === null ||
      !this.host.runsNow(conversation) ||
      this.host.keptStopped(conversation)
    ) {
      return this.host.tellTheAsker(conversation, told.reopened)
    }
    session.itsToolsMoved = [...(session.itsToolsMoved ?? []), told]
    this.host.reopenWhenItsToolsMoved(session)
    return true
  }

  aCardIsOpenIn(session: HostedSession): boolean {
    const unread = rowsUnreadOnce()
    try {
      const open = this.deps.store
        .routedRequestsOf(session.id, unread)
        .filter((one) => REQUEST_IS_OPEN[one.state] && one.at >= session.lifeSince)
      if (open.length > 0) {
        const asked = this.deps.store.questionsRaisedIn(session.id, unread)
        if (open.some((one) => asked.get(one.requestId)?.raisedBy !== 'this-app')) return true
      }
      return unread.count > 0 || unread.ledgersSkipped > 0
    } catch (error) {
      console.warn(
        `runtime host could not read ${session.id}'s open cards, so its reopen waits: ${errorMessage(error)}`,
      )
      return true
    }
  }

  aCardMayHaveEnded(conversation: string): void {
    const live = this.slots.get(conversation)?.session ?? null
    if (live === null || live.itsToolsMoved === undefined) return
    queueMicrotask(() => {
      try {
        this.host.reopenWhenItsToolsMoved(live)
      } catch (error) {
        console.warn(
          `runtime host could not reopen ${conversation} with its new tools: ${errorMessage(error)}`,
        )
      }
    })
  }

  async resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey: string | null = null,
    because: ReopenedEvent['because'] = undefined,
    /** Whether the caller hands the page of history on; a start this app makes for itself does not. */
    page: 'handed-on' | 'not-read' = 'handed-on',
    restoreArchive = false,
    choice?: ConversationStartChoice,
  ): Promise<ResumedSession> {
    /** What this explicit reopen brought back from the archive, put back if it fails. */
    let broughtBack: BringingBack | null = null
    const waiting = sink === null ? null : this.host.beginOwnedWait(sink.ownerId)
    try {
      if (this.startupRepairs.has(sessionId)) await this.host.settleBeforeUse(sessionId)
      const aPersonsReopen = !this.startingForADelivery.has(sessionId)
      await this.host.settleTeardown(sessionId, aPersonsReopen)
      await this.host.settleTheLastLaunch(sessionId, aPersonsReopen)
      // Its model may be the one the startup link is about to record.
      const linking = this.host.afterTheModelLink(sessionId)
      if (linking !== null) await linking
      if (waiting !== null) {
        this.host.refusalsTranslated(() => this.host.assertSurfaceIsStillThere(waiting, sessionId))
      }
      if (sink !== null) {
        const held =
          this.host.attachHeldSession(sessionId, sink, 'attach') ??
          this.host.aPersonsWindowTakesIt(sessionId, sink)
        if (held !== null) {
          if (restoreArchive && this.archived.has(sessionId)) {
            const outcome = this.host.restoreConversation(sessionId)
            if (!outcome.done) throw new Error(outcome.refusal)
          }
          return held
        }
      }
      // An archive or a delete must finish its stop before anything can start the conversation.
      const settingAside = this.settingAside.get(sessionId)
      if (settingAside !== undefined) {
        throw new Error(
          `This conversation${SET_ASIDE_FOR[settingAside]}, so it was not started.` +
            (settingAside === 'its-files' ? ' Send it again in a moment.' : ''),
        )
      }
      if (restoreArchive) broughtBack = this.host.bringBackFromTheArchive(sessionId)
      // This stays synchronous for a start with no reservation to renew.
      const wake = this.wakeUps.get(sessionId)
      const start = this.startsInFlight.get(sessionId)
      const slotBefore = this.slots.get(sessionId)
      const wasArchived = this.archived.has(sessionId)
      const judgment = this.host.judgeItsWakeUpAgain(sessionId)
      let stillOwed = judgment === true
      let wakeChanged = false
      if (typeof judgment !== 'boolean') {
        stillOwed = await judgment
        if (waiting !== null)
          this.host.refusalsTranslated(() =>
            this.host.assertSurfaceIsStillThere(waiting, sessionId),
          )
        wakeChanged =
          this.launches.closed ||
          this.wakeUps.get(sessionId) !== wake ||
          this.startsInFlight.get(sessionId) !== start ||
          this.slots.get(sessionId) !== slotBefore ||
          this.settingAside.has(sessionId) ||
          this.archived.has(sessionId) !== wasArchived ||
          this.replacedBy.has(sessionId)
      }
      if (wakeChanged || (!stillOwed && this.wakingForItsJobs.has(sessionId))) {
        throw new Error(
          'The plan of this conversation’s scheduled jobs asks no start now, so it was not started.',
        )
      }
      const recorded = this.deps.store.recordedOne(sessionId)
      if (recorded !== null && this.host.canFirstStartAsANormalConversation(recorded)) {
        return await this.host.startItAfresh(sessionId, sink, launchKey, page, choice)
      }
      const parent = this.deps.store.parentOf(sessionId)
      const slot = this.host.refusalsTranslated(
        () =>
          this.host.reserve(
            sessionId,
            {
              ownerId: sink?.ownerId ?? null,
              ownerIsAPerson: sink?.aPersonIsBehindIt ?? false,
              commandedBy: parent === null ? null : agentCallerId(parent),
              spawnedBy: parent,
              anAgentAskedForIt: parent !== null,
              profileId: this.deps.store.find(sessionId)?.profileId ?? null,
            },
            launchKey,
          ),
        true,
      )
      try {
        return await this.host.reopenSession(slot, sink ?? NO_SURFACE, because, page, choice)
      } catch (error) {
        await this.host.cleanUpAFailedStart(slot)
        // Its provider no longer has the thread, and no turn ever went into it: there is nothing to
        // resume, so the conversation starts afresh, as a first message's does.
        if (!(theProviderLostIt(error) && this.deps.store.forgetAThreadNoTurnWentInto(sessionId))) {
          throw this.host.refusalTranslated(this.host.aRefusalAPersonReads(error, sessionId, true))
        }
      } finally {
        slot.settle()
      }
      return await this.host.startItAfresh(sessionId, sink, launchKey, page, choice)
    } finally {
      if (waiting !== null) this.ownedWaits.delete(waiting)
      if (broughtBack !== null) this.host.putBackWhatAFailedStartBroughtBack(sessionId, broughtBack)
    }
  }

  /** {@link record} for an awaited command, which keeps its own transaction. */
  async recordCommand(
    session: HostedSession,
    command: () => Promise<void>,
    table = 'events',
    saying?: string,
  ): Promise<void> {
    try {
      await command()
    } catch (error) {
      throw this.registration.failedWrite(session.id, table, error, saying)
    }
  }

  heldRootCounts(): string {
    const { incidents, routes, pending: pendingWindowReads } = this.windowReads.held()
    return (
      `filesToSayEntries=${this.filesToSay.length} stateSaidEntries=${this.stateSaid.size} ` +
      `waitEntries=${this.waitAsLastRead.size} workOutEntries=${this.workOutAsLastRead.size} ` +
      `contextEntries=${this.contextAsLastRead.size} heldEntries=${this.heldAsLastRead.size} ` +
      `incidentOwnerRows=${incidents?.kind === 'incidents' ? incidents.owners.length : 0} ` +
      `routeRows=${routes?.kind === 'routes' ? routes.routes.length : 0} ` +
      `routedToKeys=${this.routedTo?.size ?? 0} ` +
      `listingResumableRows=${this.listingKept?.resumable.length ?? 0} ` +
      `listingUnresumableRows=${this.listingKept?.unresumable.length ?? 0} ` +
      `listingAnswerEntries=${this.workspaceAnswers.listingAnswerEntries} pendingWindowReads=${pendingWindowReads}`
    )
  }

  startable(sessionId: string): Startable | null {
    if (this.replacedBy.has(sessionId)) return null
    return this.aStoppedConversation(sessionId)
  }

  aStoppedConversation(sessionId: string): Startable | null {
    if (this.slots.has(sessionId)) return null
    const row = this.deps.store.recordedOne(sessionId)
    if (row === null || !aRowADeliveryCanStart(row)) return null
    const parent = this.deps.store.parentOf(sessionId)
    return {
      id: sessionId,
      ownerId: null,
      commandedBy: parent === null ? null : agentCallerId(parent),
      parent,
      profileId: row.profileId,
      provider: row.provider,
    }
  }

  ofOneIdentity(one: string, other: string): boolean {
    const profile = this.profileOf(one)
    return profile !== null && profile === this.profileOf(other)
  }
}
