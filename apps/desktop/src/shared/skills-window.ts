import { z } from 'zod'
import type { SkillRefusal } from './skills-catalogue'

const id = z.string().min(1).max(256)
export const SkillsRequest = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('shared-list') }),
  z.strictObject({
    operation: z.literal('profile-list'),
    profileId: id,
    offset: z.number().int().min(0).max(100_000).optional(),
  }),
  z.strictObject({
    operation: z.literal('shared-toggle'),
    folder: z.string().min(1).max(256),
    enabled: z.boolean(),
  }),
])
export type SkillsRequest = z.infer<typeof SkillsRequest>
export interface SharedSkill {
  readonly folder: string
  readonly name: string
  readonly description: string
  readonly body: string
  readonly builtIn: boolean
  readonly enabled: boolean
}
export interface ProfileSkillMetadata {
  readonly folder: string
  readonly name: string
  readonly description: string
  readonly builtIn: boolean
  readonly enabled: boolean
  readonly given: boolean
}
export type SkillsReply =
  | { operation: 'shared-list'; skills: readonly SharedSkill[] }
  | {
      operation: 'profile-list'
      profileId: string
      skills: readonly ProfileSkillMetadata[]
      nextOffset: number | null
      readAt: number
    }
  | { operation: 'shared-toggle' }
  | { operation: 'refused'; reason: SkillRefusal }

export type SkillsWindow = (request: SkillsRequest) => Promise<SkillsReply>
