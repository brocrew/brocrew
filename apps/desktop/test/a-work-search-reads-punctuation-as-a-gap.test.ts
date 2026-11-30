import { expect, it } from 'vitest'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { world } from './profile-past-work-search-fixtures'

/**
 * Work search reads punctuation as a gap between words, in the words searched for and in the
 * titles and briefs searched, as transcript search does. Letters keep matching regardless of case,
 * and a word still matches inside a longer one, so numbers and labels match as before.
 */
it('work search finds titles and briefs whatever punctuation the words or the text carry', () => {
  const w = world()
  w.create('fictional-caller')
  w.create('fictional-giver')
  const owners = {
    'fictional-curly': ['Don’t lose the bluefinch results', 'x'],
    'fictional-card': ['Card 842 greenfinch uninstall', 'x'],
    'fictional-quoted': ['Plain', 'The "redfinch" brief, with a comma'],
    'fictional-slash': ['Files/Library yellowfinch hunt', 'x'],
  } as const
  let at = 1_800_000_000_000
  for (const [owner, [title, brief]] of Object.entries(owners)) {
    w.create(owner)
    const parent = w.store.rootOf('fictional-giver')!
    const number = w.store.numberUnder(parent.piece)
    const given = {
      type: 'work_given' as const,
      piece: `fictional-piece-${owner}`,
      label: `${parent.label}.${String(number)}`,
      parent: parent.piece,
      givenBy: 'fictional-giver',
      title,
      brief,
      definitionOfDone: 'Fictional done',
    }
    w.store.recordGive(
      { ...given, number, owner, folder: null, inputs: [] },
      w.store.nextOrdinal(owner),
      given,
      at++,
    )
  }
  const label = w.store.rootOf('fictional-card')!.label
  const engine = new WorkSearchEngine(w.file, () => 1)
  const found = (words: string, profile?: string) => {
    const got = engine.read('fictional-caller', {
      words,
      ...(profile === undefined ? {} : { profile }),
    })
    if (!got.ok) throw new Error(got.reason)
    return got.page.hits.map((hit) => hit.conversation)
  }
  try {
    for (const profile of [undefined, 'fictional-reader']) {
      expect(found("don't bluefinch", profile)).toEqual(['fictional-curly'])
      expect(found('DON’T bluefinch', profile)).toEqual(['fictional-curly'])
      expect(found('card-842 greenfinch', profile)).toEqual(['fictional-card'])
      expect(found('"redfinch"', profile)).toEqual(['fictional-quoted'])
      expect(found('redfinch, comma', profile)).toEqual(['fictional-quoted'])
      expect(found('files-library YELLOWFINCH', profile)).toEqual(['fictional-slash'])
      // A word still matches inside a longer one: numbers and labels match as before.
      expect(found('84 greenfin', profile)).toEqual(['fictional-card'])
      expect(found(label, profile)).toContain('fictional-card')
      // Punctuation separates words; it does not join them.
      expect(found('card842', profile)).toEqual([])
    }
  } finally {
    engine.close()
  }
})
