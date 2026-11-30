import { createHash } from 'node:crypto'
import { z } from 'zod'
import { BUILT_IN_SKILL_NAMES } from '../../shared/built-in-skills'

/**
 * A version label the shipped texts may carry, `v6` or `v9.1`. Any such label is taken: a running
 * build reads the folder a newer commit wrote, so a label it cannot know must not stop a launch.
 * The format is `formatVersion`.
 */
const SKILLS_VERSION_LABEL = /^v\d+(?:\.\d+)?$/

const builtInSkill = z.strictObject({
  name: z.enum(BUILT_IN_SKILL_NAMES),
  description: z.string().min(1).max(500),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().min(1).max(65_536),
})

const BuiltInSkillCatalogueSchema = z
  .strictObject({
    formatVersion: z.literal(3),
    version: z.string().regex(SKILLS_VERSION_LABEL),
    skills: z.array(builtInSkill).length(BUILT_IN_SKILL_NAMES.length),
  })
  .superRefine((catalogue, context) => {
    for (const [index, item] of catalogue.skills.entries()) {
      if (item.name !== BUILT_IN_SKILL_NAMES[index] || /[\r\n]/.test(item.description)) {
        context.addIssue({ code: 'custom', message: 'The built-in skill catalogue must agree.' })
      }
    }
  })

type BuiltInSkillCatalogue = z.infer<typeof BuiltInSkillCatalogueSchema>
export type BuiltInSkill = BuiltInSkillCatalogue['skills'][number]

export const skillDigest = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex')

export interface VerifiedBuiltInSkills {
  readonly catalogue: BuiltInSkillCatalogue
  readonly digest: string
  readonly bodies: ReadonlyMap<string, string>
}

/** Verifies the catalogue against the bundled bodies and their frontmatter. */
export function verifyBuiltInSkills(
  manifest: unknown,
  bodies: ReadonlyMap<string, string>,
): VerifiedBuiltInSkills {
  const source =
    manifest !== null &&
    typeof manifest === 'object' &&
    'skills' in manifest &&
    Array.isArray(manifest.skills)
      ? {
          ...manifest,
          skills: manifest.skills.map((item) => {
            if (item === null || typeof item !== 'object' || typeof item.name !== 'string')
              return item
            const body = bodies.get(item.name) ?? ''
            return { ...item, bytes: Buffer.byteLength(body, 'utf8'), sha256: skillDigest(body) }
          }),
        }
      : manifest
  const catalogue = BuiltInSkillCatalogueSchema.parse(source)
  if (bodies.size !== catalogue.skills.length) throw new Error('Unexpected built-in skill files.')
  for (const item of catalogue.skills) {
    const text = bodies.get(item.name)
    if (text === undefined || Buffer.byteLength(text, 'utf8') > 65_536) {
      throw new Error('A built-in skill body does not match its manifest.')
    }
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1]
    const named = frontmatter?.split(/\r?\n/).filter((line) => line.startsWith('name: '))
    const described = frontmatter?.split(/\r?\n/).filter((line) => line.startsWith('description: '))
    if (
      named?.length !== 1 ||
      named[0] !== `name: ${item.name}` ||
      described?.length !== 1 ||
      described[0] !== `description: ${item.description}`
    ) {
      throw new Error('Built-in skill frontmatter does not match its manifest.')
    }
  }
  return { catalogue, digest: skillDigest(JSON.stringify(catalogue)), bodies: new Map(bodies) }
}
