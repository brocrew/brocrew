/**
 * The parts of a provider's Details sheet, in the order they are drawn. Each folds, and a fold
 * holds for every provider. A new part is one name here, its first-time state below, and its part
 * on `ProviderCard.vue`.
 */
export const PROVIDER_PARTS = ['version', 'resources'] as const

export type ProviderPart = (typeof PROVIDER_PARTS)[number]

/** Running work is open at first. */
export const OPEN_AT_FIRST: Readonly<Record<ProviderPart, boolean>> = {
  version: false,
  resources: true,
}

/** Where a part's open or folded state is remembered on this computer. */
export function partKey(part: ProviderPart): string {
  return `brobot2.providers.open.${part}`
}
