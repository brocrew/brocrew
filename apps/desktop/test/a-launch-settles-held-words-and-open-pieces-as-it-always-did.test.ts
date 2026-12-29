import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { AN_ANSWER_HELD_THEN_LOST } from '../src/shared/human-answer-contracts'
import { idleConversation, scratchStore, storedConversation } from './helpers/scratch-host'

/**
 * What a launch writes into the ledgers for held words and open pieces, pinned as exact event
 * bodies off the real store: a held message the app stopped on, a held message a send had begun
 * handing over, the sender told its words were lost, a piece the launch names as restarted, and the
 * ones it leaves alone (a conversation still running, a continuation coming, a piece a person took
 * back, a service's waiting piece).
 */

const NOTHING_RUNNING: ReadonlySet<string> = new Set()
const AT = 1_700_000_000_000
const WAITING_WORDS = 'the app stopped while this message was still waiting to be sent'

describe('a launch settles held words and open pieces', () => {
  let store: SessionStore
  let close: () => void

  beforeEach(() => {
    ;({ store, close } = scratchStore('brobot2-launch-settles-'))
  })

  afterEach(() => close())

  const eventsOf = (id: string, type: string): TranscriptEvent[] =>
    store
      .events(id)
      .map((entry) => entry.event)
      .filter((event) => event.type === type)

  const held = (id: string, extra: Record<string, unknown> = {}): TranscriptEvent =>
    ({
      type: 'message_queued',
      messageId: id,
      kind: 'work',
      text: `words ${id}`,
      ...extra,
    }) as unknown as TranscriptEvent

  describe('held messages', () => {
    it('a message the app stopped on is abandoned, and says why', () => {
      idleConversation(store, 'sess_a', [held('m1')], AT)
      expect(store.settleStrandedMessages(AT + 100, NOTHING_RUNNING)).toBe(1)
      expect(eventsOf('sess_a', 'message_unqueued')).toEqual([
        {
          type: 'message_unqueued',
          messageId: 'm1',
          reason: 'abandoned',
          text: 'words m1',
          detail: WAITING_WORDS,
        },
      ])
    })

    it('a message whose send had begun is a handover, with no reason of its own', () => {
      idleConversation(store, 'sess_a', [held('m1', { sendInProgress: true })], AT)
      expect(store.settleStrandedMessages(AT + 100, NOTHING_RUNNING)).toBe(1)
      expect(eventsOf('sess_a', 'message_unqueued')).toEqual([
        { type: 'message_unqueued', messageId: 'm1', reason: 'handover', text: 'words m1' },
      ])
    })

    it('where what waits still goes, only a message whose send had begun is ended', () => {
      idleConversation(store, 'sess_a', [held('m1'), held('m2', { sendInProgress: true })], AT)
      const sent = { type: 'message_unqueued', messageId: 'm3', reason: 'sent', text: 'words m3' }
      idleConversation(store, 'sess_b', [held('m3'), sent as TranscriptEvent], AT)
      const waits: string[] = []
      const stillGoes = {
        goesAfterACrash: (sessionId: string) => sessionId === 'sess_a',
        aMessageWaitsIn: (sessionId: string) => void waits.push(sessionId),
      }
      const settled = store.settleStrandedMessages(
        AT + 100,
        NOTHING_RUNNING,
        undefined,
        undefined,
        stillGoes,
      )
      expect(settled).toBe(1)
      expect(waits).toEqual(['sess_a'])
      expect(eventsOf('sess_a', 'message_unqueued')).toEqual([
        { type: 'message_unqueued', messageId: 'm2', reason: 'handover', text: 'words m2' },
      ])
      expect(store.messagesWaitingIn('sess_a').map(({ messageId }) => messageId)).toEqual(['m1'])
    })

    it('a conversation that is running keeps what it holds', () => {
      idleConversation(store, 'sess_a', [held('m1')], AT)
      expect(store.settleStrandedMessages(AT + 100, new Set(['sess_a']))).toBe(0)
      expect(eventsOf('sess_a', 'message_unqueued')).toEqual([])
    })

    it('an agent’s message the app dropped is said to be lost in its sender’s ledger, once', () => {
      idleConversation(store, 'sess_sender', [], AT)
      idleConversation(
        store,
        'sess_target',
        [held('m1', { relayedFrom: 'sess_sender', says: 'note' })],
        AT,
      )
      expect(store.settleStrandedMessages(AT + 100, NOTHING_RUNNING)).toBe(1)
      expect(eventsOf('sess_sender', 'reply_undelivered')).toEqual([
        {
          type: 'reply_undelivered',
          message: 'm1',
          parent: 'sess_target',
          because: AN_ANSWER_HELD_THEN_LOST,
        },
      ])
      expect(store.settleStrandedMessages(AT + 200, NOTHING_RUNNING)).toBe(0)
      expect(eventsOf('sess_sender', 'reply_undelivered')).toHaveLength(1)
    })

    it('a sender that cannot be read still leaves the message ended', () => {
      idleConversation(
        store,
        'sess_target',
        [held('m1', { relayedFrom: 'sess_sender', answeredQuestion: null })],
        AT,
      )
      store.settleStrandedMessages(AT + 100, NOTHING_RUNNING)
      expect(eventsOf('sess_target', 'message_unqueued')).toHaveLength(1)
    })

    it('a sender whose conversation is running is not told', () => {
      idleConversation(store, 'sess_sender', [], AT)
      idleConversation(
        store,
        'sess_target',
        [held('m1', { relayedFrom: 'sess_sender', says: 'note' })],
        AT,
      )
      expect(store.settleStrandedMessages(AT + 100, new Set(['sess_sender']))).toBe(1)
      expect(eventsOf('sess_sender', 'reply_undelivered')).toEqual([])
    })
  })

  describe('open pieces', () => {
    let clock: number
    beforeEach(() => {
      clock = AT
    })
    const make = (id: string, parent?: string): string => {
      storedConversation(store, id, {
        profileId: 'p',
        ...(parent === undefined ? {} : { parentSessionId: parent }),
      })
      return id
    }
    const piece = (pm: string, worker: string, id: string): void => {
      const root = store.rootOf(pm)
      if (root === null) throw new Error(`${pm} owns no root`)
      const number = store.numberUnder(root.piece)
      const label = `${root.label}.${String(number)}`
      store.recordGive(
        {
          piece: id,
          parent: root.piece,
          number,
          owner: worker,
          givenBy: pm,
          title: label,
          brief: label,
          folder: null,
          inputs: [],
        },
        store.nextOrdinal(worker),
        {
          type: 'work_given',
          piece: id,
          label,
          parent: root.piece,
          givenBy: pm,
          title: label,
          brief: label,
        },
        clock++,
      )
    }
    const restarted = (id: string): unknown[] => eventsOf(id, 'work_restarted')

    it('every open piece of a stopped conversation is named in one restart row, once', () => {
      const pm = make('sess_pm')
      const worker = make('sess_worker', pm)
      piece(pm, worker, 'work_1')
      piece(pm, worker, 'work_2')
      expect(store.settleRestartedWork(AT + 100, NOTHING_RUNNING)).toBe(1)
      expect(restarted(worker)).toEqual([{ type: 'work_restarted', pieces: ['work_1', 'work_2'] }])
      expect(store.settleRestartedWork(AT + 200, NOTHING_RUNNING)).toBe(0)
      expect(restarted(worker)).toHaveLength(1)
    })

    it('a conversation that is running is left alone', () => {
      const pm = make('sess_pm')
      const worker = make('sess_worker', pm)
      piece(pm, worker, 'work_1')
      expect(store.settleRestartedWork(AT + 100, new Set([worker]))).toBe(0)
      expect(restarted(worker)).toEqual([])
    })

    it('a conversation whose cut turn is being continued is left alone, and named once the continuation is gone', () => {
      const pm = make('sess_pm')
      const worker = make('sess_worker', pm)
      piece(pm, worker, 'work_1')
      expect(
        store.settleRestartedWork(
          AT + 100,
          NOTHING_RUNNING,
          undefined,
          undefined,
          undefined,
          new Set([worker]),
        ),
      ).toBe(0)
      expect(restarted(worker)).toEqual([])
      expect(store.settleRestartedWork(AT + 200, NOTHING_RUNNING)).toBe(1)
      expect(restarted(worker)).toEqual([{ type: 'work_restarted', pieces: ['work_1'] }])
    })

    it('a piece a person took back is not named', () => {
      const pm = make('sess_pm')
      const worker = make('sess_worker', pm)
      piece(pm, worker, 'work_1')
      piece(pm, worker, 'work_2')
      store.append(
        worker,
        store.nextOrdinal(worker),
        { type: 'work_taken_back', piece: 'work_1', by: null } as unknown as TranscriptEvent,
        clock++,
      )
      expect(store.settleRestartedWork(AT + 100, NOTHING_RUNNING)).toBe(1)
      expect(restarted(worker)).toEqual([{ type: 'work_restarted', pieces: ['work_2'] }])
    })

    it('a conversation with nothing open writes nothing', () => {
      const pm = make('sess_pm')
      make('sess_worker', pm)
      expect(store.settleRestartedWork(AT + 100, NOTHING_RUNNING)).toBe(0)
    })
  })
})
