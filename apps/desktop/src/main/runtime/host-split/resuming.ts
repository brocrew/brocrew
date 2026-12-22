import { serialize } from 'node:v8'
import { WorkspaceAnswers } from './workspace-answers'
import { errorMessage } from '@brobot2/runtime/wire-values'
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
  cleanUpAFailedStart(slot: SessionSlot, error: unknown): Promise<void>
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

  private get contextAsLastRead(): Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  > {
    return this.host.contextAsLastRead()
  }

  private get filesToSay(): { readonly piece: string; readonly resources: readonly string[] }[] {
    return this.host.filesToSay()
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

  private get stateSaid(): Map<
    string,
    { readonly key?: string; readonly state: AgentState | null }
  > {
    return this.host.stateSaid()
  }

  reopenForItsTools(conversation: string, told: ItsToolsMoved): boolean {
    const starting = this.host.slots().get(conversation)
    if (starting !== undefined && starting.session === null && !onItsWayOut(starting)) {
      const again = (): void => {
        try {
          // A start that never registered is not waited for again: the words are held for the next.
          const neverRegistered =
            this.host.slots().get(conversation) === starting && starting.session === null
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
    const session = this.host.slots().get(conversation)?.session ?? null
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
    const live = this.host.slots().get(conversation)?.session ?? null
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
      if (this.host.startupRepairs().has(sessionId)) await this.host.settleBeforeUse(sessionId)
      const aPersonsReopen = !this.host.startingForADelivery().has(sessionId)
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
          if (restoreArchive && this.host.archived().has(sessionId)) {
            const outcome = this.host.restoreConversation(sessionId)
            if (!outcome.done) throw new Error(outcome.refusal)
          }
          return held
        }
      }
      // An archive or a delete must finish its stop before anything can start the conversation.
      const settingAside = this.host.settingAside().get(sessionId)
      if (settingAside !== undefined) {
        throw new Error(
          `This conversation${SET_ASIDE_FOR[settingAside]}, so it was not started.` +
            (settingAside === 'its-files' ? ' Send it again in a moment.' : ''),
        )
      }
      if (restoreArchive) broughtBack = this.host.bringBackFromTheArchive(sessionId)
      // This stays synchronous for a start with no reservation to renew.
      const wake = this.host.wakeUps().get(sessionId)
      const start = this.host.startsInFlight().get(sessionId)
      const slotBefore = this.host.slots().get(sessionId)
      const wasArchived = this.host.archived().has(sessionId)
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
          this.host.launches().closed ||
          this.host.wakeUps().get(sessionId) !== wake ||
          this.host.startsInFlight().get(sessionId) !== start ||
          this.host.slots().get(sessionId) !== slotBefore ||
          this.host.settingAside().has(sessionId) ||
          this.host.archived().has(sessionId) !== wasArchived ||
          this.host.replacedBy().has(sessionId)
      }
      if (wakeChanged || (!stillOwed && this.host.wakingForItsJobs().has(sessionId))) {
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
        await this.host.cleanUpAFailedStart(slot, error)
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

  heldRootCounts(): string {
    const { incidents, routes, pending: pendingWindowReads } = this.host.windowReads().held()
    return (
      `filesToSayEntries=${this.filesToSay.length} stateSaidEntries=${this.stateSaid.size} ` +
      `waitEntries=${this.host.waitAsLastRead().size} workOutEntries=${this.host.workOutAsLastRead().size} ` +
      `contextEntries=${this.contextAsLastRead.size} heldEntries=${this.host.heldAsLastRead().size} ` +
      `incidentOwnerRows=${incidents?.kind === 'incidents' ? incidents.owners.length : 0} ` +
      `routeRows=${routes?.kind === 'routes' ? routes.routes.length : 0} ` +
      `routedToKeys=${this.host.routedTo()?.size ?? 0} ` +
      `listingResumableRows=${this.listingKept?.resumable.length ?? 0} ` +
      `listingUnresumableRows=${this.listingKept?.unresumable.length ?? 0} ` +
      `listingAnswerEntries=${this.host.workspaceAnswers().listingAnswerEntries} pendingWindowReads=${pendingWindowReads} ` +
      // Card 1513: what each held worker answer weighs as posted; main holds about twice that.
      `incidentAnswerBytes=${postedBytes(incidents)} routeAnswerBytes=${postedBytes(routes)} ` +
      `listingKeptBytes=${postedBytes(this.listingKept)}`
    )
  }

  startable(sessionId: string): Startable | null {
    if (this.host.replacedBy().has(sessionId)) return null
    return this.aStoppedConversation(sessionId)
  }

  aStoppedConversation(sessionId: string): Startable | null {
    if (this.host.slots().has(sessionId)) return null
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
    const profile = this.host.profileOf()(one)
    return profile !== null && profile === this.host.profileOf()(other)
  }
}

/** The structured-clone size a worker posted, or -1 when it cannot be measured. */
function postedBytes(held: unknown): number {
  if (held === undefined || held === null) return 0
  try {
    return serialize(held).byteLength
  } catch {
    return -1
  }
}
