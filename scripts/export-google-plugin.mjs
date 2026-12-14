// Explicit local source export; never copies history, dependency folders or pushes a repository.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { exportPluginRepository } from './plugin-source.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function exportGooglePlugin(destination) {
  exportPluginRepository(root, destination, 'google', { readme, releaseTest, workflow })
  fs.copyFileSync(
    path.join(root, 'scripts/write-google-client.mjs'),
    path.join(destination, 'scripts/write-google-client.mjs'),
  )
}
const readme =
  '# Google plugin for BroCrew\n\nThis repository is a clean source export of the Google plugin maintained and integration-tested with BroCrew. It contains no app history, no Google sign-in and no mail or files. Its release workflow builds the archive for macOS arm64, runs the tests against made-up mailboxes and Drives, and emits the entry for BroCrew’s plugin list. Users install from Settings → Plugins and sign in with Google in their own browser; they run no commands and supply no key or token.\n\nThe Google client id and secret of BroCrew’s Desktop-app client are not in this source. The release workflow takes them from one repository secret and builds them into the archive. Google says a Desktop app’s secret is not confidential, and the archive is public.\n'
const releaseTest = `import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
const folder = process.env.BROCREW_GOOGLE_TEST_ARTIFACT
const names = ['google-darwin-arm64']
it.skipIf(!folder)('pins the platform-neutral gzip header bytes', () => {
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(folder!, name + '.tar.gz'))
    expect([...bytes.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 255])
  }
})
it.skipIf(!folder)('publishes exactly the built archives and their fixed repository pins, one target each', () => {
  const entry = JSON.parse(fs.readFileSync(path.join(folder!, 'plugin-list-entry.json'), 'utf8'))
  expect(entry.targets.map((one: { os: string; cpu: string }) => 'google-' + one.os + '-' + one.cpu)).toEqual(names)
  for (const [index, name] of names.entries()) {
    const target = entry.targets[index]
    const bytes = fs.readFileSync(path.join(folder!, name + '.tar.gz'))
    expect(bytes.length).toBe(target.bytes)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(target.sha256)
    expect(gunzipSync(bytes).equals(fs.readFileSync(path.join(folder!, name, 'google.tar')))).toBe(true)
    expect(target.url).toBe('https://github.com/brocrew/brocrew-plugin-google/releases/download/v' + entry.version + '/' + name + '.tar.gz')
    const manifest = JSON.parse(fs.readFileSync(path.join(folder!, name, 'package/plugin.json'), 'utf8'))
    expect(manifest.sourceCommit).toBe(entry.sourceCommit)
    expect(manifest.sourceCommit).toBe(process.env.BROCREW_PLUGIN_SOURCE_COMMIT)
    expect(manifest.platforms).toEqual([{ os: target.os, cpu: target.cpu }])
  }
})
it.skipIf(!folder || !process.env.BROCREW_GOOGLE_REQUIRE_CLIENT)('builds the Google client into the archive', () => {
  const client = JSON.parse(fs.readFileSync('plugins/google/oauth-client.json', 'utf8'))
  for (const name of names) {
    const server = fs.readFileSync(path.join(folder!, name, 'package/server.mjs'), 'utf8')
    // Booleans only: a failing check must not print the server or the client into a log.
    expect(Boolean(client.clientId)).toBe(true)
    expect(server.includes(client.clientId)).toBe(true)
    expect(server.includes(client.clientSecret)).toBe(true)
  }
})
`
const workflow = `name: Google release
on:
  push:
    tags: ['v*']
  workflow_dispatch:
permissions:
  contents: read
jobs:
  release:
    if: github.repository == 'brocrew/brocrew-plugin-google' && github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')
    runs-on: ubuntu-latest
    timeout-minutes: 20
    permissions:
      contents: write
    env:
      BROCREW_PLUGIN_SOURCE_COMMIT: \${{ github.sha }}
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: '22.23.3'
      - run: npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
      - run: npm ci --prefix plugins/google --ignore-scripts --no-audit --no-fund
      - run: npm run typecheck
      - run: npm test -- plugins/google/test
      - name: Put the Google client in the source
        env:
          GOOGLE_OAUTH_CLIENT: \${{ secrets.GOOGLE_OAUTH_CLIENT }}
        run: node scripts/write-google-client.mjs plugins/google/oauth-client.json
      - run: npm run build -- artifact
      - run: npm test -- release-test
        env:
          BROCREW_GOOGLE_TEST_ARTIFACT: \${{ github.workspace }}/artifact
          BROCREW_GOOGLE_REQUIRE_CLIENT: '1'
      - name: Attach verified archives to the release
        if: startsWith(github.ref, 'refs/tags/v')
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          GH_REPO: brocrew/brocrew-plugin-google
          TAG: \${{ github.ref_name }}
        run: |
          set -eu
          test "$TAG" = "v$(node -p "require('./plugins/google/manifest-template.json').version")"
          gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --title "$TAG" --notes 'Google plugin for BroCrew'
          gh release upload "$TAG" artifact/google-darwin-arm64.tar.gz artifact/plugin-list-entry.json
  build-only:
    if: github.repository == 'brocrew/brocrew-plugin-google' && github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    permissions:
      contents: read
    env:
      BROCREW_PLUGIN_SOURCE_COMMIT: \${{ github.sha }}
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
          fetch-depth: 1
      - uses: actions/setup-node@v7
        with:
          node-version: '22.23.3'
      - run: npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
      - run: npm ci --prefix plugins/google --ignore-scripts --no-audit --no-fund
      - run: npm run typecheck
      - run: npm test -- plugins/google/test
      - run: npm run build -- artifact
      - run: npm test -- release-test
        env:
          BROCREW_GOOGLE_TEST_ARTIFACT: \${{ github.workspace }}/artifact
      - uses: actions/upload-artifact@v4
        with:
          name: google-build-only-\${{ github.sha }}
          path: artifact/
          if-no-files-found: error
          retention-days: 14
`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportGooglePlugin(path.resolve(process.argv[2] ?? ''))
