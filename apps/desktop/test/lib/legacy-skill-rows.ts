import { createHash } from 'node:crypto'
import type { AppDatabase } from '../../src/main/db/connection'

const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

export interface LegacySkill {
  readonly id: string
  readonly versionId: string
  readonly body: string
}

/**
 * Writes one skill version and points the skill at it, in the shape the retired per-profile skill
 * catalogue stored. Nothing in the app writes these tables any more; tests use this to prove the
 * old rows still read, restore and convert.
 */
export function writeLegacySkill(
  db: AppDatabase,
  input: {
    readonly origin: 'built-in' | 'person'
    readonly name: string
    readonly description: string
    readonly body: string
    readonly version: string
    readonly at?: number
  },
): LegacySkill {
  const id = `${input.origin}/${input.name}`
  const alias =
    input.origin === 'built-in'
      ? input.name
      : `personal-${input.name.slice(0, 24)}-${hash(id).slice(0, 16)}`
  const bytes = Buffer.byteLength(input.body)
  const sha256 = hash(input.body)
  const versionId = `${id}@${hash(input.version)}`
  const metadata = JSON.stringify({
    name: input.name,
    description: input.description,
    path: `${input.name}/SKILL.md`,
    bytes,
    sha256,
    version: input.version,
    origin: { kind: input.origin },
    alias,
    requirement: null,
  })
  db.transaction(() => {
    db.prepare(
      'INSERT INTO skill_version (id, skill_id, version_key, metadata, body, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(versionId, id, input.version, metadata, input.body, sha256, bytes, input.at ?? 1)
    db.prepare(
      'INSERT INTO skill_current (id, alias, current_version, active) VALUES (?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET current_version = excluded.current_version, active = 1',
    ).run(id, alias, versionId)
  })()
  return { id, versionId, body: input.body }
}

/** Records an identity's old choice for one skill, as the retired catalogue did. */
export function chooseLegacySkill(
  db: AppDatabase,
  identityId: string,
  skillId: string,
  choice: 'default' | 'on' | 'off',
): void {
  db.prepare(
    'INSERT INTO skill_selection (identity_id, skill_id, choice) VALUES (?, ?, ?) ON CONFLICT(identity_id, skill_id) DO UPDATE SET choice = excluded.choice',
  ).run(identityId, skillId, choice)
}

/** The body of a skill's current version, or of the version named. */
export function legacySkillBody(
  db: AppDatabase,
  skillId: string,
  versionId?: string,
): string | undefined {
  const row = (
    versionId === undefined
      ? db
          .prepare(
            'SELECT v.body FROM skill_current h JOIN skill_version v ON v.id = h.current_version AND v.skill_id = h.id WHERE h.id = ?',
          )
          .get(skillId)
      : db
          .prepare('SELECT body FROM skill_version WHERE skill_id = ? AND id = ?')
          .get(skillId, versionId)
  ) as { body: string } | undefined
  return row?.body
}

/** An identity's recorded choice for a skill; no row reads as the default. */
export function legacySkillChoice(db: AppDatabase, identityId: string, skillId: string): string {
  const row = db
    .prepare('SELECT choice FROM skill_selection WHERE identity_id = ? AND skill_id = ?')
    .get(identityId, skillId) as { choice: string } | undefined
  return row?.choice ?? 'default'
}
