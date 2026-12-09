/**
 * What the render tests of a permission read off its three surfaces: the card, Home's row and the
 * person's queue over that row.
 */
import {
  askedOfTheChannel,
  CHANNEL_REFUSAL_SENTENCES,
  type PermissionOutcome,
} from '@brobot2/runtime'
import type { RuntimeEvent } from '@brobot2/runtime'
import { expect } from 'vitest'
import { attentionQueue, type AttentionRequest } from '../../src/renderer/src/lib/attention'
import {
  usePersonsQueue,
  type PersonsQueueDoors,
  type PersonsQueueRow,
} from '../../src/renderer/src/lib/persons-queue'
import type { SessionRecord } from '../../src/renderer/src/lib/session-record'
import type { LedgerWalk, PersonsDecision } from '../../src/shared/question-contracts'
import { decisionReading, readingSentence } from '../../src/shared/questions'
import { decode, escapeRegExp, shown } from './rendered-markup.render.fixture'

/** The moment these tests' cards are raised at. */
export const AT = 1_700_000_000_000

type PermissionRequest = Extract<RuntimeEvent, { type: 'permission_request' }>

/** Every text a `data-cy` element holds, decoded, in document order: its own text only. */
export const textsOf = (markup: string, cy: string): string[] =>
  [
    ...shown(markup).matchAll(new RegExp(`data-cy="${escapeRegExp(cy)}"[^>]*>([\\s\\S]*?)</`, 'g')),
  ].map((one) => decode(one[1]!.trim()).replace(/\s+/g, ' '))

/** The word on a card's button for one outcome, its `<strong>`, or `undefined` when there is none. */
export function wordOn(markup: string, outcome: PermissionOutcome): string | undefined {
  const button = new RegExp(`data-cy="permission-${outcome}"[^>]*>([\\s\\S]*?)</button>`).exec(
    shown(markup),
  )?.[1]
  const strong =
    button === undefined ? undefined : /<strong[^>]*>([\s\S]*?)<\/strong>/.exec(button)?.[1]
  return strong === undefined ? undefined : decode(strong.trim())
}

/** The row Home draws for the conversation, off the real projection. */
export function homeRow(record: SessionRecord): AttentionRequest {
  const rows = attentionQueue([record], () => 'waiting: permission')
  expect(rows, 'the projection produced no row').toHaveLength(1)
  return rows[0]!
}

/** A spawned child's decision, in the shape main's walk writes: the refusal read off the channel's own classifier. */
function decisionFor(row: AttentionRequest, sent: PermissionRequest): PersonsDecision {
  const verdict = askedOfTheChannel(sent)
  if (verdict === null || verdict.travels) throw new Error('the channel let a permission travel')
  const reading = decisionReading(row.sessionId, (sessionId) => sessionId)
  return {
    request: {
      requestId: row.requestId,
      askedBy: row.sessionId,
      parent: 'sess_parent',
      went: { is: 'the-person-the-channel-left-it-with', to: 'a-person', because: verdict.because },
      at: AT - 1_000,
      state: 'open',
      endedAt: null,
      escalatedAt: null,
    },
    reading,
    sentence: readingSentence(reading),
    says: CHANNEL_REFUSAL_SENTENCES[verdict.because],
    work: [],
  }
}

const DOORS: PersonsQueueDoors = {
  travel: () => {},
  settle: () => {},
  takeOver: () => {},
  open: () => {},
}

/** The person's queue over one live Home row this window holds. */
export function queueOver(row: AttentionRequest, sent: PermissionRequest): PersonsQueueRow {
  const walked: LedgerWalk<PersonsDecision> = {
    rows: [decisionFor(row, sent)],
    walk: 'every-conversation-that-routed',
    ledgers: 1,
    rowsUnread: 0,
  }
  const queue = usePersonsQueue()
  queue.supply(
    null,
    walked,
    {
      held: new Set([row.sessionId]),
      answerable: new Map([[row.key, row]]),
      answeredFromHere: new Set<string>(),
      now: AT,
      lastLookAnswered: { questions: true, decisions: true },
    },
    DOORS,
  )
  const drawn = queue.view.value?.rows.find((one) => one.key === row.key)
  if (drawn === undefined) throw new Error('the person’s queue drew no row')
  return drawn
}
