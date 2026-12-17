import { expect, it } from 'vitest'
import { PersonsQuestions } from '../src/main/runtime/persons-questions'
import { attentionToACardNobodyHolds } from '../src/renderer/src/lib/attention'
import { isAnApproval } from '../src/renderer/src/lib/persons-queue-rows'
import { personsQueueView } from '../src/renderer/src/lib/persons-queue-view'
import type {
  ProviderRequestEvent,
  RequestOnlyAPersonCanSettle,
} from '../src/shared/question-contracts'
import { askedOfTheParent } from './helpers/queue-fixtures'

it('a server form stays under Questions in both windows, with answers only in the holding window', () => {
  const sessionId = 'sess_worker'
  const requestId = 'req_form'
  const request: RequestOnlyAPersonCanSettle = {
    ...askedOfTheParent({ askedBy: sessionId, requestId, escalatedAt: null }),
    went: {
      is: 'the-person-the-channel-left-it-with',
      to: 'a-person',
      because: 'a-server-asks-the-person',
    },
  }
  const form: ProviderRequestEvent = {
    type: 'user_input_request',
    id: requestId,
    prompt: 'Name a shelf.',
    questions: [
      {
        id: 'shelf',
        header: 'Shelf',
        prompt: 'Which fictional shelf?',
        options: [{ label: 'Top' }],
      },
    ],
    mcpServerAsks: { server: 'fictional-notes' },
  }
  const identity = { provider: 'codex', profileId: 'fictional-profile' } as const
  const nameOf = () => 'worker'
  const decisions = new PersonsQuestions({
    store: {
      workAnAskerShows: () => ({ open: [], named: null }),
      questionsAPersonMustAnswer: () => ({
        rows: [],
        walk: 'no-ledger',
        ledgers: 0,
        rowsUnread: 0,
      }),
      decisionsAwaitingAPerson: () => ({
        rows: [request],
        walk: 'every-conversation-that-routed',
        ledgers: 1,
        rowsUnread: 0,
      }),
      routedRequestsOf: () => [],
      rootOf: () => null,
      theRequestRouted: () => ({ asked: form, ordinal: 1 }),
    },
    shown: (walk) => walk,
    oneNamingPerAnswer: () => nameOf,
    oneWorkReadPerAnswer: () => () => [],
    oneQuestionReadPerAnswer: () => () => new Map(),
    cardIdentity: () => null,
  }).decisionsForAPerson()
  const live = attentionToACardNobodyHolds(
    sessionId,
    { ...identity, asked: form },
    { sent: false, refused: null },
    nameOf,
  )
  if (live === undefined) throw new Error('the holding window has no form')
  const world = {
    now: 91_000,
    answeredFromHere: new Set<string>(),
    lastLookAnswered: { questions: true, decisions: true },
  }
  const holding = personsQueueView(null, decisions, {
    ...world,
    held: new Set([sessionId]),
    answerable: new Map([[live.key, live]]),
  })?.rows[0]
  const other = personsQueueView(null, decisions, {
    ...world,
    held: new Set(),
    answerable: new Map(),
  })?.rows[0]
  if (holding === undefined || other === undefined) throw new Error('both windows need a queue row')
  expect(decisions.rows[0]?.card).toBeUndefined()
  expect(holding.key).toBe(other.key)
  expect(holding.answers.length).toBeGreaterThan(0)
  expect(other.answers).toHaveLength(0)
  expect(isAnApproval(holding)).toBe(false)
  expect(isAnApproval(other)).toBe(false)
})

it('a recorded zero-field or URL request keeps its permission tab without local answers', () => {
  expect(
    isAnApproval({ kind: 'a-decision', recordedRequestType: 'permission_request', answers: [] }),
  ).toBe(true)
})
