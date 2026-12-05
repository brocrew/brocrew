import { z } from 'zod'

export const providerBlockSchema = z.object({
  because: z.literal('blocked-by-provider'),
  reason: z.string(),
  message: z.string(),
})
export type ProviderBlock = z.infer<typeof providerBlockSchema>

export function providerBlock(name: string, reason: string): ProviderBlock {
  return {
    because: 'blocked-by-provider',
    reason,
    message: reason ? `${name} blocked this message: ${reason}` : `${name} blocked this message.`,
  }
}

/** One notice for a provider's block; its own reason remains intact. */
export function providerBlockPresentation(block: ProviderBlock) {
  return {
    message: block.message,
    providersWords: true,
    level: 'warn',
    terminal: false,
    repeat: 'same-message-once',
  } as const
}
