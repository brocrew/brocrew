import { shallowRef } from 'vue'
import type { Provider, ProviderDescriptor } from '@brobot2/shared'

/**
 * The provider names this window's catalogue answered with, for code that builds text without a
 * client, such as the transcript fold. Before the catalogue answers, no name is held. It is
 * reactive, so words computed from it change when the answer arrives.
 */
const held = shallowRef<ReadonlyMap<string, string>>(new Map())

/** Keeps the names of the catalogue's answer. */
export function holdProviderNames(providers: readonly ProviderDescriptor[]): void {
  held.value = new Map(providers.map((one) => [one.id, one.displayName]))
}

/** A provider's name as the catalogue answered it, or undefined before it has. */
export function heldProviderName(provider: Provider): string | undefined {
  return held.value.get(provider)
}
