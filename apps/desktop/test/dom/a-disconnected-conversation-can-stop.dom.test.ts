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

it('says once that its server is away, and nothing of what the agent was doing', () => {
  const r = record([
    { type: 'status', state: 'working' },
    { type: 'activity', phase: 'waiting' },
  ] as never)
  r.meta = { ...META, liveness: { ...META.liveness, state: 'disconnected', since: 0 } }
  r.agentState = { is: 'disconnected' }
  const { host, all } = mount(ConversationPane, paneProps({ record: r }), { width: 1200 })
  const header = host.querySelector('.session-header')!
  expect(header.textContent!.match(/disconnected/gi)).toHaveLength(1)
  expect(header.textContent).not.toMatch(/waiting/i)
  expect(all('session-status')).toHaveLength(0)
})
