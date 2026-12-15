import { describe, expect, it } from 'vitest'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * The conversations a conversation stands for are itself and every one whose chain of successors
 * ends at it. They are found from an index built once after a change, not by walking every replaced
 * conversation at each ask, and the answer is the one the walk gave, in the order it gave it.
 */

/** The walk this replaced: every replaced conversation, in map order, followed to its end. */
function theWalk(replacedBy: ReadonlyMap<string, string>, id: string): string[] {
  const inItsPlace = (start: string): string => {
    let now = start
    for (let hops = 0; hops < 64; hops += 1) {
      const next = replacedBy.get(now)
      if (next === undefined) return now
      now = next
    }
    return now
  }
  return [id, ...[...replacedBy.keys()].filter((old) => old !== id && inItsPlace(old) === id)]
}

/** A random source that gives the same numbers for the same seed. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

describe('the conversations a conversation stands for', () => {
  const world = hostsOverAScratchDatabase('brobot2-stands-for-')

  const open = () => {
    const inner = world.host() as unknown as {
      replacedBy: Map<string, string>
      deliveryAndWindow: { theIdsItStandsFor(id: string): readonly string[] }
      forgetTheConversations(ids: readonly string[]): Promise<void>
    }
    return {
      replacedBy: inner.replacedBy,
      standsFor: (id: string) => inner.deliveryAndWindow.theIdsItStandsFor(id),
      forget: (ids: readonly string[]) => inner.forgetTheConversations(ids),
    }
  }

  it('are the walk’s answer, in its order, after any run of changes to the map', async () => {
    const { replacedBy, standsFor, forget } = open()
    const random = seeded(20261215)
    const ids = Array.from({ length: 40 }, (_, index) => `c${String(index)}`)
    const pick = (): string => ids[Math.floor(random() * ids.length)]!
    for (let step = 0; step < 400; step += 1) {
      const roll = random()
      if (roll < 0.55) replacedBy.set(pick(), pick())
      else if (roll < 0.7) replacedBy.delete(pick())
      else if (roll < 0.85) await forget([pick()])
      else if (roll < 0.99) {
        // A key put back after it was deleted goes last; one set again keeps its place.
        const key = pick()
        const was = replacedBy.get(key)
        if (random() < 0.5) replacedBy.delete(key)
        replacedBy.set(key, was ?? pick())
      } else replacedBy.clear()
      const copy = new Map(replacedBy)
      for (const id of ids) expect(standsFor(id), id).toEqual(theWalk(copy, id))
    }
  })

  it('are right for a successor replaced again, a chain past the hop limit and a ring', () => {
    const { replacedBy, standsFor } = open()
    replacedBy.set('a', 'b')
    replacedBy.set('b', 'c')
    expect(standsFor('c')).toEqual(['c', 'a', 'b'])
    expect(standsFor('b')).toEqual(['b'])
    replacedBy.set('c', 'd')
    expect(standsFor('c')).toEqual(['c'])
    expect(standsFor('d')).toEqual(['d', 'a', 'b', 'c'])
    for (let index = 0; index < 70; index += 1) replacedBy.set(`n${index}`, `n${index + 1}`)
    replacedBy.set('r1', 'r2')
    replacedBy.set('r2', 'r3')
    replacedBy.set('r3', 'r1')
    const copy = new Map(replacedBy)
    for (const id of [...copy.keys(), 'n70']) expect(standsFor(id), id).toEqual(theWalk(copy, id))
  })

  it('are found from an index built once after a change, not by a walk at each ask', () => {
    const { replacedBy, standsFor } = open()
    for (let index = 0; index < 400; index += 1) replacedBy.set(`old${index}`, `new${index}`)
    let walks = 0
    let reads = 0
    const counted = replacedBy as unknown as Record<string, (...args: unknown[]) => unknown>
    const real = { keys: counted['keys']!.bind(replacedBy), get: counted['get']!.bind(replacedBy) }
    counted['keys'] = (...args) => {
      walks += 1
      return real.keys(...args)
    }
    counted['get'] = (...args) => {
      reads += 1
      return real.get(...args)
    }
    expect(standsFor('new7')).toEqual(['new7', 'old7'])
    expect(walks).toBe(1)
    const readsToBuild = reads
    for (let index = 0; index < 100; index += 1) standsFor(`new${index}`)
    standsFor('nobody')
    expect(walks).toBe(1)
    expect(reads).toBe(readsToBuild)
    replacedBy.set('older', 'new7')
    expect(standsFor('new7')).toEqual(['new7', 'old7', 'older'])
    standsFor('new8')
    expect(walks).toBe(2)
    replacedBy.delete('older')
    replacedBy.clear()
    expect(standsFor('new7')).toEqual(['new7'])
    standsFor('new8')
    expect(walks).toBe(3)
  })
})
