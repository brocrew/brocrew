import { afterEach, expect, it, vi } from 'vitest'
import { StoppedBeforeSend } from '../src/managed-plugin-session'
import type { SessionHandle } from '../src/runtime'
import { TurnInProgress } from '../src/turn-in-progress'
import { ManagedPluginOwnership } from '../src/managed-plugin-ownership'
import { fixture, initial, route } from './fixtures/managed-plugin-session'

afterEach(() => vi.useRealTimers())

it('unchanged actual inventory never reopens, including revision-only or ordering changes', async () => {
  const f = fixture()
  const other = { ...route, name: 'plugin-moss' }
  f.change({ revision: 'one', servers: [route, other] })
  const a = await f.runtime.start(initial)
  await a.send('first fictional turn')
  f.change({ revision: 'metadata-only', servers: [other, route] })
  await a.send('next fictional turn')
  expect(f.raw.resume).not.toHaveBeenCalled()
  expect(f.opened[0]!.send).toHaveBeenCalledTimes(2)
  expect(f.opened[0]!.close).not.toHaveBeenCalled()
  await a.close()
})
it('a changed inventory prepares the same thread before closing its previous handle', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  const saved = a.ref
  const opening = vi.mocked(f.raw.resume).getMockImplementation()!
  let preparedWhileOldOpen = false
  let resumedRef: unknown
  vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
    resumedRef = ref
    preparedWhileOldOpen = vi.mocked(f.opened[0]!.close).mock.calls.length === 0
    return opening(ref, options)
  })
  f.change({ revision: 'changed', servers: [] })
  await a.send('fictional continuation')
  expect(resumedRef).toEqual(saved)
  expect(preparedWhileOldOpen).toBe(true)
  expect(a.ref).toEqual(saved)
  expect(f.opened[0]!.close).toHaveBeenCalledOnce()
  expect(f.opened[1]!.send).toHaveBeenCalledWith('fictional continuation')
  await a.close()
})
it('an unsuccessful replacement emits one fixed unavailable notice and leaves every turn runnable', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  vi.mocked(f.raw.resume).mockRejectedValue(new Error('fictional unavailable'))
  f.change({ revision: 'changed', servers: [] })
  await a.send('first fictional turn')
  await a.send('next fictional turn')
  expect(f.opened[0]!.send).toHaveBeenCalledTimes(2)
  expect(f.opened[0]!.close).not.toHaveBeenCalled()
  expect(f.raw.resume).toHaveBeenCalledTimes(2)
  await a.close()
  const events = []
  for await (const event of a.events()) events.push(event)
  expect(events.filter((one) => JSON.stringify(one).includes('plugin/attachment'))).toHaveLength(1)
})

it('app Quit closes a replacement that returns after cancellation without sending a turn', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  const opening = vi.mocked(f.raw.resume).getMockImplementation()!
  let release!: () => void
  let began!: () => void
  const ready = new Promise<void>((resolve) => {
    began = resolve
  })
  vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
    began()
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return opening(ref, options)
  })
  f.change({ revision: 'changed', servers: [] })
  const sending = a.send('fictional continuation')
  const refusal = expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
  await ready
  const closing = a.close('app-quit')
  expect(a.close()).toBe(closing)
  const settled = vi.fn()
  void closing.then(settled)
  await Promise.resolve()
  expect(settled).not.toHaveBeenCalled()
  release()
  await closing
  await refusal
  expect(f.opened).toHaveLength(2)
  expect(f.opened.every(({ send }) => send.mock.calls.length === 0)).toBe(true)
  expect(f.opened.map(({ close }) => close.mock.calls)).toEqual([[['app-quit']], [['app-quit']]])
  expect(f.source.close).toHaveBeenCalledOnce()
})

it('Stop during held resume leaves the old handle usable for the next ordinary send', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  const saved = a.ref
  let began!: () => void
  const preparing = new Promise<void>((resolve) => {
    began = resolve
  })
  vi.mocked(f.raw.resume).mockImplementationOnce(async (_ref, options) => {
    began()
    await new Promise<void>((_resolve, reject) =>
      options.signal!.addEventListener('abort', () => reject(new Error('fictional cancelled')), {
        once: true,
      }),
    )
    throw new Error('unreachable')
  })
  f.change({ revision: 'changed', servers: [] })
  const sending = a.send('fictional stopped message')
  const refusal = expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
  await preparing
  await a.interrupt()
  await refusal
  expect(f.opened[0]!.close).not.toHaveBeenCalled()
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(a.status()).toBe('idle')
  await a.send('fictional next message')
  expect(a.ref).toEqual(saved)
  expect(f.opened[1]!.send).toHaveBeenCalledWith('fictional next message')
  expect(f.opened[1]!.send).toHaveBeenCalledOnce()
  await a.close()
})

it('a released planning phase resumes with the canonical left pair', async () => {
  const f = fixture(),
    a = await f.runtime.start({ ...initial, planMode: true })
  await a.setPlanMode(false)
  f.change({ revision: 'changed', servers: [] })
  await a.send('fictional approved work')
  expect(f.opened[1]!.options).toMatchObject({ planMode: true, planModeEnded: true })
  await a.close()
})
it('planning again clears a previously ended phase before the same-thread reopen', async () => {
  const f = fixture(),
    a = await f.runtime.start({ ...initial, planMode: true, planModeEnded: true })
  await a.setPlanMode(true)
  f.change({ revision: 'changed', servers: [] })
  await a.send('fictional planning request')
  expect(f.opened[1]!.options).toMatchObject({ planMode: true, planModeEnded: false })
  await a.close()
})
it('a never-planned phase stays never when the provider rejects a planning change', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  vi.mocked(f.opened[0]!.handle.setPlanMode).mockRejectedValueOnce(new Error('fictional refusal'))
  await expect(a.setPlanMode(true)).rejects.toThrow('fictional refusal')
  f.change({ revision: 'changed', servers: [] })
  await a.send('fictional ordinary work')
  expect(f.opened[1]!.options).not.toHaveProperty('planMode')
  expect(f.opened[1]!.options).not.toHaveProperty('planModeEnded')
  await a.close()
})

it('an unproved retired exit blocks only another reopen and stays in the owner aggregate', async () => {
  let release!: () => void
  const oldExit = new Promise<void>((resolve) => {
    release = resolve
  })
  const f = fixture(false, (index) => (index === 0 ? oldExit : Promise.resolve()))
  const a = await f.runtime.start(initial)
  const owned = a.awaitProcessExit!()!
  expect(a.awaitProcessExit!()).toBe(owned)
  let proved = false
  void owned.then(() => {
    proved = true
  })
  f.change({ revision: 'two', servers: [] })
  await a.send('fictional second inventory')
  expect(f.opened[0]!.close).toHaveBeenCalledOnce()
  f.change({ revision: 'three', servers: [route] })
  await a.send('fictional turn while old exit is unknown')
  expect(f.raw.resume).toHaveBeenCalledTimes(1)
  expect(f.opened[1]!.send).toHaveBeenCalledTimes(2)
  expect(a.awaitProcessExit!()).toBe(owned)
  await a.close()
  await Promise.resolve()
  expect(proved).toBe(false)
  release()
  await owned
  expect(proved).toBe(true)
})
it('proof of a retired exit allows the next changed-inventory reopen', async () => {
  let release!: () => void
  const f = fixture(false, (index) =>
    index === 0
      ? new Promise<void>((resolve) => {
          release = resolve
        })
      : Promise.resolve(),
  )
  const a = await f.runtime.start(initial)
  f.change({ revision: 'two', servers: [] })
  await a.send('fictional second inventory')
  release()
  await new Promise<void>((resolve) => setImmediate(resolve))
  f.change({ revision: 'three', servers: [route] })
  await a.send('fictional third inventory')
  expect(f.raw.resume).toHaveBeenCalledTimes(2)
  await a.close()
  await a.awaitProcessExit!()
})
it('a cancelled allocated resume keeps its exit witness even though no handle was returned', async () => {
  let release!: () => void
  const f = fixture(false, (index) =>
    index === 1
      ? new Promise<void>((resolve) => {
          release = resolve
        })
      : Promise.resolve(),
  )
  const a = await f.runtime.start(initial)
  const make = vi.mocked(f.raw.resume).getMockImplementation()!
  vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
    await make(ref, options)
    throw new Error('fictional handshake failure')
  })
  f.change({ revision: 'two', servers: [] })
  await a.send('fictional ordinary turn after failed handshake')
  expect(f.opened[1]!.close).toHaveBeenCalledOnce()
  expect(f.opened[0]!.close).not.toHaveBeenCalled()
  await a.send('fictional next ordinary turn')
  expect(f.raw.resume).toHaveBeenCalledTimes(1)
  expect(f.opened[0]!.send).toHaveBeenCalledTimes(2)
  const owned = a.awaitProcessExit!()!
  let proved = false
  void owned.then(() => {
    proved = true
  })
  await a.close()
  await Promise.resolve()
  expect(proved).toBe(false)
  release()
  await owned
})
it('Stop while old cleanup is held keeps the prepared same-thread handle usable', async () => {
  const f = fixture(false, () => Promise.resolve()),
    a = await f.runtime.start(initial)
  let release!: () => void
  let began!: () => void
  const closing = new Promise<void>((resolve) => {
    began = resolve
  })
  const oldClose = vi.mocked(f.opened[0]!.close).getMockImplementation() as () => Promise<void>
  vi.mocked(f.opened[0]!.close).mockImplementationOnce(async () => {
    began()
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return oldClose()
  })
  f.change({ revision: 'two', servers: [] })
  const sending = a.send('fictional stopped message')
  const refused = expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
  await closing
  await a.interrupt()
  release()
  await refused
  expect(f.opened[1]!.send).not.toHaveBeenCalled()
  expect(a.status()).toBe('idle')
  await a.send('fictional ordinary next message')
  expect(f.opened[1]!.send).toHaveBeenCalledWith('fictional ordinary next message')
  await a.close()
  await a.awaitProcessExit!()
})

it('an old handle that becomes busy during preparation is not closed or sent another turn', async () => {
  const f = fixture(false, () => Promise.resolve()),
    a = await f.runtime.start(initial)
  const make = vi.mocked(f.raw.resume).getMockImplementation()!
  vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
    const candidate = await make(ref, options)
    f.opened[0]!.handle.status = () => 'working'
    return candidate
  })
  f.change({ revision: 'two', servers: [] })
  const outcome = await a.send('fictional next message').then(
    () => false,
    (error) => error instanceof TurnInProgress,
  )
  expect(outcome).toBe(true)
  expect(f.opened[0]!.close).not.toHaveBeenCalled()
  expect(f.opened[1]!.close).toHaveBeenCalledOnce()
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(f.opened[1]!.send).not.toHaveBeenCalled()
  await a.close()
})

function holdResume(f: ReturnType<typeof fixture>) {
  const make = vi.mocked(f.raw.resume).getMockImplementation()!
  let release!: () => void
  let began!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const ready = new Promise<void>((resolve) => {
    began = resolve
  })
  vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
    began()
    await held
    return make(ref, options)
  })
  return { ready, release }
}

it('tightening approval during held preparation keeps the next tool call asking', async () => {
  const f = fixture(false, () => Promise.resolve())
  const a = await f.runtime.start({ ...initial, approvalMode: 'auto' })
  const asked: string[] = []
  let mode = 'auto'
  vi.mocked(f.opened[0]!.handle.setApprovalMode).mockImplementation(async (next) => {
    mode = next
  })
  f.opened[0]!.send.mockImplementation(async () => {
    if (mode === 'ask') asked.push('fictional-permission')
  })
  const hold = holdResume(f)
  f.change({ revision: 'two', servers: [] })
  const sending = a.send('fictional tool call')
  await hold.ready
  await a.setApprovalMode('ask')
  hold.release()
  await sending
  expect(asked).toEqual(['fictional-permission'])
  expect(f.opened[1]!.send).not.toHaveBeenCalled()
  expect(f.opened[1]!.close).toHaveBeenCalledOnce()
  expect(f.opened[0]!.close).not.toHaveBeenCalled()
  await a.send('fictional next turn')
  expect(f.opened[2]!.options).toMatchObject({ approvalMode: 'ask' })
  await a.close()
})

it.each([
  [
    'model',
    async (a: SessionHandle) => {
      await a.setModel('fictional-next')
    },
    { model: 'fictional-next' },
  ],
  [
    'effort',
    async (a: SessionHandle) => {
      await a.setReasoningEffort('high')
    },
    { reasoningEffort: 'high' },
  ],
  [
    'plan',
    async (a: SessionHandle) => {
      await a.setPlanMode(false)
    },
    { planMode: true, planModeEnded: true },
  ],
  [
    'folders',
    async (a: SessionHandle) => {
      a.setWorkFolders(['/fictional/narrow'])
    },
    { workFolders: ['/fictional/narrow'] },
  ],
] as const)(
  'a successful %s change during held preparation discards the stale candidate',
  async (_name, change, expected) => {
    const f = fixture(false, () => Promise.resolve())
    const a = await f.runtime.start({ ...initial, planMode: true })
    const hold = holdResume(f)
    f.change({ revision: 'two', servers: [] })
    const sending = a.send('fictional continuation')
    await hold.ready
    await change(a)
    hold.release()
    await sending
    expect(f.opened[0]!.send).toHaveBeenCalledOnce()
    expect(f.opened[0]!.close).not.toHaveBeenCalled()
    expect(f.opened[1]!.send).not.toHaveBeenCalled()
    expect(f.opened[1]!.close).toHaveBeenCalledOnce()
    await a.send('fictional next turn')
    expect(f.opened[2]!.options).toMatchObject(expected)
    await a.close()
  },
)

it('an unresolved setter at preparation completion prevents stale promotion without blocking the turn', async () => {
  const f = fixture(false, () => Promise.resolve())
  const a = await f.runtime.start(initial)
  const hold = holdResume(f)
  let applied!: () => void
  vi.mocked(f.opened[0]!.handle.setApprovalMode).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        applied = resolve
      }),
  )
  f.change({ revision: 'two', servers: [] })
  const sending = a.send('fictional continuation')
  await hold.ready
  const setting = a.setApprovalMode('ask')
  hold.release()
  await sending
  expect(f.opened[0]!.send).toHaveBeenCalledOnce()
  expect(f.opened[1]!.close).toHaveBeenCalledOnce()
  expect(f.opened[1]!.send).not.toHaveBeenCalled()
  applied()
  await setting
  await a.send('fictional next turn')
  expect(f.opened[2]!.options).toMatchObject({ approvalMode: 'ask' })
  await a.close()
})

it('a setter already in flight defers only the reopen and never delays ordinary turns', async () => {
  const f = fixture()
  const a = await f.runtime.start(initial)
  let applied!: () => void
  vi.mocked(f.opened[0]!.handle.setApprovalMode).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        applied = resolve
      }),
  )
  const setting = a.setApprovalMode('ask')
  f.change({ revision: 'two', servers: [] })
  await a.send('fictional continuation')
  expect(f.raw.resume).not.toHaveBeenCalled()
  expect(f.opened[0]!.send).toHaveBeenCalledOnce()
  applied()
  await setting
  await a.send('fictional next turn')
  expect(f.opened[1]!.options).toMatchObject({ approvalMode: 'ask' })
  await a.close()
})

it('a rejected setting never poisons the next managed resume settings', async () => {
  const f = fixture()
  const a = await f.runtime.start(initial)
  vi.mocked(f.opened[0]!.handle.setModel).mockRejectedValueOnce(new Error('fictional refusal'))
  await expect(a.setModel('fictional-refused')).rejects.toThrow('fictional refusal')
  f.change({ revision: 'two', servers: [] })
  await a.send('fictional continuation')
  expect(f.opened[1]!.options).toMatchObject({ model: initial.model })
  await a.close()
})

it('a setter started during cleanup admission prevents preparation with an unsettled cache', async () => {
  const f = fixture(false, () => Promise.resolve())
  const a = await f.runtime.start({ ...initial, approvalMode: 'auto' })
  let release!: (value: boolean) => void
  let began!: () => void
  const ready = new Promise<void>((resolve) => {
    began = resolve
  })
  const admission = vi
    .spyOn(ManagedPluginOwnership.prototype, 'mayReopen')
    .mockImplementationOnce(() => {
      began()
      return new Promise<boolean>((resolve) => {
        release = resolve
      })
    })
  let applied!: () => void
  vi.mocked(f.opened[0]!.handle.setApprovalMode).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        applied = resolve
      }),
  )
  const make = vi.mocked(f.raw.resume).getMockImplementation()!
  let setting!: Promise<void>
  vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
    applied()
    await setting
    return make(ref, options)
  })
  try {
    f.change({ revision: 'two', servers: [] })
    const sending = a.send('fictional continuation')
    await ready
    setting = a.setApprovalMode('ask')
    release(true)
    await sending
    expect(f.raw.resume).not.toHaveBeenCalled()
    expect(f.opened[0]!.send).toHaveBeenCalledOnce()
    applied()
    await setting
    await a.send('fictional next turn')
    expect(f.opened[1]!.options).toMatchObject({ approvalMode: 'ask' })
    await a.close()
  } finally {
    admission.mockRestore()
  }
})
