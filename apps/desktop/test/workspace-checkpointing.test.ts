import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { startWorkspaceCheckpointing } from '../src/main/storage/workspace-checkpointing'
import { bundleAWorker } from './helpers/bundle-a-worker'

it('checkpoints and recycles the live WAL without waiting for a pinned reader or writer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-workspace-checkpoint-'))
  const file = join(root, 'workspace.sqlite')
  const writer = new Database(file, { timeout: 0 })
  const warn = vi.fn()
  let reader: Database.Database | undefined
  let stop: (() => Promise<void>) | undefined
  try {
    writer.pragma('journal_mode = WAL')
    writer.pragma('synchronous = FULL')
    writer.pragma('wal_autocheckpoint = 32')
    writer.exec('CREATE TABLE kept (value BLOB)')
    const append = writer.prepare('INSERT INTO kept VALUES (zeroblob(?))')
    const frames = () =>
      writer.pragma('wal_checkpoint(NOOP)', { simple: false }) as {
        busy: number
        log: number
        checkpointed: number
      }[]
    const storage = await bundleAWorker('src/main/storage.worker.ts', root, 'storage.cjs')
    stop = startWorkspaceCheckpointing(writer, (options) => new Worker(storage, options), warn)
    expect(writer.pragma('wal_autocheckpoint', { simple: true })).toBe(32)
    await vi.waitFor(() => expect(writer.pragma('wal_autocheckpoint', { simple: true })).toBe(0))
    expect(writer.pragma('synchronous', { simple: true })).toBe(2)
    await vi.waitFor(() => expect(frames()[0]?.busy).toBe(0))
    reader = new Database(file, { readonly: true })
    reader.exec('BEGIN')
    expect(reader.prepare('SELECT count(*) FROM kept').pluck().get()).toBe(0)
    writer.transaction(() => {
      for (let i = 0; i < 16; i++) append.run(64 * 1024)
    })()
    await vi.waitFor(
      () => {
        const status = frames()[0]
        expect(status?.busy).toBe(0)
        expect(status?.log).toBeGreaterThan(32)
        expect(status?.checkpointed).toBeGreaterThan(0)
        expect(status!.checkpointed).toBeLessThan(status!.log)
      },
      { timeout: 20_000 },
    )
    expect(() => append.run(4096)).not.toThrow()
    expect(reader.prepare('SELECT count(*) FROM kept').pluck().get()).toBe(0)
    reader.close()
    await vi.waitFor(
      () => {
        const status = frames()[0]
        expect(status?.busy).toBe(0)
        expect(status?.checkpointed).toBe(status?.log)
      },
      { timeout: 20_000 },
    )
    append.run(4096)
    expect(frames()[0]?.log).toBeLessThan(32)
    await stop()
    writer.close()
    const reopened = new Database(file, { readonly: true })
    try {
      expect(reopened.prepare('SELECT count(*) FROM kept').pluck().get()).toBe(18)
    } finally {
      reopened.close()
    }
    expect(warn).not.toHaveBeenCalled()
  } finally {
    if (reader?.open) reader.close()
    await stop?.()
    if (writer.open) writer.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 60_000)

it('keeps the native threshold until a worker joins and restores it if the worker exits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-checkpoint-retry-'))
  const writer = new Database(join(root, 'workspace.sqlite'))
  const warn = vi.fn()
  let worker: Worker | undefined
  writer.pragma('journal_mode = WAL')
  writer.pragma('wal_autocheckpoint = 32')
  const threshold = () => writer.pragma('wal_autocheckpoint', { simple: true })
  const start = vi.fn(() => {
    worker = new Worker(
      `const { parentPort } = require('node:worker_threads')
       parentPort.on('message', () => parentPort.close())
       parentPort.postMessage({ ok: true })`,
      { eval: true },
    )
    return worker
  })
  start.mockImplementationOnce(() => {
    throw new Error('fictional start failure')
  })
  const stop = startWorkspaceCheckpointing(writer, start, warn)
  try {
    expect(threshold()).toBe(32)
    expect(warn).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(threshold()).toBe(0), { timeout: 10_000 })
    worker!.postMessage({ kind: 'stop' })
    await vi.waitFor(() => expect(threshold()).toBe(32))
    expect(warn).toHaveBeenCalledTimes(2)
  } finally {
    await stop()
    writer.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 20_000)
