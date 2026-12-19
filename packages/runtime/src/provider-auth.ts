import type { AuthState } from './auth-state'

/** A sign-in in flight, with its native flow owned and cancelled by the provider. */
export interface ProviderSignIn {
  authUrl: string
  completed: Promise<{ success: boolean; error?: string; state: AuthState }>
  /**
   * Ends the flow. It settles only after `completed` has: the claims on the sign-in go when this
   * does, and the host must have dropped its own entry by then.
   */
  cancel(): Promise<void>
}

/** A provider's existing login renewal result, with no native credential facts attached. */
export type LoginRenewalOutcome = 'renewed' | 'not-needed' | 'not-installed' | 'not-renewed'

/** The caller owns launch admission and cancellation around the actual renewal. */
export interface LoginRenewalOperations {
  readonly launchLabel: string
  renew(): Promise<LoginRenewalOutcome>
  /** Retry a machine login actually refused by the provider, even before its local expiry. */
  renewRejected?(): Promise<LoginRenewalOutcome>
  /** Explicit app-authored input on the same resumed thread; never the original request again. */
  readonly rejectedTurnContinuation?: string
  /** When the login ends, and a renewal ahead of it: a running program cannot refresh its own. */
  readonly keep?: {
    ends(): Promise<number | null>
    renewEarly(): Promise<string>
  }
  prepare(
    prepare: () => string | Promise<string>,
    renew: () => Promise<LoginRenewalOutcome>,
  ): Promise<{ readonly home: string; readonly loginRenewed: boolean }>
}
