// The release workflow and release test a standalone plugin repository carries, written once.
const goSetup = `      - uses: actions/setup-go@v6
        with:
          go-version: '1.27.2'
          cache: false
`

/**
 * One workflow with two jobs: a tagged release that attaches the verified archives, and a manual
 * build-only run with no release or secret authority. `afterTypecheck` and `beforeBuild` hold whole
 * steps; `test` is the command that checks the built archives.
 */
export function releaseWorkflow({
  id,
  name,
  releaseMinutes,
  go = false,
  afterTypecheck = '',
  beforeBuild = '',
  build = 'npm run build -- artifact',
  test = 'npm test',
  testEnv = '',
  archives,
}) {
  const repository = `brocrew/brocrew-plugin-${id}`
  const steps = (fetchDepth) => `      - uses: actions/checkout@v7
        with:
          persist-credentials: false
${fetchDepth}      - uses: actions/setup-node@v7
        with:
          node-version: '22.23.3'
${go ? goSetup : ''}      - run: npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
      - run: npm ci --prefix plugins/${id} --ignore-scripts --no-audit --no-fund
      - run: npm run typecheck
${afterTypecheck}`
  const checked = (extra) => `      - run: ${test}
        env:
          BROCREW_${id.toUpperCase()}_TEST_ARTIFACT: \${{ github.workspace }}/artifact
${extra}`
  return `name: ${name} release
on:
  push:
    tags: ['v*']
  workflow_dispatch:
permissions:
  contents: read
jobs:
  release:
    if: github.repository == '${repository}' && github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')
    runs-on: ubuntu-latest
    timeout-minutes: ${releaseMinutes}
    permissions:
      contents: write
    env:
      BROCREW_PLUGIN_SOURCE_COMMIT: \${{ github.sha }}
    steps:
${steps('')}${beforeBuild}      - run: ${build}
${checked(testEnv)}      - name: Attach verified archives to the release
        if: startsWith(github.ref, 'refs/tags/v')
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          GH_REPO: ${repository}
          TAG: \${{ github.ref_name }}
        run: |
          set -eu
          test "$TAG" = "v$(node -p "require('./plugins/${id}/manifest-template.json').version")"
          gh release view "$TAG" >/dev/null 2>&1 || gh release create "$TAG" --title "$TAG" --notes '${name} plugin for BroCrew'
          gh release upload "$TAG" ${archives
            .flatMap((one) => [one, one.replace(/\.tar\.gz$/, '.json')])
            .map((one) => `artifact/${one}`)
            .join(' ')} artifact/plugin-list-entry.json
  build-only:
    if: github.repository == '${repository}' && github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    timeout-minutes: 30
    permissions:
      contents: read
    env:
      BROCREW_PLUGIN_SOURCE_COMMIT: \${{ github.sha }}
    steps:
${steps('          fetch-depth: 1\n')}      - run: ${build}
${checked('')}      - uses: actions/upload-artifact@v4
        with:
          name: ${id}-build-only-\${{ github.sha }}
          path: artifact/
          if-no-files-found: error
          retention-days: 14
`
}

/** The release test: the built archives, their pins and manifests, and any extra checks. */
export function releaseTest({ id, names, extra = '' }) {
  return `import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
const folder = process.env.BROCREW_${id.toUpperCase()}_TEST_ARTIFACT
const names = ${JSON.stringify(names).replaceAll('"', "'").replaceAll(',', ', ')}
it.skipIf(!folder)('pins the platform-neutral gzip header bytes', () => {
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(folder!, name + '.tar.gz'))
    expect([...bytes.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 255])
  }
})
it.skipIf(!folder)('publishes exactly the built archives and their fixed repository pins, one target each', () => {
  const entry = JSON.parse(fs.readFileSync(path.join(folder!, 'plugin-list-entry.json'), 'utf8'))
  expect(entry.targets.map((one: { os: string; cpu: string }) => '${id}-' + one.os + '-' + one.cpu)).toEqual(names)
  for (const [index, name] of names.entries()) {
    const target = entry.targets[index]
    const bytes = fs.readFileSync(path.join(folder!, name + '.tar.gz'))
    expect(bytes.length).toBe(target.bytes)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(target.sha256)
    expect(gunzipSync(bytes).equals(fs.readFileSync(path.join(folder!, name, '${id}.tar')))).toBe(true)
    expect(target.url).toBe('https://github.com/brocrew/brocrew-plugin-${id}/releases/download/v' + entry.version + '/' + name + '.tar.gz')
    const manifestBytes = fs.readFileSync(path.join(folder!, name + '.json'))
    expect(createHash('sha256').update(manifestBytes).digest('hex')).toBe(target.manifestSha256)
    const manifest = JSON.parse(manifestBytes.toString('utf8'))
    expect(manifest.sourceCommit).toBe(entry.sourceCommit)
    expect(manifest.sourceCommit).toBe(process.env.BROCREW_PLUGIN_SOURCE_COMMIT)
    expect(manifest.platforms).toEqual([{ os: target.os, cpu: target.cpu }])
  }
})
${extra}`
}
