import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { StorageEngine, type StorageRoots } from '../src/main/storage/engine'
import { StorageService, type StorageRequest } from '../src/main/storage/service'
import { TOOL_CACHES } from '../src/shared/storage'

class FakeWorker extends EventEmitter {
  terminate = vi.fn(async () => 0)
}

const roots = {} as StorageRoots
const fictionalRoots = (data: string): StorageRoots => ({
  data,
  workspace: join(data, 'brobot-workspace'),
  providers: join(data, 'provider-homes'),
  output: join(data, 'worker-output'),
  database: [join(data, 'brobot2.sqlite')],
  backups: [],
  plugins: null,
  cache: null,
  resources: join(data, 'resources'),
})
async function file(path: string, bytes: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.alloc(bytes, 65))
}
const toolCaches: StorageRequest = { kind: 'children', location: TOOL_CACHES }
const openFolder: StorageRequest = {
  kind: 'children',
  location: { part: 'workspace', segments: [] },
}

it('uses the ordinary two-read lane for tool caches without a separate busy refusal', async () => {
  const workers: FakeWorker[] = []
  const service = new StorageService(roots, () => {
    const worker = new FakeWorker()
    workers.push(worker)
    return worker
  })
  try {
    const first = service.run(toolCaches)
    const second = service.run(toolCaches)
    expect(workers).toHaveLength(2)
    expect(await service.run(openFolder)).toEqual({ ok: false, error: 'busy' })
    workers[0]!.emit('message', { ok: true, value: { path: 'npm' } })
    workers[0]!.emit('exit', 0)
    expect(await first).toEqual({ ok: true, value: { path: 'npm' } })
    const opened = service.run(openFolder)
    expect(workers).toHaveLength(3)
    workers[2]!.emit('message', { ok: true, value: { path: 'folder' } })
    workers[2]!.emit('exit', 0)
    expect(await opened).toEqual({ ok: true, value: { path: 'folder' } })
    service.close()
    expect(await second).toEqual({ ok: false, error: 'cancelled' })
  } finally {
    service.close()
  }
})

it('still lists every installed tool when one huge folder spends the read', async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'brocrew-fictional-tool-caches-')))
  try {
    const data = join(folder, 'data')
    const tool = (name: string) => ({ name, path: join(folder, 'home', name) })
    const tools = [tool('Android'), tool('npm'), tool('pip')]
    await mkdir(data)
    for (let i = 0; i < 80; i++) await file(join(tools[0]!.path, `part-${i % 4}`, `item-${i}`), 3)
    await file(join(tools[1]!.path, 'index'), 5)
    await file(join(tools[2]!.path, 'wheel'), 7)
    const engine = new StorageEngine(
      { ...fictionalRoots(data), toolCaches: tools },
      { entries: 60, total: 60, depth: 64 },
    )
    const read = await engine.children(TOOL_CACHES)
    expect(read.entries.map((entry) => entry.name).sort()).toEqual(['Android', 'npm', 'pip'])
    expect(read.entries.find((entry) => entry.name === 'Android')).toMatchObject({ partial: true })
    expect(read.partial).toBe(true)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
