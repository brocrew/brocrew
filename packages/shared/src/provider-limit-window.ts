/** `(seven_day)` / `(weekly)` — the parenthetical immediately after the phrase, when there is one. */
const IN_PARENTHESES = /^\s*\(([^)]+)\)/

/** ` on the GPT-5.3-Codex-Spark limit` — Codex's bucket, when naming it distinguishes something. */
const NAMED_BUCKET = / on the (.+?) limit\b/

/** `95% of a 5-hour window used` — Codex's own duration words for the window it is talking about. */
const WINDOW_USED = /\d+% of (.+?) used/

/** Keep the fold key used by recorded notices, including older window spellings. */
export function limitWindowFromNotice(after: string): string {
  return [
    IN_PARENTHESES.exec(after)?.[1],
    NAMED_BUCKET.exec(after)?.[1],
    WINDOW_USED.exec(after)?.[1],
  ]
    .filter((one) => one !== undefined)
    .join(' ')
}

/** Read the first percentage stated in a limit notice. */
export function usedFigureFromNotice(words: string): number | null {
  const used = /(\d+(?:\.\d+)?)% (?:of .+? )?used\b/.exec(words)?.[1]
  return used === undefined ? null : Number(used)
}
