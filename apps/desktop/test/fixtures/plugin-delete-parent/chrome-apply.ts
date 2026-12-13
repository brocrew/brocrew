import { z } from 'zod'

const profile = z.string().regex(/^[a-z0-9-]{1,32}$/)
export const ChromeProposal = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create-profile'), profile }),
  z.strictObject({ action: z.literal('set-enabled'), profile, enabled: z.boolean() }),
  z.strictObject({ action: z.literal('open-window'), profile }),
])
