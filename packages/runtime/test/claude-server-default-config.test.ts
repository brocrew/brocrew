import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query, type Options } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentHost } from '../src/host'
import { claudeProjectDirName, claudeAgentHostProvider } from '../src/claude'
import { collect, FakeQuery, init } from './fake-claude-query'
import type { RuntimeEvent } from '../src/index'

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
    options.push(params.options!)
    return fake as unknown as ReturnType<typeof query>
  })
  const runtime = agentHost({ claude: { program: () => '/server/bin/claude' } }).runtimeFor(
    'claude',
    'default',
  )
  const provider = claudeAgentHostProvider(root, (program) =>
    agentHost({ claude: { program: () => program } }).runtimeFor('claude', 'default'),
  )
  return { root, profile, fake, options, runtime, provider }
}

function defaultConfig(options: Options, program = '/server/bin/claude', inheritedConfig?: string) {
  expect(options.pathToClaudeCodeExecutable).toBe(program)
  expect(options.env?.CLAUDE_CONFIG_DIR).toBe(inheritedConfig)
  expect(options.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
  expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
  expect(options.settingSources).toEqual([])
}

it('launches through the host with the server Claude config and relays its messages', async () => {
  const { root, profile, fake, options, runtime } = server()
  const handle = await runtime.start({
    cwd: root,
    providerHome: profile,
    systemHint: 'These are the agent instructions.',
    builtInSkills: { root: join(root, 'skills'), skills: [] },
  })
  try {
    defaultConfig(options[0]!)
    expect(options[0]!.systemPrompt).toMatchObject({ append: 'These are the agent instructions.' })
    expect(options[0]!.plugins).toEqual([{ type: 'local', path: join(root, 'skills') }])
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

it.each([
  {
    keySource: 'none',
    says: 'Failed to authenticate. OAuth token has been revoked.',
    shown: undefined,
  },
  {
    keySource: 'none',
    says: 'Not logged in · Please run /login',
    shown: {
      message: "Claude isn't signed in on this server. Settings → Providers shows how to sign in.",
      level: 'error',
      repeat: 'same-message-once',
    },
  },
  {
    keySource: 'ANTHROPIC_API_KEY',
    says: 'Invalid API key · Fix external API key',
    shown: {
      message: 'Key refused. Replace it on the server.',
      details: 'Invalid API key · Fix external API key',
      level: 'error',
      repeat: 'same-message-once',
    },
  },
  {
    keySource: 'ANTHROPIC_API_KEY',
    says: 'Fictional: your organization has been disabled.',
    shown: { message: 'Fictional: your organization has been disabled.', providersWords: true },
  },
])(
  'words a refused request by what was refused: $keySource, $says',
  async ({ keySource, says, shown }) => {
    const { root, profile, fake, options, runtime } = server()
    const handle = await runtime.start({ cwd: root, providerHome: profile })
    const events: RuntimeEvent[] = []
    const consumed = collect(handle, events)
    try {
      fake.emit({ ...init(options[0]!.sessionId!, root), apiKeySource: keySource })
      fake.emit({
        type: 'assistant',
        message: {
          role: 'assistant',
          model: '<synthetic>',
          content: [{ type: 'text', text: says }],
        },
        error: 'authentication_failed',
      })
      await consumed
      const refused = events.find((event) => event.type === 'error')
      expect(refused).toMatchObject({ message: says, cause: 'auth_stale' })
      expect(refused?.type === 'error' && refused.presentation).toEqual(shown)
    } finally {
      fake.end()
      await handle.close()
    }
  },
)

it.each([false, true])(
  'resumes in Claude effective home (inherited config: %s)',
  async (inherited) => {
    const { root, profile, fake, options, runtime } = server()
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    const config = inherited ? join(root, 'account-config') : undefined
    vi.stubEnv('CLAUDE_CONFIG_DIR', config)
    const projects = join(config ?? join(root, '.claude'), 'projects', claudeProjectDirName(root))
    mkdirSync(projects, { recursive: true })
    writeFileSync(join(projects, 'server-session.jsonl'), '{"type":"user"}\n')
    const handle = await runtime.resume(
      { provider: 'claude', sessionId: 'server-session', cwd: root, rotation: 0 },
      { providerHome: profile },
    )
    try {
      defaultConfig(options[0]!, '/server/bin/claude', config)
      expect(options[0]!.resume).toBe('server-session')
      expect(options[0]!.settings).toHaveProperty('autoMemoryDirectory')
      expect(existsSync(profile)).toBe(false)
    } finally {
      fake.end()
      await handle.close()
    }
  },
)

it('lists the server Claude models without making a profile config folder', async () => {
  const { root, profile, fake, options, provider } = server()
  fake.models = [{ value: 'server-model', displayName: 'Server model', description: '' }]
  await expect(provider.models()).resolves.toEqual([{ id: 'server-model', label: 'Server model' }])
  defaultConfig(options[0]!, 'claude')
  expect(existsSync(profile)).toBe(false)
  expect(existsSync(join(root, 'claude'))).toBe(false)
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
