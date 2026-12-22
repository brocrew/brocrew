import type { KeptFold, SnapshotFoldAnswers } from './ledger-fold-state'

/**
 * A piece row as a piece fold holds it. No window answer carries its brief: the answers leave it
 * out, and the sweep's recorded rows reach main with it unreadable.
 */
const aPieceRow = (held: object): held is { brief: string } =>
  typeof (held as { piece?: unknown }).piece === 'string' &&
  typeof (held as { label?: unknown }).label === 'string' &&
  typeof (held as { brief?: unknown }).brief === 'string'

/**
 * Estimates strings, containers and their entries without serializing a fold, counting each piece
 * row it reaches without its brief and listing the row in `rows`.
 */
function retainedBytes(value: unknown, limit: number, rows: { brief: string }[]): number {
  const seen = new Set<object>()
  let bytes = 0
  const visit = (held: unknown): void => {
    if (bytes > limit) return
    if (typeof held === 'string') bytes += held.length * 2
    else if (typeof held === 'function') bytes = limit + 1
    else if (held === null || typeof held !== 'object') bytes += 8
    else if (!seen.has(held)) {
      seen.add(held)
      bytes += 64
      if (held instanceof Map) {
        bytes += held.size * 48
        if (bytes > limit) return
        for (const [key, entry] of held) {
          visit(key)
          visit(entry)
          if (bytes > limit) return
        }
      } else if (held instanceof Set) {
        bytes += held.size * 32
        if (bytes > limit) return
        for (const entry of held) {
          visit(entry)
          if (bytes > limit) return
        }
      } else if (Array.isArray(held)) {
        bytes += held.length * 8
        if (bytes > limit) return
        for (const entry of held) {
          visit(entry)
          if (bytes > limit) return
        }
      } else {
        const row = aPieceRow(held)
        if (row) rows.push(held)
        for (const key in held) {
          if (!Object.hasOwn(held, key)) continue
          bytes += key.length * 2 + 16
          visit(row && key === 'brief' ? '' : (held as Record<string, unknown>)[key])
          if (bytes > limit) return
        }
      }
    }
  }
  visit(value)
  return bytes
}

/**
 * One shared retained-byte budget; an answer left out keeps its canonical fold available. A read
 * walks every conversation in the same order, so a full budget keeps what it holds and leaves the
 * rest uncached: dropping the oldest instead would drop each fold just before the next read needs
 * it. A changed, deleted or reset owner's answer is deleted and frees its place. Over budget, every
 * conversation left out is folded again on every read: at 1.6 times the budget a routine read takes
 * 3.3 s instead of 0.45 s. Measured in the worker, the heap is about 1.1 times this estimate plus
 * 70 MiB while a read folds, so a full budget stays well under the worker's 1,024 MiB old
 * generation.
 */
export function windowFoldCache(
  limit = 640 * 1024 * 1024,
  noteWholeFold?: SnapshotFoldAnswers['noteWholeFold'],
): SnapshotFoldAnswers {
  type Answer = KeptFold<unknown>
  const measured = new WeakMap<Answer, { bytes: number; rows: { brief: string }[] }>()
  let bytes = 0

  class Answers extends Map<string, Answer> {
    private readonly slots = new Map<string, number>()

    override set(owner: string, answer: Answer): this {
      this.delete(owner)
      let size = measured.get(answer)
      if (size === undefined) {
        const rows: { brief: string }[] = []
        size = { bytes: retainedBytes(answer, limit, rows), rows }
        measured.set(answer, size)
      }
      const cost = size.bytes + owner.length * 2 + 128
      if (bytes + cost > limit) return this
      // Only a kept answer gives up its piece rows' brief text.
      for (const row of size.rows.splice(0)) row.brief = ''
      this.slots.set(owner, cost)
      bytes += cost
      return super.set(owner, answer)
    }

    override delete(owner: string): boolean {
      const cost = this.slots.get(owner)
      if (cost !== undefined) {
        bytes -= cost
        this.slots.delete(owner)
      }
      return super.delete(owner)
    }

    override clear(): void {
      for (const owner of this.keys()) this.delete(owner)
    }
  }

  class Folds extends Map<string, Map<string, Answer>> {
    readonly noteWholeFold = noteWholeFold

    override get(name: string): Answers {
      let answers = super.get(name) as Answers | undefined
      if (answers === undefined) {
        answers = new Answers()
        super.set(name, answers)
      }
      return answers
    }

    override clear(): void {
      for (const answers of this.values()) answers.clear()
      super.clear()
    }
  }
  return new Folds()
}
