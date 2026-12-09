import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { META, mount, paneProps, record, unmountAll } from './harness'

afterEach(unmountAll)

function open(state: 'live' | 'disconnected') {
  const r = record([{ type: 'status', state: 'idle' }] as never)
  r.meta = { ...META, liveness: { ...META.liveness, state, since: 0 } }
  const sent: unknown[][] = []
  const Host = defineComponent({
    setup: () => () =>
      h(ConversationPane as Component, {
        ...paneProps({ record: r, draft: 'Fictional words to send.' }),
        onSend: (...args: unknown[]) => sent.push(args),
      }),
  })
  return { view: mount(Host, {}, { width: 1200 }), sent }
}

it('Send is dark while the link is down, and says why', () => {
  const { view, sent } = open('disconnected')
  const button = view.q('send-prompt') as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect(view.q('send-blocked').textContent).toContain('Check again before sending.')
  button.click()
  expect(sent).toEqual([])
})

it('the same conversation connected sends as before', () => {
  const { view } = open('live')
  expect((view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  expect(view.all('send-blocked')).toHaveLength(0)
})
