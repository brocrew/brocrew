import { describe, expect, it } from 'vitest'
import { ownNotesPage, splitOwnNotes } from '../src/shared/own-note-entries'

/** The page with one note set, as the page kept for older builds is joined. */
function withOwnNote(book: string, title: string, text: string | null, was = title): string {
  const notes = splitOwnNotes(book)
  const next = text === null ? [] : [{ title, text }]
  const at = notes.findIndex((note) => note.title === was)
  if (at === -1) notes.push(...next)
  else notes.splice(at, 1, ...next)
  return ownNotesPage(notes)
}

const page = '## Scope\nKeep the agreed scope.\n\n## Build\nRun the checks.\n\n## Style\nBe brief.'
const kept = [
  { title: 'Scope', text: 'Keep the agreed scope.' },
  { title: 'Build', text: 'Run the checks.' },
  { title: 'Style', text: 'Be brief.' },
]

describe('the page joined from the notes keeps each note its own section', () => {
  it('splits at # and ## headings and leaves smaller headings inside their note', () => {
    expect(splitOwnNotes(page)).toEqual(kept)
    expect(splitOwnNotes('# One\r\n### Detail\r\nText.')).toEqual([
      { title: 'One', text: '### Detail\nText.' },
    ])
    expect(splitOwnNotes('')).toEqual([])
  })

  it('writes one note and keeps every other note, in order', () => {
    const [scope, , style] = kept as [(typeof kept)[0], (typeof kept)[0], (typeof kept)[0]]
    expect(splitOwnNotes(withOwnNote(page, 'Build', 'New text.'))).toEqual([
      scope,
      { title: 'Build', text: 'New text.' },
      style,
    ])
    expect(splitOwnNotes(withOwnNote(page, 'Release', 'Tag it.'))).toEqual([
      ...kept,
      { title: 'Release', text: 'Tag it.' },
    ])
    expect(splitOwnNotes(withOwnNote(page, 'Build', null))).toEqual([scope, style])
    expect(splitOwnNotes(withOwnNote(page, 'Checks', 'Run the checks.', 'Build'))).toEqual([
      scope,
      { title: 'Checks', text: 'Run the checks.' },
      style,
    ])
  })

  it('loses no text with a repeated heading or no heading', () => {
    const repeated = 'Written first.\n\n## Scope\nOne.\n\n## Scope\nTwo.'
    const notes = [
      { title: 'Notes', text: 'Written first.' },
      { title: 'Scope', text: 'One.\n\nTwo.' },
    ]
    expect(splitOwnNotes(repeated)).toEqual(notes)
    expect(splitOwnNotes(withOwnNote(repeated, 'Build', 'Run.'))).toEqual([
      ...notes,
      { title: 'Build', text: 'Run.' },
    ])
    expect(splitOwnNotes('Only prose.\n\nMore prose.')).toEqual([
      { title: 'Notes', text: 'Only prose.\n\nMore prose.' },
    ])
  })

  it.each(['```', '~~~'])('does not split at a heading inside a %s block', (fence) => {
    const text = `${fence}\n## not a note\n${fence}`
    expect(splitOwnNotes(withOwnNote(page, 'Build', text))).toEqual([
      kept[0],
      { title: 'Build', text },
      kept[2],
    ])
  })

  it('keeps the next note when a code block is left open in a list item or a quote', () => {
    for (const open of ['- item\n  ```\n  code', '> ```\n> code']) {
      const once = withOwnNote(`## A\n${open}`, 'B', 'later')
      expect(splitOwnNotes(once).map((note) => note.title)).toEqual(['A', 'B'])
      expect(withOwnNote(once, 'B', 'later')).toBe(once)
    }
  })

  it('closes an open code block and keeps every note whole when it joins the page', () => {
    const book = '## A\nfirst\n\n## B\nsecond\n\n## C\nthird'
    const withOpen = withOwnNote(book, 'D', '```\nunclosed')
    expect(splitOwnNotes(withOpen).map((note) => note.title)).toEqual(['A', 'B', 'C', 'D'])
    expect(splitOwnNotes(withOwnNote(withOpen, 'A', null)).map((note) => note.title)).toEqual([
      'B',
      'C',
      'D',
    ])
    // A page a person left with an open block: a note added after it is still a note.
    const stray = '## Mine\n```\nstray'
    const added = withOwnNote(stray, 'Agent', '```js\nrun()\n```')
    expect(splitOwnNotes(added)).toEqual([
      { title: 'Mine', text: '```\nstray\n```' },
      { title: 'Agent', text: '```js\nrun()\n```' },
    ])
    expect(splitOwnNotes(withOwnNote(added, 'Agent', '```js\nrun()\n```\nMore.')).length).toBe(2)
  })

  it('turns # and ## lines inside a note into ### so they cannot start another note', () => {
    const joined = withOwnNote('## A\nfirst', 'B', 'Line.\n# Big\n## Medium\n### Small')
    expect(splitOwnNotes(joined)).toEqual([
      { title: 'A', text: 'first' },
      { title: 'B', text: 'Line.\n### Big\n### Medium\n### Small' },
    ])
  })

  it('does not close a longer fence with a shorter one', () => {
    const text = '````\n```\n## inside\n```\n````'
    expect(splitOwnNotes(withOwnNote('## A\nfirst', 'B', text)).map((note) => note.title)).toEqual([
      'A',
      'B',
    ])
  })
})
