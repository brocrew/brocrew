import MarkdownIt from 'markdown-it'
import type { OwnNotesVersion } from './own-notes'

/**
 * The notes page is one versioned text. A note is one of its `# ` or `## ` sections, so each note's
 * date and history are read from the page's versions.
 */
export interface OwnNote {
  readonly title: string
  readonly text: string
}

/** One note, with the version that last changed it. */
export interface DatedOwnNote extends OwnNote {
  readonly version: OwnNotesVersion
}

/** What one version did to one note; `null` is a note that did not exist. */
export interface OwnNoteChange {
  readonly version: OwnNotesVersion
  readonly title: string
  readonly before: string | null
  readonly after: string | null
}

/** The title of text written above the first heading. */
const UNTITLED = 'Notes'
const markdown = new MarkdownIt()

/** The `#` and `##` headings at the top level of a text, with the lines each one covers. */
function headings(text: string): { title: string; from: number; to: number }[] {
  const tokens = markdown.parse(text, {})
  return tokens.flatMap((token, at) =>
    token.type === 'heading_open' &&
    token.level === 0 &&
    (token.tag === 'h1' || token.tag === 'h2') &&
    token.map !== null
      ? [{ title: tokens[at + 1]!.content.trim(), from: token.map[0], to: token.map[1] }]
      : [],
  )
}

export function splitOwnNotes(book: string): OwnNote[] {
  const lines = book.split(/\r\n|\r|\n/)
  const notes = new Map<string, string[]>()
  const keep = (title: string, from: number, to: number) => {
    const text = lines
      .slice(from, to)
      .join('\n')
      .replace(/^\s*\n/, '')
      .trimEnd()
    notes.set(title, [...(notes.get(title) ?? []), text])
  }
  const marks = headings(book)
  if (lines.slice(0, marks[0]?.from ?? lines.length).some((line) => line.trim() !== ''))
    keep(UNTITLED, 0, marks[0]?.from ?? lines.length)
  marks.forEach((mark, at) => keep(mark.title, mark.to, marks[at + 1]?.from ?? lines.length))
  return [...notes].map(([title, texts]) => ({
    title,
    text: texts.filter((text) => text !== '').join('\n\n'),
  }))
}

/**
 * A note's text kept inside its note: a `#` or `##` heading becomes `###`, and a code block left
 * open is closed, so it cannot cut the page into other notes or swallow the ones after it.
 */
function contained(text: string): string {
  const lines = text.split(/\r\n|\r|\n/)
  for (const mark of headings(text).reverse())
    lines.splice(mark.from, mark.to - mark.from, `### ${mark.title}`)
  const rest = lines.join('\n')
  const closers = markdown
    .parse(rest, {})
    .filter((token) => token.type === 'fence' && token.level === 0 && token.map !== null)
    .filter((token) => {
      const last = lines[token.map![1] - 1] ?? ''
      return (
        token.map![1] - token.map![0] < 2 ||
        !new RegExp(`^ {0,3}\\${token.markup[0]}{${token.markup.length},}[ \\t]*$`).test(last)
      )
    })
    .map((token) => token.markup)
  return [rest, ...closers].join('\n')
}

/** One note as its own section of the page; untitled text stays untitled at the top. */
export const ownNoteSection = (note: OwnNote, first = false): string =>
  first && note.title === UNTITLED && note.text !== ''
    ? contained(note.text)
    : note.text === ''
      ? `## ${note.title}`
      : `## ${note.title}\n${contained(note.text)}`

function joinOwnNotes(notes: readonly OwnNote[]): string {
  return notes.map((note) => ownNoteSection(note)).join('\n\n')
}

/** The title used when saving and identifying a note. */
export const ownNoteTitle = (title: string): string => title.trim().replace(/\s+/g, ' ')

/**
 * The page with one note set: replaced in place, added at the end, or removed when `text` is null.
 * `was` names the note being renamed. Callers normalize new titles; stored titles stay literal.
 */
export function withOwnNote(
  book: string,
  title: string,
  text: string | null,
  was: string = title,
): string {
  const notes = splitOwnNotes(book)
  const next = text === null ? [] : [{ title, text: text.trimEnd() }]
  const at = notes.findIndex((note) => note.title === was)
  if (at === -1) notes.push(...next)
  else notes.splice(at, 1, ...next)
  return joinOwnNotes(notes)
}

/** Every change to a single note, newest first. `versions` is newest first, as a reading gives it. */
export function ownNoteChanges(versions: readonly OwnNotesVersion[]): OwnNoteChange[] {
  const books = versions.map((version) => splitOwnNotes(version.text))
  return versions.flatMap((version, index) => {
    const now = new Map(books[index]!.map((note) => [note.title, note.text]))
    const then = new Map((books[index + 1] ?? []).map((note) => [note.title, note.text]))
    return [...new Set([...now.keys(), ...then.keys()])]
      .filter((title) => now.get(title) !== then.get(title))
      .map((title) => ({
        version,
        title,
        before: then.get(title) ?? null,
        after: now.get(title) ?? null,
      }))
  })
}

/** The page's notes in their order, each with the version that last changed it. */
export function datedOwnNotes(versions: readonly OwnNotesVersion[]): DatedOwnNote[] {
  const changes = ownNoteChanges(versions)
  return splitOwnNotes(versions[0]?.text ?? '').map((note) => ({
    ...note,
    version: changes.find((change) => change.title === note.title)!.version,
  }))
}
