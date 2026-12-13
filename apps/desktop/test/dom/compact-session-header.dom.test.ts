import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import { META, mount, unmountAll } from './harness'

afterEach(unmountAll)

it('keeps the shared title, standing and panel action in a narrow compact header', async () => {
  const props = {
    session: META,
    status: 'idle' as const,
    facets: { doing: 'idle' as const, being: 'live' as const },
  }
  const full = mount(SessionHeader, props, { width: 390, height: 250 })
  const compact = mount(SessionHeader, { ...props, compact: true }, { width: 390, height: 250 })
  full.host.style.flexDirection = 'column'
  compact.host.style.flexDirection = 'column'
  await nextTick()
  const fullBar = full.q('session-header')
  const compactBar = compact.q('session-header')
  expect(compact.q('conversation-title').textContent).toBe(full.q('conversation-title').textContent)
  expect(compact.q('session-status').textContent).toBe(full.q('session-status').textContent)
  expect(compactBar.querySelectorAll('.conversation-row')).toHaveLength(1)
  expect(compactBar.getBoundingClientRect().height).toBeLessThan(
    fullBar.getBoundingClientRect().height,
  )
  expect(compactBar.scrollWidth).toBeLessThanOrEqual(compactBar.clientWidth)
  let toggles = 0
  const action = mount(
    SessionHeader,
    { ...props, compact: true, onToggleDrawer: () => toggles++ },
    { width: 390, height: 250 },
  )
  action.host.style.flexDirection = 'column'
  action.q('toggle-session-panel').click()
  expect(toggles).toBe(1)
})
