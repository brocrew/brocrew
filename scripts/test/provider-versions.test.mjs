import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import providers from '../provider-versions.json' with { type: 'json' }
import { run, watchProviders } from '../provider-versions.mjs'

test('a third provider joins through a data row and still prepares after an earlier failure', async ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'provider-versions-test-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const desktop = 'apps/desktop/package.json'
  const runtime = 'packages/runtime/package.json'
  const manifests = {
    [desktop]: {
      dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.9', 'test-provider': '1.9.0' },
      optionalDependencies: {
        '@openai/codex-darwin-arm64': 'npm:@openai/codex@0.167.1-darwin-arm64',
        '@openai/codex-win32-x64': 'npm:@openai/codex@0.167.1-win32-x64',
      },
    },
    [runtime]: { dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.9' } },
  }
  for (const [file, contents] of Object.entries(manifests)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), JSON.stringify(contents))
  }
  const third = {
    id: 'test-provider',
    package: 'test-provider',
    pins: [{ file: desktop, section: 'dependencies', name: 'test-provider', spec: '{version}' }],
  }

  const reports = []
  const patches = []
  const versions = new Map([
    ['@anthropic-ai/claude-agent-sdk', '0.3.10'],
    ['@openai/codex', '0.174.0'],
    ['test-provider', '1.10.0'],
  ])
  const passed = await watchProviders({
    root,
    rows: [...providers, third],
    latest: (name) => versions.get(name),
    report: (line) => reports.push(line),
    async prepare(row, _pinned, version, writePins) {
      if (row === third && process.platform === 'linux') {
        const pid = readFileSync(join(root, 'codex', 'descendant.pid'), 'utf8')
        // A reparented child may remain briefly as a zombie after the group is killed.
        await expect
          .poll(() => {
            try {
              return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z ')
            } catch (error) {
              if (error.code === 'ENOENT') return true
              throw error
            }
          })
          .toBe(true)
      }
      const candidate = join(root, row.id)
      cpSync(join(root, 'apps'), join(candidate, 'apps'), { recursive: true })
      cpSync(join(root, 'packages'), join(candidate, 'packages'), { recursive: true })
      writePins(candidate)
      patches.push(`${row.id}-${version}`)
      if (row.protocol) {
        if (process.platform !== 'linux') throw new Error('incompatible protocol')
        const childScript = [
          "process.on('SIGTERM', () => {})",
          "require('node:fs').writeFileSync('descendant.pid', String(process.pid))",
          'setInterval(() => {}, 1000)',
        ].join(';')
        const parentScript = [
          "require('node:child_process').spawn(process.execPath, ['-e', process.argv[1]])",
          'setInterval(() => {}, 1000)',
        ].join(';')
        run(candidate, process.execPath, ['-e', parentScript, childScript], { timeout: 1000 })
      }
    },
  })

  assert.equal(passed, false)
  assert.deepEqual(
    patches,
    ['claude-code-0.3.10', 'codex-0.174.0', 'test-provider-1.10.0'],
    reports.join('\n'),
  )
  assert.match(
    reports.join('\n'),
    process.platform === 'linux'
      ? /codex: failed — Killed while running:/
      : /codex: failed — incompatible protocol/,
  )
  const manifest = (provider, file) => JSON.parse(readFileSync(join(root, provider, file), 'utf8'))
  assert.equal(
    manifest('claude-code', runtime).dependencies['@anthropic-ai/claude-agent-sdk'],
    '0.3.10',
  )
  const codex = manifest('codex', desktop).optionalDependencies
  assert.deepEqual(codex, {
    '@openai/codex-darwin-arm64': 'npm:@openai/codex@0.174.0-darwin-arm64',
    '@openai/codex-win32-x64': 'npm:@openai/codex@0.174.0-win32-x64',
  })
  assert.equal(manifest('test-provider', desktop).dependencies['test-provider'], '1.10.0')
  assert.deepEqual(JSON.parse(readFileSync(join(root, desktop), 'utf8')), manifests[desktop])

  assert.equal(
    await watchProviders({
      root,
      rows: [third],
      latest: () => '1.9.0',
      report: () => {},
      prepare: () => assert.fail('an unchanged pin must not prepare a candidate'),
    }),
    true,
  )
})
