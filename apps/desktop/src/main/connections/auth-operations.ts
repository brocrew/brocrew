import type { AuthState, ReprovisionOutcome } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderSignIn, SignInCopySource } from '@brobot2/runtime/provider-module'

export interface ProviderAuthOps {
  /** An explicit user gesture may make a bounded model call; ordinary checks do not. */
  probe?(
    provider: Provider,
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<AuthState>
  /**
   * Claim key for the sign-in a sign-in or re-copy changes. Synchronous and creates nothing,
   * so the claim is taken before either gesture awaits. Separate from the OAuth port claim;
   * a sign-in holds both.
   */
  credentialHome(provider: Provider, profileId: string): string
  /**
   * Pass `signal` to stop it: a Codex sign-in check runs a child that a caller's deadline
   * does not stop.
   */
  check(
    provider: Provider,
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<AuthState>
  reprovision(
    provider: Provider,
    profileId: string,
    newerOnly: true | undefined,
    stillWanted: (() => boolean) | undefined,
    connection: ProviderConnection,
  ): ReprovisionOutcome | Promise<ReprovisionOutcome>
  /** Read-only; decides whether a stop-and-re-copy is arranged at all. */
  hasNewerCopy?(provider: Provider, profileId: string, connection: ProviderConnection): boolean
  /**
   * Resolves with the flow's handle once it has started; until then `signal` is the only
   * way to stop it.
   */
  signIn(
    provider: Provider,
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<ProviderSignIn>
  /**
   * Replace the copy the provider just refused (`refused`) with a fresher one while
   * `stillWanted` holds; says where it came from, or 'not-tried'.
   */
  replaceARefusedCopy(
    provider: Provider,
    profileId: string,
    refused: unknown,
    stillWanted: () => boolean,
    connection: ProviderConnection,
  ): Promise<SignInCopySource | 'not-tried'>
}
