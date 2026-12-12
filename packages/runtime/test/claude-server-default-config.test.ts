import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query, type Options } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentHost } from '../src/host'
import { collect, FakeQuery, init } from './fake-claude-query'
import type { RuntimeEvent } from '../src/runtime'

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...(await original<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: vi.fn(),
}))

const roots: string[] = []
beforeEach(() => vi.stubEnv('CLAUDE_CONFIG_DIR', undefined))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function server() {
  const root = mkdtempSync(join(tmpdir(), 'claude-server-'))
  roots.push(root)
  const profile = join(root, 'profile')
  const fake = new FakeQuery()
  const options: Options[] = []
  vi.mocked(query).mockImplementation((params) => {
    options.push(params.options)
    return fake as unknown as ReturnType<typeof query>
  })
  const runtime = agentHost({ claude: { program: () => '/server/bin/claude' } }).runtimeFor(
    'claude',
    'default',
  )
  return { root, profile, fake, options, runtime }
}

function defaultConfig(options: Options) {
  expect(options.pathToClaudeCodeExecutable).toBe('/server/bin/claude')
  expect(options.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
  expect(options.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
  expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
  expect(options.settingSources).toEqual(['user', 'project', 'local'])
  expect(options.settings).not.toHaveProperty('autoMemoryDirectory')
}

it('launches through the host with the server Claude config and relays its messages', async () => {
  const { root, profile, fake, options, runtime } = server()
  const handle = await runtime.start({ cwd: root, providerHome: profile })
  try {
    defaultConfig(options[0]!)
    const events: RuntimeEvent[] = []
    const consumed = collect(handle, events)
    fake.emit(init(options[0]!.sessionId!, root))
    await vi.waitFor(() => expect(events.some((event) => event.type === 'session')).toBe(true))
    fake.end()
    await consumed
    expect(existsSync(profile)).toBe(false)
  } finally {
    await handle.close()
  }
})

it('lists the server Claude models without making a profile config folder', async () => {
  const { profile, fake, options, runtime } = server()
  fake.models = [{ value: 'server-model', displayName: 'Server model', description: '' }]
  await expect(runtime.listModels({ providerHome: profile })).resolves.toEqual([
    { id: 'server-model', label: 'Server model' },
  ])
  defaultConfig(options[0]!)
  expect(existsSync(profile)).toBe(false)
  expect(fake.closeCount).toBe(1)
})

it('passes through the error from Claude when its login is missing', async () => {
  const { profile, fake, runtime } = server()
  fake.supportedModels = async () => {
    throw new Error('Please run /login')
  }
  await expect(runtime.listModels({ providerHome: profile })).rejects.toThrow('Please run /login')
  expect(existsSync(profile)).toBe(false)
})
