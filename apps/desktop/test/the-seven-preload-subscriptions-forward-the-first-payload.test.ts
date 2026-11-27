import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PROVIDERS_CHANGED_CHANNEL,
  RUNTIME_CHANGED_CHANNEL,
  RUNTIME_EVENT_CHANNEL,
  RUNTIME_LIVENESS_CHANNEL,
  RUNTIME_STATES_CHANNEL,
} from '../src/shared/runtime-ipc'
import { LOCAL_ZONE_MOVED_CHANNEL } from '../src/shared/local-time'
import { UPDATES_CHANNELS } from '../src/shared/updates'

const ipc = vi.hoisted(() => ({
  bus: undefined as unknown as import('node:events').EventEmitter,
  expose: vi.fn(),
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  ipc.bus = new EventEmitter()
  return {
    contextBridge: { exposeInMainWorld: ipc.expose },
    ipcRenderer: {
      invoke: vi.fn(),
      on: (channel: string, listener: (...args: unknown[]) => void) =>
        ipc.bus.on(channel, listener),
      off: (channel: string, listener: (...args: unknown[]) => void) =>
        ipc.bus.off(channel, listener),
    },
    webUtils: {},
  }
})
afterEach(() => ipc.bus.removeAllListeners())

type Subscribe = (listener: (payload: unknown) => void) => () => void
type Bridge = { runtime: Record<string, Subscribe>; updates: Record<string, Subscribe> } & Record<
  string,
  Subscribe
>

async function theBridge(): Promise<Bridge> {
  await import('../src/preload/index')
  return ipc.expose.mock.calls.find((call) => call[0] === 'api')?.[1] as Bridge
}

/** Main sends on a channel: every registered wrapper is handed the event first, then the payload. */
const mainSends = (channel: string, ...args: unknown[]): boolean =>
  ipc.bus.emit(channel, { sender: 'hidden' }, ...args)
const registered = (channel: string): number => ipc.bus.listenerCount(channel)

const SEVEN: ReadonlyArray<[string, string, (bridge: Bridge) => Subscribe]> = [
  ['onLiveness', RUNTIME_LIVENESS_CHANNEL, (bridge) => bridge.runtime.onLiveness!],
  ['onEvent', RUNTIME_EVENT_CHANNEL, (bridge) => bridge.runtime.onEvent!],
  ['onChanged', RUNTIME_CHANGED_CHANNEL, (bridge) => bridge.runtime.onChanged!],
  ['onProvidersChanged', PROVIDERS_CHANGED_CHANNEL, (bridge) => bridge.runtime.onProvidersChanged!],
  ['onStates', RUNTIME_STATES_CHANNEL, (bridge) => bridge.runtime.onStates!],
  ['onLocalZone', LOCAL_ZONE_MOVED_CHANNEL, (bridge) => bridge.onLocalZone!],
  ['updates.onChanged', UPDATES_CHANNELS.changed, (bridge) => bridge.updates.onChanged!],
]

describe.each(SEVEN)('the actual preload: %s', (_name, channel, subscribeOf) => {
  it('registers on its own channel only and hands the listener the first payload alone', async () => {
    const subscribe = subscribeOf(await theBridge())
    const listener = vi.fn()
    subscribe(listener)
    expect(ipc.bus.eventNames()).toEqual([channel])
    expect(registered(channel)).toBe(1)

    const payload = { moved: 'the payload' }
    mainSends(channel, payload, 'trailing', 42)
    expect(listener.mock.calls).toEqual([[payload]])
    // A send on any other channel never reaches it.
    for (const other of SEVEN.map((one) => one[1]).filter((one) => one !== channel))
      mainSends(other, payload)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('lets one callback be registered twice and each unsubscribe removes only its own wrapper', async () => {
    const subscribe = subscribeOf(await theBridge())
    const same = vi.fn()
    const first = subscribe(same)
    const second = subscribe(same)
    expect(registered(channel)).toBe(2)

    mainSends(channel, 'one')
    expect(same).toHaveBeenCalledTimes(2)

    first()
    first()
    expect(registered(channel)).toBe(1)
    mainSends(channel, 'two')
    expect(same).toHaveBeenCalledTimes(3)

    second()
    expect(registered(channel)).toBe(0)
    mainSends(channel, 'three')
    expect(same).toHaveBeenCalledTimes(3)
    expect(first()).toBeUndefined()
  })
})
