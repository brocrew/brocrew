import { describe, expect, it } from 'vitest'
import { nextTick, reactive, ref, watch } from 'vue'
import {
  addedBySays,
  filesReadFor,
  fileTitleSays,
  showFilesOn,
  type FilesRead,
} from '../src/renderer/src/lib/files-kept'
import type { KeptFile } from '../src/shared/runtime-ipc'

/**
 * # ⚑ UI-002 · the files kept, as the window groups, sizes and reads them
 *
 * ⚑ `07-where-resources-show` §2 — the rows are D-026's `KeptFile`, read by `RuntimeScreen` in two
 * scopes. This file pins the pure half (`lib/files-kept.ts`) and the source contract of the read
 * that fills `TheCast.treeFiles` and `TheCast.cardFiles`; browser controls also exercise that read.
 */

const file = (resourceId: string, piece: string, keptAt: number): KeptFile => ({
  resourceId,
  title: resourceId,
  name: `${resourceId}.md`,
  form: 'markdown',
  bytes: 10,
  role: 'made',
  keptAt,
  sha256: 'b'.repeat(64),
  addedBy: null,
  piece,
  label: piece.replace('work_', 'W'),
  pieceTitle: null,
})

describe('the files kept, attributed', () => {
  it('⚑ a person is *You*', () => {
    expect(addedBySays({ addedBy: null })).toBe('You')
    expect(addedBySays({ addedBy: { conversation: 'sess_a', name: 'Ada', identity: 'ada' } })).toBe(
      'Ada',
    )
  })
})

describe('a file count in the Graph', () => {
  it('⚑ the count’s press says what it opens, one file or several', () => {
    expect(showFilesOn(1, 'W1.3')).toBe('Show the file kept on W1.3')
    expect(showFilesOn(3, 'W1.3')).toBe('Show the 3 files kept on W1.3')
  })
})

describe('a file’s title, in a row’s words', () => {
  it('🔴 the tooltip names the file only where the title is not its name', () => {
    expect(fileTitleSays({ title: 'Open findings', name: 'open-findings.md' })).toBe(
      'Open findings — open-findings.md',
    )
    expect(fileTitleSays({ title: 'notes.md', name: 'notes.md' })).toBe('notes.md')
  })
})

describe('a scope’s answer, kept by the band’s rule', () => {
  const one = [file('a', 'work_1', 1)]
  it('🔴 an answer is the list, answered', () => {
    expect(filesReadFor('sess_1', one, null)).toEqual({
      conversation: 'sess_1',
      files: one,
      answered: true,
    })
  })
  it('⚠️ a read that did not answer keeps the last list for the SAME conversation, marked', () => {
    const kept = { conversation: 'sess_1', files: one, answered: true }
    expect(filesReadFor('sess_1', null, kept)).toEqual({ ...kept, answered: false })
  })
  it('⛔ …and has nothing to keep for a conversation never answered about', () => {
    const kept = { conversation: 'sess_1', files: one, answered: true }
    expect(filesReadFor('sess_2', null, kept)).toBeNull()
    expect(filesReadFor('sess_2', null, null)).toBeNull()
  })
  it('a read with the same rows hands back the last answer itself, so nothing redraws', () => {
    const kept = filesReadFor('sess_1', [file('a', 'work_1', 1), file('b', 'work_1', 2)], null)
    const again = [file('a', 'work_1', 1), file('b', 'work_1', 2)]
    expect(filesReadFor('sess_1', again, kept)).toBe(kept)
    // Through the reactive proxy the screen's cast holds, too.
    expect(filesReadFor('sess_1', again, reactive(kept!))).toBe(kept)
  })
  it('…and a new answer when anything a row says changed, or the last read did not answer', () => {
    const one = [file('a', 'work_1', 1)]
    const kept = filesReadFor('sess_1', one, null)!
    const retitled = [{ ...file('a', 'work_1', 1), title: 'Release notes' }]
    const renamedGiver = [
      {
        ...file('a', 'work_1', 1),
        addedBy: { conversation: 'sess_9', name: 'Ada', identity: null },
      },
    ]
    for (const files of [retitled, renamedGiver, [...one, file('b', 'work_1', 2)], []]) {
      expect(filesReadFor('sess_1', files, kept)).not.toBe(kept)
      expect(filesReadFor('sess_1', files, kept)?.files).toBe(files)
    }
    expect(filesReadFor('sess_2', one, kept)).toEqual({
      conversation: 'sess_2',
      files: one,
      answered: true,
    })
    const stale = filesReadFor('sess_1', null, kept)
    expect(filesReadFor('sess_1', one, stale)).toEqual({ ...kept, answered: true })
  })
  it('writing an unchanged read into a ref, as the screen writes the cast, wakes nothing that reads it', async () => {
    // The cast's `write` is a plain ref assignment (useWhoCalledWhom); the DOM pin runs the real one.
    const cast = ref<FilesRead | null>(null)
    const rows = (): KeptFile[] => [file('a', 'work_1', 1), file('b', 'work_1', 2)]
    cast.value = filesReadFor('sess_1', rows(), null)
    let woke = 0
    const stop = watch(cast, () => (woke += 1))
    cast.value = filesReadFor('sess_1', rows(), cast.value)
    await nextTick()
    expect(woke).toBe(0)
    cast.value = filesReadFor('sess_1', [...rows(), file('c', 'work_1', 3)], cast.value)
    await nextTick()
    expect(woke).toBe(1)
    stop()
  })
})
