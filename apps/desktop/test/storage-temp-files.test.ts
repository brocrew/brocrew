import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StorageEngine, type StorageRoots } from '../src/main/storage/engine'
import { registerStorageIpc } from '../src/main/storage/ipc'
import type { StorageRequest, StorageService } from '../src/main/storage/service'
import { clearTempFilesDaily } from '../src/main/temp-files/daily'
import { STORAGE_CHANNELS, type KeptWhy } from '../src/shared/storage'

let data: string
let roots: StorageRoots
beforeEach(async () => {
  data = await realpath(await mkdtemp(join(tmpdir(), 'brocrew-fictional-temp-')))
  roots = {
    data,
    workspace: join(data, 'brobot-workspace'),
    providers: join(data, 'provider-homes'),
    output: join(data, 'worker-output'),
    temp: join(data, 'tmp'),
    database: [],
    backups: [],
    plugins: null,
    cache: null,
    resources: join(data, 'resources'),
  }
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(data, { recursive: true, force: true })
})
async function file(path: string, bytes: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.alloc(bytes, 65))
}
const at = { part: 'temp-files' as const, segments: [] }

it('counts the temp folder on its own, and not in other app data', async () => {
  await file(join(data, 'tmp', 'job', 'a.bin'), 7)
  await file(join(data, 'settings.json'), 3)
  const reading = await new StorageEngine(roots).measure()
  const bytes = (id: string) => reading.parts.find((part) => part.id === id)?.bytes
  expect([bytes('temp-files'), bytes('other-app-data')]).toEqual([7, 3])
})

it.skipIf(process.platform === 'win32')(
  'reads the folder of a running program, whose socket takes no space',
  async () => {
    await file(join(data, 'tmp', 'W3', 'a.bin'), 7)
    execFileSync('/usr/bin/mkfifo', [join(data, 'tmp', 'W3', 'one'), join(data, 'tmp', 'two')])
    const whole = await new StorageEngine(roots).measure()
    expect(whole.parts.find((part) => part.id === 'temp-files')).toMatchObject({ bytes: 7 })
    expect(whole.parts.find((part) => part.id === 'temp-files')?.partial).toBe(false)
    const inside = await new StorageEngine(roots).children(at)
    expect(inside.error).toBeUndefined()
    expect(inside.entries).toEqual([{ name: 'W3', bytes: 7, isDirectory: true }])
  },
)

it("reads an Electron app's archive as the one file it is", async () => {
  await file(join(data, 'tmp', 'app', 'app.asar'), 7)
  const inside = await new StorageEngine(roots).children(at)
  expect(inside.error).toBeUndefined()
  expect(inside.entries).toEqual([{ name: 'app', bytes: 7, isDirectory: true }])
})

it('says how many were kept, and why beside each', async () => {
  await file(join(data, 'tmp', 'copy', 'a.bin'), 7)
  await file(join(data, 'tmp', 'new', 'a.bin'), 5)
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const kept = new Map<string, KeptWhy>([['copy', 'unsaved']])
  const engine = new StorageEngine(roots)
  const service = {
    run: async (request: StorageRequest) => ({
      ok: true,
      value:
        request.kind === 'measure'
          ? await engine.measure()
          : await new StorageEngine(roots).children(at),
    }),
    close: () => {},
  } as unknown as StorageService
  const stop = registerStorageIpc(
    {
      handle: (channel, run) => void handlers.set(channel, run as never),
      removeHandler: (channel) => void handlers.delete(channel),
    },
    service,
    {
      reveal: () => {},
      clearCache: async () => {},
      pruneBackups: async () => 0,
      isAppWindow: () => true,
      keptTempFiles: () => kept,
    },
  )
  const event = { sender: Object.assign(new EventEmitter(), { isDestroyed: () => false }) }
  const measured = (await handlers.get(STORAGE_CHANNELS.measure)!(event)) as {
    parts: { id: string; kept?: number }[]
  }
  expect(measured.parts.filter((part) => part.kept !== undefined)).toMatchObject([
    { id: 'temp-files', kept: 1 },
  ])
  const listed = (await handlers.get(STORAGE_CHANNELS.children)!(event, at)) as {
    entries: { name: string; kept?: KeptWhy }[]
  }
  expect(listed.entries.map(({ name, kept: why }) => [name, why])).toEqual([
    ['copy', 'unsaved'],
    ['new', undefined],
  ])
  stop()
})

it('clears soon after the start and then daily, one run at a time, and forgets what is gone', async () => {
  vi.useFakeTimers()
  await file(join(data, 'tmp', 'copy', 'a.bin'), 7)
  const workers: (EventEmitter & { terminate: () => Promise<number> })[] = []
  const daily = clearTempFilesDaily(data, (request) => {
    expect(request).toEqual({ kind: 'clear-temp-files', data })
    const worker = Object.assign(new EventEmitter(), { terminate: vi.fn(async () => 0) })
    workers.push(worker)
    return worker as unknown as Worker
  })
  expect(workers).toHaveLength(0)
  vi.advanceTimersByTime(30_000)
  expect(workers).toHaveLength(1)
  vi.advanceTimersByTime(24 * 60 * 60 * 1000)
  expect(workers, 'the first still runs').toHaveLength(1)
  workers[0]!.emit('message', {
    ok: true,
    value: {
      cleared: [],
      held: [],
      kept: [
        { name: 'copy', why: 'unsaved' },
        { name: 'gone', why: 'unsaved' },
      ],
    },
  })
  workers[0]!.emit('exit', 0)
  expect([...daily.kept()]).toEqual([['copy', 'unsaved']])
  vi.advanceTimersByTime(24 * 60 * 60 * 1000)
  expect(workers).toHaveLength(2)
  // One that fails says so, and what was kept before still counts.
  const said = vi.spyOn(console, 'warn').mockImplementation(() => {})
  workers[1]!.emit('message', { ok: false, error: 'unavailable' })
  expect(said).toHaveBeenCalledWith('temp files were not cleared: unavailable')
  said.mockRestore()
  expect(daily.kept().size).toBe(1)
  daily.stop()
  expect(workers[1]!.terminate).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(48 * 60 * 60 * 1000)
  expect(workers).toHaveLength(2)
})
