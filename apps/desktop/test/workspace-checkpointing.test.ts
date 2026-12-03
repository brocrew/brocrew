/// <reference types="vite/client" />

import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { openDatabase, WAL_SIZE_LIMIT_BYTES, type AppDatabase } from '../src/main/db/connection'
import { bundleAWorker } from './helpers/bundle-a-worker'

it('reuses the SQLite WAL during sustained writes with repeated reader snapshots', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-workspace-checkpoint-'))
  const file = join(root, 'workspace.sqlite')
  let writer: AppDatabase | undefined
  let reader: AppDatabase | undefined
  let checkpointingReady = Promise.resolve()
  const entry = {
    workspaceStartup: () => null,
    app: { getPath: () => root },
    databaseFile: () => file,
    openDatabase,
    db: null as AppDatabase | null,
    stopCheckpointing: undefined as (() => Promise<void>) | undefined,
    storageWorker: null as ((options: WorkerOptions) => Worker) | null,
    startWorkspaceCheckpointing: undefined as unknown,
    recoveryStartRecorded: undefined,
    withRecoveryCopies: () => Promise.resolve(),
    presentation: { hidden: false },
  }
  try {
    openDatabase(file).close()
    const source = ts.createSourceFile(
      'index.ts',
      readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    )
    const init = source.statements.find(
      (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'initDatabase',
    )!
    // Exercise the production writer startup on either side of the repair.
    const live = import.meta.glob('../src/main/storage/workspace-checkpointing.ts')
    const load = live['../src/main/storage/workspace-checkpointing.ts']
    if (load) {
      const { startWorkspaceCheckpointing } = (await load()) as {
        startWorkspaceCheckpointing: unknown
      }
      entry.startWorkspaceCheckpointing = startWorkspaceCheckpointing
      const storage = await bundleAWorker('src/main/db/storage.worker.ts', root, 'storage.cjs')
      entry.storageWorker = (options) => {
        const worker = new Worker(storage, options)
        checkpointingReady = new Promise((resolve, reject) => {
          worker.once('error', reject)
          worker.once('message', ({ ok, error }) => (ok ? resolve() : reject(new Error(error))))
        })
        return worker
      }
    }
    const script = ts.transpileModule(init.getText(source), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText
    writer = runInNewContext(script + '\ninitDatabase()', entry) as AppDatabase
    await checkpointingReady

    writer.exec('CREATE TABLE kept (value BLOB)')
    const append = writer.prepare('INSERT INTO kept VALUES (zeroblob(?))')
    reader = new Database(file, { readonly: true })
    const count = reader.prepare('SELECT count(*) FROM kept').pluck()
    let saved = 0
    let peakWal = 0
    for (let batch = 0; batch < 24; batch++) {
      reader.exec('BEGIN')
      expect(count.get()).toBe(saved)
      for (let row = 0; row < 48; row++) append.run(16 * 1024)
      expect(count.get()).toBe(saved)
      reader.exec('COMMIT')
      append.run(0)
      saved += 49
      peakWal = Math.max(peakWal, statSync(file + '-wal').size)
    }
    expect(count.get()).toBe(saved)
    expect(peakWal, 'Peak WAL across the steady write and reader cycles').toBeLessThanOrEqual(
      WAL_SIZE_LIMIT_BYTES,
    )
    expect(writer.pragma('wal_autocheckpoint', { simple: true })).toBe(250)
  } finally {
    reader?.close()
    await entry.stopCheckpointing?.()
    writer?.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 60_000)
