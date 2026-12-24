import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { ProviderAnswerAck } from '../../../shared/runtime-ipc'
import type { createLiveSessionRecords } from './live-session-records'
import { cardOrdinalIn, readableError, requestDraft, type SessionRecord } from './session-record'
import { ANSWER_NEVER_LEFT_THIS_WINDOW, A_COMMAND_IS_WAITED_ON_MS } from './session-store-wire'
import { markAnswerRefused, markRequestFailed } from './transcript'
import { questionSent } from './transcript-parts/messages'
/** What the store's command groups share from the store: the bridge, the records and the command runners. */
export interface SessionCommands {
  readonly bridge: ClientSessionApi
  readonly sessions: ReturnType<typeof createLiveSessionRecords>['sessions']
  readonly approvalChoices: Map<
    string,
    {
      requested: 'ask' | 'auto'
      nativePending: 'ask' | 'auto' | null
    }
  >
  forSession<T>(
    sessionId: string,
    action: (record: SessionRecord) => Promise<T>,
  ): Promise<{ ok: boolean; value?: T }>
  forSessionSaying<T>(
    sessionId: string,
    action: (record: SessionRecord) => Promise<T>,
  ): Promise<{ value?: T; refused: unknown }>
  noteFailure(record: SessionRecord, cause: unknown): void
  markSent(sessionId: string, requestId: string, cardOrdinal?: number): void
  sendAnswer(
    sessionId: string,
    requestId: string,
    ask: () => Promise<ProviderAnswerAck>,
    onTaken?: () => void,
    cardOrdinal?: number,
  ): Promise<string | null>
  noteAnswer(
    sessionId: string,
    requestId: string,
    ok: boolean,
    ack: ProviderAnswerAck | undefined,
    cardOrdinal?: number,
  ): void
}

function whatAnAnswerAckSays(ack: ProviderAnswerAck): string | null {
  if (ack.outcome === 'refused') return ack.reason
  if (ack.outcome === 'taken') return ack.reason ?? null
  return null
}

/**
 * The commands the store runs for one conversation: each keeps the record's busy state and its own
 * bound, and the answers a person gives are marked sent, answered or refused on the card they belong to.
 */
export function createSessionCommands(
  sessions: SessionCommands['sessions'],
  letGoIfLeft: (sessionId: string) => void,
): Pick<
  SessionCommands,
  'forSession' | 'forSessionSaying' | 'noteFailure' | 'markSent' | 'sendAnswer' | 'noteAnswer'
> & {
  /** After a page is read, re-mark answers still awaiting a reply on questions it shows open. */
  keepAnswersOnTheirWay(record: SessionRecord): void
  commandsOutFor(record: SessionRecord): number
  dispose(): void
} {
  /**
   * A count, not a flag: two commands for one record can be out at once (a second Stop), so
   * busy drops only when the last settles or its bound passes.
   */
  const commandsInFlight = new WeakMap<SessionRecord, number>()

  /** Tracked so dispose can clear them. */
  const bounds = new Set<ReturnType<typeof setTimeout>>()

  /** Held until the reply itself, which can outlast the command's bound and the record. */
  const answersOut = new Map<string, Set<string>>()

  function keepAnswersOnTheirWay(record: SessionRecord): void {
    for (const requestId of answersOut.get(record.sessionId) ?? []) {
      const asked = questionSent(record.transcript, requestId)
      if (asked === null || asked.answered !== undefined || asked.closed !== undefined) continue
      const draft = requestDraft(record, requestId)
      draft.sent = true
      draft.answered = true
    }
  }

  /**
   * Run a command that belongs to a session, reporting on that session's own row.
   *
   * The outcome is reported separately from the value, because several of these return nothing:
   * `undefined` from a void command that worked and `undefined` from one that threw are the same
   * value, and acting on the difference — as `close` does — needs to know which it was.
   */
  async function forSession<T>(
    sessionId: string,
    action: (record: SessionRecord) => Promise<T>,
  ): Promise<{ ok: boolean; value?: T }> {
    const record = sessions.get(sessionId)
    if (!record) return { ok: false }
    commandsInFlight.set(record, (commandsInFlight.get(record) ?? 0) + 1)
    record.busy = true
    record.error = null
    record.errorRefusedAs = null
    record.errorDetail = null
    // Counted down once: by the bound, which marks the record unanswered until the late answer,
    // or by the answer.
    let counted = true
    const countDown = (): void => {
      if (!counted) return
      counted = false
      const stillOut = (commandsInFlight.get(record) ?? 1) - 1
      commandsInFlight.set(record, stillOut)
      record.busy = stillOut > 0
    }
    const bound = setTimeout(() => {
      bounds.delete(bound)
      countDown()
      record.unanswered += 1
    }, A_COMMAND_IS_WAITED_ON_MS)
    bounds.add(bound)
    try {
      return { ok: true, value: await action(record) }
    } catch (cause) {
      noteFailure(record, cause)
      return { ok: false }
    } finally {
      clearTimeout(bound)
      bounds.delete(bound)
      if (counted) countDown()
      else record.unanswered -= 1
      letGoIfLeft(sessionId)
    }
  }

  /** {@link forSession}, also answering this call's own refusal, which the record's error cannot. */
  async function forSessionSaying<T>(
    sessionId: string,
    action: (record: SessionRecord) => Promise<T>,
  ): Promise<{ value?: T; refused: unknown }> {
    let refused: unknown = null
    const { value } = await forSession(sessionId, async (record) => {
      try {
        return await action(record)
      } catch (cause) {
        refused = cause
        throw cause
      }
    })
    return { value, refused }
  }

  /** Shared with stopBackgroundWork, which reports a failure without raising busy. */
  function noteFailure(record: SessionRecord, cause: unknown): void {
    record.error = readableError(cause)
    record.errorRefusedAs = null
    record.errorDetail = null
  }

  /**
   * The guard lives on the record, not the card, so a remounted card stays sent. Set before
   * any await so a second click sees it.
   */
  function markSent(sessionId: string, requestId: string, cardOrdinal?: number): void {
    const record = sessions.get(sessionId)
    if (
      !record ||
      (cardOrdinal !== undefined && cardOrdinalIn(record.control, requestId) !== cardOrdinal)
    )
      return
    const draft = requestDraft(record, requestId)
    draft.sent = true
    // `sent` is the in-flight guard; `answered` says this window acted, and comes off only when
    // noteAnswer leaves the card open.
    draft.answered = true
  }

  /**
   * Send one answer to a request and return the words to show for it, or `null` when there are none.
   *
   * With no record of the conversation in this window the host is still asked (`forSession` would
   * answer `!ok` without asking): the asker may be stopped, or running for nobody. The words go back
   * to the caller. With a record, the card is marked sent before anything is awaited, and the
   * answer or its failure is noted on it.
   */
  async function sendAnswer(
    sessionId: string,
    requestId: string,
    ask: () => Promise<ProviderAnswerAck>,
    onTaken?: () => void,
    cardOrdinal?: number,
  ): Promise<string | null> {
    const out = answersOut.get(sessionId) ?? new Set<string>()
    answersOut.set(sessionId, out.add(requestId))
    // It stops being out however the call ends, even one that throws at once.
    const replied = (): void => {
      out.delete(requestId)
      if (out.size === 0) answersOut.delete(sessionId)
    }
    const reply = (): Promise<ProviderAnswerAck> => {
      let asked: Promise<ProviderAnswerAck>
      try {
        asked = Promise.resolve(ask())
      } catch (cause) {
        asked = Promise.reject(cause)
      }
      void asked.then(replied, replied)
      return asked
    }
    if (!sessions.has(sessionId)) {
      // The conversation may be opened before the reply: the card it then shows is told too.
      try {
        const ack = await reply()
        noteAnswer(sessionId, requestId, true, ack, cardOrdinal)
        if (ack.outcome === 'taken') onTaken?.()
        return whatAnAnswerAckSays(ack)
      } catch {
        noteAnswer(sessionId, requestId, false, undefined, cardOrdinal)
        return ANSWER_NEVER_LEFT_THIS_WINDOW
      }
    }
    markSent(sessionId, requestId, cardOrdinal)
    const { ok, value } = await forSession(sessionId, reply)
    noteAnswer(sessionId, requestId, ok, value, cardOrdinal)
    if (!ok) return ANSWER_NEVER_LEFT_THIS_WINDOW
    if (value?.outcome === 'taken') onTaken?.()
    return value === undefined ? null : whatAnAnswerAckSays(value)
  }

  /**
   * Settle the card only when the request is gone. A refusal the host says is still open, or no
   * answer from the host (!ok), leaves it answerable: a live card on a gone request costs one
   * more press, while a settled card on a waiting one freezes the agent unseen.
   */
  function noteAnswer(
    sessionId: string,
    requestId: string,
    ok: boolean,
    // `unacknowledged` changes nothing, so the card stays marked sent.
    ack: ProviderAnswerAck | undefined,
    cardOrdinal?: number,
  ): void {
    const record = sessions.get(sessionId)
    if (
      !record ||
      (cardOrdinal !== undefined && cardOrdinalIn(record.control, requestId) !== cardOrdinal)
    )
      return
    const readingShowsTheCard =
      cardOrdinal === undefined || cardOrdinalIn(record.transcript, requestId) === cardOrdinal
    // A taken answer with a reason is settled with the host's sentence.
    if (ok && ack?.outcome === 'taken' && ack.reason !== undefined) {
      if (readingShowsTheCard) markRequestFailed(record.transcript, requestId, ack.reason)
      if (record.control !== record.transcript)
        markRequestFailed(record.control, requestId, ack.reason)
      return
    }
    if (ok && ack?.outcome !== 'refused') return
    const message = ack?.outcome === 'refused' ? ack.reason : ANSWER_NEVER_LEFT_THIS_WINDOW
    const mark =
      !ok || (ack?.outcome === 'refused' && ack.stillOpen) ? markAnswerRefused : markRequestFailed
    // Both projections. They are the same object for every ordinary moment, and when they are not,
    // a refusal marked only on the one being read would leave the composer frozen on a request the
    // control state still believes is open.
    if (readingShowsTheCard) mark(record.transcript, requestId, message)
    if (record.control !== record.transcript) mark(record.control, requestId, message)
    // Nothing is in flight now; clearing the guard lets a card left open be answered again.
    requestDraft(record, requestId).sent = false
    // A card left open was not acted on; one that closed keeps answered.
    if (mark === markAnswerRefused) requestDraft(record, requestId).answered = false
  }

  return {
    forSession,
    forSessionSaying,
    noteFailure,
    markSent,
    sendAnswer,
    noteAnswer,
    keepAnswersOnTheirWay,
    commandsOutFor: (record) => commandsInFlight.get(record) ?? 0,
    dispose() {
      for (const bound of bounds) clearTimeout(bound)
      bounds.clear()
    },
  }
}
