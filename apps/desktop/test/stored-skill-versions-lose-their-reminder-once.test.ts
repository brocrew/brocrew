import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { verifyBuiltInSkills } from '../src/main/skills/built-in-catalogue'
import { SqliteSkillCatalogue } from '../src/main/skills/catalogue-store'
import { BUILT_IN_SKILL_NAMES } from '../src/shared/built-in-skills'

const root = dirname(fileURLToPath(import.meta.url))
const migrations = join(root, '../src/main/db/migrations')
const resources = join(root, '../resources/built-in-skills')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const folders: string[] = []
let db: AppDatabase | undefined

afterEach(() => {
  db?.close()
  db = undefined
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A database at the schema before the reminder was retired. */
function anOlderDatabase(): AppDatabase {
  const folder = mkdtempSync(join(tmpdir(), 'fictional-skill-reminder-'))
  folders.push(folder)
  const older = join(folder, 'older-migrations')
  mkdirSync(join(older, 'meta'), { recursive: true })
  const journal = JSON.parse(readFileSync(join(migrations, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[]
  }
  const target = journal.entries.findIndex(
    (entry) => entry.tag === '0035_skill_versions_without_reminder',
  )
  expect(target).toBeGreaterThan(0)
  const prior = { ...journal, entries: journal.entries.slice(0, target) }
  for (const entry of prior.entries)
    copyFileSync(join(migrations, `${entry.tag}.sql`), join(older, `${entry.tag}.sql`))
  writeFileSync(join(older, 'meta/_journal.json'), JSON.stringify(prior))
  const opened = openDatabase(join(folder, 'fictional.sqlite'))
  applyMigrations(opened, older)
  return opened
}

/** One stored version as an older build wrote it, with or without a reminder. */
function aStoredVersion(
  database: AppDatabase,
  origin: 'person' | 'built-in',
  name: string,
  reminder: string | null,
): string {
  const description = 'Check a fictional recipe.'
  const body = `---\nname: ${name}\ndescription: ${description}\n---\n\nCheck the flour.\n`
  const metadata = JSON.stringify({
    name,
    description,
    ...(reminder === null ? {} : { reminder }),
    path: `${name}/SKILL.md`,
    bytes: Buffer.byteLength(body),
    sha256: digest(body),
    version: 'v1',
    origin: { kind: origin },
    alias: name,
    requirement: null,
  })
  const id = `${origin}/${name}`
  database
    .prepare(
      'INSERT INTO skill_version (id, skill_id, version_key, metadata, body, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(`${id}@v1`, id, 'v1', metadata, body, digest(body), Buffer.byteLength(body), 1)
  database
    .prepare('INSERT INTO skill_current (id, alias, current_version, active) VALUES (?, ?, ?, 1)')
    .run(id, name, `${id}@v1`)
  return metadata
}

const metadataOf = (database: AppDatabase, id: string): string =>
  (
    database.prepare('SELECT metadata FROM skill_version WHERE skill_id = ?').get(id) as {
      metadata: string
    }
  ).metadata

it('drops the reminder from every stored version once, and changes nothing else', () => {
  db = anOlderDatabase()
  const person = aStoredVersion(db, 'person', 'recipe-check', 'Check quantities.')
  const plain = aStoredVersion(db, 'person', 'bread-check', null)
  aStoredVersion(db, 'built-in', 'delegate', 'Before handoff: one fitting owner.')

  applyMigrations(db, migrations)

  const rest = JSON.parse(person) as Record<string, unknown>
  delete rest.reminder
  expect(JSON.parse(metadataOf(db, 'person/recipe-check'))).toEqual(rest)
  expect(metadataOf(db, 'person/recipe-check')).not.toContain('reminder')
  expect(metadataOf(db, 'built-in/delegate')).not.toContain('reminder')
  // A version that never had one is untouched, byte for byte.
  expect(metadataOf(db, 'person/bread-check')).toBe(plain)

  // The versions are immutable again.
  expect(() =>
    db!
      .prepare("UPDATE skill_version SET metadata = '{}' WHERE skill_id = ?")
      .run('person/bread-check'),
  ).toThrow('immutable skill version')

  // Running the migrations again finds nothing left to do.
  const after = metadataOf(db, 'person/recipe-check')
  applyMigrations(db, migrations)
  expect(metadataOf(db, 'person/recipe-check')).toBe(after)

  // The catalogue reads the migrated versions.
  const catalogue = new SqliteSkillCatalogue(
    db,
    verifyBuiltInSkills(
      JSON.parse(readFileSync(join(resources, 'manifest.json'), 'utf8')),
      new Map(
        BUILT_IN_SKILL_NAMES.map((name) => [
          name,
          readFileSync(join(resources, name, 'SKILL.md'), 'utf8'),
        ]),
      ),
    ),
  )
  expect(catalogue.detail('person/recipe-check')).toMatchObject({
    name: 'recipe-check',
    description: 'Check a fictional recipe.',
  })
  expect(catalogue.detail('person/recipe-check')).not.toHaveProperty('reminder')
})
