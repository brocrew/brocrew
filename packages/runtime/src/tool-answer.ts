/**
 * What a tool answered, held by the live adapter and read on demand, so a large payload
 * does not ride on the tool_result event (its summary is cut at TOOL_SUMMARY_MAX).
 * Keeps the start of each part, unlike command tails, and counts what was cut.
 * Not durable: a conversation reopened from the ledger has nothing held; read returns null.
 */

/**
 * Kept below the size of large MCP results on purpose: answers are held in memory, so a
 * longer part is cut and the rest counted.
 */
export const MAX_TOOL_ANSWER_PART = 16_000

export const MAX_TOOL_ANSWER_PARTS = 8

/**
 * Evicts least-recently written, not read, so opening an old row cannot evict the answer
 * that just landed.
 */
export const MAX_TOOL_ANSWERS = 24

export interface ToolAnswerPart {
  /** At most MAX_TOOL_ANSWER_PART code points from the start of the part. */
  readonly text: string
  /**
   * Code points cut from the end. A count rather than an ellipsis, so a cut cannot be
   * mistaken for text the tool wrote.
   */
  readonly dropped: number
}

export interface ToolAnswer {
  readonly parts: readonly ToolAnswerPart[]
  /** Parts past MAX_TOOL_ANSWER_PARTS that were not kept. */
  readonly partsDropped: number
}

export class ToolAnswers {
  private readonly answers = new Map<string, ToolAnswer>()

  /**
   * Replaces any earlier answer for the id. Sliced by code point so a cut cannot split a
   * surrogate pair. An empty id is ignored.
   */
  write(id: string, parts: readonly string[]): void {
    if (id === '') return
    // Re-inserted rather than mutated in place, so the key moves to the back of the eviction order.
    this.answers.delete(id)
    const kept = parts.slice(0, MAX_TOOL_ANSWER_PARTS).map((text) => {
      const points = [...text]
      const over = Math.max(0, points.length - MAX_TOOL_ANSWER_PART)
      return {
        text: over === 0 ? text : points.slice(0, MAX_TOOL_ANSWER_PART).join(''),
        dropped: over,
      }
    })
    this.answers.set(id, {
      parts: kept,
      partsDropped: Math.max(0, parts.length - kept.length),
    })
    this.evict()
  }

  read(id: string): ToolAnswer | null {
    return this.answers.get(id) ?? null
  }

  private evict(): void {
    while (this.answers.size > MAX_TOOL_ANSWERS) {
      const oldest = this.answers.keys().next()
      if (oldest.done === true) return
      this.answers.delete(oldest.value)
    }
  }
}
