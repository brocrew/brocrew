import { providerRecord } from '@brobot2/shared'
import type { KeptUsage } from '../../src/main/provider-usage-file'

/** What an empty database holds for every provider's usage. */
export const NOTHING_KEPT: KeptUsage = {
  readings: providerRecord(() => []),
  seen: providerRecord(() => []),
}
