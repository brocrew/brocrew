import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, provide } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderUsageReading, RuntimeBridge } from '../../src/shared/runtime-ipc'
import type { ClientApi } from '../../src/shared/client-api'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import AppTitleBar from '../../src/renderer/src/components/AppTitleBar.vue'
import { railFacts, screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providersBridge, providerConnectionFixtures } from '../../look/fixtures/providers'
import { connectionKindFixtures, localKindFixture } from '../../look/fixtures/connection-reads'
import { mount, unmountAll, visible, type Mounted } from './harness'
import { drawnReady } from './drawn'
import { forgetClientModelLists } from '../../src/renderer/src/client-provider/model-lists'
import {
  launchReadNaming,
  provideIdlePlaceNavigator,
  readSetUpConnections,
  signInConnections,
} from './provider-launch.fixture'
import { connectionCards, openCard, usagePills, windowsIn, words } from './usage-cards'
import { cutsOf } from './drawn'

const HOUR = 3_600_000
const original = { width: window.innerWidth, height: window.innerHeight }
const settle = async () => {
  for (let index = 0; index < 5; index++) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
  await drawnReady()
  await new Promise<void>((done) => requestAnimationFrame(() => done()))
  await nextTick()
}
afterEach(async () => {
  unmountAll()
  forgetClientModelLists()
  vi.restoreAllMocks()
  railFacts().update({ runningConversations: null })
  screenFacts().update({ forest: null, processMemory: new Map(), memoryUnmeasured: null })
  Reflect.deleteProperty(window, 'api')
  await page.viewport(original.width, original.height)
})
const running = (
  provider: Provider,
  connectionId: string | null,
  sessionId = connectionId ?? 'fictional-legacy',
) => ({
  sessionId,
  provider,
  connectionId,
  state: { is: 'active' as const },
})
function reading(
  connectionId: string | undefined,
  usedPercent: number,
  word = 'weekly',
  more: Partial<ProviderUsageReading> = {},
): ProviderUsageReading {
  return {
    ...(connectionId === undefined ? {} : { connectionId }),
    window: word,
    period: {
      word,
      durationMs: word === '5-hour' ? 5 * HOUR : 7 * 24 * HOUR,
      bucket: false,
      bucketName: null,
    },
    usedPercent,
    resetsAt: Date.now() + HOUR,
    at: Date.now(),
    ...more,
  }
}
// A second connection of a provider is a key: the subscription is the provider's built-in one.
const work: ProviderConnection = {
  ...providerConnectionFixtures()[1]!,
  id: 'fictional-claude-work',
  name: 'work account',
}
async function bar(
  runs: (ReturnType<typeof running> | Omit<ReturnType<typeof running>, 'connectionId'>)[],
  usage: Record<Provider, readonly ProviderUsageReading[]>,
  options: {
    width?: number
    metadata?: () => Promise<readonly ProviderConnection[]>
    client?: ClientApi
    beforeMount?: () => void
    /** The connections the screen's launch read names as set up; the sign-ins unless said. */
    setUp?: readonly ProviderConnection[]
  } = {},
) {
  providersBridge()
  window.api.runtime.providerUsage = async () => usage
  window.api.runtime.providerConnections =
    options.metadata ?? (async () => [...providerConnectionFixtures(), work])
  window.api.runtime.providerLaunchChoices = launchReadNaming(
    options.setUp ?? [...signInConnections(), work],
  )
  options.beforeMount?.()
  forgetClientModelLists()
  await readSetUpConnections(options.client)
  railFacts().update({ runningConversations: runs })
  const width = options.width ?? 1180
  await page.viewport(width, 840)
  const Frame = defineComponent({
    setup() {
      provideIdlePlaceNavigator()
      if (options.client) provide(CLIENT_PROVIDERS, options.client)
      return () =>
        h('div', { style: 'display:flex;flex-direction:column;width:100%;height:100%' }, [
          h(AppTitleBar, { info: null, error: null }),
        ])
    },
  })
  const m = mount(Frame, {}, { width, height: 32 })
  await settle()
  return m
}

it('names a running server and a running key once, with no figure for either', async () => {
  const server: ProviderConnection = {
    ...work,
    id: 'fictional-codex-server',
    name: 'Fictional server',
    provider: 'codex',
    sshHost: 'fictional.example',
  }
  const m = await bar(
    [running('claude', work.id), running('codex', server.id)],
    { claude: [], codex: [], opencode: [] },
    { metadata: async () => [work, server] },
  )
  const serverPill = usagePills(m).find((pill) => words(pill).includes(server.name))!
  const keyPill = usagePills(m).find((pill) => words(pill).includes(work.name))!
  expect(serverPill.querySelector('.pill-figure')).toBeNull()
  expect(keyPill.querySelector('.pill-figure')).toBeNull()
  expect(words(keyPill)).not.toContain('API key')
})

it.each([{ listed: true }, { listed: false }])(
  'says no API key for a running connection with no key or sign-in, listed: $listed',
  async ({ listed }) => {
    const local: ProviderConnection = {
      ...work,
      id: 'fictional-claude-local',
      name: 'Fictional model',
      authMethod: 'none',
      credentialSource: 'none',
    }
    // The window reads a provider's kinds once for each client, so this one is its own.
    const client = desktopClient(
      () => window.api.runtime,
      () => window.api?.providerSetup,
    )
    const m = await bar(
      [running('claude', local.id)],
      { claude: [], codex: [], opencode: [] },
      {
        client,
        metadata: async () => [local],
        setUp: listed ? [...signInConnections(), local] : signInConnections(),
        beforeMount: () => {
          window.api.runtime.connectionKinds = async (provider) => [
            ...connectionKindFixtures(provider),
            localKindFixture(provider),
          ]
        },
      },
    )
    const pill = usagePills(m).find((one) => words(one).includes(local.name))!
    expect(words(pill)).not.toContain('API key')
    // Once its kind is known there is no figure to wait for.
    expect(pill.querySelector('.pill-figure') === null).toBe(listed)
  },
)

/** Every card, opened in turn, draws all of its own words inside itself and the window. */
async function expectCardsFit(m: Mounted): Promise<void> {
  const panel = m.q('app-usage-cards')
  const cards = connectionCards(m)
  expect(cards.length).toBeGreaterThan(0)
  for (const drawn of cards) {
    const card = await openCard(m, drawn.dataset['cy']!.slice('usage-card-'.length))
    await settle()
    expect(card.open).toBe(true)
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
    const box = card.getBoundingClientRect()
    const carriers = [...card.querySelectorAll<HTMLElement>('*')].filter(
      (el) =>
        el.checkVisibility() && el.children.length === 0 && (el.textContent ?? '').trim() !== '',
    )
    expect(carriers.length).toBeGreaterThan(2)
    // No two of them are drawn over each other.
    const drawnAt = carriers.map((el) => el.getBoundingClientRect())
    for (const [index, a] of drawnAt.entries()) {
      for (const [other, b] of drawnAt.slice(index + 1).entries()) {
        const overlaps =
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 &&
          b.top < a.bottom - 0.5
        expect(
          overlaps,
          `${words(carriers[index]!)} / ${words(carriers[index + 1 + other]!)}`,
        ).toBe(false)
      }
    }
    for (const el of carriers) {
      const part = el.getBoundingClientRect()
      expect(part.width, words(el)).toBeGreaterThan(0)
      expect(part.left, words(el)).toBeGreaterThanOrEqual(box.left - 0.5)
      expect(part.right, words(el)).toBeLessThanOrEqual(box.right + 0.5)
      expect(
        cutsOf(el, panel).filter((cut) => cut.axis === 'x'),
        words(el),
      ).toEqual([])
    }
  }
  const box = panel.getBoundingClientRect()
  expect(box.left).toBeGreaterThanOrEqual(0)
  expect(box.right).toBeLessThanOrEqual(window.innerWidth)
  expect(box.bottom).toBeLessThanOrEqual(window.innerHeight)
}

/** What the closed or open card of the connection called this holds. */
const cardText = (m: Mounted, connection: string): string =>
  words(
    connectionCards(m).find(
      (card) => words(card.querySelector('.connection strong')!) === connection,
    )!,
  )
const times = (said: string, what: string): number => said.split(what).length - 1

it('omits default-only providers and usage when no conversation is running', async () => {
  const m = await bar([], {
    claude: [reading('claude:sign-in', 99)],
    codex: [reading('codex:sign-in', 88)],
    opencode: [],
  })
  const line = m.q('app-usage')
  expect(usagePills(m)).toHaveLength(0)
  expect(line.title).toContain('0 working of 0 agents open')
  expect(m.q('app-usage').parentElement!.textContent).not.toMatch(/Claude|Codex|99%|88%/)
  // Each declared connection says only its own reading, under its own name.
  expect(line.title).toContain('Claude · subscription weekly usage: 99% used')
  expect(line.title).toContain('Codex · ChatGPT weekly usage: 88% used')
  expect(times(line.title, '99%')).toBe(1)
  expect(times(line.title, '88%')).toBe(1)
  line.click()
  await nextTick()
  expect(words(m.q('usage-working'))).toBe('0 working')
  // The key slots nobody set up have no card.
  expect(connectionCards(m)).toHaveLength(3)
  expect(cardText(m, 'subscription')).toContain('99%')
  expect(cardText(m, 'ChatGPT')).toContain('88%')
  expect(cardText(m, 'work account')).not.toMatch(/99%|88%/)
  for (const card of connectionCards(m)) expect(words(card)).toContain('None working')
})

it('reads only the running connection, without borrowing another mode or a default provider', async () => {
  const m = await bar([running('claude', 'claude:sign-in')], {
    claude: [reading('claude:api-key', 99), reading('claude:sign-in', 42)],
    codex: [reading('codex:sign-in', 88)],
    opencode: [],
  })
  const title = m.q('app-usage').title
  expect(title).toContain('Claude · subscription weekly usage: 42% used')
  expect(title).toContain('Codex · ChatGPT weekly usage: 88% used')
  expect(times(title, '88%')).toBe(1)
  // The key has no usage to show, so the reading attributed to it is said nowhere.
  expect(title).not.toContain('99%')
  expect(usagePills(m)).toHaveLength(1)
  const pill = usagePills(m)[0]!
  expect(words(pill)).toContain('42%')
  expect(words(pill)).not.toMatch(/99%|88%|Codex/)
  expect(pill.getAttribute('aria-label')).toContain('Claude · subscription weekly usage: 42% used')
  expect(pill.title).toBe(pill.getAttribute('aria-label'))
  expect(connectionCards(m)).toHaveLength(3)
  expect(cardText(m, 'subscription')).toContain('42%')
  expect(cardText(m, 'subscription')).not.toMatch(/99%|88%|Codex/)
  expect(cardText(m, 'ChatGPT')).toContain('88%')
  expect(cardText(m, 'ChatGPT')).not.toContain('42%')
  // 99% was attributed to the key: it is on no other connection's card.
  for (const card of connectionCards(m).filter((one) => !words(one).includes('API key')))
    expect(card.textContent).not.toContain('99%')
})

it('keeps two running connections of one provider separate and counts each agent once', async () => {
  const m = await bar(
    [
      running('claude', 'claude:sign-in', 'fictional-a'),
      running('claude', 'claude:sign-in', 'fictional-b'),
      running('claude', work.id),
    ],
    { claude: [reading('claude:sign-in', 42), reading(work.id, 12)], codex: [], opencode: [] },
  )
  const line = m.q('app-usage')
  expect(line.title).toContain('Claude · subscription')
  expect(line.title).toContain('Claude · work account')
  expect(line.title).toContain('42%')
  expect(line.title).toContain('Claude · work account: 1 working. No usage to show')
  expect(line.title).not.toContain('12%')
  const pills = usagePills(m)
  expect(pills.map((pill) => words(pill.querySelector('.pill-count')!)).sort()).toEqual(['1', '2'])
  const own = pills.find((pill) => words(pill).includes('subscription'))!
  const other = pills.find((pill) => words(pill).includes('work account'))!
  expect(words(own)).toContain('42%')
  expect(words(own)).not.toContain('12%')
  expect(words(other)).not.toContain('12%')
  expect(words(other)).not.toContain('42%')
  line.click()
  await nextTick()
  expect(connectionCards(m)).toHaveLength(3)
  expect(connectionCards(m).filter((card) => !words(card).includes('None working'))).toHaveLength(2)
  expect(cardText(m, 'subscription')).toContain('2 working')
  expect(cardText(m, 'work account')).toContain('1 working')
  // Each card holds its own connection's reading and no other's.
  expect(cardText(m, 'work account')).toContain('12%')
  expect(cardText(m, 'work account')).not.toContain('42%')
  expect(cardText(m, 'subscription')).toContain('42%')
  expect(cardText(m, 'subscription')).not.toContain('12%')
  expect(words(m.q('usage-working'))).toBe('3 working')
  expect(words(m.q('usage-totals'))).toContain('of 3 agents open')
  expect(line.getAttribute('aria-label')).toBe(line.title)
})

it('removes a stopped connection without losing the remaining provider', async () => {
  const m = await bar([running('claude', work.id), running('codex', 'codex:sign-in')], {
    claude: [reading(work.id, 87)],
    codex: [reading('codex:sign-in', 23)],
    opencode: [],
  })
  expect(m.q('app-usage').title).toContain('Claude · work account: 1 working. No usage to show')
  expect(usagePills(m)).toHaveLength(2)
  railFacts().update({ runningConversations: [running('codex', 'codex:sign-in')] })
  await settle()
  expect(usagePills(m)).toHaveLength(1)
  expect(words(usagePills(m)[0]!)).not.toMatch(/Claude|87%/)
  // The stopped connection stays declared: its card, with its own usage and nobody working.
  expect(cardText(m, 'work account')).toContain('None working')
  expect(cardText(m, 'work account')).toContain('No usage to show')
  expect(cardText(m, 'work account')).toContain('87%')
  expect(cardText(m, 'ChatGPT')).not.toContain('87%')
  expect(m.q('app-usage').title).toContain('Claude · work account: 0 working')
  expect(times(m.q('app-usage').title, '87%')).toBe(0)
  expect(m.q('app-usage').title).toContain('Codex')
  expect(m.q('app-usage').title).toContain('23%')
})

/** With 91% attributed to the sign-in and 88% to nobody, an unknown binding is lent neither. */
function expectNothingLentToTheUnknownBinding(m: Awaited<ReturnType<typeof bar>>): void {
  const title = m.q('app-usage').title
  expect(title).toContain('Claude · unknown connection usage: unknown')
  // The attributed reading is its own sign-in's alone; the unattributed one is nobody's.
  expect(title).toContain('Claude · subscription weekly usage: 91% used')
  expect(times(title, '91%')).toBe(1)
  expect(title).not.toContain('88%')
  expect(words(usagePills(m)[0]!)).toContain('?')
  expect(words(usagePills(m)[0]!)).not.toMatch(/91%|88%/)
  expect(cardText(m, 'unknown connection')).not.toMatch(/91%|88%/)
  // Nor to the other connection running beside it.
  expect(cardText(m, 'work account')).not.toMatch(/91%|88%/)
  expect(m.q('app-usage-cards').textContent).not.toContain('88%')
}

it('does not lend attributed or unattributed usage to a legacy unknown binding', async () => {
  const m = await bar([running('claude', null), running('claude', work.id)], {
    claude: [reading('claude:sign-in', 91), reading(undefined, 88)],
    codex: [],
    opencode: [],
  })
  expectNothingLentToTheUnknownBinding(m)
})

for (const failed of [false, true]) {
  it(`retains a running connection and its attributed usage when metadata is ${failed ? 'failed' : 'missing'}`, async () => {
    const m = await bar(
      [running('claude', work.id)],
      { claude: [reading(work.id, 87)], codex: [], opencode: [] },
      {
        metadata: async () => {
          if (failed) throw new Error('Fictional metadata read failure')
          return []
        },
      },
    )
    expect(m.q('app-usage').title).toContain('Claude')
    expect(m.q('app-usage').title).toContain('87%')
    expect(m.q('app-usage').textContent).not.toContain('Fictional metadata read failure')
  })
}

it('does not mistake a named bucket for the running connection’s window', async () => {
  const m = await bar([running('claude', 'claude:sign-in')], {
    claude: [
      reading('claude:sign-in', 99, 'weekly', {
        period: { word: 'weekly', durationMs: HOUR, bucket: true, bucketName: 'Fictional branch' },
      }),
      reading('claude:sign-in', 42),
    ],
    codex: [],
    opencode: [],
  })
  expect(m.q('app-usage').title).toContain('42%')
  expect(m.q('app-usage').title).not.toContain('99%')
})

it('keeps reset and unconfirmed distinctions in the cards and accessible full description', async () => {
  const m = await bar([running('claude', 'claude:sign-in')], {
    claude: [
      reading('claude:sign-in', 61, '5-hour', { unconfirmed: true }),
      reading('claude:sign-in', 95, 'weekly', { resetsAt: Date.now() - HOUR }),
    ],
    codex: [],
    opencode: [],
  })
  const line = m.q('app-usage')
  expect(line.title).toContain('Not yet confirmed')
  line.click()
  await nextTick()
  const cards = m.q('app-usage-cards')
  expect(cards.textContent).toContain('Not yet confirmed')
  expect(cards.textContent).toContain('was 95%')
  expect(cards.textContent).toContain('reset')
})

it.each([760, 1180])(
  'retains every running group in the popover, its labels fitting, at %ipx',
  async (width) => {
    const m = await bar(
      [
        running('claude', 'claude:sign-in'),
        running('claude', work.id),
        running('codex', 'codex:sign-in'),
      ],
      {
        claude: [
          reading('claude:sign-in', 28, '5-hour'),
          reading('claude:sign-in', 92),
          reading(work.id, 12, '5-hour'),
          reading(work.id, 20),
        ],
        codex: [reading('codex:sign-in', 35)],
        opencode: [],
      },
      { width },
    )
    m.q('app-usage').click()
    await nextTick()
    const cards = m.q('app-usage-cards')
    expect(cards.matches(':popover-open')).toBe(true)
    expect(visible(cards)).toBe(true)
    for (const said of ['subscription', 'work account', 'Codex', 'working', 'memory'])
      expect(cards.textContent).toContain(said)
    expect(connectionCards(m)).toHaveLength(3)
    await expectCardsFit(m)
  },
)

it('keeps an omitted binding unknown without borrowing an attributed provider default', async () => {
  const m = await bar(
    [
      { sessionId: 'fictional-omitted', provider: 'claude', state: { is: 'active' } },
      running('claude', work.id),
    ],
    {
      claude: [reading('claude:sign-in', 91), reading(undefined, 88)],
      codex: [],
      opencode: [],
    },
  )
  expectNothingLentToTheUnknownBinding(m)
})

it('keeps legacy NULL and the opaque ID unknown as distinct running groups through reorder and removal', async () => {
  const legacy = running('claude', null, 'fictional-null-binding')
  const named = running('claude', 'unknown', 'fictional-opaque-binding')
  const m = await bar(
    [legacy, named],
    { claude: [], codex: [], opencode: [] },
    { metadata: async () => [], setUp: [] },
  )
  m.q('app-usage').click()
  await nextTick()
  const entries = connectionCards(m)
  expect(entries).toHaveLength(2)
  expect(new Set(entries.map((el) => el.getAttribute('data-cy'))).size).toBe(2)
  const entryNamed = (name: string) =>
    entries.find((el) => words(el.querySelector('.connection')!) === `Claude ${name}`)!
  const legacyEntry = entryNamed('unknown connection')
  const namedEntry = entryNamed('unnamed connection')
  expect(legacyEntry).toBeDefined()
  expect(namedEntry).toBeDefined()
  railFacts().update({ runningConversations: [named, legacy] })
  await settle()
  expect(connectionCards(m)).toContain(legacyEntry)
  expect(connectionCards(m)).toContain(namedEntry)
  railFacts().update({ runningConversations: [named] })
  await settle()
  expect(connectionCards(m)).toEqual([namedEntry])
  expect(legacyEntry.isConnected).toBe(false)
})

it('uses running process memory before any graph is opened, excluding stopped processes', async () => {
  screenFacts().update({
    forest: null,
    processMemory: new Map([
      ['fictional-running', 2 * 1024 * 1024],
      ['fictional-stopped', 9 * 1024 * 1024],
    ]),
    memoryUnmeasured: null,
  })
  const m = await bar([running('claude', 'claude:sign-in', 'fictional-running')], {
    claude: [],
    codex: [],
    opencode: [],
  })
  expect(m.q('app-usage').title).toContain('1 working of 1 agents open. Their memory: 2 MB')
  expect(m.q('app-usage').title).not.toContain('11 MB')
  expect(words(m.q('app-usage-memory'))).toBe('2 MB')
  m.q('app-usage').click()
  await nextTick()
  expect(words(m.q('usage-memory'))).toBe('2 MB')
  railFacts().update({ runningConversations: [] })
  await settle()
  expect(m.q('app-usage').title).toContain('0 working of 0 agents open')
  expect(m.q('app-usage').title).not.toContain('memory')
  expect(m.all('app-usage-memory')).toHaveLength(0)
  expect(words(m.q('usage-memory'))).toBe('0 MB')
})

it('keeps an unread population and an explicitly unmeasured process reading distinct', async () => {
  const m = await bar([running('claude', 'claude:sign-in', 'fictional-running')], {
    claude: [],
    codex: [],
    opencode: [],
  })
  screenFacts().update({
    forest: null,
    processMemory: new Map(),
    memoryUnmeasured: 'Fictional process read unavailable.',
  })
  await settle()
  expect(m.q('app-usage').title).toContain('Their memory: Fictional process read unavailable.')
  m.q('app-usage').click()
  await nextTick()
  expect(words(m.q('usage-memory'))).toBe('not measured')
  expect(m.q('usage-memory').title).toBe('Fictional process read unavailable.')
  expect(words(m.q('app-usage-memory'))).toBe('not measured')
  railFacts().update({ runningConversations: null })
  await settle()
  expect(m.q('app-usage').title).toContain('Their memory: not read yet')
  expect(m.q('app-usage').title).toContain('Agents: not read yet')
  expect(m.q('app-usage').title).not.toContain('0 MB')
  expect(m.all('app-usage-memory')).toHaveLength(0)
  expect(words(m.q('usage-working'))).toBe('Agents not read yet')
  expect(m.all('usage-totals')).toHaveLength(0)
})

it('keeps missing process samples unknown and accepts a measured zero', async () => {
  screenFacts().update({ forest: null, processMemory: new Map(), memoryUnmeasured: null })
  const m = await bar(
    [
      running('claude', 'claude:sign-in', 'fictional-first'),
      running('claude', 'claude:sign-in', 'fictional-second'),
    ],
    { claude: [], codex: [], opencode: [] },
  )
  expect(m.q('app-usage').title).toContain('Their memory: not read yet')
  expect(m.all('app-usage-memory')).toHaveLength(0)
  m.q('app-usage').click()
  await nextTick()
  expect(words(m.q('usage-memory'))).toBe('memory not read yet')
  const samples = new Map([
    ['fictional-first', 2 * 1024 * 1024],
    ['fictional-stopped', 9 * 1024 * 1024],
  ])
  screenFacts().update({ processMemory: samples })
  await settle()
  expect(m.q('app-usage').title).toContain('Their memory: not read yet')
  expect(m.q('app-usage').title).not.toContain('11 MB')
  screenFacts().update({ processMemory: new Map([...samples, ['fictional-second', 0]]) })
  await settle()
  expect(m.q('app-usage').title).toContain('2 working of 2 agents open. Their memory: 2 MB')
  expect(words(m.q('app-usage-memory'))).toBe('2 MB')
  expect(words(m.q('usage-memory'))).toBe('2 MB')
})

it.each(['claude', 'codex'] as const)(
  '%s shows only reported windows, preserving a reported null and zero',
  async (provider) => {
    const id = `${provider}:sign-in`
    type Readings = Record<Provider, readonly ProviderUsageReading[]>
    let finish!: (rows: Readings) => void
    const first = new Promise<Readings>((resolve) => {
      finish = resolve
    })
    let initial = true
    let answer: Readings = {
      claude: [],
      codex: [],
      opencode: [],
      [provider]: [reading(id, 0, 'weekly', { usedPercent: null })],
    }
    const read = vi.fn<RuntimeBridge['providerUsage']>(() => {
      if (initial) {
        initial = false
        return first
      }
      return Promise.resolve(answer)
    })
    const listeners = new Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>()
    const client = desktopClient(
      () => window.api.runtime,
      () => window.api?.providerSetup,
    )
    const m = await bar(
      [running(provider, id)],
      { claude: [], codex: [], opencode: [] },
      {
        client,
        beforeMount: () => {
          window.api.runtime.providerUsage = read
          window.api.runtime.onProvidersChanged = (listener) => {
            listeners.add(listener)
            return () => {
              listeners.delete(listener)
            }
          }
        },
      },
    )
    const line = m.q('app-usage')
    expect(read).toHaveBeenCalledOnce()
    const who = provider === 'claude' ? 'Claude · subscription' : 'Codex · ChatGPT'
    expect(line.title).toContain(`${who} usage: unknown`)
    expect(line.title).not.toMatch(/5-hour|weekly/)
    finish(answer)
    await settle()
    expect(line.title).not.toContain('5-hour')
    line.click()
    await nextTick()
    const cards = m.q('app-usage-cards')
    expect(visible(cards)).toBe(true)
    const card = await openCard(m, provider)
    expect(words(card)).toContain('Weekly limit: how much is used isn’t said')
    expect(line.title).toContain(`${who} weekly usage: unknown`)
    expect(windowsIn(card)).toHaveLength(1)
    expect(words(card)).not.toContain('5-hour')
    answer = {
      claude: [],
      codex: [],
      opencode: [],
      [provider]: [reading(id, 0), reading(`${provider}:api-key`, 99, '5-hour')],
    }
    for (const listener of listeners) listener({ what: 'usage', provider })
    await settle()
    expect(line.title).toContain(`${who} weekly usage: 0% used`)
    expect(line.title).not.toMatch(/5-hour|99%/)
    expect(words(card)).toContain('Weekly 0% used')
    expect(words(usagePills(m)[0]!)).toContain('0%')
    answer = { claude: [], codex: [], opencode: [] }
    for (const listener of listeners) listener({ what: 'usage', provider })
    await settle()
    expect(line.title).not.toContain('weekly usage')
    expect(windowsIn(card)).toHaveLength(0)
    expect(words(card)).toContain('Usage not read yet')
    expect(cards.textContent).toContain(provider === 'claude' ? 'Claude' : 'Codex')
    answer = {
      claude: [],
      codex: [],
      opencode: [],
      [provider]: [reading(`${provider}:api-key`, 99)],
    }
    for (const listener of listeners) listener({ what: 'usage', provider })
    await settle()
    expect(line.title).not.toMatch(/5-hour|weekly|99%/)
    expect(read.mock.calls).toEqual([[], [], [], []])
  },
)

it('keeps an unbroken recorded name, age and value inside its usage card', async () => {
  const named = { ...work, name: 'FictionalResearchConnectionWithAnUnbrokenName' }
  const m = await bar(
    [running('claude', 'claude:sign-in'), running('claude', named.id)],
    { claude: [reading('claude:sign-in', 29), reading(named.id, 84)], codex: [], opencode: [] },
    { width: 760, metadata: async () => [...providerConnectionFixtures(), named] },
  )
  m.q('app-usage').click()
  await nextTick()
  const cards = m.q('app-usage-cards')
  expect(cards.matches(':popover-open')).toBe(true)
  expect(cards.textContent).toContain(named.name)
  expect(cards.textContent).toContain('84%')
  await expectCardsFit(m)
})
