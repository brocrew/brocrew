import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { lastLineOf, nodeFolder, agentHostFolder } from '@brobot2/shared/remote-server'
import { NODE_VERSION } from './install'
import { spawnSsh, type SshSeams } from './ssh'

interface Target {
  host: string
  connection: string
}

const connections = new Map<string, { host: string; link: RemoteLink }>()

/** How much of ssh's stderr is kept: enough for its last line. */
const STDERR_KEPT = 4096

/** One streaming bridge per connection, shared by its launch preparation and conversations. */
export function agentHostBridge(target: Target, seams: SshSeams = {}): RemoteLink {
  const held = connections.get(target.connection)
  if (held?.host === target.host) return held.link
  const command = `"${nodeFolder('$HOME', NODE_VERSION)}/bin/node" "${agentHostFolder('$HOME', target.connection)}/server.mjs" bridge`
  const child = spawnSsh(target.host, command, seams)
  // The link ends once ssh has exited and its output has ended, so it can close with what ssh last
  // said by then. Not on 'close': a process ssh leaves behind can hold its stderr open for good.
  const fromServer = new PassThrough()
  child.stdout!.pipe(fromServer, { end: false })
  const link = new RemoteLink(fromServer, child.stdin!)
  let stderr = ''
  child.stderr!.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-STDERR_KEPT)
  })
  let exited = false
  let ended = false
  const closeOnceGone = () => {
    if (!exited || !ended) return
    link.close(stderr.trim() === '' ? undefined : new Error(lastLineOf(stderr)))
    fromServer.end()
  }
  child.stdout!.once('end', () => {
    ended = true
    closeOnceGone()
  })
  child.stdout!.once('error', (error) => link.close(error))
  child.once('exit', () => {
    exited = true
    closeOnceGone()
  })
  child.once('error', (error) => link.close(error))
  connections.set(target.connection, { host: target.host, link })
  link.onClose(() => {
    if (connections.get(target.connection)?.link === link) connections.delete(target.connection)
  })
  void link.closed.then(() => child.kill())
  held?.link.close()
  return link
}
