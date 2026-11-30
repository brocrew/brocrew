import type { Provider } from '@brobot2/shared'
import { providerDescriptor, providerRecord, SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'

/**
 * What each provider's program is called on screen, as its descriptor supplies it. Sentences a
 * person reads name the programs and call their storage a folder, never "provider home".
 */
export const PROVIDER_NAME: Record<Provider, string> = providerRecord(
  (provider) => providerDescriptor(provider).displayName,
)

/** Every provider's name in one phrase, such as “Claude and Codex”, for a sentence about all of them. */
export const EVERY_PROVIDER_NAME = new Intl.ListFormat('en', { type: 'conjunction' }).format(
  SUPPORTED_PROVIDERS.map((provider) => PROVIDER_NAME[provider]),
)
