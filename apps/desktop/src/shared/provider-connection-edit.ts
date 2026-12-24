import type { Provider, ProviderConnection } from '@brobot2/shared'

/** Updates display metadata and fields declared by the connection's kind. */
export interface UpdateProviderConnectionInput {
  readonly provider: Provider
  readonly connectionId: string
  readonly name: string
  readonly description: string | null
  readonly fields?: Readonly<Record<string, string>>
  /** Takes a server's new address though nothing of this connection is there. */
  readonly anyway?: true
}

/**
 * A server's address stays as it was: its agents' work isn't at the new one, or an agent is still
 * working at the old one, which would end its turn, or the new one can't be asked.
 */
export type ServerNotMoved =
  | { readonly notMoved: 'nothing-there' | 'agents-working' }
  | { readonly notMoved: 'not-reached'; readonly reason: string }

/** The connection as changed, or why nothing was. */
export type UpdatedProviderConnection = ProviderConnection | ServerNotMoved

export interface AddProviderConnectionInput {
  readonly provider: Provider
  readonly kindId: string
  readonly name: string
  readonly fields: Readonly<Record<string, string>>
}

/** The added connection or the reason it could not be saved. */
export type AddedProviderConnection =
  { readonly connection: ProviderConnection } | { readonly refused: string }
