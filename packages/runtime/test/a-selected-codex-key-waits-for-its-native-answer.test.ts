import { afterEach, expect, it, vi } from 'vitest'
import type { AuthState } from '../src/index'
import { logInWithCodexKey } from '../src/codex/runtime-parts/session-start'
import { FakeTransport } from './helpers/fake-codex-transport'

afterEach(() => vi.useRealTimers())

const aKeysAnswer = {
  answersOnAKey: (state: AuthState) => state.state === 'usable' && state.login === 'api-key',
}

for (const method of ['account/login/start', 'getAuthStatus']) {
  it(`a selected key waits for the native ${method} answer`, async () => {
    vi.useFakeTimers()
    const transport = new FakeTransport()
    transport.onRequest('account/login/start', () => ({ type: 'apiKey' }))
    transport.onRequest('getAuthStatus', () => ({ authMethod: 'apikey' }))
    transport.onRequest('account/read', () => ({ account: { type: 'apiKey' } }))
    let answer!: (value: unknown) => void
    transport.onRequest(method, () => new Promise((resolve) => (answer = resolve)))
    let state: unknown = 'waiting'
    const login = logInWithCodexKey(transport, 'fictional-selected-key', aKeysAnswer).then(
      () => {
        state = 'ready'
      },
      (error) => {
        state = error
      },
    )
    try {
      await vi.advanceTimersByTimeAsync(30_000)
      expect(state).toBe('waiting')
    } finally {
      answer(method === 'account/login/start' ? { type: 'apiKey' } : { authMethod: 'apikey' })
    }
    await login
    expect(state).toBe('ready')
    transport.close()
  })
}

it('a native key login refusal stops before asking about the account', async () => {
  const transport = new FakeTransport()
  transport.failRequest('account/login/start')
  await expect(logInWithCodexKey(transport, 'fictional-selected-key', aKeysAnswer)).rejects.toThrow(
    'transport: account/login/start failed',
  )
  expect(transport.requests.map((request) => request.method)).toEqual(['account/login/start'])
  transport.close()
})
