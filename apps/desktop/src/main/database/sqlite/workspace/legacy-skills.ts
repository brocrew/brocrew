import type { AppDatabase } from '../lifecycle/connection'
import type { SavedPersonalSkill } from '../../../skills/shared-library'
import type { LegacyPersonalSkillsPage } from '../../workspace'

export async function readLegacyPersonalSkillsPage(
  database: AppDatabase,
  offset: number,
): Promise<LegacyPersonalSkillsPage> {
  const skills: SavedPersonalSkill[] = []
  const rows = database
    .prepare(
      `SELECT h.id, v.metadata, v.body FROM skill_current h
        JOIN skill_version v ON v.id = h.current_version AND v.skill_id = h.id
        WHERE h.id LIKE 'person/%' ORDER BY h.id LIMIT 16 OFFSET ?`,
    )
    .all(offset) as { id: string; metadata: string; body: string }[]
  for (const row of rows) {
    const metadata = JSON.parse(row.metadata) as { name: string; origin: { kind: string } }
    if (
      metadata.origin.kind !== 'person' ||
      typeof metadata.name !== 'string' ||
      row.id !== `person/${metadata.name}`
    )
      throw new Error('Skills could not be read.')
    skills.push({ id: row.id, name: metadata.name, body: row.body })
  }
  return { skills, more: rows.length === 16 }
}
