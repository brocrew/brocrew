import { HEARS, READS_ALOUD } from '../../shared/plugin-settings'
import { downloadPluginBytes } from './catalogue/download'
import type { loadRepoPluginList } from './catalogue/repo-list'
import { dictationNote } from './lifecycle/dictation'
import { speakingNote } from './lifecycle/speaking'
import { PLUGIN_LIMITS } from './package-digests'
import { parsePluginManifest, type PluginManifest } from './package-schema'

export const KINDS_FEATURE = 'kinds-v1'
const READ_WAITS = 10_000

/** The jobs the app would give a plugin, as shown beside its name. */
export function pluginKinds(manifest: PluginManifest): string[] {
  return [
    ...(dictationNote(manifest) === null ? [] : [HEARS]),
    ...(speakingNote(manifest) === null ? [] : [READS_ALOUD]),
  ]
}

type PluginList = Pick<Awaited<ReturnType<typeof loadRepoPluginList>>, 'releases'>
/**
 * The same for plugins that are not installed. A release has each archive's manifest beside it, and
 * the list pins its digest. Without that file, or a readable one, a plugin has no words.
 */
export function kindsBeforeInstalling(signal: AbortSignal) {
  const known = new Map<string, readonly string[]>()
  let asked: { list?: PluginList; digests: Set<string> } = { digests: new Set() }
  const listed = (list: PluginList, id: string) => list.releases.find((one) => one.id === id)
  return {
    of: (list: PluginList, id: string): readonly string[] | undefined =>
      known.get(listed(list, id)?.manifestSha256 ?? ''),
    /** Each manifest once, and again after a failure only with a newly loaded list. */
    async read(list: PluginList, ids: readonly string[]): Promise<void> {
      if (asked.list !== list) asked = { list, digests: new Set() }
      const { digests } = asked
      await Promise.all(
        ids.map(async (id) => {
          const one = listed(list, id)
          if (!one || known.has(one.manifestSha256) || digests.has(one.manifestSha256)) return
          digests.add(one.manifestSha256)
          try {
            const bytes = await downloadPluginBytes({
              url: one.archive.url.replace(/\.tar(?:\.gz)?$/, '.json'),
              maximum: PLUGIN_LIMITS.manifestBytes,
              sha256: one.manifestSha256,
              milliseconds: READ_WAITS,
              signal,
            })
            known.set(one.manifestSha256, pluginKinds(parsePluginManifest(bytes)))
          } catch {
            // Releases made before these files have none.
          }
        }),
      )
    },
  }
}
