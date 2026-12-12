import { expect, it, vi } from 'vitest'
import { theAppsHost } from '@brobot2/runtime/host'
import type { ClaudeStart } from '@brobot2/runtime/claude'
import { codexSignInAsRead } from '../src/main/connections/codex/api-key'
import { providerModulesIn } from './helpers/provider-modules-in'

const built = vi.hoisted(() => ({ claude: [] as unknown[][], codex: [] as unknown[][] }))
vi.mock('@brobot2/runtime/host', async (original) => {
  const host = await original<typeof import('@brobot2/runtime/host')>()
  return { ...host, theAppsHost: vi.fn(host.theAppsHost) }
})
vi.mock('@brobot2/runtime/claude', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/claude')>()),
  ClaudeRuntime: class {
    constructor(...args: unknown[]) {
      built.claude.push(args)
    }
    start(): never {
      throw new Error('fictional Claude launch')
    }
  },
}))
vi.mock('@brobot2/runtime/codex', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/codex')>()),
  createSpawnTransportFactory: (command: string) => command,
  CodexRuntime: class {
    constructor(...args: unknown[]) {
      built.codex.push(args)
    }
    start(): never {
      throw new Error('fictional Codex launch')
    }
  },
}))

it('one app host serves both providers with their own programs and prepared connections', async () => {
  const claudeProgram = vi.fn(() => '/fictional/claude')
  const codexCommand = vi.fn(() => '/fictional/codex')
  const { modules } = providerModulesIn('/fictional/homes', { claudeProgram, codexCommand })
  expect(theAppsHost).toHaveBeenCalledTimes(1)
  expect(claudeProgram).not.toHaveBeenCalled()
  expect(codexCommand).not.toHaveBeenCalled()

  const claude = modules.claude.runtimeFor({
    connectionId: 'claude:api-key',
    revision: 0,
    folder: '/fictional/homes/claude',
    start: {
      apiKeyProvider: () => 'fictional-claude-key',
      launchTokenProvider: async () => null,
      whyNoLogin: () => 'fictional missing login',
    },
  })
  const codex = modules.codex.runtimeFor({
    connectionId: 'codex:api-key',
    revision: 0,
    folder: '/fictional/homes/codex',
    start: { apiKey: 'fictional-codex-key' },
  })
  await Promise.all([
    expect(
      claude.start({ cwd: '/fictional/work', providerHome: '/fictional/homes/claude' }),
    ).rejects.toThrow('fictional Claude launch'),
    expect(
      codex.start({ cwd: '/fictional/work', providerHome: '/fictional/homes/codex' }),
    ).rejects.toThrow('fictional Codex launch'),
  ])

  expect(built.claude).toHaveLength(1)
  expect(built.codex).toHaveLength(1)
  const claudeArgs = built.claude[0]!
  expect(await (claudeArgs[5] as NonNullable<ClaudeStart['apiKeyProvider']>)()).toBe(
    'fictional-claude-key',
  )
  expect(claudeArgs[8]).toBe('/fictional/claude')
  expect(built.codex[0]![0]).toBe('/fictional/codex')
  expect(built.codex[0]![2]).toBe('fictional-codex-key')
  expect(built.codex[0]![3]).toBe(codexSignInAsRead)
  expect(theAppsHost).toHaveBeenCalledTimes(1)
})
