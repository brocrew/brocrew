import { WorkspaceAnswers } from './workspace-answers'
import type { WindowReadCache } from '../../database/window-read-cache'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { RegistrationAndLedger } from './registration-and-ledger'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { ItsLedger } from '../work-records'
import { agentCallerId, type RuntimeEventSink } from '../conversation-caller'
import { type Provider } from '@brobot2/shared'
import { type ArchivedConversations } from '../../archived-file'
import type { ArchiveOutcome } from '../../../shared/conversation-archive'
import {
  type ResumedSession,
  type ResumableSessionInfo,
  type UnresumableSessionInfo,
} from '../../../shared/runtime-ipc'
import type { ReopenedEvent } from '../../../shared/conversation-events'
import { aRowADeliveryCanStart } from '../../db/session-store'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { RecordedSession } from '../../db/session-store'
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

type ResumingDeps = Pick<RuntimeHostDeps, 'store'>

/** What Resuming reaches in RuntimeHost, each read only when called. */
interface ResumingHost {
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  aRefusalAPersonReads(failed: unknown, id: string, reopening?: boolean): unknown
  assertSurfaceIsStillThere(
    waiting: { readonly ownerId: string; released: boolean },
    sessionId: string,
  ): void
  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null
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
  ): Promise<ResumedSession>
  reopenWhenItsToolsMoved(session: HostedSession): boolean
  reserve(
    id: string,
    /**
     * ⛔ **One argument, because two adjacent `string | null`s are a swap waiting to happen** (340).
     * They are also the two halves of one decision — who this session is FOR and who may drive it —
     * and every caller answers both or neither.
     */
    held: {
      readonly ownerId: string | null
      /**
       * 🔴 **Whether the owner above is a surface with a person behind it** (349).
       *
       * ⛔ **In this bag and not a fourth positional argument, for the reason the bag exists**: it
       * is the second half of one answer, and a caller that could give the id without the fact
       * would be a caller that had never decided. See {@link SessionSlot.ownerIsAPerson}.
       */
      readonly ownerIsAPerson: boolean
      readonly commandedBy: string | null
      readonly spawnedBy: string | null
      readonly provider?: Provider
      /**
       * 🔴 **Which identity this slot is going to BE, known before the provider arrives** (347).
       *
       * ⛔ **This is what closes 341's named race.** `give_work`'s lookup —
       * {@link GiveFacts.helperAs} (D-016) — reads it, so a launch in flight into an identity is
       * found, and two gives issued in the same tick find one conversation rather than starting two.
       *
       * ⚠️ **`null` is reachable and means "not known here"**, not "no profile": a resumed row that
       * was adopted from a provider home carries no profile id, and inventing one would be worse
       * than admitting the gap. Such a slot simply does not answer the lookup.
       */
      readonly profileId: string | null
      /**
       * 🔴 **Did an AGENT ask for this conversation?** (661, from `656` F2) — the half of
       * {@link SessionSlot.bornWithoutASurface} a reservation cannot see in its own `ownerId`.
       *
       * ⛔ **A durable fact, answered the same on every life.** A create answers it from the spawn
       * token it was handed; a resume answers it from the provenance row `341` writes in the same
       * transaction as the conversation — so a window that reopens an agent's child after a quit
       * gets the same answer the spawn did, and the child is still one a departing window RELEASES.
       */
      readonly anAgentAskedForIt: boolean
    },
    launchKey: string | null,
  ): SessionSlot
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

  /**
   * Reopen the asking conversation so the MCP server a person approved reaches it, with the words
   * that say so going in as it starts. A start already under way may have read the servers before
   * this one was registered, so once it has arrived it is reopened like any running conversation
   * ({@link reopenWhenItsToolsMoved}). One that is not running is started by the words, and a start
   * reads the servers. Answers false when the words could not be kept; while a start under way is
   * waited for they are in memory only, and the answer is true.
   */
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

  /**
   * Whether a card the provider raised in this life of the conversation is still open in its
   * record. The provider's status shows a card it holds; this also counts one its record still
   * holds open, which the person may be reading. A question this app asked for the agent is not
   * one: it outlives a reopen. Only a complete reading says there is none: a row these reads could
   * not read, or a record that cannot be read at all, is taken as holding one.
   */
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

  /**
   * A row that can open or end a card was written: a reopen for its tools that waits is asked again,
   * once this stretch has written it ({@link reopenWhenItsToolsMoved}).
   */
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

  /**
   * Reopen a recorded session: resume it with the provider, carry on the same ledger,
   * and hand back everything it said before so the chat can be rebuilt.
   *
   * Two things make this honest rather than a fresh session wearing an old name:
   *  - it resumes with the **recorded** approval mode, so a session that ran without
   *    prompts does not silently start prompting (or, far worse, the reverse);
   *  - a provider that cannot find the conversation raises `ResumeError`, which
   *    surfaces as a rejected command. It never quietly starts a new one.
   *
   * **Single-flight by record id** (062, from 061 finding 2). The reservation is taken
   * synchronously, so of two resumes of the same conversation exactly one reaches the provider —
   * the other is refused before it can spawn a second child. It used to be a `sessions.has()` check
   * followed by an awaited spawn, which both callers passed: two providers started, two handles
   * fought over one map entry, and either one's finalizer unregistered the survivor.
   *
   * The loser is TOLD rather than silently attached to the winner's session. Joining would hand a
   * second window a session whose events go to somebody else's sink.
   */
  async resumeSession(
    sessionId: string,
    /**
     * 🔴 **`null` is a reopen nobody is watching** (652) — {@link createSession}'s `null` (336), on
     * the other door, and for the reason `646` §1 put first: whatever wakes a conversation that is
     * not a window must get one that is `unwatched` and claimable, exactly as a spawned one is.
     *
     * ⛔ **The shortcut was {@link NO_SURFACE}, and it type-checks.** Handing the constant in here
     * reserves the slot under its `ownerId` — a sentence, not `null` — so {@link runningStateOf}
     * answers `in-a-window` and a person pressing to take it over is told *"Switch to that window"*
     * about a window that does not exist (measured, `646` §5). ⚑ So `null` is substituted exactly
     * where `createSession` substitutes it: the reservation is taken under NO owner, and only the
     * registered session below it holds {@link NO_SURFACE}.
     *
     * ⚑ **One caller passes `null`: {@link ensureRunning}** (D-017, where `663`'s wake passed it
     * first), a delivery an agent or this
     * app makes starting a conversation — no window asked for that start either.
     */
    sink: RuntimeEventSink | null,
    launchKey: string | null = null,
    /** 🔴 **D-004 · why this app reopened it by itself** — {@link ReopenedEvent.because}. */
    because: ReopenedEvent['because'] = undefined,
    /** Whether the caller hands the page of history on; a start this app makes for itself does not. */
    page: 'handed-on' | 'not-read' = 'handed-on',
    restoreArchive = false,
  ): Promise<ResumedSession> {
    /** What this explicit reopen brought back from the archive, put back if it fails. */
    let broughtBack: BringingBack | null = null
    // ⛔ **Registered BEFORE the first await, because that is the whole of 265 §1.** Everything below
    // this line is owned by the asking surface; nothing above it was, and the wait immediately below
    // is where a window most easily disappears. See {@link ownedWaits}.
    //
    // ⚑ **652 · and a reopen with no surface registers nothing, which is `createSession`'s answer.**
    // An owned wait exists so that a surface's DEPARTURE can reach work that has not reserved yet;
    // with no surface there is no departure to reach it, and {@link closeSessionsForOwner} is only
    // ever asked about a real owner. ⛔ Registering one under {@link NO_SURFACE}'s `ownerId` would
    // be a fence no release can ever trip — a line that looks like a guard and guards nothing.
    const waiting = sink === null ? null : this.host.beginOwnedWait(sink.ownerId)
    try {
      if (this.startupRepairs.has(sessionId)) await this.host.settleBeforeUse(sessionId)
      const aPersonsReopen = !this.startingForADelivery.has(sessionId)
      await this.host.settleTeardown(sessionId, aPersonsReopen)
      await this.host.settleTheLastLaunch(sessionId, aPersonsReopen)
      // ⛔ **The generation fence.** Between the line above and this one the window may have been
      // reloaded, crashed or destroyed, and `closeSessionsForOwner` will have closed the slots that
      // existed without ever seeing this reopen. Asked BEFORE {@link attachHeldSession}, so a
      // released surface is not handed a live session either. ⚠️ Translated like every other refusal
      // on this path (100), so the id stays in the log and the sentence carries none.
      if (waiting !== null) {
        this.host.refusalsTranslated(() => this.host.assertSurfaceIsStillThere(waiting, sessionId))
      }
      // ⚠️ After teardown and before reserving. An automatic start may renew an attempt
      // reservation below. It checks the surface and slot again after that acknowledgement.
      //
      // ⚑ **652 · only a surface can re-attach.** Attaching hands a session back to the surface that
      // already OWNS it and lost sight of it; a caller with no surface owns nothing, so a conversation
      // that is already running goes on to {@link reserve} and is refused there — `held-by-nobody`
      // when nobody is watching it — and never quietly becomes a claim (336 M6's rule, on this door).
      if (sink !== null) {
        const held =
          this.host.attachHeldSession(sessionId, sink, 'attach') ??
          // ⚑ **D-017 · R5** — or one nobody spawned that a delivery started with no window.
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
        // ⛔ A start this app makes by itself is made only on a plan made now that asks for it; a
        // person's start, or a message's, goes on whatever this app can plan.
        throw new Error(
          'The plan of this conversation’s scheduled jobs asks no start now, so it was not started.',
        )
      }
      const recorded = this.deps.store.recordedOne(sessionId)
      if (recorded !== null && this.host.canFirstStartAsANormalConversation(recorded)) {
        return await this.host.startItAfresh(sessionId, sink, launchKey, page)
      }
      // 🔴 **The commanding relationship, RE-DERIVED — and this is 340 §0's deferred question
      // answered** (373, HO-015 §4). 340 measured that a restart ends it and declined to rule on it:
      // *"That is a fact to state, not a thing I fixed… which is the tools dispatch's problem if it
      // turns out to be one, and is a schema question, not a predicate question."* ⛔ It turned out
      // to be one, and 341 wrote the schema half in the very NEXT dispatch — the parent, written in
      // the transaction that writes the row — without anybody coming back to the field it answers.
      //
      // ⛔ **Nothing is restored, because nothing was persisted.** {@link SessionSlot.commandedBy}
      // is still a slot field that dies with the process. What survives is the recorded parent, and
      // the only commander a row can NAME is the conversation that started this one — so the rule is
      // one sentence: **the parent of a conversation may command it**, while the app runs and after
      // it has been restarted, and after a restart that is COMPUTED from the ledger rather than
      // remembered.
      //
      // ⚠️ **340's safety sentence survives verbatim**: *"a restart can never hand command of a
      // session to an agent that did not ask for it."* The parent is precisely the one that started
      // it — to give it work — so this admits no caller that was not already entitled while the app
      // was running.
      //
      // ⛔ **Read here rather than in `reopenSession`**, which runs after the reservation: the two
      // fields below are birth facts of the slot and there is no line that could write them later.
      // Read after any attempt-save acknowledgement and immediately before reserving.
      const parent = this.deps.store.parentOf(sessionId)
      // ⚑ **716 · translated as a REOPEN** ({@link saidOfAReopen}): a `still-closing` here is one
      // {@link settleTeardown} already waited on, and its sentence says to reopen again.
      const slot = this.host.refusalsTranslated(
        () =>
          this.host.reserve(
            sessionId,
            {
              // ⛔ **`?? null`, and this is the line `646` measured the shortcut on** (652). A reopen
              // with no surface is reserved under NO owner — {@link createSession}'s spelling, for
              // `createSession`'s reason — so {@link runningStateOf} answers `unwatched`,
              // {@link mayClaim} admits the first person who asks, and the slot is born
              // {@link SessionSlot.bornWithoutASurface}: a window that later claims it and goes away
              // releases it rather than ending it, as it would a spawn.
              ownerId: sink?.ownerId ?? null,
              // ⛔ **From the reopening sink, and NOT `true`** (349). A reopen was a person pressing
              // Reopen when this was written — `resumeSession`'s only production caller was the IPC
              // boundary, whose sink is a window's — but writing `true` here would have said *"a
              // reopen is always a person"*, a claim about every future caller of this door rather
              // than a fact about that one. ⚡ The sink already knows; asking it is what kept the
              // answer true when it stopped being a window — at a delivery's start, which passes none.
              //
              // ⚑ **652 · and when there is no sink the answer is `false`, for the reason
              // `createSession`'s `?? false` gives**: no surface, so nobody behind one. ⚠️ **Never
              // `?? true`** — the slot's flag is what a woken conversation's own `message_sent`
              // records as `onBehalfOfAPerson`, and it may not say a person is there when nobody
              // is.
              ownerIsAPerson: sink?.aPersonIsBehindIt ?? false,
              // ⛔ **`agent:<parent>`, minted by the same encoder the parent's own toolset is built
              // with** ({@link agentCallerId}, 347) — so the identity this derives and the identity
              // the parent presents cannot drift apart, and a commander that was not an agent is not
              // derivable and is not derived. ⚠️ `null` for a conversation nobody spawned, which is
              // every conversation a person started.
              commandedBy: parent === null ? null : agentCallerId(parent),
              // ⚑ **…and the live half of the same fact, for the RAILS rather than for the predicate**
              // (341). Left null while the field above is derived, a reopened child would answer the
              // liveness rail as nobody's. See {@link SessionSlot.spawnedBy}.
              spawnedBy: parent,
              // 🔴 **661 · and the same row answers who ASKED for it** (`656` F2). ⛔ Without it, a
              // window that reopened an agent's child — after a quit, the only way back — reserved
              // it as that window's own, and closing the window then ENDED a conversation its parent
              // still commands. ⚑ A person-created conversation has no parent and is unchanged: its
              // window's departure still ends it.
              anAgentAskedForIt: parent !== null,
              // ⚑ **From the LEDGER, because a reopen has no input to read it from** (347) — the same
              // row `reopenSession` reads a few lines below, asked once more up here so a reopen in
              // flight is found by `give_work`'s lookup exactly as a fresh launch is.
              // ⚠️ **Null is a real answer**: an ADOPTED row carries no profile id (see
              // {@link SessionStore.find}), and a slot that cannot name its identity must not be
              // allowed to answer a question about identities.
              profileId: this.deps.store.find(sessionId)?.profileId ?? null,
            },
            launchKey,
          ),
        true,
      )
      try {
        // ⛔ **The substitution is HERE and nowhere below** (652, `createSession`'s rule from 336).
        // Everything under this line takes a real {@link RuntimeEventSink} exactly as it did, and
        // *"who owns this"* was decided on the reservation above and is read from the slot.
        return await this.host.reopenSession(slot, sink ?? NO_SURFACE, because, page)
      } catch (error) {
        await this.host.cleanUpAFailedStart(slot)
        // Its provider no longer has the thread, and no turn ever went into it: there is nothing to
        // resume, so the conversation starts afresh, as a first message's does.
        if (!(theProviderLostIt(error) && this.deps.store.forgetAThreadNoTurnWentInto(sessionId))) {
          // 🔴 **710 · R52, at a person's Reopen too** (review of `710`) — see
          // {@link aRefusalAPersonReads}, which since `716` also says every refusal here of a REOPEN.
          throw this.host.refusalTranslated(this.host.aRefusalAPersonReads(error, sessionId, true))
        }
      } finally {
        slot.settle()
      }
      return await this.host.startItAfresh(sessionId, sink, launchKey, page)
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

  /**
   * ⚑ **D-017 · R2 — a conversation this app is not running that a delivery can start**, described
   * as the start would reserve it, or null.
   *
   * ⚑ **`ownerId` and `commandedBy` are the two fields {@link mayCommand} reads**, spelled as
   * {@link resumeSession} reserves them for a start with no window: nobody owns it, and its parent's
   * `agent:` id commands it, re-derived from the recorded parent (373). So an entitlement asked of
   * this object is the one the started conversation answers.
   *
   * ⛔ **Null for one that is running, one with no row, and one this app cannot start**: a bundle, one
   * of the person's own conversations, a sub-agent with no input end, and one it adopted. ⚠️ **A row
   * with no ref exists and is admitted**: its start says why it cannot be reopened.
   */
  startable(sessionId: string): Startable | null {
    // ⚑ **D-017 · R10** — one that could never be reopened is not started again: a message to it
    // goes to the one that took its place ({@link theOneInItsPlace}).
    if (this.replacedBy.has(sessionId)) return null
    return this.aStoppedConversation(sessionId)
  }

  /**
   * ⚑ **{@link startable}'s description of a conversation this app is not running**, whether or not
   * it could be started again — ⚑ **D-017 · R10**: a conversation that could never be reopened still
   * holds the work it was given, and its giver may still take that work back.
   */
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

  /**
   * ⚑ **D-024 · R2 — two conversations of one profile** — both run as the same identity. ⛔ A
   * conversation this app cannot name an identity for is of no profile, not of every one.
   */
  ofOneIdentity(one: string, other: string): boolean {
    const profile = this.profileOf(one)
    return profile !== null && profile === this.profileOf(other)
  }
}
