import { afterEach, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { readWorkUnder } from '../src/main/db/work-under'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { windowReadQuery, type WindowStoreReader } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { WORK_UNDER_PAGE, type WorkUnder, type WorkUnderAsked } from '../src/shared/work-under'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'
import { startAWindowReader } from './helpers/start-a-window-reader'
import { RecordingSink } from './lib/host-fixture'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

type Fixture = ReturnType<typeof filesLibraryFixture>

/** A giver and three holders; each piece is given under `parent` with the next number there. */
function fixture() {
  const f = filesLibraryFixture()
  cleanup.push(() => f.close())
  for (const id of ['giver', 'ada', 'ben', 'cleo']) f.owner(id)
  const root = f.store.ensurePersonalRoot('giver', 1).piece
  return { f, root }
}

function give(
  f: Fixture,
  parent: string,
  piece: string,
  owner: string,
  giver = 'giver',
  number = f.store.numberUnder(parent),
) {
  const said = {
    piece,
    parent,
    givenBy: giver,
    title: `Fictional ${piece}`,
    brief: 'Report the result',
  }
  f.store.recordGive(
    { ...said, number, owner, folder: null, inputs: [] },
    f.store.nextOrdinal(owner),
    { ...said, type: 'work_given', label: `W1.${String(number)}` },
    1 + number,
  )
}

const end = (f: Fixture, piece: string, owner: string) =>
  f.store.append(
    owner,
    f.store.nextOrdinal(owner),
    { type: 'work_replied', piece, outcome: 'done', summary: 'Done', resources: [] },
    100,
  )

function reader(f: Fixture) {
  const engine = new WindowReadEngine(f.file)
  cleanup.push(() => engine.close())
  return (asked: WorkUnderAsked): WorkUnder => {
    const result = engine.read({ kind: 'work-under', ...asked })
    if (result.kind !== 'work-under') throw new Error('another answer')
    return result.level
  }
}

const named = (level: WorkUnder) => level.rows.map((row) => row.piece)

it('answers one level: only the pieces straight under it, the open apart from the ended', () => {
  const { f, root } = fixture()
  give(f, root, 'one', 'ada')
  give(f, root, 'two', 'ben')
  give(f, root, 'three', 'ada')
  give(f, 'one', 'below', 'cleo', 'ada')
  give(f, 'one', 'below-too', 'ben', 'ada')
  end(f, 'two', 'ben')
  const read = reader(f)
  const open = read({ level: 'under', of: root, list: 'open', limit: 10 })
  expect(named(open)).toEqual(['one', 'three'])
  expect(open).toMatchObject({ next: null, open: 2, ended: 1, unread: 0 })
  expect(open.rows[0]).toMatchObject({ holder: 'ada', under: 2, title: 'Fictional one' })
  const ended = read({ level: 'under', of: root, list: 'ended', limit: 10 })
  expect(named(ended)).toEqual(['two'])
  expect(ended.rows[0]).toMatchObject({ holder: 'ben', under: 0, outcome: 'done' })
  expect(ended).toMatchObject({ open: 2, ended: 1 })
  expect(named(read({ level: 'under', of: 'one', list: 'open', limit: 10 }))).toEqual([
    'below',
    'below-too',
  ])
  expect(read({ level: 'under', of: 'below', list: 'open', limit: 10 })).toMatchObject({
    rows: [],
    open: 0,
  })
})

it('starts at what a conversation holds, with its root only where work hangs on it', () => {
  const { f, root } = fixture()
  give(f, root, 'one', 'ada')
  give(f, root, 'two', 'ada')
  give(f, 'one', 'below', 'ben', 'ada')
  end(f, 'one', 'ada')
  const read = reader(f)
  const held = read({ level: 'held-by', of: 'ada', list: 'open', limit: 10 })
  expect(named(held)).toEqual(['two'])
  expect(held).toMatchObject({ open: 1, ended: 1, next: null, root: null })
  const over = read({ level: 'held-by', of: 'ada', list: 'ended', limit: 10 })
  expect(over.rows).toMatchObject([{ piece: 'one', under: 1 }])
  const giver = read({ level: 'held-by', of: 'giver', list: 'open', limit: 10 })
  expect(giver).toMatchObject({ rows: [], open: 0, root: { piece: root } })
})

it('leaves work a conversation took on itself to the piece it stands under', () => {
  const { f, root } = fixture()
  give(f, root, 'given', 'ada')
  const own = f.store.ensurePersonalRoot('ada', 1).piece
  give(f, own, 'taken-on', 'ada', 'ada')
  give(f, 'given', 'part', 'ada', 'ada')
  end(f, 'part', 'ada')
  const read = reader(f)
  const held = read({ level: 'held-by', of: 'ada', list: 'open', limit: 10 })
  expect(named(held)).toEqual(['given'])
  expect(held).toMatchObject({ open: 1, ended: 0, root: { piece: own } })
  expect(named(read({ level: 'under', of: own, list: 'open', limit: 10 }))).toEqual(['taken-on'])
  expect(named(read({ level: 'under', of: 'given', list: 'ended', limit: 10 }))).toEqual(['part'])
})

it('says that something is missing when a holder has a record nobody can read', () => {
  const { f, root } = fixture()
  give(f, root, 'torn', 'ben')
  f.db
    .prepare("UPDATE events SET payload = '{not json' WHERE session_id = 'ben' AND type = ?")
    .run('work_given')
  const held = reader(f)({ level: 'held-by', of: 'ben', list: 'open', limit: 10 })
  expect(held).toMatchObject({ rows: [], open: 0, ended: 0 })
  expect(held.unread).toBeGreaterThan(0)
})

it('pages the open pieces in the order they were given', () => {
  const { f, root } = fixture()
  for (let at = 1; at <= 5; at += 1) give(f, root, `p${String(at)}`, 'ada')
  const read = reader(f)
  const first = read({ level: 'under', of: root, list: 'open', limit: 2 })
  expect(named(first)).toEqual(['p1', 'p2'])
  const second = read({ level: 'under', of: root, list: 'open', past: first.next!, limit: 3 })
  expect(named(second)).toEqual(['p3', 'p4', 'p5'])
  expect(second.next).toBeNull()
})

it('pages a long level by number, so a piece given or ended meanwhile repeats none', () => {
  const { f, root } = fixture()
  for (let at = 1; at <= 7; at += 1) {
    give(f, root, `p${String(at)}`, at % 2 ? 'ada' : 'ben')
    end(f, `p${String(at)}`, at % 2 ? 'ada' : 'ben')
  }
  const read = reader(f)
  const first = read({ level: 'under', of: root, list: 'ended', limit: 3 })
  expect(named(first)).toEqual(['p7', 'p6', 'p5'])
  give(f, root, 'later', 'cleo')
  end(f, 'later', 'cleo')
  const second = read({ level: 'under', of: root, list: 'ended', past: first.next!, limit: 3 })
  expect(named(second)).toEqual(['p4', 'p3', 'p2'])
  expect(second.ended).toBe(8)
  const last = read({ level: 'under', of: root, list: 'ended', past: second.next!, limit: 3 })
  expect(named(last)).toEqual(['p1'])
  expect(last.next).toBeNull()
})

it('counts a piece whose own record cannot be read apart from the open and the ended', () => {
  const { f, root } = fixture()
  give(f, root, 'whole', 'ada')
  give(f, root, 'torn', 'ben')
  f.db
    .prepare("UPDATE events SET payload = '{not json' WHERE session_id = 'ben' AND type = ?")
    .run('work_given')
  expect(reader(f)({ level: 'under', of: root, list: 'open', limit: 10 })).toMatchObject({
    rows: [{ piece: 'whole' }],
    open: 1,
    ended: 0,
    unread: 1,
  })
})

it('gives a waiting row the state its holder’s own list gives it, with one lookup for the page', () => {
  const { f, root } = fixture()
  give(f, root, 'one', 'ada')
  give(f, root, 'two', 'ada')
  give(f, root, 'three', 'ben')
  give(f, 'one', 'one-below', 'cleo', 'ada')
  give(f, 'three', 'three-below', 'cleo', 'ben')
  const waits = vi.spyOn(f.store, 'piecesWithTheirWaits')
  const level = readWorkUnder(
    f.store,
    { level: 'under', of: root, list: 'open', limit: 10 },
    rowsUnreadOnce(),
  )
  expect(waits).toHaveBeenCalledTimes(1)
  const alone = ['ada', 'ben'].flatMap((holder) =>
    f.store.piecesWithTheirWaits(holder, rowsUnreadOnce()),
  )
  expect(named(level)).toEqual(['one', 'two', 'three'])
  for (const row of level.rows)
    expect(row.state, row.piece).toBe(alone.find((piece) => piece.piece === row.piece)!.state)
  expect(new Set(level.rows.map((row) => row.state)).size).toBeGreaterThan(1)
})

/** A host whose window reads run in this thread, so a test can act while one waits. */
function hostReading(f: Fixture, read: WindowStoreReader['read']) {
  const host = aLibraryHost(f.directory, {
    store: f.store,
    windowReader: { read, close: async () => {} },
    windowWriterStamp: windowWriterSampler(f.db, () => true),
  })
  cleanup.push(() => host.closeAll())
  return host
}

it('reads again when a piece numbered before the read is recorded for a new holder during it', async () => {
  const { f, root } = fixture()
  give(f, root, 'one', 'ada')
  const engine = new WindowReadEngine(f.file)
  cleanup.push(() => engine.close())
  const number = f.store.numberUnder(root)
  let reads = 0
  const host = hostReading(f, async (query) => {
    const result = engine.read(query)
    reads += 1
    if (reads === 1) give(f, root, 'late', 'cleo', 'giver', number)
    return result
  })
  const level = await host.workUnder({ level: 'under', of: root, list: 'open', limit: 10 })
  expect(named(level)).toEqual(['one', 'late'])
  expect(reads).toBe(2)
})

it('waits for the first listing and reuses what it worked out', async () => {
  const { f, root } = fixture()
  give(f, root, 'one', 'ada')
  const engine = new WindowReadEngine(f.file)
  cleanup.push(() => engine.close())
  const asked: [string, boolean][] = []
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const host = hostReading(f, async (query) => {
    asked.push([query.kind, 'reuse' in query && query.reuse !== undefined])
    if (query.kind === 'listing') await held
    return engine.read(query)
  })
  const listing = host.readForWindow(() => 'listing', 'listing')
  const level = host.workUnder({ level: 'under', of: root, list: 'open', limit: 10 })
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(asked).toEqual([['listing', false]])
  release()
  await listing
  expect(named(await level)).toEqual(['one'])
  expect(asked).toEqual([
    ['listing', false],
    ['work-under', true],
  ])
})

it('is read in the window worker and never folds a holder on the main thread', async () => {
  const { f, root } = fixture()
  give(f, root, 'one', 'ada')
  const windowReader = await startAWindowReader(f.file, f.directory, 'under.cjs')
  cleanup.push(() => windowReader.close())
  const onMain = vi.spyOn(f.store, 'piecesOwnedBy').mockImplementation(() => {
    throw new Error('folded on main')
  })
  const host = aLibraryHost(f.directory, {
    store: f.store,
    windowReader,
    windowWriterStamp: windowWriterSampler(f.db, () => true),
  })
  cleanup.push(() => host.closeAll())
  const ask = () =>
    executeRuntimeCommand(host, new RecordingSink('under-window'), {
      kind: 'workUnder',
      level: 'under',
      of: root,
      list: 'open',
      limit: 10,
    })
  expect(await ask()).toMatchObject({ rows: [{ piece: 'one' }], open: 1, ended: 0 })
  give(f, root, 'two', 'ben')
  expect(await ask()).toMatchObject({ rows: [{ piece: 'one' }, { piece: 'two' }], open: 2 })
  expect(onMain).not.toHaveBeenCalled()
})

it('refuses a page larger than one answer may hold', () => {
  const asked = { kind: 'work-under', level: 'under', of: 'one', list: 'open' }
  expect(windowReadQuery.safeParse({ ...asked, limit: WORK_UNDER_PAGE }).success).toBe(true)
  expect(windowReadQuery.safeParse({ ...asked, limit: WORK_UNDER_PAGE + 1 }).success).toBe(false)
})
