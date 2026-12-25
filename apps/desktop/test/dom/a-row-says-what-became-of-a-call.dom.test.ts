import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { brobotToolInventory, mount, paneProps, record, unmountAll } from './harness'

/** What a person reads on the closed row of work and of a message, at a computer's and a phone's width. */

afterEach(() => unmountAll())

// As rows hold them: what the agent was told, cut at the row's bound.
const AWAY =
  'BroCrew is not connected right now, so this call was not carried out. It can be back in a minute …'
const LOST =
  'The connection to BroCrew was lost during this call, so it may or may not have been carried out. …'
const REFUSED = 'Not sent: a new conversation needs conversation_title, naming the job.'
const GIVEN =
  'Task W1.2 sent to ada in a new conversation W1.2 · Count the spoons. Context: no current reading.'

const refusal = (tool: string) =>
  ({
    type: 'tool_refused',
    tool,
    rail: 'malformed-request',
    permanence: 'permanent',
    retryable: false,
    remedy: null,
    told: { text: REFUSED, dropped: 0 },
  }) as TranscriptEvent

const called = (tool: string, answer: string): TranscriptEvent[] => [
  brobotToolInventory('give_work', 'message_agent'),
  {
    type: 'tool_call',
    id: 'c1',
    name: `mcp__brobot__${tool}`,
    summary: JSON.stringify(
      tool === 'give_work'
        ? { profile: 'ada', title: 'Count the spoons', brief: 'Count them twice.' }
        : { agent: 'W1.2', text: 'Count the spoons' },
    ),
  } as TranscriptEvent,
  ...(answer === REFUSED ? [refusal(tool)] : []),
  { type: 'tool_result', id: 'c1', summary: answer, ok: true } as TranscriptEvent,
]

it.each([
  ['give_work', GIVEN, 'gave work', 'given'],
  ['give_work', AWAY, 'work', 'not given'],
  ['give_work', LOST, 'work', 'maybe given'],
  ['give_work', REFUSED, 'work', 'not given'],
  ['message_agent', AWAY, 'message', 'not sent'],
  ['message_agent', LOST, 'message', 'maybe sent'],
  ['message_agent', REFUSED, 'message', 'not sent'],
])('%s answered "%s" reads "%s … %s"', async (tool, answer, heading, state) => {
  for (const width of [1180, 390]) {
    const m = mount(ConversationPane, paneProps({ record: record(called(tool, answer)) }), {
      width,
      height: 800,
    })
    await nextTick()
    expect(m.q('outgoing').querySelector('.exchange-heading')?.textContent).toMatch(
      new RegExp(`· ${heading}$`),
    )
    const said = m.q('exchange-state')
    expect(said.textContent?.trim()).toBe(state)
    // Whole on the row, not cut off at its end.
    expect(said.scrollWidth).toBeLessThanOrEqual(said.clientWidth)
    expect(m.all('what-the-notice-says')).toHaveLength(0)
    m.q('exchange-toggle').click()
    await nextTick()
    if (answer !== GIVEN) expect(m.q('outgoing-receipt').textContent).toContain(answer)
    unmountAll()
  }
})
