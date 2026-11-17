import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { setup, seams } from './plugin-production-fixtures'

const observation = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('../src/main/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/database')>()
  return { ...actual, observeInstallations: observation.read }
})

afterEach(() => observation.read.mockReset())

function gate() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}

it('does not create startup state or launch after an empty-catalogue observation outlives close', async () => {
  const f = await setup()
  await mkdir(join(f.options.root, 'state'), { recursive: true })
  f.fetch.mockResolvedValue(new Response(JSON.stringify({ format: 1, entries: [] })))
  const entered = gate()
  const released = gate()
  observation.read.mockImplementationOnce(async () => {
    entered.release()
    await released.promise
    return { installed: ['fictional-existing-plugin'], pending: null }
  })
  f.controller.start(f.options)
  const starting = f.controller.ready!()
  let closing: Promise<void> | undefined
  try {
    await entered.promise
    const before = (await readdir(f.options.root)).sort()
    closing = f.controller.close()
    released.release()
    expect(await starting).toBe(false)
    await closing
    expect(seams.launch).not.toHaveBeenCalled()
    expect((await readdir(f.options.root)).sort()).toEqual(before)
  } finally {
    released.release()
    await Promise.allSettled([starting, ...(closing === undefined ? [] : [closing])])
  }
})

it('does not return stale fallback cards after their observation outlives close', async () => {
  const f = await setup()
  observation.read.mockResolvedValue({ installed: [], pending: null })
  f.supervisor.ready.mockResolvedValue(false)
  f.controller.start(f.options)
  expect(await f.controller.ready!()).toBe(false)
  const entered = gate()
  const released = gate()
  observation.read.mockImplementationOnce(async () => {
    entered.release()
    await released.promise
    return { installed: [], pending: null }
  })
  const listing = f.controller.catalogue()
  let closing: Promise<void> | undefined
  try {
    await entered.promise
    closing = f.controller.close()
    released.release()
    await expect(listing).rejects.toMatchObject({ code: 'unavailable' })
    await closing
  } finally {
    released.release()
    await Promise.allSettled([listing, ...(closing === undefined ? [] : [closing])])
  }
})
