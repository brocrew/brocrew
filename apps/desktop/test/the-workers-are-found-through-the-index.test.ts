import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'

/**
 * A worker's birth is the first row of its conversation. The workers are found through the index
 * that leads with the type; before, the first row of every child conversation was read. Both name
 * the same workers in the same order.
 */
let world: AServiceWorld
beforeEach(() => {
  world = aServiceWorld()
})
afterEach(async () => {
  await world.cleanUp()
})

/** The walk over every child conversation, as it was. */
const byWalking = () =>
  (
    world.db
      .prepare(
        `SELECT s.id, e.type FROM (SELECT id FROM provider_session
                                    WHERE parent_session_id IS NOT NULL ORDER BY id) AS s
           LEFT JOIN events AS e INDEXED BY events_session_ordinal_uq
             ON e.session_id = s.id AND e.generation = 0 AND e.ordinal = 0
          ORDER BY s.id`,
      )
      .all() as { id: string; type: string | null }[]
  )
    .filter((one) => one.type === 'worker_registered')
    .map((one) => one.id)

function aWorldOfConversations(count: number) {
  const { id: identity, createdAt: identityCreatedAt } = world.anAgent('document-reader', 'normal')
  const create = (id: string, parentSessionId?: string) =>
    world.store.create({
      id,
      provider: 'codex',
      cwd: world.folder,
      approvalMode: 'ask',
      profileId: 'document-reader',
      ...(parentSessionId === undefined ? {} : { parentSessionId }),
    })
  const insert = world.db.prepare(
    `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
  )
  const row = (id: string, generation: number, ordinal: number, type: string, more = {}) =>
    insert.run(
      `${id}-${generation}-${ordinal}`,
      id,
      generation,
      ordinal,
      type,
      JSON.stringify({ type, ...more }),
    )
  const birth = { identity, identityCreatedAt, giver: 'giver' }
  create('giver')
  world.db.prepare("DELETE FROM events WHERE session_id = 'giver'").run()
  // Neither is a birth: it has no parent.
  row('giver', 0, 0, 'worker_registered', { ...birth, number: 1 })
  let seed = 2776
  for (let n = 0; n < count; n += 1) {
    seed = (seed * 48271) % 2147483647
    const id = `child-${seed}`
    create(id, 'giver')
    world.db.prepare('DELETE FROM events WHERE session_id = ?').run(id)
    const kind = seed % 7
    if (kind === 0) row(id, 0, 0, 'worker_registered', { ...birth, number: n + 1 })
    else if (kind === 1) row(id, 1, 0, 'worker_registered', { ...birth, number: n + 1 })
    else if (kind === 2) row(id, 0, 1, 'worker_registered', { ...birth, number: n + 1 })
    else if (kind !== 3) row(id, 0, 0, 'launched')
  }
  world.db.prepare('UPDATE provider_session SET agent_identity_id = ?').run(identity)
}

it('names the workers the walk over all conversations named, in the same order', () => {
  aWorldOfConversations(1_200)
  const walked = byWalking()
  expect(walked.length).toBeGreaterThan(100)
  expect(world.store.workersBorn().map((one) => one.conversation)).toEqual(walked)
})

it('reads the first row of no other conversation', () => {
  const prepare = vi.spyOn(world.db, 'prepare')
  createSessionStore(world.db, () => 1)
  const births = prepare.mock.calls
    .map(([sql]) => sql)
    .filter((sql) => sql.includes('AS identityCreatedAt'))
  prepare.mockRestore()
  expect(births).toHaveLength(1)
  const plan = world.db.prepare(`EXPLAIN QUERY PLAN ${births[0]!}`).all() as { detail: string }[]
  expect(plan[0]!.detail).toBe('SEARCH e USING INDEX events_kind_owner_idx (type=?)')
  expect(plan.map((one) => one.detail).join('\n')).not.toContain('TEMP B-TREE')
})
