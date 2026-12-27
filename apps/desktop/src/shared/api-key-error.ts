import type { Provider } from '@brobot2/shared'

export const SAVED_KEY_UNREADABLE = 'Saved key can’t be read, save it again in Settings.'
export const KEY_REJECTED = 'Key refused. Replace the key or switch connection.'
/** A key's standing keeps that it can't pay, not whether credit or a spending limit is the cause. */
export const KEY_CANNOT_PAY = 'Key out of credit or at its spending limit.'
export const KEY_WITHOUT_CREDIT = 'No credit left on this key. Add credit or use another key.'
export const KEY_OVER_ITS_SPENDING_LIMIT =
  'Spending limit reached for this key. Raise it or use another key.'

// A saved key that can't be used stops that provider's start; it never falls back to the sign-in.
export class ApiKeyUnreadableError extends Error {
  readonly provider: Provider

  constructor(provider: Provider) {
    super(SAVED_KEY_UNREADABLE)
    this.name = 'ApiKeyUnreadableError'
    this.provider = provider
  }
}
/** The check got no answer about the key. */
export const KEY_CHECK_FAILED = 'Key check failed. Try again.'
