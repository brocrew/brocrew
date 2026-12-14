import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { GOOGLE_RELEASE_TARGETS } from '../../plugins/google/build.mjs'
import { exportGooglePlugin } from '../export-google-plugin.mjs'

const folders = []
const folder = () => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-google-release-'))
  folders.push(made)
  return made
}
afterEach(() => {
  for (const made of folders.splice(0)) fs.rmSync(made, { recursive: true, force: true })
})

it('releases the Apple-silicon Mac archive only', () => {
  expect(GOOGLE_RELEASE_TARGETS).toEqual([{ os: 'darwin', cpu: 'arm64' }])
})

it('takes the Google client from the secret in the tagged release job and ships the source with none', () => {
  const exported = path.join(folder(), 'source')
  exportGooglePlugin(exported)
  const workflow = fs.readFileSync(path.join(exported, '.github/workflows/release.yml'), 'utf8')
  const [release] = workflow.split('\n  build-only:\n')
  expect(release).toContain('GOOGLE_OAUTH_CLIENT: ${{ secrets.GOOGLE_OAUTH_CLIENT }}')
  expect(release).toContain("BROCREW_GOOGLE_REQUIRE_CLIENT: '1'")
  expect(fs.readFileSync(path.join(exported, 'plugins/google/oauth-client.json'), 'utf8')).toBe(
    fs.readFileSync(path.join(import.meta.dirname, '../../plugins/google/oauth-client.json'), 'utf8'),
  )
})
