import { z } from 'zod'

export const transcriptTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('question'), requestId: z.string().min(1).max(512) }).strict(),
  z.object({ kind: z.literal('brief'), label: z.string().min(1).max(512) }).strict(),
])
export type TranscriptTarget = z.infer<typeof transcriptTarget>
