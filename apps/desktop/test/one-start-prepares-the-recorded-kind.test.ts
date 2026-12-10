import { expect, it, vi } from 'vitest'
import { connectionLaunch } from '../src/main/connections/prepare'
import { opencodeApiKey, opencodeLocal } from '../src/main/connections/opencode/model-endpoint'
import type { ProviderConnection } from '@brobot2/shared'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'
import type { OpencodeStart } from '@brobot2/runtime/opencode'

const record = (id: string, keyed = true): ProviderConnection => ({
  id,
  provider: 'opencode',
  name: id,
  authMethod: keyed ? 'api-key' : 'none',
  credentialSource: keyed ? 'provider-api-key' : 'none',
  baseUrl: `http://${id}.example/v1`,
  enabled: true,
})

function fixture() {
  const keys = new Map([
    ['fern', 'fictional-fern'],
    ['moss', 'fictional-moss'],
  ])
  const folder = vi.fn(async () => '/fictional/willow/opencode')
  const secret = vi.fn(async (id: string) => keys.get(id) ?? null)
  const runtimeFor = vi.fn((_prepared: PreparedConnection<OpencodeStart>) =>
    ({ provider: 'opencode' }) as never,
  )
  const launch = connectionLaunch({
    homeOf: () => '/fictional/willow/opencode',
    folder,
    secret,
    kinds: [opencodeLocal, opencodeApiKey],
    runtimeFor,
  })
  return { launch, folder, secret, runtimeFor }
}

it('prepares only the recorded endpoint and its key, passing the connection revision to the runtime', async () => {
  const f = fixture()
  await f.launch('willow', record('fern'), 7)
  await f.launch('willow', record('moss'), 11)
  expect(f.secret.mock.calls).toEqual([['fern'], ['moss']])
  expect(f.runtimeFor.mock.calls.map(([prepared]) => prepared)).toEqual([
    {
      connectionId: 'fern',
      revision: 7,
      folder: '/fictional/willow/opencode',
      start: { baseUrl: 'http://fern.example/v1', apiKey: 'fictional-fern' },
    },
    {
      connectionId: 'moss',
      revision: 11,
      folder: '/fictional/willow/opencode',
      start: { baseUrl: 'http://moss.example/v1', apiKey: 'fictional-moss' },
    },
  ])
})

it('creates no folder and no runtime for an unavailable key', async () => {
  const f = fixture()
  await expect(f.launch('willow', record('missing'))).rejects.toThrow()
  expect(f.folder).not.toHaveBeenCalled()
  expect(f.runtimeFor).not.toHaveBeenCalled()
})

it('starts a no-key endpoint without reading any saved key', async () => {
  const f = fixture()
  await f.launch('willow', record('local', false))
  expect(f.secret).not.toHaveBeenCalled()
  expect(f.runtimeFor).toHaveBeenCalledWith({
    connectionId: 'local',
    revision: 0,
    folder: '/fictional/willow/opencode',
    start: { baseUrl: 'http://local.example/v1' },
  })
})
