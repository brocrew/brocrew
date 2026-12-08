import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import {
  railFacts,
  type RunningConversation,
} from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providerConditions, readProviderLimit } from '../../src/shared/provider-limit'
import { providersBridge } from '../../look/fixtures/providers'
import { mount, unmountAll, type Mounted } from './harness'

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }

afterEach(async () => {
  unmountAll()
  railFacts().update({ runningConversations: null })
  Reflect.deleteProperty(window, 'api')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

/** Five agents on Claude's subscription, one working and the rest waiting on someone. */
const agents = (working = true): RunningConversation[] =>
  Array.from({ length: 5 }, (_, index) => ({
    sessionId: `fictional-${index}`,
    provider: 'claude',
    connectionId: 'claude:sign-in',
    state:
      working && index === 0
        ? { is: 'active' }
        : { is: 'waiting-on-an-answer', from: 'Ada (the owner of W1.2 · Build the pages)' },
  }))

async function screen(
  warnings: unknown = null,
  noReadings = false,
  width = 1440,
): Promise<Mounted> {
  await page.viewport(width, 900)
  providersBridge()
  if (noReadings) window.api.runtime.providerUsage = async () => ({ claude: [], codex: [] })
  // A saved key too, so there are two connections to move between.
  window.api.runtime.apiKeyStatus = async ({ provider }) => ({
    provider,
    set: true,
    setAt: 1,
    inUse: true,
  })
  const m = mount(
    SettingsScreen,
    { capabilities: null, warnings, clock: Date.now() },
    { width, height: 900 },
  )
  await vi.waitFor(() => expect(m.all('provider-connection').length).toBeGreaterThan(0))
  return m
}
const inBody = <T extends HTMLElement = HTMLElement>(cy: string): T | null =>
  document.querySelector<T>(`[data-cy="${cy}"]`)
const rows = (scope: Element) => scope.querySelectorAll('button[data-cy^="usage-row-"]')

it('warns on the tile of a provider that reported a stop, with no usage reading', async () => {
  const stop = {
    ...readProviderLimit('codex is rate-limited (seven_day)', Date.now())!,
    meaning: { word: 'weekly', used: null, untimed: true },
  }
  const m = await screen({ walls: [providerConditions([stop], Date.now())[0]!] })
  await vi.waitFor(() => expect(m.q('provider-tile-codex').textContent).toContain('at its limit'))
  expect(m.q('provider-tile-claude').textContent).not.toContain('at its limit')
})

it('shows three agents on a connection, and all of them in a drawer', async () => {
  const m = await screen()
  railFacts().update({ runningConversations: agents() })
  await vi.waitFor(() => expect(inBody('connection-more-agents')).not.toBeNull())
  const box = m.q('connection-working')
  expect(rows(box)).toHaveLength(3)
  expect(inBody('connection-more-agents')!.textContent?.trim()).toBe('2 more')
  inBody('connection-more-agents')!.click()
  await vi.waitFor(() => expect(inBody('connection-agents-drawer')).not.toBeNull())
  expect(rows(inBody('connection-agents-drawer')!)).toHaveLength(5)
})

it('shows what a waiting agent waits on in full', async () => {
  const m = await screen()
  railFacts().update({ runningConversations: agents() })
  await vi.waitFor(() => expect(rows(m.q('connection-working'))).toHaveLength(3))
  const words = m.q('connection-working').querySelector<HTMLElement>('.standing')!
  expect(words.textContent).toContain('Ada (the owner of W1.2 · Build the pages)')
  // Nothing between the words and their row cuts any of them off.
  const row = words.closest('button')!
  for (let part: HTMLElement | null = words; part && part !== row; part = part.parentElement) {
    if (part.clientWidth > 0) expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth + 1)
  }
  expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(
    row.getBoundingClientRect().right + 1,
  )
  const box = m.q('connection-working').querySelector<HTMLElement>('.shown')!
  expect(box.scrollHeight).toBeLessThanOrEqual(box.clientHeight + 1)
})

it('shows three idle agents with "2 more" below them', async () => {
  const m = await screen()
  railFacts().update({
    runningConversations: agents(false).map((row) => ({ ...row, state: { is: 'idle' as const } })),
  })
  await vi.waitFor(() => expect(inBody('connection-more-agents')).not.toBeNull())
  const box = m.q('connection-working').querySelector<HTMLElement>('.shown')!
  expect(rows(box)).toHaveLength(3)
  expect(box.scrollHeight).toBeLessThanOrEqual(box.clientHeight + 1)
  expect(box.contains(inBody('connection-more-agents'))).toBe(false)
  expect(inBody('connection-more-agents')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    box.getBoundingClientRect().bottom - 1,
  )
})

it('shows usage first, then the agents, on a subscription and on a key', async () => {
  const m = await screen()
  railFacts().update({ runningConversations: agents() })
  const shown = () =>
    m
      .all('provider-connection')
      .find((one) => !one.classList.contains('away') && one.offsetParent !== null)!
  const box = (cy: string) => shown().querySelector(`[data-cy="${cy}"]`)!.getBoundingClientRect()
  const inOrder = () =>
    expect(box('connection-working').top).toBeGreaterThanOrEqual(box('connection-usage').bottom)
  await vi.waitFor(() => expect(m.all('connection-row').length).toBeGreaterThan(1))
  inOrder()
  const first = box('connection-usage').top
  m.all('connection-row')[1]!.click()
  await vi.waitFor(() => expect(shown().textContent).toContain('No usage to show'))
  expect(box('connection-usage').top).toBeCloseTo(first, 0)
  inOrder()
})

it('says of a subscription with no reading what the usage panel says', async () => {
  const m = await screen(null, true)
  railFacts().update({ runningConversations: agents() })
  const shown = () =>
    m
      .all('provider-connection')
      .find((one) => !one.classList.contains('away') && one.offsetParent !== null)!
  const said = () => shown().querySelector('[data-cy="connection-usage"]')!.textContent?.trim()
  await vi.waitFor(() => expect(said()).toBe('Usage not read yet'))
  m.all('connection-row')[1]!.click()
  await vi.waitFor(() => expect(said()).toBe('No usage to show'))
})

it.each([1440, 1024])(
  'keeps the buttons in place while agents start, go idle and stop, at %i wide',
  async (width) => {
    const m = await screen(null, false, width)
    const shown = () =>
      m
        .all('provider-connection')
        .find((one) => !one.classList.contains('away') && one.offsetParent !== null)!
    const places = () =>
      [...shown().querySelectorAll('.pane-actions button')].map((button) => {
        const box = button.getBoundingClientRect()
        return `${button.textContent?.trim()} at ${Math.round(box.left)},${Math.round(box.top)}`
      })
    const now = async (list: RunningConversation[], drawn: number) => {
      railFacts().update({ runningConversations: list })
      await vi.waitFor(() => expect(rows(shown())).toHaveLength(drawn))
      await new Promise((done) => setTimeout(done, 100))
      return places()
    }
    const none = await now([], 0)
    expect(none.join()).toContain('Rename')
    expect(await now(agents(false), 3)).toEqual(none)
    expect(await now(agents(), 3)).toEqual(none)
    const idle = agents(false).map((row) => ({ ...row, state: { is: 'idle' as const } }))
    expect(await now(idle, 3)).toEqual(none)
    expect(await now([], 0)).toEqual(none)
  },
)

it('keeps the buttons in place while the running list loads', async () => {
  const m = await screen(null, true)
  const rename = () => m.q('connection-edit').getBoundingClientRect().top
  await new Promise((done) => setTimeout(done, 300))
  const before = rename()
  railFacts().update({ runningConversations: agents() })
  await vi.waitFor(() => expect(rows(m.q('connection-working'))).toHaveLength(3))
  expect(rename()).toBeCloseTo(before, 0)
})

it.each([
  ['agents', 'connection-more-agents', 'connection-agents-drawer'],
  ['models', 'provider-models-all', 'provider-models-sheet'],
])('keeps the %s drawer open when the sign-in answer changes', async (_, opener, drawer) => {
  const listeners: ((message: { what: string; provider: string }) => void)[] = []
  let account = 'first@example.test'
  providersBridge()
  window.api.runtime.onProvidersChanged = ((listen: (typeof listeners)[number]) => {
    listeners.push(listen)
    return () => {}
  }) as never
  const check = vi.fn(async () => ({
    state: 'usable' as const,
    login: 'account' as const,
    account,
    expiresAt: null,
  }))
  const runtime = window.api.runtime
  runtime.checkProviderAuth = check
  await page.viewport(1440, 900)
  const m = mount(
    SettingsScreen,
    { capabilities: null, warnings: null, clock: Date.now() },
    { width: 1440, height: 900 },
  )
  await vi.waitFor(() => expect(m.all('provider-connection').length).toBeGreaterThan(0))
  railFacts().update({ runningConversations: agents() })
  await vi.waitFor(() => expect(inBody(opener)).not.toBeNull())
  inBody(opener)!.click()
  await vi.waitFor(() => expect(inBody(drawer)).not.toBeNull())
  const opened = inBody(drawer)
  account = 'second@example.test'
  const asked = check.mock.calls.length
  for (const listen of listeners) listen({ what: 'login', provider: 'claude' })
  await vi.waitFor(() => expect(check.mock.calls.length).toBeGreaterThan(asked))
  await new Promise((done) => setTimeout(done, 300))
  expect(inBody(drawer)).toBe(opened)
})
