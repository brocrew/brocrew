import { RemoteLink } from '@brobot2/shared/remote-link'
import { lastLineOf, nodeFolder, agentHostFolder } from '@brobot2/shared/remote-server'
import { NODE_VERSION } from './install'
import { spawnSsh, type SshSeams } from './ssh'

interface Target {
  host: string
  connection: string
}

const connections = new Map<string, { host: string; link: RemoteLink }>()

/** One streaming bridge per connection, shared by its launch preparation and conversations. */
export function agentHostBridge(target: Target, seams: SshSeams = {}): RemoteLink {
  const held = connections.get(target.connection)
  if (held?.host === target.host) return held.link
  const command = `"${nodeFolder('$HOME', NODE_VERSION)}/bin/node" "${agentHostFolder('$HOME', target.connection)}/server.mjs" bridge`
  const child = spawnSsh(target.host, command, seams)
  const link = new RemoteLink(child.stdout!, child.stdin!)
  let stderr = ''
  child.stderr!.on('data', (chunk) => {
    stderr += chunk
  })
  child.once('error', (error) => link.close(error))
  child.once('close', () => link.close(new Error(lastLineOf(stderr))))
  connections.set(target.connection, { host: target.host, link })
  link.onClose(() => {
    if (connections.get(target.connection)?.link === link) connections.delete(target.connection)
  })
  void link.closed.then(() => child.kill())
  held?.link.close()
  return link
}
