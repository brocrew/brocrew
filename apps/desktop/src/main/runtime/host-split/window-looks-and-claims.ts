import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionStore, RecordedSession, ResumableSession } from '../../db/session-store'
import {
  type CallerIdentity,
  type RuntimeEventSink,
  callerName,
  mayControl,
  mayHandBack,
} from '../conversation-caller'
import { describeApprovalMode } from '../session-disclosures'
import { resolveReasoningEffort } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { InstructionContext } from '../factory-text'
import {
  HELD_ELSEWHERE,
  type HistoryWindow,
  type ReleasedSession,
  type ResumedSession,
  type RunningState,
  type RuntimeChangeMessage,
  type SessionLiveness,
} from '../../../shared/runtime-ipc'
import { SessionUnavailable, describeUnavailable } from '../session-unavailable'
import { DEFAULT_PROFILE_ID } from '../../connections/homes'
import { ownerName } from './whose-words'
import { NO_SURFACE, type UnclaimedSession } from './unclaimed-sessions'
import type { OneLook } from './answer-reads'
import { NO_INSTRUCTIONS } from './hosted-session'
import { whyNoSettingForItsNextStart } from './reopens'
import { type SessionSlot, onItsWayOut } from './session-slot'

/** A wait a window's look holds open while a startup repair settles. */
type OwnedWait = { readonly ownerId: string; released: boolean }

/** What WindowLooksAndClaims reaches in RuntimeHost, each read only when called. */
interface WindowLooksAndClaimsHost {
  slots(): Map<string, SessionSlot>
  now(): number
  lookingAtItsRecord(): Map<string, Map<string, OneLook>>
  startupRepairs(): ReadonlySet<string>
  ownedWaits(): Set<OwnedWait>
  replacedBy(): Map<string, string>
  closeDrainTimeoutMs(): number
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
  beginOwnedWait(ownerId: string): OwnedWait
  settleBeforeUse(owner: string): Promise<void>
  refusalsTranslated<T>(run: () => T, reopening?: boolean): T
  assertSurfaceIsStillThere(waiting: OwnedWait, sessionId: string): void
  settleTeardown(sessionId: string, untilGone?: boolean): Promise<void>
  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null
  refusalTranslated(error: unknown, refused?: string): unknown
  providerHomeFor(
    session: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string
  composesInItsOwnHome(providerHome: string): boolean
  instructionContext(
    profileId: string | null,
    cwd: string,
    parentSessionId: string | null,
    conversation: string | null,
  ): InstructionContext
  canFirstStartAsANormalConversation(row: RecordedSession): boolean
  prepareInitialProviderLimitFacts(): void
  providerBlockDisclosure(
    conversation: string,
    provider: Provider,
  ): Pick<SessionLiveness, 'providerBlock' | 'providerBlockStatus' | 'providerBlockLastKnown'>
  historyWindow(sessionId: string, options: { before?: number; turns?: number }): HistoryWindow
  runningStateOf(sessionId: string): RunningState
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  /** ⚑ Through RuntimeHost, so a test that replaces RuntimeHost's own reader is the one a look uses. */
  recordedHandover(sessionId: string, sink: RuntimeEventSink): ResumedSession
}

type WindowLooksAndClaimsDeps = {
  readonly store: Pick<
    SessionStore,
    'checkCommitted' | 'connectionOf' | 'recordedOne' | 'findLive' | 'parentOf' | 'nextOrdinal'
  >
} & Pick<RuntimeHostDeps, 'readInstructions' | 'readProviderConfig'>

/** A window's look at a conversation, a claim of one nobody holds, and its hand-back. */
export class WindowLooksAndClaims {
  constructor(
    private readonly readDeps: () => WindowLooksAndClaimsDeps,
    private readonly host: WindowLooksAndClaimsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): WindowLooksAndClaimsDeps {
    return this.readDeps()
  }

  /**
   * ⚑ **D-017b · draw one conversation for a person's window, whether or not anything runs it — and
   * start nothing** (`RuntimeBridge.look`). Every press that opens a conversation comes through
   * here, so a conversation is one view whatever its process is doing.
   *
   *  1. **One this window holds running** — handed back ({@link attachHeldSession}, `attach`).
   *  2. **One running with no window, when a person pressed** (`claim`) — taken for this window by
   *     the claim's own rule ({@link mayClaim}). ⛔ **A look that is not a press never takes
   *     anything** — the window looking again because the world moved (a claim is a deliberate
   *     gesture: {@link attachHeldSession}'s own rule).
   *  3. **Anything else** — drawn from its LEDGER ({@link recordedHandover}): a conversation nothing
   *     runs, one still starting or settling a stop, one another window has open, and one running
   *     with no window that nobody pressed.
   *
   * ⛔ **Never a life whose provider has said it is over** — a stream that failed or ended, whose
   * teardown the pump has not reached yet. The window's fold ends on that word and looks again at
   * once, so a look attached then handed it the life that died: its hand-back, its grants and its
   * settings, while the stop's last events ended the fold again with nothing left to look. ⚑ The
   * look waits that life's stream and its teardown out, bounded as {@link settleTeardown} is, and
   * draws it from the ledger: the page holds everything the life said, and `liveFrom` is where it
   * stopped.
   *
   * A live attach or claim still changes ownership in the same block that reads its page.
   * A pending startup repair first waits under the window's existing owned-wait lifetime.
   */
  async look(sessionId: string, sink: RuntimeEventSink, claim: boolean): Promise<ResumedSession> {
    // ⚑ Counted as looking from the start, so a window that stops looking or goes while this look
    // waits for a life to end is not counted again when the wait is over.
    const thisLook = this.startLooking(sessionId, sink)
    const waiting = this.host.startupRepairs().has(sessionId)
      ? this.host.beginOwnedWait(sink.ownerId)
      : null
    try {
      if (waiting !== null) {
        await this.host.settleBeforeUse(sessionId)
        this.host.refusalsTranslated(() => this.host.assertSurfaceIsStillThere(waiting, sessionId))
      }
      this.deps.store.checkCommitted()
      const slot = this.host.slots().get(sessionId)
      if (slot !== undefined && slot.session !== null && !onItsWayOut(slot)) {
        const session = slot.session
        const status = session.handle.status()
        if (status === 'ended' || status === 'errored') {
          await this.host.settledWithin(session.pump, this.host.closeDrainTimeoutMs())
          await this.host.settleTeardown(sessionId)
        } else {
          const handed = mayControl(slot, sink)
            ? this.host.attachHeldSession(sessionId, sink, 'attach')
            : claim
              ? this.host.attachHeldSession(sessionId, sink, 'claim')
              : null
          if (handed !== null) {
            // ⚑ A life this window is fed, not a record it is shown.
            this.stopThisLook(sessionId, thisLook)
            return handed
          }
        }
      }
      const recorded = this.host.recordedHandover(sessionId, sink)
      // ⚑ Its page is drawn: the look it replaced is never put back for it.
      delete thisLook.before
      return recorded
    } catch (error) {
      this.aLookFailed(sessionId, thisLook)
      throw error
    } finally {
      if (waiting !== null) this.host.ownedWaits().delete(waiting)
    }
  }

  /** ⚑ The window is shown what this app writes into the conversation's ledger while nothing runs it. */
  private startLooking(sessionId: string, sink: RuntimeEventSink): OneLook {
    const looking = this.host.lookingAtItsRecord().get(sessionId) ?? new Map<string, OneLook>()
    const before = looking.get(sink.ownerId)
    const look: OneLook = before === undefined ? { sink } : { sink, before }
    looking.set(sink.ownerId, look)
    this.host.lookingAtItsRecord().set(sessionId, looking)
    return look
  }

  /**
   * ⚑ One look's own count taken back — only while it is still its window's, so a look that ends
   * late takes nothing from a newer look by the same window.
   */
  private stopThisLook(sessionId: string, look: OneLook): void {
    const looking = this.host.lookingAtItsRecord().get(sessionId)
    if (looking?.get(look.sink.ownerId) !== look) return
    looking.delete(look.sink.ownerId)
    if (looking.size === 0) this.host.lookingAtItsRecord().delete(sessionId)
  }

  /**
   * ⚑ A look that fails leaves its window as it was: the newest look it replaced that has not
   * failed — a page the window still draws, or one still on its way — takes its place again, or
   * none. ⚑ Only while the place is still its own; one a newer look took is marked failed, so that
   * look never puts it back.
   */
  private aLookFailed(sessionId: string, look: OneLook): void {
    look.failed = true
    const looking = this.host.lookingAtItsRecord().get(sessionId)
    if (looking?.get(look.sink.ownerId) !== look) return
    let back = look.before
    while (back?.failed === true) back = back.before
    if (back !== undefined) {
      looking.set(look.sink.ownerId, back)
      return
    }
    looking.delete(look.sink.ownerId)
    if (looking.size === 0) this.host.lookingAtItsRecord().delete(sessionId)
  }

  /**
   * ⚑ **A window no longer has the conversation open** (`RuntimeBridge.stopLooking`): the rows this
   * app writes while nothing runs it are no longer shown there, until it looks again. ⚑ Changes
   * nothing for another window, and nothing for one that was not looking.
   */
  stopLooking(sessionId: string, ownerId: string): void {
    const looking = this.host.lookingAtItsRecord().get(sessionId)
    if (looking === undefined) return
    looking.delete(ownerId)
    if (looking.size === 0) this.host.lookingAtItsRecord().delete(sessionId)
  }

  /**
   * ⚑ **D-017b · a conversation as its LEDGER and its row describe it** — {@link look}'s third arm:
   * the same {@link ResumedSession} a hand-over carries, so the window draws it in the one full view,
   * with `handover: 'recorded'` saying this window is not fed its events.
   *
   * ⚑ **Every field from the row, as its next start would read it** ({@link resumeSession}): the
   * profile, the folder and the home it ran in, the instructions the next start would give it
   * ({@link instructionContext}), the recorded approval mode, model and effort. ⚠️ **Those
   * instructions are read through the start's own reader, which publishes before it reads**: the
   * profile's compiled bundle is written into the home the conversation would start in — the same
   * idempotent write its next start makes, and the one thing a look writes. ⚑ **D-024 · R1 — it
   * holds only what is true of the profile**, so a look rewrites it with what every conversation of
   * the profile would write; what is true of the one looked at is composed for the sheet and sent
   * nowhere. No read-only path exists (`readInstructions` composes, publishes and reads in one
   * call); nothing is written to the ledger or the row. ⛔ **Never planning**
   * — a start leaves planning (R99), so the recorded view offers no plan bar a start would take away.
   * ⚑ **Nothing waits in a mailbox**: what is held for its next start is on its own rows in the
   * ledger, and only a running conversation can take one back.
   *
   * ⚑ **`liveFrom` when nothing runs it** — the ordinal after the page, where the life the page
   * records stopped: a turn a crash cut off, a card its provider held and the work it had running are
   * settled there, as a reopen settles them (`ResumedSession.liveFrom`). ⛔ Not for one another window
   * runs, whose page is the present.
   *
   * ⚑ **`cannotTakeAMessage`** — another window has it open ({@link HELD_ELSEWHERE}), or no
   * message from here would continue it (its row can be reopened), said as the reopen says it.
   * ⚑ **`settingsFixed`** — a setting changed here would not reach it: the rows
   * {@link aSettingForItsNextStart} refuses, off the same predicate.
   *
   * ⚑ **`ranAsNobody`** — a conversation found in a person's own provider folder, or restored from a
   * bundle, was run by this app as no agent, and is handed over as that rather than as BroBot (154).
   * ⚠️ `profileId` is then the row's resolved value for the type's sake, and names nothing.
   * ⚠️ Rejects only for an id this app holds no record of.
   */
  recordedHandover(sessionId: string, sink: RuntimeEventSink): ResumedSession {
    const row = this.deps.store.recordedOne(sessionId)
    if (row === null) {
      throw this.host.refusalTranslated(
        new SessionUnavailable(
          'not-recorded',
          `session ${sessionId} was not opened: no record of it`,
        ),
        'open a conversation',
      )
    }
    const launch = this.deps.store.findLive(sessionId)
    const slot = this.host.slots().get(sessionId)
    const running = slot !== undefined && slot.session !== null && !onItsWayOut(slot)
    const heldElsewhere = running && slot.ownerId !== null && !mayControl(slot, sink)
    const parent = this.deps.store.parentOf(sessionId)
    const connectionId = this.deps.store.connectionOf(sessionId)
    const providerHome = this.host.providerHomeFor(row)
    const recordedMode = launch?.approvalMode ?? null
    const approvalMode = recordedMode ?? 'ask'
    const described = describeApprovalMode(row.provider, approvalMode)
    // ⛔ **F093 · never for a home this app does not manage** ({@link composesInItsOwnHome}): an
    // imported conversation's is the person's own, and BroBot's rules are not what it reads. A look
    // writes nothing into the home either way: only a start publishes the profile's bundle there.
    const instructions = this.host.composesInItsOwnHome(providerHome)
      ? this.deps.readInstructions?.(
          row.provider,
          row.cwd,
          providerHome,
          this.host.instructionContext(row.profileId, row.cwd, parent, sessionId),
          undefined,
          'a-look',
        )
      : undefined
    const ranAsNobody = row.restoredFromBundle ? 'bundle' : row.foundInUserHome ? 'user-home' : null
    const canFirstStart = this.host.canFirstStartAsANormalConversation(row)
    this.host.prepareInitialProviderLimitFacts()
    return {
      sessionId,
      provider: row.provider,
      ...(connectionId == null ? {} : { connectionId }),
      ...this.host.providerBlockDisclosure(sessionId, row.provider),
      cwd: row.cwd,
      providerHome,
      profileId: row.profileId ?? DEFAULT_PROFILE_ID,
      ...(ranAsNobody === null ? {} : { ranAsNobody }),
      ref: launch?.ref ?? null,
      config: this.deps.readProviderConfig(row.provider, providerHome),
      instructions: instructions?.instructions ?? NO_INSTRUCTIONS,
      approvalMode,
      pendingApprovalMode: null,
      // ⛔ **Nothing is chosen by a look** — it starts nothing and records nothing, so the note says
      // the mode was never recorded and that its next start takes this one.
      approvalNote:
        recordedMode === null
          ? `${described} — never recorded for this conversation; its next start takes this`
          : described,
      blanketGrants: [],
      planNeedsGoAhead: false,
      settings: {
        model: launch?.model ?? null,
        pendingModel: null,
        reasoningEffort: resolveReasoningEffort(launch ?? undefined) ?? null,
        pendingReasoningEffort: null,
        planMode: false,
        pendingPlanMode: null,
      },
      queued: [],
      liveness: { state: 'ended', since: row.updatedAt },
      history: this.host.historyWindow(sessionId, {}),
      handover: 'recorded',
      ...(running ? {} : { liveFrom: this.deps.store.nextOrdinal(sessionId) }),
      hasACommander: parent !== null,
      startedWithoutAWindow: parent !== null,
      mayHandItBack: false,
      cannotTakeAMessage:
        heldElsewhere && !sink.aPersonIsBehindIt
          ? HELD_ELSEWHERE
          : canFirstStart || row.unresumableReason === null
            ? null
            : describeUnavailable('cannot-be-reopened', {
                refusal: row.unresumableReason ?? undefined,
              }),
      settingsFixed:
        slot !== undefined ||
        whyNoSettingForItsNextStart(row, this.host.replacedBy(), canFirstStart) !== null,
    }
  }

  /**
   * 🔴 **Take over a session nobody owns** (336 §2.2) — the other half of the door
   * {@link createSession}'s `null` sink opens.
   *
   * ⛔ **Not in {@link attachOpenSessions}, and that omission is the design.** *"Every session this
   * surface owns and may have lost sight of"* is a reconciliation that runs unasked, on every store
   * build and after every HMR dispose — so if it could claim, the first window to reload would
   * silently become the owner of every conversation nobody asked for, including ones started for
   * somebody else entirely. ⚑ A claim is by id, deliberate, and made by whoever was told the id.
   *
   * ⚠️ **What it does NOT do is resume, and that is why it is the attach path.** Nothing stopped:
   * no provider is asked for, no {@link Launch} is opened, no reservation is taken, `pumpEvents` is
   * not started again, and {@link ResumedSession.handover} is `attached` — the value whose meaning
   * is *"nothing is resumed here: the running life gets no reopen correction"*, which is exactly
   * true of a session that has been running the entire time with nobody watching. ⚑ Any EARLIER
   * life on the page is corrected at `ResumedSession.liveFrom` — see the 653 note below.
   * ⛔ A third `handover` value would make every consumer rule on a distinction that changes nothing
   * they do.
   *
   * 🔴 **653 · the `attached` sentence above used to read *"this conversation has no previous
   * life"*, and it was false of two populations.** A conversation {@link resumeSession} reopened
   * with no sink is claimable too, and it DOES have a
   * previous life: the history window this hands over ends that life with `status: ended`. ⚠️ On
   * Claude the new life writes nothing of its own until its first turn's `system/init`, so a person
   * who claimed a woken Claude conversation before that turn was drawn one that had ENDED. (Since
   * `673` the host writes a `reopened` row at the seam; it draws nothing, so the seam still
   * decides.) ⚑ **The word stays** — nothing is resumed here, which is all `attached` says —
   * **and the seam travels beside it**: `ResumedSession.liveFrom`, the ordinal the running life
   * began at, which the renderer
   * crosses as its epoch. ⛔ Not `resumed`: that corrects at the END of the page, and would settle a
   * card the woken life has raised since. ⚠️ **And 653 measured that `652` §F1 was wider than it
   * said** — the same page reaches a WINDOW that reopened a conversation and whose store was then
   * rebuilt without a navigation, which `attachOpenSessions` hands back through this same block.
   *
   * ⚑ **Synchronous, for {@link attachHeldSession}'s reason and one more.** The owner changes in the
   * same block the sink is swapped in, so there is no instant at which this surface owns the session
   * but is not yet receiving it.
   */
  claimSession(sessionId: string, sink: RuntimeEventSink): ResumedSession {
    const claimed = this.host.attachHeldSession(sessionId, sink, 'claim')
    if (claimed !== null) return claimed
    throw this.host.refusalTranslated(
      this.whyNotClaimed(sessionId, sink),
      'take over a conversation',
    )
  }

  /**
   * ⚠️ **A diagnosis, not a second gate** (336 §2.5).
   *
   * ⛔ **It runs only after {@link attachHeldSession} has already refused, and it can grant
   * nothing** — it returns a refusal on every path, so no ordering between it and the gate could let
   * a claim through that the gate would not. What it decides is which SENTENCE the person reads,
   * which is 100's split: one place refuses, and the reasons are told apart rather than flattened
   * into one word.
   *
   * ⚠️ **It cannot disagree with the gate either**, because nothing is awaited between them: the
   * slot it reads is the same object in the same state the gate read.
   */
  private whyNotClaimed(sessionId: string, sink: RuntimeEventSink): SessionUnavailable {
    const slot = this.host.slots().get(sessionId)
    if (slot === undefined) {
      return new SessionUnavailable(
        'not-running',
        `session ${sessionId} was not taken over: this host is not running it`,
      )
    }
    // 🔴 **716 · on its way out FIRST, in {@link reserve}'s order** (found mapping `710` F-5). ⛔ This
    // asked `session === null` first, so a reservation a person CLOSED before its provider arrived
    // was told *"still opening"* here and *"still closing"* at a reopen — and it is not starting:
    // whatever arrives is handed back ({@link SessionStillStarting}'s note). ⚑ `onItsWayOut` asks
    // the phase for a session-less slot, so this one line covers both.
    if (onItsWayOut(slot)) {
      return new SessionUnavailable(
        'still-closing',
        `session ${sessionId} was not taken over: it is on its way out`,
      )
    }
    const session = slot.session
    if (session === null) {
      const openingForMs = this.host.now() - slot.since
      return new SessionUnavailable(
        'still-opening',
        `session ${sessionId} was not taken over: reserved ${openingForMs}ms ago and its ` +
          'provider has not arrived',
        { openingForMs },
      )
    }
    if (slot.ownerId !== null) {
      // ⚠️ **Told apart, because the two are different things to be told.** A window asking to claim
      // a conversation it already owns is not being refused an owner — it has one, and what it
      // wanted is `attachOpen`. A window asking for somebody else's is 062's loser, and its sentence
      // sends it to the window that has it.
      return new SessionUnavailable(
        slot.ownerId === sink.ownerId ? 'already-open' : 'already-open-elsewhere',
        `session ${sessionId} was not taken over: it is held for ${ownerName(slot.ownerId)}, and ` +
          `${sink.ownerId} asked to take it over`,
      )
    }
    // ⛔ **Everything above is a state; this is the one impossibility left.** `attachHeldSession`
    // refused an unowned, registered, not-closing session, so the only door it can have left by is
    // `findLive` finding no row — which it declines to invent (172). Reported as what it is rather
    // than as a fifth guess.
    return new SessionUnavailable(
      'not-recorded',
      `session ${sessionId} was not taken over: it is running and has no recorded row`,
    )
  }

  /**
   * 🔴 **Give a conversation back, on purpose, and stay in the app** (523 — `519` item 3, HO-045 §1).
   *
   * ⛔ **The gesture `336` refused to invent and HO-045 ruled for.** *"He can see what a conversation
   * is doing; doing so is REVERSIBLE; and stopping leaves the conversation exactly as he found it."*
   * ⚠️ Until this door existed the only release was {@link closeSessionsForOwner}'s, which fires on
   * `did-navigate`, `render-process-gone` and `destroyed` — and since production creates ONE
   * `BrowserWindow` and denies every `window.open`, the only one of those three a person can perform
   * deliberately is quitting. ⚑ So *let me look* cost ownership until the app was closed, which is
   * what HO-045 §1.2 calls *the thing making claiming unusable for watching*.
   *
   * ## ⛔ It is the INVERSE of {@link claimSession}, and everything about it is that inverse
   *
   * ⚠️ **{@link mayHandBack} instead of {@link mayClaim}, and {@link release} instead of the claim
   * branch of {@link attachHeldSession}.** No provider is asked for, no launch is opened, no
   * reservation is taken, no pump is stopped and nothing is written to the ledger — the same list
   * `claimSession` recites, read backwards. ⛔ **A release is not a small close**: `close` stops the
   * handle, waits for its termination witness and terminalizes the row, and NONE of those four lines
   * are reachable from here.
   *
   * ⚑ **Synchronous, for {@link claimSession}'s reason exactly.** The owner goes and the sink goes in
   * one block with nothing awaited between them, so there is no instant at which this surface has
   * given the conversation up but is still being told about it — which is the half `336`'s own
   * per-row killer check measured: *"releasing the ownership without releasing the sink leaves the
   * departed window still being told."*
   *
   * ## 🔴 The order, and it is the rail rather than an arrangement
   *
   * ⛔ **Entitlement, then the birth fact** — `refuse-on-entitlement-before-refusing-on-existence`.
   * A caller that does not own this conversation is refused `not-yours` and learns nothing about how
   * it came to exist; only the owner can reach `started-here`. ⚠️ The reverse order would answer
   * *"was this started by an agent?"* for any id a stranger could guess.
   *
   * ## ⚠️ What it returns, and why it is not `void`
   *
   * 🔴 **The room's own word for the conversation it just let go, computed AFTER the write** —
   * standing rule 18, *a surface may not report an act as done until the act is recorded*, made
   * structural rather than promised. ⛔ A `void` promise would let the pane draw *handed back* from
   * the absence of a throw; this makes it draw it from {@link runningStateOf}, which reads
   * `slot.ownerId` — so an implementation that forgot to clear the owner reports `in-a-window` and
   * the surface says what actually happened. ⚑ **And `waitingForAHuman` travels with it** because
   * `519` F4 measured the cost this gesture now makes deliberate: the pending card stays durable and
   * visible and NOBODY can answer it until somebody claims again (HO-037 §1 — tell, do not clamp).
   */
  releaseSession(sessionId: string, by: CallerIdentity): ReleasedSession {
    const slot = this.host.slots().get(sessionId)
    const session = slot?.session ?? null
    // ⛔ **The same two doors `reserve` and {@link attachHeldSession} watch, asked in the same
    // order.** A slot that is reserved, gone or on its way out is not a conversation anybody holds,
    // and `not-running` is the answer `claimSession` gives for the same population — see
    // `session-unavailable.ts`, where that reason now names neither act.
    if (slot === undefined || session === null) {
      throw this.host.refusalTranslated(
        new SessionUnavailable(
          'not-running',
          `session ${sessionId} was not handed back: this host is not running it`,
        ),
        'hand a conversation back',
      )
    }
    if (onItsWayOut(slot)) {
      throw this.host.refusalTranslated(
        new SessionUnavailable(
          'still-closing',
          `session ${sessionId} was not handed back: it is on its way out`,
        ),
        'hand a conversation back',
      )
    }
    // Handing a stream back belongs to its owner, even when another person window may send.
    if (!mayControl(slot, by))
      throw this.host.refusalTranslated(
        new SessionUnavailable(
          slot.ownerId === null ? 'held-by-nobody' : 'not-yours',
          `session ${slot.id} is held for ${ownerName(slot.ownerId)}, and ${callerName(by)} asked to hand it back`,
        ),
        'act on a session',
      )
    if (!mayHandBack(slot, by)) {
      throw this.host.refusalTranslated(
        new SessionUnavailable(
          'started-here',
          `session ${sessionId} was not handed back: ${by.ownerId} started it, so there is no ` +
            'prior owner to return it to',
        ),
        'hand a conversation back',
      )
    }
    this.release(slot)
    return {
      sessionId,
      // ⚠️ **Read after the write, off the same slot map the room reads.** `unwatched` here is a
      // measurement of what this method just did, not a constant it asserts about itself.
      running: this.host.runningStateOf(sessionId),
      // ⛔ **The LIVE status, for `unclaimedSessions`' reason** (122's rule): the handle knows
      // whether a card is still open and the event stream lags it.
      waitingForAHuman: session.handle.status() === 'waiting_permission',
    }
  }

  /**
   * 🔴 **Every session this host is running that nobody owns** (336 §2.4).
   *
   * ⛔ **Because the alternative to being able to ask is a hang.** A session with no surface records
   * everything and delivers nothing, and if it stops to ask a person something there is, by
   * construction, nobody in the room: `respondPermission` and every other control verb go through
   * {@link assertMayControl}, which refuses every window for a `null` owner. ⚑ **That refusal is
   * right** — you take the conversation over and then you answer it — **but it is only a state
   * rather than a wedge if something can see it**, which is what this is. 074's rule, applied to a
   * session instead of to a screen.
   *
   * ⚠️ **It reports and rules nothing.** What to do about a session waiting on a person nobody has
   * claimed — answer it, deny it, end it, wake somebody — is a policy, and policy is the dispatch
   * that adds the callers. This says what is true.
   *
   * ⚑ **`starting` slots are named too, with `waitingForAHuman: false`.** A reservation whose
   * provider has not arrived is genuinely unclaimed and genuinely not waiting on anyone, and
   * leaving it out would make *"nothing is unclaimed"* mean two things.
   *
   * ⚠️ **And so is one on its way out, which is the bound worth stating.** This answers *"who owns
   * this"* and nothing else, so a session being closed is listed for as long as its slot exists. A
   * claim on it is then refused with `still-closing` — two instruments agreeing rather than one
   * pre-filtering for the other, which is the shape that lets them drift. A caller that must not
   * offer a closing session has {@link claimSession}'s refusal to tell it so.
   */
  unclaimedSessions(): UnclaimedSession[] {
    const unclaimed: UnclaimedSession[] = []
    for (const slot of this.host.slots().values()) {
      if (slot.ownerId !== null) continue
      const session = slot.session
      // ⛔ **Two literals and no conditional spread.** A spread would carry its keys past the
      // excess-property check — a green typecheck over a field {@link UnclaimedSession} does not
      // declare — and this is a union whose whole job is to keep two states apart.
      if (session === null) {
        unclaimed.push({
          sessionId: slot.id,
          since: slot.since,
          // ⚠️ **Named on a reservation too, and it is already known** (349): `commandedBy` is fixed
          // at reservation, so a slot whose provider has not arrived can still say who will be
          // allowed to drive it. Leaving it out of this arm would make *"nobody commands it"* and
          // *"we have not got that far"* one value, which is 074's rule and the reason this union
          // is a union.
          commandedBy: slot.commandedBy,
          running: false,
        })
        continue
      }
      unclaimed.push({
        sessionId: slot.id,
        since: slot.since,
        commandedBy: slot.commandedBy,
        running: true,
        provider: session.provider,
        cwd: session.cwd,
        // ⛔ **The LIVE status, not the last event's** (122's rule): the handle knows whether a card
        // is still open, and the event stream lags it. A session that ended its turn while its
        // permission card stood is exactly the case a claimer needs told about.
        waitingForAHuman: session.handle.status() === 'waiting_permission',
      })
    }
    return unclaimed
  }

  /**
   * 🔴 **Give a session back to nobody** (336 §2.3, *"can a claim be reversed?"*).
   *
   * ⛔ **Yes — and it has to be, or the door is a trap.** The window that claims a session to look
   * at it would otherwise take it down with it: {@link closeSessionsForOwner} closes everything an
   * owner holds, which is right for what that owner STARTED and wrong for what it merely picked up.
   * ⚑ A conversation nobody asked for outlives the people who look in on it; that is what makes it
   * a conversation nobody asked for rather than a window's conversation with extra steps.
   *
   * ⚠️ **The sink goes back to {@link NO_SURFACE} in the same synchronous block as the owner**, and
   * both halves matter. ⛔ **Measured by the per-row killer check**: releasing the ownership without
   * releasing the sink leaves the departed window still being told, for the whole gap before anybody
   * else claims — and the next claimer's replay then covers events that were already delivered
   * somewhere else. ⚑ A reservation whose provider has not arrived returns early below because there
   * is no session to hold a sink; the slot is still nobody's, which is the whole of what it can be.
   *
   * ⛔ **Still private, and it now has TWO callers rather than one** (523). It said *"not a public
   * verb — a surface handing a session back on purpose is a gesture nothing has yet, and inventing
   * one here would be a rail"*, which was `336` §7 describing its own scope: it refused to invent
   * the gesture and wrote the refusal as though it were a ruling (standing rule 19). ⚑ HO-045 §1 is
   * the ruling, and it goes the other way — *he can see what a conversation is doing; doing so is
   * REVERSIBLE; and stopping leaves the conversation exactly as he found it.*
   *
   * ⚠️ **What did NOT change is this method.** {@link RuntimeHost.releaseSession} is the public door
   * and it decides WHO may ask; every line below still belongs to the app doing the write, so the
   * deliberate hand-back and the departed window perform one operation rather than two that agree.
   * ⛔ Two copies of these four assignments would be two answers to *what a released slot is*.
   *
   * ⛔ **{@link SessionSlot.commandedBy} is not written here, and there is no line that could
   * write it** (340 §3). A claim and a release move the WATCHING half; the agent that spawned this
   * session may still give it work through the whole cycle, before the first claim, while a person
   * has it, and after that person's window goes away. ⚑ The two axes are orthogonal because one of
   * them is `readonly`, not because this method is careful.
   */
  release(slot: SessionSlot): void {
    slot.ownerId = null
    // ⚠️ **Both halves of the owner go, on adjacent lines** (349). ⛔ **Hygiene rather than the
    // guard, and saying which is the honest part**: {@link mayAnswerAsAHuman} is a conjunction with
    // `slot.ownerId === by.ownerId`, and a `null` owner already refuses every caller — so a stale
    // `true` left here could admit nobody. What this buys is that the slot never carries a fact
    // about a surface that is gone, which is the same thing `lastDisclosures` is cleared for below.
    slot.ownerIsAPerson = false
    // 🔴 **534 · *open in a window* has become *nobody is watching it*, and the rail draws those two
    // in different sections.**
    //
    // ⛔ **Announced from HERE rather than from {@link RuntimeHost.releaseSession}**, because this
    // method is the one both callers share — the deliberate hand-back and the departed window
    // perform one operation, and two announcements would be two answers to *what a released slot
    // is*, which is why this method is private.
    //
    // ⚠️ **Above the early return below, so a reservation whose provider never arrived announces
    // too.** ⛔ That slot is on none of the three lists — no row is written yet — so the
    // announcement is one wasted re-read rather than a wrong one, which is this channel's stated
    // trade: over-announcing is free, under-announcing is the defect.
    this.host.theWorldMoved('conversations')
    const session = slot.session
    if (session === null) return
    session.sink = NO_SURFACE
    // ⚠️ **148 H5's second half, for the same reason {@link attachHeldSession} clears it**: the
    // dedupe key belongs to the sink, and leaving it set would suppress the first state change the
    // NEXT claimer should be told about as "unchanged" against a window that is gone.
    session.lastDisclosures = ''
  }
}
