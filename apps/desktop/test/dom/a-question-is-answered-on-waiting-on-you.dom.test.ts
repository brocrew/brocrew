import {
  said,
  settle,
  flat,
  typeInto,
  press,
  ASK,
  inventory,
  call,
  result,
  askedRow,
  routed,
  change,
  note,
  changePart,
  fold,
  tool,
  readingIn,
  card,
  optionIn,
  stubQuestionStorage,
  cleanupQuestionCard,
} from './question-card-fixture'

import type {
  AskedQuestion,
  LedgerWalk,
  OfferedAnswer,
  PersonsDecision,
  PersonsQuestion,
} from '../../src/shared/question-contracts'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import PersonsQueue from '../../src/renderer/src/components/PersonsQueue.vue'
import type { AttentionRequest } from '../../src/renderer/src/lib/attention'
import { usePersonsQueue, type PersonsQueueRow } from '../../src/renderer/src/lib/persons-queue'
import {
  applyEvent,
  askedQuestionItemIn,
  markAnswerRefused,
  markRequestFailed,
} from '../../src/renderer/src/lib/transcript'
import type { UserInputResponse } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'

beforeEach(() => {
  stubQuestionStorage()
})
afterEach(cleanupQuestionCard)

/* ------------------------------------------------------------------ 4 · the card on the queue */

const QUEUE_NOW = 1_700_000_000_000
const SESSION = 'sess_worker'
const KEY = `${SESSION}:req_1`
const NAME = (id: string): string => (id === SESSION ? 'trip-planning' : id)
const OFFER: OfferedAnswer = { part: 'answer', options: ['The 09:10', 'The 11:40'] }

/** A question this app raised, on the person's list — with the host's offer, or none. */
function queued(
  offered: OfferedAnswer | null,
  words: AskedQuestion | null = null,
): PersonsQuestion {
  const request = askedOfAPerson({ requestId: 'req_1', askedBy: SESSION, at: QUEUE_NOW - 900_000 })
  return routedProviderQuestion(request, NAME, undefined, {
    raisedBy: 'this-app',
    offered,
    asked: words,
  })
}

const walked = <Row>(rows: readonly Row[]): LedgerWalk<Row> => ({
  rows,
  walk: 'every-conversation-that-routed',
  ledgers: 1,
  rowsUnread: 0,
})

type AnswerDoor = (row: PersonsQueueRow, response: UserInputResponse) => Promise<string | null>

/** The queue's one supply — `null` rows are a look that did not answer. */
function supply(rows: readonly PersonsQuestion[] | null, over: { answer?: AnswerDoor } = {}): void {
  usePersonsQueue().supply(
    rows === null ? null : walked(rows),
    walked<PersonsDecision>([]),
    {
      held: new Set<string>(),
      answerable: new Map<string, AttentionRequest>(),
      answeredFromHere: new Set<string>(),
      now: QUEUE_NOW,
      lastLookAnswered: { questions: rows !== null, decisions: true },
    },
    {
      travel: () => {},
      settle: () => {},
      answer: over.answer ?? (async () => null),
      takeOver: () => {},
      open: () => {},
    },
  )
}

const queue = async (
  rows: readonly PersonsQuestion[],
  over: Parameters<typeof supply>[1] = {},
): Promise<Mounted> => {
  supply(rows, over)
  const m = mount(PersonsQueue, {}, { width: 720, height: 420 })
  await settle()
  return m
}

/** The card's options on the row, as a person presses them. */
const optionsOn = (m: Mounted): HTMLButtonElement[] => [
  ...m
    .q(`persons-queue-row-${KEY}`)
    .querySelectorAll<HTMLButtonElement>('button[data-cy="question-option"]'),
]

const REFUSED = 'That answer was not usable.'

describe('a question on Waiting on you is answered on its card', () => {
  it('sends the written note and selected option through the Waiting on you answer door', async () => {
    const calls: [string, UserInputResponse][] = []
    const m = await queue(
      [
        queued(null, {
          prompt: changePart.prompt,
          context: null,
          passedUp: false,
          parts: [changePart],
        }),
      ],
      {
        answer: async (row, response) => {
          calls.push([row.key, response])
          return null
        },
      },
    )
    await typeInto(m.q('question-box') as HTMLTextAreaElement, note)
    await press(optionIn(m.q('question-card'), change))
    expect(calls).toEqual([])
    await press(m.q('question-send'))

    expect(calls.map(([key, response]) => [key, flat(response)])).toEqual([
      [KEY, { answer: [change, note] }],
    ])
  })

  it('🔴 the host’s words come back on the queue card when an answer is not taken, and one press is all it lets through', async () => {
    let release: () => void = () => {}
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: { row: PersonsQueueRow; response: UserInputResponse }[] = []
    const m = await queue([queued(OFFER)], {
      answer: async (row, response) => {
        calls.push({ row, response })
        await hold
        return REFUSED
      },
    })
    expect(optionsOn(m).map((option) => option.textContent?.trim())).toEqual([
      'The 09:10',
      'The 11:40',
    ])

    optionsOn(m)[0]!.click()
    await settle()
    // The door was handed the asker's own part, once.
    expect(calls).toHaveLength(1)
    expect(flat(calls[0]!.response)).toEqual({ answer: ['The 09:10'] })
    expect(calls[0]!.row.key).toBe(KEY)
    // While it is in flight the card says so and goes dark.
    expect(said(m.q('question-state'))).toBe('answer sent')
    for (const option of optionsOn(m)) expect(option.disabled).toBe(true)

    // ⛔ One press is all it lets through: a second answer for the same row never reaches the door.
    await usePersonsQueue().answer(calls[0]!.row, calls[0]!.response)
    expect(calls).toHaveLength(1)

    release()
    await settle()
    // ⚑ The host's words, exactly, over a card that is open again.
    expect(said(m.q('question-refused'))).toBe(REFUSED)
    expect(m.q('question-card').getAttribute('data-state')).toBe('open')
    expect(m.all('question-state')).toHaveLength(0)
    for (const option of optionsOn(m)) expect(option.disabled).toBe(false)
    unmountAll()
    usePersonsQueue().forget()

    // One fact over: the host took the answer (`null`), so there are no words to show, and the
    // card stays *answer sent* with its presses dark until the next look.
    const taken = await queue([queued(OFFER)])
    optionsOn(taken)[0]!.click()
    await settle()
    expect(taken.all('question-refused')).toHaveLength(0)
    expect(said(taken.q('question-state'))).toBe('answer sent')
    for (const option of optionsOn(taken)) expect(option.disabled).toBe(true)
  })

  it('⚑ a queue card’s press is forgotten when its row leaves the list, and kept through a look that did not answer', async () => {
    const m = await queue([queued(OFFER)])
    optionsOn(m)[1]!.click()
    await settle()
    expect(said(m.q('question-state'))).toBe('answer sent')

    // A look that did not answer says nothing about the row: the press is kept.
    supply(null)
    await settle()
    supply([queued(OFFER)])
    await settle()
    expect(said(m.q('question-state'))).toBe('answer sent')
    for (const option of optionsOn(m)) expect(option.disabled).toBe(true)

    // A look that answered with no rows takes the row away, and its press with it.
    supply([])
    await settle()
    expect(m.all(`persons-queue-row-${KEY}`)).toHaveLength(0)
    supply([queued(OFFER)])
    await settle()
    expect(m.q('question-card').getAttribute('data-state')).toBe('open')
    expect(m.all('question-state')).toHaveLength(0)
    for (const option of optionsOn(m)) expect(option.disabled).toBe(false)
  })

  it('⛔ where the list carries no words the queue card shows the choices and no box, and where it carries them it says whether it was passed up', async () => {
    const withoutWords = await queue([queued(OFFER)])
    expect(optionsOn(withoutWords)).toHaveLength(2)
    expect(withoutWords.all('question-box')).toHaveLength(0)
    expect(withoutWords.all('question-send')).toHaveLength(0)
    expect(said(withoutWords.q('question-not-here'))).toBe(
      'BroCrew couldn’t find the question’s words. Open the asking conversation to read them.',
    )
    unmountAll()
    usePersonsQueue().forget()

    // D-046 · the words on the person's list: a free-form question, and a box to answer it in.
    const FREE_FORM: AskedQuestion = {
      prompt: 'which train?',
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt: 'which train?', options: [] }],
    }
    const asked = await queue([queued(null, FREE_FORM)])
    const box = asked.q('question-box') as HTMLTextAreaElement
    expect(box.placeholder).toBe('Your answer')
    expect(said(asked.q('question-words'))).toBe('which train?')
    expect(asked.all('question-not-here')).toHaveLength(0)
    expect(said(asked.q('question-head').querySelector('.who')!)).toBe('trip-planning asked you')
    unmountAll()
    usePersonsQueue().forget()

    // …and the same words, passed up from another question, say so.
    const passed = await queue([queued(null, { ...FREE_FORM, passedUp: true })])
    expect(passed.all('question-box')).toHaveLength(1)
    expect(said(passed.q('question-head').querySelector('.who')!)).toBe(
      'trip-planning passed up to you',
    )
  })
})

/* ------------------------------------------------------------------ 5 · the ledger under the card */

/** Two questions asked in one conversation, each on its own call. */
const twoQuestions = (): TranscriptEvent[] => [
  inventory(),
  call('c1', ASK, { piece: 'W1.64', who_answers: 'a-person' }),
  askedRow('req_a'),
  routed('req_a', 'a-person'),
  result('c1'),
  call('c2', ASK, { piece: 'W1.65', who_answers: 'a-person' }),
  askedRow('req_b', { piece: 'work_65', label: 'W1.65' }),
  routed('req_b', 'a-person'),
  result('c2'),
]

describe('what the asker’s ledger says settles the card', () => {
  it('🔴 a decision in the asker’s ledger settles the card, a refusal leaves it open under the host’s words, and a closing note takes its presses away', async () => {
    const state = fold(twoQuestions())

    // Open: live presses.
    const open = readingIn(state)
    expect(open.state).toBe('open')
    expect(open.answerable).toBe(true)
    const first = card(open)
    expect(first.q('question-card').getAttribute('data-state')).toBe('open')
    expect(optionIn(first.host, 'Tea').tagName).toBe('BUTTON')
    expect(first.all('question-refused')).toHaveLength(0)
    unmountAll()

    // The host did not take an answer: still open, under its words, presses live.
    markAnswerRefused(state, 'req_a', 'that answer was not usable')
    const refused = readingIn(state)
    expect(refused.refused).toBe('that answer was not usable')
    expect(refused.state).toBe('open')
    const second = card(refused)
    expect(said(second.q('question-refused'))).toBe('that answer was not usable')
    expect(second.q('question-card').getAttribute('data-state')).toBe('open')
    expect(optionIn(second.host, 'Tea').tagName).toBe('BUTTON')
    expect((optionIn(second.host, 'Tea') as HTMLButtonElement).disabled).toBe(false)
    unmountAll()

    // A person's decision lands in the asker's ledger: answered, said by whom, the refusal gone.
    applyEvent(state, {
      type: 'user_decision',
      requestId: 'req_a',
      outcome: 'answered',
      by: { who: 'a-person' },
    } as TranscriptEvent)
    const answered = readingIn(state)
    expect(answered.state).toBe('answered')
    expect(answered.answeredBy).toBe('by a person')
    expect(answered.refused).toBeNull()
    const third = card(answered)
    expect(third.q('question-card').getAttribute('data-state')).toBe('answered')
    expect(said(third.q('question-state'))).toBe('answered')
    expect(said(third.q('question-answered'))).toBe('by a person')
    expect(optionIn(third.host, 'Tea').tagName).toBe('LI')
    expect(third.all('question-refused')).toHaveLength(0)
    unmountAll()

    // ⚑ The other question, in the same fold, is untouched.
    expect(readingIn(state, 'c2').state).toBe('open')
    expect(readingIn(state, 'c2').answeredBy).toBeNull()

    // A decision that rejected it: declined.
    const rejected = fold(twoQuestions())
    applyEvent(rejected, {
      type: 'user_decision',
      requestId: 'req_a',
      outcome: 'rejected',
      by: { who: 'a-person' },
    } as TranscriptEvent)
    expect(readingIn(rejected).state).toBe('declined')

    // The host closed it on an answer from here: its words are the note, the refusal is cleared and
    // the presses are gone.
    const closed = fold(twoQuestions())
    markAnswerRefused(closed, 'req_a', 'that answer was not usable')
    markRequestFailed(closed, 'req_a', 'the agent is no longer waiting')
    const note = readingIn(closed)
    expect(note.state).toBe('closed')
    expect(note.note).toBe('the agent is no longer waiting')
    expect(note.refused).toBeNull()
    const fourth = card(note)
    expect(said(fourth.q('question-note'))).toBe('the agent is no longer waiting')
    expect(optionIn(fourth.host, 'Tea').tagName).toBe('LI')
    expect(fourth.all('question-state')).toHaveLength(0)
    expect(fourth.all('question-refused')).toHaveLength(0)
    expect(readingIn(closed, 'c2').state).toBe('open')
  })

  it('⚑ the call whose card carries a question is found by its request id, and not before its row lands', () => {
    const state = fold(twoQuestions())
    const one = tool(state, 'c1').id
    const two = tool(state, 'c2').id
    expect(one).not.toBe(two)
    // The same fold, two ids, two different calls: neither the first nor the newest wins by position.
    expect(askedQuestionItemIn(state, 'req_a')).toBe(one)
    expect(askedQuestionItemIn(state, 'req_b')).toBe(two)
    expect(askedQuestionItemIn(state, 'req_unknown')).toBeUndefined()

    // A row that lands ahead of its call is on no card yet.
    const ahead = fold([inventory(), askedRow('req_c', { piece: 'work_3', label: 'W1.3' })])
    expect(askedQuestionItemIn(ahead, 'req_c')).toBeUndefined()
    applyEvent(ahead, call('c3', ASK, { piece: 'W1.3', who_answers: 'a-person' }))
    expect(askedQuestionItemIn(ahead, 'req_c')).toBe(tool(ahead, 'c3').id)
  })
})
