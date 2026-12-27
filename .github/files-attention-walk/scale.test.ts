import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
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
    for (const count of [2_000]) {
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
            utimesSync(path, 1_700_000_000 + i, 1_700_000_000 + i)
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
          const comparable = answer.map(({ path, firstShownAt, changedShownAt, ...row }) => ({
            ...row,
            path: basename(path),
          }))
          digest = createHash('sha256').update(JSON.stringify(comparable)).digest('hex')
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
