import { expect, it } from 'vitest'
import { windowFoldCache } from '../src/main/db/window-fold-cache'

function aFold(cache: ReturnType<typeof windowFoldCache>, name: string) {
  const held = cache.get(name) ?? new Map()
  cache.set(name, held)
  return held
}

const answer = () => ({ generation: 0, newest: 1, answer: { words: 'Fictional'.repeat(128) } })

it('shares one byte budget across folds; when full it keeps what it holds and leaves the new answer out', () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  const questions = aFold(cache, 'questions')
  pieces.set('alpha', answer())
  pieces.set('beta', answer())
  questions.set('gamma', answer())
  expect(questions.has('gamma')).toBe(false)
  // A read walks the same owners in the same order: what was kept is still there to be used.
  pieces.set('alpha', pieces.get('alpha')!)
  pieces.set('beta', pieces.get('beta')!)
  questions.set('gamma', answer())
  expect([pieces.has('alpha'), pieces.has('beta'), questions.has('gamma')]).toEqual([
    true,
    true,
    false,
  ])
})

it("replaces a changed owner's answer even when full, and never keeps the old one", () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  pieces.set('alpha', answer())
  pieces.set('beta', answer())
  const newer = { generation: 0, newest: 2, answer: { words: 'Newer'.repeat(230) } }
  pieces.set('alpha', newer)
  expect(pieces.get('alpha')).toBe(newer)
  const tooLarge = { generation: 0, newest: 3, answer: { words: 'Larger'.repeat(400) } }
  pieces.set('alpha', tooLarge)
  expect(pieces.has('alpha')).toBe(false)
  expect(pieces.has('beta')).toBe(true)
})

it("frees a deleted owner's place in a full budget for another answer", () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  pieces.set('alpha', answer())
  pieces.set('beta', answer())
  pieces.set('gamma', answer())
  expect(pieces.has('gamma')).toBe(false)
  pieces.delete('beta')
  pieces.set('gamma', answer())
  expect([pieces.has('alpha'), pieces.has('beta'), pieces.has('gamma')]).toEqual([
    true,
    false,
    true,
  ])
})

it('leaves a single oversized fold uncached without dropping smaller kept answers', () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  pieces.set('small', answer())
  pieces.set('large', {
    generation: 0,
    newest: 1,
    answer: new Map([['nested', new Set(['Fictional'.repeat(1024)])]]),
  })
  expect(pieces.has('small')).toBe(true)
  expect(pieces.has('large')).toBe(false)
})

it('releases its budget on changed-owner deletion and on a complete reset', () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  pieces.set('alpha', answer())
  pieces.set('beta', answer())
  pieces.delete('alpha')
  const questions = aFold(cache, 'questions')
  questions.set('gamma', answer())
  expect(pieces.has('beta')).toBe(true)
  expect(questions.has('gamma')).toBe(true)
  cache.clear()
  expect(pieces.size).toBe(0)
  expect(questions.size).toBe(0)
  const fresh = aFold(cache, 'pieces')
  fresh.set('delta', answer())
  fresh.set('epsilon', answer())
  expect(fresh.size).toBe(2)
})

it('accounts for turn authorship sets and leaves opaque state uncached', () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  const named = new Set(Array.from({ length: 1000 }, (_, n) => `piece-${n}`))
  pieces.set('named', {
    generation: 0,
    newest: 1,
    answer: { everyPiece: false, theirPieces: named, anotherNamed: new Set() },
  })
  expect(pieces.has('named')).toBe(false)
  pieces.set('opaque', {
    generation: 0,
    newest: 1,
    answer: { matches: (piece: string) => named.has(piece) },
  })
  expect(pieces.has('opaque')).toBe(false)
})

it('rejects an oversized container before visiting or queuing all its members', () => {
  const cache = windowFoldCache(6000)
  const questions = aFold(cache, 'questions')
  const wide = new Map(Array.from({ length: 1000 }, (_, n) => [n, n]))
  let visits = 0
  wide[Symbol.iterator] = function* () {
    for (const entry of Map.prototype.entries.call(this)) {
      visits++
      yield entry
    }
    return undefined
  }
  questions.set('wide', { generation: 0, newest: 1, answer: wide })
  expect(questions.has('wide')).toBe(false)
  expect(visits).toBe(0)
})

it('keeps a piece fold without its brief text, which no window answer reads', () => {
  const cache = windowFoldCache(6000)
  const pieces = aFold(cache, 'pieces')
  const row = (brief: string) => ({
    piece: 'work_fictional',
    label: 'W1.1',
    title: 'Fictional child',
    owner: 'fictional-holder',
    givenAt: 1,
    brief,
  })
  pieces.set('alpha', {
    generation: 0,
    newest: 1,
    answer: [row('A fictional brief. '.repeat(400))],
  })
  expect(pieces.get('alpha')?.answer).toEqual([row('')])
})
