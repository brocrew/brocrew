import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { finalizePackage } from '../../plugins/shared/package-archive.mjs'
import { CALLER_IDENTITY_FEATURE } from '../../plugins/shared/conversation-messages'
import { createRepoAwarePluginVerifier } from '../../apps/desktop/src/main/plugins/package-verifier'
import { catalogueBytes } from '../../apps/desktop/test/plugin-package-fixtures'

const root = fileURLToPath(new URL('../../plugins/elevenlabs/', import.meta.url))
const template = JSON.parse(fs.readFileSync(path.join(root, 'manifest-template.json')))
const artifacts = process.env.ELEVENLABS_TEST_ARCHIVES

function layOutFixture(folder, target) {
  const payload = path.join(folder, 'package')
  fs.mkdirSync(path.join(payload, 'ui'), { recursive: true })
  for (const { path: asset } of template.ui.assets) {
    const own = path.join(root, asset)
    const input = fs.existsSync(own) ? own : path.join(root, '../shared/ui', path.basename(asset))
    fs.copyFileSync(input, path.join(payload, asset))
  }
  fs.writeFileSync(
    path.join(payload, 'server.mjs'),
    '// Stand-in for verifier tests without plugin dependencies.\n',
  )
  return finalizePackage({
    root,
    destination: folder,
    target,
    sourceCommit: 'e'.repeat(40),
    archiveName: 'elevenlabs.tar',
  })
}

it.each(template.platforms)(
  'verifies the ElevenLabs $os/$cpu archive and requires caller identity',
  (target) => {
    const folder = artifacts
      ? path.join(artifacts, `${target.os}-${target.cpu}`)
      : fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-speech-package-'))
    try {
      const release = artifacts
        ? JSON.parse(fs.readFileSync(path.join(folder, 'fixture-release.json')))
        : layOutFixture(folder, target)
      const archive = fs.readFileSync(path.join(folder, 'elevenlabs.tar'))
      const catalogue = catalogueBytes({ format: 2, entries: [release] }).bytes
      const check = (features) => {
        const api = { major: 1, minor: 0, features: [] }
        return createRepoAwarePluginVerifier({
          target,
          apiSupport: { host: { ...api, features }, tools: api, ui: api },
        })
          .verifyCatalogue(catalogue)
          .verifyPackage('elevenlabs', release.version, archive)
      }
      expect(check(['contributions-v1']).compatibility.host).toBe(false)
      const verified = check(['contributions-v1', CALLER_IDENTITY_FEATURE])
      expect(verified.compatibility).toEqual({ host: true, tools: true, ui: true })
      const { ui, permissions } = verified.manifest
      expect(ui.methodSchemas.proposeConfig.properties.key).toMatchObject({ type: 'string' })
      expect(permissions.description).toContain('Text agents send goes to ElevenLabs')
      expect(verified.filePaths).toContain(ui.entry)
    } finally {
      if (!artifacts) fs.rmSync(folder, { recursive: true, force: true })
    }
  },
)
