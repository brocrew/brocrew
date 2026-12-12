import { setImmediate } from 'node:timers/promises'
import type { AppDatabase } from '../db/session-store'
import { personalSkillRowsPage } from '../database/sqlite/workspace/personal-skill-rows'
import {
  SharedSkillLibrary,
  type ProviderHomePath,
  type SavedPersonalSkill,
} from './shared-library'

/** Runs after window load; each legacy catalogue page is bounded and yields before the next. */
export async function convertSharedSkills(
  userData: string,
  db: AppDatabase,
  providerHomePath: ProviderHomePath,
): Promise<void> {
  const library = new SharedSkillLibrary(userData, providerHomePath)
  await library.convert(async () => {
    const skills: SavedPersonalSkill[] = []
    for (let offset = 0; ; offset += 16) {
      await setImmediate()
      const rows = personalSkillRowsPage(db, offset, 16)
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
      if (rows.length < 16) return skills
    }
  })
}
