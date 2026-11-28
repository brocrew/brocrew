import { describe, expect, it } from 'vitest'
import { whatItsSenderLost } from '../src/shared/held-words-lost'
import type { WorkReport } from '../src/shared/work-report-contracts'

/**
 * When held words end unsent, only the conversation that wrote them is told, and only for its own
 * reply, answer or message: a person's words, the app's own notices, briefs and questions carried
 * for a child name nobody.
 */
const report = (state: string, owner = 'sess_bo') =>
  ({ piece: 'work_1', label: 'W1.2', state, owner }) as unknown as WorkReport

describe('who is told that held words were lost', () => {
  it('a piece’s reply names the replier and the piece', () => {
    expect(
      whatItsSenderLost({ work: report('answered'), relayedFrom: 'sess_bo' }, 'msg_1'),
    ).toEqual({ owner: 'sess_bo', piece: 'work_1' })
  })

  it('an agent’s answer to a question names the answerer and the question', () => {
    const answeredQuestion = { requestId: 'req_1', answeredBy: 'sess_bo', answer: 'v2' }
    expect(whatItsSenderLost({ relayedFrom: 'sess_bo', answeredQuestion }, 'msg_1')).toEqual({
      owner: 'sess_bo',
      question: 'req_1',
    })
  })

  it('an agent’s message names the sender and the held message', () => {
    expect(whatItsSenderLost({ relayedFrom: 'sess_bo', says: 'note' }, 'msg_1')).toEqual({
      owner: 'sess_bo',
      message: 'msg_1',
    })
  })

  it('words nobody else is owed news of name nobody', () => {
    const personsAnswer = { requestId: 'req_1', answeredBy: null, answer: 'v2' }
    const notTheirs = { requestId: 'req_1', answeredBy: 'sess_cy', answer: 'v2' }
    const nobody = [
      {},
      { humanInitiated: true },
      { appNotice: 'an-answer-to-a-question', answeredQuestion: personsAnswer },
      { relayedFrom: 'sess_bo', answeredQuestion: notTheirs },
      { relayedFrom: 'sess_bo', work: report('working') },
      { relayedFrom: 'sess_child' },
    ]
    for (const authorship of nobody) {
      expect(whatItsSenderLost(authorship as never, 'msg_1'), JSON.stringify(authorship)).toBe(null)
    }
  })
})
