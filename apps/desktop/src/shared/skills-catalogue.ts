import { z } from 'zod'

export const SKILL_LIMITS = {
  skills: 200,
  bodyBytes: 65_536,
  selected: 64,
  selectedBytes: 4 * 1024 * 1024,
  page: 50,
} as const

export const SkillName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const SkillDigest = z.string().regex(/^[a-f0-9]{64}$/)
export const SkillOrigin = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('built-in') }),
  z.strictObject({ kind: z.literal('person') }),
  z.strictObject({ kind: z.literal('plugin'), pluginId: SkillName }),
])
export type SkillOrigin = z.infer<typeof SkillOrigin>
export const SkillRequirement = z.enum(['create-agents', 'create-agents-or-coordinator']).nullable()
export type SkillRequirement = z.infer<typeof SkillRequirement>
export const SkillSelection = z.enum(['default', 'on', 'off'])
export type SkillSelection = z.infer<typeof SkillSelection>

/** Source bytes, not a provider-home path or an executable package. */
export const SkillDraft = z.strictObject({
  name: SkillName,
  description: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[^\r\n]+$/),
  path: z.string().regex(/^[a-z][a-z0-9-]{0,63}\/SKILL\.md$/),
  body: z.string().min(1).max(SKILL_LIMITS.bodyBytes),
  bytes: z.number().int().min(1).max(SKILL_LIMITS.bodyBytes),
  sha256: SkillDigest,
})
export type SkillDraft = z.infer<typeof SkillDraft>
export const SkillRelease = SkillDraft.extend({
  version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/),
})
export type SkillRelease = z.infer<typeof SkillRelease>

export type SkillRefusal =
  | 'invalid'
  | 'duplicate-name'
  | 'path'
  | 'size'
  | 'hash'
  | 'frontmatter'
  | 'version-conflict'
  | 'stale'
  | 'missing'
  | 'identity'
  | 'source-unavailable'
  | 'limit'
  | 'corrupt'
