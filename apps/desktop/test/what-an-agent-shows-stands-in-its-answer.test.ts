import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { DocumentShownEvent } from '../src/shared/person-documents'
import type { AssistantItem } from '../src/renderer/src/lib/transcript'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { visibleItems } from '../src/renderer/src/lib/transcript-mode'
import { shownSays } from '../src/renderer/src/lib/shown-files'

/** What an agent shows stands under the newest words of the answer it showed it in, once per file. */

const shows = (document: string, over: Partial<DocumentShownEvent> = {}): DocumentShownEvent => ({
  type: 'document_shown',
  document,
  title: `Title of ${document}`,
  name: `${document}.md`,
  path: `/fictional/${document}.md`,
  form: 'markdown',
  opens: 'preview',
  server: null,
  isNew: false,
  ...over,
})
const asks: TranscriptEvent = { type: 'user_turn', text: 'Make the menu.' }
const says = (text: string): TranscriptEvent => ({ type: 'assistant_message', text })
const streams = (text: string): TranscriptEvent => ({ type: 'assistant_delta', text })
const calls = (id: string): TranscriptEvent => ({
  type: 'tool_call',
  id,
  name: 'show',
  summary: '{}',
})
const ends: TranscriptEvent = { type: 'turn', state: 'completed' }

/** The agent's messages in order, each with the documents under it and when it came. */
function drawn(...events: TranscriptEvent[]) {
  const state = createTranscript()
  events.forEach((event, at) => applyEvent(state, event, 1_000 + at, at + 1))
  const words = visibleItems(state.items).filter(
    (one): one is AssistantItem & { at?: number; ordinal?: number } => one.kind === 'assistant',
  )
  return {
    state,
    words,
    lines: words.map((one) => [one.text, (one.shown ?? []).map((file) => file.document)]),
  }
}

describe('what an agent shows stands in its answer', () => {
  it('shown before the words, it stands under them, and the words keep their own time', () => {
    const { lines, words } = drawn(
      asks,
      calls('c1'),
      shows('menu'),
      says('The menu is ready.'),
      ends,
    )
    expect(lines).toEqual([['The menu is ready.', ['menu']]])
    expect(words[0]!.at).toBe(1_003)
    expect(words[0]!.ordinal).toBe(4)
  })

  it('is on screen at once, under the words there are or alone, and moves on with the newest', () => {
    const start = [asks, says('I start with the menu.'), calls('c1'), shows('menu')]
    expect(drawn(...start).lines).toEqual([['I start with the menu.', ['menu']]])
    expect(drawn(asks, calls('c1'), shows('menu')).lines).toEqual([['', ['menu']]])
    expect(drawn(...start, calls('c2'), shows('photo'), streams('Both are')).lines).toEqual([
      ['I start with the menu.', []],
      ['Both are', ['menu', 'photo']],
    ])
  })

  it('stays under streamed words once they are confirmed, also when a call came between', () => {
    expect(
      drawn(asks, streams('The menu'), shows('menu'), says('The menu is ready.')).lines,
    ).toEqual([['The menu is ready.', ['menu']]])
    expect(
      drawn(asks, streams('The menu'), calls('c1'), shows('menu'), says('The menu is ready.'))
        .lines,
    ).toEqual([['The menu is ready.', ['menu']]])
  })

  it('is one line per file: the last note and title, New if it was new in this answer', () => {
    const { words } = drawn(
      asks,
      shows('menu', { isNew: true, about: 'Prices' }),
      shows('photo'),
      shows('menu', { title: 'Weekend menu', words: 'Until 3 pm' }),
      says('Done.'),
    )
    expect(words[0]!.shown!.map((file) => [file.document, file.title])).toEqual([
      ['menu', 'Weekend menu'],
      ['photo', 'Title of photo'],
    ])
    expect(words[0]!.shown!.map(shownSays)).toEqual([{ mark: 'New', words: 'Prices' }, null])
  })

  it('belongs to its own answer: a later one keeps its own, and the old line stays as it was', () => {
    const { words, lines } = drawn(
      asks,
      shows('menu', { isNew: true }),
      says('Here it is.'),
      ends,
      asks,
      says('I change the hours.'),
      shows('menu', { words: 'Until 3 pm' }),
      says('Changed.'),
      ends,
    )
    expect(lines).toEqual([
      ['Here it is.', ['menu']],
      ['I change the hours.', []],
      ['Changed.', ['menu']],
    ])
    expect(words.map((one) => one.shown?.map(shownSays) ?? null)).toEqual([
      [{ mark: 'New', words: undefined }],
      null,
      [{ mark: 'Updated', words: 'Until 3 pm' }],
    ])
  })

  it('a page written down for the browser has its preview now, and a web address has not', () => {
    const { words } = drawn(
      asks,
      shows('page', { form: 'page', opens: 'browser' }),
      shows('site', { document: null, form: 'address', opens: 'browser' }),
      says('Both.'),
    )
    expect(words[0]!.shown?.map((file) => file.opens)).toEqual(['preview', 'browser'])
  })

  it('a turn that begins by itself after another one has an answer of its own', () => {
    expect(
      drawn(asks, shows('menu'), says('Here it is.'), ends, says('One more thing.')).lines,
    ).toEqual([
      ['Here it is.', ['menu']],
      ['One more thing.', []],
    ])
  })
})
