/** Offline archive verification only. No server module is imported or executed. */
import { readPluginArchive } from '../src/main/plugins/package-archive'
import { parsePluginManifest, type PluginRelease } from '../src/main/plugins/package-schema'
import { createRepoAwarePluginVerifier } from '../src/main/plugins/package-verifier'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { catalogueBytes } from '../test/plugin-package-fixtures'
export function verifyChromeUiArchive(archive: Buffer, compression: 'tar' | 'tar.gz' = 'tar') {
  const files = readPluginArchive(archive, compression),
    manifest = parsePluginManifest(files.get('plugin.json')!)
  // ⚑ The entry in the archive's own format: a format-2 package names its authors.
  const release: PluginRelease = {
    ...(manifest.format === 2 ? { authors: manifest.authors } : {}),
    id: manifest.id,
    version: manifest.version,
    sourceCommit: manifest.sourceCommit,
    platforms: manifest.platforms,
    archive: {
      url: 'https://plugins.example.invalid/chrome.tar',
      compression,
      size: archive.length,
      sha256: pluginSha256(archive),
    },
    manifestSha256: pluginSha256(files.get('plugin.json')!),
  }
  const catalogue = catalogueBytes({ format: manifest.format, entries: [release] })
  const verified = createRepoAwarePluginVerifier({
    target: { os: 'darwin', cpu: 'arm64' },
  })
    .verifyCatalogue(catalogue.bytes)
    .verifyPackage('chrome', manifest.version, archive)
  return { verified, release }
}
