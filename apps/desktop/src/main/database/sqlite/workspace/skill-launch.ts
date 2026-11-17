import type { AppDatabase } from '../lifecycle/connection'
import { BUILT_IN_SKILL_NAMES } from '../../../../shared/built-in-skills'
import type { SkillDetail } from '../../../../shared/skills-catalogue'
import type { VerifiedBuiltInSkills } from '../../../skills/built-in-catalogue'
import { SqliteSkillCatalogue } from './skill-catalogue'
import type { SkillLaunchSnapshot, SkillLaunchSelections } from '../../workspace'

/** One bounded database snapshot, with its source versions kept until the launch finishes. */
export function createSqliteSkillLaunchSelections(
  db: AppDatabase,
  shipped: () => VerifiedBuiltInSkills,
): SkillLaunchSelections {
  let catalogue: SqliteSkillCatalogue | undefined
  const revision = () =>
    (
      db.prepare('SELECT revision FROM skill_catalogue_state WHERE id = 1').get() as {
        revision: number
      }
    ).revision
  const identity = (profileId: string | null) =>
    profileId === null
      ? undefined
      : (
          db.prepare('SELECT id FROM agent_identity WHERE slug = ?').get(profileId) as
            { id: string } | undefined
        )?.id
  return {
    async read(profileId): Promise<SkillLaunchSnapshot> {
      const store = (catalogue ??= new SqliteSkillCatalogue(db, shipped()))
      return db.transaction(() => {
        const id = identity(profileId)
        const summaries =
          id === undefined
            ? BUILT_IN_SKILL_NAMES.flatMap((name) => {
                const skill = store.detail(`built-in/${name}`)
                return skill ? [skill] : []
              }).filter((skill) => skill.active)
            : store
                .resolve(id)
                .choices.filter((choice) => choice.ready)
                .map((choice) => choice.skill)
        const stamp = revision()
        const skills = summaries
          .flatMap((skill) => {
            const detail = store.detail(skill.id, skill.versionId)
            return detail === null ? [] : [detail]
          })
          .sort((a, b) => {
            const order = (one: SkillDetail) =>
              one.origin.kind === 'built-in'
                ? BUILT_IN_SKILL_NAMES.indexOf(one.name as (typeof BUILT_IN_SKILL_NAMES)[number])
                : BUILT_IN_SKILL_NAMES.length
            return order(a) - order(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
          })
        return {
          revision: stamp,
          skills,
          identityId: id ?? null,
        }
      })()
    },
    async isCurrent(profileId, identityId) {
      return (identity(profileId) ?? null) === identityId
    },
  }
}
