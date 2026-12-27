import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { attributedUsageFixtures, runningSignInFixtures } from './provider-launch.fixture'
import { PROVIDER_DESCRIPTORS, type Provider } from '@brobot2/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { fullTime } from '../../src/renderer/src/lib/clock'
import type { ProvidersChangedMessage, ProviderUsageReading } from '../../src/shared/runtime-ipc'
import {
  railFacts,
  screenFacts,
  useWhoCalledWhom,
  type RunningConversation,
} from '../../src/renderer/src/composables/useWhoCalledWhom'
import { conv, forestOf } from './forest-fixture'
import { unmountAll, type Mounted } from './harness'
import { connectionCards, openCard, usageCards, windowsIn } from './usage-cards'
import { drawnReady } from './drawn'

/**
 * The usage panel says each connection's usage in its card, one line per window: how much is used
 * and when it resets, under the age of the oldest reading. The exact reset is on the line's title
 * and in the window's accessible name, and the window takes focus, so a keyboard reaches it.
 */

afterEach(() => {
  unmountAll()
  delete (window as { api?: unknown }).api
  railFacts().update({ runningConversations: null })
  screenFacts().update({ forest: null })
  screenFacts().update({ processMemory: new Map() })
  screenFacts().update({ memoryUnmeasured: null })
})

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

type Usage = Record<Provider, ProviderUsageReading[]>

/** What the bridge answers, and the notice listener the shelf left with it. */
let current: Usage = { claude: [], codex: [], opencode: [] }
let told: ((message: ProvidersChangedMessage) => void) | null = null

/** The usage cards, opened from the title bar, reading these readings. */
async function shelf(
  usage: Usage,
  width = 900,
  running: readonly RunningConversation[] | null = runningSignInFixtures(),
): Promise<Mounted> {
  railFacts().update({ runningConversations: running })
  current = attributedUsageFixtures(usage)
  const listeners = new Set<(message: ProvidersChangedMessage) => void>()
  told = (message) => {
    for (const listener of listeners) listener(message)
  }
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      // Only the sign-ins are declared, so the cards are the two this file reads.
      providerConnections: async () =>
        providerConnectionFixtures().filter((row) => row.authMethod === 'sign-in'),
      providerUsage: () => Promise.resolve(current),
      onProvidersChanged: (listener: (message: ProvidersChangedMessage) => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
  }
  const m = await usageCards(width, 160)
  await settled()
  return m
}

async function settled(): Promise<void> {
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
}

const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()))

/**
 * Read the strip after its font has loaded and both dimensions stay unchanged for at least 150 ms
 * and ten frames: on a slow machine 150 ms can pass within two or three.
 * Width changes can wrap a cell even when an intervening height returns to the earlier value.
 */
async function steadyHeight(el: Element): Promise<number> {
  await drawnReady()
  let before = el.getBoundingClientRect()
  let steadySince = performance.now()
  let steadyFrames = 0
  const sizes: string[] = []
  for (let i = 0; i < 180; i += 1) {
    await frame()
    const now = el.getBoundingClientRect()
    sizes.push(`${now.width} × ${now.height}`)
    if (now.width !== before.width || now.height !== before.height) {
      steadySince = performance.now()
      steadyFrames = 0
    } else steadyFrames += 1
    if (steadyFrames >= 10 && performance.now() - steadySince >= 150) return now.height
    before = now
  }
  throw new Error(`the strip size never settled; last reads ${sizes.slice(-6).join(', ')}`)
}

/** Readings for both providers' 5-hour and weekly windows, and two windows the strip leaves out. */
function both(now: number): Usage {
  const at = now - 4 * MIN - 10_000
  return {
    claude: [
      {
        window: 'five_hour',
        period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
        usedPercent: 28,
        resetsAt: now + 3 * HOUR + 12 * MIN + 20_000,
        at,
      },
      {
        window: 'seven_day',
        period: { word: 'weekly', durationMs: 7 * 24 * HOUR, bucket: false, bucketName: null },
        usedPercent: 61,
        resetsAt: now + 2 * DAY + HOUR,
        at,
      },
      {
        window: 'seven_day_opus',
        period: { word: 'weekly Opus', durationMs: 7 * DAY, bucket: false, bucketName: null },
        usedPercent: 3,
        resetsAt: now + 2 * DAY,
        at,
      },
    ],
    codex: [
      {
        window: 'a 5-hour window',
        period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
        usedPercent: 12,
        resetsAt: now + HOUR + 14 * MIN + 20_000,
        at,
      },
      {
        window: 'a 7-day window',
        period: { word: 'weekly', durationMs: 7 * 24 * HOUR, bucket: false, bucketName: null },
        usedPercent: 35,
        resetsAt: now + 4 * DAY,
        at,
      },
      {
        window: 'a 7-day window (GPT-5.3-Codex-Spark)',
        period: {
          word: 'weekly',
          durationMs: 7 * DAY,
          bucket: true,
          bucketName: 'GPT-5.3-Codex-Spark',
        },
        usedPercent: 90,
        resetsAt: now + DAY,
        at,
      },
    ],
    opencode: [],
  }
}

/** A connection's windows, by the line each one says. The card need not be open to be read. */
function lines(m: Mounted, provider: 'claude' | 'codex'): string[] {
  return windowsIn(m.q(`usage-card-${provider}`)).map((box) =>
    text(box.querySelector('[data-cy="provider-usage-reading"]')!),
  )
}

const keys = (m: Mounted) => connectionCards(m).map((card) => card.dataset['cy'])
const facts = (m: Mounted) => m.all('usage-fact').map(text)

describe('the shelf says each provider’s usage', () => {
  it('🔴 four cells, both providers: window and age above, amount and relative reset below', async () => {
    const m = await shelf(both(Date.now()))
    expect(keys(m)).toEqual(['usage-card-claude', 'usage-card-codex'])
    expect(text(m.q('usage-read'))).toBe('Read 4m ago')
    expect(lines(m, 'claude')).toEqual([
      '5-hour 28% used · resets in 3 h 12 min',
      'Weekly 61% used · resets in 2 days',
    ])
    expect(lines(m, 'codex')).toEqual([
      '5-hour 12% used · resets in 1 h 14 min',
      'Weekly 35% used · resets in 4 days',
    ])
    // A closed card says its tightest window.
    expect(facts(m)).toEqual([
      'Weekly 61% used · resets in 2 days',
      'Weekly 35% used · resets in 4 days',
    ])
    // ⛔ A bucket the provider named and Claude's Opus week are not drawn: two windows a card,
    // never more, and neither reading reached one.
    expect(text(m.q('usage-cards'))).not.toContain('90%')
    expect(text(m.q('usage-cards'))).not.toContain(' 3%')
    expect(text(m.q('usage-cards'))).not.toContain('not read')
  })

  it.each([45, 80, 120, 200])('PROBE a delayed resize while each frame takes %i ms', async (each) => {
    await drawnReady()
    const quick = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (done) => window.setTimeout(() => quick(done), each)
    const box = document.createElement('div')
    box.style.cssText = 'width: 100px; height: 10px'
    document.body.append(box)
    let resize: number
    let frames = 0
    const later = (): void => {
      frames += 1
      if (frames === 5) box.style.height = '30px'
      else resize = requestAnimationFrame(later)
    }
    resize = requestAnimationFrame(later)
    try {
      expect(await steadyHeight(box)).toBe(30)
    } finally {
      window.requestAnimationFrame = quick
      cancelAnimationFrame(resize)
      box.remove()
    }
  })

  it('⛔ a further window does not grow the strip', async () => {
    const now = Date.now()
    const four = both(now)
    const plain: Usage = {
      claude: four.claude.slice(0, 2),
      codex: four.codex.slice(0, 2),
      opencode: [],
    }
    const a = await shelf(plain)
    await openCard(a, 'claude')
    const height = await steadyHeight(a.q('usage-cards'))
    a.unmount()
    const b = await shelf(four)
    await openCard(b, 'claude')
    expect(windowsIn(b.q('usage-cards'))).toHaveLength(4)
    expect(await steadyHeight(b.q('usage-cards'))).toBeCloseTo(height, 1)
  })

  it('🔴 a running group without returned windows stays unknown, without age or title, beside read windows', async () => {
    const now = Date.now()
    const m = await shelf({ claude: both(now).claude, codex: [], opencode: [] })
    const codex = await openCard(m, 'codex')
    expect(text(codex.querySelector('.connection')!)).toBe('Codex ChatGPT · subscription')
    expect(text(codex)).toContain('Usage not read yet')
    expect(windowsIn(codex)).toHaveLength(0)
    // An agent's row says what pressing it does; nothing else of the card has a title.
    expect(codex.querySelector('meter, [title]:not([data-cy^="usage-row-"])')).toBeNull()
    expect(codex.textContent).not.toMatch(/ago|%/)
    expect(m.q('app-usage').title).toContain('Codex · ChatGPT usage: unknown')
    // ⚑ The control, in the same mount: Claude's windows are read.
    expect(lines(m, 'claude')).toHaveLength(2)
    expect(text(m.q('usage-card-claude'))).not.toContain('not read')
  })

  it.each(['absent', 'present', 'unread'] as const)(
    'draws only account-reported windows when Claude 5h is %s',
    async (state) => {
      const now = Date.now()
      const readings = both(now)
      const fiveHour = readings.claude[0]!
      const m = await shelf({
        claude: [
          ...(state === 'absent'
            ? []
            : [
                {
                  ...fiveHour,
                  ...(state === 'unread' ? { usedPercent: null, resetsAt: null } : {}),
                },
              ]),
          readings.claude[1]!,
        ],
        codex: readings.codex.slice(1, 2),
        opencode: [],
      })
      expect(lines(m, 'claude')).toHaveLength(state === 'absent' ? 1 : 2)
      expect(lines(m, 'claude').at(-1)).toContain('61%')
      const line = m.q('app-usage').title
      if (state === 'absent') {
        expect(line).not.toContain('Claude · subscription 5-hour')
        expect(text(m.q('usage-card-claude'))).not.toContain('5-hour')
      } else if (state === 'unread') {
        expect(lines(m, 'claude')[0]).toBe(
          '5-hour limit: how much is used isn’t said; it hasn’t said when it resets.',
        )
        expect(line).toContain('Claude · subscription 5-hour usage: unknown')
      } else {
        expect(lines(m, 'claude')[0]).toContain('28%')
        expect(line).toContain('Claude · subscription 5-hour usage: 28% used')
      }
    },
  )

  it('🔴 a provider that reported only its weekly window draws that one cell, and no 5-hour one', async () => {
    const now = Date.now()
    const weekly = both(now).codex.slice(1, 2)
    const m = await shelf({ claude: both(now).claude, codex: weekly, opencode: [] })
    expect(lines(m, 'codex')).toEqual(['Weekly 35% used · resets in 4 days'])
    expect(text(m.q('usage-card-codex'))).not.toContain('5-hour')
    expect(text(m.q('usage-cards'))).not.toContain('not read')
    expect(windowsIn(m.q('usage-cards'))).toHaveLength(3)
  })

  it('🔴 an empty answer retains both running groups without inventing any quota window', async () => {
    const m = await shelf({ claude: [], codex: [], opencode: [] })
    expect(keys(m)).toEqual(['usage-card-claude', 'usage-card-codex'])
    expect(windowsIn(m.q('usage-cards'))).toHaveLength(0)
    expect(facts(m)).toEqual(['Usage not read yet', 'Usage not read yet'])
    expect(m.all('usage-read')).toHaveLength(0)
  })

  it('⚑ the control: a 5-hour reading from Codex is drawn, so a real reading is never lost', async () => {
    const m = await shelf(both(Date.now()))
    expect(lines(m, 'codex')[0]).toContain('5-hour 12%')
    expect(windowsIn(m.q('usage-cards'))).toHaveLength(4)
  })

  it('⚑ an amount or a reset the provider did not say is said as not said', async () => {
    const now = Date.now()
    const m = await shelf({
      claude: [
        {
          window: 'five_hour',
          period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
          usedPercent: null,
          resetsAt: now + 2 * HOUR + 20_000,
          at: now,
        },
        {
          window: 'seven_day',
          period: { word: 'weekly', durationMs: 7 * 24 * HOUR, bucket: false, bucketName: null },
          usedPercent: 40,
          resetsAt: null,
          at: now,
        },
      ],
      codex: [],
      opencode: [],
    })
    expect(lines(m, 'claude')).toEqual([
      '5-hour limit: how much is used isn’t said; it resets in 2 h.',
      'Weekly limit: 40% used; it hasn’t said when it resets.',
    ])
  })

  it('🔴 a reset already past is said in the past, never as the window now', async () => {
    const now = Date.now()
    const m = await shelf({
      claude: [
        {
          window: 'five_hour',
          period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
          usedPercent: 95,
          resetsAt: now - 2 * HOUR,
          at: now - 3 * HOUR,
        },
      ],
      codex: [],
      opencode: [],
    })
    expect(lines(m, 'claude')).toEqual(['5-hour limit: was 95% used; it reset 2 h ago.'])
    const title = windowsIn(m.q('usage-card-claude'))[0]!.querySelector<HTMLElement>(
      '[title]',
    )!.title
    expect(title).toContain(`Reset ${fullTime(now - 2 * HOUR)}`)
    // ⚑ The control: one ahead is "resets in".
    expect(title).not.toContain('Resets ')
  })

  it('🔴 the exact reset is on hover and in the name a keyboard reaches', async () => {
    const now = Date.now()
    const usage = both(now)
    const m = await shelf(usage)
    const box = windowsIn(await openCard(m, 'claude'))[0]!
    const exact = fullTime(usage.claude[0]!.resetsAt!)
    expect(exact).not.toBe('')
    // Hover: the title carries the exact moment and when the reading came.
    const title = box.querySelector<HTMLElement>('[data-cy="provider-usage-reading"]')!.title
    expect(title).toContain(`Resets ${exact}\nReceived ${fullTime(usage.claude[0]!.at)}`)
    // Before it is reached, the visible words do not carry the exact moment.
    expect(box.innerText).not.toContain(exact)
    // Keyboard: the window takes focus, and its accessible name is the whole of what it says.
    expect(box.tabIndex).toBe(0)
    expect(box.getAttribute('role')).toBe('group')
    box.focus()
    expect(document.activeElement).toBe(box)
    const name = box.getAttribute('aria-label')!
    expect(name).toContain('5-hour limit: 28% used; it resets in 3 h 12 min.')
    expect(name).toContain(exact)
  })

  it('🔴 every value line is one weight, read or not', async () => {
    const now = Date.now()
    const m = await shelf({ claude: [], codex: both(now).codex.slice(0, 2), opencode: [] })
    const read = [
      ...m
        .q('usage-card-codex')
        .querySelectorAll<HTMLElement>('[data-cy="provider-usage-reading"]'),
    ]
    const claude = await openCard(m, 'claude')
    const unread = [...claude.querySelectorAll('p')].filter(
      (el) => text(el) === 'Usage not read yet',
    )
    // The mix: Claude's group unknown, Codex's two reported windows read.
    expect(unread).toHaveLength(1)
    expect(read).toHaveLength(2)
    const weights = [...read, ...unread].map((el) => getComputedStyle(el).fontWeight)
    expect(new Set(weights).size, `weights ${weights.join(', ')}`).toBe(1)
    // ⚑ The control: the reading can tell weights apart — a card's connection is heavier.
    expect(getComputedStyle(claude.querySelector('.connection strong')!).fontWeight).not.toBe(
      weights[0],
    )
  })

  it('a usage notice fills reported unread windows; nothing polls', async () => {
    const now = Date.now()
    const m = await shelf({ claude: [], codex: [], opencode: [] })
    expect(facts(m)).toHaveLength(2)
    current = attributedUsageFixtures(both(now))
    // ⛔ The control: nothing moves without a notice.
    await new Promise((done) => setTimeout(done, 50))
    expect(facts(m)).toEqual(['Usage not read yet', 'Usage not read yet'])
    told!({ what: 'usage', provider: 'claude' })
    await settled()
    expect(text(m.q('usage-cards'))).not.toContain('not read')
    expect(windowsIn(m.q('usage-cards'))).toHaveLength(4)
  })
})

describe('the agents running now, and the memory they hold', () => {
  const MB = 1024 ** 2
  let m: Mounted
  const counts = () => connectionCards(m).map((card) => text(card.querySelector('.count')!))
  const FOREST = forestOf([
    conv('sess_a', null, { running: 'in-a-window' }),
    conv('sess_b', 'sess_a', { running: 'unwatched' }),
    conv('sess_c', 'sess_a', { running: 'unwatched', provider: 'codex' }),
    conv('sess_d', 'sess_a', { running: 'not-running', provider: 'codex' }),
  ])

  function countedAgents(codexState: RunningConversation['state']): RunningConversation[] {
    return [
      {
        sessionId: 'sess_a',
        provider: 'claude',
        connectionId: 'claude:sign-in',
        state: { is: 'idle' },
      },
      {
        sessionId: 'sess_b',
        provider: 'claude',
        connectionId: 'claude:sign-in',
        state: { is: 'active' },
      },
      { sessionId: 'sess_c', provider: 'codex', connectionId: 'codex:sign-in', state: codexState },
    ]
  }

  it('shows running agents and their memory before any graph has been opened', async () => {
    screenFacts().update({ forest: null })
    railFacts().update({
      runningConversations: countedAgents({ is: 'in-the-background', what: 'read the menu' }),
    })
    screenFacts().update({
      processMemory: new Map([
        ['sess_a', 300 * MB],
        ['sess_b', 200 * MB],
        ['sess_c', 100 * MB],
        // A stopped conversation in the previous memory sample is not added in.
        ['sess_d', 900 * MB],
      ]),
    })
    m = await shelf(both(Date.now()), 900, useWhoCalledWhom().runningConversations.value)
    expect(text(m.q('usage-working'))).toBe('1 working')
    expect(m.q('usage-working').querySelector('[data-working-count]')).not.toBeNull()
    expect(text(m.q('usage-totals'))).toBe('of 3 agents open · 600 MB memory')
    expect(counts()).toEqual(['1 working', 'None working'])
    expect(m.q('app-usage').getAttribute('aria-label')).toContain(
      '1 working of 3 agents open. Their memory: 600 MB',
    )
    // The windows are unchanged.
    expect(windowsIn(m.q('usage-cards'))).toHaveLength(4)
  })

  it('🔴 where main could not measure memory, the block says so as the agent cards do', async () => {
    const said = 'BroBot can’t measure its agents’ memory and CPU on Windows yet.'
    screenFacts().update({ forest: FOREST })
    railFacts().update({ runningConversations: countedAgents({ is: 'idle' }) })
    screenFacts().update({ memoryUnmeasured: said })
    m = await shelf(both(Date.now()), 900, useWhoCalledWhom().runningConversations.value)
    // The count does not need the memory reading.
    expect(counts()).toEqual(['1 working', 'None working'])
    expect(text(m.q('usage-totals'))).toBe('of 3 agents open · not measured')
    expect(m.q('usage-memory').title).toBe(said)
    expect(m.q('app-usage').getAttribute('aria-label')).toContain(`Their memory: ${said}`)
  })

  it('⚑ the control: before the forest is read, both blocks say not read yet', async () => {
    m = await shelf(both(Date.now()), 900, useWhoCalledWhom().runningConversations.value)
    expect(text(m.q('usage-working'))).toBe('Agents not read yet')
    expect(m.all('usage-totals')).toHaveLength(0)
    expect(m.q('app-usage').getAttribute('aria-label')).toBe(
      'Agents: not read yet. Their memory: not read yet',
    )
  })

  it('⚑ none running: no agents, nothing held', async () => {
    screenFacts().update({ forest: forestOf([conv('sess_a', null)]) })
    railFacts().update({ runningConversations: [] })
    m = await shelf(both(Date.now()), 900, useWhoCalledWhom().runningConversations.value)
    expect(text(m.q('usage-working'))).toBe('0 working')
    expect(text(m.q('usage-totals'))).toBe('of 0 agents open · 0 MB memory')
    // No launch read has named a set-up connection here, and none is in use.
    expect(connectionCards(m)).toHaveLength(0)
  })
})
