import { parseRepoPluginList } from '../catalogue/repo-list'
import { pluginSha256 } from '../package-digests'
import type { PluginTarget } from '../package-schema'
import { PluginSupervisorError } from '../supervisor/protocol'
import type { LifecycleOptions } from './types'

const refuse = (): never => {
  throw new PluginSupervisorError('unavailable')
}

/** The catalogue sources this plugin owner has verified, by digest, with the plugin IDs each names. */
export class AdmittedCatalogues {
  private readonly ids = new Map<string, readonly string[]>()
  constructor(private readonly target: () => PluginTarget) {}
  get(digest: string): readonly string[] | undefined {
    return this.ids.get(digest)
  }
  retain(bytes: Uint8Array, ids: readonly string[]): void {
    const digest = pluginSha256(bytes)
    if (this.ids.has(digest)) return
    // Never evict a source underneath an attached or returning older app.
    if (this.ids.size >= 512) throw new PluginSupervisorError('incompatible')
    this.ids.set(digest, Object.freeze([...new Set(ids)].sort()))
  }
  retainRepoList(source: LifecycleOptions['repoList'], expected: string | undefined): void {
    if (!source) return
    if (!expected || pluginSha256(source.bytes) !== source.sha256) return refuse()
    const parsed = parseRepoPluginList(source.bytes, this.target(), source.appVersion)
    if (parsed.sha256 !== expected) return refuse()
    const fresh = parsed.legacyCatalogues.filter((one) => !this.ids.has(one.sha256))
    if (this.ids.size + fresh.length > 512) throw new PluginSupervisorError('incompatible')
    for (const view of fresh)
      this.retain(
        view.bytes,
        view.releases.map((one) => one.id),
      )
  }
  retainLegacyRepoList(source: LifecycleOptions['legacyRepoList']): void {
    if (!source) return
    if (pluginSha256(source.bytes) !== source.sha256) return refuse()
    const parsed = parseRepoPluginList(source.bytes, this.target(), source.appVersion)
    if (parsed.format !== 1) return refuse()
    const fresh = parsed.legacyCatalogues.filter((view) => !this.ids.has(view.sha256))
    if (this.ids.size + fresh.length > 512) throw new PluginSupervisorError('incompatible')
    for (const view of fresh)
      this.retain(
        view.bytes,
        view.releases.map((release) => release.id),
      )
  }
}
