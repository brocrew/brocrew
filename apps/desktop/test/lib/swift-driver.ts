import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect } from 'vitest'

/**
 * Compiles one Swift file of the Mac voice helper with a driver, once per test file, and gives back
 * what the driver prints for an input. A failed compile fails each case by itself.
 */
export function swiftDriver(source: string, driver: string): (input: string) => string {
  let dir = ''
  let compiled: { status: number | null; stderr: string } = { status: null, stderr: '' }
  beforeAll(() => {
    if (process.platform !== 'darwin') return
    dir = mkdtempSync(join(tmpdir(), 'voice-swift-'))
    writeFileSync(join(dir, 'main.swift'), driver)
    compiled = spawnSync(
      '/usr/bin/xcrun',
      [
        'swiftc',
        '-module-cache-path',
        join(dir, 'cache'),
        fileURLToPath(new URL(`../../native/voice/${source}`, import.meta.url)),
        join(dir, 'main.swift'),
        '-o',
        join(dir, 'driver'),
      ],
      { encoding: 'utf8' },
    )
  }, 120_000)
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
  })
  return (input) => {
    expect(compiled.status, compiled.stderr).toBe(0)
    const run = spawnSync(join(dir, 'driver'), [], { input: `${input}\n`, encoding: 'utf8' })
    expect(run.status, run.stderr).toBe(0)
    return run.stdout.trim()
  }
}
