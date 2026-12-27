import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as after } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { documentsHere } from '../src/main/documents-here'

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, stat: vi.fn(fs.stat) }
})

it('keeps a stalled lookup from holding the list or taking more file threads on retry', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'shown-drive-'))
  const remote = join(folder, 'slow.md')
  const local = join(folder, 'quick.md')
  await Promise.all([writeFile(remote, 'Slow'), writeFile(local, 'Quick')])
  let resume!: () => void
  const stalled = new Promise<void>((resolve) => (resume = resolve))
  const mocked = vi.mocked(stat)
  const realStat = mocked.getMockImplementation()!
  mocked.mockImplementation(async (...args: Parameters<typeof stat>) => {
    if (args[0] === remote) await stalled
    return realStat(...args)
  })

  try {
    const listing = documentsHere.look([remote, local])
    expect(await documentsHere.read(local, 100)).toMatchObject({ head: Buffer.from('Quick') })
    const bounded = await Promise.race([listing, after(2_500, 'still waiting', { ref: false })])
    expect(bounded).toMatchObject([{ why: 'It could not be looked at just now.' }, { bytes: 5 }])
    expect(await documentsHere.read(remote, 100)).toEqual(bounded[0])
    expect(mocked.mock.calls.filter(([path]) => path === remote)).toHaveLength(1)

    resume()
    await expect.poll(() => documentsHere.look([remote])).toMatchObject([{ bytes: 4 }])
  } finally {
    resume()
    mocked.mockRestore()
    await rm(folder, { recursive: true, force: true })
  }
})
