import { SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared/providers'

export type ProviderNameLookup = (provider: Provider) => string | undefined
const list = new Intl.ListFormat('en', { type: 'conjunction' })

/** All supplied names in provider order, or the generic phrase while names are unread. */
export function allProviderNames(nameOf?: ProviderNameLookup): string {
  const names = SUPPORTED_PROVIDERS.map((provider) => nameOf?.(provider))
  return names.every((name): name is string => name !== undefined && name !== '')
    ? list.format(names)
    : 'the providers'
}
