import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { codexKeyStampOf } from '../src/main/connections/codex/key-login'

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    existsSync: vi.fn(fs.existsSync),
    readFileSync: vi.fn(fs.readFileSync),
    rmSync: vi.fn(fs.rmSync),
    writeFileSync: vi.fn(fs.writeFileSync),
  }
})
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, readFile: vi.fn(fs.readFile) }
})

let root: string
beforeEach(async () => {
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(readFile).mockReset().mockImplementation(fs.readFile)
  vi.clearAllMocks()
  root = await mkdtemp(join(tmpdir(), 'brocrew-key-stamp-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const stampName = 'brobot-api-key-login.json'

it('a delayed stamp read yields the loop and does no synchronous filesystem work', async () => {
  await writeFile(join(root, stampName), '{"setAt":17}')
  let release: ((stamp: string) => void) | undefined
  vi.mocked(readFile).mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        release = resolve
      }),
  )
  let finished = false
  const work = codexKeyStampOf(root).finally(() => {
    finished = true
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  const finishedBeforeTheRead = finished
  release?.('{"setAt":17}')
  expect(await work).toEqual({ setAt: 17 })
  expect(finishedBeforeTheRead).toBe(false)
  expect(readFileSync).not.toHaveBeenCalled()
  expect(existsSync).not.toHaveBeenCalled()
  expect(writeFileSync).not.toHaveBeenCalled()
  expect(rmSync).not.toHaveBeenCalled()
})
