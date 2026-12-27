import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import { META, mount, paneProps, record, windowCleanup } from './harness'

afterEach(windowCleanup())

const header = (liveness: object, onCheckStatus = vi.fn()) => {
  mount(SessionHeader, {
    session: { ...META, liveness: { state: 'live', since: 0, ...liveness } },
    status: 'working',
    facets: { doing: 'working' },
    onCheckStatus,
  })
  return onCheckStatus
}

it('a disconnected conversation says so, and Check again asks the server', async () => {
  const checkStatus = header({ state: 'disconnected' })
  await expect.element(page.getByText('Disconnected.', { exact: true })).toBeVisible()
  const button = document.querySelector<HTMLElement>('.header-state .bb-button')!
  const box = button.getBoundingClientRect()
  console.log('header-hit',JSON.stringify({width:window.innerWidth,height:window.innerHeight,rect:box.toJSON(), parent:button.parentElement?.getBoundingClientRect().toJSON(), hit:document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.className}))
  await page.getByRole('button', { name: 'Check again', exact: true }).click()
  expect(checkStatus).toHaveBeenCalledOnce()
})

it('keeps the disconnection and its action visible beside a long connection name', async () => {
  await page.viewport(796, 808)
  const name = 'A long connection name '.repeat(10).trim()
  const id = 'a-connection'
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerConnections: async () => [{ provider: META.provider, id, name }],
    },
  }
  const check = vi.fn()
  const m = mount(
    SessionHeader,
    {
      session: { ...META, connectionId: id, liveness: { state: 'disconnected', since: 0 } },
      drawerOpen: true,
      status: 'working',
      facets: { doing: 'working' },
      archive: async () => null,
      onCheckStatus: check,
    },
    { width: 436 },
  )
  m.host.style.flexDirection = 'column'
  await expect.poll(() => m.q('provider-chip').textContent).toContain(name)
  const retry = page.getByRole('button', { name: 'Check again', exact: true })
  for (const label of [page.getByText('Disconnected.', { exact: true }), retry]) {
    const el = label.element()
    const box = el.getBoundingClientRect()
    expect(
      el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
    ).toBe(true)
    expect(box.right).toBeLessThanOrEqual(m.q('session-header').getBoundingClientRect().right)
  }
  await retry.click()
  expect(check).toHaveBeenCalledOnce()
})

it('floats below the header when a 912 px window also has the expanded rail and Check again', async () => {
  await page.viewport(912, 808)
  const r = record([])
  r.meta = { ...META, liveness: { ...META.liveness, state: 'disconnected', since: 0 } }
  const check = vi.fn()
  const m = mount(
    ConversationPane,
    paneProps({
      record: r,
      drawerOpen: true,
      drawerTab: 'info',
      archive: async () => null,
      onCheckStatus: check,
    }),
    { width: 912 - 251.68, height: 808 },
  )
  await nextTick()
  const handle = m.q('drawer-divider')
  const panel = () => m.q('session-drawer').getBoundingClientRect()
  const edge = panel()
  expect(document.elementFromPoint(edge.left, edge.top + edge.height / 2)).toBe(handle)
  handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
  await nextTick()
  expect(panel().width).toBe(560)
  const bar = m.q('session-header').getBoundingClientRect()
  expect(m.q('session-drawer').getBoundingClientRect().top).toBeGreaterThanOrEqual(bar.bottom)
  const retry = page.getByRole('button', { name: 'Check again', exact: true })
  const button = retry.element().getBoundingClientRect()
  expect(button.right).toBeLessThan(m.q('toggle-session-panel').getBoundingClientRect().left)
  await retry.click()
  expect(check).toHaveBeenCalledOnce()
})

it('Stop requested stays on the header until the server confirms it', async () => {
  header({ state: 'disconnected', stopRequested: true })
  await expect.element(page.getByText('Stop requested', { exact: true })).toBeVisible()
})

it('a connected conversation shows neither', async () => {
  header({ state: 'live' })
  await expect.element(page.getByText('Disconnected.', { exact: true })).not.toBeInTheDocument()
  await expect.element(page.getByText('Stop requested', { exact: true })).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('button', { name: 'Check again', exact: true }))
    .not.toBeInTheDocument()
})

it('the conversation below stays where it is when its server is lost and comes back', () => {
  const props = { status: 'working', facets: { doing: 'working' } }
  const withServer = (state: string) =>
    h(SessionHeader, { ...props, session: { ...META, liveness: { state, since: 0 } } } as never)
  const { all } = mount(
    defineComponent(() => () => h('div', [withServer('live'), withServer('disconnected')])),
    {},
  )
  const [live, disconnected] = all('session-header').map((one) => one.offsetHeight)
  expect(live).toBeGreaterThan(0)
  expect(disconnected).toBe(live)
})

it('while its server is asked, a conversation says so instead of Disconnected', async () => {
  header({ state: 'disconnected', checking: true })
  await expect.element(page.getByText('Checking…', { exact: true })).toBeVisible()
  await expect.element(page.getByText('Disconnected.', { exact: true })).not.toBeInTheDocument()
  await expect
    .element(page.getByRole('button', { name: 'Check again', exact: true }))
    .not.toBeInTheDocument()
})

it.each([
  { says: { checking: true as const }, words: 'Checking…' },
  { says: {}, words: 'Check again before sending.' },
  {
    says: { detail: "The server didn't answer in time." },
    words: "The server didn't answer in time.",
  },
])(
  'the message field says "$words", and nothing under the header moves the page',
  async ({ says, words }) => {
    const reading = record([{ type: 'status', state: 'idle' }])
    reading.phase = 'recorded'
    reading.meta = {
      ...META,
      liveness: { state: 'disconnected', since: 0, ...says },
    }
    const view = mount(
      ConversationPane,
      paneProps({ record: reading, listedState: { is: 'active' } }),
    )
    await nextTick()
    expect(view.q('send-blocked').textContent).toContain(words)
    expect(view.host.querySelector('.liveness-detail')).toBeNull()
  },
)
