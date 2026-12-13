import { ownNoteSection, splitOwnNotes } from '../../../../shared/own-note-entries'
import type { OwnNoteNow, OwnNotesVersion } from '../../../../shared/own-notes'

/** Who made a version, when and why: everything of a page version but its text. */
export type OwnNotesChange = Omit<OwnNotesVersion, 'text'>

/** One change of one note: `text` null removes it, and `titles` is every note's title after it. */
export interface OwnNoteRow {
  readonly title: string
  readonly text: string | null
  readonly titles: readonly string[]
  readonly change: OwnNotesChange
}

/** The notes after some versions: their order and each one's text. */
export interface OwnNotesState {
  readonly titles: readonly string[]
  readonly texts: ReadonlyMap<string, string>
}

const NO_NOTES: OwnNotesState = { titles: [], texts: new Map() }

/**
 * The rows that turn `before` into the notes of `page`: one for each note added, changed or gone.
 * A page that only moves notes keeps its new order on one row whose text is unchanged.
 */
export function rowsForPage(
  before: OwnNotesState,
  page: string,
  change: OwnNotesChange,
): OwnNoteRow[] {
  const notes = splitOwnNotes(page)
  const titles = notes.map((note) => note.title)
  const kept = new Set(titles)
  const rows: { title: string; text: string | null }[] = [
    ...notes.filter((note) => before.texts.get(note.title) !== note.text),
    ...before.titles.filter((title) => !kept.has(title)).map((title) => ({ title, text: null })),
  ]
  const moved = titles.find((title, at) => before.titles[at] !== title)
  if (rows.length === 0 && moved !== undefined)
    rows.push({ title: moved, text: before.texts.get(moved)! })
  return rows.map((row) => ({ ...row, titles, change }))
}

/** The notes after one version's rows. */
function withRows(before: OwnNotesState, rows: readonly OwnNoteRow[]): OwnNotesState {
  if (rows.length === 0) return before
  const texts = new Map(before.texts)
  for (const row of rows)
    if (row.text === null) texts.delete(row.title)
    else texts.set(row.title, row.text)
  return { titles: rows[0]!.titles, texts }
}

/** Rows, oldest first, one array per version. */
function byVersion(rows: readonly OwnNoteRow[]): OwnNoteRow[][] {
  const versions: OwnNoteRow[][] = []
  for (const row of rows) {
    const last = versions.at(-1)
    if (last?.[0]!.change.version === row.change.version) last.push(row)
    else versions.push([row])
  }
  return versions
}

/** Whole-page versions, oldest first, as the rows that would have written them after `from`. */
export function rowsFromPages(
  pages: readonly OwnNotesVersion[],
  from: OwnNotesState = NO_NOTES,
): OwnNoteRow[] {
  let state = from
  return pages.flatMap(({ text, ...change }) => {
    const rows = rowsForPage(state, text, change)
    state = withRows(state, rows)
    return rows
  })
}

/** The page the notes make, each note one section in order. */
function pageOf(state: OwnNotesState, sections = new Map<string, string>()): string {
  return state.titles
    .map((title, at) => {
      const text = state.texts.get(title)!
      const first = at === 0
      const key = `${String(first)}\n${title}\n${text}`
      let section = sections.get(key)
      if (section === undefined)
        sections.set(key, (section = ownNoteSection({ title, text }, first)))
      return section
    })
    .join('\n\n')
}

/** Every version's whole page, newest first, as readers of the page see it. Rows are oldest first. */
export function pagesFromRows(rows: readonly OwnNoteRow[]): OwnNotesVersion[] {
  const sections = new Map<string, string>()
  let state = NO_NOTES
  return byVersion(rows)
    .map((version) => {
      state = withRows(state, version)
      return { ...version[0]!.change, text: pageOf(state, sections) }
    })
    .reverse()
}

/** The notes after `rows`, oldest first and holding at least each note's newest row. */
export function stateAfter(rows: readonly OwnNoteRow[]): OwnNotesState {
  const texts = new Map<string, string | null>()
  for (const row of rows) texts.set(row.title, row.text)
  const titles = rows.at(-1)?.titles ?? []
  return { titles, texts: new Map(titles.map((title) => [title, texts.get(title) as string])) }
}

/**
 * Where the notes stand after `rows` (oldest first, at least each note's newest row): the page,
 * then every note's newest state, current ones in page order and removed ones newest first.
 */
export function notesNow(rows: readonly OwnNoteRow[]): { page: string; notes: OwnNoteNow[] } {
  const newest = new Map<string, OwnNoteRow>()
  for (const row of rows) newest.set(row.title, row)
  const state = stateAfter(rows)
  const { titles } = state
  const now = (row: OwnNoteRow): OwnNoteNow => ({
    title: row.title,
    text: row.text,
    version: row.change.version,
    writtenAt: row.change.writtenAt,
  })
  const shown = new Set(titles)
  return {
    page: pageOf(state),
    notes: [
      ...titles.map((title) => now(newest.get(title)!)),
      ...[...newest.values()]
        .filter((row) => !shown.has(row.title))
        .sort((a, b) => b.change.version - a.change.version)
        .map(now),
    ],
  }
}
