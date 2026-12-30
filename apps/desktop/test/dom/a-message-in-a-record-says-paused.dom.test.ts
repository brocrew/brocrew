import { afterEach, beforeAll, expect, it } from 'vitest'
import { h, nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import PausedStrip from '../../src/renderer/src/components/PausedStrip.vue'
import { usePause } from '../../src/renderer/src/composables/usePause'
import { applyEvent } from '../../src/renderer/src/lib/transcript'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { PauseAct } from '../../src/shared/runtime-ipc'
import { answerTheCatalogue } from './answered-catalogue'
import { META, mount, paneProps, record, unmountAll } from './harness'

beforeAll(answerTheCatalogue)
afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

const read = (one: Element) => one.textContent?.replace(/\s+/g, ' ').trim()
const waits = (text: string, more: object = {}) =>
  ({ type: 'message_queued', messageId: text, kind: 'work', text, ...more }) as TranscriptEvent
const NEXT = 'not sent · it goes before the next message'

it('says that a message in a conversation read from its record is paused, and promises no more', async () => {
  const pause = async (act: PauseAct) => act === 'pause'
  Object.assign(window, { api: { runtime: { pause } } })
  let everyone!: ReturnType<typeof usePause>
  const strip = mount(
    {
      setup() {
        everyone = usePause()
        return () => h(PausedStrip)
      },
    },
    {},
  )
  const one = reactive(record([]))
  const answered = { requestId: 'question', answeredBy: 'recipe-agent', answer: 'Use the recipe.' }
  for (const event of [
    waits('Order the tulips'),
    waits('The recipe', {
      relayedFrom: 'recipe-agent',
      relayedFromProfile: 'ayo',
      answeredQuestion: answered,
    }),
  ])
    applyEvent(one.transcript, event)
  one.phase = 'recorded'
  one.meta = { ...META, queued: [] }
  const m = mount(ConversationPane, paneProps({ record: one, cwd: META.cwd, drawerOpen: false }))
  await nextTick()
  const said = () => m.all('queued-state').map(read)
  const card = () => m.all('exchange-state').map(read)
  expect(said()).toEqual([NEXT])
  expect(card()).toEqual([])

  await everyone.act('pause')
  await expect.poll(said).toEqual(['not sent · paused'])
  expect(m.q('queued-state').title).toBe('Everyone is paused.')
  expect(card()).toEqual(['not sent · paused'])

  strip.q('resume').click()
  await expect.poll(said).toEqual([NEXT])
  expect(card()).toEqual([])
})
