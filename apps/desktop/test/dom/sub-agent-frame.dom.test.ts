import { withPaneFacts } from '../lib/pane-facts'
import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import SessionPanel from '../../src/renderer/src/components/SessionPanel.vue'
import CardSection from '../../src/renderer/src/components/CardSection.vue'
import type { RunTarget } from '../../src/renderer/src/lib/panel-runs'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

it('frames the running sub-agent with the same padding as a task card and opens its run', async () => {
  const state = createTranscript()
  applyEvent(state, { type: 'tool_call', id: 'agent-tool', name: 'Agent', summary: 'Read the map' })
  applyEvent(state, {
    type: 'sub_agent',
    agentId: 'map-reader',
    phase: 'started',
    parentToolCallId: 'agent-tool',
    title: 'Read the map',
  })
  const opened: RunTarget[] = []
  const target = { kind: 'agent', id: 'map-reader', label: 'Read the map' }
  const m = mount(
    SessionPanel as never,
    withPaneFacts({
      state,
      facets: { doing: 'idle', being: 'live' },
      who: 'BroBot',
      profile: 'brobot',
      onOpenRun: async (run: RunTarget) => {
        opened.push(run)
        return true
      },
    }),
    { width: 380, height: 700 },
  )
  const reference = mount(CardSection, { icon: '#i-bot' })
  await nextTick()
  const agents = m.q('panel-agents')
  expect(agents.textContent).toContain('Running now')
  expect(agents.textContent).toContain('Read the map')
  const actual = getComputedStyle(agents)
  const expected = getComputedStyle(reference.host.querySelector('section')!)
  expect(parseFloat(actual.paddingLeft)).toBeGreaterThan(0)
  for (const property of [
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'borderTopWidth',
    'borderRadius',
  ] as const)
    expect(actual[property]).toBe(expected[property])
  const row = agents.querySelector<HTMLElement>('[data-cy="panel-row"]')!
  expect(row.getAttribute('aria-disabled')).not.toBe('true')
  expect(row.getAttribute('role')).toBe('button')
  expect(row.tabIndex).toBe(0)
  row.click()
  expect(opened).toEqual([target])
  row.focus()
  expect(document.activeElement).toBe(row)
  await userEvent.keyboard('{Enter}')
  expect(opened).toEqual([target, target])
  await userEvent.keyboard(' ')
  expect(opened).toEqual([target, target, target])
})
