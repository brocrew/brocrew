import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { expect, it, vi } from 'vitest'
import { agentHostBridge } from '../src/main/remote-server/session-link'

vi.mock('../src/main/remote-server/ssh', () => ({
  spawnSsh: () => {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const server = new RemoteLink(stdin, stdout)
    server.handle('turn.status', () => ({ status: 'working' }))
    return Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr: new PassThrough(),
      kill: () => {
        server.close()
        return true
      },
    })
  },
}))

it('opens a fresh bridge when a status check immediately follows a link drop', async () => {
  const target = { connection: 'fictional-connection', host: 'fictional-host' }
  const dropped = agentHostBridge(target)
  expect(agentHostBridge(target)).toBe(dropped)
  dropped.close()

  const next = agentHostBridge(target)
  try {
    await expect(next.ask('turn.status', { key: 'session' })).resolves.toEqual({
      status: 'working',
    })
    await dropped.closed
    expect(agentHostBridge(target)).toBe(next)
  } finally {
    next.close()
  }
})

it('closes the previous bridge when the same connection changes host', async () => {
  const target = { connection: 'another-connection', host: 'old-host' }
  const previous = agentHostBridge(target)
  const changed = { ...target, host: 'new-host' }
  const next = agentHostBridge(changed)
  try {
    await expect(previous.ask('turn.status')).rejects.toThrow()
    await expect(next.ask('turn.status')).resolves.toEqual({ status: 'working' })
    expect(agentHostBridge(changed)).toBe(next)
  } finally {
    previous.close()
    next.close()
  }
})
