import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { publishWorkspacePresence, whoIsOn } from '../src/main/one-host-gate'
import { aShortFolder } from './lib/a-short-folder'

/** How long this machine's `listen` takes here: longer than any answer the gate waits for. */
const SLOW_LISTEN_MS = 2_000

vi.mock('node:net', async (actual) => {
  const net = await actual<typeof import('node:net')>()
  return {
    ...net,
    createServer: ((...args: Parameters<typeof net.createServer>) => {
      const server = net.createServer(...args)
      const listen = server.listen.bind(server) as (...rest: unknown[]) => void
      server.listen = ((...rest: unknown[]) => {
        setTimeout(() => listen(...rest), SLOW_LISTEN_MS)
        return server
      }) as typeof server.listen
      return server
    }) as typeof net.createServer,
  }
})

const removed: string[] = []
afterEach(() => {
  for (const folder of removed.splice(0)) rmSync(folder, { recursive: true, force: true })
})

it('a workspace whose gate takes a while to listen still opens, and reads as open', async () => {
  const folder = aShortFolder(removed)
  const gates = { folder: join(aShortFolder(removed), 'g') }
  const letGo = await publishWorkspacePresence(folder, process.platform, gates)
  try {
    expect(await whoIsOn(folder, process.platform, gates)).toBe('open')
  } finally {
    await letGo()
  }
}, 15_000)
