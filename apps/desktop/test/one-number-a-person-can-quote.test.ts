import { ToolWatchingResumeRuntime as ToolWatchingRuntime } from './lib/provider-double'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { AgentToolset } from '@brobot2/runtime'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { callOn } from './helpers/call-tool'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

describe('one number a person can quote', () => {
  const world = aToolWatchingWorld({
    prefix: 'one-number',
    clockStart: 8_000_000,
    runtime: ToolWatchingRuntime,
  })
  const { tick, personOpens, bringIdentityIntoBeing, theToolsetJustHandedOut } = world

  /** A PM in a window, and a `worker` it can give work to. */
  const aPm = async (): Promise<{ pm: string; pmTools: AgentToolset }> => {
    await bringIdentityIntoBeing('worker')
    const pm = await personOpens('pm')
    return { pm, pmTools: theToolsetJustHandedOut() }
  }

  const giveWork = async (
    pmTools: AgentToolset,
    title: string,
  ): Promise<{ piece: string; label: string; worker: string }> => {
    const given = await callOn(pmTools, 'give_work', {
      to: 'new',
      conversation_title: title,
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'worker',
      title,
      brief: title,
    })
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    return {
      piece: given.piece as string,
      label: given.label as string,
      worker: given.agent as string,
    }
  }

  describe('a bare number names one piece under its parent', () => {
    it('a number taken under a piece is never reissued', async () => {
      const { pm, pmTools } = await aPm()
      const pmRoot = world.store.rootOf(pm)
      if (pmRoot === null) throw new Error('the PM holds no root')
      expect(world.store.numberUnder(pmRoot.piece)).toBe(1)
      const given = await giveWork(pmTools, 'work')
      expect(given.label).toBe(`${pmRoot.label}.2`)
      expect(world.store.piecesOwnedBy(given.worker).map((piece) => piece.label)).toEqual([
        `${pmRoot.label}.2`,
      ])
    })
  })

  describe('the pieces are still a function of the ledger, with the `work` table beside them', () => {
    it('the ledger rows alone reproduce every piece, in a database whose `work` table is empty', async () => {
      // ⛔ **The demonstration that diverges.** The owner's ledger is copied into a fresh database
      // and the same rows are derived, while the table that could have been where a piece was
      // really kept is asserted empty in the copy.
      const { pmTools } = await aPm()
      const { worker } = await giveWork(pmTools, 'the work')
      const expected = world.store.piecesOwnedBy(worker)
      expect(expected).toHaveLength(1)

      const fresh = openDatabase(join(world.userData, 'ledger-only.sqlite'))
      try {
        applyMigrations(fresh, migrationsFolder)
        fresh
          .prepare(
            `INSERT INTO provider_session (id, provider, cwd, status, created_at, updated_at)
             VALUES (?, 'claude', '/tmp/anywhere', 'idle', 1, 1)`,
          )
          .run(worker)
        const insert = fresh.prepare(
          `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, generation)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        const rows = world.db
          .prepare(
            'SELECT id, ordinal, type, payload, created_at, generation FROM events WHERE session_id = ? ORDER BY ordinal',
          )
          .all(worker) as {
          id: string
          ordinal: number
          type: string
          payload: string
          created_at: number
          generation: number
        }[]
        for (const row of rows) {
          insert.run(
            row.id,
            worker,
            row.ordinal,
            row.type,
            row.payload,
            row.created_at,
            row.generation,
          )
        }

        // ⚑ **The control that the copy is not vacuous**: the piece tables hold nothing, so a
        // reader that consulted one would have nothing to consult — while the original holds the
        // row the give wrote.
        for (const table of ['work', 'work_sequence', 'work_resource']) {
          expect(
            fresh.prepare(`SELECT count(*) AS n FROM ${table}`).get(),
            `${table} was copied, so this proves nothing`,
          ).toEqual({ n: 0 })
        }
        expect(
          world.db.prepare('SELECT count(*) AS n FROM work WHERE owner_session_id = ?').get(worker),
        ).toEqual({ n: 1 })

        const rebuilt = createSessionStore(fresh, tick)
        expect(rebuilt.piecesOwnedBy(worker)).toEqual(expected)
      } finally {
        fresh.close()
      }
    })
  })
})
