import { MOVE_WORDS } from '../../../shared/move-request'
import { type WordsKeptForItsStart } from '../../../shared/runtime-ipc'
import { hasSomethingToSend } from '../../../shared/something-to-send'
import { markRequestFailed } from './transcript'
import { readableError } from './session-record'
import { overTheWire } from './session-store-wire'
import type { SessionCommands } from './session-store-commands'
import type { SessionStore } from './session-store-contract'

function cardOrdinalField(cardOrdinal: number | undefined): { cardOrdinal?: number } {
  return cardOrdinal === undefined ? {} : { cardOrdinal }
}

/** Sending into a conversation and answering what it asks. */
export function createTurnControls(
  commands: Pick<
    SessionCommands,
    'bridge' | 'forSession' | 'markSent' | 'noteAnswer' | 'noteFailure' | 'sendAnswer' | 'sessions'
  >,
): Pick<
  SessionStore,
  | 'send'
  | 'queueMessage'
  | 'cancelQueuedMessage'
  | 'takeBackAndStop'
  | 'respondPermission'
  | 'decideMoveRequest'
  | 'respondUserInput'
  | 'answerAction'
  | 'interrupt'
  | 'stopBackgroundWork'
> {
  const { bridge, forSession, markSent, noteAnswer, noteFailure, sendAnswer, sessions } = commands
  return {
    async send(sessionId, text, intent = 'now', attachments = [], onScreen, passedOnBy) {
      // Nothing to send is not a refusal: callers read `false` as a refused send and put the words
      // back.
      if (!hasSomethingToSend(text, attachments.length)) return true
      const { ok } = await forSession(sessionId, async (record) => {
        const input = {
          sessionId,
          text,
          ...(attachments.length > 0 ? { attachments: overTheWire(attachments) } : {}),
          ...(onScreen === undefined ? {} : { onScreen }),
          ...(passedOnBy === undefined ? {} : { passedOnBy }),
        }
        // Words the host kept for the conversation's next start count as sent; the draft clears.
        const keptOrSent = (answer: WordsKeptForItsStart | void): void => {
          if (answer) record.error = answer.kept.why
        }
        // Interrupt and queue are the person's choice, so they are honoured whatever the status.
        if (intent === 'interrupt') return keptOrSent(await bridge.sendInterrupting(input))
        if (intent === 'queue') {
          await bridge.queueMessage(input)
          return
        }
        // The status may have changed since the composer saw it idle. Read `control`: the
        // transcript may be paged back. A non-idle session queues, so running work is not thrown
        // away.
        if (record.control.status !== 'idle') {
          await bridge.queueMessage(input)
          return
        }
        keptOrSent(await bridge.send(input))
      })
      return ok
    },

    async queueMessage(sessionId, text) {
      if (text.trim() === '') return true
      const { ok } = await forSession(sessionId, () => bridge.queueMessage({ sessionId, text }))
      return ok
    },

    async cancelQueuedMessage(sessionId, messageId) {
      await forSession(sessionId, () => bridge.cancelQueuedMessage({ sessionId, messageId }))
    },

    async takeBackAndStop(sessionId, messageId) {
      await forSession(sessionId, () => bridge.takeBackAndStop({ sessionId, messageId }))
    },

    async respondPermission(sessionId, requestId, decision, cardOrdinal) {
      return sendAnswer(
        sessionId,
        requestId,
        () =>
          bridge.respondPermission({
            sessionId,
            requestId,
            decision,
            ...cardOrdinalField(cardOrdinal),
          }),
        undefined,
        cardOrdinal,
      )
    },

    async decideMoveRequest(sessionId, requestId, decision) {
      markSent(sessionId, requestId)
      try {
        const ack = await bridge.decideMoveRequest({ sessionId, requestId, decision })
        noteAnswer(
          sessionId,
          requestId,
          true,
          ack.outcome === 'refused'
            ? { outcome: 'refused', reason: ack.reason, stillOpen: true }
            : { outcome: 'taken' },
        )
        return ack
      } catch (cause) {
        const reason = readableError(cause) || MOVE_WORDS.notRecorded
        noteAnswer(sessionId, requestId, true, { outcome: 'refused', reason, stillOpen: true })
        return { outcome: 'refused', reason }
      }
    },

    async respondUserInput(sessionId, requestId, response, cardOrdinal, onTaken) {
      return sendAnswer(
        sessionId,
        requestId,
        () =>
          bridge.respondUserInput({
            sessionId,
            requestId,
            response,
            ...cardOrdinalField(cardOrdinal),
          }),
        onTaken,
        cardOrdinal,
      )
    },

    async answerAction(sessionId, requestId, done, note) {
      const ack = await bridge.answerAction({
        sessionId,
        request: requestId,
        done,
        ...(note === '' ? {} : { note }),
      })
      const record = sessions.get(sessionId)
      if (ack.outcome === 'refused' && !ack.stillOpen && record) {
        markRequestFailed(record.transcript, requestId, ack.reason)
        if (record.control !== record.transcript)
          markRequestFailed(record.control, requestId, ack.reason)
      }
      return ack
    },

    async interrupt(sessionId) {
      await forSession(sessionId, () => bridge.interrupt({ sessionId }))
    },

    async stopBackgroundWork(sessionId, id) {
      const record = sessions.get(sessionId)
      if (!record) return false
      // Not `forSession`: stopping background work leaves the conversation as it was, so it must
      // not raise `busy`. Failures still reach the error line.
      record.error = null
      try {
        return await bridge.stopBackgroundWork({ sessionId, id })
      } catch (cause) {
        noteFailure(record, cause)
        return false
      }
    },
  }
}
