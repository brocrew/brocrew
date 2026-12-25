import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { HeldMessageFate } from '../../src/shared/held-messages'
import { beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { screenFacts, useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { createHeldMessages } from '../../src/renderer/src/lib/held-messages'
import { brobotToolInventory, mount, paneProps, record, unmountAll } from './harness'
import { changed, installRuntimeScreenFixture, runtime } from './runtime-screen-fixture'
import { openPanel } from './conversation-panel-screen'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/** The row of a held message, on screen while the message goes out, at both widths. */

beforeEach(installRuntimeScreenFixture)

const held = (more: object = { messageId: 'msg_1' }): TranscriptEvent[] => [
  brobotToolInventory('message_agent'),
  {
    type: 'tool_call',
    id: 'c1',
    name: 'mcp__brobot__message_agent',
    summary: JSON.stringify({ agent: 'sess_b', text: 'Count the spoons' }),
  } as TranscriptEvent,
  {
    type: 'message_sent',
    to: 'sess_b',
    toProfile: 'ada',
    kind: 'note',
    delivery: 'queued',
    text: 'Count the spoons',
    ...more,
  } as TranscriptEvent,
  {
    type: 'tool_result',
    id: 'c1',
    ok: true,
    summary: 'Held for conversation W1.2: it is working; it goes out when it is free.',
  } as TranscriptEvent,
]

it.each<[HeldMessageFate, string, string?]>([
  ['sent', 'sent'],
  ['not-sent', 'not sent'],
  [{ state: 'not-sent', reason: 'cancelled' }, 'not sent', 'cancelled'],
  ['maybe-sent', 'maybe sent'],
])('a row on screen that says held turns to what became of it: %s', async (fate, word, reason) => {
  for (const width of [1180, 390]) {
    let now: HeldMessageFate = 'waiting'
    const messages = createHeldMessages(async (asked) => asked.map(() => now))
    screenFacts().update({ heldMessages: messages })
    const m = mount(ConversationPane, paneProps({ record: record(held()) }), { width, height: 800 })
    const said = () => m.q('exchange-state').textContent?.trim()
    await expect.poll(said).toBe('held · goes when its turn ends')
    now = fate
    messages.mayHaveMoved()
    await expect.poll(said).toBe(word)
    const state = m.q('exchange-state')
    expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth)
    m.q('exchange-toggle').click()
    await nextTick()
    expect(m.q('outgoing').textContent).not.toContain('goes out when it is free')
    if (reason !== undefined) expect(m.q('outgoing-receipt').textContent?.trim()).toBe(reason)
    unmountAll()
  }
})

it('an older row with no message id says nothing it can’t know, and asks nothing', async () => {
  const read = vi.fn(async () => [])
  screenFacts().update({ heldMessages: createHeldMessages(read) })
  const m = mount(ConversationPane, paneProps({ record: record(held({})) }), {
    width: 1180,
    height: 800,
  })
  await nextTick()
  expect(m.q('outgoing').getAttribute('data-state')).toBe('answered')
  expect(m.q('exchange-head').textContent).toContain('note')
  expect(m.q('outgoing').textContent).not.toContain('held')
  expect(read).not.toHaveBeenCalled()
})

it('the screen asks again when what waits on people may have moved', async () => {
  await openPanel(RuntimeScreen)
  const messages = useWhoCalledWhom().heldMessages.value!
  messages.follow({ to: 'sess_b', messageId: 'msg_1' })
  await expect.poll(() => messages.fateOf('msg_1')).toBe('waiting')
  runtime.whatBecameOfHeldMessages.mockResolvedValue(['sent'])
  changed({ what: 'persons' })
  await expect.poll(() => messages.fateOf('msg_1')).toBe('sent')
})
