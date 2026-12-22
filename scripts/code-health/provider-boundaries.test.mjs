import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const cli = path.join(here, 'node_modules/dependency-cruiser/bin/dependency-cruise.mjs')

const TYPE_ONLY = new Set([
  'database handle type entry',
  'provider session type entry',
  'window types',
  'engine names a storage read type',
  'host names a provider type',
])

// Use the real resolver so package exports and re-exports cannot hide adapter edges.
for (const [name, importer, target, rule] of [
  [
    'engine to storage read machinery',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/db/window-read-engine.ts',
    ['database-internals-not-imported-by-value', 'engine-not-to-storage-read-machinery'],
  ],
  [
    'new session database entry',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/database/index.ts',
    null,
  ],
  [
    'database handle type entry',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/db/connection.ts',
    null,
  ],
  [
    'provider session type entry',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/db/conversation-tree.ts',
    null,
  ],
  [
    'database handle value stays private',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/db/connection.ts',
    'database-internals-not-imported-by-value',
  ],
  [
    'provider session value stays private',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/db/conversation-tree.ts',
    'database-internals-not-imported-by-value',
  ],
  [
    'session database entry',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/db/session-store.ts',
    null,
  ],
  [
    'provider evidence entry',
    'apps/desktop/src/main/providers/codex/native-database.ts',
    'apps/desktop/src/main/database/sqlite/evidence/provider-database.ts',
    null,
  ],
  [
    'connection rows entry',
    'apps/desktop/src/main/connections/records.ts',
    'apps/desktop/src/main/database/sqlite/workspace/provider-connection-rows.ts',
    null,
  ],
  [
    'recovery snapshot entry',
    'apps/desktop/src/main/recovery/checkpoint.ts',
    'apps/desktop/src/main/database/sqlite/evidence/recovery.ts',
    null,
  ],
  [
    'workspace opening entry',
    'apps/desktop/src/main/storage/workspace-opening.ts',
    'apps/desktop/src/main/db/open-workspace-database.ts',
    null,
  ],
  [
    'workspace retention entry',
    'apps/desktop/src/main/storage/event-retention.ts',
    'apps/desktop/src/main/db/event-retention.ts',
    null,
  ],
  [
    'workspace compact entry',
    'apps/desktop/src/main/storage/event-retention.ts',
    'apps/desktop/src/main/db/compact.ts',
    null,
  ],
  [
    'private evidence sibling',
    'apps/desktop/src/main/providers/codex/native-database.ts',
    'apps/desktop/src/main/database/sqlite/evidence/private-reading.ts',
    'database-internals-not-imported-by-value',
  ],
  [
    'engine names a storage read type',
    'apps/desktop/src/main/runtime/host-types.ts',
    'apps/desktop/src/main/db/window-fold-checkpoint.ts',
    'database-internals-not-imported-as-types',
  ],
  [
    'driver outside the layer',
    'apps/desktop/src/main/storage.worker.ts',
    'node_modules/better-sqlite3/index.js',
    'database-driver-stays-inside',
  ],
  [
    'driver in a recovery opener',
    'apps/desktop/src/main/recovery/copy-check.ts',
    'node_modules/better-sqlite3/index.js',
    null,
  ],
  [
    'driver in the layer',
    'apps/desktop/src/main/db/connection.ts',
    'node_modules/better-sqlite3/index.js',
    null,
  ],
  [
    'package subpath',
    'apps/desktop/src/main/work.ts',
    'packages/runtime/src/claude.ts',
    'neutral-not-to-provider-adapters',
  ],
  [
    'neutral app',
    'apps/desktop/src/main/work.ts',
    'packages/runtime/src/claude.ts',
    'neutral-not-to-provider-adapters',
  ],
  [
    'window types',
    'apps/desktop/src/renderer/types.ts',
    'packages/runtime/src/codex.ts',
    'neutral-not-to-provider-adapters',
  ],
  [
    'runtime barrel',
    'packages/runtime/src/index.ts',
    'packages/runtime/src/claude/native.ts',
    'runtime-interface-not-to-provider-adapters',
  ],
  [
    'cross-provider',
    'packages/runtime/src/claude/native.ts',
    'packages/runtime/src/codex/native.ts',
    'claude-not-to-other-provider',
  ],
  [
    'third provider to another',
    'packages/runtime/src/opencode/native.ts',
    'packages/runtime/src/codex/native.ts',
    'opencode-not-to-other-provider',
  ],
  [
    'portable layouts',
    'apps/desktop/src/main/providers/workspace-layout.mjs',
    'apps/desktop/src/main/providers/claude/layout.mjs',
    null,
  ],
  [
    'portable runtime leak',
    'apps/desktop/src/main/providers/workspace-layout.mjs',
    'packages/runtime/src/claude.ts',
    'portable-provider-data-only-layouts',
  ],
  [
    'registration',
    'apps/desktop/src/main/providers/index.ts',
    'packages/runtime/src/claude.ts',
    null,
  ],
  [
    'worker-safe values',
    'apps/desktop/src/main/providers/worker-safe.ts',
    'apps/desktop/src/main/providers/claude/recorded-schedule-receipts.ts',
    null,
  ],
  [
    "the preparation reads the adapters' facts",
    'apps/desktop/src/main/agent-folders.ts',
    'apps/desktop/src/main/providers/provider-table.ts',
    null,
  ],
  [
    'own adapter',
    'apps/desktop/src/main/providers/codex/native.ts',
    'packages/runtime/src/codex.ts',
    null,
  ],
  ['neutral interface', 'apps/desktop/src/main/work.ts', 'packages/runtime/src/index.ts', null],
  [
    'app reaches past the host entries',
    'apps/desktop/src/main/work.ts',
    'packages/runtime/src/runtime.ts',
    'app-reaches-agent-host-through-its-entries',
  ],
  [
    'app reaches the host entry',
    'apps/desktop/src/main/work.ts',
    'packages/runtime/src/host.ts',
    null,
  ],
  [
    'the host names both adapters',
    'packages/runtime/src/host.ts',
    'packages/runtime/src/claude.ts',
    null,
  ],
  [
    'host imports a provider file',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/providers/limits-in-use.ts',
    'provider-internals-not-imported-by-value',
  ],
  [
    'host names a provider type',
    'apps/desktop/src/main/runtime/host-types.ts',
    'apps/desktop/src/main/providers/module.ts',
    'provider-internals-not-imported-as-types',
  ],
  [
    'host imports the provider entry',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/providers/index.ts',
    null,
  ],
  [
    'worker imports the worker-safe entry',
    'apps/desktop/src/main/db/limits.ts',
    'apps/desktop/src/main/providers/worker-safe.ts',
    null,
  ],
  [
    'storage to engine',
    'apps/desktop/src/main/db/session-store.ts',
    'apps/desktop/src/main/runtime/reply-rails.ts',
    'storage-not-to-engine',
  ],
  [
    'the door imports the Connections entry',
    'apps/desktop/src/main/providers/index.ts',
    'apps/desktop/src/main/connections/index.ts',
    null,
  ],
  [
    'composition imports the Connections entry',
    'apps/desktop/src/main/runtime-host-composition.ts',
    'apps/desktop/src/main/connections/index.ts',
    null,
  ],
  [
    'app core imports the Connections entry',
    'apps/desktop/src/main/runtime/host.ts',
    'apps/desktop/src/main/connections/index.ts',
    'connections-entry-only-for-the-door-and-composition',
  ],
  [
    'the door imports a private Connections file',
    'apps/desktop/src/main/providers/index.ts',
    'apps/desktop/src/main/connections/secrets.ts',
    'connections-internals-not-imported',
  ],
  [
    'a provider reaches into Connections',
    'apps/desktop/src/main/providers/codex/native.ts',
    'apps/desktop/src/main/connections/secrets.ts',
    'connections-internals-not-imported',
  ],
  [
    'Connections imports its own files',
    'apps/desktop/src/main/connections/index.ts',
    'apps/desktop/src/main/connections/secrets.ts',
    null,
  ],
  [
    'a kind of connection runs its own runtime',
    'apps/desktop/src/main/connections/claude/subscription.ts',
    'packages/runtime/src/claude.ts',
    null,
  ],
  [
    'a Claude kind runs the Codex runtime',
    'apps/desktop/src/main/connections/claude/subscription.ts',
    'packages/runtime/src/codex.ts',
    'claude-not-to-other-provider',
  ],
]) {
  test(`provider import policy: ${name}`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-boundary-'))
    const put = (file, text) => {
      const dest = path.join(dir, file)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, text)
    }
    try {
      const config = structuredClone(require('./depcruise.cjs'))
      config.options.tsConfig.fileName = path.join(dir, 'tsconfig.json')
      put(
        'tsconfig.json',
        JSON.stringify({
          compilerOptions: { allowJs: true, module: 'ESNext', moduleResolution: 'Bundler' },
        }),
      )
      put('depcruise.cjs', `module.exports = ${JSON.stringify(config)}`)
      put('package.json', '{"type":"module"}')
      put(
        target,
        TYPE_ONLY.has(name)
          ? 'export interface Value { value: string }\n'
          : 'export const value = 1\n',
      )
      let relative = path.relative(path.dirname(importer), target).replaceAll(path.sep, '/')
      if (!relative.startsWith('.')) relative = './' + relative
      if (name.startsWith('driver ')) {
        put(
          'node_modules/better-sqlite3/package.json',
          '{"name":"better-sqlite3","main":"index.js"}',
        )
        relative = 'better-sqlite3'
      }
      if (name === 'package subpath' || name === 'neutral interface') {
        put(
          'packages/runtime/package.json',
          JSON.stringify({
            name: '@brobot2/runtime',
            exports: { '.': './src/index.ts', './claude': './src/claude.ts' },
          }),
        )
        fs.mkdirSync(path.join(dir, 'node_modules/@brobot2'), { recursive: true })
        fs.symlinkSync(
          path.join(dir, 'packages/runtime'),
          path.join(dir, 'node_modules/@brobot2/runtime'),
          'junction',
        )
        relative = name === 'package subpath' ? '@brobot2/runtime/claude' : '@brobot2/runtime'
      }
      put(
        importer,
        TYPE_ONLY.has(name)
          ? `import type { Value } from '${relative}'; export type Result = Value\n`
          : `export { value } from '${relative}'\n`,
      )
      const scan = spawnSync(
        process.execPath,
        [cli, importer, '--config', 'depcruise.cjs', '--output-type', 'json'],
        {
          cwd: dir,
          encoding: 'utf8',
        },
      )
      assert.equal(scan.error, undefined)
      assert.notEqual(scan.stdout.trim(), '', scan.stderr)
      const graph = JSON.parse(scan.stdout)
      const violations = graph.summary.violations.map((v) => v.rule.name)
      assert.deepEqual(violations, [rule ?? []].flat(), scan.stderr)
      assert.equal(scan.status, 0, scan.stderr)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
}
