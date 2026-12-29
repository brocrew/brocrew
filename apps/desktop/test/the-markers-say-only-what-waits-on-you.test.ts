import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { theWorkListsPieces } from '../src/main/runtime/waiting-count'
import { owedByList, owedInConversation } from '../src/renderer/src/lib/owed-here'
import { createPersonsQueue, type PersonsQueue } from '../src/renderer/src/lib/persons-queue'
import type { StalledWork } from '../src/shared/stalled-work'
import type { StoppedWorkForAPerson } from '../src/shared/stopped-work'
import type { WorkIncident } from '../src/shared/work-incidents'

const walk = (...pieces: string[]) => ({ rows: pieces.map((piece) => ({ piece })), rowsUnread: 0 })

describe('every marker says only what waits on the person', () => {
  it('counts each piece the work list draws once, beside its incidents', () => {
    expect(theWorkListsPieces(walk('a'), walk('a', 'b'), walk('b', 'c'))).toEqual({
      undriven: [{ piece: 'b' }, { piece: 'c' }],
      unread: 0,
    })
  })

  it('counts on a conversation its own cards nothing routed and what Waiting on you lists from it', () => {
    const rows = (...ids: string[]) => ({ rows: ids.map((sessionId) => ({ sessionId })) })
    const persons = {
      view: ref(rows('here', 'elsewhere')),
      todoCards: ref([{ row: { sessionId: 'here' }, listed: true, pending: false, taken: false }]),
      asks: ref(rows('here', 'elsewhere')),
      serverRequests: ref(null),
    } as unknown as PersonsQueue
    // A routed card another agent answers is in neither number.
    expect(owedInConversation(persons, 'here', 1)).toBe(4)
    expect(owedInConversation(persons, 'quiet', 0)).toBe(0)
  })

  it('no longer counts on a conversation what the person has just answered here', () => {
    const waiting = { sessionId: 'here', noAnswerHere: null, question: null }
    const todo = { row: { sessionId: 'here' }, listed: true, pending: false, taken: false }
    const owed = (row: object, card: object): number =>
      owedInConversation(
        {
          view: ref({ rows: [{ ...waiting, ...row }] }),
          todoCards: ref([{ ...todo, ...card }]),
          asks: ref(null),
          serverRequests: ref(null),
        } as unknown as PersonsQueue,
        'here',
        0,
      )
    expect(owed({}, {})).toBe(2)
    for (const answered of [
      { noAnswerHere: 'answer-sent' },
      { noAnswerHere: 'no-longer-waiting' },
      { question: { sent: true } },
    ])
      expect(owed(answered, {}), JSON.stringify(answered)).toBe(1)
    // One the host sent back waits again.
    expect(owed({ question: { sent: false } }, {})).toBe(2)
    for (const answered of [{ pending: true }, { taken: true }, { listed: false }])
      expect(owed({}, answered), JSON.stringify(answered)).toBe(1)
  })

  it('counts a piece once on the work pill when more than one read lists it', () => {
    const persons = createPersonsQueue()
    const read = <Row>(rows: Row[]) => ({
      rows,
      walk: 'every-conversation-that-was-given-work' as const,
      ledgers: 1,
      rowsUnread: 0,
    })
    const looked = <Row>(rows: Row[]) => ({ walked: read(rows), lastLookAnswered: true })
    const asked = { ...read([]), walk: 'every-conversation-that-routed' as const }
    const piece = (id: string) => ({
      piece: id,
      label: id,
      title: null,
      holder: 'sess_h',
      holderName: 'Holder',
      owner: 'sess_h',
      ownerName: 'Holder',
      giver: 'sess_g',
      giverName: 'Giver',
      because: 'turn_interrupted',
      askedToStop: null,
    })
    persons.supply(
      asked,
      asked,
      {
        held: new Set(),
        answerable: new Map(),
        answeredFromHere: new Set(),
        now: 10,
        lastLookAnswered: { questions: true, decisions: true },
      },
      { travel() {}, settle() {}, takeOver() {}, open() {} },
      undefined,
      looked([
        { ...piece('stopped-by-the-person'), stalledAt: 1 },
        { ...piece('untold'), stalledAt: 1 },
      ] as unknown as StalledWork[]),
      undefined,
      undefined,
      looked([
        { ...piece('stopped-by-the-person'), at: 2 },
        { ...piece('told'), at: 2 },
      ] as unknown as StoppedWorkForAPerson[]),
      {
        incidents: [
          {
            ...piece('stopped-by-the-person'),
            kind: 'stopped',
            since: 3,
          } as unknown as WorkIncident,
        ],
        lastLookAnswered: true,
      },
    )
    expect(owedByList(persons, null).work).toBe(3)
  })
})
