import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { applyMigrations } from '../src/main/db/migrate'
import { createSqliteWorkspaceBooks } from '../src/main/database/sqlite/workspace/books'
import { createCutsOwner, type CutOwnerStore } from '../src/main/database/sqlite/workspace/cuts-owner'
import type { CutTurnInput, QuitSessionInput, KeptCuts, StoppedTurnInput } from '../src/main/database/workspace'

const roots: string[] = []
const databases: AppDatabase[] = []
afterEach(() => {
  for (const database of databases.splice(0)) if (database.open) database.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-d4-cuts-'))
  roots.push(root)
  const database = openDatabase(join(root, 'brobot2.sqlite'))
  databases.push(database)
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  const store = createSessionStore(database)
  let at = 1
  const now = vi.fn(() => at)
  const books = await createSqliteWorkspaceBooks(database, root, store, now)
  const owner = books.turnsTheAppCut
  await owner.hydrate(1)
  return { database, owner, store, now, setNow: (next: number) => { at = next } }
}
type TestCutEvidence = CutTurnInput & Pick<StoppedTurnInput, 'blocked' | 'piecesItNamed'>
const input = (conversation: string, at = 1): TestCutEvidence => ({
  conversation, turn: 'turn', generation: 0, provider: 'claude', profile: 'fern',
  expected: 'fictional-account', noticeId: 'notice-' + conversation + '-' + at,
  aPersonStartedIt: false, aContinuation: false, at, blocked: false, piecesItNamed: [],
})

describe('the one cut and life book owner', () => {
  it('binds the supplied private book clock through the SQLite cut factory', async () => {
    const { owner, now, setNow } = await setup()
    setNow(111)
    const program = (await owner.recordProgramCut(input('first')))!.record
    setNow(222)
    const limit = (await owner.recordLimitCut(input('second'), { resetsAt: 300 }))!.record
    expect(program.cutAt).toBe(111)
    expect(program.at).toBe(111)
    expect(limit.cutAt).toBe(222)
    expect(limit.at).toBe(222)
    expect(now).toHaveBeenCalledTimes(2)
    const saved = await owner.read()
    expect(saved.cuts['first']).toEqual(program)
    expect(saved.cuts['second']).toEqual(limit)
  })

  it('retains both independently admitted cut records and life facts', async () => {
    const { owner } = await setup()
    await Promise.all([
      owner.recordProgramCut(input('first')),
      owner.recordLimitCut(input('second'), { resetsAt: 10 }),
      owner.recordLife('third', { since: 1, generation: 0, launched: 1, identity: 'fictional-account' }),
    ])
    const read = await owner.read()
    expect(Object.keys(read.cuts)).toEqual(['first', 'second'])
    expect(read.lives['third']?.identity).toBe('fictional-account')
    expect((await owner.snapshot()).kept).toEqual(read)
  })

  it('retains the prior state when a required transition transaction fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { database, owner } = await setup()
    const cut = (await owner.recordProgramCut(input('first')))!.record
    const before = await owner.snapshot()
    database.exec(`CREATE TRIGGER reject_cut BEFORE INSERT ON cut_turn
      BEGIN SELECT RAISE(ABORT, 'cannot transition'); END`)
    expect(await owner.transition('first', cut.noticeId, 'pending', 'starting', 2)).toBe(false)
    expect(await owner.snapshot()).toEqual(before)
    expect(await owner.read()).toEqual(before.kept)
  })

  it('does not transition an older notice or an overtaken phase of the current cut', async () => {
    const { owner, now } = await setup()
    const old = (await owner.recordProgramCut(input('first')))!.record
    now.mockReturnValueOnce(2)
    const current = (await owner.recordProgramCut(input('first', 2)))!.record
    expect(await owner.transition('first', old.noticeId, 'pending', 'starting', 3)).toBe(false)
    expect(await owner.transition('first', current.noticeId, 'pending', 'starting', 3)).toBe(true)
    expect(await owner.transition('first', current.noticeId, 'pending', 'queued', 4)).toBe(false)
    expect((await owner.snapshot()).kept.cuts['first']?.state).toBe('starting')
  })

  it('retains dirty ordinary deletion and flushes it with the next successful life save', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { database, owner } = await setup()
    await owner.recordProgramCut(input('first'))
    database.exec(`CREATE TRIGGER reject_delete BEFORE DELETE ON cut_turn
      BEGIN SELECT RAISE(ABORT, 'cannot forget'); END`)
    await owner.forgetConversations(['first'])
    expect((await owner.snapshot()).kept.cuts['first']).toBeUndefined()
    expect((await owner.read()).cuts['first']).toBeDefined()
    database.exec('DROP TRIGGER reject_delete')
    await owner.recordLife('second', { since: 2, generation: 0, launched: 1, identity: 'fictional-account' })
    expect((await owner.read()).cuts['first']).toBeUndefined()
  })

  it('uses the latest sent cut to count continuations and preserves limit reason precedence', async () => {
    const { owner, setNow } = await setup()
    let cut = (await owner.recordProgramCut(input('first')))!.record
    await owner.transition('first', cut.noticeId, 'pending', 'sent', 2)
    setNow(3)
    cut = (await owner.recordProgramCut({ ...input('first', 3), aContinuation: true }))!.record
    expect(cut.inARow).toBe(1)
    await owner.transition('first', cut.noticeId, 'pending', 'sent', 4)
    setNow(5)
    cut = (await owner.recordLimitCut({ ...input('first', 5), aContinuation: true }, {}))!.record
    expect(cut.inARow).toBe(2)
    expect(cut.state).toEqual({ ended: 'no-reset' })
  })

  it('reads quit turns privately and writes one admitted snapshot, skipping blocked turns', async () => {
    let disk: KeptCuts = { cuts: {}, lives: {} }
    const queried: string[] = []
    const { store: backingStore } = await setup()
    const store: CutOwnerStore = {
      ...backingStore,
      theOpenTurn: vi.fn<CutOwnerStore['theOpenTurn']>((conversation) => {
        queried.push(conversation)
        return { id: 'turn-' + conversation, generation: 0, blocked: conversation === 'blocked', openedAt: 1 }
      }),
      howATurnEnded: vi.fn<CutOwnerStore['howATurnEnded']>(() => ({
        ending: null, generation: 0, theAppsWord: false, stopAsked: false, aContinuation: false,
        aPersonStartedIt: false, endedOnALimit: false, refused: false, piecesItNamed: [],
      })),
    }
    const save = vi.fn((next: KeptCuts) => { disk = next })
    const owner = createCutsOwner(() => disk, save, store, { pieceToContinue: () => null }, () => 1)
    await owner.hydrate(1)
    const sessions = ['first', 'blocked', 'second'].map((conversation): QuitSessionInput => {
      const { turn: _turn, generation: _generation, aContinuation: _continuation, noticeId: _notice, ...session } = input(conversation)
      return session
    })
    const accepted = owner.recordQuit(sessions)
    expect(queried).toEqual(['first', 'blocked', 'second'])
    expect(save).toHaveBeenCalledOnce()
    expect(await accepted).toBe(true)
    expect(Object.keys(disk.cuts)).toEqual(['first', 'second'])
    expect(disk.cuts['first']?.turn).toBe('turn-first')
  })
  it('keeps the original empty run default until hydration and does not hydrate through a raw storage read', async () => {
    const { database, owner, store, now } = await setup()
    await owner.recordProgramCut(input('first'))
    const books = await createSqliteWorkspaceBooks(database, '/fictional/unused-user-data', store, now)
    const fresh = books.turnsTheAppCut
    expect((await fresh.snapshot()).kept).toEqual({ cuts: {}, lives: {} })
    expect((await fresh.read()).cuts['first']).toBeDefined()
    expect((await fresh.snapshot()).kept).toEqual({ cuts: {}, lives: {} })
    await fresh.hydrate(2)
    expect((await fresh.snapshot()).kept.cuts['first']).toBeDefined()
  })

})
