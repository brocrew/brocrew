import { PROVIDER_DESCRIPTORS } from './providers'

/**
 * Where a line names its window after the phrase, first one first: `(seven_day)` / `(weekly)`
 * immediately after it, then each provider's own forms.
 */
const WINDOW_WORDS: readonly RegExp[] = [
  /^\s*\(([^)]+)\)/,
  ...[...new Set(PROVIDER_DESCRIPTORS.flatMap((one) => one.limitLines.windowPatterns))].map(
    (source) => new RegExp(source),
  ),
]

/** Keep the fold key used by recorded notices, including older window spellings. */
export function limitWindowFromNotice(after: string): string {
  return WINDOW_WORDS.map((one) => one.exec(after)?.[1])
    .filter((one) => one !== undefined)
    .join(' ')
}

/** Read the first percentage stated in a limit notice. */
export function usedFigureFromNotice(words: string): number | null {
  const used = /(\d+(?:\.\d+)?)% (?:of .+? )?used\b/.exec(words)?.[1]
  return used === undefined ? null : Number(used)
}
