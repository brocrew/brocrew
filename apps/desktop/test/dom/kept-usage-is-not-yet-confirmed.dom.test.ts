import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { createModelLists } from '../lib/provider-launch-fixture'
import { compatibilityConnectionId, providerDescriptor } from '@brobot2/shared'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ProviderCard from '../../src/renderer/src/components/ProviderCard.vue'
import WaitingOnYou from '../../src/renderer/src/components/WaitingOnYou.vue'

import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { providerConditions, type ProviderLimitSeen } from '../../src/shared/provider-limit'
import type { ProviderUsageReading, ProvidersChangedMessage } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'
import { openCard, usageCards, usagePills, windowsIn } from './usage-cards'
import { answerTheCatalogue } from './answered-catalogue'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { runningSignInFixtures } from './provider-launch.fixture'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const queue = usePersonsQueue()
type Usage = Record<'claude' | 'codex', ProviderUsageReading[]>
let current: Usage
let notify: ((message: ProvidersChangedMessage) => void) | undefined

const text = (node: Element): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()
async function settled(): Promise<void> {
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
}

function readings(now: number, kept: boolean): Usage {
  const at = now - 4 * MIN - 10_000
  const one = (
    window: string,
    resetsAt: number,
    word: string,
    durationMs: number,
    provider: 'claude' | 'codex',
  ): ProviderUsageReading => ({
    connectionId: compatibilityConnectionId(provider, 'sign-in'),
    period: { word, durationMs, bucket: false, bucketName: null },
    window,
    usedPercent: 82,
    resetsAt,
    at,
    ...(kept ? { unconfirmed: true } : {}),
    warning: kept
      ? null
      : {
          provider,
          window,
          standing: 'about-to-stop',
          resetsAt,
          at,
          said: `${provider} is approaching its rate limit (${window}) — 82% used, by its latest reading`,
          meaning: { word, used: 82, untimed: false },
        },
  })
  return {
    claude: [
      one('five_hour', now + 4 * HOUR, '5-hour', 5 * HOUR, 'claude'),
      one('seven_day', now + 6 * DAY, 'weekly', 7 * DAY, 'claude'),
    ],
    codex: [
      one('a 5-hour window', now + 4 * HOUR, '5-hour', 5 * HOUR, 'codex'),
      one('a 7-day window', now + 6 * DAY, 'weekly', 7 * DAY, 'codex'),
    ],
  }
}

function bridge(usage: Usage): void {
  current = usage
  const listeners = new Set<(message: ProvidersChangedMessage) => void>()
  notify = (message) => {
    for (const listener of listeners) listener(message)
  }
  ;(window as unknown as { api: unknown }).api = {
    runtime: {
      // Only the sign-ins are declared, so the cards are the two this file reads.
      providerConnections: async () =>
        providerConnectionFixtures().filter((row) => row.authMethod === 'sign-in'),
      providerUsage: async () => current,
      onProvidersChanged: (listener: (message: ProvidersChangedMessage) => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      checkProviderAuth: async () => ({ state: 'absent', reason: 'Not signed in' }),
      apiKeyStatus: async () => ({ set: false, inUse: false, changedAt: null }),
    },
  }
}

function walls(now: number, confirmed: boolean): ProviderLimitSeen[] {
  return confirmed
    ? [
        {
          provider: 'claude',
          window: 'seven_day',
          standing: 'about-to-stop',
          resetsAt: now + 6 * DAY,
          at: now,
          said: 'claude is approaching its rate limit (seven_day) — 82% used, by its latest reading',
          meaning: { word: 'weekly', used: 82, untimed: false },
        },
      ]
    : []
}

function supplyWalls(now: number, confirmed: boolean): void {
  queue.supply(
    null,
    null,
    {
      held: new Set(),
      answerable: new Map(),
      answeredFromHere: new Set(),
      now,
      lastLookAnswered: { questions: true, decisions: true },
    },
    {
      travel: () => {},
      settle: () => {},
      takeOver: () => {},
      open: () => {},
    },
    {
      walked: {
        rows: walls(now, confirmed),
        walk: 'every-provider-wall-recently-recorded',
        ledgers: 1,
        rowsUnread: 0,
      },
      lastLookAnswered: true,
    },
  )
}

async function shelf(usage: Usage, width = 1100): Promise<Mounted> {
  railFacts().update({ runningConversations: runningSignInFixtures() })
  bridge(usage)
  const m = await usageCards(width, 200)
  await settled()
  return m
}

async function provider(now: number, usage: Usage, confirmed = false): Promise<Mounted> {
  bridge(usage)
  const catalogue: ModelList = {
    provider: 'claude',
    notAsked: null,
    standIn: null,
    models: [],
    lastPicked: null,
    startsOn: null,
  }
  const lists = createModelLists(() => ({
    modelList: async () => catalogue,
    addHandAddedModel: async () => [],
    deleteHandAddedModel: async () => [],
  }))
  const m = mount(
    ProviderCard,
    {
      provider: 'claude',
      descriptor: providerDescriptor('claude'),
      capabilities: null,
      limit: providerConditions(walls(now, confirmed), now)[0] ?? null,
      limitsRead: true,
      clock: now,
      version: null,
      readings: usage.claude,
      resources: null,
      resourcesPaused: false,
      resourcesError: null,
      loginMoved: 0,
      lists,
    },
    { width: 720, height: 1200 },
  )
  await settled()
  return m
}

async function waiting(now: number, usage: Usage, confirmed = false): Promise<Mounted> {
  await shelf(usage)
  supplyWalls(now, confirmed)
  const m = mount(WaitingOnYou, { clock: now }, { width: 1040, height: 900 })
  await settled()
  return m
}

afterEach(() => {
  unmountAll()
  queue.forget()
  railFacts().update({ runningConversations: null })
  delete (window as { api?: unknown }).api
})

beforeAll(answerTheCatalogue)

describe('a kept usage reading is not yet confirmed', () => {
  it('marks all four top-bar readings with their age and a focusable honest name', async () => {
    const m = await shelf(readings(Date.now(), true), 720)
    let seen = 0
    for (const provider of ['claude', 'codex']) {
      const card = await openCard(m, provider)
      for (const box of windowsIn(card)) {
        seen += 1
        const note = box.querySelector<HTMLElement>('[data-cy="provider-usage-unconfirmed"]')!
        expect(text(note)).toBe('Not yet confirmed · read 4m ago')
        expect(box.getAttribute('aria-label')).toContain('Not yet confirmed')
        expect(box.getAttribute('aria-label')!.match(/Not yet confirmed/g)).toHaveLength(1)
        expect(text(box)).toContain('82% used')
        expect(box.querySelector('[title]')!.getAttribute('title')).toContain('Not yet confirmed')
        const bounds = card.getBoundingClientRect()
        const mark = note.getBoundingClientRect()
        expect(mark.width).toBeGreaterThan(0)
        expect(mark.left).toBeGreaterThanOrEqual(bounds.left)
        expect(mark.right).toBeLessThanOrEqual(bounds.right)
        expect(mark.bottom).toBeLessThanOrEqual(bounds.bottom)
        expect(box.tabIndex).toBe(0)
        expect(box.querySelector('.warn, .ahead, [data-cy="provider-usage-ahead"]')).toBeNull()
        expect(box.querySelector('meter')!.classList.contains('historical')).toBe(true)
      }
    }
    expect(seen).toBe(4)
  })

  it('names a kept reading on a working connection’s pill as not yet confirmed', async () => {
    bridge(readings(Date.now(), true))
    railFacts().update({
      runningConversations: runningSignInFixtures().map((row) => ({
        ...row,
        state: { is: 'active' as const },
      })),
    })
    const m = await usageCards(900, 200)
    await settled()
    expect(usagePills(m)).toHaveLength(2)
    for (const pill of usagePills(m)) {
      expect(pill.getAttribute('aria-label')).toContain('(Not yet confirmed)')
      expect(pill.title).toBe(pill.getAttribute('aria-label'))
    }
  })

  it('keeps the confirmed top-bar words and removes the mark on a usage notice', async () => {
    const now = Date.now()
    const m = await shelf(readings(now, true))
    current = readings(now, false)
    notify!({ what: 'usage', provider: 'claude' })
    await settled()
    expect(text(m.q('usage-read'))).toBe('Read 4m ago')
    expect(text(m.host)).not.toContain('Not yet confirmed')
    const boxes = windowsIn(m.host)
    expect(boxes).toHaveLength(4)
    for (const box of boxes) {
      expect(text(box)).toContain('82% used')
      expect(box.getAttribute('aria-label')).not.toContain('Not yet confirmed')
    }
    expect(m.q('app-usage').title).not.toContain('Not yet confirmed')
  })

  it('keeps running groups unknown without quota windows when another sign-in drops retained readings', async () => {
    const m = await shelf(readings(Date.now(), true))
    current = { claude: [], codex: [] }
    notify!({ what: 'usage', provider: 'claude' })
    await settled()
    expect(m.all('usage-fact').map(text)).toEqual(['Usage not read yet', 'Usage not read yet'])
    expect(windowsIn(m.host)).toHaveLength(0)
    expect(m.all('usage-read')).toHaveLength(0)
    expect(m.q('app-usage').title).toContain('· subscription usage: unknown')
    expect(m.q('app-usage').title).toContain('· ChatGPT usage: unknown')
    expect(text(m.host)).not.toContain('Not yet confirmed')
    expect(text(m.host)).not.toContain('82%')
  })

  it('keeps the Providers empty state for readings dropped on another sign-in', async () => {
    const m = await provider(Date.now(), { claude: [], codex: [] })
    expect(m.all('provider-usage-none')).toHaveLength(0)
    expect(m.all('provider-usage')).toHaveLength(0)
    expect(m.all('provider-usage-unconfirmed')).toHaveLength(0)
    expect(m.all('provider-usage-ahead')).toHaveLength(0)
  })

  it('draws no Waiting usage line or obligation for a kept unconfirmed reading', async () => {
    const now = Date.now()
    const m = await waiting(now, readings(now, true))
    expect(m.all('persons-queue-walls')).toHaveLength(0)
    expect(text(m.host)).not.toMatch(/Not yet confirmed|82%|is near|Usage ahead of time/)
    expect(queue.corner.value?.count ?? 0).toBe(0)
  })

  it('keeps the confirmed Waiting usage warning unchanged and removes the kept word', async () => {
    const now = Date.now()
    const m = await waiting(now, readings(now, false), true)
    expect(text(m.q('persons-queue-wall-says-claude'))).toContain(
      'Claude is near its weekly limit (82% used)',
    )
    expect(m.q('persons-queue-wall-claude').dataset['standing']).toBe('about-to-stop')
    expect(text(m.host)).not.toContain('Not yet confirmed')
  })

  it('keeps Waiting empty for readings dropped by another sign-in', async () => {
    const now = Date.now()
    const m = await waiting(now, readings(now, true))
    current = { claude: [], codex: [] }
    notify!({ what: 'usage', provider: 'claude' })
    await settled()
    expect(m.all('persons-queue-walls')).toHaveLength(0)
    expect(text(m.host)).not.toContain('Not yet confirmed')
  })

  it('shows a newly confirmed Claude warning while the Codex readings remain kept', async () => {
    const now = Date.now()
    const m = await waiting(now, readings(now, true))
    current = { claude: readings(now, false).claude, codex: readings(now, true).codex }
    supplyWalls(now, true)
    notify!({ what: 'usage', provider: 'claude' })
    await settled()
    expect(text(m.q('persons-queue-wall-says-claude'))).toContain(
      'Claude is near its weekly limit (82% used)',
    )
    expect(m.all('persons-queue-wall-codex')).toHaveLength(0)
    expect(text(m.host)).not.toContain('Not yet confirmed')
    const panel = document.querySelector('[data-cy="app-usage-cards"]')!
    expect(text(panel.querySelector('[data-cy="usage-read"]')!)).toBe('Read 4m ago')
    for (const provider of ['claude', 'codex']) {
      const card = panel.querySelector(`[data-cy="usage-card-${provider}"]`)!
      const boxes = windowsIn(card)
      expect(boxes).toHaveLength(2)
      for (const box of boxes) {
        expect(text(box).includes('Not yet confirmed · read 4m ago')).toBe(provider === 'codex')
      }
    }
  })
})
