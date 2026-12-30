import { sharedProviderReading } from './useProviderReading'

/** Which conversations only their background work keeps on the account their login had before. */
export const useKeptOnThePreviousAccount = sharedProviderReading(
  (api) => api.keptOnThePreviousAccount(),
  ['previous-account'],
)
