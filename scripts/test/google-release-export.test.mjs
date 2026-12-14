import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { GOOGLE_RELEASE_TARGETS } from '../../plugins/google/build.mjs'
import { exportGooglePlugin } from '../export-google-plugin.mjs'
import { writeGoogleClient } from '../write-google-client.mjs'

const folders = []
const folder = () => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-google-release-'))
  folders.push(made)
  return made
}
afterEach(() => {
  for (const made of folders.splice(0)) fs.rmSync(made, { recursive: true, force: true })
})
const client = {
  clientId: '123456789-fictionalclient.apps.googleusercontent.com',
  clientSecret: 'FICTIONAL-secret_value-0123456789',
}

it('releases the Apple-silicon Mac archive only', () => {
  expect(GOOGLE_RELEASE_TARGETS).toEqual([{ os: 'darwin', cpu: 'arm64' }])
})

it('takes the Google client from the secret only in the tagged release job', () => {
  const exported = path.join(folder(), 'source')
  exportGooglePlugin(exported)
  const workflow = fs.readFileSync(path.join(exported, '.github/workflows/release.yml'), 'utf8')
  const [release, buildOnly] = workflow.split('\n  build-only:\n')
  expect(release).toContain('GOOGLE_OAUTH_CLIENT: ${{ secrets.GOOGLE_OAUTH_CLIENT }}')
  expect(release).toContain("BROCREW_GOOGLE_REQUIRE_CLIENT: '1'")
  expect(buildOnly).not.toMatch(/secrets\.|GOOGLE_OAUTH_CLIENT|write-google-client/)
  expect(fs.existsSync(path.join(exported, 'scripts/write-google-client.mjs'))).toBe(true)
  expect(fs.readFileSync(path.join(exported, 'plugins/google/oauth-client.json'), 'utf8')).toBe(
    fs.readFileSync(path.join(import.meta.dirname, '../../plugins/google/oauth-client.json'), 'utf8'),
  )
})

it('writes the client only when the secret has both parts, in either form, and never prints it', () => {
  const file = path.join(folder(), 'oauth-client.json')
  for (const given of [
    { ...client, extra: 'ignored' },
    { installed: { client_id: client.clientId, client_secret: client.clientSecret, other: 'x' } },
  ]) {
    fs.rmSync(file, { force: true })
    writeGoogleClient({ GOOGLE_OAUTH_CLIENT: JSON.stringify(given) }, file)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(client)
  }
  for (const bad of [
    undefined,
    'not json FICTIONAL-secret_value-0123456789',
    JSON.stringify({ clientId: client.clientId }),
    JSON.stringify({ ...client, clientId: 'x' }),
    JSON.stringify({ ...client, clientSecret: '' }),
  ])
    expect(() => writeGoogleClient({ GOOGLE_OAUTH_CLIENT: bad }, file)).toThrow(
      'GOOGLE_OAUTH_CLIENT must be the Desktop app client JSON from Google.',
    )
})
