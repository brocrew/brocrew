import Database from 'better-sqlite3'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { closeDatabase } from '../src/main/db/close-database'
import { closeWorkspaceDatabase } from '../src/main/storage/workspace-closing'
import { bundleAWorker } from './helpers/bundle-a-worker'

it('reports a pinned WAL instead of closing the writer as though checkpointing succeeded', () => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-checkpoint-busy-'))
  const file = join(root, 'copy.sqlite')
  const writer = new Database(file, { timeout: 0 })
  writer.pragma('journal_mode=WAL')
  writer.pragma('wal_autocheckpoint=0')
  writer.exec('CREATE TABLE kept(n); INSERT INTO kept VALUES(1)')
  const reader = new Database(file, { readonly: true })
  try {
    reader.exec('BEGIN')
    expect(reader.prepare('SELECT n FROM kept').get()).toEqual({ n: 1 })
    writer.exec('INSERT INTO kept VALUES(2)')
    expect(() => closeDatabase(writer)).toThrow('Database checkpoint did not finish')
    expect(writer.open).toBe(true)
    reader.exec('ROLLBACK')
    reader.close()
    closeDatabase(writer)
    expect(writer.open).toBe(false)
    const reopened = new Database(file)
    try {
      expect(reopened.prepare('SELECT n FROM kept ORDER BY n').all()).toEqual([{ n: 1 }, { n: 2 }])
    } finally {
      reopened.close()
    }
  } finally {
    if (reader.open) reader.close()
    if (writer.open) writer.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it.each(['spawn fails', 'exits before ready'])(
  'closes the writer if the worker %s',
  async (mode) => {
    const root = mkdtempSync(join(tmpdir(), 'fictional-checkpoint-worker-'))
    const file = join(root, 'copy.sqlite')
    const writer = new Database(file)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      writer.pragma('journal_mode=WAL')
      writer.pragma('wal_autocheckpoint=0')
      writer.exec('CREATE TABLE kept(n); INSERT INTO kept VALUES(1)')
      const wal = file + '-wal'
      expect(statSync(wal).size).toBeGreaterThan(0)
      await closeWorkspaceDatabase(writer, () => {
        if (mode === 'spawn fails') throw new Error('fictional worker start failure')
        return new Worker('', { eval: true })
      })
      expect(warn).toHaveBeenCalledOnce()
      expect(writer.open).toBe(false)
      expect(statSync(wal, { throwIfNoEntry: false })?.size ?? 0).toBe(0)
      const reopened = new Database(file)
      try {
        expect(reopened.prepare('SELECT n FROM kept').get()).toEqual({ n: 1 })
      } finally {
        reopened.close()
      }
    } finally {
      warn.mockRestore()
      if (writer.open) writer.close()
      rmSync(root, { recursive: true, force: true })
    }
  },
)

it('recovers committed rows after the storage worker meets a locked checkpoint', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-quit-locked-'))
  const file = join(root, 'copy.sqlite')
  const writer = new Database(file)
  writer.pragma('journal_mode=WAL')
  writer.pragma('wal_autocheckpoint=0')
  writer.exec('CREATE TABLE kept(n); INSERT INTO kept VALUES(1)')
  const reader = new Database(file, { readonly: true })
  try {
    const checkpoint = await bundleAWorker(
      'src/main/db/checkpoint.worker.ts',
      root,
      'checkpoint.cjs',
    )
    reader.exec('BEGIN')
    expect(reader.prepare('SELECT n FROM kept').get()).toEqual({ n: 1 })
    writer.exec('INSERT INTO kept VALUES(2)')

    await expect(
      closeWorkspaceDatabase(writer, (options) => new Worker(checkpoint, options)),
    ).rejects.toThrow('Database checkpoint did not finish')
    expect(writer.open).toBe(false)
    expect(reader.prepare('SELECT n FROM kept').all()).toEqual([{ n: 1 }])
    expect(statSync(file + '-wal').size).toBeGreaterThan(0)
    reader.close()

    const reopened = new Database(file)
    try {
      expect(reopened.prepare('SELECT n FROM kept ORDER BY n').all()).toEqual([{ n: 1 }, { n: 2 }])
      expect(reopened.pragma('integrity_check', { simple: true })).toBe('ok')
    } finally {
      reopened.close()
    }
  } finally {
    if (reader.open) reader.close()
    if (writer.open) writer.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 20_000)
