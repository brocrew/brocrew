import {
  SAVED_METHODS_MOST_TITLE_CHARACTERS,
  SAVED_METHODS_MOST_WHEN_CHARACTERS,
  type SavedMethodLeftOutReason,
} from '../shared/saved-methods'

/** The index's file in a profile's saved-methods folder. */
export const SAVED_METHODS_INDEX = 'index.md'

const FILE_NAME = /[a-z0-9][a-z0-9-]*\.md/
const LINE = new RegExp(
  String.raw`^- (.+?) \| (.+?) \| verified (\d{4}-\d{2}-\d{2}) \| (${FILE_NAME.source})$`,
)
const FILE_AT_END = new RegExp(String.raw`\|\s*(${FILE_NAME.source})$`)
/** Characters a title or its use may not hold: markup, links, and control or format characters. */
const NOT_IN_A_FIELD = /[`<>[\]|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/** A real date written as `YYYY-MM-DD`. */
function aRealDate(text: string): boolean {
  const [year, month, day] = text.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** A title or its use: trimmed and free of markup, links and control characters. */
function aField(text: string): boolean {
  return text.length > 0 && text === text.trim() && !NOT_IN_A_FIELD.test(text)
}

interface SavedMethodLine {
  readonly title: string
  readonly when: string
  readonly verified: string
  readonly file: string
}

/** The same metadata parser serves launch composition and the complete book inventory. */
export function readSavedMethodLine(
  raw: string,
): SavedMethodLine | { readonly reason: SavedMethodLeftOutReason; readonly file?: string } {
  const line = raw.trimEnd()
  const found = LINE.exec(line)
  if (found === null) {
    const file = FILE_AT_END.exec(line)?.[1]
    return { reason: 'invalid-line', file }
  }
  const [title, when, verified, file] = found.slice(1)
  if (title === undefined || when === undefined || verified === undefined || file === undefined)
    return { reason: 'invalid-line' }
  if (!aField(title) || !aField(when) || !aRealDate(verified))
    return { reason: 'invalid-line', file }
  if (title.length > SAVED_METHODS_MOST_TITLE_CHARACTERS) return { reason: 'long-title', file }
  if (when.length > SAVED_METHODS_MOST_WHEN_CHARACTERS) return { reason: 'long-when', file }
  return { title, when, verified, file }
}

export function parseSavedMethodLine(raw: string): SavedMethodLine | null {
  const parsed = readSavedMethodLine(raw)
  return 'reason' in parsed ? null : parsed
}
