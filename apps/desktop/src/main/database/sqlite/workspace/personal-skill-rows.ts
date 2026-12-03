import type { AppDatabase } from '../../../db/connection'

export interface PersonalSkillRow {
  id: string
  metadata: string
  body: string
}

/** One page of the person's own skills' current versions, in id order. */
export function personalSkillRowsPage(
  db: AppDatabase,
  offset: number,
  size: number,
): PersonalSkillRow[] {
  return db
    .prepare(
      `SELECT h.id, v.metadata, v.body FROM skill_current h
        JOIN skill_version v ON v.id = h.current_version AND v.skill_id = h.id
        WHERE h.id LIKE 'person/%' ORDER BY h.id LIMIT ? OFFSET ?`,
    )
    .all(size, offset) as PersonalSkillRow[]
}
