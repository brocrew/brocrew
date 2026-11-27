import { describe, expect, it } from 'vitest'
import { createLaunchRegistry } from '../src/main/runtime/launch-registry'

// The order is the point: whoever waits on `settled` reopens the same record, so the entry must
// already be gone when the receipt resolves, or two providers could own one record.
describe('a launch receipt settles only after its entry is released', () => {
  it('a bare finish drops the entry at once and settles before the next microtask', async () => {
    const launches = createLaunchRegistry()
    const one = launches.open('session sess_1', 'sess_1')
    expect(launches.size).toBe(1)
    const seen: string[] = []
    void one.settled.then(() => seen.push(`size ${String(launches.size)}`))

    launches.finish(one)

    expect(launches.size).toBe(0)
    expect(launches.refuse('sess_1')).toBeNull()
    await Promise.resolve()
    expect(seen).toEqual(['size 0'])
  })

  it.each([
    ['an already settled promise', () => Promise.resolve()],
    ['an already rejected promise', () => Promise.reject(new Error('fictional'))],
  ])('with %s, the entry is gone by the time the receipt resolves', async (_name, make) => {
    const launches = createLaunchRegistry()
    const one = launches.open('session sess_1', 'sess_1')
    let sizeWhenSettled = -1
    void one.settled.then(() => {
      sizeWhenSettled = launches.size
    })

    launches.finish(one, make())
    expect(launches.size).toBe(1)
    await one.settled
    expect(sizeWhenSettled).toBe(0)
    expect(launches.refuse('sess_1')).toBeNull()
  })

  it('a pending termination holds the entry until it settles, and a duplicate finish changes nothing', async () => {
    const launches = createLaunchRegistry()
    const one = launches.open('session sess_1', 'sess_1')
    let end!: () => void
    const terminating = new Promise<void>((resolve) => {
      end = resolve
    })

    launches.finish(one, terminating)
    launches.finish(one)
    launches.finish(one, Promise.resolve())
    await Promise.resolve()
    await Promise.resolve()
    expect(launches.size).toBe(1)
    expect(launches.refuse('sess_1')).toBe('its provider has not confirmed it stopped')

    end()
    await one.settled
    expect(launches.size).toBe(0)
  })
})
