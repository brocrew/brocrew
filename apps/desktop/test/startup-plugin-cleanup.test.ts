import { expect, it, vi } from 'vitest'
import { closeStartupPlugins } from '../src/main/runtime/host-initialization'

function held() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

it.each(['success', 'controller', 'supervisor', 'both'] as const)(
  '%s: joins both plugin owners in order and preserves their failures',
  async (mode) => {
    const controllerDone = held()
    const supervisorEntered = held()
    const supervisorDone = held()
    const first = new Error('fictional controller close failed')
    const second = new Error('fictional supervisor quit failed')
    const controller = {
      close: vi.fn(async () => {
        await controllerDone.promise
        if (mode === 'controller' || mode === 'both') throw first
      }),
    }
    const supervisor = {
      quit: vi.fn(async () => {
        supervisorEntered.release()
        await supervisorDone.promise
        if (mode === 'supervisor' || mode === 'both') throw second
      }),
    }
    let settled = false
    const closing = closeStartupPlugins(controller, supervisor)
      .then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      )
      .finally(() => {
        settled = true
      })
    expect(controller.close).toHaveBeenCalledOnce()
    expect(supervisor.quit).not.toHaveBeenCalled()
    controllerDone.release()
    await supervisorEntered.promise
    expect(settled).toBe(false)
    supervisorDone.release()
    const result = await closing
    expect(supervisor.quit).toHaveBeenCalledOnce()
    if (mode === 'success') expect(result).toEqual({ ok: true })
    else {
      expect(result.ok).toBe(false)
      if (result.ok) return
      if (mode === 'controller') expect(result.error).toBe(first)
      if (mode === 'supervisor') expect(result.error).toBe(second)
      if (mode === 'both') {
        expect(result.error).toBeInstanceOf(AggregateError)
        expect(result.error).toHaveProperty('errors', [first, second])
      }
    }
  },
)
