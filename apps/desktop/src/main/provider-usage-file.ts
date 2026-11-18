import { providerRecord, type Provider } from '@brobot2/shared'
import type { ProviderUsageReading, UsageWindowSeen } from '../shared/runtime-ipc'

export {
  PROVIDER_USAGE_FILE,
  importProviderUsageFile,
  usageKeptIn,
} from './database/sqlite/workspace/provider-usage'

/** Each provider's newest usage reading per window, and the windows it has reported, across a restart. */
export interface KeptUsage {
  readonly readings: Readonly<Record<Provider, readonly KeptReading[]>>
  readonly seen: Readonly<Record<Provider, readonly UsageWindowSeen[]>>
  /** The sign-in each provider's latest reading was read on (`SessionHandle.signInTag`), when tagged. */
  readonly readOn?: Readonly<Partial<Record<Provider, string>>>
}

/** A reading with the id of the account it was read on, when known; never the account's email. */
export interface KeptReading extends ProviderUsageReading {
  readonly account?: string
}

export const NO_USAGE_KEPT: KeptUsage = {
  readings: providerRecord(() => []),
  seen: providerRecord(() => []),
}

export interface UsageKept {
  read(): KeptUsage
  write(usage: KeptUsage): void
}
