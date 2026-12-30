import type { Provider } from '@brobot2/shared'
import { createLiveSessionRecords } from './live-session-records'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import { computed, reactive, ref, type Ref } from 'vue'
import { activityOf } from '../../../shared/what-is-being-done'
import type {
  ResumedSession,
  LaunchRefusal,
  RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import { markReopened } from './transcript'
import { historyMessage } from './transcript-window'
import { createProviderBlockStore } from './provider-limit-facts'
import {
  acceptEvent,
  acceptLiveness,
  adoptSession,
  drawnWhileNothingRanIt,
  foldHeldEvents,
  openWindow,
  readableError,
  type SessionPhase,
  type SessionRecord,
} from './session-record'
import type { LaunchRefused, SessionStore } from './session-store-contract'
import { createSessionCommands, type SessionCommands } from './session-store-commands'
import { createPersonReads } from './session-store-person-reads'
import { createSessionControls } from './session-store-session-controls'
import { createSessionReads } from './session-store-session-reads'
import { createTurnControls } from './session-store-turn-controls'
import { overTheWire } from './session-store-wire'

export type {
  FirstMessageCameTo,
  LaunchDoor,
  LaunchRefused,
  LookedBy,
  SendIntent,
  SessionSnapshot,
  SessionStore,
} from './session-store-contract'
export {
  A_COMMAND_HAS_NOT_ANSWERED,
  A_COMMAND_IS_WAITED_ON_MS,
  ANSWER_NEVER_LEFT_THIS_WINDOW,
  overTheWire,
} from './session-store-wire'

/**
 * `inFlight` key for a launch with no session id yet. `PLACED_LAUNCH` is the
 * StartAsAgent sheet's key. Not a session id.
 */
const NEW_LAUNCH = 'new-conversation'

const PLACED_LAUNCH = 'placed-conversation'

/**
 * A refusal that `createSession` returned as an answer, rethrown so `forLaunch`
 * treats it like a rejected launch.
 */
class AnsweredRefusal extends Error {
  constructor(
    readonly reason: LaunchRefusal,
    said: string,
    readonly detail: string | null,
  ) {
    super(said)
  }
}

export function createSessionStore(bridge: ClientSessionApi): SessionStore {
  const records = createLiveSessionRecords(bridge)
  const { sessions, slot } = records
  const providerBlocks = createProviderBlockStore()
  const approvalChoices: SessionCommands['approvalChoices'] = new Map()
  const launchError = ref<string | null>(null)
  const launchRefusal = ref<LaunchRefusal | null>(null)
  const launchDetail = ref<string | null>(null)
  const resumeError = ref<string | null>(null)
  const lookError = ref<string | null>(null)
  const placedError = ref<string | null>(null)
  /**
   * Current launch key per gesture: `NEW_LAUNCH`, `PLACED_LAUNCH`, or the session id
   * for a reopen or start-and-send. Reactive because `isLaunching` and `isPlacing` read it.
   */
  const inFlight = reactive(new Map<string, string>())
  /** The keys this window cancelled, so the rejection they cause is not reported as a failure. */
  const cancelled = new Set<string>()
  let launchCounter = 0
  /** A per-window counter is enough: the host scopes launch keys by owner. */
  const nextLaunchKey = (): string => `launch-${++launchCounter}`

  /**
   * Replays a handed-over page into the record its live events land in. If the page
   * reaches the epoch (`liveFrom`), `markReopened` runs before the first row at or
   * past it. Each row sets `nextOrdinal`, so gaps inside the page are not reported.
   */
  function replayInto(record: SessionRecord, handed: ResumedSession): void {
    openWindow(record, handed.history)
    let epoch = record.liveFrom
    for (const past of handed.history.entries) {
      if (epoch !== null && past.ordinal >= epoch) {
        markReopened(record.control)
        epoch = null
      }
      record.nextOrdinal = past.ordinal
      acceptEvent(record, historyMessage(past, handed.sessionId))
    }
    // A page that ends before the epoch is all previous life; cross it at the end.
    if (epoch !== null) markReopened(record.control)
    keepAnswersOnTheirWay(record)
  }

  /**
   * Adopts a handed-over conversation, applying reopen corrections only to a life
   * that ended. `handover` comes from the host: the renderer cannot tell the cases
   * apart from the page. Returns whether this call adopted it.
   */
  function adoptHandover(
    record: SessionRecord,
    handed: ResumedSession,
    providerReadAt: number,
  ): boolean {
    providerBlocks.acceptSession(handed, providerReadAt)
    // Another hand-over already adopted this life; checked after the round trip.
    // A slot made for early events has no `meta`; a `recorded` record is adopted again.
    if (record.meta !== null && record.phase !== 'recorded') return false
    const isNew = record.meta === null
    // Drawn from the ledger with no running life; `settleHeld` deals with any held events.
    if (handed.handover === 'recorded') {
      record.liveFrom = handed.liveFrom ?? null
      record.phase = 'recorded'
      replayInto(record, handed)
      record.meta = handed
      record.earlyLiveness = null
      if (isNew) sayItDidNotGo(record)
      return true
    }
    // Set on every adoption, null included, so a reused record keeps no earlier
    // epoch. For `resumed`, set after the replay.
    record.liveFrom = handed.handover === 'attached' ? (handed.liveFrom ?? null) : null
    replayInto(record, handed)
    if (handed.handover === 'resumed') {
      // Recorded so later re-folds (`refold` reads `liveFrom`) reapply the correction here.
      record.liveFrom = record.nextOrdinal
      // The replayed page ends with the session closing: reopen it before any live
      // event. `control` is the transcript here (`openWindow` sets both to one state).
      markReopened(record.control)
    }
    // No reopen correction for `attached`: its life never stopped. The page may begin after
    // the rows that set status or activity, so apply the host's `asHandedOver`.
    if (handed.handover === 'attached' && handed.asHandedOver !== undefined) {
      record.control.status = handed.asHandedOver.status
      const activity = activityOf(handed.asHandedOver.told)
      if (activity !== null) record.control.activity = activity
    }
    record.phase = 'open'
    adoptSession(record, handed)
    if (isNew) sayItDidNotGo(record)
    records.seed(record)
    // Folding the held events ended the life just adopted; look again for the current one.
    if (phaseOf(record) === 'recorded') void store.look(record.sessionId, 'again')
    return true
  }

  /**
   * Settles events held during a hand-over. With `mayLookAgain` false no look again is
   * made and a recorded record drops what is left, so a refusing host is not asked in a loop.
   */
  function settleHeld(record: SessionRecord, mayLookAgain = true): void {
    if (record.phase !== 'recorded') {
      const wasOpen = record.phase === 'open'
      foldHeldEvents(record)
      if (wasOpen && phaseOf(record) === 'recorded' && mayLookAgain) {
        void store.look(record.sessionId, 'again')
      }
      letGoIfLeft(record.sessionId)
      return
    }
    record.earlyLiveness = null
    delete record.earlyProviderBlock
    // With no epoch in the page, fold the ledger rows (`notHeldHere`) that continue it.
    if (record.liveFrom === null) {
      const held = record.earlyEvents
      record.earlyEvents = []
      for (const message of held) {
        if (message.notHeldHere === true && message.ordinal === record.nextOrdinal) {
          acceptEvent(record, message)
        } else if (message.ordinal >= record.nextOrdinal) record.earlyEvents.push(message)
      }
    }
    record.earlyEvents = mayLookAgain
      ? record.earlyEvents.filter((held) => held.ordinal >= record.nextOrdinal)
      : []
    if (record.earlyEvents.length > 0) void store.look(record.sessionId, 'again')
    letGoIfLeft(record.sessionId)
  }

  /**
   * Delete the record only when this is the last hand-over out for it; another in
   * flight adopts it or lets it go itself.
   */
  function letGoUnlessAnotherHandOver(record: SessionRecord, sessionId: string): void {
    if (record.handover === 1) sessions.delete(sessionId)
  }

  /**
   * Sessions `forget` was asked to drop while a hand-over or command was out. Retried
   * when that settles, unless `keep` or a pressed look clears them first.
   */
  const leftWhileBusy = new Map<string, { archivedOrDeleted: boolean }>()

  /** Conversations just made here and not shown yet ({@link SessionStore.keepUntilShown}). */
  const notShownYet = new Set<string>()

  /**
   * Why a conversation's last message did not go, for its next record: a record is let go when the
   * person leaves it, and its unsent words are not.
   */
  const refusals = new Map<
    string,
    {
      said: string
      as: LaunchRefusal | null
      detail: string | null
      of: Provider | null
    }
  >()

  function sayItDidNotGo(record: SessionRecord): void {
    const refusal = refusals.get(record.sessionId)
    if (refusal === undefined || record.meta === null) return
    record.error = refusal.said
    record.errorRefusedAs = refusal.as
    record.errorDetail = refusal.detail
  }

  function letGoIfLeft(sessionId: string): void {
    const left = leftWhileBusy.get(sessionId)
    if (left === undefined) return
    leftWhileBusy.delete(sessionId)
    store.forget(sessionId, left.archivedOrDeleted ? 'archived-or-deleted' : undefined)
  }

  /**
   * A ledger row for a recorded conversation this window does not run. The next row
   * of a page with no epoch is folded so the view follows the turn; any other new row
   * looks again. Held while a hand-over is out.
   */
  function followARowItDoesNotHold(record: SessionRecord, message: RuntimeEventMessage): void {
    if (record.handover > 0) {
      record.earlyEvents.push(message)
      return
    }
    if (record.meta === null) return
    // The host runs it without this window, so the record this window still runs is over: as
    // `release` does, draw it from its ledger and read it again.
    if (record.phase === 'open') {
      record.phase = 'recorded'
      void store.look(record.sessionId, 'again')
      return
    }
    if (record.phase !== 'recorded') return
    if (message.ordinal < record.nextOrdinal) return
    if (record.liveFrom === null && message.ordinal === record.nextOrdinal) {
      acceptEvent(record, message)
    } else void store.look(record.sessionId, 'again')
  }

  /** Failures are logged, not put in `launchError`: nobody pressed anything. */
  async function takeBackOpenSessions(): Promise<string[]> {
    const providerReadAt = providerBlocks.beginRead()
    const attached = await bridge.attachOpen().catch((cause: unknown) => {
      console.warn('could not ask the host which sessions it is running:', cause)
      return []
    })
    const taken: string[] = []
    for (const session of attached) {
      // Skip a session being handed to this window; its own hand-over adopts it.
      if ((sessions.get(session.sessionId)?.handover ?? 0) > 0) continue
      // Per session, so one failing to fold does not abandon the rest.
      try {
        if (adoptHandover(slot(session.sessionId), session, providerReadAt))
          taken.push(session.sessionId)
      } catch (cause) {
        console.warn(`could not take back session ${session.sessionId}:`, cause)
      }
    }
    return taken
  }

  /**
   * Sessions already asked about, and whether the host has answered, so a stream of events for an
   * unknown session costs one `attachOpen` for each of its lives, not one per event.
   */
  const askedAbout = new Map<string, 'waiting' | 'answered'>()

  /**
   * Sessions can start outside this store, so an event for one this window cannot
   * show asks the host what it runs.
   */
  function askAboutUnknown({ sessionId, event }: RuntimeEventMessage): void {
    // A hand-over in flight will adopt it. Not marked asked, so a later event can ask.
    if ((sessions.get(sessionId)?.handover ?? 0) > 0) return
    // An answer from before this life began could not hand it over, so its start asks again.
    const asked = askedAbout.get(sessionId)
    if (asked === 'waiting' || (asked === 'answered' && event.type !== 'launched')) return
    askedAbout.set(sessionId, 'waiting')
    void takeBackOpenSessions().finally(() => {
      if (askedAbout.has(sessionId)) askedAbout.set(sessionId, 'answered')
    })
  }

  /** A call, so TypeScript keeps no narrowed phase across a fold that moves it. */
  const phaseOf = (record: SessionRecord): SessionPhase => record.phase

  const unsubscribeEvents = bridge.onEvent((message) => {
    const record = sessions.get(message.sessionId)
    records.hearEvent(message)
    if (message.notHeldHere === true) {
      if (record !== undefined) followARowItDoesNotHold(record, message)
      return
    }
    // Events for an undescribed record, or one being handed over, are held: a
    // hand-over's replay clears the transcript, so they fold after it
    // (`foldHeldEvents` skips any already in the page).
    if (record?.meta && record.handover === 0 && record.phase !== 'recorded') {
      acceptEvent(record, message)
      // If this event ended the life, look again.
      if (phaseOf(record) === 'recorded') void store.look(message.sessionId, 'again')
    } else if (record?.meta && record.handover === 0) {
      // A recorded conversation receiving events: hold them and look again rather than
      // folding them into the recorded page.
      record.earlyEvents.push(message)
      void store.look(message.sessionId, 'again')
    } else {
      slot(message.sessionId).earlyEvents.push(message)
      if (!record?.meta) askAboutUnknown(message)
    }
  })

  const unsubscribeLiveness = bridge.onLiveness((message) => {
    providerBlocks.accept(message.sessionId, message.liveness)
    const record = slot(message.sessionId)
    const choice = approvalChoices.get(message.sessionId)
    if (choice && message.liveness.approval)
      choice.nativePending = message.liveness.approval.pendingApprovalMode
    acceptLiveness(record, message.liveness)
    if (message.serverReattached && record.phase === 'recorded')
      void store.look(message.sessionId, message.liveness.state === 'live' ? 'press' : 'again')
    if (choice && record.meta)
      record.meta = {
        ...record.meta,
        pendingApprovalMode:
          choice.requested === record.meta.approvalMode ? null : choice.requested,
      }
  })

  const {
    forSession,
    forSessionSaying,
    noteFailure,
    markSent,
    sendAnswer,
    noteAnswer,
    commandsOutFor,
    keepAnswersOnTheirWay,
    dispose: disposeCommands,
  } = createSessionCommands(sessions, letGoIfLeft)

  /**
   * Clears the launch error refs on each attempt. `into` (and `launchRefusal` for the
   * front door) is written only while this is still the gesture's current launch;
   * `refused` hears the failure either way. A `cancelled` answer or cancelled launch
   * reports nothing.
   */
  async function forLaunch<T>(
    into: Ref<string | null>,
    gesture: string,
    action: (launchKey: string) => Promise<T>,
    refused?: LaunchRefused,
  ): Promise<T | undefined> {
    const key = nextLaunchKey()
    inFlight.set(gesture, key)
    launchError.value = null
    resumeError.value = null
    placedError.value = null
    launchRefusal.value = null
    launchDetail.value = null
    try {
      return await action(key)
    } catch (cause) {
      const answered = cause instanceof AnsweredRefusal ? cause.reason : null
      if (answered === 'cancelled') return undefined
      if (!cancelled.has(key)) {
        const said = readableError(cause)
        const detail = cause instanceof AnsweredRefusal ? cause.detail : null
        if (gesture === NEW_LAUNCH && inFlight.get(gesture) === key) {
          launchRefusal.value = answered
          launchDetail.value = detail
        }
        if (inFlight.get(gesture) === key) into.value = said
        refused?.(said, answered, detail)
      }
      return undefined
    } finally {
      cancelled.delete(key)
      if (inFlight.get(gesture) === key) inFlight.delete(gesture)
    }
  }

  async function cancelGesture(gesture: string): Promise<boolean> {
    const key = inFlight.get(gesture)
    if (key === undefined) return false
    // Marked BEFORE the ask, not after: the host's abort reaches the adapter within this await,
    // so the rejection `forLaunch` is about to catch can land before this call returns.
    cancelled.add(key)
    try {
      const stopped = await bridge.cancelLaunch({ launchKey: key })
      // `false` means the launch was already over, maybe for a real reason: report its failure.
      if (!stopped) cancelled.delete(key)
      return stopped
    } catch (cause) {
      // The cancel was not delivered, so the launch's own failure is real.
      cancelled.delete(key)
      console.warn('could not stop this launch:', cause)
      return false
    }
  }

  const commands: SessionCommands = {
    bridge,
    sessions,
    approvalChoices,
    forSession,
    forSessionSaying,
    noteFailure,
    markSent,
    sendAnswer,
    noteAnswer,
  }
  const store: SessionStore = {
    providerBlocks,
    hearProviderStates(message) {
      providerBlocks.acceptMany(message.moved)
      records.hearMoved(message)
    },
    live: computed(() =>
      [...sessions.values()].filter(
        (record) => record.phase !== 'recorded' && record.meta !== null,
      ),
    ),

    get: (sessionId) => sessions.get(sessionId) ?? null,

    isLive: (sessionId) => {
      const record = sessions.get(sessionId)
      // Same test as `live`: a slot made for early events has no `meta`, and a
      // `recorded` record is not fed.
      return record !== undefined && record.phase !== 'recorded' && record.meta !== null
    },

    launchError,
    launchRefusal,
    launchDetail,
    resumeError,
    lookError,
    placedError,

    noteLaunchFailure(sentence) {
      launchError.value = sentence
    },

    noteSessionFailure(sessionId, sentence) {
      const record = sessions.get(sessionId)
      if (record) record.error = sentence
    },

    isLaunching: (sessionId) => inFlight.has(sessionId ?? NEW_LAUNCH),
    isPlacing: () => inFlight.has(PLACED_LAUNCH),

    async create(input, door = 'front-door', refused) {
      const providerReadAt = providerBlocks.beginRead()
      const created = await forLaunch(
        door === 'sheet' ? placedError : launchError,
        door === 'sheet' ? PLACED_LAUNCH : NEW_LAUNCH,
        async (launchKey) => {
          const answer = await bridge.createSession({ ...input, launchKey, answerARefusal: true })
          if ('refused' in answer) {
            const { reason, said, detail } = answer.refused
            throw new AnsweredRefusal(reason, said, detail ?? null)
          }
          return answer
        },
        refused,
      )
      if (!created) return null
      providerBlocks.acceptSession(created, providerReadAt)
      const record = slot(created.sessionId)
      adoptSession(record, created)
      records.seed(record)
      return created.sessionId
    },

    /**
     * History is folded through the record live events land in, keeping ordinals
     * continuous across the seam.
     */
    async resume(sessionId) {
      if (this.isLive(sessionId)) {
        // This return skips `forLaunch`, which clears the error on every other path.
        resumeError.value = null
        return sessionId
      }
      const record = slot(sessionId)
      const providerReadAt = providerBlocks.beginRead()
      void records.read()
      // Hold live events until the page is replayed: the new life's first events can
      // arrive before this round trip returns.
      record.handover += 1
      try {
        const resumed = await forLaunch(resumeError, sessionId, (launchKey) =>
          bridge.resume({ sessionId, launchKey }),
        )
        if (!resumed) {
          // Failed or cancelled: let go a record never adopted, so the list shows no half-session.
          if (record.meta === null) letGoUnlessAnotherHandOver(record, sessionId)
          return null
        }
        // The host may hand back a different conversation that replaced this one; it is
        // adopted under its own id.
        const opened = resumed.sessionId
        const into = opened === sessionId ? record : slot(opened)
        adoptHandover(into, resumed, providerReadAt)
        if (opened !== sessionId && record.meta === null)
          letGoUnlessAnotherHandOver(record, sessionId)
        // A record no longer in the map cannot be shown, so answer null.
        return sessions.get(opened) === into ? opened : null
      } finally {
        // In `finally`, so a throw in `adoptHandover` cannot leave events held forever.
        record.handover -= 1
        // Settle anything left held. Skipped for a record deleted above.
        if (record.handover === 0 && sessions.get(sessionId) === record) settleHeld(record)
      }
    },

    async look(sessionId, by = 'press') {
      if (by !== 'check-status' && this.isLive(sessionId)) {
        lookError.value = null
        return sessionId
      }
      const holding = slot(sessionId)
      // A life that begins while the conversation is on screen is this window's, as if it were
      // pressed now. One handed back is not while it runs, nor is one the person has just left.
      const claim =
        by === 'press' ||
        (by === 'again' && drawnWhileNothingRanIt(holding) && !leftWhileBusy.has(sessionId))
      const providerReadAt = providerBlocks.beginRead()
      // Hold events while the page is read, as `resume` does.
      holding.handover += 1
      lookError.value = null
      let looked = false
      try {
        const handed = await bridge.look({
          sessionId,
          claim,
          ...(by === 'check-status' ? { checkStatus: true } : {}),
        })
        const into = handed.sessionId === sessionId ? holding : slot(handed.sessionId)
        const refusal = refusals.get(sessionId)
        if (into !== holding && refusal !== undefined) {
          // Another conversation took its place, so the reason is that one's to show and to clear.
          refusals.delete(sessionId)
          refusals.set(into.sessionId, refusal)
        }
        adoptHandover(into, handed, providerReadAt)
        looked = true
        // As in `resume`.
        return sessions.get(handed.sessionId) === into ? handed.sessionId : null
      } catch (cause) {
        // As in `resume`: let go a record never adopted, unless another hand-over holds it.
        if (holding.meta === null) letGoUnlessAnotherHandOver(holding, sessionId)
        lookError.value = readableError(cause)
        return null
      } finally {
        holding.handover -= 1
        // A press that brings it back is about to show it, so an earlier leaving no longer lets it
        // go when this settles ({@link leftWhileBusy}).
        if (looked && by === 'press') leftWhileBusy.delete(sessionId)
        if (holding.handover === 0 && sessions.get(sessionId) === holding) {
          settleHeld(holding, looked && by === 'press')
        }
      }
    },

    forget(sessionId, left) {
      const record = sessions.get(sessionId)
      if (record === undefined) return
      // Its words are gone, or a later command had its own answer.
      if (left === 'nothing-unsent' || record.error !== refusals.get(sessionId)?.said)
        refusals.delete(sessionId)
      // Being handed over, a command for it still out, or not shown yet: let go once that settles.
      if (record.handover > 0 || commandsOutFor(record) > 0 || notShownYet.has(sessionId)) {
        const archivedOrDeleted = left === 'archived-or-deleted'
        // Leaving its page as well doesn't take back that it was archived or deleted.
        const already = leftWhileBusy.get(sessionId)?.archivedOrDeleted === true
        leftWhileBusy.set(sessionId, { archivedOrDeleted: archivedOrDeleted || already })
        return
      }
      if (record.phase !== 'recorded' && left !== 'archived-or-deleted') return
      sessions.delete(sessionId)
      // With the record gone, a later event for it must be able to ask again.
      askedAbout.delete(sessionId)
      void bridge.stopLooking({ sessionId }).catch((cause: unknown) => {
        console.warn(`could not tell the host this window stopped looking at ${sessionId}:`, cause)
      })
    },

    keepUntilShown(sessionId) {
      notShownYet.add(sessionId)
      return () => {
        notShownYet.delete(sessionId)
        letGoIfLeft(sessionId)
      }
    },

    connectionsMoved(provider) {
      for (const [sessionId, { of, as }] of refusals)
        if (of === provider && as !== 'sign-in') refusals.delete(sessionId)
    },

    keep(sessionId) {
      leftWhileBusy.delete(sessionId)
    },

    async startAndSend(sessionId, text, attachments, choice, onScreen) {
      // Events from the start and first turn can arrive before the answer; hold them as
      // `resume` does.
      const starting = slot(sessionId)
      const providerReadAt = providerBlocks.beginRead()
      // Any refusal shown beside the box belongs to the previous message.
      starting.error = null
      starting.errorRefusedAs = null
      starting.errorDetail = null
      refusals.delete(sessionId)
      const of = starting.meta?.provider ?? null
      starting.handover += 1
      try {
        // This send's own failure: `resumeError` is shared by every conversation's start.
        let failed = null as string | null
        const answer = await forLaunch(
          resumeError,
          sessionId,
          (launchKey) =>
            bridge.startAndSend({
              sessionId,
              text,
              ...(attachments.length === 0 ? {} : { attachments: overTheWire(attachments) }),
              ...(choice === undefined ? {} : { choice }),
              ...(onScreen === undefined ? {} : { onScreen }),
              launchKey,
            }),
          (said) => {
            failed = said
          },
        )
        if (answer === undefined) {
          // Shown on the conversation's own record, beside the composer that got the words back.
          if (failed !== null) refusals.set(sessionId, { said: failed, as: null, detail: null, of })
          sayItDidNotGo(starting)
          if (starting.meta === null) letGoUnlessAnotherHandOver(starting, sessionId)
          return null
        }
        const tookItsPlace = (handed: ResumedSession): string | null =>
          handed.sessionId === sessionId ? null : handed.sessionId
        // The words were sent: adopt the start as a reopen is adopted.
        if ('sent' in answer) {
          const went = tookItsPlace(answer.sent)
          adoptHandover(went === null ? starting : slot(went), answer.sent, providerReadAt)
          if (went !== null && starting.meta === null)
            letGoUnlessAnotherHandOver(starting, sessionId)
          return {
            sent: true,
            openHere: this.isLive(went ?? sessionId),
            ...(went === null ? {} : { tookItsPlace: went }),
          }
        }
        const refusal = answer.notSent
        // A Cancel is not a refusal, so show nothing.
        const said = refusal.launch === 'cancelled' ? null : refusal.said
        const detail = refusal.detail ?? null
        // Refused but running anyway: adopt it; if live here, show the refusal on it.
        if (refusal.running !== null) {
          const went = tookItsPlace(refusal.running)
          const running = went === null ? starting : slot(went)
          adoptHandover(running, refusal.running, providerReadAt)
          if (this.isLive(went ?? sessionId)) {
            if (said !== null)
              refusals.set(running.sessionId, { said, as: refusal.launch, detail, of })
            sayItDidNotGo(running)
            return {
              sent: false,
              refusal,
              openHere: true,
              ...(went === null ? {} : { tookItsPlace: went }),
            }
          }
        }
        // Nothing runs here: show the sentence on the record, or keep it for a later press.
        if (said !== null) refusals.set(sessionId, { said, as: refusal.launch, detail, of })
        sayItDidNotGo(starting)
        if (starting.meta === null) letGoUnlessAnotherHandOver(starting, sessionId)
        return { sent: false, refusal, openHere: false }
      } finally {
        starting.handover -= 1
        if (starting.handover === 0 && sessions.get(sessionId) === starting) settleHeld(starting)
      }
    },

    cancelLaunch: (sessionId) => cancelGesture(sessionId ?? NEW_LAUNCH),
    cancelPlaced: () => cancelGesture(PLACED_LAUNCH),

    attachOpen: takeBackOpenSessions,

    /**
     * Separate from `attachOpen`, which the host answers only with what this window already owns.
     */
    async claim(sessionId: string): Promise<boolean> {
      // Hold events until the answer is adopted, as `resume` does.
      const holding = slot(sessionId)
      const providerReadAt = providerBlocks.beginRead()
      holding.handover += 1
      try {
        const handed = await bridge.claim({ sessionId })
        return adoptHandover(slot(handed.sessionId), handed, providerReadAt)
      } catch (error) {
        // As in `resume`: let go a record never adopted, unless another hand-over holds it.
        if (holding.meta === null) letGoUnlessAnotherHandOver(holding, sessionId)
        throw error
      } finally {
        holding.handover -= 1
        if (holding.handover === 0 && sessions.get(sessionId) === holding) settleHeld(holding)
      }
    },

    /**
     * Once the host agrees, the record stays as `recorded` and is looked at again, so the view
     * stays put.
     */
    async release(sessionId) {
      const released = await bridge.release({ sessionId })
      // Keyed by the host's answer, not the id sent.
      const record = sessions.get(released.sessionId)
      if (record !== undefined) {
        record.phase = 'recorded'
        void store.look(released.sessionId, 'again')
      }
      // This window no longer holds it, so a later event may ask about it again.
      askedAbout.delete(released.sessionId)
      return released
    },

    ...createPersonReads(bridge),
    ...createTurnControls(commands),
    ...createSessionReads(commands),
    ...createSessionControls(commands),
    dispose() {
      records.dispose()
      approvalChoices.clear()
      providerBlocks.dispose()
      unsubscribeEvents()
      unsubscribeLiveness()
      disposeCommands()
      sessions.clear()
    },
  }
  void records.read()
  return store
}
