import { shallowRef } from 'vue'
import type { Provider, ProviderDescriptor } from '@brobot2/shared'

/**
 * What this window's catalogue answered about the providers, for code that builds text without a
 * client, such as the transcript fold. Before the catalogue answers, nothing is held. It is
 * reactive, so words computed from it change when the answer arrives.
 */
const held = shallowRef<ReadonlyMap<string, ProviderDescriptor>>(new Map())

/** Keeps the catalogue's answer. */
export function holdProviderNames(providers: readonly ProviderDescriptor[]): void {
  held.value = new Map(providers.map((one) => [one.id, one]))
}

/** A provider's name as the catalogue answered it, or undefined before it has. */
export function heldProviderName(provider: Provider): string | undefined {
  return held.value.get(provider)?.displayName
}

/** Whether an answer for the conversation is known to end when the provider's program stops. */
export function conversationGrantEndsWithAPause(provider: Provider | null): boolean {
  return (
    provider !== null &&
    held.value.get(provider)?.approval?.conversationGrantEndsWithAPause === true
  )
}
