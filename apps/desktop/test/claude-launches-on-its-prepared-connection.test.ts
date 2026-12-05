import { expect, it, vi } from 'vitest'
import type { ClaudeStart } from '@brobot2/runtime/claude'
import { claudeApiKey } from '../src/main/connections/claude/api-key'
import { createClaudeModule } from '../src/main/providers/claude'

const built = vi.hoisted(() => [] as unknown[][])
vi.mock('@brobot2/runtime/claude', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/claude')>()),
  ClaudeRuntime: class {
    constructor(...args: unknown[]) {
      built.push(args)
    }
  },
}))

it('starts the program with the prepared start, and another connection’s key never reaches it', async () => {
  const keys = new Map([
    ['claude:fern', 'fictional-fern-key'],
    ['claude:moss', 'fictional-moss-key'],
  ])
  const kind = claudeApiKey({ login: async () => 'fictional-login' })
  const start = await kind.prepare({
    folder: '/fictional/homes/willow/claude',
    secret: () => keys.get('claude:moss') ?? null,
  })
  const module = createClaudeModule({
    runtime: { program: () => '/fictional/claude', managedRoot: '/fictional/homes' },
  })
  module.runtimeFor({
    connectionId: 'claude:moss',
    revision: 0,
    folder: '/fictional/homes/willow/claude',
    start,
  })
  keys.set('claude:fern', 'fictional-fern-key-changed')

  const args = built.at(-1)!
  const keyOf = args[5] as NonNullable<ClaudeStart['apiKeyProvider']>
  expect(await keyOf()).toBe('fictional-moss-key')
  expect(args[2]).toBe(start.launchTokenProvider)
  expect(args[3]).toBe(start.authTokenProviderAsync)
  expect(args[7]).toBe(start.whyNoLogin)
  expect(args.slice(8)).toEqual(['/fictional/claude', '/fictional/homes', undefined])
})
