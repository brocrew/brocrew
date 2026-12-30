import { afterEach, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'
import { give } from './helpers/give-fictional-work'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

type Fixture = ReturnType<typeof filesLibraryFixture>
type Write = (f: Fixture, attempt: number) => void

const appended =
  (id: string, ...events: readonly object[]): Write =>
  (f) => {
    for (const event of events)
      f.store.append(id, f.store.nextOrdinal(id), event as TranscriptEvent, 10)
  }

/**
 * Every kind of row, and whether a turn's facts are read again after one. A kind added to the
 * ledger does not compile until it stands here: it is 'read again' unless nothing of given work,
 * questions, turns or names is read from it.
 */
const AFTER_A_ROW: Readonly<Record<TranscriptEvent['type'], 'read again' | 'cannot change them'>> =
  {
    activity: 'cannot change them',
    assistant_delta: 'cannot change them',
    assistant_message: 'cannot change them',
    context_reading: 'cannot change them',
    thinking: 'cannot change them',
    tool_call: 'cannot change them',
    tool_result: 'cannot change them',
    unknown: 'cannot change them',
    ask_handoff_attempted: 'read again',
    ask_handoff_not_accepted: 'read again',
    ask_provenance_unresolved: 'read again',
    pending_compaction: 'read again',
    work_reconciliation: 'read again',
    work_recovery: 'read again',
    worker_registered: 'read again',
    service_registered: 'read again',
    session: 'read again',
    conversation_reset: 'read again',
    turn: 'read again',
    turn_summary: 'read again',
    command_summary: 'read again',
    code_change_published: 'read again',
    provider_turn: 'read again',
    permission_request: 'read again',
    user_input_request: 'read again',
    request_resolved: 'read again',
    status: 'read again',
    error: 'read again',
    image: 'read again',
    plan_update: 'read again',
    sub_agent: 'read again',
    compaction: 'read again',
    file_change: 'read again',
    workflow_run: 'read again',
    background_work: 'read again',
    scheduled_work: 'read again',
    provider_commands: 'read again',
    tool_inventory: 'read again',
    memory_recall: 'read again',
    provider_limit_clear: 'read again',
    provider_usage: 'read again',
    user_turn: 'read again',
    user_decision: 'read again',
    message_queued: 'read again',
    message_unqueued: 'read again',
    user_command: 'read again',
    memory_note: 'read again',
    memory_loaded: 'read again',
    work_given: 'read again',
    work_replied: 'read again',
    work_taken_back: 'read again',
    work_retitled: 'read again',
    work_status_set: 'read again',
    work_rebriefed: 'read again',
    work_closed: 'read again',
    request_routed: 'read again',
    question_asked: 'read again',
    instruction_proposed: 'read again',
    instruction_changed: 'read again',
    instruction_settled: 'read again',
    mcp_server_requested: 'read again',
    mcp_server_request_settled: 'read again',
    work_interrupted: 'read again',
    stop_unanswered: 'read again',
    request_stranded: 'read again',
    request_interrupted: 'read again',
    question_withdrawn: 'read again',
    question_recipient_ended: 'read again',
    question_ended_with_its_piece: 'read again',
    work_restarted: 'read again',
    reopened: 'read again',
    restored_from_archive: 'read again',
    launched: 'read again',
    replaced_by: 'read again',
    replaces: 'read again',
    work_stall_told: 'read again',
    message_sent: 'read again',
    work_sent: 'read again',
    document_shown: 'read again',
    reply_undelivered: 'read again',
    request_escalated: 'read again',
    tool_refused: 'read again',
    titled: 'read again',
    current_rules_set: 'read again',
  }

/** The giver's facts for a turn, prepared while `write` runs after each of the worker's answers. */
async function preparedWhile(write: Write, before: Write = () => {}) {
  const f = filesLibraryFixture()
  cleanup.push(() => f.close())
  for (const id of ['giver', 'holder', 'below', 'unrelated']) f.owner(id)
  give(f, 'given', 1, 'Fictional work')
  give(f, 'deep', 1, 'Work a helper gave', 'below', 'holder')
  before(f, 0)
  const engine = new WindowReadEngine(f.file)
  let attempts = 0
  const host = aLibraryHost(f.directory, {
    store: f.store,
    windowReader: {
      read: async (query) => {
        const answer = engine.read(query)
        if (query.kind === 'pieces-given') write(f, ++attempts)
        return answer
      },
      close: async () => engine.close(),
    },
    windowWriterStamp: windowWriterSampler(f.db, () => true),
  })
  cleanup.push(() => host.closeAll())
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const prepared = await host['prepareTurnBlock'](
    { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
    null,
  )
  const said = warned.mock.calls.map(([line]) => String(line))
  return { f, prepared, attempts, said: said.filter((line) => line.startsWith('turn block')) }
}

it.each(['unrelated', 'holder', 'below'])(
  'keeps them while %s writes only lines they are not made from',
  async (who) => {
    const { prepared, attempts, said } = await preparedWhile(
      appended(
        who,
        { type: 'activity', phase: 'waiting' },
        { type: 'unknown', provider: 'codex', category: 'lifecycle', label: 'x', raw: {} },
        { type: 'assistant_message', text: 'Fictional words.', messageId: 'm' },
        { type: 'context_reading', reading: null, source: 'fictional' },
      ),
    )
    expect(attempts).toBe(1)
    expect(prepared.facts.helpers.map((row) => row.piece)).toEqual(['given'])
    expect(prepared.facts.helpersIncomplete).toBe(false)
    expect(prepared.atUse()).toMatchObject({ helpersIncomplete: false })
    expect(said).toEqual([])
  },
)

it.each<[string, Write]>([
  [
    'an answer below',
    appended('below', {
      type: 'work_replied',
      piece: 'deep',
      outcome: 'done',
      summary: '',
      resources: [],
    }),
  ],
  ['the end of a helper’s turn', appended('holder', { type: 'turn', state: 'completed' })],
  ['a turn a program began', appended('holder', { type: 'provider_turn' })],
  ['a request for a yes', appended('holder', { type: 'permission_request', id: 'r' })],
  ['more work given', (f, attempt) => give(f, `more-${attempt}`, 5 + attempt, 'More work')],
  ['a new name', (f, attempt) => f.store.setAgentDisplayName('holder', `Name ${attempt}`)],
  ['a type added later', appended('unrelated', { type: 'fictional_new_type' })],
])('reads them again after %s, and says when that came twice', async (_what, write) => {
  const { prepared, attempts, said } = await preparedWhile(write)
  expect(attempts).toBe(2)
  expect(prepared.facts).toMatchObject({ helpers: [], helpersIncomplete: true })
  expect(said).toEqual([
    expect.stringMatching(/^turn block overtaken twice for giver after 2 reads in \d+ ms$/),
  ])
})

it.each([
  ['Shall I go on?', 'Done.', false],
  ['Done.', 'Shall I go on?', true],
])(
  'takes a reply that ends its turn with %j and then still says %j as it reads at last',
  async (first, late, asks) => {
    const { f, prepared, attempts } = await preparedWhile(
      () => {},
      appended(
        'giver',
        { type: 'user_turn', text: 'Water the plants.', humanInitiated: true },
        { type: 'assistant_message', text: first, messageId: 'first' },
        { type: 'turn', state: 'completed' },
      ),
    )
    expect(attempts).toBe(1)
    expect(prepared.facts).toMatchObject({ nobodyWaiting: true, helpersIncomplete: false })
    expect(prepared.facts.replyQuestionTurn === null).toBe(asks)
    // No turn is open, so these words still join the one that has ended.
    appended('giver', { type: 'assistant_message', text: late, messageId: 'late' })(f, 0)
    const used = prepared.atUse()
    expect(used.replyQuestionTurn === null).toBe(!asks)
    expect(used.helpers.map((row) => row.piece)).toEqual(['given'])
  },
)

it('counts every kind of row as decided, and one nobody decided as a change', () => {
  const f = filesLibraryFixture()
  cleanup.push(() => f.close())
  f.owner('unrelated')
  const sample = windowWriterSampler(f.db, () => true)
  const revision = () => sample({ kind: 'pieces-given', givers: ['giver'] })!.revision
  const insert = f.db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, 'unrelated', 0, ?, ?, '{}', 1)`,
  )
  const found: Record<string, string> = {}
  for (const [at, type] of [...Object.keys(AFTER_A_ROW), 'a_kind_nobody_decided'].entries()) {
    const before = revision()
    insert.run(`row-${at}`, 100 + at, type)
    found[type] = revision() === before ? 'cannot change them' : 'read again'
  }
  expect(found).toEqual({ ...AFTER_A_ROW, a_kind_nobody_decided: 'read again' })
})
