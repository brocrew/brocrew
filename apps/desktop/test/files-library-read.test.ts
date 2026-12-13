import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handAttachments, pastedImagesRoot } from '../src/main/runtime/pasted-image'
import { FilesLibraryEngine } from '../src/main/db/files-library-engine'
import { filesLibraryRevision } from '../src/main/database/files-library-windows'
import {
  filesLibraryFixture,
  libraryContext,
  workspaceQuery,
} from './helpers/files-library-fixture'
import { filesExample } from './fixtures/files-library-example'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import {
  FILES_LIBRARY_BOUNDS,
  filesLibraryRequest,
  compareLibraryFiles,
  type FilesLibraryQuery,
  type FilesLibraryResult,
} from '../src/shared/files-library'

const owned: ReturnType<typeof filesLibraryFixture>[] = []
const fixture = (now?: () => number) => {
  const result = filesLibraryFixture(now)
  owned.push(result)
  return result
}
afterEach(() => {
  for (const one of owned.splice(0)) one.close()
  vi.useRealTimers()
})
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
function files(result: FilesLibraryResult) {
  expect(result.type, JSON.stringify(result)).toBe('files')
  if (result.type !== 'files') throw new Error('no complete library')
  return result
}

it('keeps the accepted workspace/held-given anchor/actual descendant populations exact', () => {
  const f = fixture()
  f.example()
  const global = files(f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext))
  expect([global.totalFiles, global.totalKeeps]).toEqual([16, 22])
  for (const includeSubtasks of [false, true])
    for (const role of ['all', 'input'] as const) {
      const result = files(
        f.engine.read(
          {
            operation: 'query',
            query: {
              ...workspaceQuery,
              role,
              scope: { type: 'conversationWork', id: 'brobot', includeSubtasks },
            },
          },
          { ...libraryContext, givers: ['brobot'] },
        ),
      )
      expect([result.totalFiles, result.totalKeeps]).toEqual(
        role === 'all'
          ? includeSubtasks
            ? [11, 15]
            : [10, 13]
          : includeSubtasks
            ? [4, 5]
            : [3, 3],
      )
      expect(result.files.some((one) => one.file.name === 'unrelated-layout-handover.md')).toBe(
        false,
      )
      expect(result.files.some((one) => one.file.name === 'release-overview.md')).toBe(false)
    }
  const exact = files(
    f.engine.read(
      {
        operation: 'query',
        query: { ...workspaceQuery, scope: { type: 'task', id: 't16', includeSubtasks: false } },
      },
      libraryContext,
    ),
  )
  expect(exact.files.every((one) => one.file.piece === 't16')).toBe(true)
  const tree = files(
    f.engine.read(
      {
        operation: 'query',
        query: { ...workspaceQuery, scope: { type: 'task', id: 't16', includeSubtasks: true } },
      },
      libraryContext,
    ),
  )
  expect(tree.files.some((one) => one.file.piece === 't163')).toBe(true)
  expect(tree.files.some((one) => one.file.piece === 't160')).toBe(false)
})

// This oracle operates on the fictional source records, without the production selectors,
// token helpers, group accumulator, comparator or SQL.
function oracle(query: FilesLibraryQuery) {
  const tasks = filesExample.tasks
  const scope = query.scope
  const selected = new Set(
    tasks
      .filter(
        (task) =>
          scope.type === 'workspace' ||
          (scope.type === 'task'
            ? task.id === scope.id
            : task.holder === scope.id || task.givenBy === scope.id),
      )
      .map((task) => task.id),
  )
  if (scope.type !== 'workspace' && scope.includeSubtasks) {
    let previous = -1
    while (previous !== selected.size) {
      previous = selected.size
      for (const task of tasks)
        if (task.parent !== null && selected.has(task.parent)) selected.add(task.id)
    }
  }
  const breadcrumbs = (id: string): string => {
    const task = tasks.find((one) => one.id === id)!
    return (
      (task.parent === null ? '' : `${breadcrumbs(task.parent)} / `) +
      `${task.label} · ${task.title}`
    )
  }
  const population = filesExample.keeps
    .filter((keep) => selected.has(keep.task))
    .map((keep) => {
      const file = filesExample.files.find((one) => one.id === keep.file)!
      const task = tasks.find((one) => one.id === keep.task)!
      const adder = filesExample.conversations.find((one) => one.id === keep.by)
      const kind = file.name.endsWith('.png') ? 'images' : 'documents'
      const text = [
        file.name,
        file.title,
        task.label,
        breadcrumbs(task.id),
        adder?.agent ?? 'person',
        adder?.id ?? '',
        keep.role,
        kind,
        kind === 'images'
          ? 'image'
          : file.name.endsWith('.pdf')
            ? 'pdf'
            : file.name.endsWith('.html')
              ? 'page'
              : 'markdown',
      ]
        .join('\n')
        .normalize('NFC')
        .toLowerCase()
      return {
        keep,
        file,
        kind,
        matches: query.query
          .normalize('NFC')
          .toLowerCase()
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .every((token) => text.includes(token)),
      }
    })
    .filter((row) => row.matches)
  const distinct = (rows: typeof population) => new Set(rows.map((row) => row.file.sha256)).size
  const kindBase = population.filter((row) => query.role === 'all' || row.keep.role === query.role)
  const roleBase = population.filter((row) => query.kind === 'all' || row.kind === query.kind)
  const matching = population.filter(
    (row) =>
      (query.role === 'all' || row.keep.role === query.role) &&
      (query.kind === 'all' || row.kind === query.kind),
  )
  return {
    files: distinct(matching),
    keeps: matching.length,
    facets: {
      kinds: {
        all: distinct(kindBase),
        documents: distinct(kindBase.filter((row) => row.kind === 'documents')),
        images: distinct(kindBase.filter((row) => row.kind === 'images')),
      },
      roles: {
        all: distinct(roleBase),
        made: distinct(roleBase.filter((row) => row.keep.role === 'made')),
        input: distinct(roleBase.filter((row) => row.keep.role === 'input')),
      },
    },
  }
}
it('matches an independent oracle for all scope/kind/role combinations and metadata search', () => {
  const f = fixture()
  f.example()
  const scopes: FilesLibraryQuery['scope'][] = [
    { type: 'workspace' },
    ...[true, false].map((includeSubtasks) => ({
      type: 'conversationWork' as const,
      id: 'brobot',
      includeSubtasks,
    })),
    ...[true, false].map((includeSubtasks) => ({
      type: 'task' as const,
      id: 't16',
      includeSubtasks,
    })),
  ]
  for (const scope of scopes)
    for (const kind of ['all', 'documents', 'images'] as const)
      for (const role of ['all', 'input', 'made'] as const)
        for (const query of ['', 'Windows', 'W19.16 input', 'person', 'BroBot']) {
          const request = { ...workspaceQuery, scope, query, kind, role }
          const expected = oracle(request)
          const result = files(
            f.engine.read(
              { operation: 'query', query: request },
              { ...libraryContext, givers: scope.type === 'conversationWork' ? ['brobot'] : [] },
            ),
          )
          expect([result.totalFiles, result.totalKeeps, result.facets]).toEqual([
            expected.files,
            expected.keeps,
            expected.facets,
          ])
        }
})

it('retains all aliases in snapshot provenance, with outside-view keeps explicitly distinguished', () => {
  const f = fixture()
  f.example()
  const result = files(
    f.engine.read(
      {
        operation: 'query',
        query: {
          ...workspaceQuery,
          scope: { type: 'conversationWork', id: 'brobot', includeSubtasks: true },
        },
      },
      { ...libraryContext, givers: ['brobot'] },
    ),
  )
  const hash = filesExample.files.find((one) => one.id === 'f1')!.sha256
  const group = result.files.find((one) => one.file.sha256 === hash)!
  expect(group.matchingKeeps).toBe(2)
  const provenance = f.engine.read(
    { operation: 'provenance', snapshot: result.snapshot, sha256: hash, size: 1 },
    libraryContext,
  )
  if (provenance.type !== 'provenance') throw new Error(JSON.stringify(provenance))
  expect([provenance.total, provenance.matching, provenance.keeps[0]!.matching]).toEqual([
    3,
    2,
    false,
  ])
  expect(provenance.next).not.toBeNull()
  expect(
    f.engine.read(
      { operation: 'provenance', snapshot: result.snapshot, sha256: sha('foreign') },
      libraryContext,
    ),
  ).toMatchObject({ type: 'unavailable', cause: 'invalid-cursor' })
})

it('filters keeps before grouping and chooses the latest matching keep with an exact ID tie break', () => {
  const f = fixture()
  f.owner('a')
  const root = f.store.rootOf('a')!.piece
  f.keep('a', root, sha('same'), { name: 'old alias.md', title: 'Only %_"\\ Été', at: 1 })
  f.keep('b', root, sha('same'), { name: 'new.md', title: 'newer', role: 'input', at: 2 })
  f.keep('c', root, sha('same'), { name: 'tie.md', title: 'newer', at: 2 })
  f.keep('d', root, sha('different'), { name: 'tie.md', title: 'newer', at: 2 })
  for (const query of ['old alias', '%_', '"\\', 'ÉTÉ']) {
    const result = files(
      f.engine.read({ operation: 'query', query: { ...workspaceQuery, query } }, libraryContext),
    )
    expect(result.files.map((one) => one.file.resourceId)).toEqual(['a'])
  }
  expect(
    files(
      f.engine.read(
        { operation: 'query', query: { ...workspaceQuery, query: 'old newer' } },
        libraryContext,
      ),
    ).totalFiles,
  ).toBe(0)
  const result = files(f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext))
  expect(result.totalFiles).toBe(2)
  expect(result.files.find((one) => one.file.sha256 === sha('same'))!.file.resourceId).toBe('c')
})

it('has deterministic name and time comparison policies', () => {
  const base = { name: 'a.md', title: 'Z', keptAt: 1, sha256: 'a'.repeat(64) }
  expect(compareLibraryFiles(base, { ...base, name: 'b.md', title: 'A' }, 'name')).toBeLessThan(0)
  expect(compareLibraryFiles(base, { ...base, keptAt: 2 }, 'newest')).toBeGreaterThan(0)
  expect(compareLibraryFiles(base, { ...base, keptAt: 2 }, 'oldest')).toBeLessThan(0)
  for (const sort of ['name', 'newest', 'oldest'] as const)
    expect(compareLibraryFiles(base, { ...base, sha256: 'b'.repeat(64) }, sort)).toBeLessThan(0)
  const sorted = ['é.md', 'e.md', 'E.md', '😀.md', '\ue000.md']
    .map((name) => ({ ...base, name }))
    .sort((a, b) => compareLibraryFiles(a, b, 'name'))
    .map((row) => row.name)
  expect(sorted).toEqual(['😀.md', 'e.md', 'E.md', 'é.md', '\ue000.md'])
})

it('finishes the established SQLite snapshot across an external commit and sees it on a new read', () => {
  const f = fixture()
  f.owner('a')
  const root = f.store.rootOf('a')!.piece
  f.keep('before', root, sha('before'))
  let committed = false
  // The engine establishes its snapshot with the schema SELECT before the first traced query.
  const engine = new FilesLibraryEngine(f.file, Date.now, () => {
    if (committed) return
    committed = true
    f.keep('after', root, sha('after'))
  })
  try {
    const first = files(engine.read({ operation: 'query', query: workspaceQuery }, libraryContext))
    expect(committed).toBe(true)
    expect([first.totalFiles, first.totalKeeps]).toEqual([1, 1])
    expect(first.files.map((one) => one.file.sha256)).toEqual([sha('before')])
    const next = files(engine.read({ operation: 'query', query: workspaceQuery }, libraryContext))
    expect([next.totalFiles, next.totalKeeps]).toEqual([2, 2])
    expect(new Set(next.files.map((one) => one.file.sha256))).toEqual(
      new Set([sha('before'), sha('after')]),
    )
  } finally {
    engine.close()
  }
})

it('pages unique groups across interleaved keeps and preserves an immutable population after writes', () => {
  const f = fixture()
  f.owner('a')
  const root = f.store.rootOf('a')!.piece
  for (let i = 0; i < 250; i++) f.keep(`keep-${i}`, root, sha(String(i % 125)), { at: i })
  // The app's own revision over this database (card 349), so only the write below makes it stale.
  const revision = filesLibraryRevision(f.db, () => true)
  const now = () => ({ ...libraryContext, hostRevision: revision()! })
  const first = files(f.engine.read({ operation: 'query', query: workspaceQuery, size: 17 }, now()))
  expect([first.totalFiles, first.totalKeeps, first.complete]).toEqual([17, 34, false])
  f.keep('later', root, sha('later'), { at: 999 })
  let page = first
  const seen = first.files.map((one) => one.file.sha256)
  while (page.next !== null) {
    page = files(f.engine.read({ operation: 'page', cursor: page.next, size: 17 }, now()))
    expect(page.stale).toBe(true)
    expect(page.totalFiles).toBeLessThanOrEqual(125)
    seen.push(...page.files.map((one) => one.file.sha256))
  }
  expect(new Set(seen).size).toBe(125)
  expect(seen).toHaveLength(125)
  expect(seen).toEqual(Array.from({ length: 125 }, (_, i) => sha(String(124 - i))))
  expect(
    files(f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext)).complete,
  ).toBe(false)
  expect(f.engine.read({ operation: 'page', cursor: first.next! }, libraryContext)).toMatchObject({
    cause: 'invalid-cursor',
  })
})

it('rejects foreign/invalid/expired cursors and distinguishes missing from valid empty work', () => {
  let now = 1
  const f = fixture(() => now)
  f.example()
  const first = files(
    f.engine.read({ operation: 'query', query: workspaceQuery, size: 1 }, libraryContext),
  )
  expect(
    f.engine.read(
      { operation: 'page', cursor: first.next! },
      { ...libraryContext, workspace: 'other' },
    ),
  ).toMatchObject({ cause: 'invalid-cursor' })
  expect(f.engine.read({ operation: 'page', cursor: 'oops' }, libraryContext)).toMatchObject({
    cause: 'invalid-cursor',
  })
  now += 60_000
  expect(f.engine.read({ operation: 'page', cursor: first.next! }, libraryContext)).toMatchObject({
    cause: 'cursor-expired',
  })
  for (const type of ['task', 'conversationWork'] as const) {
    expect(
      f.engine.read(
        {
          operation: 'query',
          query: { ...workspaceQuery, scope: { type, id: 'missing', includeSubtasks: false } },
        },
        libraryContext,
      ),
    ).toMatchObject({ cause: type === 'task' ? 'missing-task' : 'missing-conversation' })
  }
  expect(
    files(
      f.engine.read(
        {
          operation: 'query',
          query: { ...workspaceQuery, scope: { type: 'task', id: 't21', includeSubtasks: false } },
        },
        libraryContext,
      ),
    ).totalFiles,
  ).toBe(0)
})

it('reads current task titles, empty roots, ended work and actual breadcrumbs independently of files', () => {
  const f = fixture()
  f.example()
  f.store.append(
    'jae',
    0,
    { type: 'work_retitled', piece: 't16', title: 'Current retitle', by: 'jae' },
    1,
  )
  f.store.append('jae', 1, { type: 'work_closed', piece: 't16', by: 'jae' }, 2)
  const root = f.engine.read({ operation: 'tasks', query: '', parent: null }, libraryContext)
  expect(root.type).toBe('tasks')
  if (root.type !== 'tasks') return
  expect(root.tasks.map((one) => one.id)).toContain('t21')
  const result = f.engine.read(
    { operation: 'tasks', query: 'Current retitle', parent: null },
    libraryContext,
  )
  if (result.type !== 'tasks') throw new Error(JSON.stringify(result))
  expect(result.tasks.map((one) => one.id)).toEqual(['t16', 't163'])
  expect(result.tasks[1]!.breadcrumb).toContain('W19.16 · Current retitle / W19.16.3')
  expect(
    files(
      f.engine.read(
        { operation: 'query', query: { ...workspaceQuery, query: 'Current retitle' } },
        libraryContext,
      ),
    ).totalFiles,
  ).toBeGreaterThan(0)
})

it('expands only represented givers and fails duplicate/cyclic or mismatched replacement evidence', () => {
  const f = fixture()
  for (const id of ['oldA', 'oldB', 'new', 'helper']) f.owner(id)
  const oldRoot = f.store.rootOf('oldA')!.piece,
    newRoot = f.store.rootOf('new')!.piece
  f.task('given', newRoot, 1, 'helper', 'oldA')
  f.keep('oldheld', oldRoot, sha('oldheld'))
  f.keep('given', 'given', sha('given'))
  for (const [owner, target] of [
    ['oldA', 'oldB'],
    ['oldB', 'new'],
  ])
    f.store.append(owner!, 0, { type: 'replaced_by', sessionId: target! }, 1)
  const query: FilesLibraryQuery = {
    ...workspaceQuery,
    scope: { type: 'conversationWork', id: 'new', includeSubtasks: false },
  }
  const context = { ...libraryContext, givers: ['oldA', 'oldB', 'new'] }
  expect(
    files(f.engine.read({ operation: 'query', query }, context)).files.map(
      (one) => one.file.resourceId,
    ),
  ).toEqual(['given'])
  expect(
    f.engine.read({ operation: 'query', query }, { ...context, givers: ['new'] }),
  ).toMatchObject({ cause: 'changed' })
  f.store.append('new', 0, { type: 'replaced_by', sessionId: 'oldA' }, 2)
  expect(f.engine.read({ operation: 'query', query }, context)).toMatchObject({
    type: 'unavailable',
    cause: 'metadata',
    complete: false,
  })
})

it('returns honest ancestry/unread coverage failures and remains usable after cancellation', () => {
  const f = fixture()
  f.example()
  expect(
    f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext, () => true),
  ).toMatchObject({ cause: 'cancelled' })
  expect(
    files(f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext)).totalFiles,
  ).toBe(16)
  f.db.prepare("UPDATE work SET parent_id = 't163' WHERE id = 't16'").run()
  expect(
    f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext),
  ).toMatchObject({ cause: 'ancestry', complete: false })
  f.db.prepare("UPDATE work SET parent_id = 't19' WHERE id = 't16'").run()
  f.db
    .prepare(
      "INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at) VALUES ('bad','jae',0,0,'work_retitled','{',1)",
    )
    .run()
  expect(
    f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext),
  ).toMatchObject({ cause: 'metadata', unread: 1, complete: false })
})

it('reports incomplete ancestry for a known task with a dangling parent', () => {
  const f = fixture()
  f.example()
  // Plant a damaged relationship in the fixture without relaxing its constraints for the read.
  f.db.exec('PRAGMA foreign_keys = OFF')
  try {
    const updated = f.db
      .prepare("UPDATE work SET parent_id = 'missing-parent' WHERE id = 't16'")
      .run()
    expect(updated.changes).toBe(1)
  } finally {
    f.db.exec('PRAGMA foreign_keys = ON')
  }
  const query: FilesLibraryQuery = {
    ...workspaceQuery,
    scope: { type: 'task', id: 't16', includeSubtasks: false },
  }
  expect(f.engine.read({ operation: 'query', query }, libraryContext)).toMatchObject({
    type: 'unavailable',
    cause: 'ancestry',
    complete: false,
  })
})

// A deep chain has no depth bound: only a loop or a missing parent makes the ancestry unreadable.
it.each(['parent-first', 'deepest-first'])(
  'reads a seventy-deep ancestry whole with %s metadata memoization',
  (order) => {
    const f = fixture()
    f.owner('a')
    const root = f.store.rootOf('a')!
    let parent = root.piece
    for (let i = 1; i <= 70; i++) {
      const id = `depth-${i}`
      f.task(id, parent, 1, 'a', 'a')
      if (order === 'parent-first' || i === 70) f.keep(`at-${i}`, id, sha(id), { at: 71 - i })
      parent = id
    }
    const result = files(
      f.engine.read({ operation: 'query', query: workspaceQuery, size: 70 }, libraryContext),
    )
    expect(result).toMatchObject({ complete: true, next: null })
    expect(result.totalFiles).toBe(order === 'parent-first' ? 70 : 1)
    expect(result.files.at(-1)?.file.label).toBe(`${root.label}${'.1'.repeat(70)}`)
    const deepest = files(
      f.engine.read(
        {
          operation: 'query',
          query: {
            ...workspaceQuery,
            scope: { type: 'task', id: 'depth-70', includeSubtasks: false },
          },
        },
        libraryContext,
      ),
    )
    expect(deepest.files.map((one) => one.file.label)).toEqual([`${root.label}${'.1'.repeat(70)}`])
  },
)

it('preserves the complete file and provenance cursors across an independent task catalog snapshot', () => {
  const f = fixture()
  f.example()
  const first = files(
    f.engine.read({ operation: 'query', query: workspaceQuery, size: 1 }, libraryContext),
  )
  expect(
    f.engine.read({ operation: 'tasks', query: '', parent: null, size: 1 }, libraryContext).type,
  ).toBe('tasks')
  const next = files(f.engine.read({ operation: 'page', cursor: first.next! }, libraryContext))
  expect(next.snapshot).toBe(first.snapshot)
  expect(
    f.engine.read(
      { operation: 'provenance', snapshot: first.snapshot, sha256: first.files[0]!.file.sha256 },
      libraryContext,
    ).type,
  ).toBe('provenance')
})

it('rejects duplicate replacement evidence without widening the exact holder', () => {
  const f = fixture()
  for (let i = 0; i < 2; i++) f.owner(`owner-${i}`)
  f.store.append('owner-0', 0, { type: 'replaced_by', sessionId: 'owner-1' }, 1)
  f.store.append('owner-0', 1, { type: 'replaced_by', sessionId: 'owner-1' }, 2)
  expect(
    f.engine.read(
      {
        operation: 'query',
        query: {
          ...workspaceQuery,
          scope: { type: 'conversationWork', id: 'owner-1', includeSubtasks: false },
        },
      },
      { ...libraryContext, givers: ['owner-1'] },
    ),
  ).toMatchObject({ type: 'unavailable', cause: 'metadata', complete: false })
})

it('follows a replacement chain of any length', () => {
  const f = fixture()
  for (let i = 0; i < 67; i++) f.owner(`owner-${i}`)
  for (let i = 0; i < 66; i++)
    f.store.append(`owner-${i}`, 0, { type: 'replaced_by', sessionId: `owner-${i + 1}` }, 1)
  const holders = Array.from({ length: 67 }, (_, i) => `owner-${i}`)
  expect(
    f.engine.read(
      {
        operation: 'query',
        query: {
          ...workspaceQuery,
          scope: { type: 'conversationWork', id: 'owner-66', includeSubtasks: false },
        },
      },
      { ...libraryContext, givers: holders },
    ),
  ).toMatchObject({ type: 'files' })
})

it('clips only display fields, searches full stored aliases and reads a very long field whole', () => {
  const f = fixture()
  f.owner('a')
  const root = f.store.rootOf('a')!.piece
  f.keep('long', root, sha('long'), { title: 'x'.repeat(900) + ' needle' })
  const result = files(
    f.engine.read(
      { operation: 'query', query: { ...workspaceQuery, query: 'needle' } },
      libraryContext,
    ),
  )
  expect(result.files[0]!.file).toMatchObject({ title: 'x'.repeat(512), clipped: true })
  f.db.prepare('UPDATE work_resource SET title = ?').run('x'.repeat(100 * 1024) + ' tailword')
  const long = files(
    f.engine.read(
      { operation: 'query', query: { ...workspaceQuery, query: 'tailword' } },
      libraryContext,
    ),
  )
  expect(long.totalFiles).toBe(1)
  expect(long.files[0]!.file).toMatchObject({ title: 'x'.repeat(512), clipped: true })
})

it('skips a keep with a malformed date and still pages through the readable files', () => {
  const f = fixture()
  f.owner('a')
  const root = f.store.rootOf('a')!.piece
  f.keep('first', root, sha('first'), { at: 2 })
  f.keep('second', root, sha('second'), { at: 1 })
  f.keep('bad', root, sha('bad'), { at: 9_000_000_000_000_000 })
  const first = files(
    f.engine.read({ operation: 'query', query: workspaceQuery, size: 1 }, libraryContext),
  )
  expect(first.files.map(({ file }) => file.resourceId)).toEqual(['first'])
  expect(first.complete).toBe(false)
  const last = files(
    f.engine.read({ operation: 'page', cursor: first.next!, size: 1 }, libraryContext),
  )
  expect(last.files.map(({ file }) => file.resourceId)).toEqual(['second'])
  expect(last).toMatchObject({
    totalFiles: 2,
    totalKeeps: 2,
    scopeKeeps: 2,
    complete: true,
    next: null,
  })
})

it('strictly rejects conflicting scopes, unbounded paging and path/SQL/giver inputs', () => {
  const valid = { operation: 'query', query: workspaceQuery }
  expect(filesLibraryRequest.safeParse(valid).success).toBe(true)
  for (const extra of [
    { path: '/fictional' },
    { sql: 'select 1' },
    { givers: ['a'] },
    { size: 0 },
    { size: 101 },
  ])
    expect(filesLibraryRequest.safeParse({ ...valid, ...extra }).success).toBe(false)
  expect(
    filesLibraryRequest.safeParse({
      ...valid,
      query: { ...workspaceQuery, scope: { type: 'workspace', id: 'a' } },
    }).success,
  ).toBe(false)
})

it.each([1, 100])(
  'releases an idle snapshot of page size %s without another library request',
  async (size) => {
    vi.useFakeTimers()
    const f = fixture()
    f.example()
    f.db.pragma('wal_autocheckpoint = 0')
    f.db.pragma('wal_checkpoint(TRUNCATE)')
    const first = files(
      f.engine.read({ operation: 'query', query: workspaceQuery, size }, libraryContext),
    )
    expect(first.complete).toBe(size === 100)
    f.keep('after-snapshot', 't19', sha('after-snapshot'), { at: Date.now() })
    const pinned = f.db.pragma('wal_checkpoint(PASSIVE)') as { log: number; checkpointed: number }[]
    expect(pinned[0]!.log).toBeGreaterThan(pinned[0]!.checkpointed)
    await vi.advanceTimersByTimeAsync(FILES_LIBRARY_BOUNDS.idleMs)
    const released = f.db.pragma('wal_checkpoint(PASSIVE)') as {
      log: number
      checkpointed: number
    }[]
    expect(released[0]!.log).toBeGreaterThan(0)
    expect(released[0]!.checkpointed).toBe(released[0]!.log)
  },
)

it.each(['newest', 'oldest'] as const)(
  'keeps the readable copy of the same file in %s results and provenance',
  (sort) => {
    const f = fixture()
    f.owner('fictional')
    const root = f.store.rootOf('fictional')!.piece
    const bytes = sha('same fictional content')
    f.keep('readable', root, bytes, { at: 2 })
    f.keep('broken', root, bytes, { at: 3, role: 'input' })
    f.db.prepare('UPDATE work_resource SET bytes = 1.5 WHERE id = ?').run('broken')

    const result = files(
      f.engine.read({ operation: 'query', query: { ...workspaceQuery, sort } }, libraryContext),
    )
    expect(result).toMatchObject({
      totalFiles: 1,
      totalKeeps: 1,
      scopeKeeps: 1,
      complete: true,
      files: [{ file: { resourceId: 'readable' }, matchingKeeps: 1 }],
      facets: { roles: { all: 1, made: 1, input: 0 } },
    })
    expect(
      f.engine.read(
        { operation: 'provenance', snapshot: result.snapshot, sha256: bytes },
        libraryContext,
      ),
    ).toMatchObject({
      type: 'provenance',
      total: 1,
      matching: 1,
      keeps: [{ file: { resourceId: 'readable' }, matching: true }],
    })
  },
)

it('names the browsed parent and the scope task as they stand now, even when no row is listed', () => {
  const f = fixture()
  f.example()
  f.store.append(
    'jae',
    0,
    { type: 'work_retitled', piece: 't16', title: 'Current retitle', by: 'jae' },
    1,
  )
  const named = { id: 't16', title: 'Current retitle', label: expect.any(String) }
  const root = f.engine.read({ operation: 'tasks', query: '', parent: null }, libraryContext)
  expect(root).toMatchObject({ type: 'tasks', parentTask: null })
  const children = f.engine.read({ operation: 'tasks', query: '', parent: 't16' }, libraryContext)
  expect(children).toMatchObject({ type: 'tasks', parentTask: named })
  const none = f.engine.read(
    { operation: 'tasks', query: 'nothing matches this fictional text', parent: 't16' },
    libraryContext,
  )
  expect(none).toMatchObject({ type: 'tasks', parentTask: named, tasks: [], total: 0 })

  const scoped = (scope: FilesLibraryQuery['scope']) =>
    f.engine.read({ operation: 'query', query: { ...workspaceQuery, scope } }, libraryContext)
  const first = files(scoped({ type: 'task', id: 't16', includeSubtasks: false }))
  expect(first.scopeTask).toMatchObject(named)
  expect(files(scoped({ type: 'workspace' })).scopeTask).toBeNull()
  const emptyScope = files(
    f.engine.read(
      {
        operation: 'query',
        query: {
          ...workspaceQuery,
          query: 'nothing matches this fictional text',
          scope: { type: 'task', id: 't16', includeSubtasks: false },
        },
      },
      libraryContext,
    ),
  )
  expect(emptyScope).toMatchObject({ totalFiles: 0, scopeTask: named })
})

it('lists the files a person attached as their own inputs beside made ones, wherever the conversation is in scope', () => {
  const f = fixture()
  f.owner('fictional', 'Gardener')
  f.owner('elsewhere')
  const root = f.store.rootOf('fictional')!.piece
  const other = f.store.rootOf('elsewhere')!.piece
  f.keep('plan', root, sha('planting plan'), {
    name: 'planting-plan.md',
    title: 'Planting plan',
    at: 30,
    by: 'fictional',
  })
  const file = (path: string, kind: 'file' | 'directory' = 'file') => ({
    path,
    kind,
    outsideCwd: false,
  })
  const say = (conversation: string, event: TranscriptEvent, at: number) =>
    f.store.append(conversation, f.store.nextOrdinal(conversation), event, at)
  const notes = '/fictional/garden/garden-notes.md'
  const pasted = `/fictional/pasted/pasted-${'a'.repeat(32)}.png`
  say(
    'fictional',
    {
      type: 'user_turn',
      text: 'My notes and photos.',
      attachments: [file(notes), file('/fictional/garden/photos', 'directory')],
    },
    10,
  )
  say(
    'fictional',
    {
      type: 'user_turn',
      text: 'A photo.',
      humanInitiated: true,
      attachments: [file('/fictional/garden/back-bed.png')],
    },
    20,
  )
  say('fictional', { type: 'user_turn', text: 'Again.', attachments: [file(notes)] }, 25)
  say(
    'fictional',
    {
      type: 'user_turn',
      text: 'An agent sent this.',
      attribution: 'app_authored',
      relayedFrom: 'elsewhere',
      attachments: [file('/fictional/agent/sent-by-an-agent.md')],
    },
    26,
  )
  say(
    'fictional',
    {
      type: 'user_turn',
      text: 'Two messages.',
      parts: [
        { text: 'From the person.', attachments: [file('/fictional/garden/seeds.pdf')] },
        {
          text: 'From an agent.',
          attribution: 'app_authored',
          relayedFrom: 'elsewhere',
          attachments: [file('/fictional/agent/also-by-an-agent.md')],
        },
      ],
    },
    27,
  )
  say('elsewhere', { type: 'user_turn', text: 'One.', attachments: [file('/fictional/one.md')] }, 5)
  say('elsewhere', { type: 'user_turn', text: 'Pasted.', attachments: [file(pasted)] }, 4)

  const read = (query: Partial<FilesLibraryQuery> = {}, context = libraryContext) =>
    files(f.engine.read({ operation: 'query', query: { ...workspaceQuery, ...query } }, context))
  const rows = (result: ReturnType<typeof read>) =>
    result.files.map(({ file, matchingKeeps }) => [
      file.title,
      file.piece === root ? 'fictional' : 'elsewhere',
      file.addedBy === null ? 'You' : file.addedBy.name,
      file.role,
      file.path ?? null,
      matchingKeeps,
    ])

  const newest = read()
  expect(rows(newest)).toEqual([
    ['Planting plan', 'fictional', 'Gardener', 'made', null, 1],
    ['seeds.pdf', 'fictional', 'You', 'input', '/fictional/garden/seeds.pdf', 1],
    ['garden-notes.md', 'fictional', 'You', 'input', notes, 2],
    ['back-bed.png', 'fictional', 'You', 'input', '/fictional/garden/back-bed.png', 1],
    ['one.md', 'elsewhere', 'You', 'input', '/fictional/one.md', 1],
    ['an image you pasted', 'elsewhere', 'You', 'input', pasted, 1],
  ])
  expect(newest).toMatchObject({
    complete: true,
    totalFiles: 6,
    totalKeeps: 7,
    scopeKeeps: 7,
    facets: { kinds: { all: 6, documents: 4, images: 2 }, roles: { all: 6, made: 1, input: 5 } },
  })

  const inputs = read({ role: 'input', sort: 'name' })
  expect(inputs.files.map(({ file }) => file.name)).toEqual([
    'back-bed.png',
    'garden-notes.md',
    'one.md',
    `pasted-${'a'.repeat(32)}.png`,
    'seeds.pdf',
  ])
  expect(inputs).toMatchObject({
    totalFiles: 5,
    totalKeeps: 6,
    facets: { kinds: { all: 5, documents: 3, images: 2 }, roles: { all: 6, made: 1, input: 5 } },
  })

  expect(rows(read({ scope: { type: 'task', id: root, includeSubtasks: false } }))).toHaveLength(4)
  const conversation = read(
    { scope: { type: 'conversationWork', id: 'fictional', includeSubtasks: true } },
    { ...libraryContext, givers: ['fictional'] },
  )
  expect(rows(conversation)).toEqual(rows(newest).slice(0, 4))
  // A conversation with nothing made still has files: the ones the person attached.
  expect(read({ scope: { type: 'task', id: other, includeSubtasks: false } })).toMatchObject({
    totalFiles: 2,
    scopeKeeps: 2,
  })
})

it('lists a file sent as its contents by its own name, at its copy on the Mac', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'brobot2-files-sent-')))
  try {
    const cwd = join(dir, 'repo')
    mkdirSync(cwd)
    const [saved] = await handAttachments(
      { paths: [], files: [{ bytes: new TextEncoder().encode('%PDF'), name: 'seeds.pdf' }] },
      cwd,
      pastedImagesRoot(join(dir, 'user-data')),
    )
    if (saved === undefined || !('handed' in saved)) throw new Error(JSON.stringify(saved))
    const f = fixture()
    f.owner('fictional', 'Gardener')
    f.store.append(
      'fictional',
      f.store.nextOrdinal('fictional'),
      { type: 'user_turn', text: 'From my phone.', attachments: [saved.handed] },
      10,
    )

    const result = files(
      f.engine.read({ operation: 'query', query: workspaceQuery }, libraryContext),
    )
    expect(
      result.files.map(({ file }) => [file.title, file.addedBy, file.role, file.path]),
    ).toEqual([['seeds.pdf', null, 'input', saved.handed.path]])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
