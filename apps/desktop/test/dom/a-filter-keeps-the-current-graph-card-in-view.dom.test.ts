import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, shallowRef } from 'vue'
import ConversationRow from '../../src/renderer/src/components/ConversationRow.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import type { ForestView } from '../../src/renderer/src/lib/the-forest'
import type { ForestWindow } from '../../src/shared/the-whole-forest'
import { drawnReady } from './drawn'
import { conv, forestDrawn, hand, readingOf, viewOf } from './forest-fixture'
import { mount, unmountAll, type Mounted } from './harness'

afterEach(unmountAll)

const upTo = (count: number, from = 0) => Array.from({ length: count }, (_, i) => from + i)

/**
 * A root with these numbered children, as one time filter answers it, and a line of four more
 * under it, so the tree is wider than the drawing. The agent of `twinOf` has one more there,
 * begun just before it.
 */
function family(kids: readonly number[], window: ForestWindow, twinOf?: string): ForestView {
  const child = (id: string, startedAt = Number(id.slice('sess_kid'.length))) =>
    conv(id, 'sess_root', {
      ...(twinOf ? { startedAt } : {}),
      ...(twinOf && [twinOf, 'sess_twin'].includes(id) ? { identity: 'both' } : {}),
    })
  const rows = [
    conv('sess_root', null),
    ...kids.map((kid) => child(`sess_kid${String(kid)}`)),
    ...(twinOf ? [child('sess_twin', Number(twinOf.slice('sess_kid'.length)) - 0.5)] : []),
    ...upTo(4).map((deep) =>
      conv(`sess_deep${String(deep)}`, deep === 0 ? 'sess_root' : `sess_deep${String(deep - 1)}`),
    ),
  ]
  const reading = readingOf(rows, { is: 'the-tree-of', conversation: 'sess_root', window })
  return {
    ...viewOf(rows),
    reading: { reading, loaded: rows.length, expected: rows.length, complete: true },
  }
}
const box = (m: Mounted, id: string) => m.q(`forest-row-${id}`).getBoundingClientRect()
async function settled() {
  for (let i = 0; i < 4; i += 1) await forestDrawn()
}
async function draw(first: ForestView, current?: string) {
  await page.viewport(1300, 1000)
  const view = shallowRef(first)
  const m = mount(
    defineComponent({ setup: () => () => h(TeamForest, { view: view.value, current }) }),
    {},
    { width: 1200, height: 800 },
  )
  await settled()
  const inView = (id: string) => {
    const card = box(m, id)
    const pane = m.q('forest-rows').getBoundingClientRect()
    return (
      card.left >= pane.left &&
      card.right <= pane.right &&
      card.top >= pane.top &&
      card.bottom <= pane.bottom
    )
  }
  return { m, view, inView }
}

it('opens a large tree at its left edge when the first card is the current one', async () => {
  const { m, inView } = await draw(family(upTo(40), 'day'), 'sess_root')
  const pane = m.q('forest-rows').getBoundingClientRect()
  expect(inView('sess_root')).toBe(true)
  expect(box(m, 'sess_root').left - pane.left).toBeLessThan(40)
})

describe('another time filter on the Graph', () => {
  it('keeps the current card where it stood when cards come in around it', async () => {
    const { m, view, inView } = await draw(family(upTo(40, 100), 'day'), 'sess_kid120')
    expect(inView('sess_kid120')).toBe(true)
    const before = box(m, 'sess_kid120')
    view.value = family([...upTo(30), ...upTo(40, 100), ...upTo(30, 200)], 'week')
    await settled()
    const after = box(m, 'sess_kid120')
    expect(Math.abs(after.top - before.top)).toBeLessThan(2)
    expect(Math.abs(after.left - before.left)).toBeLessThan(2)
    expect(after.width).toBeCloseTo(before.width, 0)
  })

  it('keeps the current card where it stood away from the middle, with older cards coming in above it', async () => {
    const { m, view, inView } = await draw(family(upTo(40, 100), 'day'), 'sess_kid120')
    m.host
      .querySelector('.vue-flow__pane')!
      .dispatchEvent(new WheelEvent('wheel', { deltaY: 200, bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(inView('sess_kid120')).toBe(true)
    const before = box(m, 'sess_kid120')
    view.value = family([...upTo(40, 100), 1000, 1001], 'week')
    await settled()
    expect(Math.abs(box(m, 'sess_kid120').top - before.top)).toBeLessThan(2)
  })

  it('goes on holding the card a person looks at after a filter that shows the same cards', async () => {
    const { m, view } = await draw(family(upTo(40, 100), 'day'), 'sess_kid120')
    view.value = family(upTo(40, 100), 'week')
    await settled()
    const before = box(m, 'sess_kid120')
    view.value = family([...upTo(40, 100), 1000], 'week')
    await settled()
    expect(Math.abs(box(m, 'sess_kid120').top - before.top)).toBeLessThan(2)
  })

  it('brings the current card back when it was out of view', async () => {
    const { m, view, inView } = await draw(family(upTo(40), 'day'), 'sess_kid20')
    m.host
      .querySelector('.vue-flow__pane')!
      .dispatchEvent(new WheelEvent('wheel', { deltaY: 4000, bubbles: true, cancelable: true }))
    await settled()
    expect(inView('sess_kid20')).toBe(false)
    view.value = family(upTo(30), 'hour')
    await settled()
    expect(inView('sess_kid20')).toBe(true)
  })

  it('brings it back once when the new filter shows the same cards, and then lets go', async () => {
    const { m, view, inView } = await draw(family(upTo(40), 'day'), 'sess_kid20')
    const pan = async (deltaY: number) => {
      m.host
        .querySelector('.vue-flow__pane')!
        .dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
      await settled()
    }
    await pan(4000)
    view.value = family(upTo(40), 'week')
    await settled()
    expect(inView('sess_kid20')).toBe(true)
    const drawing = m.host.querySelector<HTMLElement>('.vue-flow__transformationpane')!
    const stood = drawing.style.transform
    view.value = family([...upTo(40), 50], 'week')
    await settled()
    expect(drawing.style.transform).toBe(stood)
  })

  it('leaves the view that Fit gave while the new filter was still loading', async () => {
    const { m, view } = await draw(family(upTo(40), 'day'), 'sess_kid20')
    const page = family([...upTo(40), ...upTo(30, 200)], 'week')
    view.value = { ...page, reading: { ...page.reading!, complete: false } }
    await settled()
    m.q('forest-fit').click()
    await settled()
    const drawing = m.host.querySelector<HTMLElement>('.vue-flow__transformationpane')!
    const fitted = drawing.style.transform
    view.value = family([...upTo(40), ...upTo(35, 200)], 'week')
    await settled()
    expect(drawing.style.transform).toBe(fitted)
  })

  it('shows the current card again, at the same zoom, after a filter that had no cards', async () => {
    const { m, view, inView } = await draw(family(upTo(40), 'day'), 'sess_kid20')
    const { width } = box(m, 'sess_kid20')
    view.value = { ...family([], 'active'), rows: [] }
    await settled()
    expect(m.all('forest-empty')).toHaveLength(1)
    view.value = family(upTo(40), 'day')
    await settled()
    expect(inView('sess_kid20')).toBe(true)
    expect(box(m, 'sess_kid20').width).toBeCloseTo(width, 0)
  })

  it('leaves the view where a person moved it while the new filter was still loading', async () => {
    const { m, view } = await draw(family(upTo(40), 'day'), 'sess_kid20')
    const whole = family([...upTo(40), ...upTo(30, 200)], 'week')
    view.value = { ...whole, reading: { ...whole.reading!, complete: false } }
    await settled()
    const drawing = m.host.querySelector<HTMLElement>('.vue-flow__transformationpane')!
    const kept = drawing.style.transform
    m.host
      .querySelector('.vue-flow__pane')!
      .dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true, cancelable: true }))
    await settled()
    const moved = drawing.style.transform
    expect(moved).not.toBe(kept)
    view.value = family([...upTo(40), ...upTo(35, 200)], 'week')
    await settled()
    expect(drawing.style.transform).toBe(moved)
  })

  it('leaves the view alone when the same filter is read again', async () => {
    const { m, view } = await draw(family(upTo(40), 'day'), 'sess_kid20')
    const drawing = m.host.querySelector<HTMLElement>('.vue-flow__transformationpane')!
    const stood = drawing.style.transform
    view.value = family([...upTo(40), 50], 'day')
    await settled()
    expect(drawing.style.transform).toBe(stood)
  })
})

/** The card nearest the middle of the view, and where it stands. */
function looked(m: Mounted): { id: string; box: DOMRect } {
  const pane = m.q('forest-rows').getBoundingClientRect()
  const away = ({ box }: { box: DOMRect }) =>
    Math.hypot(
      box.left + box.width / 2 - pane.left - pane.width / 2,
      box.top + box.height / 2 - pane.top - pane.height / 2,
    )
  return [...m.host.querySelectorAll<HTMLElement>('.vue-flow__node')]
    .map((node) => ({ id: node.dataset.id!, box: node.getBoundingClientRect() }))
    .sort((a, b) => away(a) - away(b))[0]!
}
const older = [...upTo(30), ...upTo(40, 100), ...upTo(30, 200)]

describe('another time filter on the Team page, where no card is the current one', () => {
  const drawing = (m: Mounted) =>
    m.host.querySelector<HTMLElement>('.vue-flow__transformationpane')!.style.transform

  it('keeps the card nearest the middle where it stood when cards come in around it', async () => {
    const { m, view } = await draw(family(upTo(40, 100), 'day'))
    const before = looked(m)
    view.value = family(older, 'week')
    await settled()
    const after = box(m, before.id)
    expect(Math.abs(after.top - before.box.top)).toBeLessThan(2)
    expect(Math.abs(after.left - before.box.left)).toBeLessThan(2)
  })

  it('keeps it also when an older conversation of the same agent makes it a group', async () => {
    const { m, view } = await draw(family(upTo(40, 100), 'day'))
    const before = looked(m)
    view.value = family(older, 'week', before.id)
    await settled()
    const group = m.host.querySelector('[data-id^="group:"]')!.getBoundingClientRect()
    expect(Math.abs(group.top - before.box.top)).toBeLessThan(2)
  })

  it('stays where it is when the new filter does not show that card', async () => {
    const { m, view } = await draw(family(upTo(60, 100), 'week'))
    const before = looked(m)
    const stood = drawing(m)
    view.value = family(
      upTo(60, 100).filter((kid) => `sess_kid${String(kid)}` !== before.id),
      'day',
    )
    await settled()
    expect(m.all(`forest-row-${before.id}`)).toHaveLength(0)
    expect(drawing(m)).toBe(stood)
  })
})

it.each([
  ['on the Team page', undefined, false],
  ['in a conversation', 'sess_kid120', false],
  ['on the Team page, where it joins a group', undefined, true],
])(
  'leaves the card where a hand left it that held the drawing meanwhile, %s',
  async (_, current, joins) => {
    const { m, view } = await draw(family(upTo(40, 100), 'day'), current)
    hand(m, 'down', 300)
    hand(m, 'move', 340)
    await settled()
    // The current card is the one held, else the one nearest the middle.
    const id = current ?? looked(m).id
    view.value = family(older, 'week', joins ? id : undefined)
    await settled()
    hand(m, 'move', 370)
    await settled()
    const before = box(m, id)
    hand(m, 'up', 370)
    await settled()
    const card = joins ? m.host.querySelector('[data-id^="group:"]')! : m.q(`forest-row-${id}`)
    expect(m.all('forest-row-sess_kid0')).toHaveLength(1)
    expect(Math.abs(card.getBoundingClientRect().top - before.top)).toBeLessThan(2)
  },
)

it('takes the dot to the next line with the state', async () => {
  const m = mount(
    ConversationRow,
    {
      plate: 'row',
      row: {
        id: 'sess_ada',
        facets: {},
        plateLabel: 'Ada',
        head: 'plain',
        title: 'Ada',
        status: { profile: 'recipe-review-board', word: 'waiting on Leon for an answer' },
      },
      cy: { profile: 'profile', word: 'word' },
    },
    { width: 240 },
  )
  await drawnReady()
  const word = m.q('word').parentElement!
  expect(word.getBoundingClientRect().top).toBeGreaterThan(
    m.q('profile').getBoundingClientRect().bottom - 2,
  )
  expect(getComputedStyle(word, '::before').content).toBe('"·"')
  expect(m.host.querySelector<HTMLElement>('.rail-standing-separator')!.offsetWidth).toBe(0)
})
