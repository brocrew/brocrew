import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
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
  const folder = mkdtempSync(join(tmpdir(), 'claude-on-the-path-'))
  onTestFinished(() => {
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  })
  writeFileSync(join(folder, 'claude'), '', { mode: 0o755 })
  vi.stubEnv('PATH', folder)
  expect(providers.claude!.runtime!().provider).toBe('claude')
})
