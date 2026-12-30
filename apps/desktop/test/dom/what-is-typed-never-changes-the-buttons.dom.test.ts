import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import {
  interruptKeyLabel,
  sendKeyLabel,
} from '../../src/renderer/src/components/PromptComposer.vue'
import { drawnReady } from './drawn'
import { liveRecord } from './conversation-records'
import { META, mount, paneProps, visible, windowCleanup } from './harness'

/** What a person types while an agent works is a message, whatever it says: Stop is a button. */

afterEach(windowCleanup())

const working = [
  { type: 'session', state: 'started', ref: META.ref },
  { type: 'user_turn', text: 'build the release' },
  { type: 'status', state: 'working' },
] as TranscriptEvent[]

async function pane(draft: string, waiting?: string) {
  await page.viewport(1180, 900)
  const sends: { text: string; intent: string }[] = []
  let interrupts = 0
  const held = { kind: 'work', text: waiting } as const
  const record =
    waiting === undefined
      ? liveRecord(working, META)
      : liveRecord(
          [...working, { ...held, type: 'message_queued', messageId: 'q_1' } as TranscriptEvent],
          { ...META, queued: [{ ...held, text: waiting, id: 'q_1', since: 1_700_000_000_000 }] },
        )
  const m = mount(
    ConversationPane,
    paneProps({
      record,
      cwd: '/work',
      draft,
      onSend: (text: string, intent: string) => sends.push({ text, intent }),
      onInterrupt: () => (interrupts += 1),
    }),
    { width: 972, height: 900 },
  )
  await nextTick()
  await drawnReady()
  const buttonsIn = (part: string): string[] =>
    [...m.host.querySelectorAll<HTMLElement>(`${part} button`)]
      .filter(visible)
      .map((one) => `${one.dataset.cy ?? ''}: ${one.textContent.replace(/\s+/g, ' ').trim()}`)
  return { m, sends, interrupts: () => interrupts, buttonsIn }
}

it.each(['hello', 'stop', 'Stop!', 'arrête'])('"%s" in the box is a message', async (words) => {
  const { m, sends, interrupts, buttonsIn } = await pane(words)
  expect(buttonsIn('.composer .actions').slice(-3)).toEqual([
    `queue-prompt: Queue ${sendKeyLabel(navigator.platform)}`,
    'interrupt-send-prompt: Stop and send',
    'interrupt-session: ',
  ])
  expect(m.q('composer-hint').textContent?.trim()).toMatch(/finishes\. Esc stops the agent\.$/)
  expect(m.q('interrupt-session').title).toBe('Stop')
  const stopAndSend = m.q('interrupt-send-prompt')
  expect(stopAndSend.title).toContain(`(${interruptKeyLabel(navigator.platform)})`)
  stopAndSend.click()
  await nextTick()
  await drawnReady()
  expect(sends).toEqual([{ text: words, intent: 'interrupt' }])
  expect(interrupts()).toBe(0)
})

it.each(['hello', 'stop'])('"%s" that waits can be cancelled', async (words) => {
  const { buttonsIn } = await pane('', words)
  expect(buttonsIn('.msg.queued')).toEqual(['cancel-queued: Cancel it'])
})
