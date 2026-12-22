import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import {
  applyEvent,
  markReopened,
  type TranscriptState,
} from '../../src/renderer/src/lib/transcript'
import { mount, paneProps, record, unmountAll } from './harness'
import { settleDom } from './settle-dom'

afterEach(unmountAll)

const endings: [string, (transcript: TranscriptState) => void][] = [
  [
    'a turn is interrupted',
    (transcript) => {
      applyEvent(transcript, { type: 'turn', state: 'interrupted' })
      applyEvent(transcript, { type: 'status', state: 'idle' })
    },
  ],
  [
    'the conversation ends mid-turn, with no ending for the turn',
    (transcript) =>
      applyEvent(transcript, { type: 'error', message: 'event stream failed: gone', fatal: true }),
  ],
  ['a conversation whose app was killed mid-turn is reopened', markReopened],
]

it.each(endings)('stops the checklist pulse after %s, while keeping its steps', async (_, end) => {
  const session = ref(
    record([
      { type: 'status', state: 'working' },
      {
        type: 'plan_update',
        steps: [
          { text: 'Read the map', status: 'done' },
          { text: 'Check the footpath', status: 'active' },
        ],
      },
    ]),
  )
  const Host = defineComponent({
    setup: () => () => h(ConversationPane, paneProps({ record: session.value })),
  })
  const m = mount(Host, {}, { width: 1100, height: 900 })
  await settleDom()
  const activeMark = () => m.all('plan-step')[1]!.querySelector<HTMLElement>('.mark')!
  expect(getComputedStyle(activeMark()).animationName).not.toBe('none')

  end(session.value.transcript)
  await settleDom()

  expect(m.all('plan-step')).toHaveLength(2)
  expect(m.all('plan-step')[0]!.textContent).toContain('Read the map')
  expect(m.all('plan-step')[1]!.textContent).toContain('Check the footpath')
  expect(getComputedStyle(activeMark()).animationName).toBe('none')
})
