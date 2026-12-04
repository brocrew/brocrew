import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowRoutes } from '../src/main/database/window-read-protocol'

// Card 359: the worker keeps what it derives from the whole work table and every routing while a
// reuse lineage lasts. Another connection's commit, even one that rewrites a row in place and so
// leaves the table's count and newest row as they were, makes the host's next read cold, and a cold
// read derives them again.
it('reads the routings and pairs again after another connection rewrites them in place', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fictional-whole-tables-'))
  const file = join(directory, 'fictional.sqlite')
  const db = openDatabase(file)
  applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
  const store = createSessionStore(db)
  for (const id of ['giver', 'asker', 'other'])
    store.adopt({
      id,
      provider: 'codex',
      sessionId: `fictional-${id}`,
      cwd: directory,
      profileId: 'fictional',
      createdAt: 1,
      updatedAt: 1,
    })
  // Each adopted conversation has its own root; the asker and the other hold none, so their pieces
  // pair with them.
  db.exec(`DELETE FROM work WHERE owner_session_id IN ('asker', 'other') AND parent_id IS NULL;
    INSERT INTO work (id, parent_id, number, owner_session_id, given_by_session_id, title, brief,
                      created_at)
      SELECT 'piece', id, 1, 'asker', 'giver', 'Fictional piece', 'Fictional brief', 2 FROM work
       WHERE owner_session_id = 'giver' AND parent_id IS NULL;
    INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
      VALUES ('routing', 'asker', 0, 1, 'request_routed',
              '{"type":"request_routed","parent":"giver","to":"the-parent"}', 3)`)
  const engine = new WindowReadEngine(file)
  const other = openDatabase(file)
  try {
    const pairs = (read: WindowRoutes) =>
      read.work!.namesUnder.map(([owner, piece]) => `${owner} ${piece}`).sort()
    const first = engine.read({ kind: 'routes' }) as WindowRoutes
    expect(first.work!.routedTo).toEqual([{ asker: 'asker', parent: 'giver' }])
    expect(pairs(first)).toContain('asker piece')
    const kept = engine.read({
      kind: 'routes',
      reuse: { token: first.cacheToken!, changed: [] },
    }) as WindowRoutes
    expect(kept.work!.routedTo).toEqual(first.work!.routedTo)

    other.exec(`UPDATE events SET payload = json_set(payload, '$.parent', 'other') WHERE id = 'routing';
      UPDATE work SET owner_session_id = 'other' WHERE id = 'piece'`)
    const cold = engine.read({ kind: 'routes' }) as WindowRoutes
    expect(cold.work!.routedTo).toEqual([{ asker: 'asker', parent: 'other' }])
    expect(pairs(cold)).toContain('other piece')
    expect(pairs(cold)).not.toContain('asker piece')
  } finally {
    engine.close()
    other.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
