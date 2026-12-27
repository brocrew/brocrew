import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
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

it.each([320, 390])('keeps Back and a two-line title in one header at %i px', async (width) => {
  let returns = 0
  const shown = mount(
    SessionHeader,
    {
      session: META,
      status: 'idle',
      facets: { doing: 'idle', being: 'live' },
      desktopActions: false,
      compact: true,
      agentName: 'Site builder',
      fallbackTitle: 'Tidy the landing page header and make the logo larger on small screens',
      goBack: () => returns++,
    },
    { width, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  await nextTick()
  const bar = shown.q('session-header')
  expect(bar.querySelector('.header-agent-name')?.textContent).toContain('Site builder')
  expect(bar.querySelector('[data-cy="provider-chip"]')).toBeNull()
  expect(
    bar.getBoundingClientRect().height,
    JSON.stringify(
      Array.from(
        bar.querySelectorAll(
          '.conversation-row, .header-state, .header-acts, .header-title, .agent-standing',
        ),
      ).map((one) => ({
        part: one.className,
        height: one.getBoundingClientRect().height,
        display: getComputedStyle(one).display,
      })),
    ),
  ).toBeLessThanOrEqual(72)
  const title = shown.q('conversation-title')
  const back = bar.querySelector<HTMLButtonElement>('.header-back')!
  expect(bar.querySelectorAll('.conversation-row')).toHaveLength(1)
  expect(back.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  const lineHeight = parseFloat(getComputedStyle(title).lineHeight)
  expect(title.getBoundingClientRect().height).toBeGreaterThan(lineHeight)
  expect(title.getBoundingClientRect().height).toBeLessThanOrEqual(2 * lineHeight + 1)
  expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
  back.click()
  expect(returns).toBe(1)
})

it('keeps pending settings and approval feedback in the Back header', async () => {
  const shown = mount(
    SessionHeader,
    {
      session: {
        ...META,
        pendingApprovalMode: 'auto',
        settings: { ...META.settings, pendingModel: { value: 'next-model' } },
      },
      status: 'idle',
      facets: { doing: 'idle', being: 'live' },
      desktopActions: false,
      compact: true,
      goBack: () => {},
    },
    { width: 390, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  await nextTick()
  expect(shown.q('live-settings-pending').textContent).toContain('next-model requested')
  expect(shown.q('session-approval-next').textContent).toContain('Auto next message')
})

it.each([
  { more: 2, suffix: ' (and 2 more)' },
  { ended: 'answered' as const, suffix: ' (answered)' },
])('keeps work qualifiers while shortening only the compact title: $suffix', async (qualifier) => {
  const { suffix, ...rest } = qualifier
  const named = { label: 'W5', title: 'Build the menu page', ...rest }
  const props = {
    session: META,
    status: 'idle' as const,
    facets: { doing: 'idle' as const, being: 'live' as const },
    named,
  }
  const full = mount(SessionHeader, props, { width: 1000, height: 250 })
  const compact = mount(SessionHeader, { ...props, compact: true }, { width: 390, height: 250 })
  await nextTick()
  expect(full.q('conversation-title').textContent).toBe(`W5 · Build the menu page${suffix}`)
  expect(compact.q('conversation-title').textContent).toBe(`Build the menu page${suffix}`)
})

it.each([320, 390])('a long agent name leaves the state readable at %i px', async (width) => {
  const shown = mount(
    SessionHeader,
    {
      session: META,
      status: 'idle',
      facets: { doing: 'idle', being: 'live' },
      desktopActions: false,
      compact: true,
      agentName: 'Operations and infrastructure monitoring',
      goBack: () => {},
    },
    { width, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  await nextTick()
  const state = shown.q('session-status')
  expect(state.textContent).toContain('Idle')
  expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth)
  const name = shown.host.querySelector<HTMLElement>('.header-agent-name')!
  expect(name.getClientRects()).toHaveLength(1)
  expect(name.clientHeight).toBeLessThan(2 * parseFloat(getComputedStyle(name).fontSize))
})

it('Back and the line below the name take the bar’s own colours where the page is light', async () => {
  const page = document.documentElement
  const theme = page.dataset.theme
  page.dataset.theme = 'defined'
  try {
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'working',
        facets: { doing: 'working', being: 'live' },
        activity: { text: 'running Bash' },
        lastReportAt: 1_700_000_000_000,
        desktopActions: false,
        compact: true,
        goBack: () => {},
      } as never,
      { width: 390, height: 250 },
    )
    const bar = shown.q('session-header')
    const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const light = (colour: string): number => {
      paint.fillStyle = colour
      paint.fillRect(0, 0, 1, 1)
      const [r, g, b] = paint.getImageData(0, 0, 1, 1).data
      return 0.3 * r! + 0.6 * g! + 0.1 * b!
    }
    const onTheBar = ['.header-back', '.now-at', '[data-cy="shelf-now"] .label']
    shown.host.dataset.chatTheme = 'light'
    await nextTick()
    const behind = light(getComputedStyle(bar).backgroundColor)
    expect(behind).toBeLessThan(60)
    for (const part of onTheBar)
      expect(light(getComputedStyle(bar.querySelector(part)!).color), part).toBeGreaterThan(150)
  } finally {
    if (theme === undefined) delete page.dataset.theme
    else page.dataset.theme = theme
  }
})

it('trims the desktop header from 800 px while keeping its provider and focused action', async () => {
  await page.viewport(860, 840)
  try {
    const shown = mount(
      SessionHeader,
      { session: META, status: 'idle', facets: { doing: 'idle' }, onToggleDrawer: () => {} },
      { width: 700, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    const header = shown.q('session-header')
    const provider = shown.q('provider-chip')
    const action = shown.q('toggle-session-panel')
    expect(getComputedStyle(header).padding).toBe('8px 20px')
    action.focus()

    await page.viewport(799, 840)
    expect(getComputedStyle(header).paddingTop).toBe('20px')
    expect(document.activeElement).toBe(action)
    expect(shown.q('provider-chip')).toBe(provider)
  } finally {
    await page.viewport(1200, 808)
  }
})

it.each([
  [860, 560],
  [1320, 1020],
])('keeps rename and Check again pressable at a window width of %i px', async (width, room) => {
  await page.viewport(width, 840)
  try {
    const onCheckStatus = vi.fn()
    const liveness = ref<typeof META.liveness>({ state: 'live', since: 0 })
    const Fixture = defineComponent({
      setup: () => () =>
        h(SessionHeader, {
          session: { ...META, liveness: liveness.value },
          status: 'idle',
          facets: { doing: 'idle', disconnected: liveness.value.state === 'disconnected' },
          fallbackTitle: 'Bakery opening hours, delivery collection and the weekend menu',
          rename: vi.fn(),
          onCheckStatus,
        }),
    })
    const shown = mount(Fixture, {}, { width: room, height: 250 })
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const header = shown.q('session-header')
    const height = () => header.getBoundingClientRect().height
    const connectedHeight = height()

    liveness.value = { state: 'disconnected', since: 0 }
    await nextTick()
    expect(height()).toBe(connectedHeight)

    const rename = shown.q('conversation-title-rename')
    const retry = page.getByRole('button', { name: 'Check again', exact: true })
    const name = rename.getBoundingClientRect()
    const button = retry.element().getBoundingClientRect()
    expect(name.bottom).toBeLessThanOrEqual(button.top)
    expect(rename.contains(document.elementFromPoint(name.left + 8, name.bottom - 2))).toBe(true)
    await retry.click()
    expect(onCheckStatus).toHaveBeenCalledOnce()

    liveness.value = { state: 'disconnected', since: 0, checking: true }
    await nextTick()
    expect(height()).toBe(connectedHeight)
    await expect.element(retry).not.toBeInTheDocument()
  } finally {
    await page.viewport(1200, 808)
  }
})

it('keeps a short desktop name and its edit pencil beside long conversation details', async () => {
  await page.viewport(860, 840)
  try {
    const title = ref('New bakery notes')
    const Fixture = defineComponent({
      setup: () => () =>
        h(SessionHeader, {
          session: META,
          status: 'idle',
          facets: { doing: 'idle' },
          identity: {
            conversation: META.sessionId,
            address: 'W1.123.456.789.101.112',
            title: title.value,
            author: { kind: 'person' },
          },
          rename: vi.fn(),
        }),
    })
    const shown = mount(Fixture, {}, { width: 620, height: 250 })
    shown.host.style.flexDirection = 'column'
    await nextTick()

    const edit = shown.q('conversation-title-rename')
    const words = edit.querySelector<HTMLElement>('.title-words')!
    const pencil = edit.querySelector<HTMLElement>('.title-edit-mark')!
    expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth)

    title.value = 'Bakery opening hours and the weekend menu for the Market Street shop'
    await nextTick()
    expect(words.scrollWidth).toBeGreaterThan(words.clientWidth)
    expect(pencil.getBoundingClientRect().right).toBeLessThanOrEqual(
      edit.getBoundingClientRect().right,
    )
    expect(pencil.getBoundingClientRect().width).toBeGreaterThan(0)
    await page.getByRole('button', { name: `Rename ${title.value}` }).click()
    expect(document.activeElement).toBe(shown.q('conversation-title-input'))
    await page.getByRole('textbox', { name: 'Conversation title' }).press('Escape')

    await page.viewport(1600, 840)
    shown.host.style.width = '1060px'
    const wideTitle = shown
      .q('conversation-title-rename')
      .querySelector<HTMLElement>('.title-words')!
    expect(wideTitle.scrollWidth).toBeLessThanOrEqual(wideTitle.clientWidth)
  } finally {
    await page.viewport(1200, 808)
  }
})
