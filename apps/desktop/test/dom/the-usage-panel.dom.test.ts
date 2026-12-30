import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import { PROVIDER_DESCRIPTORS, type ProviderConnection } from '@brobot2/shared'
import { fullTime } from '../../src/renderer/src/lib/clock'
import { forgetClientModelLists } from '../../src/renderer/src/client-provider/model-lists'
import { providerConnectionFixtures } from '../../look/fixtures/providers'
import type { ProviderUsageReading } from '../../src/shared/runtime-ipc'
import {
  railFacts,
  screenFacts,
  type RunningConversation,
} from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import { unmountAll, visible, type Mounted } from './harness'
import { launchReadNaming, readSetUpConnections } from './provider-launch.fixture'
import { assertDrawn, drawnReady } from './drawn'
import { connectionCards, openCard, usageCards, usagePills, windowsIn, words } from './usage-cards'

/**
 * The usage in the title bar: a pill for each connection with an agent working, and the panel's one
 * card per set-up or running connection. Fictional connections and readings only.
 */

const HOUR = 3_600_000
const original = { width: window.innerWidth, height: window.innerHeight }

afterEach(async () => {
  unmountAll()
  forgetClientModelLists()
  vi.restoreAllMocks()
  delete (window as { api?: unknown }).api
  railFacts().update({ runningConversations: null, listedConversations: null })
  screenFacts().update({
    atWork: null,
    shownConversation: null,
    goTo: null,
    readAtWork: null,
    openConnections: null,
    processMemory: new Map(),
    memoryUnmeasured: null,
  })
  await page.viewport(original.width, original.height)
})

const run = (
  sessionId: string,
  provider: 'claude' | 'codex' = 'claude',
  more: Partial<RunningConversation> = {},
): RunningConversation => ({
  sessionId,
  provider,
  connectionId: `${provider}:sign-in`,
  state: { is: 'active' },
  ...more,
})

const named = (sessionId: string, label: string): ListedConversation =>
  ({ sessionId, label, named: null }) as ListedConversation

function weekly(used: number, more: Partial<ProviderUsageReading> = {}): ProviderUsageReading {
  return {
    window: 'seven_day',
    period: { word: 'weekly', durationMs: 7 * 24 * HOUR, bucket: false, bucketName: null },
    usedPercent: used,
    resetsAt: Date.now() + 48 * HOUR,
    at: Date.now(),
    ...more,
  }
}

async function settle(): Promise<void> {
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
}

const reads = vi.fn()
const launchReads = vi.fn()

/** The title bar's usage over these running conversations, its panel closed. */
async function bar(
  running: readonly RunningConversation[],
  claude: ProviderUsageReading[] = [weekly(82)],
  connections: ProviderConnection[] = providerConnectionFixtures(),
  codex: ProviderUsageReading[] = [],
  /** The connections set up, as the screen has read them; null before that read. */
  setUp: readonly ProviderConnection[] | null = connections.filter((row) => row.enabled),
): Promise<Mounted> {
  await page.viewport(1180, 840)
  railFacts().update({ runningConversations: running })
  // A reading is the sign-in's unless it names another connection.
  const own = (provider: 'claude' | 'codex', readings: ProviderUsageReading[]) =>
    readings.map((reading) => ({ connectionId: `${provider}:sign-in`, ...reading }))
  reads.mockReset().mockResolvedValue({ claude: own('claude', claude), codex: own('codex', codex) })
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections: async () => connections,
      providerUsage: reads,
      providerLaunchChoices: launchReads,
      onProvidersChanged: () => () => {},
    },
  }
  forgetClientModelLists()
  launchReads.mockReset().mockImplementation(launchReadNaming(setUp ?? []))
  if (setUp !== null) await readSetUpConnections()
  const m = await usageCards(900, 32)
  m.q('app-usage-cards').hidePopover()
  await settle()
  return m
}

const panel = (m: Mounted) => m.q('app-usage-cards')
const openCards = (m: Mounted) =>
  connectionCards(m)
    .filter((card) => card.open)
    .map((card) => card.dataset['cy'])
const TWO = [run('first'), run('second', 'codex')]

describe('a pill’s figure', () => {
  const fiveHour = (used: number, more: Partial<ProviderUsageReading> = {}) =>
    weekly(used, {
      window: 'five_hour',
      period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
      resetsAt: Date.now() + HOUR,
      ...more,
    })
  const figure = (m: Mounted) => m.q('usage-pill-claude').querySelector('.pill-usage')!

  it('is the most used of the current windows, over one that has since reset', async () => {
    const m = await bar([run('first')], [fiveHour(95, { resetsAt: Date.now() - HOUR }), weekly(12)])
    expect(words(figure(m))).toBe('12%')
    expect(figure(m).classList).not.toContain('historical')
    const bars = [...figure(m).querySelectorAll('.pill-bar')]
    expect(bars.map((one) => one.classList.contains('historical'))).toEqual([true, false])
  })

  it.each([
    { name: 'reset', more: { resetsAt: Date.now() - HOUR }, said: 'was 40%' },
    { name: 'unconfirmed', more: { unconfirmed: true as const }, said: '40%' },
  ])('is marked as not current when its reading is $name', async ({ more, said }) => {
    const m = await bar([run('first')], [weekly(40, more)])
    expect(words(figure(m))).toBe(said)
    expect(figure(m).classList).toContain('historical')
    const current = getComputedStyle(m.q('usage-pill-claude')).color
    expect(getComputedStyle(figure(m)).color).not.toBe(current)
  })

  it('does not say a connection’s kind twice where its name is the kind', async () => {
    const m = await bar([run('first')])
    const connection = m.q('usage-card-claude').querySelector('.connection')!
    expect(words(connection)).toBe('Claude subscription')
  })
})

describe('a pill', () => {
  it('is drawn while its connection has an agent running, with how many are working', async () => {
    const counts = (m: Parameters<typeof usagePills>[0]) =>
      usagePills(m).map((pill) => words(pill.querySelector('.pill-count')!))
    const m = await bar([run('first', 'claude', { state: { is: 'idle' } })])
    expect(counts(m)).toEqual(['0'])
    railFacts().update({ runningConversations: [run('first')] })
    await settle()
    expect(usagePills(m).map((pill) => pill.dataset['cy'])).toEqual(['usage-pill-claude'])
    railFacts().update({
      runningConversations: [run('first', 'claude', { state: { is: 'needs-you' } })],
    })
    await settle()
    expect(counts(m)).toEqual(['0'])
    // The connection keeps its card, which says none of its agents is working.
    expect(words(m.q('usage-card-claude').querySelector('.count')!)).toBe('None working')
    railFacts().update({ runningConversations: [] })
    await settle()
    expect(usagePills(m)).toHaveLength(0)
  })

  it('opens the panel at its own card, and the arrow opens it with every card closed', async () => {
    const m = await bar(TWO)
    m.q('usage-pill-codex').click()
    await settle()
    expect(panel(m).matches(':popover-open')).toBe(true)
    expect(openCards(m)).toEqual(['usage-card-codex'])
    // One card open at a time.
    await openCard(m, 'claude')
    expect(openCards(m)).toEqual(['usage-card-claude'])
    m.q('usage-card-claude').querySelector('summary')!.click()
    await settle()
    expect(openCards(m)).toEqual([])
    await userEvent.keyboard('{Escape}')
    expect(panel(m).matches(':popover-open')).toBe(false)

    m.q('usage-pill-claude').click()
    await settle()
    expect(openCards(m)).toEqual(['usage-card-claude'])
    panel(m).hidePopover()
    m.q('app-usage').click()
    await settle()
    expect(panel(m).matches(':popover-open')).toBe(true)
    expect(openCards(m)).toEqual([])
  })

  it('and a card are reached and pressed by keyboard', async () => {
    const m = await bar([run('first')])
    const goTo = vi.fn()
    screenFacts().update({ goTo })
    m.q('usage-pill-claude').focus()
    expect(document.activeElement).toBe(m.q('usage-pill-claude'))
    await userEvent.keyboard('{Enter}')
    await settle()
    expect(openCards(m)).toEqual(['usage-card-claude'])
    const row = m.q('usage-row-first')
    row.focus()
    expect(document.activeElement).toBe(row)
    await userEvent.keyboard('{Enter}')
    expect(goTo).toHaveBeenCalledWith('first')
  })

  it('outlines the connection of the conversation on screen, and its card says so', async () => {
    const m = await bar(TWO)
    const edge = (cy: string) => getComputedStyle(m.q(cy)).borderTopColor
    expect(edge('usage-pill-claude')).toBe(edge('usage-pill-codex'))
    screenFacts().update({ shownConversation: 'second' })
    await settle()
    expect(edge('usage-pill-codex')).not.toBe(edge('usage-pill-claude'))
    expect(m.all('usage-this-conversation')).toHaveLength(1)
    expect(words(m.q('usage-card-codex'))).toContain('This conversation')
    screenFacts().update({ shownConversation: null })
    await settle()
    expect(edge('usage-pill-codex')).toBe(edge('usage-pill-claude'))
    expect(m.all('usage-this-conversation')).toHaveLength(0)
  })

  it('says no amount for a key, whose card says there is no limit', async () => {
    const m = await bar([run('keyed', 'claude', { connectionId: 'claude:api-key' })])
    const pill = usagePills(m)[0]!
    expect(pill.querySelector('.pill-usage')).toBeNull()
    expect(pill.getAttribute('aria-label')).toMatch(
      /^Claude · API key: \d working\. No usage to show$/,
    )
    expect(words(pill)).not.toContain('%')
    const keyed = connectionCards(m).find((card) => words(card).includes('API key'))!
    expect(words(keyed.querySelector('[data-cy="usage-fact"]')!)).toBe('No usage to show')
    expect(keyed.textContent).not.toContain('82%')
    // The sign-in's reading stays the sign-in's.
    expect(pill.title).not.toContain('82%')
    expect(m.q('app-usage').title).toContain('subscription weekly usage: 82% used')
    expect(m.q('app-usage').title.split('82%')).toHaveLength(2)
  })

  it('wears the title bar’s themed ink', async () => {
    const m = await bar(TWO)
    m.host.style.setProperty('--titlebar-ink', 'rgb(244, 236, 216)')
    for (const control of [...usagePills(m), m.q('app-usage')])
      expect(getComputedStyle(control).color).toBe('rgb(244, 236, 216)')
  })
})

describe('an open card’s working conversations', () => {
  const RUNNING = [
    run('small', 'claude', { model: 'fern-small', reasoningEffort: 'low' }),
    run('large', 'claude', { model: 'fern-large', reasoningEffort: 'high' }),
    run('silent'),
    run('resting', 'claude', { state: { is: 'idle' } }),
  ]

  async function rows(): Promise<{ m: Mounted; card: HTMLElement }> {
    const m = await bar(RUNNING)
    railFacts().update({
      listedConversations: [named('small', 'Baker'), named('large', 'Gardener')],
    })
    screenFacts().update({
      atWork: {
        readAt: 1,
        conversations: [
          { conversation: 'small', context: { kind: 'tokens', used: 900 } },
          { conversation: 'large', context: { kind: 'tokens', used: 42_000 } },
          { conversation: 'silent', context: { kind: 'unknown' } },
        ] as never,
      },
    })
    m.q('usage-pill-claude').click()
    await settle()
    return { m, card: m.q('usage-card-claude') }
  }

  it('lists those working, fullest first, then those idle, with model, effort and context', async () => {
    const { card } = await rows()
    const said = [...card.querySelectorAll('button[data-cy^="usage-row-"]')].map((row) =>
      [...row.children].map(words),
    )
    expect(said).toEqual([
      ['Gardener', 'fern-large', 'high', '42k'],
      ['Baker', 'fern-small', 'low', '900'],
      // What was not reported is a dash, never a zero or a borrowed value.
      ['Conversation', '—', '—', '—'],
      // One running without working comes last and says so.
      ['Conversation idle', '—', '—', '—'],
    ])
    await drawnReady()
    for (const row of card.querySelectorAll<HTMLElement>('button[data-cy^="usage-row-"]'))
      assertDrawn(row, 'a running conversation', card)
  })

  it('keeps an agent that goes idle in the list, and drops one that is stopped', async () => {
    const m = await bar([run('first'), run('second')])
    m.q('usage-pill-claude').click()
    await settle()
    const listed = () =>
      [...m.q('usage-card-claude').querySelectorAll<HTMLElement>('[data-cy^="usage-row-"]')].map(
        (row) => `${row.dataset['cy']}${words(row).includes('idle') ? ' idle' : ''}`,
      )
    railFacts().update({
      runningConversations: [run('first', 'claude', { state: { is: 'idle' } }), run('second')],
    })
    await settle()
    expect(listed()).toEqual(['usage-row-second', 'usage-row-first idle'])
    railFacts().update({ runningConversations: [run('second')] })
    await settle()
    expect(listed()).toEqual(['usage-row-second'])
  })

  it('says what each agent that is not working is doing, in the words the app uses', async () => {
    const states = [
      { is: 'needs-you' },
      { is: 'waiting-on-an-answer', from: 'Recipe worker' },
      { is: 'waiting-on-a-worker', on: ['Menu worker'] },
      { is: 'idle' },
    ] as const
    const m = await bar(states.map((state) => run(state.is, 'claude', { state })))
    m.q('usage-pill-claude').click()
    await settle()
    const said = (is: string) => words(m.q(`usage-row-${is}`).querySelector('.who')!)
    expect(states.map(({ is }) => said(is))).toEqual([
      'Conversation needs you',
      'Conversation waiting on an answer from Recipe worker',
      'Conversation waiting on Menu worker',
      'Conversation idle',
    ])
  })

  it('keeps a space between a conversation’s task label and its state', async () => {
    const m = await bar([run('first', 'claude', { state: { is: 'needs-you' } })])
    railFacts().update({
      listedConversations: [
        { ...named('first', 'Baker'), named: { label: 'W1' } } as ListedConversation,
      ],
    })
    m.q('usage-pill-claude').click()
    await settle()
    expect(words(m.q('usage-row-first').querySelector('.who')!)).toBe('Baker W1 needs you')
  })

  it('opens the pressed conversation and closes the panel', async () => {
    const { m } = await rows()
    // Nothing can open a conversation until a screen offers it.
    expect((m.q('usage-row-large') as HTMLButtonElement).disabled).toBe(true)
    const goTo = vi.fn()
    screenFacts().update({ goTo })
    await settle()
    const row = m.q('usage-row-large')
    expect(row.title).toBe('Open the conversation')
    row.click()
    expect(goTo.mock.calls).toEqual([['large']])
    expect(panel(m).matches(':popover-open')).toBe(false)
  })
})

const SUBSCRIPTION = providerConnectionFixtures()[0]!
/** A second connection of a provider is a key: the subscription is the provider's built-in one. */
const OTHER: ProviderConnection = {
  ...providerConnectionFixtures()[1]!,
  id: 'fictional-claude-work',
  name: 'work',
}
/** The card of the connection with this name, among Claude's. */
const cardNamed = (m: Mounted, name: string) =>
  connectionCards(m).find((card) => words(card.querySelector('.connection strong')!) === name)!
const factOf = (card: Element) => words(card.querySelector('[data-cy="usage-fact"]')!)
const saidIn = (el: Element, said: string) => (el.textContent ?? '').split(said).length - 1

async function opened(m: Mounted, card: HTMLDetailsElement): Promise<HTMLDetailsElement> {
  if (!panel(m).matches(':popover-open')) m.q('app-usage').click()
  await settle()
  return openCard(m, card.dataset['cy']!.slice('usage-card-'.length))
}

describe('every set-up connection', () => {
  const declared = (): ProviderConnection[] => [
    ...providerConnectionFixtures(),
    OTHER,
    { ...SUBSCRIPTION, id: 'fictional-switched-off', name: 'switched off', enabled: false },
  ]

  it('has a card with nothing running on it, and no pill', async () => {
    const m = await bar([], [weekly(82)], declared())
    expect(connectionCards(m)).toHaveLength(5)
    expect(usagePills(m)).toHaveLength(0)
    expect(cardNamed(m, 'switched off')).toBeUndefined()
    for (const card of connectionCards(m))
      expect(words(card.querySelector('.count')!)).toBe('None working')
    const card = await opened(m, cardNamed(m, 'work'))
    expect(saidIn(card, 'No conversations running')).toBe(1)
    expect(card.textContent).not.toContain('None working')
  })

  it('keeps a connection that is switched off while an agent still runs on it', async () => {
    const m = await bar(
      [run('first', 'claude', { connectionId: 'fictional-switched-off' })],
      [],
      declared(),
    )
    expect(words(cardNamed(m, 'switched off').querySelector('.count')!)).toBe('1 working')
  })

  const keys = (row: ProviderConnection) => row.authMethod === 'api-key'
  const ids = (m: Mounted) => connectionCards(m).map((card) => card.dataset['cy'])
  const KEY_ID = `usage-card-${JSON.stringify(['claude', 'claude:api-key'])}`

  it('is the only idle kind with a card: an unused key slot has none', async () => {
    const setUp = declared().filter((row) => row.enabled && !keys(row))
    const m = await bar([], [], declared(), [], setUp)
    expect(ids(m)).toEqual(['usage-card-claude', 'usage-card-codex'])
    expect(m.q('app-usage').title).not.toContain('API key')
    // Opening the panel reads nothing more to find them.
    const read = launchReads.mock.calls.length
    m.q('app-usage').click()
    await settle()
    expect(launchReads.mock.calls).toHaveLength(read)
  })

  it('gives a card to one not set up while an agent runs on it, and to no other', async () => {
    const setUp = declared().filter((row) => row.enabled && !keys(row))
    const running = [run('first', 'claude', { connectionId: 'claude:api-key' })]
    const m = await bar(running, [], declared(), [], setUp)
    expect(ids(m)).toEqual([KEY_ID, 'usage-card-claude', 'usage-card-codex'])
    expect(words(m.q('usage-card-claude').querySelector('.count')!)).toBe('None working')
    expect(words(connectionCards(m)[0]!.querySelector('.count')!)).toBe('1 working')
  })

  it('gives none to a removed connection the read still names for the agent that records it', async () => {
    const setUp = declared().filter((row) => row.enabled && !keys(row))
    const removed: ProviderConnection = { ...OTHER, id: 'claude:removed', name: 'old key' }
    // The read keeps naming it; the app's connections no longer list it.
    const m = await bar([], [], declared(), [], [...setUp, removed])
    expect(ids(m)).toEqual(['usage-card-claude', 'usage-card-codex'])
    expect(m.q('app-usage-cards').textContent).not.toContain('unnamed connection')
  })

  it('lists only connections in use before the set-up read lands, then the idle ones', async () => {
    const m = await bar([run('first')], [], declared(), [], null)
    expect(ids(m)).toEqual(['usage-card-claude'])
    launchReads.mockImplementation(
      launchReadNaming(declared().filter((row) => row.enabled && !keys(row))),
    )
    await readSetUpConnections()
    await settle()
    expect(ids(m)).toEqual(['usage-card-claude', 'usage-card-codex'])
  })

  it('shows only its own usage, none lent between connections', async () => {
    const m = await bar([], [weekly(82)], declared())
    expect(factOf(cardNamed(m, 'subscription'))).toContain('82%')
    expect(factOf(cardNamed(m, 'work'))).toBe('No usage to show')
    expect(cardNamed(m, 'work').textContent).not.toContain('82%')
    for (const card of connectionCards(m).filter((one) => words(one).includes('API key')))
      expect(factOf(card)).toBe('No usage to show')
  })
})

/** A reading carrying its provider's warning, as one stopped at its limit does. */
function limited(
  more: Partial<ProviderUsageReading> = {},
  standing: 'stopped' | 'about-to-stop' = 'stopped',
  untimed = false,
): ProviderUsageReading {
  const at = Date.now()
  const resetsAt = more.resetsAt ?? at + 48 * HOUR
  return weekly(100, {
    resetsAt,
    warning: {
      provider: 'claude',
      window: 'seven_day',
      standing,
      resetsAt,
      at,
      said: 'claude has reached its limit (seven_day)',
      meaning: { word: 'weekly', used: 100, untimed },
    },
    ...more,
  })
}

describe('a connection at its limit', () => {
  const two = () => [...providerConnectionFixtures(), OTHER]
  /** The other connection's own reading, with no warning on it. */
  const theirs = weekly(30, { connectionId: OTHER.id })

  /** The panel over the subscription's reading and the other connection's, an agent on each. */
  async function limitedAs(mine: ProviderUsageReading): Promise<Mounted> {
    const running = [run('first'), run('second', 'claude', { connectionId: OTHER.id })]
    const m = await bar(running, [mine, theirs], two())
    m.q('app-usage').click()
    await settle()
    return m
  }

  it('says until when on its closed card, and on no other connection’s', async () => {
    const m = await limitedAs(limited())
    expect(factOf(cardNamed(m, 'subscription'))).toMatch(/^At its limit until /)
    expect(factOf(cardNamed(m, 'work'))).toBe('No usage to show')
    // Its own reading is on its own card.
    expect(cardNamed(m, 'work').textContent).toContain('30%')
    for (const card of connectionCards(m).filter((one) => one !== cardNamed(m, 'subscription')))
      expect(card.textContent).not.toContain('At its limit')
    const card = await openCard(
      m,
      cardNamed(m, 'subscription').dataset['cy']!.slice('usage-card-'.length),
    )
    expect(saidIn(card, 'At its limit until ')).toBe(1)
    expect(windowsIn(card)).toHaveLength(1)
  })

  it('says "at least until" where the provider gave no time of its own', async () => {
    const m = await limitedAs(limited({}, 'stopped', true))
    expect(factOf(cardNamed(m, 'subscription'))).toMatch(/^At its limit at least until /)
  })

  it.each([
    ['only nearing it', () => limited({}, 'about-to-stop')],
    ['past its reset', () => limited({ resetsAt: Date.now() - HOUR })],
    ['not yet confirmed', () => limited({ unconfirmed: true })],
  ])('says nothing of a limit for a reading %s', async (_, reading) => {
    const m = await limitedAs(reading())
    expect(m.q('app-usage-cards').textContent).not.toContain('At its limit')
    expect(factOf(cardNamed(m, 'subscription'))).toContain('100%')
  })
})

describe('a window reached by keyboard', () => {
  it('shows its exact reset in visible words, and no other window’s', async () => {
    const reading = weekly(40)
    const fiveHour = weekly(10, {
      window: 'five_hour',
      period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
      resetsAt: Date.now() + HOUR,
    })
    const m = await bar([run('first')], [fiveHour, reading])
    m.q('usage-pill-claude').click()
    await settle()
    const card = m.q('usage-card-claude')
    const [first, second] = windowsIn(card)
    const exact = fullTime(fiveHour.resetsAt!)
    expect(first!.innerText).not.toContain(exact)
    card.querySelector('summary')!.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(first)
    expect(first!.innerText).toContain(`Resets ${exact}`)
    expect(second!.innerText).not.toContain(fullTime(reading.resetsAt!))
    await drawnReady()
    assertDrawn(first!, 'the focused window', card)
    await userEvent.tab()
    expect(document.activeElement).toBe(second)
    expect(second!.innerText).toContain(`Resets ${fullTime(reading.resetsAt!)}`)
    expect(first!.innerText).not.toContain(exact)
  })
})

describe('an amount nobody said', () => {
  const unsaid = () =>
    weekly(0, {
      window: 'five_hour',
      period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
      usedPercent: null,
      resetsAt: Date.now() + HOUR + 20_000,
    })
  const used = (pill: Element) =>
    [...pill.querySelectorAll<HTMLElement>('.pill-bar')].map((one) =>
      one.style.getPropertyValue('--used'),
    )

  it('draws no pill bar that would read as nothing used', async () => {
    const m = await bar([run('first')], [unsaid(), weekly(30)])
    expect(used(m.q('usage-pill-claude'))).toEqual(['30%'])
    // The control: a reported zero is a reading, and keeps its bar.
    unmountAll()
    const zero = await bar([run('first')], [weekly(0)])
    expect(used(zero.q('usage-pill-claude'))).toEqual(['0%'])
  })

  it('is said by that window’s own line on the closed card, not as unread', async () => {
    const m = await bar([run('first')], [unsaid()])
    const card = m.q('usage-card-claude')
    expect(factOf(card)).toBe('5-hour limit: how much is used isn’t said; it resets in 1 h.')
    expect(card.querySelector('summary meter')).toBeNull()
  })
})

describe('the bar beside a closed card’s fact', () => {
  const factMeter = (card: Element) => card.querySelector<HTMLMeterElement>('summary meter')
  const looks = (meter: HTMLMeterElement) => ({
    value: meter.value,
    historical: meter.classList.contains('historical'),
    ahead: meter.classList.contains('ahead'),
  })

  it.each([
    ['behind time', () => weekly(40), { value: 40, historical: false, ahead: false }],
    ['ahead of time', () => weekly(90), { value: 90, historical: false, ahead: true }],
    [
      'past its reset',
      () => weekly(90, { resetsAt: Date.now() - HOUR }),
      { value: 90, historical: true, ahead: false },
    ],
    [
      'not yet confirmed',
      () => weekly(90, { unconfirmed: true }),
      { value: 90, historical: true, ahead: false },
    ],
    // Amber at its limit, even where the amount is not ahead of the time gone.
    [
      'at its limit',
      () => limited({ usedPercent: 50, resetsAt: Date.now() + HOUR }),
      { value: 50, historical: false, ahead: true },
    ],
  ])('looks as the window’s own bar does when %s', async (_, reading, expected) => {
    const m = await bar([run('first')], [reading()])
    m.q('app-usage').click()
    await settle()
    const card = m.q('usage-card-claude') as HTMLDetailsElement
    const meter = factMeter(card)!
    expect(looks(meter)).toEqual(expected)
    expect(meter.getAttribute('aria-label')).toContain(`${expected.value}% used`)
    expect(visible(meter)).toBe(true)
    // An open card draws the bar in its window, not beside a fact.
    await openCard(m, 'claude')
    expect(factMeter(card)).toBeNull()
  })

  it('holds no value without an amount, and a key has none', async () => {
    const m = await bar([run('first')], [])
    m.q('app-usage').click()
    await settle()
    const card = m.q('usage-card-claude')
    expect(factMeter(card)).toBeNull()
    expect(card.querySelector('summary .empty-meter')).not.toBeNull()
    for (const key of connectionCards(m).filter((one) => words(one).includes('API key')))
      expect(key.querySelector('summary meter, summary .empty-meter')).toBeNull()
  })
})

describe('a pill in amber', () => {
  const figure = (m: Mounted) => m.q('usage-pill-claude').querySelector<HTMLElement>('.pill-usage')!
  /** The element that draws the figure's own words: the innermost one holding them. */
  const said = (m: Mounted) =>
    [...figure(m).querySelectorAll<HTMLElement>('span:not(:empty)')]
      .filter((el) => el.children.length === 0)
      .at(-1) ?? figure(m)
  const bars = (m: Mounted) => [...figure(m).querySelectorAll<HTMLElement>('.pill-bar')]
  const ink = (m: Mounted) => getComputedStyle(said(m)).color
  const fill = (m: Mounted) => getComputedStyle(said(m)).backgroundColor
  const fiveHour = (used: number) =>
    weekly(used, {
      window: 'five_hour',
      period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
      resetsAt: Date.now() + HOUR,
    })

  async function drawn(readings: ProviderUsageReading[]) {
    unmountAll()
    const m = await bar([run('first')], readings)
    const images = bars(m).map((one) => getComputedStyle(one).backgroundImage)
    return { m, ink: ink(m), fill: fill(m), bars: images }
  }

  it('colours the bar ahead of time and the figure with it', async () => {
    const plain = await drawn([fiveHour(10), weekly(40)])
    const ahead = await drawn([fiveHour(10), weekly(90)])
    expect(ahead.ink).not.toBe(plain.ink)
    expect(ahead.fill).toBe(plain.fill)
    // The 5-hour bar is not ahead and keeps its colour; the weekly one is amber, as the figure is.
    expect(ahead.bars[0]).toBe(plain.bars[0])
    expect(ahead.bars[1]).toContain(ahead.ink)
    expect(plain.bars[1]).not.toContain(ahead.ink)
  })

  it('fills the figure at the connection’s limit, and its name says so', async () => {
    const plain = await drawn([weekly(40)])
    const near = await drawn([limited({}, 'about-to-stop')])
    expect(near.fill).toBe(plain.fill)
    const stopped = await drawn([limited()])
    expect(stopped.fill).not.toBe(plain.fill)
    expect(stopped.fill).not.toBe('rgba(0, 0, 0, 0)')
    expect(stopped.ink).not.toBe(stopped.fill)
    expect(words(figure(stopped.m))).toBe('100%')
    // Only the figure is filled: the bar beside it is not drawn over the same amber.
    expect(said(stopped.m).querySelector('.pill-bar')).toBeNull()
    for (const bar of bars(stopped.m)) {
      expect(bar.getBoundingClientRect().width).toBeGreaterThan(0)
      const pill = stopped.m.q('usage-pill-claude')
      for (let el = bar.parentElement!; el !== pill; el = el.parentElement!)
        expect(getComputedStyle(el).backgroundColor).not.toBe(stopped.fill)
    }
    expect(stopped.m.q('usage-pill-claude').getAttribute('aria-label')).toContain(
      'At its limit until ',
    )
  })

  it('says "At limit" where there is a limit and no percentage', async () => {
    const { m, fill } = await drawn([limited({ usedPercent: null })])
    expect(words(figure(m))).toBe('At limit')
    expect(fill).not.toBe('rgba(0, 0, 0, 0)')
  })
})

describe('the open panel as drawn', () => {
  const fiveHour = () =>
    weekly(10, {
      window: 'five_hour',
      period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
      resetsAt: Date.now() + HOUR,
    })

  it('is headed "Usage and agents", above the working count', async () => {
    const m = await bar([run('first')])
    m.q('app-usage').click()
    await settle()
    const heading = m.q('usage-heading')
    expect(words(heading)).toBe('Usage and agents')
    expect(visible(heading)).toBe(true)
    expect(heading.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      m.q('usage-working').getBoundingClientRect().top,
    )
  })

  it.each([
    [1180, true],
    [420, false],
  ])('at %ipx sets an open card’s windows side by side where they fit', async (width, beside) => {
    const m = await bar([run('first')], [fiveHour(), weekly(30)])
    await page.viewport(width, 840)
    m.q('usage-pill-claude').click()
    await settle()
    await drawnReady()
    const card = m.q('usage-card-claude')
    const [a, b] = windowsIn(card).map((box) => box.getBoundingClientRect())
    if (beside) {
      expect(b!.top).toBeCloseTo(a!.top, 0)
      expect(b!.left).toBeGreaterThanOrEqual(a!.right - 0.5)
    } else {
      expect(b!.top).toBeGreaterThanOrEqual(a!.bottom - 0.5)
    }
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
  })
})

describe('the panel', () => {
  it('offers Connections only where a screen can show them, and closes on the way', async () => {
    const m = await bar(TWO)
    expect(m.all('usage-connections')).toHaveLength(0)
    const openConnections = vi.fn()
    screenFacts().update({ openConnections })
    m.q('app-usage').click()
    await settle()
    expect(words(m.q('usage-connections'))).toBe('Connections →')
    m.q('usage-connections').click()
    expect(openConnections).toHaveBeenCalledOnce()
    expect(panel(m).matches(':popover-open')).toBe(false)
  })

  it('reads what agents are doing when it opens, and polls nothing', async () => {
    const m = await bar(TWO)
    const readAtWork = vi.fn()
    screenFacts().update({ readAtWork })
    const usageReads = reads.mock.calls.length
    m.q('app-usage').click()
    await expect.poll(() => readAtWork.mock.calls.length).toBe(1)
    await new Promise((done) => setTimeout(done, 100))
    m.q('app-usage').click()
    await new Promise((done) => setTimeout(done, 100))
    expect(panel(m).matches(':popover-open')).toBe(false)
    expect(readAtWork).toHaveBeenCalledOnce()
    expect(reads.mock.calls).toHaveLength(usageReads)
  })

  it('keeps its heading and Connections in a short window, scrolling the cards between', async () => {
    const m = await bar(Array.from({ length: 12 }, (_, index) => run(`worker-${index}`)))
    screenFacts().update({ openConnections: () => {}, goTo: () => {} })
    await page.viewport(1024, 360)
    m.q('usage-pill-claude').click()
    await settle()
    await drawnReady()
    const box = panel(m).getBoundingClientRect()
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(1024)
    expect(box.bottom).toBeLessThanOrEqual(360)
    const list = m.q('usage-cards')
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    for (const cy of ['usage-working', 'usage-connections']) {
      expect(visible(m.q(cy))).toBe(true)
      assertDrawn(m.q(cy), cy, panel(m))
      const part = m.q(cy).getBoundingClientRect()
      expect(part.top).toBeGreaterThanOrEqual(box.top)
      expect(part.bottom).toBeLessThanOrEqual(box.bottom)
    }
    // The last conversation is reached by scrolling the middle, which moves neither of them.
    const heading = m.q('usage-working').getBoundingClientRect().top
    const last = m.q('usage-row-worker-11')
    last.scrollIntoView({ block: 'nearest' })
    const shown = last.getBoundingClientRect()
    expect(shown.top).toBeGreaterThanOrEqual(list.getBoundingClientRect().top - 0.5)
    expect(shown.bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 0.5)
    expect(m.q('usage-working').getBoundingClientRect().top).toBe(heading)
  })
})
