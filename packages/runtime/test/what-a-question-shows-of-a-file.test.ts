import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  asAddedLines,
  asReplacedLines,
  changedLinesOnly,
  MAX_ASKED_LINES_BYTES,
  withinTheLimit,
} from '../src/asked-file-changes'
import { askedEditOf } from '../src/claude/asked-edit'
import { withPlacesLookedAt } from '../src/codex/patch-places'
import { PatchTargets } from '../src/codex/patch-targets'
import { runtimeEventSchema } from '../src/events'
import { eachAddedOrReplaced } from '../src/whether-a-file-is-there'
import { firstOfType, has, init, startFake, toolOpts } from './fake-claude-query'

/**
 * A question about a file carries the lines the agent wants to change and nothing else of the file,
 * and says whether a file is new only where that was seen.
 */

let folder = ''
const there = () => join(folder, 'there.md')
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'asked-file-'))
  await writeFile(there(), 'API_KEY=made-up-and-never-shown\nold\n')
})
afterAll(() => rm(folder, { recursive: true, force: true }))

describe('the lines', () => {
  it('a file written whole is its text, line by line', () => {
    expect(asAddedLines('one\n\ntwo\n')).toBe('+one\n+\n+two')
    expect(asAddedLines('no break at its end')).toBe('+no break at its end')
    expect(asAddedLines('two breaks\n\n')).toBe('+two breaks\n+')
    expect(asAddedLines('')).toBe('')
  })

  it('a text in place of another keeps the lines both share, as the agent sent them', () => {
    expect(asReplacedLines('# Hours\nnine\nend', '# Hours\neight\nten\nend')).toBe(
      ' # Hours\n-nine\n+eight\n+ten\n end',
    )
    expect(asReplacedLines('a\na', 'a')).toBe(' a\n-a')
    expect(asReplacedLines('gone', '')).toBe('-gone')
    expect(asReplacedLines('gone\n', '')).toBe('-gone\n ')
    expect(asReplacedLines('same', 'same\n')).toBe(' same\n+')
  })

  it('a unified diff loses the unchanged lines beside its changes, and keeps its numbers', () => {
    const diff = [
      '@@ -1,6 +1,6 @@',
      ' API_KEY=made-up-and-never-shown',
      '-old',
      '+new',
      ' between',
      ' more',
      '+added',
      ' last',
      '-gone',
      '@@ -20 +20 @@',
      '--- not a header',
      '+++ nor this',
      '\\ No newline at end of file',
      '',
      '',
      'Moved to: /w/to.txt',
    ].join('\n')
    expect(changedLinesOnly(diff)).toBe(
      [
        '@@ -2,1 +2,1 @@',
        '-old',
        '+new',
        '@@ -5,0 +5,1 @@',
        '+added',
        '@@ -6,1 +7,0 @@',
        '-gone',
        '@@ -20,1 +20,1 @@',
        '--- not a header',
        '+++ nor this',
      ].join('\n'),
    )
    expect(changedLinesOnly('not a diff')).toBe('')
  })

  it('all files together stay within the limit, and what is left out is counted', () => {
    const [first, second, third] = withinTheLimit([
      { path: 'a', status: 'added', lines: `+${'é'.repeat(MAX_ASKED_LINES_BYTES / 2)}` },
      { path: 'b', status: 'added', lines: '+more' },
      { path: 'c', status: 'added', lines: '' },
    ])
    // The last é goes through the limit, so it is left out whole.
    expect(first!.lines).toHaveLength(MAX_ASKED_LINES_BYTES / 2)
    expect(first!.linesOmitted).toBe(1)
    expect(second!.lines!.length + second!.linesOmitted!).toBe('+more'.length)
    expect(third).toEqual({ path: 'c', status: 'added', lines: '' })
  })
})

describe('whether the file is there', () => {
  const addedOrReplaced = async (
    ...[path, look]: [string, Parameters<typeof eachAddedOrReplaced>[1]?]
  ) => (await eachAddedOrReplaced([path], look))[0]

  it('is said only where it was seen', async () => {
    expect(await addedOrReplaced(there())).toBe('replaced')
    expect(await addedOrReplaced(join(folder, 'new.md'))).toBe('added')
    expect(await addedOrReplaced(folder), 'a folder').toBe('touched')
    expect(await addedOrReplaced(join(folder, 'away', 'new.md')), 'no folder').toBe('touched')
    const refused = () => Promise.reject(Object.assign(new Error('no'), { code: 'EACCES' }))
    expect(await addedOrReplaced(there(), refused)).toBe('touched')
  })

  it('a drive that does not answer holds the question back for a second at most', async () => {
    vi.useFakeTimers()
    try {
      const looked = addedOrReplaced('/server/file', () => new Promise(() => {}))
      await vi.advanceTimersByTimeAsync(1000)
      expect(await looked).toBe('touched')
    } finally {
      vi.useRealTimers()
    }
  })

  it('several files on such a drive are looked at one by one, a second for all', async () => {
    vi.useFakeTimers()
    try {
      const looks: string[] = []
      let answer = (): void => {}
      const look = (path: string) => {
        looks.push(path)
        return path === '/w/here'
          ? Promise.resolve({ isFile: () => true })
          : new Promise<{ isFile(): boolean }>(
              (resolve) => (answer = () => resolve({ isFile: () => true })),
            )
      }
      const looked = eachAddedOrReplaced(['/w/here', '/away/1', '/away/2', '/away/3'], look)
      await vi.advanceTimersByTimeAsync(1000)
      expect(await looked).toEqual(['replaced', 'touched', 'touched', 'touched'])
      expect(looks).toEqual(['/w/here', '/away/1'])
      // Answered after all, it starts no other look.
      answer()
      await vi.advanceTimersByTimeAsync(5000)
      expect(looks).toHaveLength(2)
      expect(await looked).toEqual(['replaced', 'touched', 'touched', 'touched'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Claude', () => {
  it('a file written whole, an edit, and a call that isn’t either', async () => {
    const write = (file_path: string, content: unknown) =>
      askedEditOf('Write', { file_path, content }, folder)
    expect(await write(there(), 'new\n')).toEqual([
      { path: there(), status: 'replaced', lines: '+new' },
    ])
    expect(await write('new.md', '')).toEqual([{ path: 'new.md', status: 'added', lines: '' }])
    expect(await write(there(), undefined)).toBeUndefined()
    const edit = (more: Record<string, unknown>) =>
      askedEditOf('Edit', { file_path: there(), new_string: 'new', ...more }, folder)
    expect(await edit({ old_string: 'old', replace_all: true })).toEqual([
      { path: there(), status: 'modified', lines: '-old\n+new', everywhere: true },
    ])
    expect(await edit({ old_string: '' })).toEqual([
      { path: there(), status: 'replaced', lines: '+new' },
    ])
    expect(await askedEditOf('NotebookEdit', { notebook_path: 'a' }, folder)).toBeUndefined()
  })

  it('its question carries them, and nothing the file held', async () => {
    const { fq, events, canUse, handle, consumer } = await startFake()
    fq.emit(init('sess_1', folder))
    await vi.waitFor(has(events, (e) => e.type === 'session'))
    await handle.send('write it')
    const answer = canUse('Write', { file_path: there(), content: 'new' }, toolOpts('tu_1'))
    await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
    const asked = firstOfType(events, 'permission_request')
    expect(asked.fileChanges).toEqual([{ path: there(), status: 'replaced', lines: '+new' }])
    expect(asked.detail).toBe(there())
    expect(runtimeEventSchema.parse(asked)).toEqual(asked)
    expect(JSON.stringify(asked)).not.toContain('never-shown')
    await handle.respondPermission('tu_1', { outcome: 'allow' })
    expect(await answer).toEqual({ behavior: 'allow' })
    fq.end()
    await handle.close()
    await consumer
  })
})

it('Codex: an added file may take another’s place, and a deleted one’s text is not kept', async () => {
  const targets = new PatchTargets()
  const ids = { threadId: 't', turnId: 'u' }
  targets.note('item/started', {
    ...ids,
    item: {
      type: 'fileChange',
      id: 'i',
      changes: [
        { path: there(), kind: { type: 'add' }, diff: 'new\n' },
        { path: 'new.md', kind: { type: 'add' }, diff: 'x' },
        { path: '/w/gone', kind: { type: 'delete' }, diff: 'API_KEY=made-up-and-never-shown' },
        {
          path: '/w/from',
          kind: { type: 'update', move_path: '/w/to' },
          diff: '@@ -1,2 +1,2 @@\n API_KEY=made-up-and-never-shown\n-a\n+b\n\nMoved to: /w/to',
        },
      ],
    },
  })
  expect(await withPlacesLookedAt(targets.for({ ...ids, itemId: 'i' }), folder)).toEqual([
    { path: there(), status: 'replaced', lines: '+new' },
    { path: 'new.md', status: 'added', lines: '+x' },
    { path: '/w/gone', status: 'deleted' },
    { path: '/w/to', status: 'renamed', oldPath: '/w/from', lines: '@@ -2,1 +2,1 @@\n-a\n+b' },
  ])
})

it('Codex: a rename says when another file stands there, and not for a new spelling', async () => {
  const renamed = (path: string, oldPath: string) => ({ path, oldPath, status: 'renamed' as const })
  const onto = renamed(there(), '/w/from')
  const free = renamed(join(folder, 'free.md'), '/w/from')
  const spelled = renamed(there(), there().toUpperCase())
  expect(await withPlacesLookedAt([onto, free, spelled], folder)).toEqual([
    { ...onto, takesItsPlace: true },
    free,
    spelled,
  ])
})
