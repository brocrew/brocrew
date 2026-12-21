import { isDeepStrictEqual } from 'node:util'

/**
 * 1516 · The listing, routes and incidents answers run to 14–28 MB, and copying one from the window
 * reader worker to main took 250–340 ms, though only a handful of their ~50,000 rows change between
 * two reads. So a row the worker posted last time for that kind, and has not changed, is not posted
 * again: the worker names it by where it was in the last answer, and main, once it has validated the
 * rows posted, puts the row it already holds back in its place before anything reads the answer.
 * This is the only way an answer leaves rows out (1586): the routing snapshot a read reuses only
 * spares the worker reading again what nothing touched.
 *
 * Both ends keep one answer per kind, and every answer posted is received, in order, on one port,
 * so the two stay in step for the life of one worker.
 */

type Row = unknown
type Answer = { readonly kind: string }

/**
 * 1579 · What each end keeps is handed back into later answers: the worker compares its next rows
 * with it, and main puts its rows back. So a kept row edited in place would never be posted again,
 * and the window would stay wrong until that row changed some other way. Test builds freeze what
 * both ends keep, so such an edit throws where it is made.
 */
const FREEZE_KEPT = process.env.VITEST === 'true'
const frozen = new WeakSet<object>()

function freezeWhole(value: unknown): void {
  if (value === null || typeof value !== 'object' || frozen.has(value)) return
  frozen.add(value)
  if (ArrayBuffer.isView(value)) return
  for (const inner of Object.values(value)) freezeWhole(inner)
  Object.freeze(value)
}

function keep(answer: unknown): unknown {
  if (FREEZE_KEPT) freezeWhole(answer)
  return answer
}

/** One list of rows in an answer: where it is, and what says it is the same row. */
interface Rows {
  readonly path: readonly string[]
  readonly key: (row: Row) => string
}

const bySessionId = (row: Row): string => (row as { sessionId: string }).sessionId
const byId = (row: Row): string => (row as { id: string }).id
const byFirst = (row: Row): string => (row as readonly [string])[0]
const byPair = (row: Row): string => {
  const [owner, piece] = row as readonly [string, string]
  return `${owner}\u0000${piece}`
}

const byRequestId = (row: Row): string => (row as { requestId: string }).requestId

const workRows = (at: readonly string[]): Rows[] => [
  { path: [...at, 'routes'], key: bySessionId },
  { path: [...at, 'questions', 'endings'], key: byRequestId },
  { path: [...at, 'work', 'owners'], key: byId },
  { path: [...at, 'work', 'namesUnder'], key: byPair },
  { path: [...at, 'work', 'raised'], key: byFirst },
]

const ROWS: Readonly<Record<string, readonly Rows[]>> = {
  listing: workRows([]),
  routes: workRows([]),
  incidents: [{ path: ['owners'], key: bySessionId }, ...workRows(['routing'])],
  publication: workRows(['states']),
}

/**
 * For each list in {@link ROWS} that left rows out: how long it is, and its runs of rows not posted
 * as triples (place now, place in the last answer, how many). The rows posted fill the other places,
 * in order.
 */
type Repeats = readonly {
  readonly list: number
  readonly length: number
  readonly runs: Uint32Array
}[]

function rowsAt(answer: unknown, path: readonly string[]): readonly Row[] | undefined {
  let at: unknown = answer
  for (const step of path) {
    if (at === null || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[step]
  }
  return Array.isArray(at) ? at : undefined
}

/** A copy of `answer` with `rows` at `path`, sharing everything else. */
function withRowsAt(answer: unknown, path: readonly string[], rows: readonly Row[]): unknown {
  const [step, ...rest] = path
  if (step === undefined) return rows
  const container = answer as Record<string, unknown>
  return { ...container, [step]: withRowsAt(container[step], rest, rows) }
}

/**
 * What the worker posts beside an answer of a kind in {@link ROWS}: its number among that kind's
 * answers, and the rows main is to take from the one numbered just before it.
 */
export interface Posting<T> {
  readonly answer: T
  readonly seq?: number
  readonly repeats?: Repeats
}

/** The worker's end: what it posted last for each kind. */
export class PostedAnswers {
  private readonly last = new Map<string, { readonly answer: unknown; readonly seq: number }>()

  /** The answer to post, without the rows main already holds, and where those rows go. */
  shrink<T extends Answer>(answer: T): Posting<T> {
    const lists = ROWS[answer.kind]
    if (lists === undefined) return { answer }
    const kept = this.last.get(answer.kind)
    const seq = (kept?.seq ?? 0) + 1
    if (kept === undefined) return { answer, seq }
    const last = kept.answer
    let shrunk: unknown = answer
    const repeats: { list: number; length: number; runs: Uint32Array }[] = []
    lists.forEach(({ path, key }, list) => {
      const rows = rowsAt(answer, path)
      const before = rowsAt(last, path)
      if (rows === undefined || before === undefined || before.length === 0) return
      const where = new Map<string, number>()
      before.forEach((row, index) => where.set(key(row), index))
      const runs: number[] = []
      const posted: Row[] = []
      rows.forEach((row, index) => {
        const was = where.get(key(row))
        if (was === undefined || !isDeepStrictEqual(row, before[was])) {
          posted.push(row)
          return
        }
        const end = runs.length - 3
        if (
          end >= 0 &&
          runs[end]! + runs[end + 2]! === index &&
          runs[end + 1]! + runs[end + 2]! === was
        )
          runs[end + 2] = runs[end + 2]! + 1
        else runs.push(index, was, 1)
      })
      if (runs.length === 0) return
      shrunk = withRowsAt(shrunk, path, posted)
      repeats.push({ list, length: rows.length, runs: Uint32Array.from(runs) })
    })
    return repeats.length === 0 ? { answer, seq } : { answer: shrunk as T, seq, repeats }
  }

  /** Called once the posting is sent, with the whole answer it stands for. */
  posted(answer: Answer, seq: number | undefined): void {
    if (seq !== undefined) this.last.set(answer.kind, { answer: keep(answer), seq })
  }
}

/** Main's end: the last answer received of each kind, as main took it in. */
export class ReceivedAnswers {
  private readonly last = new Map<string, { readonly answer: unknown; readonly seq: number }>()

  /**
   * The whole answer the worker read, or `undefined` when the rows it names are not the ones held
   * here: the answer before it was not the last one taken in.
   */
  restore<T>(answer: T, seq: unknown, repeats: unknown): T | undefined {
    if (repeats === undefined) return answer
    const kind = (answer as Partial<Answer> | null)?.kind
    const lists = typeof kind === 'string' ? ROWS[kind] : undefined
    const kept = typeof kind === 'string' ? this.last.get(kind) : undefined
    if (
      lists === undefined ||
      kept === undefined ||
      typeof seq !== 'number' ||
      kept.seq !== seq - 1 ||
      !Array.isArray(repeats)
    )
      return undefined
    const last = kept.answer
    let whole = answer
    for (const repeat of repeats as Repeats) {
      const list = lists[repeat.list]
      const rows = list === undefined ? undefined : rowsAt(whole, list.path)
      const before = list === undefined ? undefined : rowsAt(last, list.path)
      if (list === undefined || rows === undefined || before === undefined) return undefined
      const filled = new Array<Row>(repeat.length)
      const taken = new Uint8Array(repeat.length)
      const { runs } = repeat
      for (let i = 0; i + 2 < runs.length; i += 3) {
        const [at, from, count] = [runs[i]!, runs[i + 1]!, runs[i + 2]!]
        if (at + count > repeat.length || from + count > before.length) return undefined
        for (let k = 0; k < count; k++) {
          filled[at + k] = before[from + k]
          taken[at + k] = 1
        }
      }
      let next = 0
      for (let at = 0; at < repeat.length; at++) {
        if (taken[at] === 1) continue
        if (next >= rows.length) return undefined
        filled[at] = rows[next++]
      }
      if (next !== rows.length) return undefined
      whole = withRowsAt(whole, list.path, filled) as T
    }
    return whole
  }

  /** Called with each answer main took in, whoever asked for it, and the number it came with. */
  received(answer: Answer, seq: unknown): void {
    if (ROWS[answer.kind] !== undefined && typeof seq === 'number')
      this.last.set(answer.kind, { answer: keep(answer), seq })
  }
}
