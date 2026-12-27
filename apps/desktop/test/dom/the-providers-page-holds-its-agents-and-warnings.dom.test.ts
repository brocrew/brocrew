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
import { words } from './usage-cards'

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }

afterEach(async () => {
  unmountAll()
  railFacts().update({ runningConversations: null })
  Reflect.deleteProperty(window, 'api')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

/** Agents on Claude's subscription, one working and the rest waiting on someone. */
const agents = (working = true, count = 5): RunningConversation[] =>
  Array.from({ length: count }, (_, index) => ({
    sessionId: `fictional-${index}`,
    provider: 'claude',
    connectionId: 'claude:sign-in',
    state:
      working && index === 0
        ? { is: 'active' }
        : { is: 'waiting-on-an-answer', from: 'Ada (the owner of W1.2 · Build the pages)' },
  }))

const idle = (count: number): RunningConversation[] =>
  agents(false, count).map((row) => ({ ...row, state: { is: 'idle' as const } }))

async function screen(
  warnings: unknown = null,
  noReadings = false,
  width = 1440,
  height = 900,
): Promise<Mounted> {
  await page.viewport(width, height)
  providersBridge()
  if (noReadings)
    window.api.runtime.providerUsage = async () => ({ claude: [], codex: [], opencode: [] })
  // The first model of each list reports its effort levels; the others say nothing of theirs.
  const { modelList } = window.api.runtime
  window.api.runtime.modelList = async (input) => {
    const list = await modelList(input)
    const efforts = ['low', 'high'].map((id) => ({ id, label: id }))
    const models = list.models.map((row, at) => (at === 0 ? { ...row, efforts } : row))
    return { ...list, models }
  }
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
    { width, height },
  )
  await vi.waitFor(() => expect(m.all('provider-connection').length).toBeGreaterThan(0))
  return m
}
const inBody = <T extends HTMLElement = HTMLElement>(cy: string): T | null =>
  document.querySelector<T>(`[data-cy="${cy}"]`)
/** The rows a person sees: one with no room is behind "N more". */
const rows = (scope: Element) =>
  [...scope.querySelectorAll<HTMLElement>('button[data-cy^="usage-row-"]')].filter(
    (row) => getComputedStyle(row).visibility !== 'hidden',
  )

/** What the open connection draws of ten agents, once the drawing has settled. */
async function drawn(m: Mounted, list: RunningConversation[]) {
  railFacts().update({ runningConversations: list })
  await vi.waitFor(() => expect(rows(m.q('connection-working')).length).toBeGreaterThan(0))
  await new Promise((done) => setTimeout(done, 200))
  const area = m.q('connection-working')
  const seen = rows(area)
  const more = area.querySelector<HTMLElement>('[data-cy="connection-more-agents"]')
  return { area, seen, more }
}

it('draws the shared working count for a turn that needs a person', async () => {
  const list = agents(false, 2)
  list[0] = { ...list[0]!, state: { is: 'needs-you', working: true } }
  railFacts().update({ runningConversations: list })
  const m = await screen()
  await vi.waitFor(() => expect(words(m.q('connection-agents'))).toContain('2 agents · 1 working'))
  expect(m.q('connection-agents').querySelector('[data-working-count]')?.textContent?.trim()).toBe(
    '1 working',
  )
})

it('warns on the tile of a provider that reported a stop, with no usage reading', async () => {
  const stop = {
    ...readProviderLimit('codex is rate-limited (seven_day)', Date.now())!,
    meaning: { word: 'weekly', used: null, untimed: true },
  }
  const m = await screen({ walls: [providerConditions([stop], Date.now())[0]!] })
  await vi.waitFor(() => expect(m.q('provider-tile-codex').textContent).toContain('at its limit'))
  expect(m.q('provider-tile-claude').textContent).not.toContain('at its limit')
})

it.each([860, 1320])('wraps a long state inside its list at %i px', async (width) => {
  const m = await screen(null, false, width)
  const from = 'BroBot (the owner of W1.1.2 · Get the photo of the shop before Friday)'
  const list = idle(3)
  list[1] = { ...list[1]!, state: { is: 'waiting-on-an-answer', from } }
  const { area, seen } = await drawn(m, list)
  const edge = area.getBoundingClientRect().right + 0.5
  const long = seen.find((row) => row.textContent?.includes('before Friday'))!
  for (const cell of [...area.querySelectorAll('.labels > *'), ...long.children])
    expect(cell.getBoundingClientRect().right, words(cell)).toBeLessThanOrEqual(edge)
  const who = long.querySelector<HTMLElement>('.who')!
  expect(who.scrollWidth).toBeLessThanOrEqual(who.clientWidth)
  for (let box = area; box !== m.host; box = box.parentElement!)
    expect(box.scrollWidth, box.className).toBeLessThanOrEqual(box.clientWidth + 1)
})

it.each([
  [800, 900],
  [1024, 900],
  [1440, 900],
  [1728, 1117],
  [2560, 1440],
])(
  'shows every agent row that fits, with "N more" directly under the last, at %i × %i',
  async (width, height) => {
    const m = await screen(null, false, width, height)
    const { area, seen, more } = await drawn(m, idle(40))
    expect(seen.length).toBeGreaterThan(3)
    const last = seen.at(-1)!.getBoundingClientRect().bottom
    expect(more!.textContent?.trim()).toBe(`${40 - seen.length} more`)
    expect(more!.getBoundingClientRect().top - last).toBeGreaterThanOrEqual(-1)
    expect(more!.getBoundingClientRect().top - last).toBeLessThanOrEqual(12)
    // Nothing is cut and nothing scrolls.
    const box = area.querySelector<HTMLElement>('.shown')!
    expect(box.scrollHeight).toBeLessThanOrEqual(box.clientHeight + 1)
    expect(more!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      box.getBoundingClientRect().bottom + 1,
    )
    more!.click()
    await vi.waitFor(() => expect(inBody('connection-agents-drawer')).not.toBeNull())
    expect(rows(inBody('connection-agents-drawer')!)).toHaveLength(40)
  },
)

it('shows each model with the efforts it reports, and the way to the whole list', async () => {
  const m = await screen()
  const shown = () => m.q('provider-models-fold')
  await vi.waitFor(() => expect(shown().querySelectorAll('li.model').length).toBeGreaterThan(1))
  const [reports, silent] = shown().querySelectorAll('li.model')
  expect(reports!.querySelector('.model-efforts')!.textContent).toBe('low · high')
  expect(silent!.querySelector('.model-efforts')).toBeNull()
  shown().querySelector<HTMLElement>('[data-cy="provider-models-all"]')!.click()
  await vi.waitFor(() => expect(inBody('provider-models-sheet')).not.toBeNull())
})

it('shows more rows in a taller window, and no "N more" when all fit', async () => {
  const short = (await drawn(await screen(), idle(40))).seen.length
  unmountAll()
  railFacts().update({ runningConversations: null })
  const tall = await screen(null, false, 2560, 1440)
  expect((await drawn(tall, idle(40))).seen.length).toBeGreaterThan(short)
  const ten = await drawn(tall, idle(10))
  expect(ten.seen).toHaveLength(10)
  expect(ten.more).toBeNull()
})

it('shows what a waiting agent waits on in full', async () => {
  const m = await screen()
  railFacts().update({ runningConversations: agents() })
  await vi.waitFor(() => expect(rows(m.q('connection-working')).length).toBeGreaterThan(2))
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
    const now = async (list: RunningConversation[], some: boolean) => {
      railFacts().update({ runningConversations: list })
      await vi.waitFor(() => expect(rows(shown()).length > 0).toBe(some))
      await new Promise((done) => setTimeout(done, 200))
      return places()
    }
    const none = await now([], false)
    expect(none.join()).toContain('Rename')
    expect(await now(agents(false, 12), true)).toEqual(none)
    expect(await now(agents(true, 3), true)).toEqual(none)
    expect(await now(idle(40), true)).toEqual(none)
    expect(await now([], false)).toEqual(none)
  },
)

it('keeps the buttons in place while the running list loads', async () => {
  const m = await screen(null, true)
  const rename = () => m.q('connection-edit').getBoundingClientRect().top
  await new Promise((done) => setTimeout(done, 300))
  const before = rename()
  railFacts().update({ runningConversations: agents() })
  await vi.waitFor(() => expect(rows(m.q('connection-working')).length).toBeGreaterThan(0))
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
  railFacts().update({ runningConversations: agents(true, 30) })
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
