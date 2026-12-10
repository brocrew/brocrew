import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { StorageEngine, type StorageRoots } from '../src/main/storage/engine'
import { pastedImagesRoot } from '../src/main/runtime/pasted-image'

let folder: string
let roots: StorageRoots
beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'brocrew-fictional-attachments-')))
  const data = join(folder, '@brobot2', 'desktop')
  await mkdir(data, { recursive: true })
  roots = {
    data,
    workspace: join(data, 'brobot-workspace'),
    providers: join(data, 'provider-homes'),
    output: join(data, 'worker-output'),
    database: [join(data, 'brobot2.sqlite')],
    backups: [join(data, 'backups')],
    plugins: null,
    cache: null,
    resources: join(data, 'resources'),
    pasted: pastedImagesRoot(data),
  }
})
afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})
async function file(path: string, bytes: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.alloc(bytes, 65))
}
const part = (reading: Awaited<ReturnType<StorageEngine['measure']>>, id: string) =>
  reading.parts.find((entry) => entry.id === id)

it.each([
  ['beside the data folder only', false],
  ['inside the app folder that also holds the data folder', true],
])('counts pasted pictures in Attachments when they sit %s', async (_where, withRoaming) => {
  if (withRoaming) roots = { ...roots, roaming: join(folder, '@brobot2') }
  await file(join(roots.resources, 'kept.pdf'), 5)
  await file(join(roots.pasted!, 'pasted-1.png'), 7)
  const reading = await new StorageEngine(roots).measure()
  expect(part(reading, 'app-resources')).toMatchObject({ bytes: 12, partial: false })
  expect(part(reading, 'other-app-data')?.bytes).toBe(0)
  expect(reading.totalBytes).toBe(reading.parts.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0))
})

it('adds nothing and reports nothing missing when there are no pasted pictures', async () => {
  await file(join(roots.resources, 'kept.pdf'), 5)
  const reading = await new StorageEngine(roots).measure()
  expect(part(reading, 'app-resources')).toEqual({ id: 'app-resources', bytes: 5, partial: false })
})

it('opens the kept files folder, or the pasted pictures folder when it is the only one', async () => {
  await file(join(roots.pasted!, 'pasted-1.png'), 7)
  const engine = () => new StorageEngine(roots)
  const row = { part: 'app-resources' as const, segments: [] }
  expect(await engine().reveal(row)).toEqual({ path: roots.pasted })
  await file(join(roots.resources, 'kept.pdf'), 5)
  expect(await engine().reveal(row)).toEqual({ path: roots.resources })
  const opened = await engine().children(row)
  expect(opened.entries.map((entry) => [entry.name, entry.bytes])).toEqual([
    ['desktop-pasted-images', 7],
    ['resources', 5],
  ])
})
