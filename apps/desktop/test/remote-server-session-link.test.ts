import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { expect, it, vi } from 'vitest'
import { agentHostBridge } from '../src/main/remote-server/session-link'

/** What the next ssh is, when a case needs another than one that reaches the server. */
const nextSsh = vi.hoisted(() => ({ is: undefined as (() => unknown) | undefined }))

vi.mock('../src/main/remote-server/ssh', () => ({
  spawnSsh: () => {
    if (nextSsh.is !== undefined) {
      const other = nextSsh.is()
      nextSsh.is = undefined
      return other
    }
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

it('ends the link with ssh’s own reason when the server hung up, though ssh stays until its input ends, as on Windows', async () => {
  const ssh = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => true,
  })
  ssh.stdin.once('finish', () => ssh.emit('exit', 127))
  nextSsh.is = () => ssh
  const link = agentHostBridge({ connection: 'a-server-that-hangs-up', host: 'fictional-host' })
  ssh.stderr.write('bash: node: No such file or directory\n')
  ssh.stdout.end()
  expect((await link.closed).message).toBe('bash: node: No such file or directory')
})
