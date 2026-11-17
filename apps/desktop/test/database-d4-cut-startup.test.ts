import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { THE_WHOLE_LEDGER } from '../src/main/db/rows-unread'
import { createSqliteWorkspaceBooks } from '../src/main/database/sqlite/workspace/books'
import type { CutRecord, CutTurnInput, StoppedTurnInput } from '../src/main/database/workspace'

type TestCutEvidence = CutTurnInput & Pick<StoppedTurnInput, 'blocked' | 'piecesItNamed'>

const roots: string[] = []
const databases: AppDatabase[] = []
afterEach(() => {
  for (const database of databases.splice(0)) if (database.open) database.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-d4-cut-startup-'))
  roots.push(root)
  const database = openDatabase(join(root, 'brobot2.sqlite'))
  databases.push(database)
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  const store = createSessionStore(database, () => 100)
  const identity = store.createAgentIdentity({ slug: 'fern', displayName: null, provider: 'claude' }, { by: 'a-person' })!
  const books = await createSqliteWorkspaceBooks(database, root, store, () => 103)
  await books.profileExecution.hydrate(true)
  await books.turnsTheAppCut.hydrate(100)
  let given = 0
  const conversation = async (id: string, service = false) => {
    if (service) {
      await books.profileExecution.createService(identity.id, identity.createdAt)
      await books.profileExecution.reserveService(identity.id, id, identity.slug)
    }
    store.create({ id, provider: 'claude', cwd: root, approvalMode: 'auto', profileId: 'fern',
      ...(service ? { service: true as const } : {}),
    })
    if (service) await books.profileExecution.finishServiceReservation(identity.id, id, true)
    store.append(id, store.nextOrdinal(id), { type: 'session', state: 'started', ref: {
      provider: 'claude', sessionId: 'native-' + id, cwd: root, rotation: 0,
    } }, 100)
    const launched = store.nextOrdinal(id)
    store.append(id, launched, { type: 'launched' }, 101)
    store.append(id, store.nextOrdinal(id), { type: 'user_turn', text: 'Do the fictional work.', humanInitiated: true }, 102)
    const turn = store.theOpenTurn(id)!
    expect(turn).not.toBeNull()
    database.prepare('UPDATE turn SET closed_at = ?, end_reason = ? WHERE session_id = ?').run(103, 'unknown', id)
    expect(store.howATurnEnded(id, turn.id)?.ending).toBe('unknown')
    await books.turnsTheAppCut.recordLife(id, { since: 100, generation: turn.generation, launched, identity: 'fictional-account' })
    const cut: TestCutEvidence = {
      conversation: id, turn: turn.id, generation: turn.generation, provider: 'claude', profile: 'fern',
      expected: 'fictional-account', noticeId: 'notice-' + id, aPersonStartedIt: true,
      aContinuation: false, at: 103, blocked: false, piecesItNamed: [],
    }
    return { turn, cut, capture: { sessionId: id, status: 'working' as const, turn, lastAt: 103 } }
  }
  const give = (owner: string, waiting = false) => {
    if (store.recordedOne('giver') === null)
      store.create({ id: 'giver', provider: 'claude', cwd: root, approvalMode: 'auto', profileId: 'giver' })
    const parent = store.rootOf('giver')!
    const number = ++given
    const piece = 'work_fictional_' + number
    const event = { type: 'work_given' as const, piece, parent: parent.piece,
      label: parent.label + '.' + number, givenBy: 'giver', title: 'Fictional work', brief: 'Check it.',
      ...(waiting ? { messageId: 'held-' + number } : {}),
    }
    store.recordGive({ piece, parent: parent.piece, number, owner, givenBy: 'giver',
      title: event.title, brief: event.brief, folder: null, inputs: [],
    }, store.nextOrdinal(owner), event, 104)
    return piece
  }
  const seedPending = async (input: TestCutEvidence) => {
    const { conversation: id, aContinuation: _continuation, blocked: _blocked, piecesItNamed: _named, ...fields } = input
    const record: CutRecord = { ...fields, kind: 'program', cutAt: input.at, inARow: 0, state: 'pending' }
    const before = await books.turnsTheAppCut.read()
    await books.turnsTheAppCut.write({ ...before, cuts: { ...before.cuts, [id]: record } })
  }
  return { root, database, store, books, identity, conversation, give, seedPending }
}

describe('private startup cut reconciliation uses current owners', () => {
  it('uses a newer cut state instead of an earlier operation-local reading', async () => {
    const f = await setup()
    const one = await f.conversation('ordinary')
    await f.seedPending(one.cut)
    const earlier = await f.books.turnsTheAppCut.snapshot()
    await f.books.turnsTheAppCut.transition('ordinary', one.cut.noticeId, 'pending', 'starting', 105)
    expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([])
    expect(earlier.kept.cuts['ordinary']?.state).toBe('pending')
    expect((await f.books.turnsTheAppCut.snapshot()).kept.cuts['ordinary']?.state).toEqual({ ended: 'start-uncertain' })
  })

  it('uses dirty current profile state rather than rereading the older successful SQL entry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = await setup()
    const one = await f.conversation('service', true)
    f.give('service')
    await f.seedPending(one.cut)
    f.database.exec(`CREATE TRIGGER reject_profile BEFORE INSERT ON profile_execution
      BEGIN SELECT RAISE(ABORT, 'profile cleanup failed'); END`)
    await expect(f.books.profileExecution.serviceConversationIs(f.identity.id, 'service', 'gone')).resolves.toBeUndefined()
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('profile cleanup failed'))
    const disk = await f.books.profileExecution.read()
    expect(disk.readable && disk.kept.profiles[f.identity.id]?.serviceConversation).toBe('service')
    expect(await f.books.profileExecution.serviceOf('service')).toBe('unknown')
    expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([])
    expect((await f.books.turnsTheAppCut.snapshot()).kept.cuts['service']?.state).toEqual({ ended: 'a-service' })
  })

  it('keeps unreadable rootless services distinct from ordinary rooted conversations', async () => {
    const f = await setup()
    const service = await f.conversation('service', true)
    const ordinary = await f.conversation('ordinary')
    f.give('service')
    await f.seedPending(service.cut)
    await f.seedPending(ordinary.cut)
    f.database.prepare('UPDATE profile_execution SET entry = ?').run('{broken')
    expect((await f.books.profileExecution.hydrate(true)).read.readable).toBe(false)
    expect(await f.books.profileExecution.servicesAreOn()).toBe(true)
    expect(await f.books.profileExecution.serviceOf('service')).toBe('unknown')
    expect(await f.books.profileExecution.serviceOf('ordinary')).toBeNull()
    expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([
      { conversation: 'ordinary', noticeId: ordinary.cut.noticeId, piece: null },
    ])
  })

  it('rejects a service cut after the current profile owner turns services off', async () => {
    const f = await setup()
    const one = await f.conversation('service', true)
    f.give('service')
    await f.seedPending(one.cut)
    await f.books.profileExecution.setServicesOn(false)
    expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([])
    expect((await f.books.turnsTheAppCut.snapshot()).kept.cuts['service']?.state).toEqual({ ended: 'a-service' })
  })

  it.each(['row unreadable', 'ledger unreadable', 'two blocking pieces', 'only waiting'] as const)(
    'preserves service queue distinction: %s', async (mode) => {
      const f = await setup()
      const one = await f.conversation('service', true)
      f.give('service', mode === 'only waiting')
      if (mode === 'two blocking pieces') f.give('service')
      if (mode === 'row unreadable' || mode === 'ledger unreadable') {
        const read = f.store.piecesOwnedBy.bind(f.store)
        vi.spyOn(f.store, 'piecesOwnedBy').mockImplementation((owner, unread) => {
          unread?.in(owner)(mode === 'row unreadable' ? 0 : THE_WHOLE_LEDGER)
          return read(owner, unread)
        })
        expect(await f.books.profileExecution.queueOf('service')).toBeNull()
      } else {
        const queue = await f.books.profileExecution.queueOf('service')
        expect(queue?.blocking).toHaveLength(mode === 'two blocking pieces' ? 2 : 0)
      }
      await f.seedPending(one.cut)
      expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([])
      expect((await f.books.turnsTheAppCut.snapshot()).kept.cuts['service']?.state).toEqual({ ended: 'a-service' })
    },
  )

  it('accepts a known service only for its one actual blocking piece', async () => {
    const f = await setup()
    const one = await f.conversation('service', true)
    const piece = f.give('service')
    await f.seedPending(one.cut)
    expect(await f.books.profileExecution.servicePieceToContinue('service', [piece])).toBe(piece)
    expect(await f.books.profileExecution.servicePieceToContinue('service', ['other-piece'])).toBe(false)
    expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([
      { conversation: 'service', noticeId: one.cut.noticeId, piece },
    ])
  })

  it('discovers a captured crash candidate and binds its actual launched life and new notice', async () => {
    const f = await setup()
    const one = await f.conversation('ordinary')
    expect((await f.books.turnsTheAppCut.snapshot()).kept.cuts).toEqual({})
    const continuing = await f.books.turnsTheAppCut.reconcileLaunch([one.capture], 110, 110)
    expect(continuing).toHaveLength(1)
    expect(continuing[0]).toMatchObject({ conversation: 'ordinary', piece: null, noticeId: expect.any(String) })
    const saved = (await f.books.turnsTheAppCut.read()).cuts['ordinary']
    expect(saved).toMatchObject({ kind: 'crash', turn: one.turn.id, expected: 'fictional-account',
      noticeId: continuing[0]?.noticeId, state: 'pending', aPersonStartedIt: true })
  })

  it('returns no accepted continuation and retains previous owner state after a required save failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = await setup()
    const one = await f.conversation('ordinary')
    await f.seedPending(one.cut)
    const before = await f.books.turnsTheAppCut.snapshot()
    f.database.exec(`CREATE TRIGGER reject_cut BEFORE INSERT ON cut_turn
      BEGIN SELECT RAISE(ABORT, 'cut commit failed'); END`)
    expect(await f.books.turnsTheAppCut.reconcileLaunch([], 110, 110)).toEqual([])
    expect(await f.books.turnsTheAppCut.snapshot()).toEqual(before)
    expect(await f.books.turnsTheAppCut.read()).toEqual(before.kept)
  })
  it('uses current private service policy for program and limit cuts, without a captured allow flag', async () => {
    const f = await setup()
    const one = await f.conversation('service', true)
    const piece = f.give('service')
    const prior = await f.books.profileExecution.servicePieceToContinue('service', [])
    expect(prior).toBe(piece)
    await f.books.profileExecution.setServicesOn(false)
    const { at: _at, noticeId: _notice, ...liveCut } = one.cut
    const program = await f.books.turnsTheAppCut.recordProgramCut(liveCut)
    expect(program).toMatchObject({ record: { state: { ended: 'a-service' } }, piece: null })
    const limit = await f.books.turnsTheAppCut.recordLimitCut(liveCut, { resetsAt: 120 })
    expect(limit).toMatchObject({ record: { state: { ended: 'a-service' } }, piece: null })
  })

})
