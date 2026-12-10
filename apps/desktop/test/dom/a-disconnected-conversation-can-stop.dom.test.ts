import { afterEach, expect, it } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { META, mount, paneProps, record, unmountAll } from './harness'

afterEach(unmountAll)

function working(state: 'live' | 'disconnected') {
  const r = record([{ type: 'status', state: 'working' }] as never)
  r.meta = { ...META, liveness: { ...META.liveness, state, since: 0 } }
  const asked: string[] = []
  const view = mount(
    ConversationPane,
    paneProps({ record: r, onInterrupt: () => asked.push('stop') }),
    { width: 1200 },
  )
  return { view, asked }
}

it.each(['disconnected', 'live'] as const)('Stop asks the host while the link is %s', (state) => {
  const { view, asked } = working(state)
  ;(view.q('interrupt-session') as HTMLButtonElement).click()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(asked).toEqual(['stop', 'stop'])
})
