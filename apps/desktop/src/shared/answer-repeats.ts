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
 *
 * The same holds between main and a window (1516): main posts the listing it sends the window the
 * same way, and the window puts its rows back. Here are the parts both receiving ends share; the
 * posting end, which compares rows with node's own deep equality, is in main
 * (`main/window-answer-postings`).
 */

export type Row = unknown
export type Answer = { readonly kind: string }

/**
 * 1579 · What each end keeps is handed back into later answers: the worker compares its next rows
 * with it, and main puts its rows back. So a kept row edited in place would never be posted again,
 * and the window would stay wrong until that row changed some other way. Test builds freeze what
 * both ends keep, so such an edit throws where it is made.
 */
// A window has no `process`: only test builds freeze, and they run under node.
const FREEZE_KEPT = typeof process !== 'undefined' && process.env?.VITEST === 'true'
const frozen = new WeakSet<object>()

function freezeWhole(value: unknown): void {
  if (value === null || typeof value !== 'object' || frozen.has(value)) return
  frozen.add(value)
  if (ArrayBuffer.isView(value)) return
  for (const inner of Object.values(value)) freezeWhole(inner)
  Object.freeze(value)
}

export function keep(answer: unknown): unknown {
  if (FREEZE_KEPT) freezeWhole(answer)
  return answer
}

/** One list of rows in an answer: where it is, and what says it is the same row. */
export interface Rows {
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

/** The kind a window's listing is posted under; the answer itself has no kind. */
export const WINDOW_LISTING = 'window-listing'

export const ROWS: Readonly<Record<string, readonly Rows[]>> = {
  listing: workRows([]),
  routes: workRows([]),
  incidents: [{ path: ['owners'], key: bySessionId }, ...workRows(['routing'])],
  publication: workRows(['states']),
  /** What main sends a window for `listConversations`, under this kind (1516). */
  [WINDOW_LISTING]: [
    { path: ['resumable'], key: bySessionId },
    { path: ['unresumable'], key: bySessionId },
  ],
}

/**
 * For each list in {@link ROWS} that left rows out: how long it is, and its runs of rows not posted
 * as triples (place now, place in the last answer, how many). The rows posted fill the other places,
 * in order.
 */
type Repeats = readonly {
  readonly list: number
  readonly length: number
  /** A typed array from the worker; plain numbers to a window, which contextBridge passes as is. */
  readonly runs: Uint32Array | readonly number[]
}[]

export function rowsAt(answer: unknown, path: readonly string[]): readonly Row[] | undefined {
  let at: unknown = answer
  for (const step of path) {
    if (at === null || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[step]
  }
  return Array.isArray(at) ? at : undefined
}

/** A copy of `answer` with `rows` at `path`, sharing everything else. */
export function withRowsAt(
  answer: unknown,
  path: readonly string[],
  rows: readonly Row[],
): unknown {
  const [step, ...rest] = path
  if (step === undefined) return rows
  const container = answer as Record<string, unknown>
  return { ...container, [step]: withRowsAt(container[step], rest, rows) }
}

/**
 * What is posted beside an answer of a kind in {@link ROWS}: its number among that kind's answers,
 * and the rows the receiving end is to take from the one numbered just before it.
 */
export interface Posting<T> {
  readonly answer: T
  readonly seq?: number
  readonly repeats?: Repeats
}

/** The receiving end, main's or a window's: the last answer taken in of each kind. */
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

/** 1516 · A window's ask for the listing as changed rows; `restart` when it could not put one back. */
export const LISTING_POSTED_KIND = 'listConversationsPosted'

/** What main answers that ask: the listing without the rows the window holds, and where they go. */
export type ListingPosting = Posting<unknown>
