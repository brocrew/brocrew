import { expect, it, vi } from 'vitest'
import { codexAuthHealth } from '@brobot2/runtime/codex'
import { codexApiKey, codexSignInAsRead } from '../src/main/connections/codex/api-key'
import { createCodexModule } from '../src/main/providers/codex'

const built = vi.hoisted(() => [] as unknown[][])
vi.mock('@brobot2/runtime/codex', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/codex')>()),
  createSpawnTransportFactory: (command: string) => command,
  CodexRuntime: class {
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
    ['codex:fern', 'fictional-fern-key'],
    ['codex:moss', 'fictional-moss-key'],
  ])
  const start = await codexApiKey().prepare({
    folder: '/fictional/homes/willow/codex',
    secret: () => keys.get('codex:moss') ?? null,
  })
  const module = createCodexModule({
    runtime: { command: () => '/fictional/codex', signIn: codexSignInAsRead },
  })
  keys.set('codex:fern', 'fictional-fern-key-changed')
  const runtime = module.runtimeFor({
    connectionId: 'codex:moss',
    revision: 0,
    folder: '/fictional/homes/willow/codex',
    start,
  })
  await expect(
    runtime.start({ cwd: '/fictional/work', providerHome: '/fictional/homes/willow/codex' }),
  ).rejects.toThrow('fictional: the program is not started')

  expect(built.at(-1)).toEqual([
    '/fictional/codex',
    codexAuthHealth,
    'fictional-moss-key',
    codexSignInAsRead,
  ])
})

it('a key connection with no key to read refuses the launch', async () => {
  await expect(
    codexApiKey().prepare({ folder: '/fictional/homes/willow/codex', secret: () => null }),
  ).rejects.toThrow('The selected API key is unavailable')
})
