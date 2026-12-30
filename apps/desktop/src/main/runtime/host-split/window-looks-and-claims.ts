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
import {
  HELD_ELSEWHERE,
  type HistoryWindow,
  type QueuedMessageDisclosure,
  type ReleasedSession,
  type ResumedSession,
  type RunningState,
  type RuntimeChangeMessage,
  type SessionLiveness,
} from '../../../shared/runtime-ipc'
import { SessionUnavailable, describeUnavailable } from '../session-unavailable'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { ownerName } from './whose-words'
import { NO_SURFACE, type UnclaimedSession } from './unclaimed-sessions'
import type { OneLook } from './answer-reads'
import { type HostedSession, livenessFor } from './hosted-session'
import { whyNoSettingForItsNextStart } from './reopens'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { ReopenAndAttach } from './reopen-and-attach'
import { NO_PROVIDER_CONFIG, recordedServerLaunch, serverStopIsPending } from '../host-connections'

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
  attachHeldSession: ReopenAndAttach['attachHeldSession']
  refusalTranslated(error: unknown, refused?: string): unknown
  providerHomeFor(
    session: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string | null
  canFirstStartAsANormalConversation(row: RecordedSession): boolean
  prepareInitialProviderLimitFacts(): void
  providerBlockDisclosure(
    conversation: string,
    provider: Provider,
  ): Pick<SessionLiveness, 'providerBlock' | 'providerBlockStatus' | 'providerBlockLastKnown'>
  historyWindow(sessionId: string, options: { before?: number; turns?: number }): HistoryWindow
  runningStateOf(sessionId: string): RunningState
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  recordedHandover(sessionId: string, sink: RuntimeEventSink): ResumedSession
  whatItsServerSaid(sessionId: string): Pick<SessionLiveness, 'checking' | 'detail'>
  isToBeClosedThere(sessionId: string): boolean
  /** What waits in it and goes by itself at Resume; none while nothing is paused. */
  whatGoesAtResume(sessionId: string): readonly QueuedMessageDisclosure[]
}

type WindowLooksAndClaimsDeps = {
  readonly store: Pick<
    SessionStore,
    | 'checkCommitted'
    | 'connectionOf'
    | 'recordedOne'
    | 'findLive'
    | 'parentOf'
    | 'nextOrdinal'
    | 'newestOfType'
    | 'theOpenTurn'
    | 'howATurnEnded'
  >
} & Pick<RuntimeHostDeps, 'readProviderConfig' | 'mainThreadWork'>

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

  async look(
    sessionId: string,
    sink: RuntimeEventSink,
    claim: boolean,
    arrived?: Promise<void>,
  ): Promise<ResumedSession> {
    const thisLook = this.startLooking(sessionId, sink)
    const waiting =
      arrived !== undefined || this.host.startupRepairs().has(sessionId)
        ? this.host.beginOwnedWait(sink.ownerId)
        : null
    try {
      if (waiting !== null) {
        if (arrived !== undefined) await arrived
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
          const how = mayControl(slot, sink) ? 'attach' : claim ? 'claim' : null
          // 1572 · each part of a look is named in the stall table.
          const handed =
            how === null
              ? null
              : this.timed('look attach', () => this.host.attachHeldSession(sessionId, sink, how))
          if (handed !== null) {
            this.stopThisLook(sessionId, thisLook)
            return handed
          }
        }
      }
      const recorded = this.timed('look record', () => this.host.recordedHandover(sessionId, sink))
      delete thisLook.before
      return recorded
    } catch (error) {
      this.aLookFailed(sessionId, thisLook)
      throw error
    } finally {
      if (waiting !== null) this.host.ownedWaits().delete(waiting)
    }
  }

  private timed<T>(what: string, work: () => T): T {
    const timing = this.deps.mainThreadWork
    return timing === undefined ? work() : timing.timed(what, work)
  }

  private startLooking(sessionId: string, sink: RuntimeEventSink): OneLook {
    const looking = this.host.lookingAtItsRecord().get(sessionId) ?? new Map<string, OneLook>()
    const before = looking.get(sink.ownerId)
    const look: OneLook = before === undefined ? { sink } : { sink, before }
    looking.set(sink.ownerId, look)
    this.host.lookingAtItsRecord().set(sessionId, looking)
    return look
  }

  /**
   * The window that ran a conversation keeps drawing it from its ledger once it stops, so the rows
   * written while nothing runs it ({@link LedgerWrites.showTheWindowsLookingAt}) reach it too.
   */
  keepLookingWhenItStops(sessionId: string, sink: RuntimeEventSink): void {
    if (!sink.alive || !sink.aPersonIsBehindIt) return
    const looking = this.host.lookingAtItsRecord().get(sessionId) ?? new Map<string, OneLook>()
    if (!looking.has(sink.ownerId)) looking.set(sink.ownerId, { sink })
    this.host.lookingAtItsRecord().set(sessionId, looking)
  }

  private stopThisLook(sessionId: string, look: OneLook): void {
    const looking = this.host.lookingAtItsRecord().get(sessionId)
    if (looking?.get(look.sink.ownerId) !== look) return
    looking.delete(look.sink.ownerId)
    if (looking.size === 0) this.host.lookingAtItsRecord().delete(sessionId)
  }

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

  stopLooking(sessionId: string, ownerId: string): void {
    const looking = this.host.lookingAtItsRecord().get(sessionId)
    if (looking === undefined) return
    looking.delete(ownerId)
    if (looking.size === 0) this.host.lookingAtItsRecord().delete(sessionId)
  }

  recordChanged(sessionId: string, session: HostedSession | null): void {
    for (const { sink } of this.host.lookingAtItsRecord().get(sessionId)?.values() ?? []) {
      if (!sink.alive || !sink.aPersonIsBehindIt) continue
      const liveness =
        session === null ? this.recordedHandover(sessionId, sink).liveness : livenessFor(session)
      sink.sendLiveness({ sessionId, liveness, serverReattached: true })
    }
  }

  /**
   * A pause began or ended: tells the windows that read its record what goes at Resume there. The one
   * that runs or starts it looked at the record before, and hears of its running conversation.
   */
  saysWhatGoesAtResume(sessionId: string): void {
    const holder = this.host.slots().get(sessionId)?.ownerId
    for (const [owner, { sink }] of this.host.lookingAtItsRecord().get(sessionId) ?? []) {
      if (owner === holder || !sink.alive || !sink.aPersonIsBehindIt) continue
      const { liveness, queued } = this.recordedHandover(sessionId, sink)
      sink.sendLiveness({ sessionId, liveness: { ...liveness, queued } })
    }
  }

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
    const detached =
      row.status !== 'ended' &&
      row.status !== 'errored' &&
      recordedServerLaunch(this.deps.store, sessionId) !== undefined
    const slot = this.host.slots().get(sessionId)
    const running = slot !== undefined && slot.session !== null && !onItsWayOut(slot)
    const heldElsewhere = running && slot.ownerId !== null && !mayControl(slot, sink)
    const parent = this.deps.store.parentOf(sessionId)
    const connectionId =
      recordedServerLaunch(this.deps.store, sessionId)?.connectionId ??
      this.deps.store.connectionOf(sessionId)
    // A conversation on a server has its folders there, and this Mac holds nothing of them.
    const homeHere = this.host.providerHomeFor(row)
    const providerHome = homeHere ?? ''
    const recordedMode = launch?.approvalMode ?? null
    const approvalMode = recordedMode ?? 'ask'
    const described = describeApprovalMode(row.provider, approvalMode)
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
      config:
        homeHere === null
          ? NO_PROVIDER_CONFIG
          : this.deps.readProviderConfig(row.provider, homeHere),
      approvalMode,
      pendingApprovalMode: null,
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
      queued: this.host.whatGoesAtResume(sessionId),
      liveness: {
        state: detached ? 'disconnected' : 'ended',
        since: row.updatedAt,
        ...(detached ? this.host.whatItsServerSaid(sessionId) : {}),
        ...(detached &&
        (this.host.isToBeClosedThere(sessionId) || serverStopIsPending(this.deps.store, sessionId))
          ? { stopRequested: true }
          : {}),
      },
      history: this.host.historyWindow(sessionId, {}),
      handover: 'recorded',
      // One its server may still run is not over: its open card is not settled by being looked at.
      ...(running || detached ? {} : { liveFrom: this.deps.store.nextOrdinal(sessionId) }),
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
      // One on its way out takes a change for its next start, as the door for settings does.
      settingsFixed:
        (slot !== undefined && !onItsWayOut(slot)) ||
        whyNoSettingForItsNextStart(row, this.host.replacedBy(), canFirstStart) !== null,
    }
  }

  claimSession(sessionId: string, sink: RuntimeEventSink): ResumedSession {
    // A conversation this window already holds stays attached and is handed over again.
    const claimed =
      this.host.attachHeldSession(sessionId, sink, 'claim') ??
      this.host.attachHeldSession(sessionId, sink, 'attach')
    if (claimed !== null) return claimed
    throw this.host.refusalTranslated(this.whyNotClaimed(sessionId), 'take over a conversation')
  }

  /** Explain why the live session could not be attached. */
  private whyNotClaimed(sessionId: string): SessionUnavailable {
    const slot = this.host.slots().get(sessionId)
    // A closing reservation still has no provider, but it is no longer opening.
    if (slot !== undefined && onItsWayOut(slot)) {
      return new SessionUnavailable(
        'still-closing',
        `session ${sessionId} was not taken over: it is on its way out`,
      )
    }
    if (slot?.session === null) {
      const openingForMs = this.host.now() - slot.since
      return new SessionUnavailable(
        'still-opening',
        `session ${sessionId} was not taken over: reserved ${openingForMs}ms ago and its ` +
          'provider has not arrived',
        { openingForMs },
      )
    }
    return new SessionUnavailable(
      'not-running',
      `session ${sessionId} was not available to take over`,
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
      running: this.host.runningStateOf(sessionId),
      waitingForAHuman: session.handle.status() === 'waiting_permission',
    }
  }

  unclaimedSessions(): UnclaimedSession[] {
    const unclaimed: UnclaimedSession[] = []
    for (const slot of this.host.slots().values()) {
      if (slot.ownerId !== null) continue
      const session = slot.session
      if (session === null) {
        unclaimed.push({
          sessionId: slot.id,
          since: slot.since,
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
        waitingForAHuman: session.handle.status() === 'waiting_permission',
      })
    }
    return unclaimed
  }

  release(slot: SessionSlot): void {
    slot.ownerId = null
    slot.ownerIsAPerson = false
    this.host.theWorldMoved('conversations')
    const session = slot.session
    if (session === null) return
    session.sink = NO_SURFACE
    session.lastDisclosures = ''
  }
}
