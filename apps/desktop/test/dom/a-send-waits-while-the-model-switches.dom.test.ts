import { afterEach, expect, it } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { mount, paneProps, record, unmountAll } from './harness'

/** While a pick is unanswered nothing is sent, the words stay, and Stop still stops. */

afterEach(() => unmountAll())

const WORDS = 'A fictional next message.'

function pane(status: 'idle' | 'working', switching: number) {
  const sent: string[] = []
  const stopped: string[] = []
  const open = record([{ type: 'status', state: status } as never])
  open.switching = switching
  if (status === 'working') open.agentState = { is: 'active' }
  const view = mount(
    ConversationPane,
    paneProps({
      record: open,
      draft: WORDS,
      onSend: (text: string) => sent.push(text),
      onInterrupt: () => stopped.push('stop'),
    }),
    { width: 1200 },
  )
  const chord = (shiftKey: boolean): void =>
    void view.q('prompt-input').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    )
  return { view, sent, stopped, chord }
}

it('neither the button nor the keys send, and the words stay', async () => {
  const { view, sent, chord } = pane('idle', 1)
  expect((view.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
  view.q('send-prompt').click()
  chord(false)
  await Promise.resolve()
  expect(sent).toEqual([])
  expect((view.q('prompt-input') as HTMLTextAreaElement).value).toBe(WORDS)
  expect(document.body.textContent).toContain('Switching model…')
})

it('a busy conversation keeps plain Stop, and offers no queue or stop-and-send', async () => {
  const { view, sent, stopped, chord } = pane('working', 1)
  expect((view.q('queue-prompt') as HTMLButtonElement).disabled).toBe(true)
  expect(view.all('interrupt-send-prompt')).toHaveLength(0)
  chord(false)
  chord(true)
  await Promise.resolve()
  expect(sent).toEqual([])
  view.q('interrupt-session').click()
  expect(stopped).toEqual(['stop'])
})

it('sends as ever where no pick is on its way', async () => {
  const { view, sent } = pane('idle', 0)
  view.q('send-prompt').click()
  await Promise.resolve()
  expect(sent).toEqual([WORDS])
})
