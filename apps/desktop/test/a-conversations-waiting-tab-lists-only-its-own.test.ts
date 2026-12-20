import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import {
  conversationAndHelpers,
  owedByList,
  owedHere,
  waitingCards,
} from '../src/renderer/src/lib/owed-here'
import type { AttentionRequest } from '../src/renderer/src/lib/attention'
import type { PersonsQueue } from '../src/renderer/src/lib/persons-queue'
import type { CastReading } from '../src/renderer/src/lib/working-together'

/**
 * A conversation's Waiting on you tab draws the main page's cards from that conversation and its
 * helpers only: every kind of card is kept or left out by the conversation it came from, and an
 * agent whose provider is still to be chosen, which belongs to no conversation, is left out. Its
 * count is the main page's, for the same conversations: what they owe, not the cards kept on screen.
 */

const ROWS = ['sess_here', 'sess_helper', 'sess_elsewhere']
const rowsIn = (tag: string, extra: (sessionId: string) => object = () => ({})) =>
  ROWS.map((sessionId) => ({ key: `${tag}-${sessionId}`, sessionId, ...extra(sessionId) }))

/** Every kind of card, from each conversation; with `kept`, one more of each kind kept here. */
function queue(kept = false): PersonsQueue {
  const questions = rowsIn('question')
  const todos = rowsIn('todo')
  const servers = rowsIn('server', (sessionId) => ({ requestId: `server-${sessionId}` }))
  const incidents = rowsIn('incident')
  const recoveries = rowsIn('recovery')
  const stopped = rowsIn('stopped')
  const more = <Row extends object>(rows: Row[], tag: string): Row[] =>
    kept ? [...rows, ...rows.map((row) => ({ ...row, key: `${tag}-kept` }))] : rows
  return {
    view: ref({ rows: questions }),
    cardRows: ref(more(questions, 'question')),
    workWaits: ref({
      todos: { rows: todos },
      incidents: { rows: incidents },
      recoveries: { rows: recoveries },
    }),
    todoCards: ref(more(todos, 'todo').map((row) => ({ row }))),
    asks: ref({ rows: rowsIn('ask', (sessionId) => ({ askId: `ask-${sessionId}` })) }),
    serverRequests: ref({ rows: servers }),
    serverRequestsSettled: ref(
      kept
        ? servers.map((row) => ({ row: { ...row, requestId: `server-${row.sessionId}-kept` } }))
        : [],
    ),
    workCards: ref({
      incidents: more(incidents, 'incident').map((entry) => ({ entry })),
      recoveries: more(recoveries, 'recovery').map((entry) => ({ entry })),
    }),
    stalled: ref({ rows: rowsIn('stalled') }),
    stopped: ref({ rows: stopped }),
    stoppedCards: ref(more(stopped, 'stopped').map((row) => ({ row }))),
  } as unknown as PersonsQueue
}

const drawn = (cards: ReturnType<typeof waitingCards>): number =>
  Object.values(cards).reduce((sum, list) => sum + list.length, 0)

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
    expect(drawn(everything)).toBe(9 * 3 + 1)
    expect(drawn(tab)).toBe(9 * 2)
    for (const list of Object.values(tab))
      for (const card of list) {
        expect(card.from).not.toBe('not-chosen')
        expect(card.key).not.toContain('elsewhere')
      }
  })

  it('counts none when nothing comes from the conversation', () => {
    expect(drawn(waitingCards(queue(), notChosen, live, new Set(['sess_quiet'])))).toBe(0)
    expect(owedHere(queue(), notChosen, live, new Set(['sess_quiet']))).toBe(0)
  })

  it('counts what the main page counts for its conversations, and no card kept on screen', () => {
    const persons = queue(true)
    const here = new Set(['sess_here', 'sess_helper'])
    // Premise: the kept cards are drawn on the tab, one of each kind from each conversation.
    expect(drawn(waitingCards(persons, notChosen, live, here))).toBe(9 * 2 + 6 * 2)
    expect(owedHere(persons, notChosen, live, here)).toBe(9 * 2)
    // Each conversation's tab counts its share of every pill the main page counts; together with
    // the agent whose provider is to be chosen, the tabs make up the page.
    const page = owedByList(persons, notChosen, live)
    const tabs = ROWS.map((one) => owedByList(persons, notChosen, live, new Set([one])))
    for (const list of ['questions', 'todo', 'approvals', 'work'] as const)
      expect(tabs.reduce((sum, tab) => sum + tab[list], list === 'approvals' ? 1 : 0)).toBe(
        page[list],
      )
  })

  it('names the conversation and the ones working on its open pieces, and no other it started', () => {
    const reading = {
      conversation: 'sess_here',
      read: {
        children: { rows: [{ conversation: 'sess_started' }] },
        workGivenOut: { rows: [{ to: 'sess_given' }] },
        underItsOpenWork: ['sess_on_its_piece'],
      },
    } as unknown as CastReading
    expect([...conversationAndHelpers(reading, 'sess_here')].sort()).toEqual([
      'sess_here',
      'sess_on_its_piece',
    ])
    // A reading about another conversation names none of its helpers here.
    expect([...conversationAndHelpers(reading, 'sess_other')]).toEqual(['sess_other'])
    expect([...conversationAndHelpers(null, 'sess_here')]).toEqual(['sess_here'])
  })
})
