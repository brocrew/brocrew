import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { publishPrivateDirectory, removePrivateCode } from '../src/main/plugins/node-host-files'

const hold = vi.hoisted(() => ({ times: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const held =
    <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      if (hold.times > 0) {
        hold.times -= 1
        throw Object.assign(new Error('fictional held folder'), { code: 'EPERM' })
      }
      return run(...args)
    }
  return { ...real, rename: held(real.rename) }
})

const id = 'a'.repeat(64)
let root = ''
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'fictional-held-files-')))
})
afterEach(async () => {
  hold.times = 0
  await rm(root, { recursive: true, force: true })
})

const publish = (verify = async () => {}) =>
  publishPrivateDirectory(root, id, (stage) => writeFile(join(stage, 'file.txt'), 'kept'), verify)

it('puts a plugin’s files in place when another program briefly holds them', async () => {
  hold.times = 2

  expect(await readdir(await publish())).toEqual(['file.txt'])
  expect(await readdir(root)).toEqual([id])
})

it('uses the files another start put in place first, however the system refuses its own', async () => {
  // Windows says EPERM for a folder that is already there.
  const kept = await publish(async () => {
    await mkdir(join(root, id), { recursive: true })
    hold.times = 1000
  })

  expect(kept).toBe(join(root, id))
  expect(await readdir(root)).toEqual([id])
})

it('removes a plugin’s files when another program briefly holds them', async () => {
  await publish()
  hold.times = 2

  await removePrivateCode(root, id)

  expect(await readdir(root)).toEqual([])
})
