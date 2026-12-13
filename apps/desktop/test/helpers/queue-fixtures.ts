import type { AttentionRequest } from '../../src/renderer/src/lib/attention'
import { usePersonsQueue, type PersonsQueueWorld } from '../../src/renderer/src/lib/persons-queue'
import type { PersistedEventInfo } from '../../src/shared/conversation-events'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import type {
  LedgerWalk,
  PersonsDecision,
  PersonsQuestion,
  RequestOnlyAPersonCanSettle,
  RoutedRequest,
} from '../../src/shared/question-contracts'
import {
  NOTHING_NAMED_THE_WORK,
  aPersonsSince,
  chainReading,
  chainSentence,
  decisionReading,
  escalationChain,
  readingSentence,
} from '../../src/shared/questions'

/** The world a persons queue is folded in when a test says nothing about it: nothing held, every look answered. */
export function personsQueueWorld(over: Partial<PersonsQueueWorld> = {}): PersonsQueueWorld {
  return {
    held: new Set<string>(),
    answerable: new Map<string, AttentionRequest>(),
    now: 91_000,
    lastLookAnswered: { questions: true, decisions: true },
    answeredFromHere: new Set<string>(),
    ...over,
  }
}

/** A request its asker addressed to a person, as the fixtures of the persons queue plant one. */
export function askedOfAPerson(
  over: Partial<RoutedRequest> & { requestId: string; askedBy: string },
): RoutedRequest {
  return {
    parent: 'sess_pm',
    went: { is: 'the-person-the-asker-named', to: 'a-person' },
    at: 1_000,
    state: 'open',
    endedAt: null,
    escalatedAt: null,
    ...over,
  }
}

/** A request its asker put to its parent, escalated to a person. */
export function askedOfTheParent(
  over: Partial<RoutedRequest> & { requestId: string; askedBy: string },
): RoutedRequest {
  return {
    parent: 'sess_pm',
    went: { is: 'the-parent', to: 'the-parent' },
    at: 1_000,
    state: 'open',
    endedAt: null,
    escalatedAt: 31_000,
    ...over,
  }
}

/** What a test may vary on a provider's question; every other field is the same in every copy. */
export type ProviderQuestionOverrides = {
  [Field in 'work' | 'about' | 'raisedBy' | 'offered' | 'asked' | 'action']?:
    PersonsQuestion[Field] | undefined
}

export function routedProviderQuestion(
  request: RoutedRequest,
  name: (sessionId: string) => string,
  openQuestionOf: (sessionId: string) => RoutedRequest | null = () => null,
  over: ProviderQuestionOverrides = {},
): PersonsQuestion {
  const chain = escalationChain(request, openQuestionOf)
  return {
    request,
    chain,
    aPersonsSince: aPersonsSince(request),
    reading: chainReading(chain, name),
    sentence: chainSentence(chain, name),
    work: over.work ?? [],
    about: over.about ?? NOTHING_NAMED_THE_WORK,
    raisedBy: over.raisedBy ?? 'the-provider',
    offered: over.offered ?? null,
    asked: over.asked ?? null,
    ...(over.action ? { action: over.action } : {}),
  }
}

export function routedPermission(
  askedBy: string,
  requestId: string,
  at: number,
  parent: string,
): RequestOnlyAPersonCanSettle {
  return {
    askedBy,
    requestId,
    parent,
    at,
    went: {
      is: 'the-person-the-channel-left-it-with',
      to: 'a-person',
      because: 'a-permission-decision',
    },
    state: 'open',
    endedAt: null,
    escalatedAt: null,
  }
}

export function permissionDecisionRow(
  request: RequestOnlyAPersonCanSettle,
  name: (sessionId: string) => string,
  says = 'a command or file approval, which is a person’s to give',
): PersonsDecision {
  const reading = decisionReading(request.askedBy, name)
  return { request, reading, sentence: readingSentence(reading), says, work: [] }
}

/** Supply held permissions on the same queue used by the real waiting screen. */
export function supplyPermissionQueue(requests: readonly AttentionRequest[], now: number) {
  const name = (sessionId: string): string => sessionId
  const rows = requests.map(({ sessionId, requestId }) =>
    permissionDecisionRow(
      routedPermission(sessionId, requestId, now - 1_000, 'sess_parent'),
      name,
      'something only a person can settle',
    ),
  )
  const queue = usePersonsQueue()
  queue.supply(
    null,
    { rows, walk: 'every-conversation-that-routed', ledgers: rows.length, rowsUnread: 0 },
    {
      held: new Set(requests.map(({ sessionId }) => sessionId)),
      answerable: new Map(requests.map((request) => [request.key, request])),
      answeredFromHere: new Set(),
      now,
      lastLookAnswered: { questions: true, decisions: true },
    },
    { travel: () => {}, settle: () => {}, takeOver: () => {}, open: () => {} },
  )
  return queue.view.value?.rows ?? []
}

export const NOW = 1_700_000_000_000
export const SESSION = 'sess_worker'
export const REQUEST = 'req_1'
export const KEY = `${SESSION}:${REQUEST}`

/** One pending permission card, exactly as the wire carries one. */
export const PENDING: PersistedEventInfo[] = [
  { ordinal: 0, at: NOW - 2_000, event: { type: 'hello', text: 'run it' } as never },
  {
    ordinal: 1,
    at: NOW - 1_000,
    event: {
      type: 'permission_request',
      id: REQUEST,
      kind: 'command',
      action: 'run a command',
      detail: 'ls',
      scope: {
        cwd: '/work',
        paths: [],
        networkHosts: [],
        persistence: 'once',
        amendments: [],
        availableDecisions: ['allow', 'deny'],
        underDisclosed: false,
      },
    },
  },
]

export function handover(entries: PersistedEventInfo[] = PENDING): ResumedSession {
  return {
    hasACommander: false,
    sessionId: SESSION,
    provider: 'claude',
    cwd: '/work/worker',
    providerHome: '/homes/claude',
    profileId: 'default',
    instructions: {
      injected: [],
      agentMemory: [],
      provider: [],
      refused: [],
      note: '',
      recallsReported: false,
      writesReported: false,
      composed: null,
    },
    ref: { provider: 'claude', sessionId: `${SESSION}-ref`, cwd: '/work/worker', rotation: 0 },
    config: { home: '/homes/claude', homeEnv: 'X', model: 'm', authNote: null, files: [] },
    approvalMode: 'ask',
    pendingApprovalMode: null,
    approvalNote: 'approvals: ask',
    blanketGrants: [],
    planNeedsGoAhead: false,
    settings: {
      model: null,
      pendingModel: null,
      reasoningEffort: null,
      pendingReasoningEffort: null,
      planMode: false,
      pendingPlanMode: null,
    },
    queued: [],
    liveness: { state: 'live', since: NOW },
    history: { entries, from: 0, hasOlder: false, turnAligned: true },
    handover: 'attached',
  } as unknown as ResumedSession
}

/** How a conversation is named on a row, exactly as `persons-queue.test.ts` names one. */
const NAME = (id: string): string => id.replace('sess_', '')

/** The five-second-old ledger answer the person's queue draws its rows from. */
export function walkOver(requestIds: readonly string[]): LedgerWalk<PersonsQuestion> {
  return {
    rows: requestIds.map((requestId) => {
      const request: RoutedRequest = {
        requestId,
        askedBy: SESSION,
        parent: 'sess_pm',
        went: { is: 'the-parent', to: 'the-parent' },
        at: NOW - 1_000,
        state: 'open',
        endedAt: null,
        escalatedAt: NOW - 500,
      }
      return routedProviderQuestion(request, NAME)
    }),
    walk: 'every-conversation-that-routed',
    ledgers: 1,
    rowsUnread: 0,
  }
}

export const NOTHING: LedgerWalk<PersonsDecision> = {
  rows: [],
  walk: 'every-conversation-that-routed',
  ledgers: 1,
  rowsUnread: 0,
}
