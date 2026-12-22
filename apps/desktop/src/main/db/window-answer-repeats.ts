import { isDeepStrictEqual } from 'node:util'
import {
  keep,
  ROWS,
  rowsAt,
  withRowsAt,
  type Answer,
  type Posting,
  type Row,
} from '../../shared/answer-repeats'

export { ReceivedAnswers, type Posting } from '../../shared/answer-repeats'

/**
 * The posting end of `ReceivedAnswers`: what it posted last for each kind, so an answer leaves out
 * the rows the receiving end already holds. The worker posts to main with it, and main posts each
 * window its listing with it (1516; 1586: one mechanism).
 */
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

