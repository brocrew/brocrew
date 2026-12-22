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

it.each(endings)('rests the checklist after %s, while keeping its steps', async (_, end) => {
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
    setup: () => () => h(ConversationPane, paneProps({ record: session.value, drawerOpen: true })),
  })
  const m = mount(Host, {}, { width: 1400, height: 900 })
  await settleDom()
  const activeMark = () => m.all('plan-step')[1]!.querySelector<HTMLElement>('.mark')!
  const jobs = () => m.q('panel-agents').textContent!
  expect(jobs()).toMatch(/Running now.*Checklist · 1 of 2/s)
  expect(getComputedStyle(activeMark()).animationName).not.toBe('none')

  end(session.value.transcript)
  await settleDom()

  // Once in the conversation and once in the side panel.
  expect(m.all('plan-step')).toHaveLength(4)
  expect(m.all('plan-step')[0]!.textContent).toContain('Read the map')
  expect(m.all('plan-step')[1]!.textContent).toContain('Check the footpath')
  expect(getComputedStyle(activeMark()).animationName).toBe('none')
  expect(jobs()).toContain('Checklist · 1 of 2')
  expect(jobs()).not.toContain('Running now')

  // What still runs is listed under its own heading, below the resting checklist.
  session.value.transcript.background.running = [{ id: 'command', description: 'Check paths' }]
  await settleDom()
  expect(jobs()).toMatch(/Checklist · 1 of 2.*Running now.*Check paths/s)
})
