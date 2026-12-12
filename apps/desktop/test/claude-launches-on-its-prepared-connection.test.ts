import { expect, it, vi } from 'vitest'
import type { ClaudeStart } from '@brobot2/runtime/claude'
import { claudeApiKey } from '../src/main/connections/claude/api-key'
import { claudeSubscription } from '../src/main/connections/claude/subscription'
import { createClaudeModule } from '../src/main/providers/claude'

const built = vi.hoisted(() => [] as unknown[][])
vi.mock('@brobot2/runtime/claude', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/claude')>()),
  ClaudeRuntime: class {
    constructor(...args: unknown[]) {
      built.push(args)
    }
    start(): never {
      throw new Error('fictional: the program is not started')
    }
  },
}))

it('the agent host starts the program on the prepared key, and another connection’s key never reaches it', async () => {
  const keys = new Map([
    ['claude:fern', 'fictional-fern-key'],
    ['claude:moss', 'fictional-moss-key'],
  ])
  const kind = claudeApiKey({ login: async () => 'fictional-login' })
  const start = await kind.prepare({
    folder: '/fictional/homes/willow/claude',
    secret: () => keys.get('claude:moss') ?? null,
  })
  const why = vi.spyOn(start, 'whyNoLogin')
  const module = createClaudeModule({
    runtime: { program: () => '/fictional/claude', managedRoot: '/fictional/homes' },
  })
  const runtime = module.runtimeFor({
    connectionId: 'claude:moss',
    revision: 0,
    folder: '/fictional/homes/willow/claude',
    start,
  })
  keys.set('claude:fern', 'fictional-fern-key-changed')
  await expect(
    runtime.start({ cwd: '/fictional/work', providerHome: '/fictional/homes/willow/claude' }),
  ).rejects.toThrow('fictional: the program is not started')

  const args = built.at(-1)!
  const keyOf = args[5] as NonNullable<ClaudeStart['apiKeyProvider']>
  expect(await keyOf()).toBe('fictional-moss-key')
  // On a key, the launch reads no login.
  expect(await (args[2] as ClaudeStart['launchTokenProvider'])()).toBeNull()
  expect(args[3]).toBeTypeOf('function')
  // With a key, nothing works out why there is no login.
  expect(why).not.toHaveBeenCalled()
  expect(args.slice(8)).toEqual(['/fictional/claude', '/fictional/homes', undefined])
})

it('a launch on the login reads it once, and the agent host starts on that read', async () => {
  const login = vi.fn(async () => 'fictional-login')
  const start = await claudeSubscription({ login }).prepare({
    folder: '/fictional/homes/willow/claude',
    secret: () => null,
  })
  expect(await start.launchTokenProvider()).toBe('fictional-login')
  const why = vi.spyOn(start, 'whyNoLogin')
  const runtime = createClaudeModule({
    runtime: { program: () => '/fictional/claude' },
  }).runtimeFor({
    connectionId: 'claude:fern',
    revision: 0,
    folder: '/fictional/homes/willow/claude',
    start,
  })
  await expect(
    runtime.start({ cwd: '/fictional/work', providerHome: '/fictional/homes/willow/claude' }),
  ).rejects.toThrow('fictional: the program is not started')

  const args = built.at(-1)!
  expect(await (args[5] as NonNullable<ClaudeStart['apiKeyProvider']>)()).toBeNull()
  expect(await (args[2] as ClaudeStart['launchTokenProvider'])()).toBe('fictional-login')
  expect(login).toHaveBeenCalledTimes(1)
  expect(why).not.toHaveBeenCalled()
})

it('a launch with neither a key nor a login carries why there is none', async () => {
  const start = await claudeSubscription({ login: async () => null }).prepare({
    folder: '/fictional/homes/willow/claude',
    secret: () => null,
  })
  const runtime = createClaudeModule({
    runtime: { program: () => '/fictional/claude' },
  }).runtimeFor({
    connectionId: 'claude:fern',
    revision: 0,
    folder: '/fictional/homes/willow/claude',
    start,
  })
  await expect(
    runtime.start({ cwd: '/fictional/work', providerHome: '/fictional/homes/willow/claude' }),
  ).rejects.toThrow('fictional: the program is not started')

  const args = built.at(-1)!
  expect((args[7] as ClaudeStart['whyNoLogin'])()).toBe(start.whyNoLogin())
})
