import { readOfferedResource } from './lib/read-offered-resource'
import { callOn } from './helpers/call-tool'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { keepResource, resourcesRoot } from '../src/main/resources/resources'
import { RESOURCE_ROLES } from '../src/shared/documents'
import { PIECE_EVENT_TYPES } from '../src/shared/tasks'
import {
  installReplyKeepsFilesFixture,
  migrationsFolder,
  userData,
  root,
  db,
  store,
  tick,
  ledger,
  workWasGiven,
  taskOf,
  reply,
  wrote,
  keptHashes,
  shaOf,
} from './helpers/a-reply-keeps-files-fixture'

describe('D-016b · a reply keeps the files it was handed exactly as they were', () => {
  installReplyKeepsFilesFixture()

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §1 · what a reply keeps
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§1 · what a reply keeps', () => {
    it('a reply keeps every file byte for byte, and the row’s hash and size are of exactly those bytes', async () => {
      const { worker, task } = await workWasGiven()
      // The control is a plain LF-only ASCII file, in the same call: a failure on the other three is
      // about THEIR bytes and not about the path.
      const sources = [
        { name: 'plain.md', bytes: Buffer.from('one\ntwo\n', 'utf8') },
        {
          name: 'crlf.md',
          bytes: Buffer.concat([
            Buffer.from([0xef, 0xbb, 0xbf]),
            Buffer.from('Titre\r\n\r\nligne un\r\nligne deux\r\n', 'utf8'),
          ]),
        },
        { name: 'accents.md', bytes: Buffer.from('Résumé — café — 日本語\n', 'utf8') },
        {
          name: 'pixel.png',
          bytes: Buffer.from([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x0d, 0x0a,
          ]),
        },
      ]
      // Premise: the fixtures are the kind that tell a byte count from a character count, and one of
      // them is not text at all.
      const accents = sources[2]
      const pixel = sources[3]
      expect(accents?.bytes.length).toBeGreaterThan(
        [...(accents?.bytes.toString('utf8') ?? '')].length,
      )
      expect(() => new TextDecoder('utf-8', { fatal: true }).decode(pixel?.bytes)).toThrow()
      const paths = sources.map((one) => wrote(one.name, one.bytes))

      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'the files, untouched',
        resource_paths: paths,
      })
      expect(landed.outcome, JSON.stringify(landed)).toBe('ok')
      const ids = landed.resources as string[]
      expect(ids).toHaveLength(sources.length)
      writeFileSync(paths[0]!, 'changed after handover')
      renameSync(paths[1]!, join(root, 'moved.md'))
      rmSync(paths[2]!)

      for (const [index, source] of sources.entries()) {
        const row = store.resource(ids[index] as string)
        expect(row, source.name).not.toBeNull()
        expect(row?.name, source.name).toBe(source.name)
        expect(row?.sha256, source.name).toBe(shaOf(source.bytes))
        // A Buffer length, never a string length: it differs from the character count for the
        // multi-byte file and for the file that is not UTF-8.
        expect(row?.bytes, source.name).toBe(source.bytes.length)
        expect(row?.piece, source.name).toBe(task)
        expect(row?.addedBy, source.name).toBe(worker)
        const kept = readFileSync(join(resourcesRoot(userData), row?.sha256 ?? '', source.name))
        expect(kept.equals(source.bytes), `${source.name} was kept as it was`).toBe(true)
      }
      expect(keptHashes()).toEqual(sources.map((one) => shaOf(one.bytes)).sort())
    })

    it('a resource a reply hands in is made, and one written as an input reads back as an input', async () => {
      const { worker, pmTools, task } = await workWasGiven()
      const replied = Buffer.from('# what I made\n', 'utf8')
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'made a file',
        resource_paths: [wrote('made.md', replied)],
      })
      expect(landed.outcome, JSON.stringify(landed)).toBe('ok')
      const madeId = (landed.resources as string[])[0] as string

      // The row written as an input, through the store's own door, beside the reply's.
      const given = Buffer.from('# what I was given\n', 'utf8')
      const givenHash = shaOf(given)
      expect(
        keepResource(resourcesRoot(userData), {
          bytes: given,
          sha256: givenHash,
          name: 'brief.md',
        }),
      ).toMatchObject({
        ok: true,
      })
      const inputRow = store.addResource(
        {
          piece: task,
          role: 'input',
          // ⚑ D-026 · every kept file has a title: the one its own bytes give.
          title: 'what I was given',
          summary: null,
          name: 'brief.md',
          sha256: givenHash,
          bytes: given.length,
          addedBy: worker,
        },
        tick(),
      )

      // Both words are choices: 'made' is not the only word the column admits.
      expect(RESOURCE_ROLES).toContain('input')
      expect(RESOURCE_ROLES).toContain('made')

      expect(store.resource(madeId)?.role).toBe('made')
      const readMade = await callOn(pmTools, 'read_document', { resource: madeId })
      expect(readMade.outcome, JSON.stringify(readMade)).toBe('ok')
      expect(readMade.role).toBe('made')
      expect(readMade.sha256).toBe(shaOf(replied))

      // The same reader over the input row: the reply's 'made' is the door's choice, not a constant
      // the reader prints.
      expect(store.resource(inputRow.resource)?.role).toBe('input')
      const readInput = await callOn(pmTools, 'read_document', { resource: inputRow.resource })
      expect(readInput.outcome, JSON.stringify(readInput)).toBe('ok')
      expect(readInput.role).toBe('input')
      expect(readInput.sha256).toBe(givenHash)
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §2 · what a reply may hand in, and what a refusal leaves behind
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§2 · what a reply may hand in, and what a refusal leaves behind', () => {
    it('keeps all eleven files in the reply receipt and durable report', async () => {
      const { pm, worker, task } = await workWasGiven()
      const paths = Array.from({ length: 11 }, (_, index) =>
        wrote(`f${index + 1}.md`, `file number ${index + 1}\n`),
      )
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'eleven files',
        resource_paths: paths,
      })
      expect(landed.outcome, JSON.stringify(landed)).toBe('ok')
      expect(landed.resources).toHaveLength(11)
      expect(keptHashes()).toHaveLength(11)
      expect(store.resourcesOf(task)).toHaveLength(11)
      const recorded = ledger(worker).find((event) => event.type === 'work_replied')
      expect(recorded?.resources).toEqual(landed.resources)
      expect(ledger(pm)).toContainEqual(
        expect.objectContaining({
          work: expect.objectContaining({ piece: task, resources: landed.resources }),
        }),
      )
      expect(taskOf(worker, task)?.state).toBe('answered')
    })

    it('a reply refused on its last file keeps nothing of the files before it', async () => {
      const { worker, task } = await workWasGiven()
      const a = wrote('a.md', 'alpha\n')
      const b = wrote('b.md', 'beta\n')
      const c = join(root, 'c.md')
      const call = () =>
        reply(worker, {
          piece: task,
          outcome: 'done',
          summary: 'three files, the last one missing',
          resource_paths: [a, b, c],
        })

      const refused = await call()
      expect(refused.outcome).toBe('refused')
      expect(refused.rail).toBe('resource-unreadable')
      // Every file is read before any is kept: neither a's nor b's hash directory exists.
      expect(keptHashes()).toEqual([])
      expect(store.resourcesOf(task)).toEqual([])
      expect(taskOf(worker, task)?.state).toBe('working')
      expect(ledger(worker).some((event) => event.type === 'work_replied')).toBe(false)

      // Creating the missing file makes the identical call land.
      writeFileSync(c, 'gamma\n')
      const landed = await call()
      expect(landed.outcome, JSON.stringify(landed)).toBe('ok')
      expect(landed.resources as string[]).toHaveLength(3)
      expect(keptHashes()).toEqual(
        ['alpha\n', 'beta\n', 'gamma\n'].map((text) => shaOf(Buffer.from(text))).sort(),
      )
      expect(store.resourcesOf(task)).toHaveLength(3)
    })

    it('a file that cannot be kept refuses the reply naming that file, and the same reply lands once the way is clear', async () => {
      const { worker, task } = await workWasGiven()
      const firstBytes = Buffer.from('alpha\n')
      const secondBytes = Buffer.from('beta\n')
      const first = wrote('first.md', firstBytes)
      const second = wrote('second.md', secondBytes)
      // Somebody else already stands on the name the second file would be kept at.
      const planted = join(resourcesRoot(userData), shaOf(secondBytes))
      mkdirSync(planted, { recursive: true })
      writeFileSync(join(planted, 'second.md'), 'somebody else wrote this\n')
      const call = () =>
        reply(worker, {
          piece: task,
          outcome: 'done',
          summary: 'two files, one of them blocked',
          resource_paths: [first, second],
        })

      const refused = await call()
      expect(refused.outcome).toBe('refused')
      expect(refused.rail).toBe('resource-could-not-be-kept')
      expect(refused.detail).toEqual({ problem: 'something-else-is-at-that-name', path: second })
      expect((refused.detail as { path: string }).path).not.toBe(first)
      // What stood there is untouched, and nothing was recorded. Whether the first file was left
      // kept is not asserted: the module calls that harmless, and it is not a promise.
      expect(readFileSync(join(planted, 'second.md'), 'utf8')).toBe('somebody else wrote this\n')
      expect(store.resourcesOf(task)).toEqual([])
      expect(taskOf(worker, task)?.state).toBe('working')
      expect(ledger(worker).some((event) => event.type === 'work_replied')).toBe(false)

      // One fact over: the way is clear, and the identical call lands. The first file, possibly kept
      // by the failed attempt, is not duplicated: the same bytes at the same name is a success.
      rmSync(planted, { recursive: true, force: true })
      const landed = await call()
      expect(landed.outcome, JSON.stringify(landed)).toBe('ok')
      expect(landed.resources as string[]).toHaveLength(2)
      expect(keptHashes()).toEqual([shaOf(firstBytes), shaOf(secondBytes)].sort())
      expect(readFileSync(join(resourcesRoot(userData), shaOf(firstBytes), 'first.md'))).toEqual(
        firstBytes,
      )
      expect(readFileSync(join(resourcesRoot(userData), shaOf(secondBytes), 'second.md'))).toEqual(
        secondBytes,
      )
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §3 · the writer's own guard
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§3 · the writer’s own guard', () => {
    it('the writer keeps only a lowercase sha-256 and a one-segment name, and writes nothing for anything else', () => {
      // Through the reply door the hash and the name always come from the app's own hash and a
      // basename, so only a direct call reaches this guard.
      const dir = mkdtempSync(join(tmpdir(), 'brobot2-keeps-writer-'))
      try {
        const kept = join(dir, 'resources')
        const bytes = Buffer.from('the answer\n')
        const good = shaOf(bytes)
        const listing = (): string[] => (existsSync(kept) ? readdirSync(kept) : [])

        // A hash that is not a hash, and one in the wrong case: refused, and no directory was made.
        expect(keepResource(kept, { bytes, sha256: 'not-a-hash', name: 'a.md' })).toEqual({
          ok: false,
          problem: 'write-failed',
        })
        expect(listing()).toEqual([])
        expect(keepResource(kept, { bytes, sha256: good.toUpperCase(), name: 'a.md' })).toEqual({
          ok: false,
          problem: 'write-failed',
        })
        expect(listing()).toEqual([])

        const source = join(dir, 'a.md')
        writeFileSync(source, bytes)
        const offered = readOfferedResource(source)
        if (!offered.ok) throw new Error('Could not read source fixture')
        // A same-length change between capture and save must fall back to the captured bytes.
        writeFileSync(source, Buffer.alloc(bytes.length, 'x'))
        expect(keepResource(kept, offered)).toMatchObject({ ok: true })
        expect(readFileSync(join(kept, good, 'a.md'))).toEqual(bytes)
        expect(keepResource(kept, { bytes, sha256: good, name: 'a.md' })).toMatchObject({
          ok: true,
          created: false,
        })
        expect(listing()).toEqual([good])

        // A name that is not one path segment: refused, and nothing escaped the hash directory.
        for (const name of ['../escape.md', '..', '.', '', 'a\0b.md']) {
          expect(keepResource(kept, { bytes, sha256: good, name }), JSON.stringify(name)).toEqual({
            ok: false,
            problem: 'write-failed',
          })
        }
        expect(existsSync(join(dir, 'escape.md'))).toBe(false)
        expect(existsSync(join(kept, 'escape.md'))).toBe(false)
        expect(listing()).toEqual([good])
        expect(readdirSync(join(kept, good))).toEqual(['a.md'])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §4 · the schema
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§4 · the schema refuses what this app never writes', () => {
    it('events_work_idx lists exactly the seven piece events, and the store’s piece read is served by it', () => {
      const indexSql = (name: string): string | undefined =>
        (
          db
            .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
            .get(name) as { sql: string } | undefined
        )?.sql
      const ddl = indexSql('events_work_idx')
      expect(ddl).toBeDefined()
      const listed = (ddl?.match(/'work_[a-z_]+'/g) ?? []).map((word) => word.replace(/'/g, ''))

      // Both ways, in the index's own order: none missing, none extra.
      expect(PIECE_EVENT_TYPES).toHaveLength(7)
      expect(listed).toEqual([...PIECE_EVENT_TYPES])
      expect(ddl).toContain('WHERE')

      // The control: an index that must not be narrowed to the piece events is still whole.
      const whole = indexSql('events_session_idx')
      expect(whole).toBeDefined()
      expect(whole).not.toContain('WHERE')

      // The store's minimum-ordinal shape, with the seven words spelled out beside the one asked
      // for: SQLite uses a partial index only for a WHERE that implies the index's own.
      const plan = (words: readonly string[]): string =>
        (
          db
            .prepare(
              `EXPLAIN QUERY PLAN SELECT min(ordinal) FROM events
                WHERE session_id = 's' AND +generation = 0
                  AND type IN (${words.map((word) => `'${word}'`).join(', ')})
                  AND type = 'work_given'`,
            )
            .all() as { detail: string }[]
        )
          .map((row) => row.detail)
          .join('\n')
      expect(plan(PIECE_EVENT_TYPES)).toContain('events_work_idx')
      // One word fewer and the read is no longer served by it: the plan tells the two apart.
      expect(plan(PIECE_EVENT_TYPES.slice(0, -1))).not.toContain('events_work_idx')
    })

    it('the resource table refuses a role, a hash and a size this app never writes', async () => {
      const { worker, task } = await workWasGiven()
      const landed = await reply(worker, {
        piece: task,
        outcome: 'done',
        summary: 'a file, so a piece has a resource',
        resource_paths: [wrote('one.md', 'one\n')],
      })
      expect(landed.outcome, JSON.stringify(landed)).toBe('ok')
      const workId = (
        db.prepare('SELECT work_id FROM work_resource LIMIT 1').get() as {
          work_id: string
        }
      ).work_id
      const insert = (id: string, role: string, sha: string, bytes: number) =>
        db
          .prepare(
            'INSERT INTO work_resource (id, work_id, role, name, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run(id, workId, role, 'x.md', sha, bytes, 1)
      const count = (): number =>
        (db.prepare('SELECT count(*) AS n FROM work_resource').get() as { n: number }).n

      // The positives first: each refusal below is about ONE column's value, the rest of the row valid.
      expect(() => insert('res_ok1', 'input', 'a'.repeat(64), 1)).not.toThrow()
      expect(() => insert('res_ok2', 'made', '0123456789abcdef'.repeat(4), 1)).not.toThrow()
      expect(count()).toBe(3)

      expect(() => insert('res_a1', 'draft', 'a'.repeat(64), 1)).toThrow('work_resource_role_ck')
      // An uppercase hash, a short one, and one with a character outside 0-9a-f.
      expect(() => insert('res_a2', 'made', 'A'.repeat(64), 1)).toThrow('work_resource_sha256_ck')
      expect(() => insert('res_a3', 'made', 'a'.repeat(63), 1)).toThrow('work_resource_sha256_ck')
      expect(() => insert('res_a4', 'made', `${'a'.repeat(63)}g`, 1)).toThrow(
        'work_resource_sha256_ck',
      )
      expect(() => insert('res_empty', 'made', shaOf(Buffer.alloc(0)), 0)).not.toThrow()
      expect(() => insert('res_a5', 'made', 'a'.repeat(64), -1)).toThrow('work_resource_bytes_ck')
      expect(count()).toBe(4)
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §5 · a database the previous build made
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§5 · a database the previous build made', () => {
    it('a database the previous build made is refused and left exactly as it was, while a new file migrates', () => {
      const oldPath = join(userData, 'old.sqlite')
      const old = openDatabase(oldPath)
      try {
        // 1790366221584 is the stamp of the last migration the previous build applied.
        old.exec(`
          CREATE TABLE "__drizzle_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at NUMERIC);
          INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES ('an-older-build', 1790366221584);
          CREATE TABLE provider_session (id TEXT PRIMARY KEY, note TEXT);
          INSERT INTO provider_session VALUES ('sess_old', 'kept');
          CREATE TABLE events (id TEXT PRIMARY KEY, note TEXT);
          INSERT INTO events VALUES ('evt_old', 'kept');
        `)
        const snapshot = (): unknown[] => [
          old.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all(),
          old.prepare('SELECT * FROM __drizzle_migrations').all(),
          old.prepare('SELECT * FROM provider_session').all(),
          old.prepare('SELECT * FROM events').all(),
        ]
        const before = snapshot()

        // The message is not asserted: the migrator may wrap the database's own.
        expect(() => applyMigrations(old, migrationsFolder)).toThrow()
        expect(snapshot()).toEqual(before)
        // The migration rolled back whole: a table it creates before the clash is not there.
        const names = (
          old.prepare('SELECT name FROM sqlite_master').all() as { name: string }[]
        ).map((row) => row.name)
        expect(names).not.toContain('agent_identity')
        expect(names).not.toContain('work')
        // ⚑ **D-042** · nor the second migration's table: nothing after the clash ran either.
        expect(names).not.toContain('provider_model_setting')
      } finally {
        old.close()
      }

      // One fact over: the same folder and the same call on a brand-new file. Only the history differs.
      const fresh = openDatabase(join(userData, 'new.sqlite'))
      try {
        expect(() => applyMigrations(fresh, migrationsFolder)).not.toThrow()
        const names = (
          fresh.prepare('SELECT name FROM sqlite_master').all() as { name: string }[]
        ).map((row) => row.name)
        for (const table of [
          'work',
          'work_resource',
          'work_sequence',
          'events',
          'agent_identity',
          // ⚑ **D-042** · `0001_the_model_list.sql`'s table — the second migration really ran.
          'provider_model_setting',
          // ⚑ `0003_the_api_keys.sql`'s table — the fourth ran too.
          'provider_api_key',
        ]) {
          expect(names, table).toContain(table)
        }
        // ⚑ **D-042 · two migrations now** — `0000_the_tree` and `0001_the_model_list` — and a
        // brand-new file records both.
        // ⚑ **D-050 · three** — `0002_no_agent_limit` too, and a brand-new file records all three.
        // ⚑ **Four** — `0003_the_api_keys` too.
        // ⚑ **Five** — `0004_no_stream_fragments` too, which removes rows and creates no table.
        // ⚑ **Six** — `0005_the_fold_index` too, which creates an index and no table.
        // ⚑ **Seven** — `0006_the_inventory_index` too, which creates an index and no table.
        // ⚑ **Eight** — `0007_the_mcp_request_index` too, which creates an index and no table.
        // ⚑ **Ten** — `0009_the_fold_index_ends_passed_up_questions` too, which recreates an index
        // and creates no table.
        // The legacy stall cut adds one migration and preserves the same resource schema.
        expect(
          (fresh.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get() as { n: number })
            .n,
        ).toBe(
          (
            JSON.parse(readFileSync(join(migrationsFolder, 'meta/_journal.json'), 'utf8')) as {
              entries: unknown[]
            }
          ).entries.length,
        )
      } finally {
        fresh.close()
      }
    })
  })
})
