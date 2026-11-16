import { expect, it, vi } from 'vitest'
import { createRecoveryCalls } from '../src/main/recovery/window-calls'
import type { RecoveryHistory } from '../src/main/database/evidence'
import { RECOVERY_CHANNELS, type StartupVerdict } from '../src/shared/recovery'
import { createFakeRecoveryService } from './recovery/lib/fake-recovery-service'

const historyOnly: StartupVerdict = {
  kind: 'history-only',
  database: '/owned/history.sqlite',
  gate: {
    format: 'brobot-history-only',
    version: 1,
    restoreId: '6a3e3c1d-55c8-4e36-9c40-0e9b7a0d7b21',
    checkpointId: '0b5f0a3e-1c1a-4d55-9a54-6f3a8e1f2c11',
    checkpointCreatedAt: '2026-10-05T09:00:00.000Z',
    installed: [],
    preserved: 'recovery/preserved/copy',
    preservedFiles: [],
  },
}

function harness(close: () => Promise<void>) {
  const service = createFakeRecoveryService({ inspect: historyOnly, returnToNewer: historyOnly })
  const quit = vi.fn()
  const openReader = vi.fn((): RecoveryHistory => {
    let closed = false
    const read = <T>(value: T): Promise<T> =>
      closed ? Promise.reject(new Error('the history reader is closed')) : Promise.resolve(value)
    return {
      conversations: () => read([]),
      transcript: () => read([]),
      workingFolder: () => read(null),
      close: () => {
        closed = true
        return close()
      },
    }
  })
  const calls = createRecoveryCalls({
    service,
    verdict: historyOnly,
    openReader,
    zone: () => null,
    sendVerdict: () => undefined,
    sendProgress: () => undefined,
    quit,
    relaunch: () => undefined,
  })
  return { calls, service, quit, openReader }
}

it('joins a page-release close again before quit acknowledges or exits', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const close = vi.fn(() => held)
  const { calls, quit } = harness(close)
  await calls.answer(RECOVERY_CHANNELS.conversations, [])
  const released = calls.close()
  const quitting = calls.answer(RECOVERY_CHANNELS.quit, [])
  try {
    await Promise.resolve()
    expect(quit).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  } finally {
    release()
  }
  await Promise.all([released, quitting])
  expect(quit).toHaveBeenCalledTimes(1)
})

it('waits for history close before return-to-newer changes any files', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const { calls, service } = harness(() => held)
  await calls.answer(RECOVERY_CHANNELS.conversations, [])
  const returning = calls.answer(RECOVERY_CHANNELS.return, [])
  try {
    await Promise.resolve()
    expect(calls.current()).toEqual({ kind: 'working', what: 'return' })
    expect(service.calls).toEqual([])
  } finally {
    release()
  }
  await returning
  expect(service.calls).toEqual([{ call: 'returnToNewer' }])
})

it('retains a page-release close failure for quit and does not report a successful exit', async () => {
  const close = vi.fn(async () => {
    throw new Error('history close failed')
  })
  const { calls, quit, openReader } = harness(close)
  await calls.answer(RECOVERY_CHANNELS.conversations, [])
  await expect(calls.close()).rejects.toThrow('history close failed')
  await expect(calls.answer(RECOVERY_CHANNELS.conversations, [])).rejects.toThrow(
    'the history reader is closed',
  )
  await expect(calls.answer(RECOVERY_CHANNELS.quit, [])).rejects.toThrow('history close failed')
  expect(openReader).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
  expect(quit).not.toHaveBeenCalled()
})

it('clears the running flag after close failure without starting restore work', async () => {
  const close = vi.fn(async () => {
    throw new Error('history close failed')
  })
  const { calls, service, quit, openReader } = harness(close)
  await calls.answer(RECOVERY_CHANNELS.conversations, [])
  await expect(calls.answer(RECOVERY_CHANNELS.return, [])).rejects.toThrow('history close failed')
  await expect(calls.answer(RECOVERY_CHANNELS.return, [])).rejects.toThrow('history close failed')
  expect(calls.current()).toEqual(historyOnly)
  await expect(calls.answer(RECOVERY_CHANNELS.conversations, [])).rejects.toThrow(
    'the history reader is closed',
  )
  await expect(calls.answer(RECOVERY_CHANNELS.transcript, ['conversation'])).rejects.toThrow(
    'the history reader is closed',
  )
  await expect(calls.answer(RECOVERY_CHANNELS.quit, [])).rejects.toThrow('history close failed')
  expect(openReader).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
  expect(quit).not.toHaveBeenCalled()
  expect(service.calls).toEqual([])
})

it('keeps the closing reader until acknowledgement and only then permits a replacement', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const close = vi.fn(() => held)
  const { calls, openReader } = harness(close)
  await calls.answer(RECOVERY_CHANNELS.conversations, [])
  const closing = calls.close()
  try {
    await expect(calls.answer(RECOVERY_CHANNELS.conversations, [])).rejects.toThrow(
      'the history reader is closed',
    )
    expect(openReader).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  } finally {
    release()
  }
  await closing
  expect(await calls.answer(RECOVERY_CHANNELS.conversations, [])).toEqual([])
  expect(openReader).toHaveBeenCalledTimes(2)
  await calls.close()
})
