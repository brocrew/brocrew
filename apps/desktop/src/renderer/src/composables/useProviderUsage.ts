import type { Provider, ProviderUsageReading } from '../../../shared/runtime-ipc'
import { sharedProviderReading } from './useProviderReading'

export type ProviderUsage = Readonly<Record<Provider, readonly ProviderUsageReading[]>>

/** The newest usage readings, as the Providers screen reads them. */
export const useProviderUsage = sharedProviderReading<ProviderUsage>(
  (api) => api.providerUsage(),
  ['usage', 'login'],
)
