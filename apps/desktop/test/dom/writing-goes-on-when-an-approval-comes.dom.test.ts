import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { createAttachmentBook } from '../../src/renderer/src/lib/drafts'
import { mount, paneProps, permission, record, unmountAll } from './harness'
import { settleFrames } from './settle-dom'

afterEach(unmountAll)

const WORKING = { type: 'status', state: 'working' } as TranscriptEvent
const WAITING = { type: 'status', state: 'waiting_permission' } as TranscriptEvent

function conversation(first: TranscriptEvent[]) {
  const events = ref(first)
  const draft = ref('')
  const done: string[] = []
  const handing = createAttachmentBook().handing('fictional')
  const host = defineComponent(
    () => () =>
      h(
        ConversationPane,
        paneProps({
          record: record(events.value),
          draft: draft.value,
          handing,
          'onUpdate:draft': (text: string) => (draft.value = text),
          onSend: (text: string) => done.push(`sent: ${text}`),
          onRespond: () => done.push('answered'),
          onInterrupt: () => done.push('stopped'),
        }),
      ),
  )
  const m = mount(host, {}, { width: 1200 })
  return { m, events, draft, done, handing, box: () => m.q('prompt-input') as HTMLTextAreaElement }
}

const SEND_KEYS = ['{Control>}{Enter}{/Control}', '{Control>}{Shift>}{Enter}{/Shift}{/Control}']

it('whoever is writing goes on through two approvals, and no key answers or sends', async () => {
  const { m, events, draft, done, box } = conversation([WORKING])
  const hint = () => m.q('composer-hint').textContent
  box().focus()
  await userEvent.keyboard('Rye and')
  events.value = [WORKING, permission('req_1'), WAITING]
  await nextTick()
  expect(m.all('permission-card')).toHaveLength(1)
  expect(document.activeElement).toBe(box())
  await userEvent.keyboard('/or spelt{Enter}for Sunday')
  for (const keys of SEND_KEYS) await userEvent.keyboard(keys)
  expect(hint()).toContain('Not sent yet · Answer above first.')

  events.value = [WORKING, permission('req_2'), WAITING]
  await nextTick()
  await userEvent.keyboard(', please')
  for (const keys of SEND_KEYS) await userEvent.keyboard(keys)
  expect(box().value).toBe('Rye and/or spelt\nfor Sunday, please')
  expect(done).toEqual([])

  events.value = [WORKING]
  await nextTick()
  await expect.poll(() => m.all('queue-prompt')).toHaveLength(1)
  expect(document.activeElement).toBe(box())
  expect(done).toEqual([])
  await userEvent.keyboard('!')
  expect(draft.value).toBe('Rye and/or spelt\nfor Sunday, please!')
  await userEvent.keyboard(SEND_KEYS[0]!)
  await expect.poll(() => done).toEqual(['sent: Rye and/or spelt\nfor Sunday, please!'])
})

it.each(['before the approval came', 'while it waits'])(
  'a send pressed %s does not go later, once a file is attached',
  async (when) => {
    const { events, done, handing, box, draft } = conversation([WORKING])
    const approval = async () => {
      events.value = [WORKING, permission('req_1'), WAITING]
      await nextTick()
    }
    let attached!: (verdicts: null) => void
    const attaching = handing.acquire(() => new Promise<null>((resolve) => (attached = resolve)))
    box().focus()
    if (when === 'while it waits') await approval()
    await userEvent.keyboard('With a picture')
    for (const keys of SEND_KEYS) await userEvent.keyboard(keys)
    if (when !== 'while it waits') await approval()
    await userEvent.keyboard(' of the')
    events.value = [WORKING]
    await nextTick()
    attached(null)
    await attaching
    await settleFrames()
    expect(done).toEqual([])
    expect(draft.value).toBe('With a picture of the')
  },
)
