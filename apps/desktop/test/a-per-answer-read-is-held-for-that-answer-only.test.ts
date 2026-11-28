import { describe, expect, it } from 'vitest'
import { PerAnswerReads } from '../src/main/runtime/host-split/per-answer-reads'

/** Each per-answer read reads a conversation once in an answer, and reads it again in the next. */
describe('a per-answer read is held for that answer only', () => {
  const read: string[] = []
  const noted = <T>(what: string, value: T): T => {
    read.push(what)
    return value
  }
  const store = {
    rootOf: (id: string) => noted(`root ${id}`, null),
    recordedOne: (id: string) => noted(`folder ${id}`, { cwd: `/work/${id}` }),
    piecesOwnedBy: (id: string) => noted(`pieces ${id}`, []),
    questionsRaisedIn: (id: string) => noted(`questions ${id}`, new Map()),
    routedRequestsOf: (id: string) => noted(`routings ${id}`, []),
  }
  const routing = {
    active: true,
    raised: (id: string) => noted(`raised ${id}`, new Map()),
    given: (id: string) => noted(`given ${id}`, []),
    openWork: (id: string) => noted(`projected work ${id}`, id === 'a' ? [] : undefined),
  }
  const host = {
    windowRoutingReads: () => routing,
    theIdsItStandsFor: (id: string) => [id],
    askersWhoRoutedTo: (id: string) => noted(`askers ${id}`, [id]),
    profileOf: () => () => null,
    whatToCallTheConversation: (id: string) => noted(`calling ${id}`, `Called ${id}`),
  }
  const reads = new PerAnswerReads(() => ({ store }) as never, host as never)
  const anAnswer = () => [
    reads.onePieceReadPerAnswer(),
    reads.oneQuestionReadPerAnswer(),
    reads.oneStateLedgerReadPerAnswer(),
    reads.oneStateWorkOutReadPerAnswer(),
    reads.oneOwedReadPerAnswer((id) =>
      noted(`owed ledger ${id}`, { routings: [], raised: new Map() }),
    ),
    reads.oneWorkReadPerAnswer(),
    reads.oneNamingPerAnswer(),
    reads.oneCallingPerAnswer(),
  ]
  const eachRead = (id: string) => [
    `pieces ${id}`,
    `questions ${id}`,
    `routings ${id}`,
    `raised ${id}`,
    `given ${id}`,
    `askers ${id}`,
    `owed ledger ${id}`,
    `projected work ${id}`,
    ...(id === 'a' ? [] : [`root ${id}`, `pieces ${id}`]),
    `folder ${id}`,
    `calling ${id}`,
  ]

  it('reads a conversation once in one answer, and again in a new answer', () => {
    const first = anAnswer()
    const asked = (id: string) => first.map((one) => one(id))
    const once = asked('a')
    // The same conversation asked again in the same answer is not read again.
    expect(asked('a')).toEqual(once)
    asked('a').forEach((answer, index) => expect(answer).toBe(once[index]))
    asked('b')
    expect(read).toEqual([...eachRead('a'), ...eachRead('b')])
    // A new answer holds nothing from the last one.
    read.length = 0
    for (const one of anAnswer()) one('a')
    expect(read).toEqual(eachRead('a'))
  })
})
