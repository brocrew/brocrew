import type { AgentState } from '../../src/shared/agent-state-contracts'
import type { LedgerWalk, LedgerWalkKind } from '../../src/shared/question-contracts'
import type { RailSays } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { facetsOfState } from '../../src/renderer/src/lib/agent-state'
import { agentStateWords } from '../../src/shared/agent-state'
import type { WhatIsBeingDone } from '../../src/shared/what-is-being-done'
import type { SpawnEdge, WhoCalledWhom, WorkEdge } from '../../src/shared/who-called-whom'
import { META } from './harness'

/** One conversation a conversation spawned, as the band's reading names it. */
export const spawn = (conversation: string, over: Partial<SpawnEdge> = {}): SpawnEdge => ({
  conversation,
  identity: 'worker',
  provider: 'claude',
  running: 'unwatched',
  ...over,
})

export const walk = <Row>(rows: readonly Row[], kind: LedgerWalkKind): LedgerWalk<Row> => ({
  rows,
  walk: kind,
  ledgers: rows.length,
  rowsUnread: 0,
})

/** BroBot spawned both. Ana's process is not running; Ayo's is, parked on its question. */
export const bothSpawnedBy = (now: number): WhoCalledWhom => ({
  conversation: META.sessionId,
  parent: null,
  children: walk<SpawnEdge>(
    [spawn('sess_ana', { running: 'not-running' }), spawn('sess_ayo')],
    'every-conversation-this-one-spawned',
  ),
  workGivenOut: walk<WorkEdge>([], 'every-conversation-this-one-gave-work-to'),
  workTakenIn: walk<WorkEdge>([], 'every-piece-of-work-this-one-was-given'),
  readAt: now,
})

/** What the band's own reading holds of Ayo: a running process mid-turn. */
export const ayoAtWork = (now: number): WhatIsBeingDone => ({
  readAt: now,
  conversations: [
    {
      conversation: 'sess_ayo',
      identity: 'worker',
      told: { said: 'an-activity', phase: 'tool', detail: null },
      status: 'working',
      streaming: false,
      since: now - 60_000,
      context: null,
    },
  ],
})

/** A rail row as the rail draws a conversation it is not fed: the host's one state. */
const railRow = (state: AgentState): RailSays => ({
  facets: facetsOfState(state),
  word: agentStateWords(state),
})

/** The rail's rows for the two: Ana's job is due at `due`, and Ayo waits on BroBot's answer. */
export const railOfTheTwo = (due: number): Map<string, RailSays> =>
  new Map<string, RailSays>([
    ['sess_ana', railRow({ is: 'scheduled', dueAt: due })],
    ['sess_ayo', railRow({ is: 'waiting-on-an-answer', from: 'BroBot' })],
  ])
