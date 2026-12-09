import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { dirname } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { RemoteLink, type RemoteOperation } from '@brobot2/shared/remote-link'

/** What the program can be asked to do: each operation takes the request's arguments. */
export type Operations = Readonly<Record<string, RemoteOperation>>

/** Serves the operations on a socket only its owner can reach. */
export async function listen(
  socketPath: string,
  operations: Operations,
  connected?: (link: RemoteLink) => void,
): Promise<{ close(): Promise<void> }> {
  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 })
  // A program that was killed leaves its socket behind.
  rmSync(socketPath, { force: true })
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    const link = new RemoteLink(socket, socket)
    socket.once('close', () => link.close())
    for (const [op, operation] of Object.entries(operations)) link.handle(op, operation)
    connected?.(link)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })
  chmodSync(socketPath, 0o600)
  return {
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      }),
  }
}

/** Carries lines between a stream and the program's socket; ends when the program does. */
export function bridge(socketPath: string, input: Readable, output: Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath)
    socket.once('error', (error) => reject(new Error(`${socketPath}: ${error.message}`)))
    socket.once('connect', () => {
      input.pipe(socket)
      socket.pipe(output)
    })
    socket.once('close', () => resolve())
  })
}
