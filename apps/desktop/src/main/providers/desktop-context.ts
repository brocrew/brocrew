import type { Provider } from '@brobot2/shared'

/** A saved key and when it was saved, when that is recorded. */
export interface SavedProviderKey {
  readonly key: string
  readonly setAt: number | null
}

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
  readonly keys: {
    read(provider: Provider): Promise<string | null>
    current(provider: Provider): Promise<SavedProviderKey | null>
    status(provider: Provider): { readonly set: boolean; readonly unreadableReason?: string }
  }
}
