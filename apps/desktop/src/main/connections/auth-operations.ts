import type { AuthState, ReprovisionOutcome } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'

export interface ProviderAuthOps {
  /** An explicit user gesture may make a bounded model call; ordinary checks do not. */
  probe?(
    provider: Provider,
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<AuthState>
  /** A fingerprint of the account the program is signed in to, where the provider can be asked. */
  whoseLogin?(
    provider: Provider,
    signal: AbortSignal,
    connection: ProviderConnection,
  ): Promise<string | null> | undefined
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
    stillWanted: (() => boolean) | undefined,
    connection: ProviderConnection,
  ): ReprovisionOutcome | Promise<ReprovisionOutcome>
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
}
