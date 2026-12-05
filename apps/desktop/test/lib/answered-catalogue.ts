import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { holdProviderNames } from '../../src/renderer/src/lib/held-provider-names'

/** The name the catalogue supplies for a provider id. */
export function suppliedName(id: string): string {
  return PROVIDER_DESCRIPTORS.find((one) => one.id === id)!.displayName
}

/**
 * Holds the catalogue's answer, as a window does once its catalogue has answered, so words built
 * with no client (the transcript fold, sentence builders) name providers as the window would.
 */
export function holdTheCatalogue(): void {
  holdProviderNames(PROVIDER_DESCRIPTORS)
}
