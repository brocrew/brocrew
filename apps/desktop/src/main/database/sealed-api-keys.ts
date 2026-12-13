import type { Provider } from '@brobot2/shared'

/** Keys an earlier version sealed: read as they are, forgotten as an awaited command (card 327). */
export interface SealedApiKeys {
  hasSealedApiKey(provider: Provider): boolean
  forgetSealedApiKey(provider: Provider): Promise<void>
}
