import { afterEach, expect, it, vi } from 'vitest'
import { announceListening } from '../../shared/announce-listening.js'

const server = { address: () => ({ port: 4321 }) }
const connected = Object.getOwnPropertyDescriptor(process, 'connected')
const originalSend = process.send

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  process.send = originalSend
  if (connected) Object.defineProperty(process, 'connected', connected)
  else Reflect.deleteProperty(process, 'connected')
})

it('tells the plugin host which port the server listens on', () => {
  vi.stubEnv('BROCREW_PLUGIN_RUN_ID', 'run-1')
  Object.defineProperty(process, 'connected', { value: true, configurable: true })
  const send = vi.fn()
  process.send = send as unknown as typeof process.send
  announceListening(server)
  expect(send).toHaveBeenCalledWith({
    channel: 'brocrew-plugin-node:v1',
    runId: 'run-1',
    type: 'listening',
    port: 4321,
  })
})

it('says nothing when there is no plugin host to tell', () => {
  Object.defineProperty(process, 'connected', { value: false, configurable: true })
  const send = vi.fn()
  process.send = send as unknown as typeof process.send
  announceListening(server)
  expect(send).not.toHaveBeenCalled()
})
