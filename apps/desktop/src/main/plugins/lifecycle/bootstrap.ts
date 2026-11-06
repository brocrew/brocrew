import { loadRepoPluginList, parseRepoPluginList } from '../catalogue/repo-list'
import { localPluginArchive } from '../catalogue/local'
import { devPluginArchive } from '../catalogue/dev-source'
import { join } from 'node:path'
import { GlobalPluginState } from '../state/store'
import { sourceBytes } from '../node-host-files'
import { PLUGIN_LIMITS, pluginSha256 } from '../package-digests'
import { thisMachine } from '../package-schema'
import { createRepoAwarePluginVerifier } from '../package-verifier'
import { createSupervisorLifecycle } from './supervisor'
import type { PluginSupervisor } from '../supervisor/owner'
import type { createPluginNodeHost } from '../node-host'
import type { PluginLifecyclePlan } from '../supervisor/launch-format'

/** Trusted app launch input for the repo list. */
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
  // Empty catalogues still leave installed packages available.
  createRepoAwarePluginVerifier({
    target,
    appVersion: repo.appVersion,
  }).verifyCatalogue(catalogue.bytes)
  let repoList: { bytes: Uint8Array; sha256: string; appVersion: string } | undefined
  if (repo.repoList) {
    if (!repo.appVersion)
      throw new Error('The plugin launch plan has a repo list but no app version')
    const bytes = await sourceBytes(repo.repoList.path, PLUGIN_LIMITS.catalogueBytes)
    const got = pluginSha256(bytes)
    if (got !== repo.repoList.sha256)
      throw new Error(
        `The plugin repo list at ${repo.repoList.path} changed: sha256 ${got}, expected ${repo.repoList.sha256}`,
      )
    // The app already parsed and admitted this list. Any supported list format is accepted here;
    // its own format no longer has to equal the source version the app asked for.
    parseRepoPluginList(bytes, target, repo.appVersion)
    repoList = { bytes, sha256: repo.repoList.sha256, appVersion: repo.appVersion }
  }
  const state = GlobalPluginState.open({
    root: join(options.root, 'state'),
    workspaceRoots: options.workspaceRoots,
  })
  try {
    const service = await createSupervisorLifecycle({
      owner: options.owner,
      host: options.host,
      personKey: repo.personKey,
      lifecycle: {
        root: options.root,
        state,
        appVersion: repo.appVersion,
        repoCatalogueSha256: repo.catalogueSha256,
        repoList,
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
                sourceVersion: repo.sourceVersion,
              })
              return {
                catalogue: { bytes: list.bytes },
                repoCatalogueSha256: list.sha256,
                repoList: {
                  bytes: list.rawBytes,
                  sha256: list.repoList.sha256,
                  appVersion: repo.appVersion!,
                },
                names: Object.fromEntries(list.entries.map((entry) => [entry.id, entry.name])),
              }
            }
          : undefined,
        deny() {},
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
