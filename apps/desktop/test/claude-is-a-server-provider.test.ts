import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { query, type Settings } from '@anthropic-ai/claude-agent-sdk'
import { expect, it, onTestFinished, vi } from 'vitest'
import { runAgentHost } from '../src/server/command'

vi.mock('../src/server/command', async (original) => ({
  ...(await original<typeof import('../src/server/command')>()),
  runAgentHost: vi.fn(async () => {}),
}))

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...(await original<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: vi.fn(() => {
    throw new Error('far enough')
  }),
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
  const runtime = providers.claude!.runtime!()
  expect(runtime.provider).toBe('claude')

  // The documents looked up for its agents are beside this program; Claude reads those unasked,
  // and nothing else there: not `files`, where attachments and plugins' files are.
  await expect(runtime.start({ cwd: folder, providerHome: join(folder, 'home') })).rejects.toThrow()
  const launched = vi.mocked(query).mock.calls[0]![0].options!
  const allowed = (launched.settings as Settings).permissions?.allow ?? []
  const beside = basename(dirname(process.argv[1]!))
  expect(allowed).not.toHaveLength(0)
  for (const rule of allowed) expect(rule).toMatch(/^Read\(\/\/.*\/documents\/\*\*\)$/)
  expect(allowed[0]).toContain(`/${beside}/documents/`)
  expect(launched.additionalDirectories).toBeUndefined()
})
