import { existsSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostGatePath, whoIsOn } from '../src/main/one-host-gate'
import { aShortFolder } from './lib/a-short-folder'

describe.skipIf(process.platform === 'win32')('a gate whose answer is slow', () => {
  let dir = ''
  // Named in every call: were the folder too long for its gate, the gate is here, never in the home.
  let gates = { folder: '' }
  let server: Server
  const sockets = new Set<Socket>()

  beforeEach(() => {
    dir = aShortFolder()
    gates = { folder: join(dir, 'g') }
    server = createServer((socket) => {
      sockets.add(socket)
      socket.on('error', () => {})
      socket.on('close', () => sockets.delete(socket))
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    for (const socket of sockets) socket.destroy()
    sockets.clear()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  })

  async function listening(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(hostGatePath(dir, 'darwin', gates), resolve)
    })
  }

  it('accepts a slow workspace presence answer', async () => {
    server.on('connection', (socket) => {
      const timer = setTimeout(() => socket.end('running-host'), 2_000)
      socket.once('close', () => clearTimeout(timer))
    })
    await listening()
    expect(await whoIsOn(dir, 'darwin', gates)).toBe('open')
    expect(existsSync(hostGatePath(dir, 'darwin', gates))).toBe(true)
  })

  it('gives up within six seconds when a listener never answers, leaving its socket alone', async () => {
    await listening()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'] })
    const connected = new Promise<void>((resolve) => server.once('connection', () => resolve()))
    let verdict: string | undefined
    const answer = whoIsOn(dir, 'darwin', gates).then((heard) => {
      verdict = heard
    })
    await connected

    await vi.advanceTimersByTimeAsync(1_000)
    expect(verdict).toBeUndefined()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(verdict).toBe('unknown')
    await answer
    expect(existsSync(hostGatePath(dir, 'darwin', gates))).toBe(true)
  })
})
