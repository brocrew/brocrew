// Explicit local source export; never copies history, dependency folders or pushes a repository.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { exportPluginRepository } from './plugin-source.mjs'
import { releaseWorkflow } from './plugin-release-files.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function exportChromePlugin(destination) {
  exportPluginRepository(root, destination, 'chrome', {
    readme,
    releaseTest,
    workflow,
    sharedSources: ['packages/shared/src/windows-process-table.ts'],
  })
}
const readme =
  '# Chrome plugin for BroCrew\n\nThis repository is a clean source export of the Chrome plugin maintained and integration-tested with BroCrew. It contains no app history or client data. Its release workflow builds a deterministic archive, runs tests with fake browsers and emits the entry for BroCrew’s plugin list. Users install from Settings → Plugins; they run no commands and supply no key or token.\n\nThe first supported app target is macOS arm64. Windows and Linux app hosts are not enabled by this release. App-level archive verification and lifecycle tests remain in the BroCrew source repository.\n'
const releaseTest = `import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
const names = ['chrome-darwin-arm64', 'chrome-win32-x64']
it('pins the platform-neutral gzip header bytes', () => {
  const folder = process.env.BROCREW_CHROME_TEST_ARTIFACT
  expect(folder).toBeTruthy()
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(folder!, name + '.tar.gz'))
    expect([...bytes.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 255])
  }
})
it('publishes exactly the built archives and their fixed repository pins, one target each', () => {
  const folder = process.env.BROCREW_CHROME_TEST_ARTIFACT
  expect(folder).toBeTruthy()
  const entry = JSON.parse(fs.readFileSync(path.join(folder!, 'plugin-list-entry.json'), 'utf8'))
  expect(entry.targets.map((one: { os: string; cpu: string }) => 'chrome-' + one.os + '-' + one.cpu)).toEqual(names)
  for (const [index, name] of names.entries()) {
    const target = entry.targets[index]
    const manifest = JSON.parse(fs.readFileSync(path.join(folder!, name, 'package/plugin.json'), 'utf8'))
    expect(manifest.sourceCommit).toBe(entry.sourceCommit)
    expect(manifest.sourceCommit).toBe(process.env.BROCREW_PLUGIN_SOURCE_COMMIT)
    const bytes = fs.readFileSync(path.join(folder!, name + '.tar.gz'))
    expect(bytes.length).toBe(target.bytes)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(target.sha256)
    expect(gunzipSync(bytes).equals(fs.readFileSync(path.join(folder!, name, 'chrome.tar')))).toBe(true)
    expect(target.url).toBe('https://github.com/brocrew/brocrew-plugin-chrome/releases/download/v' + entry.version + '/' + name + '.tar.gz')
  }
})
`
const workflow = releaseWorkflow({
  id: 'chrome',
  name: 'Chrome',
  releaseMinutes: 20,
  go: true,
  archives: ['chrome-darwin-arm64.tar.gz', 'chrome-win32-x64.tar.gz'],
})
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportChromePlugin(path.resolve(process.argv[2] ?? ''))
