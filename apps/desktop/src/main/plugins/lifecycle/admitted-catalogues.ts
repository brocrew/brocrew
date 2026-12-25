import { pluginSha256 } from '../package-digests'
import { PluginSupervisorError } from '../supervisor/protocol'

/** The catalogue sources this plugin owner has verified, by digest, with the plugin IDs each names. */
export class AdmittedCatalogues {
  private readonly ids = new Map<string, readonly string[]>()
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
}
