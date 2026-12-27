import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as after } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { PersonDocuments } from '../src/main/runtime/person-documents'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'shown-files-probe-'))
  const db = openDatabase(join(root, 'workspace.sqlite'))
  applyMigrations(db, fileURLToPath(new URL('../src/main/db/migrations', import.meta.url)))
  const store = createSessionStore(db)
  const rows = store.personDocuments()
  let lookups = 0
  const documents = new PersonDocuments({
    store: () => rows,
    server: () => null,
    worksIn: () => ({ cwd: root, server: null }),
    idsOf: (id) => [id],
    conversationNow: (id) => {
      lookups++
      return store.recordedOne(id) === null ? null : id
    },
    tell: () => {},
    now: Date.now,
    changed: () => {},
    reveal: () => {},
    open: async () => '',
  })
  return {
    root,
    db,
    store,
    rows,
    documents,
    lookups: () => lookups,
    close() {
      db.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

it.runIf(process.env.SHOWN_PROBE === 'scale')(
  'measures synchronous work before the first file answer',
  async () => {
    for (const count of [2_000, 10_000]) {
      const f = fixture()
      try {
        const phases: Record<string, number> = {}
        const methods = f.documents as unknown as Record<string, (...args: unknown[]) => unknown>
        for (const name of ['placed', 'whoShowed', 'standing']) {
          const before = methods[name]!.bind(f.documents)
          methods[name] = (...args) => {
            const start = performance.now()
            try {
              return before(...args)
            } finally {
              phases[name] = performance.now() - start
            }
          }
        }
        const owners = Array.from({ length: 20 }, (_, i) => `fictional-${i}`)
        f.db.transaction(() => {
          for (const id of owners)
            f.store.create({
              id,
              provider: 'codex',
              cwd: f.root,
              approvalMode: 'ask',
              profileId: 'default',
            })
          for (let i = 0; i < count; i++) {
            const id = `document-${i}`
            const title = `Document ${i}`
            const path = join(f.root, `${id}.md`)
            writeFileSync(path, '# Fictional\n')
            f.rows.add({ id, path, title, about: null, addedAt: i, connection: null })
            f.store.append(
              owners[i % owners.length]!,
              i,
              {
                type: 'document_shown',
                document: id,
                title,
                path,
                form: 'markdown',
                name: `${id}.md`,
                opens: 'preview',
                server: null,
                isNew: true,
              },
              i,
            )
          }
        })()
        const rounds = []
        let digest = ''
        for (let round = 0; round < 10; round++) {
          const startLookups = f.lookups()
          const start = performance.now()
          const pending = f.documents.list()
          const synchronous = performance.now() - start
          const answer = await pending
          const elapsed = performance.now() - start
          const lookups = f.lookups() - startLookups
          expect(answer).toHaveLength(count)
          expect(
            answer.every((file) => file.updatedAt !== null && file.conversations.length === 1),
          ).toBe(true)
          const sorted = answer
            .map((file) => [file.id, file.title, file.shownAt, file.conversations])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
          digest = createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
          if (round >= 2) rounds.push({ synchronous, elapsed, lookups, ...phases })
        }
        console.log(
          'SHOWN_SCALE ' +
            JSON.stringify({ variant: process.env.SHOWN_VARIANT, count, digest, rounds }),
        )
      } finally {
        f.close()
      }
    }
  },
  120_000,
)

it.runIf(process.env.SHOWN_PROBE === 'share')(
  'shows whether a mounted share holds the list',
  async () => {
    const remote = process.env.SHOWN_REMOTE!
    const paused = process.env.SHOWN_PAUSE!
    const held = process.env.SHOWN_HELD!
    const f = fixture()
    try {
      const local = join(f.root, 'local.md')
      writeFileSync(local, '# Local unaffected\n')
      f.rows.add({
        id: 'remote',
        path: join(remote, 'uncached.md'),
        title: 'Remote',
        about: null,
        addedAt: 1,
        connection: null,
      })
      f.rows.add({
        id: 'local',
        path: local,
        title: 'Local',
        about: null,
        addedAt: 2,
        connection: null,
      })
      writeFileSync(paused, '')
      const start = performance.now()
      const reading = f.documents.list()
      const localRead = f.documents
        .read('local')
        .then((result) => ({ result, at: performance.now() - start }))
      const first = await Promise.race([reading, after(1_800, 'pending')])
      const listAt = performance.now() - start
      const localAnswer = await Promise.race([localRead, after(1_000, 'pending')])
      const heldTraffic = existsSync(held)
      const remoteAnswer = await Promise.race([f.documents.read('remote'), after(500, 'pending')])
      expect(first).toEqual([
        expect.objectContaining({ id: 'local', updatedAt: expect.any(Number) }),
        expect.objectContaining({ id: 'remote', updatedAt: null }),
      ])
      expect(remoteAnswer).toEqual({ ok: false, reason: 'unreadable' })
      unlinkSync(paused)
      await expect
        .poll(async () => (await f.documents.list()).find(({ id }) => id === 'remote')?.updatedAt, {
          timeout: 8_000,
        })
        .toEqual(expect.any(Number))
      const recovered = await f.documents.list()
      console.log(
        'SHOWN_SHARE ' +
          JSON.stringify({
            platform: process.platform,
            listAfter1800: first,
            listAt,
            heldTraffic,
            localAnswer,
            remoteAnswer,
            recovered,
            total: performance.now() - start,
          }),
      )
      expect(heldTraffic).toBe(true)
      expect(localAnswer).toMatchObject({ result: { ok: true, text: '# Local unaffected\n' } })
      expect(recovered.map(({ id }) => id).sort()).toEqual(['local', 'remote'])
      expect(recovered.every(({ updatedAt }) => updatedAt !== null)).toBe(true)
    } finally {
      if (existsSync(paused)) unlinkSync(paused)
      f.close()
    }
  },
  45_000,
)
