import type { Provider, ProviderConnection } from '@brobot2/shared'

/** Updates display metadata and fields declared by the connection's kind. */
export interface UpdateProviderConnectionInput {
  readonly provider: Provider
  readonly connectionId: string
  readonly name: string
  readonly description: string | null
  readonly fields?: Readonly<Record<string, string>>
}

export interface AddProviderConnectionInput {
  readonly provider: Provider
  readonly kindId: string
  readonly name: string
  readonly fields: Readonly<Record<string, string>>
}

/** The added connection or the reason it could not be saved. */
export type AddedProviderConnection =
  { readonly connection: ProviderConnection } | { readonly refused: string }
