import { expect, it } from 'vitest'
import { rightwardForest, type PlacedCard } from '../src/renderer/src/lib/forest-layout'

const WIDTH = 312
const BAND = 48
const GAP = 16
const HEIGHT = 96

/** A made-up tree: each card's parent by name, in drawing order. */
const cards = (parents: Record<string, string | null>): PlacedCard[] =>
  Object.entries(parents).map(([conversation, parent]) => ({ row: { conversation }, parent }))
const placed = (nodes: readonly PlacedCard[], heights = new Map<string, number>()) =>
  rightwardForest(nodes, heights, WIDTH, BAND, GAP, HEIGHT)

it('puts each generation in its column, siblings in their order and a parent level with their middle', () => {
  const at = placed(cards({ root: null, a: 'root', b: 'root', c: 'root', only: 'b' }))
  expect([...at.values()].map(({ x }) => x / (WIDTH + BAND))).toEqual([0, 1, 1, 1, 2])
  expect(['a', 'b', 'c'].map((id) => at.get(id)!.y)).toEqual([0, 112, 224])
  expect(at.get('root')!.y).toBe(112)
  expect(at.get('only')!.y).toBe(at.get('b')!.y)
})

it('keeps the gap between cards of any height, also for a parent taller than its children', () => {
  const nodes = cards({ root: null, a: 'root', tall: 'root', under: 'tall', b: 'root', next: null })
  const heights = new Map([
    ['tall', 400],
    ['root', 40],
  ])
  const at = placed(nodes, heights)
  const height = (id: string) => heights.get(id) ?? HEIGHT
  expect(at.get('tall')!.y).toBe(at.get('a')!.y + HEIGHT + GAP)
  expect(at.get('b')!.y).toBe(at.get('tall')!.y + 400 + GAP)
  expect(at.get('under')!.y + HEIGHT / 2).toBe(at.get('tall')!.y + 200)
  expect(at.get('next')!.y).toBeGreaterThanOrEqual(at.get('root')!.y + height('root') + GAP)
})

it('stands a card without children beside the deep tree of its neighbour, not below it', () => {
  const at = placed(
    cards({ deep: null, a: 'deep', b: 'deep', c: 'deep', d: 'deep', e: 'deep', flat: null }),
  )
  expect(at.get('flat')!.y).toBe(at.get('deep')!.y + HEIGHT + GAP)
  expect(at.get('flat')!.y).toBeLessThan(at.get('e')!.y)
})

it('places a chain of any length', () => {
  const chain = Array.from({ length: 20_000 }, (_, i) => [`c${i}`, i === 0 ? null : `c${i - 1}`])
  const at = placed(cards(Object.fromEntries(chain) as Record<string, string | null>))
  expect(new Set([...at.values()].map(({ y }) => y))).toEqual(new Set([0]))
})
