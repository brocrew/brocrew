import { describe, expect, it } from 'vitest'
import { installShutdownSignals } from '../src/shared/browser/shutdownSignals'

type Handler = () => void

describe('a stop signal', () => {
  it('exits only after every browser has finished closing, however long that takes', async () => {
    const handlers = new Map<string, Handler>()
    const exits: number[] = []
    let finishClose!: () => void
    const closing = new Promise<void>((resolve) => {
      finishClose = resolve
    })
    installShutdownSignals({
      closeAll: () => closing,
      exit: (code) => exits.push(code),
      on: (signal, handler) => handlers.set(signal, handler),
      off: (signal) => handlers.delete(signal),
      platform: 'darwin',
    })
    handlers.get('SIGTERM')!()
    await new Promise((resolve) => setTimeout(resolve, 1700))
    expect(exits).toEqual([])
    finishClose()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(exits).toEqual([143])
  })

  it('exits at once on a second signal', () => {
    const handlers = new Map<string, Handler>()
    const exits: number[] = []
    installShutdownSignals({
      closeAll: () => new Promise<void>(() => {}),
      exit: (code) => exits.push(code),
      on: (signal, handler) => handlers.set(signal, handler),
      off: (signal) => handlers.delete(signal),
      platform: 'darwin',
    })
    handlers.get('SIGTERM')!()
    handlers.get('SIGTERM')!()
    expect(exits).toEqual([143])
  })
})
