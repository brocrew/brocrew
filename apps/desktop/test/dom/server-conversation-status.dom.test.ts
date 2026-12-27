import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { META, mount, paneProps, record, windowCleanup } from './harness'

afterEach(windowCleanup())
afterEach(() => localStorage.removeItem('brobot2.drawerWidth'))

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

async function disconnectedHeader(connection?: string, over: object = {}) {
  await page.viewport(860, 840)
  const id = 'a-connection'
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections: async () =>
        connection === undefined ? [] : [{ provider: META.provider, id, name: connection }],
    },
  }
  const m = mount(
    SessionHeader,
    {
      session: {
        ...META,
        ...(connection === undefined ? {} : { connectionId: id }),
        liveness: { state: 'disconnected', since: 0 },
      },
      drawerOpen: true,
      status: 'idle',
      facets: { doing: 'idle' },
      archive: async () => null,
      ...over,
    },
    { width: 436 },
  )
  m.host.style.flexDirection = 'column'
  await expect
    .poll(() => m.q('provider-chip').textContent?.trim())
    .toBe(connection === undefined ? 'Claude' : `Claude · ${connection}`)
  const chip = m.q('provider-chip')
  return {
    m,
    row: chip.closest<HTMLElement>('.header-state')!,
    chip,
    dot: chip.querySelector<HTMLElement>('.dot')!,
    provider: chip.querySelector<HTMLElement>('.provider-label')!,
    connection: chip.querySelector<HTMLElement>('.connection-name')!,
  }
}
const cut = (el: HTMLElement) => el.scrollWidth > el.clientWidth

it('leaves the provider its whole name and its dot beside Check again and an open panel', async () => {
  const { row, chip, dot, provider } = await disconnectedHeader()
  // The room an 860 px window leaves with the panel docked and both buttons at the end.
  row.style.width = '306px'
  expect(provider.clientWidth).toBeGreaterThan(30)
  expect(cut(provider)).toBe(false)
  expect(provider.getBoundingClientRect().right).toBeLessThanOrEqual(
    chip.getBoundingClientRect().right + 0.5,
  )
  expect(dot.getBoundingClientRect().width).toBe(5)
})

it.each([undefined, 'Garden server'])(
  'starts the provider’s name beside the picture and Check again where the panel is open at 860 px (%s)',
  async (connection) => {
    const { row, chip, dot, provider } = await disconnectedHeader(connection)
    expect(dot.getBoundingClientRect().width).toBe(5)
    // Three letters and the dots, at least.
    expect(provider.clientWidth).toBeGreaterThanOrEqual(28)
    expect(getComputedStyle(provider).textOverflow).toBe('ellipsis')
    expect(provider.getBoundingClientRect().right).toBeLessThanOrEqual(
      chip.getBoundingClientRect().right + 0.5,
    )
    expect(chip.title).toContain('Claude')
    // Nothing else in the line is cut for it.
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
    for (const words of ['Disconnected.', 'Check again', 'Ask'])
      expect(row.textContent).toContain(words)
  },
)

it.each([
  { says: 'Needs you', over: { facets: { doing: 'idle', needing: 'permission' } } },
  {
    says: 'Waiting on you',
    over: {
      ownWait: {
        label: 'W1',
        word: 'waiting on you',
        brief: 'waiting on you',
        detail: 'waiting on you: a price',
      },
    },
  },
])('keeps "$says" whole in that header', async ({ says, over }) => {
  const { m } = await disconnectedHeader('Garden server', over)
  const state = m.q('session-status')
  const box = (one: Element) => one.getBoundingClientRect()
  expect(state.textContent?.trim()).toBe(says)
  expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth + 1)
  expect(box(state).top).toBeLessThan(box(m.q('conversation-title')).bottom - 1)
  expect(box(m.q('conversation-title')).right).toBeLessThanOrEqual(box(state).left)
  expect(box(state).right).toBeLessThanOrEqual(box(m.q('conversation-more')).left)
})

it('ends the names in dots when there is no room, the connection’s before the provider’s', async () => {
  const { row, chip, dot, provider, connection } = await disconnectedHeader('Garden server')
  row.style.width = '600px'
  expect([cut(provider), cut(connection)]).toEqual([false, false])

  const seen = new Set<string>()
  for (let width = 600; width >= 200; width -= 2) {
    row.style.width = `${String(width)}px`
    // Narrower than this there is room for no name.
    if (chip.clientWidth < 36) break
    const edge = chip.getBoundingClientRect().right + 0.5
    for (const name of [provider, connection]) {
      expect(name.getBoundingClientRect().right, `${name.className} at ${width}`).toBeLessThan(edge)
      expect(getComputedStyle(name).textOverflow).toBe('ellipsis')
    }
    expect(dot.getBoundingClientRect().width).toBe(5)
    if (cut(provider)) {
      seen.add('provider')
      expect(connection.clientWidth, `the connection at ${width}`).toBeLessThanOrEqual(1)
    } else if (cut(connection)) seen.add('connection')
  }
  expect([...seen]).toEqual(['connection', 'provider'])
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
