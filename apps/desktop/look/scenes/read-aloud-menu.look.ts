import { expect, vi } from 'vitest'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { paneProps, record } from '../../test/dom/harness'
import { crop, scene } from '../capture'
import { READING_THE_HEADER } from '../fixtures/conversation'
import { LARK, speechChoices } from '../fixtures/plugin-jobs'
import { wearTheme } from '../fixtures/themes'

const EVENTS = [
  ...READING_THE_HEADER,
  { type: 'assistant_message', text: 'Done. The nav items are spaced evenly now.' },
  { type: 'turn', state: 'completed' },
  { type: 'user_turn', text: 'And on small screens?', humanInitiated: true },
  { type: 'assistant_message', text: 'The header keeps its height there.' },
  { type: 'turn', state: 'completed' },
  { type: 'status', state: 'idle' },
] as TranscriptEvent[]

/** Who reads aloud, chosen beside the newest answer: closed, then open. */
scene('read-aloud-menu', async ({ mount, width, height }) => {
  const whole = { x: 0, y: 0, width, height }
  for (const theme of ['brocrew', 'crew-night'] as const) {
    wearTheme(theme)
    const speaks = { chosen: LARK, plugins: [LARK], decided: true }
    speechChoices({ chosen: null, plugins: [LARK] }, speaks)
    const m = mount(ConversationPane, paneProps({ record: record(EVENTS), drawerOpen: false }))
    await vi.waitFor(() => expect(m.all('speaking-who')).toHaveLength(1))
    await crop(`${theme}-closed`, whole)
    m.q('speaking-who').click()
    await crop(`${theme}-open`, whole)
    if (theme === 'brocrew') m.host.remove()
  }
})
