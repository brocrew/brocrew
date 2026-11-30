import type { ProviderSetup } from './internal/auth'
import type { SessionAccount } from './session-account'
import type { SessionHandle } from './runtime'

/** The provider's answer to an explicit API-key check. */
export type ApiKeyCheck =
  | { readonly ok: true; readonly answeredARequest?: true }
  | { readonly ok: false; readonly reason: string; readonly cannotPay?: true }

export type IdentityHandle = Pick<SessionHandle, 'account' | 'signInTag'>

/** Raw facts only; the host owns account waits and persisted identity prefixes. */
export type IdentityFact =
  | { readonly kind: 'account'; readonly account: SessionAccount }
  | { readonly kind: 'tag'; readonly tag: string }
  | null

/** A classified protocol notice, with no native payload interpreted by the host. */
export interface ProtocolNotice {
  readonly type: string
  readonly provider?: string
  readonly category?: string
  readonly label?: string
  readonly degradedFrom?: unknown
  readonly passing?: boolean
  readonly source?: unknown
  readonly running?: unknown
  readonly ended?: unknown
  readonly dropped?: unknown
}

/** Native facts and comparisons are separate from bound credential and launch services. */
export interface ProviderAuthPolicy {
  /**
   * Whether a refused sign-in is remembered, what a check says while it is, and whether a usable
   * answer from a person's check ends it. Where that check reads only a local file, it cannot tell
   * a refused sign-in from a working one. With `loginIn`, a refusal is remembered per login: the
   * login a home holds, named as the conversation's `signInTag`; without it, once per provider.
   */
  readonly remembersRejectedMachineLogin?: {
    readonly says: string
    readonly aCheckEndsIt: boolean
    loginIn?(home: string): string | null
  }
  /** Profile faults take priority over generic sign-in faults; wording stays at the shared door. */
  launchRefusal(error: unknown): 'profile' | 'program' | 'no-copy' | null
  readonly refusalWords: Readonly<
    Record<
      'sign-in' | 'settings' | 'no-sign-in-to-copy',
      { readonly lead: string; readonly more: string } | null
    >
  >
  /** A provider asks for its installed program only if its own setup steps need one. */
  setup(platform: NodeJS.Platform, installedPath: () => string | null): ProviderSetup | null
  readonly renewedNotice: string | null
  readonly key: {
    check(key: string, fetchFor?: typeof fetch): Promise<ApiKeyCheck>
    loginRunsWithoutAKey(platform?: NodeJS.Platform, readLogin?: () => string | null): boolean
  }
  readonly identity: {
    readonly waitsForAccount: boolean
    /** Undefined means that this life has not answered yet. */
    launch(handle: IdentityHandle): IdentityFact | undefined
    /** Never waits or infers an account from a credential. */
    limit(handle: IdentityHandle): IdentityFact
  }
  readonly copy: {
    readonly carriesAcceptedAfterAccountChange: boolean
    /** Every agent's home takes the machine sign-in again at a person's one request; absent: none. */
    readonly reprovisionsEveryHome?: true
    read?(home: string): unknown | null
    same(one: unknown, other: unknown): boolean
    refused(error: unknown): unknown | null
  }
  readonly protocol: {
    refusedGive(event: ProtocolNotice): boolean
    reopenedGive(event: ProtocolNotice): boolean
  }
}
