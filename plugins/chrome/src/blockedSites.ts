/** The person's one list of sites that stay closed in every profile of the plugin's Chrome. */
import { domainToUnicode } from 'node:url'

/** What keeps a running Chrome from holding the list. */
export type BlockGap = 'extensions-off' | 'off' | 'unavailable'
export const NOT_A_SITE = 'Enter a site, such as example.com.'
const SITE = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/

const hostOf = (address: string): string | undefined => {
  try {
    return new URL(address).hostname.replace(/\.$/, '')
  } catch {
    return undefined
  }
}
/** The site in what a person typed, a name or a whole address, spelled as Chrome spells it. */
export function siteOf(typed: string): string | undefined {
  const text = typed.trim()
  const host = hostOf(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  const site = host?.replace(/^www\.(?=.+\.)/, '')
  return site && SITE.test(site) ? site : undefined
}
export const savedSites = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'string' && SITE.test(one)) : []
export const withSite = (sites: readonly string[], site: string, blocked: boolean): string[] => [
  ...sites.filter((one) => one !== site),
  ...(blocked ? [site] : []),
]
/** As a person reads them: müller.example, not xn--mller-kva.example. */
export const readableSites = (sites: readonly string[]): string[] => sites.map(domainToUnicode)

/** The listed site an address belongs to. */
export function listedSite(sites: readonly string[], address: string): string | undefined {
  const host = hostOf(address)
  return host && sites.find((one) => host === one || host.endsWith(`.${one}`))
}
/** What an agent reads when an address is on the list; nothing when it isn't. */
export function blockedLine(sites: readonly string[], address: string): string | undefined {
  const site = listedSite(sites, address)
  return site
    ? `${domainToUnicode(site)} is blocked in BroCrew’s Chrome. The page wasn’t opened. Don’t try another way; tell the person if you need this site.`
    : undefined
}
const ASK = 'or use another profile.'
export const GAP_LINES: Readonly<Record<BlockGap, string>> = {
  'extensions-off': `Nothing was opened. Some sites are blocked, and this profile can’t block them while Extensions is off. Ask the person to turn it on in Settings → Plugins → Chrome, ${ASK}`,
  off: `Nothing was opened. Some sites are blocked, and this profile can’t block them while the BroCrew helper is off. Ask the person to turn it on in Settings → Plugins → Chrome, ${ASK}`,
  unavailable: `Nothing was opened. Some sites are blocked, and this profile can’t block them because the BroCrew helper didn’t answer. Try again, ${ASK}`,
}
