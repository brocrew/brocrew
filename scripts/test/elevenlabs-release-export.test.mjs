import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ELEVENLABS_TARGETS } from '../../plugins/elevenlabs/build.mjs'
import { exportElevenLabsPlugin } from '../export-elevenlabs-plugin.mjs'

const folders = []
afterEach(() => {
  for (const made of folders.splice(0)) fs.rmSync(made, { recursive: true, force: true })
})

it('releases the Apple-silicon Mac and the Windows archives, each with its own manifest target', () => {
  expect(ELEVENLABS_TARGETS).toEqual([
    { os: 'darwin', cpu: 'arm64' },
    { os: 'win32', cpu: 'x64' },
  ])
})

it('asks for the first app that offers the caller identity the plugin requires', () => {
  const root = path.join(import.meta.dirname, '../..')
  const metadata = JSON.parse(
    fs.readFileSync(path.join(root, 'plugins/elevenlabs/catalogue-metadata.json'), 'utf8'),
  )
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'plugins/elevenlabs/manifest-template.json'), 'utf8'),
  )
  expect(manifest.hostApi.requiredFeatures).toContain('caller-identity-v1')
  expect(metadata.minAppVersion).toBe('0.2.77')
})

it('exports the plugin source and its shared helpers with no key, history or app code', () => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-elevenlabs-export-'))
  folders.push(made)
  const exported = path.join(made, 'source')
  exportElevenLabsPlugin(exported)
  const names = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else names.push(path.relative(exported, full).split(path.sep).join('/'))
    }
  }
  walk(exported)
  expect(names).toEqual(
    expect.arrayContaining(['plugins/elevenlabs/src/index.ts', '.github/workflows/release.yml']),
  )
  expect(names.filter((one) => /^(apps|packages)\//.test(one))).toEqual([])
  expect(names.filter((one) => /(^|\/)\.git(\/|$)|node_modules/.test(one))).toEqual([])
  const workflow = fs.readFileSync(path.join(exported, '.github/workflows/release.yml'), 'utf8')
  expect(workflow).toContain("github.repository == 'brocrew/brocrew-plugin-elevenlabs'")
  expect(workflow).toContain(
    'artifact/elevenlabs-darwin-arm64.tar.gz artifact/elevenlabs-darwin-arm64.json artifact/elevenlabs-win32-x64.tar.gz artifact/elevenlabs-win32-x64.json',
  )
  expect(workflow).not.toMatch(/secrets\.(?!GITHUB_TOKEN)/)
  const readme = fs.readFileSync(path.join(exported, 'README.md'), 'utf8')
  expect(readme).toContain('goes to ElevenLabs')
  expect(readme).toContain('Windows have not been run on a real Windows PC')
})
