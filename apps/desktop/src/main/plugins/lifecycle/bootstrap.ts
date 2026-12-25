import { loadRepoPluginList } from '../catalogue/repo-list'
import { localPluginArchive } from '../catalogue/local'
import { devPluginArchive } from '../catalogue/dev-source'
import { join } from 'node:path'
import { pathExists } from '../../recovery/files'
import { GlobalPluginState } from '../state/store'
import { immutableFile, sourceBytes } from '../node-host-files'
import { PLUGIN_LIMITS, pluginSha256 } from '../package-digests'
import { thisMachine } from '../package-schema'
import { createRepoAwarePluginVerifier } from '../package-verifier'
import { createSupervisorLifecycle } from './supervisor'
import { readPluginConfiguration } from './configuration'
import type { PluginSupervisor } from '../supervisor/owner'
import type { createPluginNodeHost } from '../node-host'
import type { PluginLifecyclePlan } from '../supervisor/launch-format'

/** Trusted immutable app launch input for the repo list. */
export async function bootstrapPluginLifecycle(options: {
  root: string
  workspaceRoots: readonly string[]
  owner: PluginSupervisor
  host: ReturnType<typeof createPluginNodeHost>
  plan: PluginLifecyclePlan
}) {
  const repo = options.plan
  const target = thisMachine()
  const catalogue = {
    bytes: await sourceBytes(repo.catalogue, PLUGIN_LIMITS.catalogueBytes),
  }
  if (pluginSha256(catalogue.bytes) !== repo.catalogueSha256) throw new Error('unavailable')
  // Empty catalogues still leave installed packages available.
  createRepoAwarePluginVerifier({
    target,
  }).verifyCatalogue(catalogue.bytes)
  const root = join(options.root, 'state')
  const exists = await pathExists(root)
  if (!exists) {
    // A partial/removed guard is never silently initialized again. Birth is outside all restore sets.
    const marker = join(options.root, 'lifecycle-state-born')
    if (await pathExists(marker)) throw new Error('unavailable')
    await immutableFile(marker, Buffer.from('1\n'))
  }
  const state = exists
    ? GlobalPluginState.open({ root, workspaceRoots: options.workspaceRoots })
    : GlobalPluginState.create({ root, workspaceRoots: options.workspaceRoots })
  try {
    const reads = new Map<string, Set<AbortController>>()
    const service = await createSupervisorLifecycle({
      owner: options.owner,
      host: options.host,
      personKey: repo.personKey,
      async read(id, connection, workspaceId) {
        const abort = new AbortController()
        const active = reads.get(id) ?? new Set<AbortController>()
        reads.set(id, active)
        active.add(abort)
        try {
          return await readPluginConfiguration(connection, abort.signal, workspaceId)
        } finally {
          active.delete(abort)
        }
      },
      lifecycle: {
        root: options.root,
        state,
        repoCatalogueSha256: repo.catalogueSha256,
        target,
        catalogue,
        names: repo.names,
        refreshCatalogue: repo.appVersion
          ? async () => {
              const list = await loadRepoPluginList({
                root: options.root,
                target,
                appVersion: repo.appVersion!,
                devSource: repo.devSource,
                fixtureSource: repo.fixtureSource,
              })
              return {
                catalogue: { bytes: list.bytes },
                repoCatalogueSha256: list.sha256,
                names: Object.fromEntries(list.entries.map((entry) => [entry.id, entry.name])),
              }
            }
          : undefined,
        // This is the central lifecycle gate. Person/broker consumers must use controller.admitted;
        // an invalidated run can never grant calls merely because its host is still alive.
        deny: (id) => {
          for (const read of reads.get(id) ?? []) read.abort()
          reads.delete(id)
        },
        // The trusted launch plan binds one source for the complete install; no local network fallback.
        download: repo.devSource
          ? async (release) => devPluginArchive(repo.devSource!, release)
          : repo.fixtureSource
            ? async (release) => localPluginArchive(repo.fixtureSource!, release)
            : undefined,
      },
    })
    void options.owner.closed.finally(() => state.close())
    return service
  } catch (error) {
    state.close()
    throw error
  }
}
