import { afterEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick } from 'vue'
import WorkingTogether from '../../src/renderer/src/components/WorkingTogether.vue'
import { railFacts, screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { conversationList } from '../../src/renderer/src/lib/conversation-list'
import { mount, unmountAll } from './harness'
import { assertDrawn, drawnReady } from './drawn'
import { chooseIdle, idlePanel, OWNER } from './sub-agents-idle-fixture'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'

afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  localStorage.removeItem('brobot2.subAgents.showIdle')
  localStorage.removeItem('brobot2.subAgents.latestFirst')
  screenFacts().update({ railSays: null })
  railFacts().update({ listedConversations: null })
  screenFacts().update({ forest: null, compact: null })
})
async function settle() {
  await nextTick()
  await drawnReady()
}
function supply(data: ReturnType<typeof idlePanel>) {
  railFacts().update({
    listedConversations: conversationList({ resumable: data.rows, unresumable: [] }),
  })
  screenFacts().update({ railSays: data.rail() })
}
function show(
  data: ReturnType<typeof idlePanel>,
  canOpen = true,
  scrollerHeight?: number,
  extra: Record<string, unknown> = {},
) {
  supply(data)
  const opened = vi.fn()
  const props = {
    conversation: OWNER,
    reading: data.reading,
    identities: data.identities,
    canOpen,
    telemetry: data.telemetry,
    onOpenConversation: opened,
    ...extra,
  }
  // The drawer's panel scrolls the list inside a box of its own, so a long list is tested in one.
  const inABox = defineComponent(
    () => () =>
      h('div', { style: `overflow-y: auto; height: ${String(scrollerHeight)}px` }, [
        h(WorkingTogether, props),
      ]),
  )
  const view = mount(
    scrollerHeight === undefined ? WorkingTogether : inABox,
    scrollerHeight === undefined ? props : {},
    {
      width: 560,
      height: 1000,
    },
  )
  return Object.assign(view, { opened })
}
function count(view: ReturnType<typeof show>) {
  return view.q('cast-sub-agents').querySelector('.count')?.textContent
}
function cards(view: ReturnType<typeof show>) {
  return [...view.host.querySelectorAll<HTMLElement>('.agent-chip')].map(
    (card) => card.dataset.conversation,
  )
}
function totals(view: ReturnType<typeof show>) {
  return [...view.q('cast-sub-agents-totals').querySelectorAll('.team-total')]
    .map((one) => one.textContent?.replace(/\s+/g, ' ').trim())
    .join(' ')
}

it.each([true, false])(
  'hides all ordinary idle cards with navigation enabled %s and keeps an honest total through toggles',
  async (canOpen) => {
    localStorage.setItem('brobot2.subAgents.showIdle', 'false')
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const data = idlePanel()
    data.rows.forEach((row, index) => {
      data.rows[index] = { ...row, updatedAt: now - [0.5, 6, 24][index]! * 60 * 60_000 }
    })
    const view = show(data, canOpen)
    await settle()
    expect(count(view)).toBe('(3)')
    expect(totals(view)).toBe('0 active 3 idle')
    expect(cards(view)).toEqual([])
    expect(view.q('cast-idle-hidden').textContent).toBe('3 idle hidden')
    expect(view.all('cast-idle-empty')).toHaveLength(1)
    expect(view.q('cast-idle-empty').textContent?.trim()).toBe('All sub agents are idle.')
    expect(view.all('cast-children-empty')).toHaveLength(0)
    if (!canOpen) {
      expect(view.q('working-together').querySelectorAll('button')).toHaveLength(0)
      expect(view.opened).not.toHaveBeenCalled()
      return
    }
    assertDrawn(view.q('cast-show-idle'), 'the idle toggle remains available', view.host)
    chooseIdle(view.host, 'true')
    await settle()
    expect(cards(view)).toEqual(['fictional-reader-1', 'fictional-reader-2', 'fictional-reader-3'])
    expect(count(view)).toBe('(3)')
    expect(totals(view)).toBe('0 active 3 idle')
    expect(view.all('cast-idle-hidden')).toEqual([])
    expect(view.all('cast-idle-empty')).toEqual([])
    expect(
      [...view.q('cast-show-idle').querySelectorAll('option')].map((one) =>
        one.textContent?.trim(),
      ),
    ).toEqual(['Off', '1 h', '6 h', '24 h', 'All'])
    for (const [range, visible] of [
      ['1h', 1],
      ['6h', 2],
      ['24h', 3],
    ] as const) {
      chooseIdle(view.host, range)
      await settle()
      expect(cards(view)).toEqual(data.rows.slice(0, visible).map((row) => row.sessionId))
    }
    data.rows[2] = { ...data.rows[2]!, updatedAt: now - 25 * 60 * 60_000 }
    supply(data)
    await settle()
    expect(cards(view)).toEqual(data.rows.slice(0, 2).map((row) => row.sessionId))
    chooseIdle(view.host, 'true')
    await settle()
    expect(cards(view)).toEqual(data.rows.map((row) => row.sessionId))
    chooseIdle(view.host, 'false')
    await settle()
    expect(cards(view)).toEqual([])
    expect(view.opened).not.toHaveBeenCalled()
    expect(localStorage.getItem('brobot2.subAgents.showIdle')).toBe('false')
  },
)

it('keeps active, needs-you and both kinds of wait while hiding exactly the idle conversations', async () => {
  localStorage.setItem('brobot2.subAgents.showIdle', 'false')
  const data = idlePanel(6)
  data.rows.forEach((row, index) => {
    data.rows[index] = { ...row, updatedAt: Date.now() - 25 * 60 * 60_000 }
  })
  data.state(1, { is: 'active' })
  data.state(2, { is: 'needs-you' })
  data.state(3, { is: 'waiting-on-an-answer', from: 'Maple' })
  data.rows[4] = {
    ...data.rows[4]!,
    waitingOnPurpose: { label: 'W95.5', status: 'Waiting for the fictional draft.' },
  }
  const view = show(data)
  await settle()
  for (const range of ['false', '1h', '6h', '24h'] as const) {
    chooseIdle(view.host, range)
    await settle()
    expect(cards(view)).toEqual(data.rows.slice(1, 5).map((row) => row.sessionId))
  }
  chooseIdle(view.host, 'false')
  await settle()
  expect(cards(view)).toEqual(data.rows.slice(1, 5).map((row) => row.sessionId))
  expect(count(view)).toBe('(6)')
  expect(totals(view)).toBe('4 active 2 idle')
  expect(view.q('cast-idle-hidden').textContent).toBe('2 idle hidden')
  expect(view.q('cast-tile-word-fictional-reader-5').textContent).toBe('waiting on purpose')
  chooseIdle(view.host, 'true')
  await settle()
  expect(cards(view)).toEqual(data.rows.map((row) => row.sessionId))
  expect(totals(view)).toBe('4 active 2 idle')
  chooseIdle(view.host, 'false')
  await settle()
  data.state(0, { is: 'active' })
  supply(data)
  await settle()
  expect(cards(view)).toEqual(data.rows.slice(0, 5).map((row) => row.sessionId))
  expect(view.q('cast-idle-hidden').textContent).toBe('1 idle hidden')
  expect(totals(view)).toBe('5 active 1 idle')
})

it('counts fifteen ordinary conversations and twenty-four parallel workers in the same population', async () => {
  localStorage.setItem('brobot2.subAgents.showIdle', 'false')
  const data = idlePanel(15, 24)
  const view = show(data)
  await settle()
  expect(count(view)).toBe('(39)')
  expect(totals(view)).toBe('0 active 39 idle')
  expect(cards(view)).toEqual([])
  expect(view.q('cast-idle-hidden').textContent).toBe('39 idle hidden')
  chooseIdle(view.host, 'true')
  await settle()
  expect(cards(view)).toEqual(data.rows.map((row) => row.sessionId))
  expect(new Set(cards(view)).size).toBe(39)
  expect(view.host.querySelectorAll('.agent-chip[data-worker]')).toHaveLength(24)
  expect(count(view)).toBe('(39)')
  expect(totals(view)).toBe('0 active 39 idle')
  expect(view.all('cast-idle-hidden')).toEqual([])
  chooseIdle(view.host, 'false')
  await settle()
  expect(cards(view)).toEqual([])
  expect(view.q('cast-idle-hidden').textContent).toBe('39 idle hidden')
})

it('retains an unread state without calling it idle or inventing an active total', async () => {
  localStorage.setItem('brobot2.subAgents.showIdle', 'false')
  const data = idlePanel()
  const view = show(data)
  const partial = new Map(data.rail())
  partial.delete('fictional-reader-2')
  screenFacts().update({ railSays: partial })
  await settle()
  expect(cards(view)).toEqual(['fictional-reader-2'])
  expect(count(view)).toBe('(3)')
  expect(view.q('cast-idle-hidden').textContent).toBe('2 idle hidden')
  expect(view.all('cast-sub-agents-totals')).toEqual([])
})

it('hides an idle worker even when its named root has no ending', async () => {
  localStorage.setItem('brobot2.subAgents.showIdle', 'false')
  const data = idlePanel(1, 1)
  data.rows[1] = {
    ...data.rows[1]!,
    named: { label: 'W95.2', title: 'A continuing fictional root' },
  }
  const view = show(data)
  await settle()
  expect(cards(view)).toEqual([])
  expect(count(view)).toBe('(2)')
  expect(view.q('cast-idle-hidden').textContent).toBe('2 idle hidden')
})

it('distinguishes a real empty population from hidden idle cards', async () => {
  localStorage.setItem('brobot2.subAgents.showIdle', 'false')
  const view = show(idlePanel(0))
  await settle()
  expect(count(view)).toBe('(0)')
  expect(cards(view)).toEqual([])
  expect(view.all('cast-children-empty')).toHaveLength(1)
  expect(view.all('cast-idle-empty')).toEqual([])
  expect(view.all('cast-idle-hidden')).toEqual([])
})

it.each([undefined, 400])(
  'draws only the cards near view in a long list with every idle card shown, and draws more as it scrolls or takes focus (scroller %s px)',
  async (scrollerHeight) => {
    const data = idlePanel(400)
    const view = show(data, true, scrollerHeight)
    const frames = async () => {
      for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(done))
      await settle()
    }
    await settle()
    const strip = view.q('cast-children-strip')
    const cell = (n: number) => strip.children[n - 1] as HTMLElement
    expect(count(view)).toBe('(400)')
    expect(strip.children).toHaveLength(400)
    expect(cards(view).length, 'the opened list draws its first cards at once').toBeGreaterThan(0)
    await frames()
    const near = cards(view)
    expect(near[0]).toBe('fictional-reader-1')
    expect(near, 'the last card stays drawn for Shift+Tab').toContain('fictional-reader-400')
    expect(near.length, 'a long list draws only the cards near view').toBeLessThan(80)
    expect(cell(300).dataset.drawn).toBe('false')
    expect(cell(300).getAttribute('aria-hidden')).toBe('true')
    expect(
      cell(300).getBoundingClientRect().height,
      'a card not drawn keeps a cell',
    ).toBeGreaterThan(0)
    // Focus walks on: the card after the last one drawn near view draws when that one takes focus.
    const lastNear = Math.max(
      ...near
        .filter((id) => id !== 'fictional-reader-400')
        .map((id) => Number(id!.split('-').pop())),
    )
    expect(cell(lastNear + 1).dataset.drawn).toBe('false')
    cell(lastNear).querySelector<HTMLElement>('.agent-chip')!.focus()
    await frames()
    expect(cards(view)).toContain(`fictional-reader-${String(lastNear + 1)}`)
    // Native Tab walks into the next card without leaving the list, and Shift+Tab walks back.
    for (let tabs = 0; !cell(lastNear + 1).contains(document.activeElement) && tabs < 12; tabs++) {
      await userEvent.keyboard('{Tab}')
      await frames()
      expect(strip.contains(document.activeElement), 'Tab stays in the list').toBe(true)
    }
    expect(cell(lastNear + 1).contains(document.activeElement), 'Tab reaches the next card').toBe(
      true,
    )
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    await frames()
    expect(cell(lastNear).contains(document.activeElement), 'Shift+Tab walks back').toBe(true)
    ;(document.activeElement as HTMLElement).blur()
    cell(300).scrollIntoView({ block: 'center' })
    await frames()
    expect(cards(view)).toContain('fictional-reader-300')
    expect(cards(view)).not.toContain('fictional-reader-2')
    expect(cards(view).length).toBeLessThan(80)
  },
)

it('keeps a card with an open Compact now question drawn while a long list scrolls it away and back', async () => {
  screenFacts().update({ compact: async () => null })
  const view = show(idlePanel(400), true, 400, { capabilities: CAPABILITY_FIXTURE })
  const frames = async () => {
    for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(done))
    await settle()
  }
  await settle()
  await frames()
  const cell = (n: number) => view.q('cast-children-strip').children[n - 1] as HTMLElement
  cell(30).scrollIntoView({ block: 'center' })
  await frames()
  const press = cell(30).querySelector<HTMLButtonElement>('[data-cy="card-run-compact"]')
  expect(press, 'the card offers Compact now').not.toBeNull()
  expect(press!.disabled, 'Compact now is offered for this card').toBe(false)
  press!.click()
  await settle()
  expect(cell(30).querySelector('[data-cy="card-compact-door"]')).not.toBeNull()
  press!.blur()
  cell(300).scrollIntoView({ block: 'center' })
  await frames()
  expect(cards(view)).toContain('fictional-reader-300')
  expect(
    cell(30).querySelector('[data-cy="card-compact-door"]'),
    'the question stays open',
  ).not.toBeNull()
  cell(30).scrollIntoView({ block: 'center' })
  await frames()
  expect(cell(30).querySelector('[data-cy="card-compact-door"]')).not.toBeNull()
})
