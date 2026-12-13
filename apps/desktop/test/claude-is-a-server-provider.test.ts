import { expect, it, vi } from 'vitest'
import { runAgentHost } from '../src/server/command'

vi.mock('../src/server/command', async (original) => ({
  ...(await original<typeof import('../src/server/command')>()),
  runAgentHost: vi.fn(async () => {}),
}))

it('offers Claude readiness, model listing and a runtime next to Codex', async () => {
  await import('../src/server/main')
  const providers = vi.mocked(runAgentHost).mock.calls[0]![1].providers
  expect(Object.keys(providers).sort()).toEqual(['claude', 'codex'])
  expect(providers.claude).toMatchObject({
    readiness: expect.any(Function),
    models: expect.any(Function),
    runtime: expect.any(Function),
  })
  expect(providers.claude!.runtime!().provider).toBe('claude')
})
