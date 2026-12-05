import {
  additionalConnectionId,
  compatibilityConnectionId,
  type Provider,
  type ProviderConnection,
} from '@brobot2/shared'

/** What a conversation from before connections were recorded ran on. */
export interface Unrecorded {
  readonly connectionId: string
  /** A key saved since: a conversation which has run since then ran on it instead. */
  readonly keySince?: { readonly connectionId: string; readonly since: number }
}

/**
 * It ran on what a start with nothing chosen takes, never on an added connection. Where that is the
 * sign-in beside a saved key, a conversation that ran after the key was saved may have run on it.
 */
export function unrecordedRanOn(
  provider: Provider,
  resolve: (connectionId?: string) => ProviderConnection,
  keySetAt: number | null,
): Unrecorded {
  const unchosen = resolve()
  const ran =
    additionalConnectionId(provider, unchosen.id) === undefined
      ? unchosen
      : resolve(compatibilityConnectionId(provider, 'sign-in'))
  const since = ran.authMethod === 'api-key' ? null : keySetAt
  return {
    connectionId: ran.id,
    ...(since === null
      ? {}
      : { keySince: { connectionId: compatibilityConnectionId(provider, 'api-key'), since } }),
  }
}
