import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, provide } from 'vue'
import { PROVIDER_DESCRIPTORS, type Provider } from '@brobot2/shared'
import { desktopClient } from '../lib/desktop-client'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { providerConnectionFixtures, providersBridge } from '../../look/fixtures/providers'
import AppTitleBar from '../../src/renderer/src/components/AppTitleBar.vue'
import {
  railFacts,
  screenFacts,
  useWhoCalledWhom,
  type RunningConversation,
} from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { ProviderUsageReading } from '../../src/shared/runtime-ipc'
import { conv, forestOf } from './forest-fixture'
import { mount, unmountAll, type Mounted } from './harness'
import { drawnReady } from './drawn'
import {
  attributedUsageFixtures,
  provideIdlePlaceNavigator,
  runningSignInFixtures,
} from './provider-launch.fixture'
import { connectionCards, openCard, usagePills, words } from './usage-cards'

/**
 * The window's usage in its title bar, for every screen: a pill for each connection with an agent
 * working, the agents' memory and an arrow whose name says it all. A press opens the usage panel;
 * Escape closes it. Fictional readings only.
 */

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }
const HOUR = 3_600_000

afterEach(async () => {
  unmountAll()
  vi.restoreAllMocks()
  delete (window as { api?: unknown }).api
  railFacts().update({ runningConversations: null })
  screenFacts().update({ forest: null })
  screenFacts().update({ processMemory: new Map() })
  screenFacts().update({ memoryUnmeasured: null })
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})

type Usage = Record<Provider, ProviderUsageReading[]>

async function settledTitle(): Promise<void> {
  await drawnReady()
  await new Promise<void>((done) => requestAnimationFrame(() => done()))
  await nextTick()
}

async function bar(
  usage: Usage,
  running: readonly RunningConversation[] | null = runningSignInFixtures(),
): Promise<Mounted> {
  railFacts().update({ runningConversations: running })
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections: async () => providerConnectionFixtures(),
      providerUsage: () => Promise.resolve(attributedUsageFixtures(usage)),
      onProvidersChanged: () => () => {},
    },
  }
  await page.viewport(1180, 840)
  const Frame = defineComponent(() => {
    provideIdlePlaceNavigator()
    return () => h(AppTitleBar, { info: null, error: null })
  })
  const m = mount(Frame, {}, { width: 1180, height: 32 })
  m.host.style.flexDirection = 'column'
  await settledTitle()
  return m
}

const working = (): RunningConversation[] =>
  runningSignInFixtures().map((one) => ({ ...one, state: { is: 'active' } }))

const READ: Usage = (() => {
  const now = Date.now()
  return {
    claude: [
      {
        window: 'five_hour',
        usedPercent: 28,
        resetsAt: now + 3 * HOUR,
        at: now - 60_000,
        period: { word: '5-hour', durationMs: 5 * HOUR, bucket: false, bucketName: null },
      },
      {
        window: 'seven_day',
        usedPercent: 61.4,
        resetsAt: now + 48 * HOUR,
        at: now - 60_000,
        period: { word: 'weekly', durationMs: 7 * 24 * HOUR, bucket: false, bucketName: null },
      },
    ],
    codex: [
      {
        window: 'a 7-day window',
        usedPercent: 35,
        resetsAt: now + 96 * HOUR,
        at: now,
        period: { word: 'weekly', durationMs: 7 * 24 * HOUR, bucket: false, bucketName: null },
      },
    ],
    opencode: [],
  }
})()

describe('the title bar’s usage', () => {
  it('🔴 shows the agents and their memory, and names each window’s use on hover', async () => {
    railFacts().update({
      runningConversations: [
        {
          sessionId: 'sess_a',
          provider: 'claude',
          connectionId: 'claude:sign-in',
          state: { is: 'active' },
        },
        {
          sessionId: 'sess_b',
          provider: 'codex',
          connectionId: 'codex:sign-in',
          state: { is: 'idle' },
        },
      ],
    })
    screenFacts().update({
      forest: forestOf([
        conv('sess_a', null, { running: 'in-a-window' }),
        conv('sess_b', 'sess_a', { running: 'unwatched', provider: 'codex' }),
        conv('sess_c', 'sess_a', { running: 'not-running' }),
      ]),
    })
    screenFacts().update({
      processMemory: new Map([
        ['sess_a', 600 * 1024 * 1024],
        ['sess_b', 700 * 1024 * 1024],
      ]),
    })
    const m = await bar(READ, useWhoCalledWhom().runningConversations.value)
    const line = m.q('app-usage')
    expect(words(m.q('app-usage-memory'))).toBe('1.3 GB')
    // The short bar retains the full plain usage sentences for hover and accessibility.
    expect(line.getAttribute('aria-label')).toBe(line.title)
    expect(line.title).toContain('1 working of 2 agents open. Their memory: 1.3 GB')
    expect(line.title).toContain('Claude · subscription 5-hour usage: 28% used')
    expect(line.title).toContain('Claude · subscription weekly usage: 61% used')
    expect(line.title).toContain('Codex · ChatGPT weekly usage: 35% used')
    // Each connection with an agent running has a pill, with its working count and highest amount.
    expect(usagePills(m).map((one) => words(one.querySelector('.pill-count')!))).toEqual(['1', '0'])
    const pill = usagePills(m)[0]!
    expect(pill.dataset['cy']).toBe('usage-pill-claude')
    expect(words(pill.querySelector('.pill-name')!)).toBe('Claude subscription')
    expect(words(pill.querySelector('.pill-count')!)).toBe('1')
    expect(words(pill.querySelector('.pill-usage')!)).toBe('61%')
    expect(pill.querySelectorAll('.pill-bar')).toHaveLength(2)
  })

  it('⚑ before the running list is read it says unknown without inventing provider windows', async () => {
    const m = await bar({ claude: [], codex: [], opencode: [] }, null)
    expect(m.q('app-usage').title).toBe('Agents: not read yet. Their memory: not read yet')
    expect(usagePills(m)).toHaveLength(0)
    expect(m.all('app-usage-memory')).toHaveLength(0)
    m.q('app-usage').click()
    await nextTick()
    expect(words(m.q('usage-working'))).toBe('Agents not read yet')
    expect(connectionCards(m)).toHaveLength(0)
    expect(m.q('app-usage-cards').textContent).not.toMatch(/5-hour|weekly|%/i)
  })

  it('⛔ it can be pressed inside the bar the window is moved by', async () => {
    const m = await bar(READ, working())
    expect(
      getComputedStyle(m.q('app-titlebar')).getPropertyValue('-webkit-app-region').trim(),
    ).toBe('drag')
    expect(usagePills(m)).toHaveLength(2)
    for (const control of [...usagePills(m), m.q('app-usage')]) {
      expect(control.tagName).toBe('BUTTON')
      expect(control.tabIndex).toBe(0)
      expect(getComputedStyle(control).getPropertyValue('-webkit-app-region').trim()).toBe(
        'no-drag',
      )
      const box = control.getBoundingClientRect()
      expect(
        control.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
      ).toBe(true)
    }
  })

  it('🔴 a press opens the usage cards under it, and Escape closes them', async () => {
    const m = await bar(READ)
    const cards = m.q('app-usage-cards')
    expect(cards.matches(':popover-open')).toBe(false)
    m.q('app-usage').click()
    await nextTick()
    expect(cards.matches(':popover-open')).toBe(true)
    expect(cards.getAttribute('role')).toBe('dialog')
    expect(cards.getAttribute('aria-label')).toBe('Usage and agents')
    expect((await openCard(m, 'claude')).textContent).toContain('5-hour 28% used · resets in')
    expect(cards.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      m.q('app-usage').getBoundingClientRect().bottom - 0.5,
    )
    expect(cards.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    await userEvent.keyboard('{Escape}')
    await nextTick()
    expect(cards.matches(':popover-open')).toBe(false)
  })

  it('places usage after the left-aligned window title', async () => {
    const m = await bar(READ, working())
    const title = m.q('window-title').getBoundingClientRect()
    for (const part of [...usagePills(m), m.q('app-usage')]) {
      expect(title.right).toBeLessThanOrEqual(part.getBoundingClientRect().left + 0.5)
    }
    expect(m.q('app-usage').getBoundingClientRect().right).toBeLessThanOrEqual(1180)
    expect(title.left).toBeLessThan(1180 / 2)
  })
})

describe('a long window title leaves usage its own room', () => {
  /** A data folder's name as long as a file system allows, as `windowTitleFor` would put it. */
  const LONG = `BroCrew — ${'bakery-menu-design-review-and-autumn-recipes-'.repeat(6).slice(0, 255)}`

  it.each([760, 1180])('at %ipx the title ends before the usage line', async (width) => {
    railFacts().update({ runningConversations: working() })
    ;(window as { api?: unknown }).api = {
      runtime: {
        providerUsage: () => Promise.resolve(attributedUsageFixtures(READ)),
        onProvidersChanged: () => () => {},
      },
    }
    await page.viewport(width, 840)
    const info = {
      name: 'BroCrew',
      version: '0.0.0',
      windowTitle: LONG,
      build: { id: 'abc1234', commit: 'abc1234dead', dirty: false },
      db: { migrationsApplied: 7 },
    }
    const m = mount(AppTitleBar, { info, error: null }, { width, height: 32 })
    await new Promise((done) => setTimeout(done, 0))
    await nextTick()
    const title = m.q('window-title').getBoundingClientRect()
    const usage = m.q('app-usage').getBoundingClientRect()
    expect(usagePills(m)).toHaveLength(2)
    for (const pill of usagePills(m)) {
      expect(title.right, 'the title runs under a pill').toBeLessThanOrEqual(
        pill.getBoundingClientRect().left + 0.5,
      )
      // The pills give way first: none reaches the arrow.
      expect(pill.parentElement!.getBoundingClientRect().right).toBeLessThanOrEqual(
        usage.left + 0.5,
      )
    }
    expect(title.right, 'the title runs under usage').toBeLessThanOrEqual(usage.left + 0.5)
    expect(usage.width).toBeGreaterThan(0)
    expect(usage.right).toBeLessThanOrEqual(width)
    expect(m.q('window-title').title).toBe(LONG)
    expect(m.host.textContent).not.toContain('Saved locally')
  })
})

it('places fictional raw windows by supplied period facts and excludes supplied bucket readings', async () => {
  const now = Date.now()
  const reading: ProviderUsageReading = {
    window: 'fern native history without a duration',
    usedPercent: 23,
    resetsAt: now + HOUR,
    at: now,
    period: { word: 'weekly', durationMs: 9 * HOUR, bucket: false, bucketName: null },
  }
  const mounted = await bar({
    claude: [
      reading,
      {
        ...reading,
        usedPercent: 99,
        period: { word: '5-hour', durationMs: 9 * HOUR, bucket: true, bucketName: 'Fern branch' },
      },
    ],
    codex: [],
    opencode: [],
  })
  const line = mounted.q('app-usage')
  expect(line.title).toContain('weekly usage: 23% used')
  expect(line.title).not.toContain('99%')
})

async function namedTitle(name: string, delayed = false) {
  providersBridge()
  railFacts().update({ runningConversations: runningSignInFixtures() })
  const raw = vi.spyOn(window.api.runtime, 'providerCatalogue')
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  const runtime = {
    ...window.api.runtime,
    providerUsage: vi.fn(async () => attributedUsageFixtures(READ)),
    providerCatalogue: vi.fn(async function (this: object) {
      expect(this).toBe(runtime)
      if (delayed) await hold
      return PROVIDER_DESCRIPTORS.map((row) => ({
        ...row,
        displayName: row.id === 'claude' ? name : 'Birch',
      }))
    }),
  }
  const api = desktopClient(
    () => runtime,
    () => undefined,
  )
  const Root = defineComponent({
    setup() {
      provideIdlePlaceNavigator()
      provide(CLIENT_PROVIDERS, api)
      return () => h(AppTitleBar, { info: null, error: null })
    },
  })
  const m = mount(Root, {}, { width: 1180, height: 32 })
  m.host.style.flexDirection = 'column'
  await settledTitle()
  return { m, raw, runtime, release: () => release() }
}

it('uses selected names in real title usage with the same numbers and popover action', async () => {
  const first = await namedTitle('Fern')
  const line = first.m.q('app-usage')
  expect(line.title).toContain('0 working of 2 agents open. Their memory: not read yet')
  expect(line.title).toContain('Birch · ChatGPT weekly usage: 35% used')
  expect(line.getAttribute('aria-label')).toBe(line.title)
  expect(line.title).toContain('Fern · subscription 5-hour usage: 28% used')
  const second = await namedTitle('Willow')
  expect(second.m.q('app-usage').title).toContain('Willow · subscription 5-hour usage: 28% used')
  expect(line.title).toContain('Fern · subscription 5-hour usage: 28% used')
  line.click()
  await nextTick()
  expect(first.m.q('app-usage-cards').matches(':popover-open')).toBe(true)
  const card = await openCard(first.m, 'claude')
  expect(words(card.querySelector('.connection')!)).toContain('Fern subscription')
  expect(card.textContent).toContain('5-hour 28% used · resets in')
  expect(first.runtime.providerUsage.mock.results).toHaveLength(1)
  expect(first.raw).not.toHaveBeenCalled()
  expect(second.raw).not.toHaveBeenCalled()
})

it('retains title usage amounts while names are unread and updates on their selected answer', async () => {
  const out = await namedTitle('Fern', true)
  const line = out.m.q('app-usage')
  expect(line.title).toContain('28%')
  expect(line.title).toMatch(/provider/i)
  expect(line.title).not.toContain('Claude')
  out.release()
  await vi.waitFor(() => expect(line.title).toContain('Fern · subscription 5-hour usage: 28% used'))
  expect(out.runtime.providerCatalogue).toHaveBeenCalledTimes(1)
  expect(out.raw).not.toHaveBeenCalled()
})
