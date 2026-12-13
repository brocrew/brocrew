import { describe, expect, it } from 'vitest'
import { nextTick, reactive, ref, watch } from 'vue'
import { keptIfSame, sameData } from '../src/renderer/src/lib/kept-if-same'

/** The cast's periodic reads: an answer with nothing new hands back the last one, so nothing redraws. */

const cards = (word: string, readAt: number) => ({
  conversation: 'c1',
  readAt,
  children: { rows: [{ conversation: 'c2', word, facets: { doing: 'idle' } }] },
})

describe('a periodic read keeps its last answer when nothing changed', () => {
  it('the same data gives back the last answer itself, also through a reactive copy', () => {
    const last = cards('active', 1)
    expect(keptIfSame(last, cards('active', 1))).toBe(last)
    expect(keptIfSame(reactive(last), cards('active', 1))).toBe(last)
  })

  it('a moved stamp alone keeps the last answer, older stamp included', () => {
    const last = cards('active', 1)
    expect(keptIfSame(last, cards('active', 2), 'readAt')).toBe(last)
  })

  it('a changed word, a stamp not named, or no last answer gives the new one', () => {
    const last = cards('active', 1)
    const moved = cards('waiting', 2)
    expect(keptIfSame(last, moved, 'readAt')).toBe(moved)
    const stamped = cards('active', 2)
    expect(keptIfSame(last, stamped)).toBe(stamped)
    expect(keptIfSame(null, stamped)).toBe(stamped)
  })

  it('the stamp is skipped on the top level only, so a nested field of that name still counts', () => {
    const last = { readAt: 1, rows: [{ readAt: 1 }] }
    const next = { readAt: 2, rows: [{ readAt: 2 }] }
    expect(keptIfSame(last, next, 'readAt')).toBe(next)
  })

  it('maps by their entries, arrays in order, objects by the same fields', () => {
    expect(sameData(new Map([['a', 1]]), new Map([['a', 1]]))).toBe(true)
    expect(sameData(new Map([['a', 1]]), new Map([['a', 2]]))).toBe(false)
    expect(sameData([1, 2], [2, 1])).toBe(false)
    expect(sameData({ a: undefined }, { b: undefined })).toBe(false)
    expect(sameData({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(sameData([], {})).toBe(false)
  })

  it('writing an unchanged read into a ref, as the screen writes the cast, wakes nothing that reads it', async () => {
    const held = ref<ReturnType<typeof cards> | null>(cards('active', 1))
    let woken = 0
    watch(held, () => (woken += 1))
    held.value = keptIfSame(held.value, cards('active', 2), 'readAt')
    await nextTick()
    expect(woken).toBe(0)
    held.value = keptIfSame(held.value, cards('waiting', 3), 'readAt')
    await nextTick()
    expect(woken).toBe(1)
  })
})
