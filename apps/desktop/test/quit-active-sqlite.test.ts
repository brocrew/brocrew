import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { bundleAWorker } from './helpers/bundle-a-worker'

it.each(['success', 'sign-in failure', 'session failure'])(
  'Quit during native iteration retains committed rows on %s',
  async (mode) => {
    const root = mkdtempSync(join(tmpdir(), 'fictional-quit-iterate-'))
    try {
      const checkpoint = await bundleAWorker(
        'src/main/db/checkpoint.worker.ts',
        root,
        'checkpoint.cjs',
      )
      const child = await bundleAWorker(
        'test/fixtures/quit-active-sqlite.child.ts',
        root,
        'quit.cjs',
      )
      const result = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
        execFile(
          process.execPath,
          [child, root, mode, checkpoint],
          { timeout: 90_000, killSignal: 'SIGKILL' },
          (error, stdout, stderr) => {
            if (error)
              reject(new Error(`Quit child failed: ${error.message}\n${stdout}\n${stderr}`))
            else resolve({ stdout, stderr })
          },
        )
      })
      expect(JSON.parse(result.stdout.trim())).toEqual({
        mode,
        workerExitCode: 0,
        workerErrors: [],
        shutdownErrors:
          mode === 'success' ? [] : [expect.stringContaining('Runtime shutdown did not finish')],
        order: [
          'active',
          'unwound',
          'exit',
          'writer-closed',
          'checkpointed-and-closed',
          'storage-exit',
        ],
        committedValues: [1, 2, 3, 4],
        integrity: 'ok',
        walBeforeQuit: expect.any(Number),
      })
      expect(JSON.parse(result.stdout.trim()).walBeforeQuit).toBeGreaterThan(0)
      expect(result.stderr).toBe('')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  120_000,
)
