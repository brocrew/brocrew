import { describe, expect, it } from 'vitest'
import { verifyChromeUiArchive } from '../smoke/chrome-ui-archive'
import { createRepoAwarePluginVerifier } from '../src/main/plugins/package-verifier'
import {
  catalogueBytes,
  manifestFor,
  packageFixture,
  preparedPackageFixture,
} from './plugin-package-fixtures'

// The archive helper the Chrome test fixture and the plugin smoke checks share verifies an archive
// against a catalogue entry it builds for it. The entry is in the archive's own format: a format-2
// package's entry names its authors. R-19 removed the veto on a format-2 entry without authors, so
// such an entry still verifies the same archive.
const chromeManifest = () => ({
  ...manifestFor(),
  id: 'chrome',
  platforms: [{ os: 'darwin' as const, cpu: 'arm64' as const }],
})

describe('a Chrome archive is verified in its own format', () => {
  it('a format-2 archive verifies, and its entry carries the authors', () => {
    const { archive } = preparedPackageFixture(chromeManifest())
    const { verified, release } = verifyChromeUiArchive(archive)
    expect(verified.manifest.format).toBe(2)
    expect(release.authors).toEqual(['fern-makers'])
  })

  it('a format-1 archive still verifies, with no authors', () => {
    const { archive } = packageFixture({ manifest: chromeManifest() })
    const { verified, release } = verifyChromeUiArchive(archive)
    expect(verified.manifest.format).toBe(1)
    expect(release).not.toHaveProperty('authors')
  })

  it('a format-2 entry without its authors still verifies the archive (R-19)', () => {
    const { archive } = preparedPackageFixture(chromeManifest())
    const { release } = verifyChromeUiArchive(archive)
    const { authors, ...withoutAuthors } = release
    expect(authors).toEqual(['fern-makers'])
    const verifier = createRepoAwarePluginVerifier({ target: { os: 'darwin', cpu: 'arm64' } })
    const verified = verifier
      .verifyCatalogue(catalogueBytes({ format: 2, entries: [withoutAuthors] }).bytes)
      .verifyPackage('chrome', release.version, archive)
    expect(verified.manifest.format).toBe(2)
    expect(verified.manifest.id).toBe('chrome')
  })
})
