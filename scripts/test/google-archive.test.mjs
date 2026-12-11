import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { finalizePackage } from '../../plugins/shared/package-archive.mjs'
import { createRepoAwarePluginVerifier } from '../../apps/desktop/src/main/plugins/package-verifier'
import { catalogueBytes } from '../../apps/desktop/test/plugin-package-fixtures'

const root = fileURLToPath(new URL('../../plugins/google', import.meta.url))

// The server bundle needs the plugin's own installed packages, which this project does not have. A
// stand-in file takes its place: what the app checks here is the manifest and the page's files.
it.each([
  { os: 'darwin', cpu: 'arm64' },
  { os: 'win32', cpu: 'x64' },
])('lays out a Google package the app verifies for $os', (target) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-google-archive-'))
  try {
    const payload = path.join(folder, 'package')
    fs.mkdirSync(payload, { recursive: true })
    fs.writeFileSync(path.join(payload, 'server.mjs'), 'export {}\n')
    fs.cpSync(path.join(root, 'ui'), path.join(payload, 'ui'), { recursive: true })
    fs.cpSync(path.join(root, '../shared/ui'), path.join(payload, 'ui'), { recursive: true })
    const release = finalizePackage({
      root,
      destination: folder,
      sourceCommit: 'b'.repeat(40),
      target,
      archiveName: 'google.tar',
      receipt: {},
    })
    const archive = fs.readFileSync(path.join(folder, 'google.tar'))
    const verified = createRepoAwarePluginVerifier({ target })
      .verifyCatalogue(catalogueBytes({ format: 2, entries: [release] }).bytes)
      .verifyPackage('google', release.version, archive)
    expect(verified.compatibility).toEqual({ host: true, tools: true, ui: true })
    expect(verified.manifest.server?.entry).toBe('server.mjs')
    expect(verified.filePaths).toContain('ui/index.html')
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
})
