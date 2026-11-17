import { createConnection } from 'node:net'
import { localEndpoint } from '../local-endpoint'
import { z } from 'zod'
import { PluginSupervisorError, Hex } from '../supervisor/protocol'
import { PersonChannel } from './transport'
import { ProjectionReceipt } from '../state/format'

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const ProjectionChange = z.strictObject({
  pluginId: id,
  before: ProjectionReceipt.nullable(),
  receipt: ProjectionReceipt.nullable(),
})
export const ConsumerCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('revoke'), pluginId: id, installId: z.uuid() }),
  z.strictObject({ kind: z.literal('reconcile'), change: ProjectionChange }),
  z.strictObject({
    kind: z.literal('applied'),
    pluginId: id,
    receipt: ProjectionReceipt.nullable(),
  }),
])
export async function connectPersonPluginControl(options: {
  path: string
  key: string
  handle(input: unknown): Promise<unknown>
}): Promise<PersonChannel> {
  if (!Hex.safeParse(options.key).success) throw new PluginSupervisorError('unavailable')
  return new Promise((resolve, reject) => {
    const socket = createConnection(localEndpoint(options.path, 'person', options.key))
    let input = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new PluginSupervisorError('unavailable'))
    }, 2000)
    const failed = () => {
      clearTimeout(timer)
      socket.destroy()
      reject(new PluginSupervisorError('unavailable'))
    }
    socket.once('error', failed)
    const hello = (bytes: Buffer) => {
      input += bytes.toString('utf8')
      if (input.length > 65 || !input.endsWith('\n')) {
        if (input.length > 65) failed()
        return
      }
      const challenge = input.trimEnd()
      if (!Hex.safeParse(challenge).success) return failed()
      socket.off('data', hello)
      socket.off('error', failed)
      clearTimeout(timer)
      resolve(new PersonChannel(socket, challenge, 'client', options.handle))
    }
    socket.on('data', hello)
  })
}
