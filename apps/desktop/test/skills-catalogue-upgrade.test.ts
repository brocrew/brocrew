import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cpSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { howTheDatabaseFits } from '../src/main/db/newer-database'
import { SKILL_CATALOGUE_TABLES } from '../../../scripts/lib/skill-catalogue-tables.mjs'
import { APP_STATE_FILES } from '../src/main/recovery/state-files'
import {
  buildLineage,
  migrationsRecordedIn,
  isLineagePrefix,
} from '../src/main/recovery/database-facts'
import { makeCheckpoint } from '../src/main/recovery/checkpoint'
import { restore, returnToNewer } from '../src/main/recovery/restore'
import { checkTheCopyHere } from './helpers/check-the-copy-here'
import {
  chooseLegacySkill,
  legacySkillBody,
  legacySkillChoice,
  writeLegacySkill,
} from './lib/legacy-skill-rows'

const here = dirname(fileURLToPath(import.meta.url))
const migrations = join(here, '../src/main/db/migrations')
const journal = JSON.parse(readFileSync(join(migrations, 'meta/_journal.json'), 'utf8')) as {
  entries: { tag: string; when: number }[]
}
const catalogueMigration = journal.entries.findIndex(
  (entry) => entry.tag === '0012_skills_catalogue',
)
if (catalogueMigration < 1) throw new Error('The skills catalogue migration boundary is missing')
const recipe = (db: AppDatabase, text: string, version: string) =>
  writeLegacySkill(db, {
    origin: 'person',
    name: 'recipe-check',
    description: 'Check a fictional recipe.',
    body: `---\nname: recipe-check\ndescription: Check a fictional recipe.\n---\n\n${text}`,
    version,
  })
const delegate = (db: AppDatabase) =>
  writeLegacySkill(db, {
    origin: 'built-in',
    name: 'delegate',
    description: 'A fictional built-in.',
    body: '---\nname: delegate\ndescription: A fictional built-in.\n---\n\nFictional.',
    version: 'v1',
  })
const skillRows = (db: AppDatabase) =>
  (db.prepare('SELECT count(*) AS n FROM skill_current').get() as { n: number }).n
let root: string
let handles: AppDatabase[]
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fictional-skills-upgrade-'))
  handles = []
})
afterEach(() => {
  for (const db of handles) if (db.open) db.close()
  rmSync(root, { recursive: true, force: true })
})
function database(file: string) {
  const db = openDatabase(file)
  handles.push(db)
  return db
}
function priorMigrations() {
  const folder = join(root, 'prior-migrations')
  cpSync(migrations, folder, { recursive: true })
  writeFileSync(
    join(folder, 'meta/_journal.json'),
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, catalogueMigration) }),
  )
  return folder
}
function identity(db: AppDatabase) {
  db.prepare(
    "INSERT INTO agent_identity (id, slug, created_at) VALUES ('aid:recipe-worker', 'recipe-worker', 1)",
  ).run()
}
function expectUpgradedIdentities(db: AppDatabase, before: readonly unknown[]) {
  // Every original field stays equal; the additive connection choice must remain unset.
  expect(db.prepare('SELECT * FROM agent_identity').all()).toEqual(
    before.map((row) => ({ ...(row as object), connection_id: null })),
  )
}

describe('skills follow the database upgrade and recovery boundary', () => {
  it('upgrades the previous workspace in place and declares exactly four restored tables', () => {
    const db = database(join(root, 'old.sqlite'))
    applyMigrations(db, priorMigrations())
    identity(db)
    const before = db.prepare('SELECT * FROM agent_identity').all()
    applyMigrations(db, migrations)
    const names = db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'skill_%' ORDER BY name",
      )
      .all() as { name: string }[]
    expect(names.map((one) => one.name)).toEqual([...SKILL_CATALOGUE_TABLES])
    expect(
      APP_STATE_FILES.filter((one) => /skill/.test(one.name)).map((one) => [one.name, one.restore]),
    ).toEqual([
      ['skills', 'with-the-database'],
      ['skills-off', 'with-the-database'],
      ['skills-conversion.json', 'with-the-database'],
    ])
    expectUpgradedIdentities(db, before)
    const old = delegate(db)
    chooseLegacySkill(db, 'aid:recipe-worker', old.id, 'off')
    applyMigrations(db, migrations)
    expect(legacySkillBody(db, old.id)).toBe(old.body)
    expect(legacySkillChoice(db, 'aid:recipe-worker', old.id)).toBe('off')
  })
  it('rolls back an interrupted migration wholly, and retries without changing previous rows', () => {
    const db = database(join(root, 'interrupted.sqlite'))
    applyMigrations(db, priorMigrations())
    identity(db)
    const before = migrationsRecordedIn(db)
    const failing = join(root, 'failing-migrations')
    cpSync(migrations, failing, { recursive: true })
    const sql = join(failing, `${journal.entries[catalogueMigration]!.tag}.sql`)
    writeFileSync(
      sql,
      readFileSync(sql, 'utf8') +
        '\n--> statement-breakpoint\nSELECT fictional_migration_interruption();\n',
    )
    expect(() => applyMigrations(db, failing)).toThrow('fictional_migration_interruption')
    expect(migrationsRecordedIn(db)).toEqual(before)
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'skill_%'").all()).toEqual([])
    expect(db.prepare('SELECT id FROM agent_identity').all()).toEqual([{ id: 'aid:recipe-worker' }])
    applyMigrations(db, migrations)
    const saved = recipe(db, 'A fictional recipe.', 'v1')
    expect(legacySkillBody(db, saved.id)).toBe(saved.body)
  })
  it('an older build refuses the migrated skills database before opening it', async () => {
    const old = await buildLineage(priorMigrations())
    const current = await buildLineage(migrations)
    const db = database(join(root, 'newer.sqlite'))
    applyMigrations(db, migrations)
    delegate(db)
    expect(howTheDatabaseFits(db, current).kind).toBe('fits')
    expect(howTheDatabaseFits(db, old).kind).toBe('newer')
  })
  it('upgrades a pre-skills checkpoint, restores it, rehearses the current migrations and returns to saved choices/history', async () => {
    const userData = join(root, 'pre-skills-workspace')
    mkdirSync(userData)
    const file = join(userData, 'brobot2.sqlite')
    let db = database(file)
    applyMigrations(db, priorMigrations())
    identity(db)
    const oldRows = db.prepare('SELECT * FROM agent_identity').all()
    expect(migrationsRecordedIn(db)).toHaveProperty('migrations.length', 12)
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'skill_%'").all()).toEqual([])
    db.close()
    const checkpoint = await makeCheckpoint({
      verifyCopy: checkTheCopyHere,
      userData,
      ownership: 'sole',
      appVersion: 'fictional-before-skills',
      build: 'fictional-before-skills',
      reason: 'before-migration',
      freeBytes: () => 1_000_000_000,
      log: () => {},
    })
    db = database(file)
    applyMigrations(db, migrations)
    const first = recipe(db, 'First fictional recipe.', 'v1')
    chooseLegacySkill(db, 'aid:recipe-worker', first.id, 'on')
    const second = recipe(db, 'Second fictional recipe.', 'v2')
    chooseLegacySkill(db, 'aid:recipe-worker', first.id, 'off')
    expect(migrationsRecordedIn(db)).toHaveProperty('migrations.length', journal.entries.length)
    db.close()
    const lineage = await buildLineage(migrations)
    await restore({
      userData,
      checkpointId: checkpoint.manifest.id,
      canOpen: (saved) => isLineagePrefix(saved, lineage),
    })
    // Rehearse the next upgrade on the restored bytes without changing the return-to-newer fingerprint.
    const copy = join(root, 'restored-12-rehearsal.sqlite')
    copyFileSync(file, copy)
    db = database(copy)
    expect(migrationsRecordedIn(db)).toHaveProperty('migrations.length', 12)
    expect(db.prepare('SELECT * FROM agent_identity').all()).toEqual(oldRows)
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'skill_%'").all()).toEqual([])
    applyMigrations(db, migrations)
    expect(migrationsRecordedIn(db)).toHaveProperty('migrations.length', journal.entries.length)
    expect(skillRows(db)).toBe(0)
    expectUpgradedIdentities(db, oldRows)
    expect(db.prepare('SELECT * FROM skill_selection').all()).toEqual([])
    expect(legacySkillBody(db, first.id)).toBeUndefined()
    db.close()
    await returnToNewer({ userData })
    db = database(file)
    expect(migrationsRecordedIn(db)).toHaveProperty('migrations.length', journal.entries.length)
    expectUpgradedIdentities(db, oldRows)
    expect(legacySkillBody(db, first.id)).toBe(second.body)
    expect(legacySkillBody(db, first.id, first.versionId)).toBe(first.body)
    expect(legacySkillChoice(db, 'aid:recipe-worker', first.id)).toBe('off')
  })
  it('real checkpoint restore and return keep source bodies and choices from the same database', async () => {
    const userData = join(root, 'workspace')
    mkdirSync(userData)
    const file = join(userData, 'brobot2.sqlite')
    let db = database(file)
    applyMigrations(db, migrations)
    identity(db)
    const first = recipe(db, 'First fictional recipe.', 'v1')
    chooseLegacySkill(db, 'aid:recipe-worker', first.id, 'on')
    db.close()
    const checkpoint = await makeCheckpoint({
      verifyCopy: checkTheCopyHere,
      userData,
      ownership: 'sole',
      appVersion: 'fictional',
      build: 'fictional-build',
      reason: 'before-migration',
      freeBytes: () => 1_000_000_000,
      log: () => {},
    })
    db = database(file)
    const second = recipe(db, 'Second fictional recipe.', 'v2')
    chooseLegacySkill(db, 'aid:recipe-worker', first.id, 'off')
    db.close()
    const lineage = await buildLineage(migrations)
    await restore({
      userData,
      checkpointId: checkpoint.manifest.id,
      canOpen: (saved) => isLineagePrefix(saved, lineage),
    })
    const inspect = (name: string) => {
      const copy = join(root, `${name}.sqlite`)
      copyFileSync(file, copy)
      const db = database(copy)
      const result = {
        body: legacySkillBody(db, first.id),
        selection: legacySkillChoice(db, 'aid:recipe-worker', first.id),
      }
      db.close()
      return result
    }
    expect(inspect('restored')).toEqual({ body: first.body, selection: 'on' })
    await returnToNewer({ userData })
    expect(inspect('returned')).toEqual({ body: second.body, selection: 'off' })
  })
})
