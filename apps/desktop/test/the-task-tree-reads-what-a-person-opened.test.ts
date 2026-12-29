import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { TASK_TREE_TOP, useTaskTree } from '../src/renderer/src/composables/useTaskTree'
import type { WorkUnder, WorkUnderAsked } from '../src/shared/work-under'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

interface Piece {
  readonly name: string
  readonly number: number
  ended?: boolean
}

/** A made-up store of given work, read the way the background reader answers. */
function world(work: Record<string, Piece[]>, root: string | null = null) {
  const asked: WorkUnderAsked[] = []
  let fails = false
  let until: Promise<void> | null = null
  const read = vi.fn(async (ask: WorkUnderAsked): Promise<WorkUnder> => {
    asked.push(ask)
    if (until) await until
    if (fails) throw new Error('fictional failure')
    const level = work[ask.of] ?? []
    const from = level
      .filter((one) => !!one.ended === (ask.list === 'ended'))
      .filter(
        ({ number }) =>
          ask.past === undefined || (ask.list === 'open' ? number > ask.past : number < ask.past),
      )
      .sort((a, b) => (ask.list === 'open' ? a.number - b.number : b.number - a.number))
    const rows = from.slice(0, ask.limit)
    return {
      rows: rows.map((one) => ({
        piece: one.name,
        label: `W1.${String(one.number)}`,
        title: one.name,
        state: one.ended ? 'answered' : 'working',
        givenToProfile: 'ada',
        givenAt: one.number,
        holder: 'sess_ada',
        under: work[one.name]?.length ?? 0,
      })),
      next: from.length > rows.length ? rows.at(-1)!.number : null,
      open: level.filter((one) => !one.ended).length,
      ended: level.filter((one) => one.ended).length,
      unread: 0,
      ...(ask.level === 'under'
        ? {}
        : { root: root === null ? null : { piece: root, label: 'W1', title: 'Fictional root' } }),
    }
  })
  const of = ref('sess_root')
  const shown = ref(true)
  const revision = ref(0)
  const scope = effectScope()
  const tree = scope.run(() =>
    useTaskTree({
      read,
      of: () => of.value,
      shown: () => shown.value,
      revision: () => revision.value,
    }),
  )!
  const settle = async (ms = 0) => {
    await nextTick()
    await vi.advanceTimersByTimeAsync(ms)
  }
  const names = (piece: string, list: 'open' | 'ended' = 'open') =>
    tree.levels.value.get(piece)?.[list]?.rows.map((row) => row.piece)
  return {
    asked,
    names,
    of,
    revision,
    read,
    scope,
    settle,
    shown,
    tree,
    work,
    fail: (now: boolean) => (fails = now),
    /** Holds every answer back until the returned press. */
    hold(): () => void {
      let release!: () => void
      until = new Promise((done) => (release = done))
      return () => {
        until = null
        release()
      }
    },
    setRoot: (piece: string | null) => (root = piece),
  }
}
const many = (count: number, ended = false): Piece[] =>
  Array.from({ length: count }, (_, i) => ({ name: `p${String(i + 1)}`, number: i + 1, ended }))

describe('the tree of given work', () => {
  it('starts with what the conversation holds, and its own root standing open', async () => {
    const w = world({ sess_root: many(2), work_root: [{ name: 'given', number: 1 }] }, 'work_root')
    await w.settle()
    expect(w.names(TASK_TREE_TOP)).toEqual(['p1', 'p2'])
    expect(w.tree.levels.value.get(TASK_TREE_TOP)!.root).toMatchObject({ piece: 'work_root' })
    expect(w.names('work_root')).toEqual(['given'])
    w.tree.toggle('work_root')
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.tree.levels.value.has('work_root')).toBe(false)
  })

  it('reads one more level for each branch that is opened, and no other', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }], a: [{ name: 'b', number: 1 }] })
    await w.settle(20_000)
    const held = { level: 'held-by', of: 'sess_root', list: 'open', limit: 50 }
    expect(w.asked).toEqual([held])
    w.tree.toggle('root')
    await w.settle()
    expect(w.names('root')).toEqual(['a'])
    expect(w.asked).toEqual([held, { level: 'under', of: 'root', list: 'open', limit: 50 }])
    expect(w.tree.levels.value.get('root')).toMatchObject({ ended: null, failed: false })
  })

  it('reads the pages that are loaded again after a change, so a row moves lists and none is lost', async () => {
    const w = world({ root: many(120) })
    w.tree.toggle('root')
    await w.settle()
    w.tree.more('root', 'open')
    await w.settle()
    w.tree.toggleEnded('root')
    await w.settle()
    expect(w.names('root')).toHaveLength(100)
    expect(w.names('root', 'ended')).toEqual([])
    w.work['root']!.find((one) => one.name === 'p100')!.ended = true
    w.work['root']!.push({ name: 'late', number: 121 })
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.names('root')).toHaveLength(100)
    expect(w.names('root')).not.toContain('p100')
    expect(w.names('root')!.at(-1)).toBe('p101')
    w.tree.more('root', 'open')
    await w.settle()
    expect(w.names('root')!.at(-1)).toBe('late')
    expect(w.names('root', 'ended')).toEqual(['p100'])
    expect(w.tree.levels.value.get('root')!.counts).toEqual({ open: 120, ended: 1, unread: 0 })
  })

  it('shows a task only as closed when it ends between the two reads', async () => {
    const closing: Piece = { name: 'closing', number: 2 }
    const w = world({
      sess_root: [
        { name: 'still open', number: 1 },
        closing,
        { name: 'already closed', number: 3, ended: true },
      ],
    })
    await w.settle()
    expect(w.names(TASK_TREE_TOP)).toEqual(['still open', 'closing'])

    const read = w.read.getMockImplementation()!
    w.read.mockImplementationOnce(async (asked) => {
      const answer = await read(asked)
      expect(asked.list).toBe('open')
      closing.ended = true
      return answer
    })
    w.tree.toggleEnded(TASK_TREE_TOP)
    await w.settle()

    expect(w.names(TASK_TREE_TOP)).toEqual(['still open'])
    expect(w.names(TASK_TREE_TOP, 'ended')).toEqual(['already closed', 'closing'])
    expect(w.tree.levels.value.get(TASK_TREE_TOP)!.counts).toEqual({
      open: 1,
      ended: 2,
      unread: 0,
    })
  })

  it('spaces its own refreshes, and lets a press read at once', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }], a: [{ name: 'b', number: 1 }] })
    w.tree.toggle('root')
    await w.settle()
    const before = w.asked.length
    for (let i = 0; i < 5; i += 1) {
      w.revision.value += 1
      await w.settle(100)
    }
    expect(w.asked).toHaveLength(before)
    w.tree.toggle('a')
    await w.settle()
    expect(w.asked.slice(before)).toContainEqual({
      level: 'under',
      of: 'a',
      list: 'open',
      limit: 50,
    })
    expect(w.names('a')).toEqual(['b'])
  })

  it('reads both branches when two are pressed one after the other', async () => {
    const w = world({ a: many(1), b: many(2) })
    w.tree.toggle('a')
    w.tree.toggle('b')
    await w.settle()
    expect(w.names('a')).toHaveLength(1)
    expect(w.names('b')).toHaveLength(2)
  })

  it('a press does not swallow the refresh the other branches were waiting for', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }], a: many(1) })
    w.tree.toggle('root')
    await w.settle()
    w.work['root']!.push({ name: 'new', number: 2 })
    w.revision.value += 1
    await w.settle()
    w.tree.toggle('a')
    await w.settle()
    expect(w.names('root')).toEqual(['a', 'new'])
  })

  it('folds what was opened below a branch with it, and reads none of it any more', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }], a: [{ name: 'b', number: 1 }], b: many(1) })
    for (const piece of ['root', 'a', 'b']) {
      w.tree.toggle(piece)
      await w.settle()
    }
    expect([...w.tree.levels.value.keys()]).toEqual([TASK_TREE_TOP, 'root', 'a', 'b'])
    w.tree.toggle('a')
    expect([...w.tree.levels.value.keys()]).toEqual([TASK_TREE_TOP, 'root'])
    const before = w.asked.length
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.asked.slice(before).map((one) => one.of)).toEqual(['sess_root', 'root'])
  })

  it('reads nothing while it is not shown, and catches up when it is', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }] })
    w.tree.toggle('root')
    await w.settle()
    w.shown.value = false
    await w.settle()
    const before = w.asked.length
    w.work['root']!.push({ name: 'c', number: 2 })
    w.revision.value += 1
    await w.settle(20_000)
    expect(w.asked).toHaveLength(before)
    w.shown.value = true
    await w.settle()
    expect(w.names('root')).toEqual(['a', 'c'])
  })

  it('keeps the last rows of a level that could not be read, and says so until it answers', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }] })
    w.tree.toggle('root')
    await w.settle()
    w.fail(true)
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.names('root')).toEqual(['a'])
    expect(w.tree.levels.value.get('root')!.failed).toBe(true)
    w.fail(false)
    w.tree.retry('root')
    await w.settle()
    expect(w.tree.levels.value.get('root')!.failed).toBe(false)
  })

  it('keeps the ended ones folded when an answer about them comes after the press', async () => {
    const w = world({ root: many(3, true) })
    w.tree.toggle('root')
    await w.settle()
    const release = w.hold()
    w.tree.toggleEnded('root')
    await w.settle()
    w.tree.toggleEnded('root')
    release()
    await w.settle()
    expect(w.tree.levels.value.get('root')!.ended).toBeNull()
    w.tree.toggleEnded('root')
    await w.settle()
    expect(w.names('root', 'ended')).toHaveLength(3)
  })

  it('stops reading below a row that has left the screen', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }], a: many(1) })
    w.tree.toggle('root')
    await w.settle()
    w.tree.toggle('a')
    await w.settle()
    w.work['root']![0]!.ended = true
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.tree.isOpen('a')).toBe(false)
    const before = w.asked.length
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.asked.slice(before).map((one) => one.of)).toEqual(['sess_root', 'root'])
  })

  it('opens the conversation’s own root when it first appears, and never again by itself', async () => {
    const w = world({ work_root: many(1) })
    w.fail(true)
    await w.settle()
    w.fail(false)
    w.setRoot('work_root')
    w.tree.retry(TASK_TREE_TOP)
    await w.settle()
    expect(w.names('work_root')).toEqual(['p1'])
    w.tree.toggle('work_root')
    w.revision.value += 1
    await w.settle(6_000)
    expect(w.tree.isOpen('work_root')).toBe(false)
  })

  it('starts folded for another conversation, and drops an answer that comes too late', async () => {
    const w = world({ root: [{ name: 'a', number: 1 }] })
    w.tree.toggle('root')
    w.of.value = 'sess_other'
    await w.settle()
    expect([...w.tree.levels.value.keys()]).toEqual([TASK_TREE_TOP])
    expect(w.asked.at(-1)).toMatchObject({ level: 'held-by', of: 'sess_other' })
    w.tree.toggle('root')
    w.tree.toggle('root')
    await w.settle()
    expect([...w.tree.levels.value.keys()]).toEqual([TASK_TREE_TOP])
  })
})
