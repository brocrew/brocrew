import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { brobotToolInventory, mount, paneProps, record, unmountAll } from './harness'

/** What a person reads of a call to one of BroCrew's own tools: closed, and opened. */

afterEach(() => unmountAll())

const WHY = 'name the one piece this is about, by its label.'

const refused = (tool: string): TranscriptEvent[] =>
  [
    brobotToolInventory(tool),
    { type: 'tool_call', id: 'c1', name: `mcp__brobot__${tool}`, summary: '{"question":"Which?"}' },
    {
      type: 'tool_refused',
      tool,
      rail: 'malformed-request',
      permanence: 'permanent',
      retryable: false,
      remedy: null,
      told: { text: WHY, dropped: 0 },
    },
    { type: 'tool_result', id: 'c1', summary: `refused (malformed-request): ${WHY}`, ok: true },
  ] as TranscriptEvent[]

it.each([
  ['ask_question', 'exchange-state', 'not asked', 'exchange-toggle', 'question-receipt'],
  ['update_work', 'tool-run-head', 'Work not updated', 'tool-run-toggle', 'tool-output'],
  ['answer_question', 'tool-run-head', 'Answer not sent', 'tool-run-toggle', 'tool-output'],
  ['write_own_notes', 'tool-run-head', 'Notes not saved', 'tool-run-toggle', 'tool-output'],
  ['request_action', 'tool-run-head', 'To-do not given', 'tool-run-toggle', 'tool-output'],
])(
  'a refused %s reads so on its row, with the reason inside',
  async (tool, row, says, open, why) => {
    for (const width of [1180, 390]) {
      const m = mount(ConversationPane, paneProps({ record: record(refused(tool)) }), {
        width,
        height: 800,
      })
      await nextTick()
      const closed = m.q('transcript').textContent
      const said = m.q(row)
      expect(said.textContent?.trim()).toBe(says)
      expect(said.scrollWidth).toBeLessThanOrEqual(said.clientWidth)
      expect(closed).not.toMatch(/refused|malformed|[a-z]_[a-z]/)
      expect(m.all('what-the-notice-says')).toHaveLength(0)
      m.q(open).click()
      await nextTick()
      expect(m.q(why).textContent?.trim()).toBe(`N${WHY.slice(1)}`)
      unmountAll()
    }
  },
)

it('a call that was carried out says what it did, and opened what was called', async () => {
  const events = [
    brobotToolInventory('update_work'),
    {
      type: 'tool_call',
      id: 'c1',
      name: 'mcp__brobot__update_work',
      summary: '{"status":"On it."}',
    },
    { type: 'tool_result', id: 'c1', summary: 'Done.', ok: true },
  ] as TranscriptEvent[]
  const m = mount(ConversationPane, paneProps({ record: record(events) }), {
    width: 390,
    height: 800,
  })
  await nextTick()
  expect(m.q('tool-run-head').textContent?.trim()).toBe('Work updated')
  expect(m.q('transcript').textContent).not.toContain('mcp__')
  m.q('tool-run-toggle').click()
  await nextTick()
  expect(m.q('tool-called').textContent).toBe('mcp__brobot__update_work')
})
