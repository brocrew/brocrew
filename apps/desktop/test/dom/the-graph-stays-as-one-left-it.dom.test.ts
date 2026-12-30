import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import ForestWindows from '../../src/renderer/src/components/ForestWindows.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { provideGraphPlaces } from '../../src/renderer/src/composables/useGraphPlaces'
import type { ForestNode } from '../../src/shared/the-whole-forest'
import { conv, forestDrawn, viewOf } from './forest-fixture'
import { mount, unmountAll, type Mounted } from './harness'

afterEach(unmountAll)

const card = (id: string, parent: string | null, startedAt: number) =>
  ({ ...conv(id, parent), startedAt, updatedAt: startedAt }) as ForestNode

/** One parent and forty children ten apart, the tree far taller than the pane. */
const tree = (without?: string): ForestNode[] => [
  card('root', null, 1),
  ...Array.from({ length: 40 }, (_, i) => i)
    .filter((i) => `kid-${10 + i}` !== without)
    .map((i) => card(`kid-${10 + i}`, 'root', 1_000 + i * 10)),
]
/** One that comes to stand right above `id`. */
const above = (id: string): ForestNode =>
  card(`above-${id}`, 'root', 995 + (Number(id.slice(4)) - 10) * 10)

const calm = async (): Promise<void> => {
  for (let frame = 0; frame < 4; frame++) await forestDrawn()
}

/** The graph as a window holds it: taken down with `current` null, and drawn anew after that. */
async function graph(current: string) {
  const shown = shallowRef<string | null>(current)
  const rows = shallowRef(tree())
  const m = mount(
    defineComponent({
      setup() {
        provideGraphPlaces()
        return () =>
          shown.value === null
            ? null
            : h(TeamForest, { key: shown.value, view: viewOf(rows.value), current: shown.value })
      },
    }),
    {},
    { width: 1000, height: 700 },
  )
  await calm()
  return {
    m,
    show: async (conversation: string | null, now = rows.value) => {
      shown.value = conversation
      rows.value = now
      await nextTick()
      await calm()
    },
  }
}

const boxOf = (m: Mounted, id: string) => m.q(`forest-row-${id}`).getBoundingClientRect()
const topOf = (m: Mounted, id: string) => boxOf(m, id).top
/** How far a card stands from where it stood. */
const movedFrom = (m: Mounted, id: string, was: DOMRect) =>
  Math.hypot(boxOf(m, id).left - was.left, boxOf(m, id).top - was.top)
function zoomOf(m: Mounted): number {
  const moved = m.host.querySelector('.vue-flow__transformationpane')!
  return new DOMMatrix(getComputedStyle(moved).transform).a
}
async function wheel(m: Mounted, deltaY: number, deltaX = 0): Promise<void> {
  const pane = m.host.querySelector('.vue-flow__pane')!
  pane.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true }))
  await new Promise((resolve) => setTimeout(resolve, 300))
}
/** The children wholly in view, from the top down. */
function inView(m: Mounted): string[] {
  const room = m.q('forest-rows').getBoundingClientRect()
  return [...m.host.querySelectorAll<HTMLElement>('.vue-flow__node')]
    .map((node) => node.dataset.id!)
    .filter((id) => id.startsWith('kid-'))
    .filter((id) => boxOf(m, id).top > room.top && boxOf(m, id).bottom < room.bottom)
    .sort((a, b) => topOf(m, a) - topOf(m, b))
}

/** The child nearest the middle, which a person who looks there sees. */
function lookedAt(m: Mounted): string {
  const room = m.q('forest-rows').getBoundingClientRect()
  const away = (id: string) =>
    Math.abs(topOf(m, id) + boxOf(m, id).height / 2 - room.top - room.height / 2)
  return inView(m).sort((a, b) => away(a) - away(b))[0]!
}

describe('a card that comes in between', () => {
  it('leaves the card under the pointer where it is, though another is nearer the middle', async () => {
    const { m, show } = await graph('kid-30')
    const aimed = inView(m).at(-1)!
    await userEvent.hover(m.q(`forest-row-${aimed}`))
    const before = topOf(m, aimed)
    await show('kid-30', [...tree(), above(aimed)])
    expect(m.all(`forest-row-above-${aimed}`)).toHaveLength(1)
    expect(Math.abs(topOf(m, aimed) - before)).toBeLessThan(2)
  })

  it('leaves the card the keyboard has reached where it is, while it is in view', async () => {
    const { m, show } = await graph('kid-30')
    await userEvent.hover(m.q('forest-fit'))
    const reached = inView(m).at(-1)!
    const row = m.q(`forest-row-${reached}`)
    const press = row.querySelector<HTMLElement>('[data-cy="forest-open"]')!
    await userEvent.keyboard('{Tab}')
    press.focus()
    expect(press.matches(':focus-visible')).toBe(true)
    await calm()
    const before = topOf(m, reached)
    await show('kid-30', [...tree(), above(reached)])
    expect(document.activeElement).toBe(press)
    expect(Math.abs(topOf(m, reached) - before)).toBeLessThan(2)
    // Moved out of view by hand, it holds nothing: the card under the pointer does.
    await wheel(m, 2600)
    const pointed = inView(m).at(-1)!
    await userEvent.hover(m.q(`forest-row-${pointed}`))
    const stood = topOf(m, pointed)
    await show('kid-30', [...tree(), above(reached), above(pointed)])
    expect(Math.abs(topOf(m, pointed) - stood)).toBeLessThan(2)
  })
})

describe('coming back to a graph', () => {
  async function left() {
    const made = await graph('kid-30')
    const first = zoomOf(made.m)
    for (let press = 0; press < 3; press++) {
      made.m.q('forest-zoom-out').click()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    // Aside too, where a narrow tree would not stand by itself.
    await wheel(made.m, 500, 240)
    const zoom = zoomOf(made.m)
    expect(zoom).toBeLessThan(first - 0.1)
    return { ...made, first, zoom, looked: lookedAt(made.m) }
  }

  it('finds the zoom and the place one left, each conversation its own', async () => {
    const { m, show, first, zoom, looked } = await left()
    const before = boxOf(m, looked)
    await show('kid-12')
    expect(zoomOf(m)).toBeCloseTo(first, 3)
    await show('kid-30')
    expect(zoomOf(m)).toBeCloseTo(zoom, 3)
    expect(movedFrom(m, looked, before)).toBeLessThan(2)
    await show(null)
    await show('kid-30')
    expect(zoomOf(m)).toBeCloseTo(zoom, 3)
    expect(movedFrom(m, looked, before)).toBeLessThan(2)
  })

  it('finds the card one looked at in its place, also where others have come meanwhile', async () => {
    const { m, show, looked } = await left()
    const before = boxOf(m, looked)
    await show(null)
    await show('kid-30', [...tree(), above('kid-11'), above('kid-12')])
    expect(movedFrom(m, looked, before)).toBeLessThan(2)
  })

  /** The room of the graph while it is drawn anew: the page it comes from still takes its share. */
  async function backThroughLess(made: Awaited<ReturnType<typeof graph>>, height: number) {
    await made.show(null)
    made.m.host.style.height = `${String(height)}px`
    await made.show('kid-30')
    made.m.host.style.height = '700px'
    await new Promise((resolve) => setTimeout(resolve, 60))
    await calm()
  }

  it.each(['larger', 'smaller', 'whole'])(
    'finds a %s tree to the pixel however often, though its room was small at first',
    async (how) => {
      const made = await graph('kid-30')
      const { m, show } = made
      if (how === 'whole') {
        await show('kid-30', tree().slice(0, 2).concat(tree().slice(20, 23)))
        m.q('forest-fit').click()
      } else
        for (let press = 0; press < 2; press++)
          m.q(how === 'larger' ? 'forest-zoom-in' : 'forest-zoom-out').click()
      await calm()
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (how !== 'whole') await wheel(m, 130, 40)
      const [zoom, stood] = [zoomOf(m), boxOf(m, 'kid-30')]
      for (let time = 0; time < 3; time++) {
        await backThroughLess(made, 330)
        expect(zoomOf(m)).toBeCloseTo(zoom, 5)
        expect(movedFrom(m, 'kid-30', stood), `time ${String(time + 1)}`).toBeLessThan(0.5)
      }
    },
  )

  it('left in a room made smaller, it stands as before once there is room again', async () => {
    const { m, show } = await graph('kid-30')
    await wheel(m, 130)
    const stood = boxOf(m, 'kid-30')
    m.host.style.height = '330px'
    await calm()
    await show(null)
    await show('kid-30')
    m.host.style.height = '700px'
    await new Promise((resolve) => setTimeout(resolve, 60))
    await calm()
    expect(movedFrom(m, 'kid-30', stood)).toBeLessThan(0.5)
  })

  it('stands as last seen where a card came while the whole tree was drawn smaller', async () => {
    const { m, show } = await graph('kid-10')
    const few = tree().slice(0, 5)
    await show('kid-10', few)
    m.q('forest-fit').click()
    await calm()
    const whole = zoomOf(m)
    for (let height = 660; zoomOf(m) > whole - 0.05 && height > 200; height -= 40) {
      m.host.style.height = `${String(height)}px`
      await new Promise((resolve) => setTimeout(resolve, 60))
      await calm()
    }
    expect(zoomOf(m)).toBeLessThan(whole)
    const more = [...few, card('kid-30', 'root', 1_200)]
    await show('kid-10', more)
    const [zoom, stood] = [zoomOf(m), boxOf(m, 'kid-10')]
    await show(null)
    await show('kid-10')
    expect(zoomOf(m)).toBeCloseTo(zoom, 5)
    expect(movedFrom(m, 'kid-10', stood)).toBeLessThan(0.5)
  })

  it('opens as new where the card one looked at has gone', async () => {
    const { m, show, first, looked } = await left()
    expect(looked).not.toBe('kid-30')
    await show(null)
    await show('kid-30', tree(looked))
    expect(zoomOf(m)).toBeCloseTo(first, 3)
  })
})

it.each([1000, 620, 480])('says at %i px that a refresh failed, moving no card', async (width) => {
  const error = shallowRef<string | null>(null)
  const props = { view: viewOf(tree()), current: 'kid-30' }
  const m = mount(
    defineComponent({
      setup: () => () =>
        h(
          TeamForest,
          { ...props, error: error.value },
          { filters: () => h(ForestWindows, { window: 'day', counts: null }) },
        ),
    }),
    {},
    { width, height: 700 },
  )
  await calm()
  const [toolbar, card] = ['forest-toolbar', 'forest-row-kid-30']
  const height = m.q(toolbar).getBoundingClientRect().height
  const before = m.q(card).getBoundingClientRect()
  error.value = 'Could not finish reading the graph.'
  await calm()
  expect(m.q(toolbar).getBoundingClientRect().height).toBe(height)
  expect(m.q(card).getBoundingClientRect().top).toBe(before.top)
  const again = m.q('forest-error').querySelector('button')!
  const [row, press] = [m.q('forest-error'), again].map((one) => one.getBoundingClientRect())
  expect(press!.width).toBeGreaterThan(20)
  expect(press!.right).toBeLessThanOrEqual(row!.right + 0.5)
})

describe('the room for the graph changes', () => {
  const small = [
    card('root', null, 1),
    ...[10, 11, 12, 13].map((n) => card(`kid-${String(n)}`, 'root', 1_000 + n)),
  ]
  const roomOf = (m: Mounted) => m.q('forest-rows').getBoundingClientRect()
  const wholeInView = (m: Mounted, ids = ['root', 'kid-10', 'kid-11', 'kid-12', 'kid-13']) =>
    ids.every((id) => {
      const [box, room] = [boxOf(m, id), roomOf(m)]
      return (
        box.left >= room.left - 1 && box.right <= room.right + 1 && box.bottom <= room.bottom + 1
      )
    })
  async function room(m: Mounted, width: number, height = 700): Promise<void> {
    m.host.style.width = `${String(width)}px`
    m.host.style.height = `${String(height)}px`
    await new Promise((resolve) => setTimeout(resolve, 60))
    await calm()
  }

  it('a tree that was in view whole stays whole, and pulling back ends where it began', async () => {
    const { m, show } = await graph('root')
    await show('root', small)
    m.q('forest-fit').click()
    await calm()
    const [zoom, stood] = [zoomOf(m), boxOf(m, 'kid-12')]
    expect(wholeInView(m)).toBe(true)
    for (const width of [900, 800, 700, 620]) {
      await room(m, width)
      expect(wholeInView(m)).toBe(true)
    }
    expect(zoomOf(m)).toBeLessThan(zoom)
    for (const width of [700, 850, 1000]) await room(m, width)
    expect(zoomOf(m)).toBeCloseTo(zoom, 5)
    expect(movedFrom(m, 'kid-12', stood)).toBeLessThan(0.5)
  })

  it('where it would be too small to read, the zoom stays and the current card is in view', async () => {
    const { m, show } = await graph('kid-12')
    await show('kid-12', small)
    m.q('forest-fit').click()
    await calm()
    const zoom = zoomOf(m)
    await room(m, 380)
    expect(zoomOf(m)).toBeCloseTo(zoom, 5)
    const [box, pane] = [boxOf(m, 'kid-12'), roomOf(m)]
    expect(box.left).toBeGreaterThanOrEqual(pane.left)
    expect(box.right).toBeLessThanOrEqual(pane.right)
  })

  it('a tree larger than its room keeps its zoom and the card one looks at', async () => {
    const { m } = await graph('kid-30')
    const zoom = zoomOf(m)
    const stood = boxOf(m, 'kid-30')
    await room(m, 700, 300)
    expect(zoomOf(m)).toBeCloseTo(zoom, 5)
    expect(inView(m)).toContain('kid-30')
    await room(m, 1000, 700)
    expect(movedFrom(m, 'kid-30', stood)).toBeLessThan(0.5)
  })

  it('a tree that has grown since the last pull is taken as it is now', async () => {
    const { m, show } = await graph('root')
    await show('root', small)
    m.q('forest-fit').click()
    await calm()
    const zoom = zoomOf(m)
    await room(m, 900)
    await room(m, 1000)
    expect(zoomOf(m)).toBeCloseTo(zoom, 5)
    // It grows until it is just too tall to be seen whole.
    const grown = [...small]
    const ids = ['root', 'kid-10', 'kid-11', 'kid-12', 'kid-13']
    for (let n = 14; wholeInView(m, ids); n++) {
      ids.push(`kid-${String(n)}`)
      grown.push(card(`kid-${String(n)}`, 'root', 1_000 + n))
      await show('root', [...grown])
    }
    const stood = boxOf(m, 'root')
    await room(m, 900)
    // No longer whole in view, it is not drawn smaller, and nothing jumps.
    expect(zoomOf(m)).toBeCloseTo(zoom, 5)
    expect(movedFrom(m, 'root', stood)).toBeLessThan(0.5)
  })

  it('goes on following its room when the card one looked at is gone', async () => {
    const { m, show } = await graph('root')
    await show('root', small)
    m.q('forest-fit').click()
    await calm()
    await userEvent.hover(m.q('forest-row-kid-13'))
    await room(m, 700)
    await userEvent.hover(m.q('forest-fit'))
    await show('root', small.slice(0, -1))
    const left = ['root', 'kid-10', 'kid-11', 'kid-12']
    expect(m.all('forest-row-kid-13')).toHaveLength(0)
    await room(m, 600)
    expect(wholeInView(m, left)).toBe(true)
  })

  it('a zoom of one’s own in between is the new beginning', async () => {
    const { m, show } = await graph('root')
    await show('root', small)
    m.q('forest-fit').click()
    await calm()
    await room(m, 620)
    m.q('forest-zoom-out').click()
    await calm()
    const own = zoomOf(m)
    await room(m, 1000)
    expect(zoomOf(m)).toBeCloseTo(own, 5)
  })
})
