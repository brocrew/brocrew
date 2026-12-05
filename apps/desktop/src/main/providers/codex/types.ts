import type { CodexKeyChange, CodexKeyOutcome } from '@brobot2/runtime/codex'
import type { SavedProviderKey } from '../desktop-context'

/** Read the saved key for process-local launch auth and clear a legacy key login from a home. */
export interface CodexKeySeam {
  /** The key and its timestamp, if recorded. Throws when a saved key cannot be read. */
  current(): SavedProviderKey | null | Promise<SavedProviderKey | null>
  /** Presence alone never needs to decrypt a key. */
  isSaved?(): boolean
  change(providerHome: string, change?: CodexKeyChange): Promise<CodexKeyOutcome>
}

export type { ProviderSignIn as CodexSignIn } from '@brobot2/runtime/provider-module'
