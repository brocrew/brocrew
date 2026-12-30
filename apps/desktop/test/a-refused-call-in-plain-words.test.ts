import { NOT_SENT_YET } from '../src/shared/asked-of-window'
import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { TOOL_NAMES } from '../src/main/runtime/agent-tools'
import { applyEvent, createTranscript, type ToolItem } from '../src/renderer/src/lib/transcript'
import { runLine, transcriptRows } from '../src/renderer/src/lib/tool-runs'
import { callHeading, undoneSays } from '../src/renderer/src/lib/own-call'

/** A call of this app's own tools says in plain words what it did, or that it did nothing. */

const ev = (event: Record<string, unknown>): TranscriptEvent => event as unknown as TranscriptEvent
const TOOLS = ev({
  type: 'tool_inventory',
  naming: { prefix: 'mcp__', separator: '__' },
  declared: {
    server: 'brobot',
    tools: [...TOOL_NAMES, 'fly_kites'].map((name) => ({
      name,
      description: '',
      parameters: [],
    })),
  },
  published: null,
})
const call = (id: string, tool: string, name = `mcp__brobot__${tool}`) =>
  ev({ type: 'tool_call', id, name, summary: '{}' })
const refusal = (tool: string, text?: string, rail = 'malformed-request') =>
  ev({
    type: 'tool_refused',
    tool,
    rail,
    permanence: 'permanent',
    retryable: false,
    remedy: null,
    ...(text === undefined ? {} : { told: { text, dropped: 0 } }),
  })
const answer = (id: string, summary: string) => ev({ type: 'tool_result', id, summary, ok: true })
const refused = (why: string) => `refused (malformed-request): ${why}`
const AWAY =
  'BroCrew is not connected right now, so this call was not carried out. It can be back …'
const LOST =
  'The connection to BroCrew was lost during this call, so it may or may not have been carried out. …'

const items = (...events: TranscriptEvent[]) => {
  const state = createTranscript()
  for (const event of [TOOLS, ...events]) applyEvent(state, event)
  return state.items
}
const lineOf = (...events: TranscriptEvent[]) => {
  const rows = transcriptRows(items(...events))
  expect(rows.map((row) => row.kind)).toEqual(['run'])
  const [row] = rows
  return runLine(row?.kind === 'run' ? row.members : [])
}

describe('a call that did nothing', () => {
  it('has words for every tool, and none of them is a name from inside the app', () => {
    for (const tool of TOOL_NAMES) {
      expect(undoneSays(tool, 'not-done'), tool).toMatch(/^([a-z -]+ )?not [a-z ]+$/)
      expect(undoneSays(tool, 'not-done'), tool).not.toBe(undoneSays('gone', 'not-done'))
    }
    expect(undoneSays('gone', 'not-done')).toBe('call not done')
    expect(undoneSays('show_to_person', 'not-done')).toBe('not shown')
  })

  it.each([
    [refused('Name the agent.'), 'Agent not created'],
    ['Not changed: the name is taken.', 'Agent not created'],
    [AWAY, 'Agent not created'],
    [LOST, 'Agent maybe created'],
  ])('"%s" reads "%s" on its row, and no line stands beside it', (said, words) => {
    const why = said.replace(/^refused \([^)]*\): /, '')
    const line = lineOf(
      call('a', 'create_agent'),
      ...(said === AWAY || said === LOST ? [] : [refusal('create_agent', why)]),
      answer('a', said),
    )
    expect(line).toMatchObject({ head: words, amiss: [] })
  })

  it.each([
    ['write_for_person', 'Message not sent', 'Message maybe sent', 'Message sent'],
    ['answer_for_person', 'Answer not sent', 'Answer maybe sent', 'Answer sent'],
    ['open_in_window', 'Not opened', 'Maybe opened', 'Opened'],
    ['press_for_person', 'Not done', 'Maybe done', 'Done'],
    ['change_for_person', 'Not done', 'Maybe done', 'Done'],
    ['control_for_person', 'Not done', 'Maybe done', 'Done'],
  ])('%s says what became of what it did for the person', (tool, not, maybe, done) => {
    const said = 'The conversation did not start. Claude isn’t signed in.'
    const as = (rail: string) =>
      lineOf(call('a', tool), refusal(tool, said, rail), answer('a', said))
    expect(as('not-done')).toMatchObject({ head: not, amiss: [] })
    expect(as('not-known')).toMatchObject({ head: maybe, amiss: [] })
    expect(lineOf(call('a', tool), answer('a', 'It is there.'))).toMatchObject({ head: done })
  })

  it('says of words that stand in a message box that they have not gone', () => {
    const line = lineOf(
      call('a', 'write_for_person'),
      answer('a', `${NOT_SENT_YET}it stands in the message box of Harbour log.`),
    )
    expect(line).toMatchObject({ head: 'Message written, not sent', amiss: [] })
  })

  it('is told of by its answer, also where that came back on one line', () => {
    const said = 'The conversation did not start.\n\nThe sign-in ran out.\n  Sign in again.'
    const line = lineOf(
      call('a', 'write_for_person'),
      refusal('write_for_person', said, 'not-done'),
      answer('a', said.replace(/\s+/g, ' ')),
    )
    expect(line).toMatchObject({ head: 'Message not sent', amiss: [] })
  })

  it.each([
    ['not-done', 'Message not sent'],
    ['not-known', 'Message maybe sent'],
    ['that-server-may-have-it', 'Message maybe sent'],
  ])('says so on a line of its own where its answer never came: %s', (rail, words) => {
    const rows = items(
      call('a', 'write_for_person'),
      refusal('write_for_person', 'The window closed.', rail),
    )
    expect(rows.flatMap((row) => (row.kind === 'notice' ? [row.text] : []))).toEqual([words])
  })

  it('stands beside other calls in place of its name, and is counted', () => {
    const line = lineOf(
      call('a', 'Read', 'Read'),
      answer('a', 'ok'),
      ...['b', 'c'].flatMap((id) => [
        call(id, 'update_work'),
        refusal('update_work', 'Name one piece.'),
        answer(id, refused('Name one piece.')),
      ]),
    )
    expect(line).toMatchObject({
      head: '3 tool calls',
      detail: 'Read',
      undone: ['work not updated ×2'],
      amiss: [],
    })
  })

  it('says how many when they are of several kinds, for a row has no room for each', () => {
    const line = lineOf(
      ...['update_work', 'write_own_notes'].flatMap((tool) => [
        call(tool, tool),
        refusal(tool, 'No.'),
        answer(tool, refused('No.')),
      ]),
      call('c', 'create_agent'),
      answer('c', LOST),
    )
    expect(line).toMatchObject({
      head: '3 tool calls',
      detail: '',
      undone: ['2 not done', 'agent maybe created'],
    })
  })

  it('refused twice at once under one rule, each call takes its own reason', () => {
    const rows = items(
      call('a', 'update_work'),
      call('b', 'update_work'),
      refusal('update_work', 'Name one piece.'),
      refusal('update_work', 'Say what changed.'),
      answer('b', refused('Say what changed.')),
      answer('a', refused('Name one piece.')),
    )
    expect(rows.map((row) => (row as ToolItem).told?.text)).toEqual([
      'Name one piece.',
      'Say what changed.',
    ])
  })

  it('a refusal recorded before its sentence was kept is matched by its rule', () => {
    const line = lineOf(
      call('a', 'rename_conversation'),
      refusal('rename_conversation'),
      answer('a', refused('Give it a title.')),
    )
    expect(line.head).toBe('Conversation not renamed')
  })

  it("another program's tool that answers in the same words is left alone", () => {
    const line = lineOf(call('a', 'x', 'mcp__other__create_agent'), answer('a', refused('No.')))
    expect(line).toMatchObject({ head: 'mcp__other__create_agent', undone: [], amiss: [] })
  })

  it('a refusal whose call has left the window keeps one plain line', () => {
    const [row] = items(refusal('create_agent', 'Name the agent.'))
    expect(row).toMatchObject({ kind: 'notice', text: 'Agent not created' })
  })
})

describe('a call that was carried out', () => {
  const done = (id: string, tool: string) => [call(id, tool), answer(id, 'Done.')]

  it.each([
    ['update_work', 'Work updated'],
    ['answer_question', 'Answer sent'],
    ['write_own_notes', 'Notes saved'],
  ])('%s reads "%s"', (tool, words) => {
    expect(lineOf(...done('a', tool)).head).toBe(words)
  })

  it('stands among others in the same words', () => {
    const line = lineOf(...done('a', 'search_work'), ...done('b', 'read_transcript'))
    expect(line).toMatchObject({
      head: '2 tool calls',
      detail: 'work searched, conversation read',
    })
  })

  it('no tool of this app shows a name from inside it', () => {
    for (const tool of TOOL_NAMES)
      expect(callHeading(items(...done('a', tool))[0] as ToolItem), tool).toMatch(/^[A-Z][a-z -]+$/)
  })

  it('what was shown to the person says no more than that', () => {
    expect(callHeading(items(...done('a', 'show_to_person'))[0] as ToolItem)).toBe('Shown')
  })

  it('a tool that has no words yet reads by its own name', () => {
    expect(lineOf(...done('a', 'fly_kites')).head).toBe('Fly kites')
  })

  it('is named in words beside its agent while it runs', () => {
    const state = createTranscript()
    for (const event of [TOOLS, call('a', 'update_work')]) applyEvent(state, event)
    expect(state.activity).toEqual({ phase: 'tool', detail: 'update work' })
    const agent = {
      agentId: 'w',
      label: 'Baker',
      state: 'running',
      lastTool: 'mcp__brobot__list_tasks',
    }
    applyEvent(state, ev({ type: 'workflow_run', taskId: 't', phases: [], agents: [agent] }))
    expect(state.workflows['t']?.agents[0]?.lastTool).toBe('list tasks')
  })

  it('says that it is done only once it is', () => {
    const [running] = items(call('a', 'update_work'))
    expect(callHeading(running as ToolItem)).toBe('Update work')
    const failed = ev({ type: 'tool_result', id: 'a', summary: 'No.', ok: false })
    expect(lineOf(call('a', 'update_work'), failed)).toMatchObject({
      head: 'Update work',
      amiss: ['failed'],
    })
  })

  it.each(['Read', 'mcp__other__update_work', 'mcp__plugin-chrome__click'])(
    'another tool keeps its name: %s',
    (name) => {
      expect(lineOf(call('a', 'x', name), answer('a', 'ok')).head).toBe(name)
    },
  )
})
