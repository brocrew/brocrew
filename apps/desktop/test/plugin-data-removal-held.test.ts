import { chmod, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createPluginNodeHost } from '../src/main/plugins/node-host'

const hold = vi.hoisted(() => ({ folder: '', times: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    rm: (async (path, options) => {
      if (path === hold.folder && hold.times > 0) {
        hold.times -= 1
        throw Object.assign(new Error('fictional busy file'), { code: 'EBUSY' })
      }
      return real.rm(path, options)
    }) as typeof real.rm,
  }
})

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** A host over a made-up data folder holding one plugin's file, that file's folder held `times`. */
async function heldData(times: number) {
  const root = await mkdtemp(join(tmpdir(), 'fictional-held-data-'))
  roots.push(root)
  const home = join(root, 'private')
  await mkdir(join(home, 'data', 'whatsapp'), { recursive: true, mode: 0o700 })
  await writeFile(join(home, 'data', 'whatsapp', 'messages.db'), 'fictional messages')
  await chmod(home, 0o700)
  await chmod(join(home, 'data'), 0o700)
  // Removing data starts nothing, so no runtime is prepared.
  const host = createPluginNodeHost({ root: home, runtime: {} as never })
  hold.folder = join(await realpath(home), 'data', 'whatsapp')
  hold.times = times
  return { host, home }
}

it('removes a plugin’s data on the same uninstall when one file is briefly held', async () => {
  const { host, home } = await heldData(1)

  await host.removeData('whatsapp')

  expect(hold.times).toBe(0)
  expect(await readdir(join(home, 'data'))).toEqual([])
})

it('fails as before, with the data still there, when the hold outlasts the retries', async () => {
  const { host, home } = await heldData(1000)

  await expect(host.removeData('whatsapp')).rejects.toMatchObject({ code: 'EBUSY' })

  expect(hold.times).toBeLessThan(999)
  expect(await readdir(join(home, 'data', 'whatsapp'))).toEqual(['messages.db'])
})
