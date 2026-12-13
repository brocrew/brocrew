import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime } from '@brobot2/runtime/remote'
import { systemDeps } from '../src/server/command'
import { serverLinkOver } from '../src/main/remote-server/link'
import { askServer } from '../src/main/remote-server/ask'

vi.mock('../src/main/remote-server/ask', async (original) => ({
  ...(await original<typeof import('../src/main/remote-server/ask')>()),
  askServer: vi.fn(),
}))

afterEach(() => vi.clearAllMocks())

const models = [{ id: 'server-model', label: 'Server model' }]

it('lists with the server provider without preparing a profile sign-in', async () => {
  const ownModels = vi.fn(async () => models)
  const profileRuntime = vi.fn(() => {
    throw new Error('Profile sign-in preparation must not run for the model list')
  })
  const deps = systemDeps({
    codex: {
      readiness: async () => ({ state: 'ready', reason: 'Ready' }),
      models: ownModels,
      runtime: profileRuntime,
    },
  })
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  deps.turns!.bind(host)
  try {
    const runtime = createRemoteRuntime('codex', app)
    expect(await runtime.listModels({ providerHome: '/unread-app-profile' })).toEqual(models)
    expect(ownModels).toHaveBeenCalledExactlyOnceWith()
    expect(profileRuntime).not.toHaveBeenCalled()
  } finally {
    app.close()
    host.close()
  }
})

it('uses that host operation from the server connection model entry', async () => {
  vi.mocked(askServer).mockResolvedValue(models)
  const target = { host: 'fictional-server', connection: 'connection', provider: 'codex' }
  const controller = new AbortController()
  expect(await serverLinkOver('/unused-program').models(target, controller.signal)).toEqual(models)
  expect(askServer).toHaveBeenCalledWith(
    target.host,
    target.connection,
    'turn.models',
    { key: expect.any(String), provider: 'codex' },
    {},
    controller.signal,
  )
})
