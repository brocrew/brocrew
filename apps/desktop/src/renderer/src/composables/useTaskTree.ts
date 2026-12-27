import { onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import type { WorkUnder, WorkUnderAsked } from '../../../shared/work-under'
import { oneReadAtATime } from '../lib/one-read-at-a-time'

/** How many rows a press adds to a list. */
const ROWS_AT_ONCE = 50
/** The most one answer holds. */
const ROWS_IN_AN_ANSWER = 100

/** The level the tree starts with: what the conversation itself holds. */
export const TASK_TREE_TOP = ''

type List = WorkUnderAsked['list']
type Row = WorkUnder['rows'][number]

/** One list of a level: its rows so far, and where the next page starts. */
interface Loaded {
  readonly rows: readonly Row[]
  readonly next: number | null
}

/** The pieces straight under one piece, as far as a person opened them. */
export interface TaskLevel {
  readonly open: Loaded
  /** Null until a person asks for the ended ones. */
  readonly ended: Loaded | null
  readonly counts: Pick<WorkUnder, 'open' | 'ended' | 'unread'>
  /** The conversation's own root, where work hangs on it; only on the first level. */
  readonly root: NonNullable<WorkUnder['root']> | null
  /** The newest read of this level failed; what is here is the last answer. */
  readonly failed: boolean
}

interface Wanted {
  open: number
  /** 0: the ended ones are folded. */
  ended: number
}

/**
 * The branches of a tree of given work that a person opened. Each level is read when it is opened,
 * and every level that is open is read again, as far as it was loaded, when work changes: a piece
 * can be recorded late or end between two pages, so adding pages alone would lose or repeat rows.
 */
export function useTaskTree(source: {
  readonly read: (asked: WorkUnderAsked) => Promise<WorkUnder>
  /** The conversation whose tree it is; another one starts again from its first level. */
  readonly of: () => string
  /** Nothing is read while the tree is not shown. */
  readonly shown: () => boolean
  /** Moves when work may have changed. */
  readonly revision: () => number
}) {
  const levels = shallowRef<ReadonlyMap<string, TaskLevel>>(new Map())
  const wanted = shallowReactive(new Map<string, Wanted>())
  let closed = false

  async function load(piece: string, list: List, count: number) {
    const rows: Row[] = []
    let answer: WorkUnder
    let past: number | undefined
    do {
      answer = await source.read({
        ...(piece === TASK_TREE_TOP
          ? { level: 'held-by', of: source.of() }
          : { level: 'under', of: piece }),
        list,
        limit: Math.min(count - rows.length, ROWS_IN_AN_ANSWER),
        ...(past === undefined ? {} : { past }),
      })
      rows.push(...answer.rows)
      past = answer.next ?? undefined
    } while (past !== undefined && rows.length < count)
    return { list: { rows, next: answer.next }, counts: answer }
  }

  function put(piece: string, level: TaskLevel): void {
    levels.value = new Map(levels.value).set(piece, level)
  }

  async function readLevel(piece: string): Promise<void> {
    const want = wanted.get(piece)
    if (want === undefined) return
    const of = source.of()
    const current = () => !closed && of === source.of() && wanted.has(piece)
    try {
      const open = await load(piece, 'open', want.open)
      const ended = want.ended === 0 ? null : await load(piece, 'ended', want.ended)
      if (!current()) return
      const { open: opened, ended: over, unread, root = null } = (ended ?? open).counts
      const isNew = !levels.value.has(piece)
      put(piece, {
        open: open.list,
        ended: ended?.list ?? null,
        counts: { open: opened, ended: over, unread },
        root,
        failed: false,
      })
      // What hangs on the conversation's own root is its first branch, and stands open.
      if (isNew && root !== null && !wanted.has(root.piece)) unfold(root.piece)
    } catch {
      if (!current()) return
      const last = levels.value.get(piece)
      put(piece, {
        open: last?.open ?? { rows: [], next: null },
        ended: last?.ended ?? null,
        counts: last?.counts ?? { open: 0, ended: 0, unread: 0 },
        root: last?.root ?? null,
        failed: true,
      })
    }
  }

  /** The levels a press asked for come first; the others only when work may have changed. */
  const pressed = new Set<string>()
  let changed = false
  const refresh = oneReadAtATime(
    async () => {
      const round = new Set(pressed)
      pressed.clear()
      if (changed) for (const piece of wanted.keys()) round.add(piece)
      changed = false
      for (const piece of round) if (source.shown()) await readLevel(piece)
    },
    { spaced: true },
  )

  function ask(piece: string): void {
    pressed.add(piece)
    void refresh()
  }

  function unfold(piece: string): void {
    wanted.set(piece, { open: ROWS_AT_ONCE, ended: 0 })
    ask(piece)
  }

  function readAll(patient: boolean): void {
    if (!source.shown()) return
    if (wanted.size === 0) return unfold(TASK_TREE_TOP)
    changed = true
    void refresh(patient)
  }

  /** Folds a branch and every branch below it, so nothing is read that is not on screen. */
  function fold(piece: string, left: Map<string, TaskLevel>): void {
    const level = left.get(piece)
    wanted.delete(piece)
    left.delete(piece)
    for (const row of [...(level?.open.rows ?? []), ...(level?.ended?.rows ?? [])])
      if (wanted.has(row.piece)) fold(row.piece, left)
  }

  watch(source.of, () => {
    wanted.clear()
    levels.value = new Map()
    readAll(false)
  })
  watch(source.shown, () => readAll(false), { immediate: true })
  watch(source.revision, () => readAll(true))
  onScopeDispose(() => {
    closed = true
    wanted.clear()
  })

  return {
    levels,
    /** Open on screen, its rows perhaps still on their way. */
    isOpen: (piece: string): boolean => wanted.has(piece),
    toggle(piece: string): void {
      if (wanted.has(piece)) {
        const left = new Map(levels.value)
        fold(piece, left)
        levels.value = left
        return
      }
      unfold(piece)
    },
    toggleEnded(piece: string): void {
      const want = wanted.get(piece)
      if (want === undefined) return
      want.ended = want.ended === 0 ? ROWS_AT_ONCE : 0
      const level = levels.value.get(piece)
      if (want.ended === 0 && level !== undefined) put(piece, { ...level, ended: null })
      else ask(piece)
    },
    more(piece: string, list: List): void {
      const want = wanted.get(piece)
      if (want === undefined) return
      want[list] += ROWS_AT_ONCE
      ask(piece)
    },
    retry: ask,
  }
}

export type TaskTree = ReturnType<typeof useTaskTree>
