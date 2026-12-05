import type { ProviderConnection } from '@brobot2/shared'
import type { Provider } from '@brobot2/shared'

/** Display metadata for an existing connection; its route and credential mode stay fixed. */
export interface UpdateProviderConnectionInput {
  readonly provider: Provider
  readonly connectionId: string
  readonly name: string
  readonly description: string | null
}

/** A connection added with its key, or why the key was not kept. */
export type AddedProviderConnection =
  { readonly connection: ProviderConnection } | { readonly refused: string }
