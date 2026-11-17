import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { MAX_DIGEST_SPAN_MS, WINDOW_WAS_CHOSEN } from '../src/shared/digest'
import { createSqliteDigestReader } from '../src/main/database/sqlite/ledger/digest-reading'
import type { LedgerDigest } from '../src/main/database/ledger'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const from = 100
const to = 200

describe('the complete digest read belongs to one async database operation', () => {
  let db: AppDatabase
  let store: SessionStore
  let digest: LedgerDigest

  beforeEach(() => {
    db = openDatabase(':memory:')
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    for (const id of ['busy', 'quiet']) {
      store.create({
        id, provider: 'codex', cwd: `/fictional-digest/${id}`,
        approvalMode: 'ask', profileId: 'fictional',
      })
    }
    db.prepare('UPDATE agent_identity SET display_name = ? WHERE slug = ?').run(
      'Fictional Agent', 'fictional',
    )
    digest = createSqliteDigestReader(store)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (db.open) db.close()
  })

  function claim(ordinal: number, text: string): void {
    store.append('busy', ordinal, {
      type: 'work_replied', piece: `fictional-${ordinal}`,
      outcome: 'done', summary: text, resources: [],
    }, 110 + ordinal)
  }

  it('keeps covered sessions distinct from opened ledgers and unheld conversations', async () => {
    claim(0, 'First claim')
    store.append('quiet', 0, { type: 'turn', state: 'completed' }, from - 1)
    store.adopt({
      id: 'stranger', provider: 'claude', sessionId: 'fictional-provider',
      cwd: '/fictional-stranger', profileId: null, createdAt: 1, updatedAt: 1,
    })
    const result = await digest.read(from, to)
    expect(result.window).toEqual({ from, to })
    expect(result.limit.says).toBe(WINDOW_WAS_CHOSEN)
    expect(result.digest.sessions).toBe(1)
    expect(result.digest.read.ledgers).toBe(2)
    expect(result.heldByNoAgent).toBe(1)
    expect(result.digest.lines.filter((line) => line.register === 'claimed')).toMatchObject([
      { saidBy: 'Fictional Agent', text: expect.stringContaining('First claim') },
    ])
  })

  it('reads one roster and one identity per answer, and a rename is visible on the next read', async () => {
    claim(0, 'First claim')
    claim(1, 'Second claim')
    const roster = vi.spyOn(store, 'agentIdentities')
    const identity = vi.spyOn(store, 'identityOf')
    expect((await digest.read(from, to)).digest.lines.filter(
      (line) => line.register === 'claimed',
    ).map((line) => line.saidBy)).toEqual(['Fictional Agent', 'Fictional Agent'])
    expect(roster).toHaveBeenCalledOnce()
    expect(identity).toHaveBeenCalledOnce()
    db.prepare('UPDATE agent_identity SET display_name = ? WHERE slug = ?').run(
      'Renamed Agent', 'fictional',
    )
    expect((await digest.read(from, to)).digest.lines.filter(
      (line) => line.register === 'claimed',
    ).map((line) => line.saidBy)).toEqual(['Renamed Agent', 'Renamed Agent'])
  })

  it('rejects invalid windows before opening the roster or ledger read', async () => {
    const roster = vi.spyOn(store, 'agentIdentities')
    const read = vi.spyOn(store, 'digestWindow')
    await expect(digest.read(to, from)).rejects.toThrow('a digest window must end after it starts')
    await expect(digest.read(0, MAX_DIGEST_SPAN_MS + 1)).rejects.toThrow('span at most')
    expect(roster).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    await expect(digest.read(0, MAX_DIGEST_SPAN_MS)).resolves.toMatchObject({
      window: { from: 0, to: MAX_DIGEST_SPAN_MS },
    })
  })

  it('keeps an unreadable retained row visible in the read and gap accounting', async () => {
    db.prepare(`INSERT INTO events
      (id, session_id, generation, ordinal, type, payload, created_at)
      VALUES ('torn', 'busy', 0, 0, 'work_replied', '{', 110)`).run()
    const result = await digest.read(from, to)
    expect(result.digest.read.rowsUnread).toBe(1)
    expect(result.digest.sessions).toBe(0)
    expect(result.digest.gaps).toContainEqual(expect.objectContaining({ kind: 'source-unreadable' }))
  })

  it('retains skipped-ledger accounting when a name cannot be read', async () => {
    claim(0, 'Unreadable speaker')
    vi.spyOn(store, 'identityOf').mockImplementation(() => { throw new Error('fictional name failure') })
    const result = await digest.read(from, to)
    expect(result.digest.read.ledgersSkipped).toBe(1)
    expect(result.digest.lines).toEqual([])
    expect(result.digest.gaps).toContainEqual(expect.objectContaining({ kind: 'source-skipped' }))
  })

  it('uses the existing high-resolution read boundary and rounding', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(10).mockReturnValueOnce(10.25)
    expect((await digest.read(from, to)).cost).toEqual({ totalMs: 0.25 })
  })

  it('rejects a closed database rather than answering an empty successful digest', async () => {
    db.close()
    await expect(digest.read(from, to)).rejects.toThrow()
  })
})
