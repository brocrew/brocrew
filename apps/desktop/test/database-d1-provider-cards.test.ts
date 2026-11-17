import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { THE_WHOLE_LEDGER } from '../src/main/db/rows-unread'
import type { LedgerCardReading } from '../src/main/database/ledger-cards'
import { createSqliteProviderCards } from '../src/main/database/sqlite/ledger/provider-cards'
import type { RaisedQuestion, RoutedRequest } from '../src/shared/question-contracts'

type CardReads = Pick<SessionStore, 'routedRequestsOf' | 'questionsRaisedIn'>
const conversation = 'fictional-provider-card'
const routed: RoutedRequest = {
  requestId: 'fictional-card',
  askedBy: conversation,
  parent: 'fictional-parent',
  went: { is: 'the-parent', to: 'the-parent' },
  at: 10,
  state: 'open',
  endedAt: null,
  escalatedAt: null,
}
const appQuestion: RaisedQuestion = {
  prompt: 'A fictional app question',
  questions: [],
  passedUpFrom: null,
  context: null,
  piece: null,
  raisedBy: 'this-app',
}

describe('provider-card reading binds the original successful store read sequence', () => {
  let routes: ReturnType<typeof vi.fn<CardReads['routedRequestsOf']>>
  let questions: ReturnType<typeof vi.fn<CardReads['questionsRaisedIn']>>
  let reading: LedgerCardReading

  beforeEach(() => {
    routes = vi.fn<CardReads['routedRequestsOf']>().mockReturnValue([routed])
    questions = vi.fn<CardReads['questionsRaisedIn']>().mockReturnValue(
      new Map([[routed.requestId, appQuestion]]),
    )
    reading = createSqliteProviderCards({ routedRequestsOf: routes, questionsRaisedIn: questions })
  })

  it('filters before reading raises, includes the life boundary and keeps missing raises open', async () => {
    routes.mockReturnValue([
      { ...routed, requestId: 'old', at: 9 },
      { ...routed, requestId: 'ended', at: 11, state: 'answered', endedAt: 11 },
      routed,
    ])
    await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(false)
    expect(routes).toHaveBeenCalledWith(conversation, expect.any(Object))
    expect(questions).toHaveBeenCalledWith(conversation, routes.mock.calls[0]?.[1])
    expect(routes.mock.invocationCallOrder[0]!).toBeLessThan(questions.mock.invocationCallOrder[0]!)
    questions.mockReturnValue(new Map())
    await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(true)
    expect(routes).toHaveBeenCalledTimes(2)
    expect(questions).toHaveBeenCalledTimes(2)
    expect(routes.mock.calls[1]?.[1]).not.toBe(routes.mock.calls[0]?.[1])
  })

  it('does not read raises for empty or fully filtered routings', async () => {
    routes.mockReturnValueOnce([]).mockReturnValueOnce([
      { ...routed, at: 9 },
      { ...routed, state: 'answered', endedAt: 11 },
    ])
    await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(false)
    await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(false)
    expect(questions).not.toHaveBeenCalled()
  })

  it.each(['row', 'ledger'] as const)(
    'retains the original unread %s result without a questions read or a stale next-attempt flag',
    async (kind) => {
      routes.mockReturnValue([]).mockImplementationOnce((id, unread) => {
        unread?.in(id)(kind === 'row' ? 7 : THE_WHOLE_LEDGER)
        return []
      })
      await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(true)
      await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(false)
      expect(questions).not.toHaveBeenCalled()
    },
  )

  it.each(['routing', 'questions'] as const)(
    'rejects the original %s failure before any unread fallback and reads afresh on the next attempt',
    async (stage) => {
      const failure = Object.assign(new Error(`fictional ${stage} native read failed`), {
        code: 'SQLITE_BUSY',
      })
      if (stage === 'routing') {
        routes.mockImplementationOnce((id, unread) => {
          unread?.in(id)(7)
          throw failure
        })
      } else {
        questions.mockImplementationOnce((id, unread) => {
          unread?.in(id)(THE_WHOLE_LEDGER)
          throw failure
        })
      }
      await expect(reading.providerCardIsOpen(conversation, 10)).rejects.toBe(failure)
      expect(questions).toHaveBeenCalledTimes(stage === 'routing' ? 0 : 1)
      await expect(reading.providerCardIsOpen(conversation, 10)).resolves.toBe(false)
      expect(routes).toHaveBeenCalledTimes(2)
      expect(questions).toHaveBeenCalledTimes(stage === 'routing' ? 1 : 2)
      expect(routes.mock.calls[1]?.[1]).not.toBe(routes.mock.calls[0]?.[1])
    },
  )
})
