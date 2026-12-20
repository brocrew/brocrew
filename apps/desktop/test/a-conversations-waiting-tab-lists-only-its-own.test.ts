import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { cardsInAll, conversationAndHelpers, waitingCards } from '../src/renderer/src/lib/owed-here'
import type { AttentionRequest } from '../src/renderer/src/lib/attention'
import type { PersonsQueue } from '../src/renderer/src/lib/persons-queue'
import type { CastReading } from '../src/renderer/src/lib/working-together'

/**
 * A conversation's Waiting on you tab draws the main page's cards from that conversation and its
 * helpers only: every kind of card is kept or left out by the conversation it came from, and an
 * agent whose provider is still to be chosen, which belongs to no conversation, is left out.
 */

const ROWS = ['sess_here', 'sess_helper', 'sess_elsewhere']
const rowsIn = (tag: string, extra: (sessionId: string) => object = () => ({})) =>
  ROWS.map((sessionId) => ({ key: `${tag}-${sessionId}`, sessionId, ...extra(sessionId) }))

function queue(): PersonsQueue {
  const questions = rowsIn('question')
  return {
    view: ref({ rows: questions }),
    cardRows: ref(questions),
    todoCards: ref(rowsIn('todo').map((row) => ({ row }))),
    asks: ref({ rows: rowsIn('ask', (sessionId) => ({ askId: `ask-${sessionId}` })) }),
    serverRequests: ref({
      rows: rowsIn('server', (sessionId) => ({ requestId: `server-${sessionId}` })),
    }),
    serverRequestsSettled: ref([]),
    workCards: ref({
      incidents: rowsIn('incident').map((entry) => ({ entry })),
      recoveries: rowsIn('recovery').map((entry) => ({ entry })),
    }),
    stalled: ref({ rows: rowsIn('stalled') }),
    stoppedCards: ref(rowsIn('stopped').map((row) => ({ row }))),
  } as unknown as PersonsQueue
}

const live = ROWS.map(
  (sessionId) =>
    ({ key: `live-${sessionId}`, sessionId, kind: 'permission', at: 1 }) as AttentionRequest,
)

const notChosen = {
  use: [{ slug: 'ada', runsOn: { from: 'its-conversations-differ', startedOn: [] } }],
} as never

describe('a conversation’s Waiting on you tab', () => {
  it('keeps only the cards from the conversation and its helpers', () => {
    const everything = waitingCards(queue(), notChosen, live)
    const tab = waitingCards(queue(), notChosen, live, new Set(['sess_here', 'sess_helper']))
    // Premise: the whole page draws every card, from all three conversations, and the agent.
    expect(cardsInAll(everything)).toBe(9 * 3 + 1)
    expect(cardsInAll(tab)).toBe(9 * 2)
    for (const list of Object.values(tab))
      for (const card of list) {
        expect(card.from).not.toBe('not-chosen')
        expect(card.key).not.toContain('elsewhere')
      }
  })

  it('counts none when nothing comes from the conversation', () => {
    expect(cardsInAll(waitingCards(queue(), notChosen, live, new Set(['sess_quiet'])))).toBe(0)
  })

  it('names the conversation, the ones it started and the ones it gave work to', () => {
    const reading = {
      conversation: 'sess_here',
      read: {
        children: { rows: [{ conversation: 'sess_started' }] },
        workGivenOut: { rows: [{ to: 'sess_given' }] },
      },
    } as unknown as CastReading
    expect([...conversationAndHelpers(reading, 'sess_here')].sort()).toEqual([
      'sess_given',
      'sess_here',
      'sess_started',
    ])
    // A reading about another conversation names none of its helpers here.
    expect([...conversationAndHelpers(reading, 'sess_other')]).toEqual(['sess_other'])
    expect([...conversationAndHelpers(null, 'sess_here')]).toEqual(['sess_here'])
  })
})
