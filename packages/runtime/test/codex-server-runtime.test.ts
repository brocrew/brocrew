import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentRuntime, SessionHandle } from '../src/runtime'
import { bindCodexServerRuntime } from '../src/codex/server-readiness'

const root = mkdtempSync(join(tmpdir(), 'codex-server-'))
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('uses each server sign-in in its own profile for starts, resumes and model reads', async () => {
  const call = vi.fn(async (home: string) => readFileSync(join(home, 'auth.json'), 'utf8'))
  const fake: AgentRuntime = {
    provider: 'codex',
    start: async (options) => {
      await call(options.providerHome)
      return {} as SessionHandle
    },
    resume: async (_ref, options) => {
      await call(options.providerHome)
      return {} as SessionHandle
    },
    listModels: async (options) => {
      await call(options.providerHome)
      return []
    },
  }
  const accountRoot = join(root, 'account')
  const keyRoot = join(root, 'key')
  const accountHome = join(accountRoot, 'codex-home')
  const keyHome = join(keyRoot, 'codex-home')
  mkdirSync(accountHome, { recursive: true })
  mkdirSync(keyHome, { recursive: true })
  const account = JSON.stringify({ tokens: { account_id: 'fictional-account' } })
  const key = JSON.stringify({ OPENAI_API_KEY: 'fictional-key' })
  writeFileSync(join(accountHome, 'auth.json'), account)
  writeFileSync(join(keyHome, 'auth.json'), key)
  const profileA = join(accountRoot, 'profiles', 'a')
  const profileC = join(accountRoot, 'profiles', 'c')
  const profileB = join(keyRoot, 'profiles', 'b')
  const a = bindCodexServerRuntime(fake, accountHome)
  const b = bindCodexServerRuntime(fake, keyHome)
  await Promise.all([
    a.start({ providerHome: profileA, cwd: root }),
    b.start({ providerHome: profileB, cwd: root }),
  ])
  await a.resume(
    { provider: 'codex', sessionId: 'fictional', cwd: root, rotation: 0 },
    { providerHome: profileA },
  )
  await b.listModels({ providerHome: profileB })
  await a.listModels({ providerHome: profileC })
  expect(call.mock.results.map((result) => result.value)).toHaveLength(5)
  expect((await Promise.all(call.mock.results.map((result) => result.value))).sort()).toEqual(
    [account, key, account, key, account].sort(),
  )
  expect(readlinkSync(join(profileA, 'auth.json'))).toBe(join(accountHome, 'auth.json'))
  expect(readlinkSync(join(profileC, 'auth.json'))).toBe(join(accountHome, 'auth.json'))
  expect(readlinkSync(join(profileB, 'auth.json'))).toBe(join(keyHome, 'auth.json'))
})
