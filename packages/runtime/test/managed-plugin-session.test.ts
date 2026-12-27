import { afterEach, expect, it, vi } from 'vitest'
import {
  PLUGIN_ATTACHMENT_WAIT_MS,
  StoppedBeforeSend,
  type ManagedPluginAttachment,
} from '../src/managed-plugin-session'
import { ResumeError } from '../src/runtime'
import type { RuntimeEvent } from '../src/events'
import { TurnInProgress } from '../src/turn-in-progress'
import { ManagedPluginFailure } from '../src/managed-plugin-failure'
import { deferred } from './fixtures/plugin-readiness'
import { fixture, initial, route } from './fixtures/managed-plugin-session'

it('attaches a plugin served before the first input when the empty Codex thread cannot be resumed', async () => {
  // Unit actor only. Actual no-account app-server controls and the native smoke qualify the wire.
  const f = fixture(false, () => Promise.resolve())
  const fern = { ...route, pluginId: 'fern' }
  const chrome = { ...route, pluginId: 'chrome', name: 'plugin-chrome', capability: 'b'.repeat(64) }
  f.change({
    revision: 'starting',
    servers: [fern],
    plugins: { pending: ['chrome'], none: [], unknown: false },
  })
  const handle = await f.runtime.start(initial)
  vi.mocked(f.raw.resume).mockRejectedValue(
    new ResumeError(handle.ref!, 'fictional no rollout found', { noSuchSession: true }),
  )
  f.change({
    revision: 'ready',
    servers: [fern, chrome],
    plugins: { pending: [], none: [], unknown: false },
  })
  try {
    await handle.send('one original request')
    expect(f.opened[0]!.send).not.toHaveBeenCalled()
    const served = f.opened.filter((one) => one.send.mock.calls.length)
    expect(served).toHaveLength(1)
    expect(served[0]!.options).toMatchObject({ managedPluginMcp: [fern, chrome] })
    expect(served[0]!.send).toHaveBeenCalledExactlyOnceWith('one original request')
  } finally {
    await handle.close()
    await handle.awaitProcessExit?.()
  }
})

it.each(['used', 'resumed', 'unknown', 'other-ref'] as const)(
  'does not replace conversation history for a %s resume refusal',
  async (kind) => {
    const f = fixture(false, () => Promise.resolve())
    const saved = {
      provider: 'codex' as const,
      sessionId: 'fictional-thread',
      cwd: initial.cwd,
      rotation: 0,
    }
    const handle =
      kind === 'resumed' ? await f.runtime.resume(saved, initial) : await f.runtime.start(initial)
    if (kind === 'used') await handle.send('earlier input')
    const refusal =
      kind === 'unknown'
        ? new Error('fictional unknown launch failure')
        : new ResumeError(
            kind === 'other-ref' ? { ...saved, sessionId: 'another-thread' } : saved,
            'fictional missing rollout',
            { noSuchSession: true },
          )
    vi.mocked(f.raw.resume).mockRejectedValue(refusal)
    f.change({ revision: 'next', servers: [{ ...route, capability: 'b'.repeat(64) }] })
    try {
      await expect(handle.send('one new input')).rejects.toBeInstanceOf(StoppedBeforeSend)
      expect(f.raw.start).toHaveBeenCalledTimes(kind === 'resumed' ? 0 : 1)
      expect(f.opened).toHaveLength(1)
      expect(f.opened[0]!.send).not.toHaveBeenCalledWith('one new input')
    } finally {
      await handle.close()
      await handle.awaitProcessExit?.()
    }
  },
)

it('does not replace provider-originated history before any caller input', async () => {
  const f = fixture(false, () => Promise.resolve())
  const handle = await f.runtime.start(initial)
  f.opened[0]!.queue.push({ type: 'provider_turn' })
  await Promise.resolve()
  vi.mocked(f.raw.resume).mockRejectedValue(
    new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
  )
  f.change({ revision: 'next', servers: [] })
  await expect(handle.send('one new input')).rejects.toBeInstanceOf(StoppedBeforeSend)
  expect(f.raw.start).toHaveBeenCalledTimes(1)
  await handle.close()
})

it.each(['carryOn', 'compact'] as const)(
  'never replaces history after %s work or uncertain acceptance',
  async (method) => {
    const f = fixture(false, () => Promise.resolve())
    const handle = await f.runtime.start(initial)
    Object.defineProperty(f.opened[0]!.handle, method, {
      value: () => {
        throw new Error('unknown work acceptance')
      },
    })
    expect(() => handle[method]!()).toThrow('unknown work acceptance')
    vi.mocked(f.raw.resume).mockRejectedValue(
      new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
    )
    f.change({ revision: 'next', servers: [] })
    await expect(handle.send('later input')).rejects.toBeInstanceOf(StoppedBeforeSend)
    expect(f.raw.start).toHaveBeenCalledTimes(1)
    await handle.close()
  },
)

it('never forgets a fast-path send whose synchronous failure leaves acceptance unknown', async () => {
  const f = fixture(false, () => Promise.resolve())
  const handle = await f.runtime.start(initial)
  vi.spyOn(f.opened[0]!.handle, 'status').mockReturnValueOnce('working')
  f.opened[0]!.send.mockImplementationOnce(() => {
    throw new Error('unknown acceptance')
  })
  expect(() => handle.send('possibly accepted')).toThrow('unknown acceptance')
  vi.mocked(f.raw.resume).mockRejectedValue(
    new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
  )
  f.change({ revision: 'next', servers: [] })
  await expect(handle.send('later input')).rejects.toBeInstanceOf(StoppedBeforeSend)
  expect(f.raw.start).toHaveBeenCalledTimes(1)
  await handle.close()
})

it('consumes the one fresh attempt even if start throws and keeps both requests unsent', async () => {
  const f = fixture(false, () => Promise.resolve())
  const handle = await f.runtime.start(initial)
  vi.mocked(f.raw.resume).mockRejectedValue(
    new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
  )
  vi.mocked(f.raw.start).mockRejectedValue(new Error('failed fresh allocation'))
  f.change({ revision: 'next', servers: [] })
  await expect(handle.send('first')).rejects.toBeInstanceOf(StoppedBeforeSend)
  await expect(handle.send('second')).rejects.toBeInstanceOf(StoppedBeforeSend)
  expect(f.raw.start).toHaveBeenCalledTimes(2)
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  await handle.close()
})

it('keeps interruption of a later read unsent after an earlier selected repair failed', async () => {
  const f = fixture(false, () => Promise.resolve())
  const handle = await f.runtime.start(initial)
  vi.mocked(f.raw.resume).mockRejectedValue(
    new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
  )
  vi.mocked(f.raw.start).mockRejectedValue(new Error('failed fresh allocation'))
  f.change({ revision: 'next', servers: [] })
  await expect(handle.send('first')).rejects.toBeInstanceOf(StoppedBeforeSend)
  let finish!: () => void
  const held = new Promise<ManagedPluginAttachment>((resolve) => {
    finish = () => resolve({ revision: 'later', servers: [] })
  })
  vi.mocked(f.source.read).mockReturnValue(held)
  const later = handle.send('later original input')
  void later.catch(() => {})
  await Promise.resolve()
  await handle.interrupt()
  try {
    await expect(later).rejects.toBeInstanceOf(StoppedBeforeSend)
    expect(f.opened[0]!.send).not.toHaveBeenCalled()
  } finally {
    finish()
    await handle.close()
  }
})

it('carries the latest settings, grants and original first-turn lead to the committed fresh handle', async () => {
  const f = fixture(false, () => Promise.resolve())
  const handle = await f.runtime.start({ ...initial, systemHint: 'fixture system context' })
  await handle.setModel('latest-model')
  await handle.setReasoningEffort('high')
  await handle.setApprovalMode('auto')
  handle.setWorkFolders(['/fictional/extra'])
  await handle.setPlanMode(false)
  vi.mocked(f.raw.resume).mockRejectedValue(
    new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
  )
  f.change({ revision: 'next', servers: [] })
  const message = 'original first-turn lead\nOriginal request.'
  await handle.send(message)
  expect(f.opened[1]!.options).toMatchObject({
    model: 'latest-model',
    reasoningEffort: 'high',
    approvalMode: 'auto',
    workFolders: ['/fictional/extra'],
    planMode: true,
    planModeEnded: true,
    externalMcp: initial.externalMcp,
    systemHint: 'fixture system context',
  })
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(f.opened[1]!.send).toHaveBeenCalledExactlyOnceWith(message)
  await handle.close()
})

it.each(['close', 'settings', 'late rejection'] as const)(
  'owns a held fresh candidate through %s without publishing it or sending the input',
  async (change) => {
    let exited!: () => void
    const candidateExit = new Promise<void>((resolve) => {
      exited = resolve
    })
    const f = fixture(false, (index) => (index === 1 ? candidateExit : Promise.resolve()))
    const handle = await f.runtime.start(initial)
    const ordinaryStart = vi.mocked(f.raw.start).getMockImplementation()!
    let finish!: () => void
    const held = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.mocked(f.raw.resume).mockRejectedValue(
      new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
    )
    vi.mocked(f.raw.start).mockImplementation(async (options) => {
      const candidate = await ordinaryStart(options)
      options.onSessionCreated?.(candidate)
      f.opened[1]!.queue.push({ type: 'session', state: 'started', ref: candidate.ref! })
      await held
      if (change === 'late rejection') throw new Error('late failed handshake')
      return candidate
    })
    f.change({ revision: 'next', servers: [] })
    const seen: RuntimeEvent[] = []
    const pump = (async () => {
      for await (const event of handle.events()) seen.push(event)
    })()
    const sending = handle.send('queued input')
    void sending.catch(() => {})
    await vi.waitFor(() => expect(f.opened).toHaveLength(2))
    let closing: Promise<void> | undefined
    if (change === 'settings') await handle.setModel('latest-model')
    else if (change === 'close') closing = handle.close()
    finish()
    await expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
    await closing
    expect(f.opened.every((one) => one.send.mock.calls.length === 0)).toBe(true)
    expect(f.opened[1]!.close).toHaveBeenCalledTimes(1)
    expect(seen.some((one) => one.type === 'session')).toBe(false)
    await handle.close()
    let settled = false
    const exit = handle.awaitProcessExit!()!.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    exited()
    await exit
    await pump
  },
)

it('keeps a fresh repair active past the former reopen limit until Stop', async () => {
  vi.useFakeTimers()
  const f = fixture(false, () => Promise.resolve())
  const handle = await f.runtime.start(initial)
  const ordinaryStart = vi.mocked(f.raw.start).getMockImplementation()!
  const { promise: held, resolve: finish } = deferred<void>()
  vi.mocked(f.raw.resume).mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 59_975))
    throw new ResumeError(handle.ref!, 'missing', { noSuchSession: true })
  })
  vi.mocked(f.raw.start).mockImplementation(async (options) => {
    const candidate = await ordinaryStart(options)
    options.onSessionCreated?.(candidate)
    await held
    return candidate
  })
  f.change({ revision: 'next', servers: [] })
  const sending = handle.send('queued input')
  void sending.catch(() => {})
  await vi.advanceTimersByTimeAsync(59_975)
  expect(f.raw.start).toHaveBeenCalledTimes(2)
  const freshSignal = vi.mocked(f.raw.start).mock.lastCall?.[0].signal
  await vi.advanceTimersByTimeAsync(5_025)
  expect(freshSignal?.aborted).toBe(false)
  await handle.interrupt()
  expect(freshSignal?.aborted).toBe(true)
  finish()
  await expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
  expect(f.opened.every((one) => one.send.mock.calls.length === 0)).toBe(true)
  await handle.close()
})

it('does not allocate or send while the failed resume candidate still lacks positive exit proof', async () => {
  let exited!: () => void
  const failedExit = new Promise<void>((resolve) => {
    exited = resolve
  })
  const f = fixture(false, (index) => (index === 1 ? failedExit : Promise.resolve()))
  const handle = await f.runtime.start(initial)
  const ordinaryResume = vi.mocked(f.raw.resume).getMockImplementation()!
  vi.mocked(f.raw.resume).mockImplementation(async (ref, options) => {
    await ordinaryResume(ref, options)
    throw new ResumeError(ref, 'missing', { noSuchSession: true })
  })
  f.change({ revision: 'next', servers: [] })
  await expect(handle.send('first')).rejects.toBeInstanceOf(StoppedBeforeSend)
  await expect(handle.send('still no exit proof')).rejects.toBeInstanceOf(StoppedBeforeSend)
  expect(f.raw.start).toHaveBeenCalledTimes(1)
  expect(f.opened.every((one) => one.send.mock.calls.length === 0)).toBe(true)
  exited()
  await handle.close()
  await handle.awaitProcessExit?.()
})
afterEach(() => vi.useRealTimers())
function holdTheNextRead(f: ReturnType<typeof fixture>) {
  let release!: (attachment: ManagedPluginAttachment) => void
  f.source.read = vi.fn(() => {
    const read = deferred<ManagedPluginAttachment>()
    release = read.resolve
    return read.promise
  })
  return (attachment: ManagedPluginAttachment) => release(attachment)
}
function holdTheHealthRead(handle: object) {
  const asked = deferred<void>()
  const held: { started: Promise<void>; release?: (value: string[]) => void } = {
    started: asked.promise,
  }
  Object.assign(handle, {
    managedPluginHealth: () => {
      asked.resolve()
      const answer = deferred<string[]>()
      held.release = answer.resolve
      return answer.promise
    },
  })
  return held
}
it('supplies live scoped routes on fresh starts and resumes without changing personal servers', async () => {
  const f = fixture()
  const a = await f.runtime.start(initial)
  expect(f.opened[0]!.options).toMatchObject({
    managedPluginMcp: [route],
    externalMcp: initial.externalMcp,
  })
  await a.close()
  const g = fixture()
  const b = await g.runtime.resume(a.ref!, initial)
  expect(g.raw.resume).toHaveBeenCalledWith(
    a.ref,
    expect.objectContaining({ managedPluginMcp: [route], model: initial.model }),
  )
  await b.close()
})
it('refreshes supported providers only between turns and preserves the live handle', async () => {
  const f = fixture(true),
    a = await f.runtime.start(initial)
  f.change({ revision: 'two', servers: [{ ...route, capability: 'b'.repeat(64) }] })
  expect(f.opened[0]!.handle.refreshManagedPlugins).not.toHaveBeenCalled()
  await a.send('fictional words')
  expect(f.opened[0]!.handle.refreshManagedPlugins).toHaveBeenCalledWith([
    { ...route, capability: 'b'.repeat(64) },
  ])
  expect(f.raw.resume).not.toHaveBeenCalled()
  expect(f.opened[0]!.send).toHaveBeenCalledTimes(1)
  await a.close()
})
it.each(['interrupt', 'close'] as const)(
  'never sends after %s during a slow supported refresh',
  async (stop) => {
    vi.useFakeTimers()
    const f = fixture(true)
    const a = await f.runtime.start(initial)
    let finish!: () => void
    vi.mocked(f.opened[0]!.handle.refreshManagedPlugins!).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    f.change({ revision: 'two', servers: [] })
    const sending = a.send('fictional words')
    let refused: unknown
    void sending.catch((error) => {
      refused = error
    })
    await vi.advanceTimersByTimeAsync(0)
    const stopping = a[stop]()
    await vi.advanceTimersByTimeAsync(0)
    try {
      // Stop and close both keep their meaning: this message is not sent.
      expect(refused).toBeInstanceOf(Error)
      expect(f.opened[0]!.send).not.toHaveBeenCalled()
    } finally {
      finish()
      await sending.catch(() => {})
      await stopping
      await a.close()
    }
  },
)
it('reopens an unsupported managed session at the next turn boundary and carries current settings', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  a.setModel('fictional-next')
  a.setWorkFolders(['/fictional/granted'])
  f.change({ revision: 'two', servers: [] })
  expect(f.raw.resume).not.toHaveBeenCalled()
  await a.send('fictional words')
  expect(f.opened[0]!.close).toHaveBeenCalledOnce()
  expect(f.opened[1]!.options).toMatchObject({
    model: 'fictional-next',
    workFolders: ['/fictional/granted'],
    externalMcp: initial.externalMcp,
    managedPluginMcp: [],
  })
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(f.opened[1]!.send).toHaveBeenCalledOnce()
  await a.close()
})
it('a dead attachment source cannot stop an ordinary start or turn', async () => {
  const f = fixture()
  f.source.read = vi.fn(async () => {
    throw new Error('fictional transport error')
  })
  const a = await f.runtime.start(initial)
  await a.send('fictional words')
  expect(f.opened[0]!.options).toMatchObject({ managedPluginMcp: [] })
  expect(f.opened[0]!.send).toHaveBeenCalledOnce()
  await a.close()
})
it('names the attachment read stage and normalized cause without exposing provider error text', async () => {
  const f = fixture()
  f.source.read = vi.fn(async () => {
    throw Object.assign(new Error('https://fictional.invalid/private token=do-not-log'), {
      code: 'EACCES',
    })
  })
  const handle = await f.runtime.start(initial)
  const event = await handle.events()[Symbol.asyncIterator]().next()
  expect(event.value).toMatchObject({
    type: 'unknown',
    raw: { method: 'plugin/attachment', stage: 'attachment-read', cause: 'io-denied' },
  })
  expect(JSON.stringify(event.value)).not.toMatch(/fictional.invalid|do-not-log|EACCES/)
  await handle.send('ordinary input still works')
  expect(f.opened[0]!.send).toHaveBeenCalledOnce()
  await handle.close()
})
it('distinguishes the attachment deadline from a timely source refusal', async () => {
  vi.useFakeTimers()
  const f = fixture()
  f.source.read = vi.fn(() => new Promise<ManagedPluginAttachment>(() => {}))
  const opening = f.runtime.start(initial)
  await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS)
  const handle = await opening
  const event = await handle.events()[Symbol.asyncIterator]().next()
  expect(event.value).toMatchObject({
    type: 'unknown',
    raw: { stage: 'wrapper-wait', cause: 'timeout' },
  })
  await handle.close()
})
it('keeps the inner normalized stage through a generic unavailable wrapper', async () => {
  const f = fixture()
  f.source.read = vi.fn(async () => {
    throw Object.assign(
      new Error('outer private details', {
        cause: new ManagedPluginFailure('admission-read', 'corrupt'),
      }),
      { code: 'unavailable' },
    )
  })
  const handle = await f.runtime.start(initial)
  const event = await handle.events()[Symbol.asyncIterator]().next()
  expect(event.value).toMatchObject({ raw: { stage: 'admission-read', cause: 'corrupt' } })
  expect(JSON.stringify(event.value)).not.toContain('private details')
  await handle.close()
})
it('bounds held discovery before ordinary start', async () => {
  vi.useFakeTimers()
  const f = fixture()
  f.source.read = vi.fn(() => new Promise<ManagedPluginAttachment>(() => {}))
  const opening = f.runtime.start(initial)
  await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS)
  const a = await opening
  expect(f.opened).toHaveLength(1)
  await a.close()
})
it('a cancelled refresh never sends a late turn and never reopens in the middle of it', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  const release = holdTheNextRead(f)
  const sending = a.send('fictional words')
  const refused = expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
  await a.interrupt()
  release({ revision: 'late', servers: [] })
  await refused
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(f.raw.resume).not.toHaveBeenCalled()
  await a.close()
})
it('concurrent sends cannot slip past a held attachment refresh', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  const release = holdTheNextRead(f)
  const first = a.send('first')
  await expect(a.send('second')).rejects.toThrow('turn is in progress')
  release({ revision: 'one', servers: [route] })
  await first
  expect(f.opened[0]!.send).toHaveBeenCalledTimes(1)
  await a.close()
})
it('malformed plugin routes are omitted while the person server and ordinary turn survive', async () => {
  const f = fixture()
  f.change({ revision: 'bad', servers: [{ ...route, name: 'person-server' }] })
  const a = await f.runtime.start(initial)
  expect(f.opened[0]!.options).toMatchObject({
    externalMcp: initial.externalMcp,
    managedPluginMcp: [],
  })
  await a.send('fictional words')
  await a.close()
})

it('held discovery resolved inside the bound is offered on the first provider start', async () => {
  const f = fixture()
  let release!: (value: ManagedPluginAttachment) => void
  f.source.read = vi.fn(
    () =>
      new Promise<ManagedPluginAttachment>((resolve) => {
        release = resolve
      }),
  )
  const opening = f.runtime.start(initial)
  expect(f.opened).toHaveLength(0)
  release({ revision: 'ready', servers: [route] })
  const a = await opening
  expect(f.opened[0]!.options).toMatchObject({ managedPluginMcp: [route] })
  await a.close()
})
it('close cancels and joins an in-flight managed reopen before releasing the source', async () => {
  const f = fixture(),
    a = await f.runtime.start(initial)
  let started!: () => void
  const starting = new Promise<void>((resolve) => {
    started = resolve
  })
  let settled = false
  vi.mocked(f.raw.resume).mockImplementationOnce(async (_ref, options) => {
    started()
    await new Promise<void>((_resolve, reject) =>
      options.signal!.addEventListener(
        'abort',
        () => {
          settled = true
          reject(new Error('fictional cancelled'))
        },
        { once: true },
      ),
    )
    throw new Error('unreachable')
  })
  f.change({ revision: 'new', servers: [] })
  const sending = a.send('fictional words')
  const refusal = expect(sending).rejects.toThrow()
  await starting
  await a.close()
  await refusal
  expect(settled).toBe(true)
  expect(f.source.close).toHaveBeenCalledOnce()
  expect(f.opened[0]!.close).toHaveBeenCalledExactlyOnceWith()
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
})

it.each(['ready', 'Stop'] as const)(
  'keeps a managed reopen active past one minute until %s',
  async (end) => {
    vi.useFakeTimers()
    const f = fixture()
    const handle = await f.runtime.start(initial)
    const ordinaryResume = vi.mocked(f.raw.resume).getMockImplementation()!
    const { promise: held, resolve: finish } = deferred<void>()
    vi.mocked(f.raw.resume).mockImplementationOnce(async (ref, options) => {
      await held
      return ordinaryResume(ref, options)
    })
    f.change({ revision: 'new', servers: [] })
    const sending = handle.send('fictional words')
    void sending.catch(() => {})
    try {
      await vi.advanceTimersByTimeAsync(65_000)
      expect(vi.mocked(f.raw.resume).mock.lastCall?.[1].signal?.aborted).toBe(false)
      if (end === 'Stop') await handle.interrupt()
      finish()
      if (end === 'Stop') {
        await expect(sending).rejects.toBeInstanceOf(StoppedBeforeSend)
        expect(f.opened.every((one) => one.send.mock.calls.length === 0)).toBe(true)
      } else {
        await sending
        expect(f.opened[1]!.send).toHaveBeenCalledExactlyOnceWith('fictional words')
      }
      expect(f.opened[0]!.close).toHaveBeenCalledOnce()
      expect(f.opened[1]!.close).not.toHaveBeenCalled()
    } finally {
      finish()
      await handle.close()
    }
  },
)

it.each([true, false])(
  'recovers a confirmed stale attachment with identical metadata (public refresh %s)',
  async (refresh) => {
    const f = fixture(refresh),
      a = await f.runtime.start(initial)
    const before = f.opened[0]!,
      saved = a.ref
    const health = vi.fn(async () => [route.name])
    Object.assign(before.handle, { managedPluginHealth: health })
    await a.send('fictional next tool call')
    expect(health).toHaveBeenCalledWith([route])
    if (refresh) {
      expect(before.handle.refreshManagedPlugins).toHaveBeenCalledWith([route], [route.name])
      expect(f.raw.resume).not.toHaveBeenCalled()
      expect(before.send).toHaveBeenCalledOnce()
    } else {
      expect(f.raw.resume).toHaveBeenCalledWith(
        saved,
        expect.objectContaining({ managedPluginMcp: [route] }),
      )
      expect(before.send).not.toHaveBeenCalled()
      expect(before.close).toHaveBeenCalledOnce()
      expect(f.opened[1]!.send).toHaveBeenCalledWith('fictional next tool call')
    }
    expect(a.ref).toEqual(saved)
    await a.close()
  },
)
it.each(['ready', 'unknown', 'error', 'timeout'])(
  'does not rotate unchanged attachments on %s health',
  async (health) => {
    vi.useFakeTimers()
    const f = fixture(true),
      a = await f.runtime.start(initial)
    Object.assign(f.opened[0]!.handle, {
      managedPluginHealth: vi.fn(() => {
        if (health === 'error') return Promise.reject(new Error('fictional-private-marker'))
        if (health === 'timeout') return new Promise(() => {})
        return Promise.resolve(health === 'ready' ? [] : undefined)
      }),
    })
    for (let i = 0; i < 2; i++) {
      const sent = a.send('fictional ordinary turn')
      await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS)
      await sent
    }
    expect(f.raw.resume).not.toHaveBeenCalled()
    expect(f.opened[0]!.handle.refreshManagedPlugins).not.toHaveBeenCalled()
    expect(f.opened[0]!.send).toHaveBeenCalledTimes(2)
    await a.close()
  },
)
it('cancellation during a public health read cannot send or refresh after a late stale reply', async () => {
  const f = fixture(true),
    a = await f.runtime.start(initial)
  const health = holdTheHealthRead(f.opened[0]!.handle)
  const sent = a.send('fictional cancelled turn')
  const outcome = sent.then(
    () => undefined,
    (error: unknown) => error,
  )
  await Promise.race([health.started, outcome])
  expect(typeof health.release).toBe('function')
  await a.interrupt()
  health.release!([route.name])
  expect(await outcome).toBeInstanceOf(StoppedBeforeSend)
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(f.opened[0]!.handle.refreshManagedPlugins).not.toHaveBeenCalled()
  await a.close()
})
it('does not inspect or refresh a managed connection during an active turn', async () => {
  const f = fixture(true),
    a = await f.runtime.start(initial)
  const health = vi.fn(async () => 'stale')
  Object.assign(f.opened[0]!.handle, { managedPluginHealth: health })
  vi.spyOn(f.opened[0]!.handle, 'status').mockReturnValue('working')
  await a.send('fictional active delivery')
  expect(health).not.toHaveBeenCalled()
  expect(f.opened[0]!.handle.refreshManagedPlugins).not.toHaveBeenCalled()
  expect(f.raw.resume).not.toHaveBeenCalled()
  await a.close()
})
it('stale health cannot bypass an unknown retired process exit', async () => {
  const f = fixture(false, () => undefined),
    a = await f.runtime.start(initial)
  Object.assign(f.opened[0]!.handle, { managedPluginHealth: async () => [route.name] })
  await a.send('fictional recovered turn')
  expect(f.opened).toHaveLength(2)
  Object.assign(f.opened[1]!.handle, { managedPluginHealth: async () => [route.name] })
  await a.send('fictional following turn')
  expect(f.raw.resume).toHaveBeenCalledOnce()
  expect(f.opened[1]!.send).toHaveBeenCalledTimes(2)
  await a.close()
})

it('a turn that becomes active during health discovery cannot be refreshed or replayed', async () => {
  const f = fixture(true),
    a = await f.runtime.start(initial)
  const health = holdTheHealthRead(f.opened[0]!.handle)
  const sent = a.send('fictional pending turn')
  const outcome = sent.then(
    () => undefined,
    (error: unknown) => error,
  )
  await Promise.race([health.started, outcome])
  expect(typeof health.release).toBe('function')
  vi.spyOn(f.opened[0]!.handle, 'status').mockReturnValue('working')
  health.release!([route.name])
  expect(await outcome).toBeInstanceOf(TurnInProgress)
  expect(f.opened[0]!.handle.refreshManagedPlugins).not.toHaveBeenCalled()
  expect(f.opened[0]!.send).not.toHaveBeenCalled()
  expect(f.raw.resume).not.toHaveBeenCalled()
  await a.close()
})

it('a plugin still starting or unknown keeps its attached route; only a committed off or a complete legacy set removes it', async () => {
  const fern = { ...route, pluginId: 'fern' }
  const f = fixture(true)
  f.change({ revision: 'one', servers: [fern] })
  const a = await f.runtime.start(initial)
  const refresh = f.opened[0]!.handle.refreshManagedPlugins!
  f.change({
    revision: 'two',
    servers: [],
    plugins: { pending: ['fern'], none: [], unknown: false },
  })
  await a.send('fictional words')
  expect(refresh).not.toHaveBeenCalled()
  f.change({ revision: 'three', servers: [], plugins: { pending: [], none: [], unknown: true } })
  await a.send('fictional words')
  expect(refresh).not.toHaveBeenCalled()
  f.change({
    revision: 'four',
    servers: [],
    plugins: { pending: [], none: ['fern'], unknown: false },
  })
  await a.send('fictional words')
  expect(refresh).toHaveBeenCalledWith([])
  await a.close()

  const g = fixture(true)
  g.change({ revision: 'one', servers: [fern] })
  const b = await g.runtime.start(initial)
  g.change({ revision: 'two', servers: [] })
  await b.send('fictional words')
  expect(g.opened[0]!.handle.refreshManagedPlugins).toHaveBeenCalledWith([])
  await b.close()
})

it('a plugin served again under a new route replaces the one kept while it was starting', async () => {
  const fern = { ...route, pluginId: 'fern' }
  const fresh = { ...fern, capability: 'b'.repeat(64) }
  const f = fixture(true)
  f.change({ revision: 'one', servers: [fern] })
  const a = await f.runtime.start(initial)
  f.change({
    revision: 'two',
    servers: [],
    plugins: { pending: ['fern'], none: [], unknown: false },
  })
  await a.send('fictional words')
  f.change({
    revision: 'three',
    servers: [fresh],
    plugins: { pending: [], none: [], unknown: false },
  })
  await a.send('fictional words')
  expect(f.opened[0]!.handle.refreshManagedPlugins).toHaveBeenCalledWith([fresh])
  await a.close()
})
it('a turn may wait only on what the latest read served, even when its routes could not be applied', async () => {
  const fern = { ...route, pluginId: 'fern' }
  const aster = { ...route, name: 'plugin-aster', capability: 'c'.repeat(64), pluginId: 'aster' }
  const f = fixture()
  f.change({ revision: 'one', servers: [fern], plugins: { pending: [], none: [], unknown: false } })
  const a = await f.runtime.start(initial)
  const awaited = vi.fn()
  Object.assign(f.opened[0]!.handle, { awaitManagedPlugins: awaited })
  // A setting still being applied keeps the routes from being applied at this turn.
  const applying = deferred<void>()
  vi.mocked(f.opened[0]!.handle.setModel).mockReturnValueOnce(applying.promise)
  const setting = a.setModel('fictional-next')
  f.change({
    revision: 'two',
    servers: [aster],
    plugins: { pending: ['fern'], none: [], unknown: false },
  })
  await a.send('fictional words')
  expect(f.raw.resume).not.toHaveBeenCalled()
  expect(f.opened[0]!.send).toHaveBeenCalledWith('fictional words')
  expect(awaited).toHaveBeenLastCalledWith([aster])
  applying.resolve()
  await setting
  await a.close()
})
it('a read that fails says nothing new about what a turn may wait on', async () => {
  const fern = { ...route, pluginId: 'fern' }
  const f = fixture()
  f.change({ revision: 'one', servers: [fern], plugins: { pending: [], none: [], unknown: false } })
  const a = await f.runtime.start(initial)
  const awaited = vi.fn()
  Object.assign(f.opened[0]!.handle, { awaitManagedPlugins: awaited })
  await a.send('first fictional turn')
  expect(awaited).toHaveBeenCalledTimes(1)
  vi.mocked(f.source.read).mockRejectedValueOnce(new Error('fictional read failure'))
  await a.send('second fictional turn')
  expect(f.opened[0]!.send).toHaveBeenCalledWith('second fictional turn')
  expect(awaited).toHaveBeenCalledTimes(1)
  await a.close()
})
it('a plugin a named reply leaves out, without saying it is off, keeps its attached route', async () => {
  const fern = { ...route, pluginId: 'fern' }
  const f = fixture(true)
  f.change({ revision: 'one', servers: [fern], plugins: { pending: [], none: [], unknown: false } })
  const a = await f.runtime.start(initial)
  f.change({ revision: 'two', servers: [], plugins: { pending: [], none: [], unknown: false } })
  await a.send('fictional words')
  expect(f.opened[0]!.handle.refreshManagedPlugins).not.toHaveBeenCalled()
  expect(f.raw.resume).not.toHaveBeenCalled()
  f.change({
    revision: 'three',
    servers: [],
    plugins: { pending: [], none: ['fern'], unknown: false },
  })
  await a.send('fictional words again')
  expect(f.opened[0]!.handle.refreshManagedPlugins).toHaveBeenCalledWith([])
  await a.close()
})
it('a route from a reply that named no plugin stays while a named reply cannot speak for it', async () => {
  const f = fixture(true)
  f.change({ revision: 'one', servers: [route] })
  const a = await f.runtime.start(initial)
  const refresh = f.opened[0]!.handle.refreshManagedPlugins!
  const awaited = vi.fn()
  Object.assign(f.opened[0]!.handle, { awaitManagedPlugins: awaited })
  f.change({ revision: 'two', servers: [], plugins: { pending: [], none: [], unknown: true } })
  await a.send('fictional words while unknown')
  f.change({
    revision: 'three',
    servers: [],
    plugins: { pending: ['fern'], none: ['aster'], unknown: false },
  })
  await a.send('fictional words while starting')
  expect(refresh).not.toHaveBeenCalled()
  expect(f.raw.resume).not.toHaveBeenCalled()
  expect(awaited).toHaveBeenLastCalledWith([])
  // The same address, now served under its plugin: nothing to change, and it is awaited again.
  const fern = { ...route, pluginId: 'fern' }
  f.change({ revision: 'four', servers: [fern], plugins: { pending: [], none: [], unknown: true } })
  await a.send('fictional words once named')
  expect(refresh).not.toHaveBeenCalled()
  expect(f.raw.resume).not.toHaveBeenCalled()
  expect(awaited).toHaveBeenLastCalledWith([fern])
  // Named now, it goes as any named route does: when its plugin is off.
  f.change({
    revision: 'five',
    servers: [],
    plugins: { pending: [], none: ['fern'], unknown: false },
  })
  await a.send('fictional words once off')
  expect(refresh).toHaveBeenCalledWith([])
  expect(f.opened[0]!.send).toHaveBeenCalledTimes(4)
  await a.close()
})
it('a route kept while its scope could not be read is not awaited, and is awaited again once served', async () => {
  const fern = { ...route, pluginId: 'fern' }
  const f = fixture()
  f.change({ revision: 'one', servers: [fern], plugins: { pending: [], none: [], unknown: false } })
  const a = await f.runtime.start(initial)
  const awaited = vi.fn()
  Object.assign(f.opened[0]!.handle, { awaitManagedPlugins: awaited })
  f.change({ revision: 'two', servers: [], plugins: { pending: [], none: [], unknown: true } })
  await a.send('fictional words while unknown')
  expect(awaited).toHaveBeenLastCalledWith([])
  f.change({
    revision: 'three',
    servers: [fern],
    plugins: { pending: [], none: [], unknown: false },
  })
  await a.send('fictional words once served')
  expect(awaited).toHaveBeenLastCalledWith([fern])
  expect(f.raw.resume).not.toHaveBeenCalled()
  await a.close()
})

it.each([undefined, false] as const)(
  'does not recreate a missing unused session without an explicit runtime capability (%s)',
  async (capability) => {
    const f = fixture(false, () => Promise.resolve())
    Object.defineProperty(f.raw, 'canRecreateMissingUnusedSession', { value: capability })
    const handle = await f.runtime.start(initial)
    vi.mocked(f.raw.resume).mockRejectedValue(
      new ResumeError(handle.ref!, 'missing', { noSuchSession: true }),
    )
    f.change({ revision: 'next', servers: [] })
    try {
      await expect(handle.send('original request')).rejects.toBeInstanceOf(StoppedBeforeSend)
      expect(f.raw.start).toHaveBeenCalledTimes(1)
      expect(f.opened[0]!.send).not.toHaveBeenCalled()
    } finally {
      await handle.close()
    }
  },
)

const asked = { type: 'permission_request', id: 'one', action: 'fictional' } as RuntimeEvent
const resolved = { type: 'request_resolved', id: 'one' } as RuntimeEvent
/** A conversation whose plugin's words never come, with a question and its end behind it. */
async function askedWithoutWords() {
  const f = fixture()
  f.source.wantsTo = vi.fn(() => new Promise<string>(() => {}))
  const handle = await f.runtime.start(initial)
  const got: RuntimeEvent[] = []
  const heard = (async () => {
    for await (const event of handle.events()) got.push(event)
  })()
  const provider = f.opened[0]!
  provider.queue.push(asked)
  provider.queue.push(resolved)
  await vi.advanceTimersByTimeAsync(1)
  expect(got).toEqual([])
  return { ...f, handle, provider, got, heard }
}

it('a question waits for its plugin’s words only so long, then goes on as it came, in its order', async () => {
  vi.useFakeTimers()
  const { handle, got, source } = await askedWithoutWords()
  await vi.advanceTimersByTimeAsync(PLUGIN_ATTACHMENT_WAIT_MS - 2)
  expect(got).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(got).toEqual([asked, resolved])
  expect(source.wantsTo).toHaveBeenCalledExactlyOnceWith(asked, [route])
  await handle.close()
})

it('questions wait one after the other, and nothing passes them', async () => {
  const f = fixture()
  const words = [deferred<string>(), deferred<string>()]
  const second = { ...asked, id: 'two' } as RuntimeEvent
  f.source.wantsTo = vi.fn(({ id }) => words[id === 'one' ? 0 : 1]!.promise)
  const handle = await f.runtime.start(initial)
  for (const event of [asked, second, resolved]) f.opened[0]!.queue.push(event)
  const events = handle.events()[Symbol.asyncIterator]()
  words[0]!.resolve('open a page')
  expect((await events.next()).value).toEqual({ ...asked, wantsTo: 'open a page' })
  words[1]!.resolve('close a page')
  expect((await events.next()).value).toEqual({ ...second, wantsTo: 'close a page' })
  expect((await events.next()).value).toEqual(resolved)
  await handle.close()
})

const ending = { type: 'turn', state: 'interrupted' } as unknown as RuntimeEvent
it('a Stop ends the wait at once, and the end of the turn follows', async () => {
  vi.useFakeTimers()
  const { handle, provider, got } = await askedWithoutWords()
  vi.mocked(provider.handle.interrupt).mockImplementation(async () => provider.queue.push(ending))
  await handle.interrupt()
  await vi.advanceTimersByTimeAsync(0)
  expect(got).toEqual([asked, resolved, ending])
  await handle.close()
})

it.each(['closed', 'ended by its provider'])(
  'a conversation %s during the wait keeps the question and its own end',
  async (how) => {
    vi.useFakeTimers()
    const { handle, provider, got, heard } = await askedWithoutWords()
    provider.close.mockImplementation(async () => {
      provider.queue.push(ending)
      provider.queue.close()
    })
    if (how === 'closed') await handle.close()
    else await provider.handle.close()
    await heard
    expect(got).toEqual([asked, resolved, ending])
    await handle.close()
  },
)

it('a provider replaced during the wait loses nothing it said', async () => {
  vi.useFakeTimers()
  const { handle, got, change, opened } = await askedWithoutWords()
  change({ revision: 'next', servers: [{ ...route, capability: 'b'.repeat(64) }] })
  await handle.send('the next message')
  await vi.advanceTimersByTimeAsync(0)
  expect(opened).toHaveLength(2)
  expect(got.slice(0, 2)).toEqual([asked, resolved])
  await handle.close()
})
