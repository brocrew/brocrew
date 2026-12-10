import type { AgentRuntime, AuthState, ReprovisionOutcome } from '@brobot2/runtime'
import type {
  LoginRenewalOperations,
  ProviderSignIn,
  SignInCopySource,
} from '@brobot2/runtime/provider-module'
import type { Provider, ProviderConnection } from '@brobot2/shared'

/** Operations on one provider's bound paths, with no provider selection at the call site. */
export interface HomeAuthOperations {
  readonly renewal?: LoginRenewalOperations
  /** Whether there is a sign-in here, answered at once. It chooses what an unchosen launch runs on. */
  signInHeld(): boolean
  probe?(
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<AuthState>
  credentialHome(profileId: string): string
  check(
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<AuthState>
  hasNewerCopy?(profileId: string, connection: ProviderConnection): boolean
  reprovision(
    profileId: string,
    newerOnly: true | undefined,
    stillWanted: (() => boolean) | undefined,
    connection: ProviderConnection,
  ): ReprovisionOutcome | Promise<ReprovisionOutcome>
  signIn(
    profileId: string,
    signal: AbortSignal | undefined,
    connection: ProviderConnection,
  ): Promise<ProviderSignIn>
  replaceARefusedCopy(
    profileId: string,
    refused: unknown,
    stillWanted: () => boolean,
    connection: ProviderConnection,
  ): Promise<SignInCopySource | 'not-tried'>
}

/**
 * The provider chooses preparation; its credential services are bound separately from state paths.
 * Today state folders also establish profile existence. A later shared-login strategy must retain
 * those folders, or first provide a profile registry. Existing conversations keep their paths.
 */
export interface ProviderHomeStrategy {
  prepare(profileId: string): Promise<string>
}

/** Bound selection operations; the connection value is Connections’ own record. */
export interface ProviderConnectionOperations {
  list(): readonly ProviderConnection[]
  resolve(connectionId?: string | null): ProviderConnection
}

/**
 * What one provider's folders, logins and connections answer, bound once beside its module. The
 * module itself holds none of it.
 */
export interface ProviderAccess {
  prepareLaunch(
    profileId: string,
    connection: ProviderConnection,
    revision?: number,
  ): Promise<{ readonly home: string; readonly runtime: AgentRuntime }>
  /** Bound by the desktop composition; legacy runtime-only constructions may omit it. */
  readonly connections?: ProviderConnectionOperations
  readonly home: ProviderHomeStrategy
  readonly auth: HomeAuthOperations
}
export type ProviderAccesses = Readonly<Record<Provider, ProviderAccess>>
