import { describe, expect, it } from 'vitest'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import type { RuntimeHost } from './helpers/test-host'

/**
 * The conversations a conversation stands for are itself and every one whose chain of successors
 * ends at it. They are found by a lookup, not by walking every replaced conversation, and the
 * answer is the one the walk gave, in the order the walk gave it.
 */

const HOPS = 64

/** The walk this lookup replaced: every replaced conversation, in map order, followed to its end. */
function theWalk(replacedBy: ReadonlyMap<string, string>, id: string): string[] {
  const inItsPlace = (start: string): string => {
    let now = start
    for (let hops = 0; hops < HOPS; hops += 1) {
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
    const host = world.host()
    const inner = host as unknown as {
      replacedBy: Map<string, string>
      deliveryAndWindow: { theIdsItStandsFor(id: string): readonly string[] }
      forgetTheConversations(ids: readonly string[]): Promise<void>
    }
    return {
      host: host satisfies RuntimeHost,
      replacedBy: inner.replacedBy,
      standsFor: (id: string) => inner.deliveryAndWindow.theIdsItStandsFor(id),
      forget: (ids: readonly string[]) => inner.forgetTheConversations(ids),
    }
  }
  /** What the map holds, copied, so the walk reads what the lookup was asked about. */
  const copyOf = (map: ReadonlyMap<string, string>) => new Map(map)

  it('are the walk’s answer, in its order, after any run of replacements and removals', async () => {
    const { replacedBy, standsFor, forget } = open()
    const random = seeded(20261215)
    const ids = Array.from({ length: 40 }, (_, index) => `c${String(index)}`)
    const pick = (): string => ids[Math.floor(random() * ids.length)]!
    const everyId = (): void => {
      const copy = copyOf(replacedBy)
      for (const id of ids) expect(standsFor(id), id).toEqual(theWalk(copy, id))
    }
    for (let step = 0; step < 400; step += 1) {
      const roll = random()
      if (roll < 0.5) {
        // A new link, or an old one pointed somewhere else; sometimes a successor replaced again.
        replacedBy.set(pick(), pick())
      } else if (roll < 0.62) {
        // A predecessor forgotten.
        replacedBy.delete(pick())
      } else if (roll < 0.78) {
        // A conversation forgotten as the app forgets one: its own entry and every entry naming it.
        await forget([pick()])
      } else if (roll < 0.99) {
        // A replaced conversation relinked to a successor that is already someone's.
        const keys = [...replacedBy.keys()]
        if (keys.length > 0) replacedBy.set(keys[Math.floor(random() * keys.length)]!, pick())
      } else {
        replacedBy.clear()
      }
      everyId()
    }
  })

  it('are right for a successor replaced again, a long chain and a ring', () => {
    const { replacedBy, standsFor } = open()
    // a -> b -> c: asking after c finds both, asking after b finds none (it is itself replaced).
    replacedBy.set('a', 'b')
    replacedBy.set('b', 'c')
    expect(standsFor('c')).toEqual(['c', 'a', 'b'])
    expect(standsFor('b')).toEqual(['b'])
    // c replaced again: the end moves on.
    replacedBy.set('c', 'd')
    expect(standsFor('c')).toEqual(['c'])
    expect(standsFor('d')).toEqual(['d', 'a', 'b', 'c'])
    // A chain longer than the walk follows: the walk stops at its 64th hop, and so does the lookup.
    for (let index = 0; index < HOPS + 6; index += 1) replacedBy.set(`n${index}`, `n${index + 1}`)
    const copy = copyOf(replacedBy)
    for (let index = 0; index <= HOPS + 6; index += 1) {
      expect(standsFor(`n${index}`), `n${index}`).toEqual(theWalk(copy, `n${index}`))
    }
    // A ring, which no one makes: the answer is still the walk's.
    replacedBy.set('r1', 'r2')
    replacedBy.set('r2', 'r3')
    replacedBy.set('r3', 'r1')
    const ringed = copyOf(replacedBy)
    for (const id of ['r1', 'r2', 'r3']) expect(standsFor(id), id).toEqual(theWalk(ringed, id))
  })

  it('keep their order when a replaced conversation is pointed at another successor', () => {
    const { replacedBy, standsFor } = open()
    replacedBy.set('x', 'end')
    replacedBy.set('y', 'end')
    replacedBy.set('z', 'end')
    expect(standsFor('end')).toEqual(['end', 'x', 'y', 'z'])
    // The map keeps a key where it was when its value changes, and puts a deleted one last.
    replacedBy.set('x', 'elsewhere')
    replacedBy.set('x', 'end')
    expect(standsFor('end')).toEqual(['end', 'x', 'y', 'z'])
    replacedBy.delete('x')
    replacedBy.set('x', 'end')
    expect(standsFor('end')).toEqual(['end', 'y', 'z', 'x'])
  })

  it('are found without looking at any other replaced conversation', () => {
    const { replacedBy, standsFor } = open()
    for (let index = 0; index < 400; index += 1) replacedBy.set(`old${index}`, `new${index}`)
    replacedBy.set('older', 'new7')
    let walked = 0
    let reads = 0
    const counted = replacedBy as unknown as Record<
      string | symbol,
      (...args: unknown[]) => unknown
    >
    for (const name of ['keys', 'values', 'entries', 'forEach', Symbol.iterator]) {
      const real = counted[name]!.bind(replacedBy)
      counted[name] = (...args) => {
        walked += 1
        return real(...args)
      }
    }
    for (const name of ['get', 'has']) {
      const real = counted[name]!.bind(replacedBy)
      counted[name] = (...args) => {
        reads += 1
        return real(...args)
      }
    }
    expect(standsFor('new7')).toEqual(['new7', 'old7', 'older'])
    expect(standsFor('nobody')).toEqual(['nobody'])
    for (let index = 0; index < 100; index += 1) standsFor(`new${index}`)
    expect(walked).toBe(0)
    // One look at the conversation itself each; never one per replaced conversation.
    expect(reads).toBeLessThanOrEqual(102)
  })
})
