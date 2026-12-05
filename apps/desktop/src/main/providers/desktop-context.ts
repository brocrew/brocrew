import type { Provider } from '@brobot2/shared'
import type { SavedProviderKey } from '../../shared/saved-provider-key'

/** App services only; each provider chooses how to bind its program and credentials. */
export interface DesktopProviderContext {
  readonly isPackaged: boolean
  readonly resourcesPath: string
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly managedRoot: string
  /**
   * Folders an agent may read without asking: the kept files read_document names by path (card
   * 483) and the long replies a tool names by path (card 484).
   */
  readonly readableFolders: readonly string[]
  readonly signal: AbortSignal
  readonly commandLine: {
    hasSwitch(name: string): boolean
    getSwitchValue(name: string): string
  }
  /** A connection left out is the provider's built-in key connection. */
  readonly keys: {
    read(provider: Provider, connectionId?: string): Promise<string | null>
    current(provider: Provider, connectionId?: string): Promise<SavedProviderKey | null>
    status(
      provider: Provider,
      connectionId?: string,
    ): { readonly set: boolean; readonly unreadableReason?: string }
  }
}
