import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import type { ForestNode } from '../../src/shared/the-whole-forest'
import { conv, forestDrawn, hand, task, viewOf } from './forest-fixture'
import { mount, unmountAll, type Mounted } from './harness'

afterEach(unmountAll)

/** A conversation that started at `startedAt`, and did something at `updatedAt`. */
const card = (id: string, parent: string | null, startedAt: number, updatedAt = startedAt) =>
  ({ ...conv(id, parent), startedAt, updatedAt }) as ForestNode

const middle = (m: Mounted, id: string): number => {
  const box = m.q(`forest-row-${id}`).getBoundingClientRect()
  return Math.round(box.top + box.height / 2)
}
const drawnOrder = (m: Mounted): string[] =>
  [...m.host.querySelectorAll<HTMLElement>('.vue-flow__node')]
    .map((node) => [node.dataset.id!, node.getBoundingClientRect().top] as const)
    .sort(([, a], [, b]) => a - b)
    .map(([id]) => id)

/** What the left menu says of each conversation, its title with it. */
type Said = Parameters<typeof viewOf>[2]

async function drawn(rows: ForestNode[], current?: string, said?: Said) {
  const view = shallowRef(viewOf(rows, null, said))
  const m = mount(
    defineComponent({ setup: () => () => h(TeamForest, { view: view.value, current }) }),
    {},
    { width: 1000, height: 700 },
  )
  const calm = async (): Promise<void> => {
    for (let frame = 0; frame < 3; frame++) await forestDrawn()
  }
  await calm()
  return {
    m,
    now: async (next: ForestNode[], said?: Said) => {
      view.value = viewOf(next, null, said)
      await nextTick()
      await calm()
    },
  }
}

it('keeps every card in its place while agents work, siblings by their start', async () => {
  const at = (busy: string) =>
    ['old', 'mid', 'new'].map((id, i) => card(id, 'root', 10 + i, id === busy ? 99 : 20))
  const { m, now } = await drawn([card('root', null, 1), ...at('new')])
  expect(drawnOrder(m).filter((id) => id !== 'root')).toEqual(['old', 'mid', 'new'])
  const before = ['old', 'mid', 'new'].map((id) => middle(m, id))
  // A reading lists the latest activity first.
  await now([...at('old').reverse(), card('root', null, 1)])
  expect(['old', 'mid', 'new'].map((id) => middle(m, id))).toEqual(before)
})

it('keeps the cards that stay, and draws only the new one', async () => {
  const rows = [card('root', null, 1), card('first', 'root', 2), card('second', 'root', 3)]
  const { m, now } = await drawn(rows)
  const kept = ['root', 'first', 'second'].map((id) => m.q(`forest-row-${id}`))
  await now([...rows, card('third', 'second', 4)])
  expect(['root', 'first', 'second'].map((id) => m.q(`forest-row-${id}`))).toEqual(kept)
  expect(m.all('forest-row-third')).toHaveLength(1)
  expect(m.host.querySelectorAll('.vue-flow__edge')).toHaveLength(3)
  await now(rows)
  expect(m.all('forest-row-third')).toHaveLength(0)
  expect(m.host.querySelectorAll('.vue-flow__edge')).toHaveLength(2)
})

it('says a line by the name its conversation has now, on the line already drawn', async () => {
  const rows = [card('root', null, 1), card('first', 'root', 2)]
  const called = (title: string) => new Map([['first', { facets: {}, word: 'idle', title }]])
  const { m, now } = await drawn(rows, undefined, called('Plan the garden'))
  const line = m.host.querySelector('.vue-flow__edge')!
  expect(line.getAttribute('aria-label')).toBe('root called Plan the garden')
  await now(rows, called('Order the seeds'))
  expect(m.host.querySelector('.vue-flow__edge')).toBe(line)
  expect(line.getAttribute('aria-label')).toBe('root called Order the seeds')
})

/** The card a person who is looking at the middle of the view sees. */
function nearestTheMiddle(m: Mounted): string {
  const room = m.q('forest-rows').getBoundingClientRect()
  return [...m.host.querySelectorAll<HTMLElement>('.vue-flow__node')]
    .map((node) => {
      const box = node.getBoundingClientRect()
      const away = Math.hypot(
        box.left + box.width / 2 - room.left - room.width / 2,
        box.top + box.height / 2 - room.top - room.height / 2,
      )
      return { id: node.dataset.id!, away }
    })
    .sort((a, b) => a.away - b.away)[0]!.id
}

/** A tree too large for the pane: `count` families of three. */
const large = (count: number): ForestNode[] =>
  Array.from({ length: count }, (_, i) => [
    card(`root-${i}`, null, 1_000 + i * 10),
    card(`one-${i}`, `root-${i}`, 1_001 + i * 10),
    card(`two-${i}`, `root-${i}`, 1_002 + i * 10),
  ]).flat()

it('holds the card nearest the middle when cards come above it, after a move and a zoom by hand', async () => {
  const rows = large(100)
  const { m, now } = await drawn(rows)
  m.q('forest-zoom-in').click()
  await forestDrawn()
  const pane = m.host.querySelector<HTMLElement>('.vue-flow__pane')!
  for (let turn = 0; turn < 3; turn++)
    pane.dispatchEvent(new WheelEvent('wheel', { deltaY: 700, bubbles: true, cancelable: true }))
  await new Promise((resolve) => setTimeout(resolve, 400))
  const room = m.q('forest-rows').getBoundingClientRect()
  const inTheMiddle = nearestTheMiddle(m)
  const stood = middle(m, inTheMiddle)
  // Another time window brings two older trees, which stand above.
  await now([
    card('older', null, 1),
    card('older-child', 'older', 2),
    card('older-too', null, 3),
    ...rows,
  ])
  expect(middle(m, inTheMiddle)).toBe(stood)
  expect(middle(m, 'older')).toBeLessThan(room.top)
})

it('makes room for a card that grows in the same frame it is drawn in', async () => {
  const pieces = Array.from({ length: 5 }, (_, i) =>
    task('grows', `piece-${i}`, `W1.${i + 1}`, `Piece ${i}`, 'root'),
  )
  const { m } = await drawn([
    card('root', null, 1),
    card('grows', 'root', 2),
    ...pieces,
    card('below', 'root', 3),
  ])
  const gap = () =>
    m.q('forest-row-below').getBoundingClientRect().top -
    m.q('forest-row-grows').getBoundingClientRect().bottom
  const before = m.q('forest-row-grows').getBoundingClientRect().height
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  // Pressed as one frame begins, and looked at as the next one does: what stands was drawn.
  await nextFrame()
  m.q('forest-more').click()
  await nextFrame()
  expect(m.q('forest-row-grows').getBoundingClientRect().height).toBeGreaterThan(before)
  expect(gap()).toBeGreaterThan(0)
})

it('makes the cards in view first and the others after, without moving them', async () => {
  const rows = large(300)
  const view = shallowRef(viewOf(rows))
  const m = mount(
    defineComponent({ setup: () => () => h(TeamForest, { view: view.value }) }),
    {},
    { width: 1000, height: 700 },
  )
  const made = () => m.host.querySelectorAll('.vue-flow__node').length
  await nextTick()
  expect(made()).toBe(250)
  // Each group has its own frame, with one drawn before it.
  const groups = [made()]
  while (made() < 900) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    if (made() !== groups.at(-1)) groups.push(made())
  }
  expect(groups).toEqual([250, 500, 750, 900])
  await expect.poll(() => m.host.querySelectorAll('.vue-flow__edge').length).toBe(600)
  const room = m.q('forest-rows').getBoundingClientRect()
  const inView = [...m.host.querySelectorAll<HTMLElement>('.vue-flow__node')].filter((node) => {
    const box = node.getBoundingClientRect()
    return box.top < room.bottom && box.bottom > room.top && box.left < room.right
  })
  expect(inView.length).toBeGreaterThan(5)
})

/** One parent and forty children a second apart, the tree far taller than the pane. */
const children = (pieces = 0): ForestNode[] => [
  card('root', null, 1),
  ...Array.from({ length: 40 }, (_, i) => [
    card(`kid-${10 + i}`, 'root', 1_000 + i * 10),
    ...Array.from({ length: pieces }, (_, n) =>
      task(`kid-${10 + i}`, `piece-${i}-${n}`, `W${i}.${n + 1}`, `Piece ${n}`, 'root'),
    ),
  ]).flat(),
]
const paneOf = (m: Mounted) => m.host.querySelector<HTMLElement>('.vue-flow__pane')!
async function wheel(m: Mounted, deltaY: number): Promise<void> {
  paneOf(m).dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
  await new Promise((resolve) => setTimeout(resolve, 300))
}
/** The children in view, from the top down. */
function inView(m: Mounted): string[] {
  const room = m.q('forest-rows').getBoundingClientRect()
  return drawnOrder(m).filter((id) => {
    const box = m.q(`forest-row-${id}`).getBoundingClientRect()
    return id.startsWith('kid-') && box.top > room.top && box.bottom < room.bottom
  })
}

it('keeps a card that is opened under the pointer, though it is not in the middle', async () => {
  const { m } = await drawn(children(5))
  const top = () => m.q(`forest-row-${id}`).getBoundingClientRect().top
  const id = inView(m)[0]!
  const before = top()
  m.q(`forest-row-${id}`).querySelector<HTMLElement>('[data-cy="forest-more"]')!.click()
  for (let frame = 0; frame < 3; frame++) await forestDrawn()
  expect(top()).toBeCloseTo(before, 0)
})

it.each([
  [
    'a click on the background',
    (m: Mounted) => {
      const at = { bubbles: true, cancelable: true, view: window, clientX: 300, clientY: 300 }
      paneOf(m).dispatchEvent(new PointerEvent('pointerdown', at))
      paneOf(m).dispatchEvent(new MouseEvent('mousedown', at))
      window.dispatchEvent(new PointerEvent('pointerup', at))
      window.dispatchEvent(new MouseEvent('mouseup', at))
    },
  ],
  ['one turn of the wheel', (m: Mounted) => wheel(m, 40)],
])('goes on holding the view after %s', async (_, act) => {
  const { m, now } = await drawn(children())
  await act(m)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const looked = nearestTheMiddle(m)
  const before = middle(m, looked)
  await now([...children(), card('kid-0', 'root', 500), card('kid-1', 'root', 501)])
  expect(Math.abs(middle(m, looked) - before)).toBeLessThan(2)
})

it('holds the current conversation also where it stands in a group, away from the middle', async () => {
  const twins = ['twin-a', 'twin-b'].map((id, i) => ({
    ...card(id, 'root', 1_201 + i),
    identity: 'the-same-agent',
  })) as ForestNode[]
  const { m, now } = await drawn([...children(), ...twins], 'twin-b')
  const top = () =>
    m.host.querySelector<HTMLElement>('[data-id^="group:"]')!.getBoundingClientRect().top
  await wheel(m, 200)
  const before = top()
  await now([...children(), ...twins, card('between', 'root', 1_205)])
  expect(m.q('forest-row-between').getBoundingClientRect().top).toBeGreaterThan(before)
  expect(Math.abs(top() - before)).toBeLessThan(2)
})

it('holds what is in the middle when only an edge of the current card is still in view', async () => {
  const { m, now } = await drawn(children(), 'root')
  const room = m.q('forest-rows').getBoundingClientRect()
  const left = () => m.q('forest-row-root').getBoundingClientRect()
  paneOf(m).dispatchEvent(
    new WheelEvent('wheel', {
      // The drawing moves half as far as the wheel turns.
      deltaX: 2 * (left().right - room.left - 12),
      bubbles: true,
      cancelable: true,
    }),
  )
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(left().right).toBeGreaterThan(room.left)
  expect(left().right).toBeLessThan(room.left + 40)
  const looked = nearestTheMiddle(m)
  expect(looked).not.toBe('root')
  const before = middle(m, looked)
  await now([...children(), card('kid-0', 'root', 500)])
  expect(Math.abs(middle(m, looked) - before)).toBeLessThan(2)
})

it('holds what is in the middle also for a card that comes in while the wheel is turning', async () => {
  const view = shallowRef(viewOf(children()))
  const turning = mount(
    defineComponent({ setup: () => () => h(TeamForest, { view: view.value }) }),
    {},
    { width: 1000, height: 700 },
  )
  for (let frame = 0; frame < 9; frame++) await forestDrawn()
  const looked = nearestTheMiddle(turning)
  const before = middle(turning, looked)
  for (let turn = 0; turn < 20; turn++) {
    paneOf(turning).dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: turn % 2 === 0 ? 30 : -30,
        bubbles: true,
        cancelable: true,
      }),
    )
    if (turn === 9) view.value = viewOf([...children(), card('kid-0', 'root', 500)])
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  await forestDrawn()
  expect(Math.abs(middle(turning, looked) - before)).toBeLessThan(2)
})

const withOneAbove = () => [...children(), card('kid-0', 'root', 500)]

it('moves only with the hand while it is dragged, and takes in what came once the hand lets go', async () => {
  const { m, now } = await drawn(children())
  const looked = nearestTheMiddle(m)
  const stood = middle(m, looked)
  hand(m, 'down', 300)
  for (const y of [310, 320, 330]) hand(m, 'move', y)
  await forestDrawn()
  expect(middle(m, looked) - stood).toBe(30)
  await now(withOneAbove())
  expect(middle(m, looked) - stood).toBe(30)
  expect(m.all('forest-row-kid-0')).toHaveLength(0)
  hand(m, 'move', 340)
  await forestDrawn()
  expect(middle(m, looked) - stood).toBe(40)
  hand(m, 'up', 340)
  const seen = nearestTheMiddle(m)
  const before = middle(m, seen)
  await expect.poll(() => m.all('forest-row-kid-0').length).toBe(1)
  for (let frame = 0; frame < 3; frame++) await forestDrawn()
  expect(Math.abs(middle(m, seen) - before)).toBeLessThan(2)
})

it('leaves a pressed card under the pointer until its click has come', async () => {
  const { m, now } = await drawn(children())
  const cards = inView(m)
  const top = () => middle(m, cards.at(-1)!)
  const before = top()
  hand(m, 'down', 300)
  // It stands between the card in the middle and the pressed one.
  await now([
    ...children(),
    card('kid-between', 'root', 1_000 + (+cards.at(-1)!.slice(4) - 10) * 10 - 5),
  ])
  hand(m, 'up', 300)
  await nextTick()
  expect(top()).toBe(before)
  await expect.poll(() => m.all('forest-row-kid-between').length).toBe(1)
  await forestDrawn()
  expect(top()).toBeGreaterThan(before)
})

it.each([
  ['the right button', (m: Mounted) => hand(m, 'down', 300, 2)],
  [
    'a press that ended in a menu',
    (m: Mounted) => {
      hand(m, 'down', 300)
      paneOf(m).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    },
  ],
  [
    'a press that ended with another window in front',
    (m: Mounted) => {
      hand(m, 'down', 300)
      window.dispatchEvent(new FocusEvent('blur'))
    },
  ],
])('goes on drawing what comes after %s', async (_, act) => {
  const { m, now } = await drawn(children())
  act(m)
  await now(withOneAbove())
  await expect.poll(() => m.all('forest-row-kid-0').length).toBe(1)
})
