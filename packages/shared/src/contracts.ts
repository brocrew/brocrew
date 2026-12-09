import { z } from 'zod'

export { providerSchema } from './provider-schema'
export { providerValue } from './providers'
export type { Provider } from './providers'

/** Status of the provider conversation, not of a task. */
export const sessionStatusSchema = z.enum([
  'idle',
  'working',
  'waiting_permission',
  'ended',
  'errored',
])
export type SessionStatus = z.infer<typeof sessionStatusSchema>

/** `unknown` records an ending nobody observed, so it is not back-filled as `completed`. */
export const turnEndingSchema = z.enum(['completed', 'failed', 'interrupted', 'ended', 'unknown'])
export type TurnEnding = z.infer<typeof turnEndingSchema>

/** Order matters: turn-ending.test.ts compares this list against the turn.end_reason CHECK. */
export const TURN_ENDINGS = turnEndingSchema.options

/**
 * build-stamp.ts spells these literally (its config loader cannot import this package).
 * build-identity.test.ts checks its output against them.
 */
export const BUILD_IS_DEV = 'dev'
export const BUILD_IS_UNRECORDED = 'unknown'

/**
 * Payload of the `app:info` IPC channel. Main parses it before replying; renderer uses the type.
 */
export const appInfoSchema = z.object({
  name: z.string(),
  /** Composed by windowTitleFor (the hidden-launch title wins); AppTitleBar.vue draws it. */
  windowTitle: z.string(),
  /** `name` comes from `<folder>/workspace.json`, else workspaceOf's fallback. */
  workspace: z.object({
    name: z.string(),
    path: z.string(),
    isDefault: z.boolean(),
  }),
  version: z.string(),
  step: z.string(),
  /**
   * `id` is a short sha, `dev` or `unknown`; `commit` is '' when no commit describes the build.
   * Required: main parses app:info before replying, so a missing field fails the whole payload.
   */
  build: z.object({
    id: z.string(),
    commit: z.string(),
    dirty: z.boolean(),
    /**
     * For a build of develop: which of dev, prompts and ui are held, held older, or left out.
     * `null` when the build recorded nothing usable.
     */
    branches: z
      .array(
        z.union([
          z.object({ name: z.string(), tip: z.string(), held: z.literal(true) }),
          z.object({
            name: z.string(),
            tip: z.string(),
            held: z.literal('older'),
            holdsUpTo: z.string(),
            behind: z.number().int().nonnegative(),
          }),
          z.object({
            name: z.string(),
            tip: z.string(),
            held: z.literal(false),
            conflictsWith: z.array(z.string()).nullable(),
            conflictsWithBuild: z.boolean().nullable(),
          }),
        ]),
      )
      .nullable(),
  }),
  db: z.object({
    migrationsApplied: z.number().int().nonnegative(),
    providerSessionCount: z.number().int().nonnegative(),
  }),
})
export type AppInfo = z.infer<typeof appInfoSchema>
