import { listingOf } from '../lib/listing-of'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { settleTicks } from '../helpers/test-timing'
import type { AgentState } from '../../src/shared/agent-state-contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { page } from 'vitest/browser'
import AppTitleBar from '../../src/renderer/src/components/AppTitleBar.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import {
  railFacts,
  screenFacts,
  useWhoCalledWhom,
} from '../../src/renderer/src/composables/useWhoCalledWhom'

import type {
  Provider,
  ResumableSessionInfo,
  RuntimeStatesMessage,
  UnresumableSessionInfo,
} from '../../src/shared/runtime-ipc'
import { conv, forestOf } from './forest-fixture'
import { assertDrawn, drawnReady } from './drawn'
import { mount, unmountAll, type Mounted } from './harness'
import { forgetClientModelLists } from '../../src/renderer/src/client-provider/model-lists'
import {
  launchReadNaming,
  provideIdlePlaceNavigator,
  readSetUpConnections,
  signInConnections,
} from './provider-launch.fixture'
import { connectionCards, openCard, usagePills, words } from './usage-cards'
import { providerConnectionFixtures } from '../../look/fixtures/providers'

const original = { width: window.innerWidth, height: window.innerHeight }
afterEach(async () => {
  unmountAll()
  forgetClientModelLists()
  vi.useRealTimers()
  delete (window as { api?: unknown }).api
  railFacts().update({ runningConversations: null })
  screenFacts().update({ forest: null })
  screenFacts().update({ processMemory: new Map() })
  screenFacts().update({ memoryUnmeasured: null })
  await page.viewport(original.width, original.height)
})

function row(
  sessionId: string,
  provider: Provider,
  state: AgentState,
  running: ResumableSessionInfo['running'] = 'unwatched',
): ResumableSessionInfo {
  return {
    sessionId,
    provider,
    connectionId: `${provider}:sign-in`,
    state,
    running,
    cwd: '/made-up/bakery',
    status: 'idle',
    named: null,
    profileId: sessionId,
    approvalMode: 'ask',
    reasoningEffort: null,
    model: null,
    planMode: null,
    adoptedAt: null,
    hasTranscript: true,
    child: null,
    lastEnding: 'completed',
    updatedAt: 1800000000000,
    ref: {
      provider,
      sessionId: 'fictional-thread-' + sessionId,
      cwd: '/made-up/bakery',
      rotation: 0,
    },
    resumeRefusal: null,
  }
}
function mixed() {
  return [
    row('recipe', 'claude', { is: 'active' }, 'in-a-window'),
    row('oven', 'claude', { is: 'in-the-background', what: 'bake the bread' }),
    row('menu', 'claude', { is: 'idle' }),
    row('answer', 'claude', { is: 'waiting-on-an-answer', from: 'Menu worker' }),
    {
      ...row('limit', 'claude', { is: 'scheduled', dueAt: 1800003600000 }),
      providerBlockStatus: 'current' as const,
      providerBlock: { provider: 'claude' as const, resetsAt: 1800003600000 },
    },
    row('design', 'codex', { is: 'active' }),
    row('person', 'codex', { is: 'needs-you' }),
    row('stock', 'codex', { is: 'idle' }),
  ]
}
/** Gives the cast a forest of these rows and 100 MB of process memory for each. */
function castTheRows(rows: readonly ResumableSessionInfo[]): void {
  screenFacts().update({
    forest: forestOf(
      rows.map((one) =>
        conv(one.sessionId, null, { running: one.running, provider: one.provider }),
      ),
    ),
    processMemory: new Map(rows.map((one) => [one.sessionId, 100 * 1024 * 1024])),
  })
}
const expected = '2 working of 8 agents open'
const fullText = (m: Mounted) => m.q('app-usage').title
/** What each pill says: its connection and how many work on it. */
const pillCounts = (m: Mounted) =>
  usagePills(m).map(
    (pill) =>
      `${words(pill.querySelector('.pill-name')!)}: ${words(pill.querySelector('.pill-count')!)}`,
  )
/** What each card says: its connection and how many work on it. */
const cardCounts = (m: Mounted) =>
  connectionCards(m).map(
    (card) =>
      `${words(card.querySelector('.connection')!)}: ${words(card.querySelector('.count')!)}`,
  )
async function settle(): Promise<void> {
  await settleTicks(nextTick, { timerMs: 0 })
  await drawnReady()
  await new Promise<void>((done) => requestAnimationFrame(() => done()))
  await nextTick()
}
function deferred<T>() {
  let resolve!: (answer: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
interface Rail {
  hearStates(message: RuntimeStatesMessage): void
  refreshResumable(): Promise<void>
}
async function windowWith(
  rows = mixed(),
  unreadable: UnresumableSessionInfo[] = [],
  initial = () => Promise.resolve(rows),
  usage = { claude: [] as unknown[], codex: [] as unknown[] },
) {
  let reply = initial
  ;(window as { api?: unknown }).api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      providerConnections: async () => providerConnectionFixtures(),
      listResumable: () => reply(),
      listUnresumable: async () => unreadable,
      listConversations: listingOf(
        () => reply(),
        async () => unreadable,
      ),
      providerUsage: async () => usage,
      providerLaunchChoices: launchReadNaming(signInConnections()),
      onProvidersChanged: () => () => {},
    },
  }
  forgetClientModelLists()
  await readSetUpConnections()
  const rail = ref<Rail | null>(null)
  const navigation = reactive({ activeId: null as string | null, place: 'tools' as string | null })
  const shell = defineComponent(() => {
    provideIdlePlaceNavigator()
    return () =>
      h('div', { style: 'display:flex;flex-direction:column;width:100%;height:100%' }, [
        h(AppTitleBar, { info: null, error: null }),
        h(SideRail, {
          ref: rail,
          open: [],
          activeId: navigation.activeId,
          place: navigation.place,
        }),
      ])
  })
  await page.viewport(1180, 840)
  const m = mount(shell, {}, { width: 1180, height: 840 })
  await settle()
  return {
    m,
    rail,
    navigation,
    setReply: (next: typeof reply) => {
      reply = next
    },
  }
}
function moved(conversation: string, state: AgentState): RuntimeStatesMessage {
  return { moved: [{ conversation, state }], kept: [] }
}

describe('working counts in the title bar', () => {
  it('counts running turns, not background jobs, among running conversations on both host lists', async () => {
    const rows = mixed()
    const noRef = {
      ...rows.pop()!,
      foundInUserHome: false,
      restoredFromBundle: false,
      reason: 'No provider reference yet',
    } as UnresumableSessionInfo
    const outside = {
      ...noRef,
      sessionId: 'outside',
      state: { is: 'active' as const },
      foundInUserHome: true,
    }
    const restored = { ...noRef, sessionId: 'restored', restoredFromBundle: true }
    const { m } = await windowWith(
      [...rows, row('stopped', 'claude', { is: 'active' }, 'not-running')],
      [noRef, outside, restored],
    )
    expect(fullText(m)).toContain(expected)
    expect(pillCounts(m)).toEqual(['Claude subscription: 1', 'Codex ChatGPT: 1'])
    expect(useWhoCalledWhom().runningConversations.value).toHaveLength(8)
    expect(useWhoCalledWhom().forest.value).toBeNull()
  })

  it('counts a needs-you turn without hiding its attention word', async () => {
    const rows = [
      row('turn-with-question', 'claude', { is: 'needs-you', working: true }),
      row('turn', 'claude', { is: 'active' }),
      row('permission-card', 'codex', { is: 'needs-you' }),
      row('background-job', 'codex', { is: 'in-the-background', what: 'watch the oven' }),
    ]
    castTheRows(rows)
    const { m } = await windowWith(rows)
    const avatar = m
      .q('open-session-turn-with-question')
      .querySelector<HTMLElement>('[data-cy="agent-state"]')!
    expect(avatar.dataset['doing']).toBe('working')
    expect(avatar.querySelector('[data-cy="agent-needing"]')).not.toBeNull()
    expect(fullText(m)).toContain('2 working of 4 agents open')
    expect(pillCounts(m)).toEqual(['Claude subscription: 2', 'Codex ChatGPT: 0'])
    for (const pill of usagePills(m)) {
      expect(pill.querySelector('.pill-count[data-working-count]')).not.toBeNull()
    }
    m.q('app-usage').click()
    await nextTick()
    expect(words(m.q('usage-working'))).toBe('2 working')
    expect(cardCounts(m)).toEqual([
      'Claude subscription: 2 working',
      'Codex ChatGPT · subscription: None working',
    ])
    expect(m.q('usage-working').querySelector('[data-working-count]')).not.toBeNull()
    for (const card of connectionCards(m)) {
      expect(card.querySelector('.count[data-working-count]')).not.toBeNull()
    }
    expect(words(m.q('usage-row-turn-with-question'))).toContain('needs you')
    expect(words(m.q('usage-row-permission-card'))).toContain('needs you')
  })

  it('says zero working for idle, person waits, agent waits, schedules and holds', async () => {
    const rows = [
      row('idle', 'claude', { is: 'idle' }),
      row('person', 'claude', { is: 'needs-you' }),
      row('answer', 'claude', { is: 'waiting-on-an-answer', from: 'Recipe worker' }),
      row('owed', 'codex', { is: 'owes-an-answer', to: ['Menu coordinator'] }),
      row('worker', 'codex', { is: 'waiting-on-a-worker', on: ['Recipe worker'] }),
      {
        ...row('held', 'codex', { is: 'scheduled', dueAt: 1800003600000 }),
        providerBlockStatus: 'current' as const,
        providerBlock: { provider: 'codex' as const, resetsAt: 1800003600000 },
      },
    ]
    const { m } = await windowWith(rows)
    expect(fullText(m)).toContain('0 working of 6 agents open')
    expect(usagePills(m).map((pill) => words(pill.querySelector('.pill-count')!))).toEqual([
      '0',
      '0',
    ])
    expect(cardCounts(m)).toEqual([
      'Claude subscription: None working',
      'Codex ChatGPT · subscription: None working',
    ])
    expect(useWhoCalledWhom().runningConversations.value?.map((one) => one.state.is)).toEqual(
      rows.map((one) => one.state.is),
    )
  })

  it('a read with no running conversations gives real zeros', async () => {
    const { m } = await windowWith([row('stopped', 'claude', { is: 'active' }, 'not-running')])
    expect(fullText(m)).toContain('0 working of 0 agents open')
    expect(usagePills(m)).toHaveLength(0)
    expect(cardCounts(m).map((card) => card.split(': ')[1])).toEqual(
      Array<string>(2).fill('None working'),
    )
  })

  it('updates immediately from the same state push the rail receives', async () => {
    const { m, rail } = await windowWith()
    rail.value!.hearStates(moved('menu', { is: 'active' }))
    await nextTick()
    expect(fullText(m)).toContain('3 working of 8 agents open')
    rail.value!.hearStates(moved('design', { is: 'idle' }))
    await nextTick()
    expect(fullText(m)).toContain('2 working of 8 agents open')
    rail.value!.hearStates(moved('stock', { is: 'in-the-background', what: 'read the stock list' }))
    await nextTick()
    expect(fullText(m)).toContain('2 working of 8 agents open')
  })

  it('a state push wins over a list reply already in flight', async () => {
    const { m, rail, setReply } = await windowWith()
    const pending = deferred<ResumableSessionInfo[]>()
    setReply(() => pending.promise)
    const refresh = rail.value!.refreshResumable()
    rail.value!.hearStates(moved('menu', { is: 'active' }))
    await nextTick()
    pending.resolve(mixed())
    await refresh
    await nextTick()
    expect(fullText(m)).toContain('3 working of 8 agents open')
    setReply(() => Promise.resolve(mixed()))
    await rail.value!.refreshResumable()
    await nextTick()
    expect(fullText(m)).toContain('2 working of 8 agents open')
  })

  it.each([...Array(300)].map((_, i) => 10 + i))('PROBE %i ms before a full minute, title', async (before) => {
    const real = Date.now
    const shift = Math.ceil(real() / 60_000) * 60_000 - before - real()
    Date.now = () => real() + shift
    const { m, rail, setReply } = await windowWith()
    const at = Date.now()
    Date.now = real
    vi.useFakeTimers({ now: at })
    const older = deferred<ResumableSessionInfo[]>()
    const newer = deferred<ResumableSessionInfo[]>()
    const read = vi.fn().mockReturnValueOnce(older.promise).mockReturnValue(newer.promise)
    setReply(read)
    const oldRead = rail.value!.refreshResumable()
    const joined = rail.value!.refreshResumable()
    newer.resolve([row('fresh', 'codex', { is: 'active' })])
    await nextTick()
    expect(read).toHaveBeenCalledTimes(1)
    expect(fullText(m)).toContain('2 working of 8 agents open')
    older.resolve(mixed())
    await oldRead
    await nextTick()
    expect(fullText(m)).toContain('2 working of 8 agents open')
    await vi.advanceTimersByTimeAsync(1_000)
    await nextTick()
    expect(read).toHaveBeenCalledTimes(2)
    await joined
    expect(fullText(m)).toContain('1 working of 1 agents open')
    expect(pillCounts(m)).toEqual(['Codex ChatGPT: 1'])
    expect(cardCounts(m)).toEqual([
      'Claude subscription: None working',
      'Codex ChatGPT · subscription: 1 working',
    ])
  })

  it('a queued successful refresh replaces an active failed read without an error flash', async () => {
    const { m, rail, setReply } = await windowWith()
    vi.useFakeTimers()
    let reject!: (cause: Error) => void
    const older = new Promise<ResumableSessionInfo[]>((_, fail) => {
      reject = fail
    })
    const read = vi
      .fn()
      .mockReturnValueOnce(older)
      .mockResolvedValue([row('fresh', 'codex', { is: 'active' })])
    setReply(read)
    const oldRead = rail.value!.refreshResumable()
    const joined = rail.value!.refreshResumable()
    expect(read).toHaveBeenCalledTimes(1)
    reject(new Error('Fictional older read failed'))
    await oldRead
    await nextTick()
    expect(fullText(m)).toContain('2 working of 8 agents open')
    expect(m.all('conversations-error')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1_000)
    await nextTick()
    expect(read).toHaveBeenCalledTimes(2)
    await joined
    expect(fullText(m)).toContain('1 working of 1 agents open')
    expect(m.all('conversations-error')).toHaveLength(0)
  })

  it('updates the population when the all-page host list is refreshed', async () => {
    const { m, rail, setReply } = await windowWith()
    setReply(() => Promise.resolve([...mixed(), row('new-worker', 'codex', { is: 'active' })]))
    await rail.value!.refreshResumable()
    await nextTick()
    expect(fullText(m)).toContain('3 working of 9 agents open')
  })

  it('does not depend on which conversation or destination is open', async () => {
    const { m, navigation } = await windowWith()
    for (const place of ['tools', 'providers', 'team', 'waiting', 'library', null]) {
      navigation.place = place
      navigation.activeId = place === null ? 'recipe' : null
      await nextTick()
      expect(fullText(m)).toContain(expected)
    }
    navigation.activeId = 'design'
    await nextTick()
    expect(fullText(m)).toContain(expected)
  })

  it('reload reads the list again, and starts with unknown instead of a kept count', async () => {
    const first = await windowWith()
    expect(fullText(first.m)).toContain(expected)
    unmountAll()
    expect(useWhoCalledWhom().runningConversations.value).toBeNull()
    const next = await windowWith([row('new', 'codex', { is: 'active' })])
    expect(fullText(next.m)).toContain('1 working of 1 agents open')
  })

  it('an initial list still in flight says unknown, then updates when it answers', async () => {
    const pending = deferred<ResumableSessionInfo[]>()
    const { m } = await windowWith([], [], () => pending.promise)
    expect(fullText(m)).toContain('Agents: not read yet')
    expect(fullText(m)).not.toContain(' working')
    expect(usagePills(m)).toHaveLength(0)
    pending.resolve(mixed())
    await settle()
    expect(fullText(m)).toContain(expected)
  })

  it('a failed first read cannot invent a zero-working count', async () => {
    const { m } = await windowWith([], [], () =>
      Promise.reject(new Error('Fictional first read failed')),
    )
    expect(fullText(m)).toContain('Agents: not read yet')
    expect(fullText(m)).not.toContain(' working')
    expect(usagePills(m)).toHaveLength(0)
  })

  it('a failed later list read keeps the last good count', async () => {
    const { m, rail, setReply } = await windowWith()
    setReply(() => Promise.reject(new Error('Fictional list read failed')))
    await rail.value!.refreshResumable()
    await nextTick()
    expect(fullText(m)).toContain(expected)
  })

  it('puts each connection’s working subset in the panel and keeps memory detail', async () => {
    const rows = mixed()
    castTheRows(rows)
    const { m } = await windowWith(rows)
    m.q('app-usage').click()
    await nextTick()
    expect(cardCounts(m)).toEqual([
      'Claude subscription: 1 working',
      'Codex ChatGPT · subscription: 1 working',
    ])
    expect(words(m.q('usage-working'))).toBe('2 working')
    expect(words(m.q('usage-totals'))).toBe('of 8 agents open · 800 MB memory')
    expect(m.q('app-usage-cards').matches(':popover-open')).toBe(true)
  })

  it.each([true, false])(
    'the panel has one card per connection, one under the other, working=%s',
    async (working) => {
      const sample = mixed().map((one) => ({
        ...one,
        state:
          !working && (one.state.is === 'active' || one.state.is === 'in-the-background')
            ? { is: 'idle' as const }
            : one.state,
      }))
      const { m } = await windowWith(sample)
      m.q('app-usage').click()
      await nextTick()
      await drawnReady()
      const cards = connectionCards(m)
      expect(cards).toHaveLength(2)
      expect(cards.map((card) => words(card.querySelector('.count')!))).toEqual(
        working ? ['1 working', '1 working'] : Array<string>(2).fill('None working'),
      )
      for (const card of cards)
        for (const part of ['.connection', '.count'])
          assertDrawn(card.querySelector<HTMLElement>(part)!, `the card’s ${part}`, m.host)
      const boxes = cards.map((card) => card.getBoundingClientRect())
      for (const [index, box] of boxes.slice(1).entries()) {
        expect(box.top).toBeGreaterThanOrEqual(boxes[index]!.bottom)
        expect(box.left).toBe(boxes[0]!.left)
      }
    },
  )

  it('only one connection in use has one pill, and only its card says it works', async () => {
    const { m } = await windowWith([row('recipe', 'claude', { is: 'active' })])
    m.q('app-usage').click()
    await nextTick()
    expect(cardCounts(m)).toEqual([
      'Claude subscription: 1 working',
      'Codex ChatGPT · subscription: None working',
    ])
    expect(pillCounts(m)).toEqual(['Claude subscription: 1'])
  })

  it.each([true, false])(
    'the title bar fits at1180 and retains whole usage/count/memory accessibly, working=%s',
    async (working) => {
      const rows = mixed().map((one) => ({
        ...one,
        state:
          !working && (one.state.is === 'active' || one.state.is === 'in-the-background')
            ? { is: 'idle' as const }
            : one.state,
      }))
      castTheRows(rows)
      const now = Date.now()
      const { m } = await windowWith(rows, [], () => Promise.resolve(rows), {
        claude: [
          {
            connectionId: 'claude:sign-in',
            window: 'five_hour',
            period: { word: '5-hour', durationMs: 5 * 3_600_000, bucket: false, bucketName: null },
            usedPercent: 28,
            resetsAt: now + 3600000,
            at: now,
          },
          {
            connectionId: 'claude:sign-in',
            window: 'seven_day',
            period: {
              word: 'weekly',
              durationMs: 7 * 24 * 3_600_000,
              bucket: false,
              bucketName: null,
            },
            usedPercent: 61,
            resetsAt: now + 7200000,
            at: now,
          },
        ],
        codex: [
          {
            connectionId: 'codex:sign-in',
            window: 'seven_day',
            period: {
              word: 'weekly',
              durationMs: 7 * 24 * 3_600_000,
              bucket: false,
              bucketName: null,
            },
            usedPercent: 35,
            resetsAt: now + 7200000,
            at: now,
          },
        ],
      })
      const arrow = m.q('app-usage')
      // The pills keep it short; the arrow's tooltip and name keep the full usage sentences.
      const description = [
        `${working ? 2 : 0} working of 8 agents open`,
        'Their memory: 800 MB',
        `Claude · subscription: ${working ? 1 : 0} working`,
        'Claude · subscription 5-hour usage: 28% used; resets in 1 h',
        'Claude · subscription weekly usage: 61% used; resets in 2 h',
        `Codex · ChatGPT: ${working ? 1 : 0} working`,
        'Codex · ChatGPT weekly usage: 35% used; resets in 2 h',
      ].join('. ')
      expect(arrow.title).toBe(description)
      expect(arrow.getAttribute('aria-label')).toBe(description)
      await drawnReady()
      const pills = usagePills(m)
      expect(pills).toHaveLength(2)
      expect(pills.map((pill) => words(pill.querySelector('.pill-usage')!))).toEqual(['61%', '35%'])
      const memory = m.q('app-usage-memory')
      expect(words(memory)).toBe('800 MB')
      const title = m.q('window-title').getBoundingClientRect()
      let from = title.right
      for (const part of [...pills, memory, arrow]) {
        const box = part.getBoundingClientRect()
        expect(box.left, words(part)).toBeGreaterThanOrEqual(from - 0.5)
        expect(box.right, words(part)).toBeLessThanOrEqual(1180)
        from = box.right
        // One line, inside the bar's own height.
        expect(box.top, words(part)).toBeGreaterThanOrEqual(0)
        expect(box.bottom, words(part)).toBeLessThanOrEqual(32)
        // A wrapped pill would be taller than a control of this bar.
        expect(box.height, words(part)).toBeLessThanOrEqual(22)
        expect(part.scrollWidth, words(part)).toBeLessThanOrEqual(part.clientWidth)
        expect(
          part.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
          words(part),
        ).toBe(true)
        if (part !== arrow) assertDrawn(part, `the title bar’s ${words(part)}`, m.host)
      }
      arrow.click()
      await nextTick()
      for (const card of connectionCards(m))
        assertDrawn(card.querySelector<HTMLElement>('[data-cy="usage-fact"]')!, 'the fact', m.host)
      const claude = await openCard(m, 'claude')
      const lines = claude.querySelectorAll<HTMLElement>('[data-cy="provider-usage-reading"]')
      expect(lines).toHaveLength(2)
      for (const line of lines) assertDrawn(line, 'the usage reading', m.host)
      assertDrawn(m.q('usage-memory'), 'the memory', m.host)
      expect(words(m.q('usage-memory'))).toBe('800 MB')
    },
  )
})

it('carries recorded connection identity through both real rail list paths without a default guess', async () => {
  const known = {
    ...row('fictional-title-known', 'claude', { is: 'active' }),
    connectionId: 'claude:sign-in',
    model: 'fern-large',
    reasoningEffort: 'high',
  }
  const legacy = { ...row('fictional-title-legacy', 'claude', { is: 'idle' }), connectionId: null }
  const withoutRef = {
    ...row('fictional-title-no-ref', 'codex', { is: 'active' }),
    connectionId: 'codex:api-key',
    foundInUserHome: false,
    restoredFromBundle: false,
    reason: 'Fictional provider reference not yet announced',
  }
  const stopped = {
    ...row('fictional-title-stopped', 'codex', { is: 'idle' }, 'not-running'),
    connectionId: 'codex:sign-in',
  }
  const { rail, setReply } = await windowWith([known, legacy, stopped], [withoutRef])
  expect(useWhoCalledWhom().runningConversations.value).toHaveLength(3)
  expect(useWhoCalledWhom().runningConversations.value).toEqual([
    expect.objectContaining({
      sessionId: known.sessionId,
      provider: 'claude',
      connectionId: known.connectionId,
      model: 'fern-large',
      reasoningEffort: 'high',
    }),
    expect.objectContaining({
      sessionId: legacy.sessionId,
      provider: 'claude',
      connectionId: null,
    }),
    expect.objectContaining({
      sessionId: withoutRef.sessionId,
      provider: 'codex',
      connectionId: withoutRef.connectionId,
    }),
  ])
  setReply(async () => [legacy, { ...known, running: 'not-running' }, stopped])
  await rail.value!.refreshResumable()
  await settle()
  expect(useWhoCalledWhom().runningConversations.value).toHaveLength(2)
  expect(useWhoCalledWhom().runningConversations.value).toEqual([
    expect.objectContaining({ sessionId: legacy.sessionId, connectionId: null }),
    expect.objectContaining({
      sessionId: withoutRef.sessionId,
      connectionId: withoutRef.connectionId,
    }),
  ])
})
