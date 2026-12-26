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
/** The page hears what has arrived in a task of its own, and at the latest with a command's answer. */
const heard = async (): Promise<void> => {
  const { command } = await import('../src/preload/runtime-command')
  await command({ kind: 'attachOpen' })
}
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
    await heard()
    expect(listener.mock.calls).toEqual([[payload]])
    // A send on any other channel never reaches it.
    for (const other of SEVEN.map((one) => one[1]).filter((one) => one !== channel))
      mainSends(other, payload)
    await heard()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('lets one callback be registered twice and each unsubscribe removes only its own wrapper', async () => {
    const subscribe = subscribeOf(await theBridge())
    const same = vi.fn()
    const first = subscribe(same)
    const second = subscribe(same)
    expect(registered(channel)).toBe(2)

    mainSends(channel, 'one')
    await heard()
    expect(same).toHaveBeenCalledTimes(2)

    first()
    first()
    expect(registered(channel)).toBe(1)
    mainSends(channel, 'two')
    await heard()
    expect(same).toHaveBeenCalledTimes(3)

    second()
    expect(registered(channel)).toBe(0)
    mainSends(channel, 'three')
    await heard()
    expect(same).toHaveBeenCalledTimes(3)
    expect(first()).toBeUndefined()
  })
})

describe('what arrives while the page is busy', () => {
  /** Vue draws once after the task that changed something. */
  const aPageThatDraws = () => {
    const page = { heard: [] as unknown[], drawings: 0 }
    let planned = false
    const hear = (payload: unknown): void => {
      page.heard.push(payload)
      if (planned) return
      planned = true
      queueMicrotask(() => {
        planned = false
        page.drawings += 1
      })
    }
    return { page, hear }
  }

  it('is told in the order it came, over all channels, and drawn once', async () => {
    const { runtime } = await theBridge()
    const { page, hear } = aPageThatDraws()
    runtime.onEvent!(hear)
    runtime.onLiveness!(hear)
    for (let i = 0; i < 50; i += 1) {
      mainSends(i % 2 === 0 ? RUNTIME_EVENT_CHANNEL : RUNTIME_LIVENESS_CHANNEL, i)
      await Promise.resolve()
    }
    await vi.waitFor(() => expect(page.heard).toEqual(Array.from({ length: 50 }, (_, i) => i)))
    expect(page.drawings).toBe(1)
  })

  it('is told before the answer of a command that came after it', async () => {
    const { runtime } = await theBridge()
    const told: unknown[] = []
    runtime.onEvent!((payload) => told.push(payload))
    const answered = heard().then(() => told.push('the answer'))
    mainSends(RUNTIME_EVENT_CHANNEL, 'before it')
    await answered
    expect(told).toEqual(['before it', 'the answer'])
  })

  it('reaches the page after a listener that failed, and not a listener let go of meanwhile', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { runtime } = await theBridge()
    const told = vi.fn()
    const letGo = vi.fn()
    runtime.onEvent!((payload) => {
      if (payload === 'one') throw new Error('one did not fold')
    })
    runtime.onEvent!(told)
    const stop = runtime.onEvent!(letGo)
    mainSends(RUNTIME_EVENT_CHANNEL, 'one')
    mainSends(RUNTIME_EVENT_CHANNEL, 'two')
    stop()
    await heard()
    expect(told.mock.calls).toEqual([['one'], ['two']])
    expect(letGo).not.toHaveBeenCalled()
    expect(said).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })
})
