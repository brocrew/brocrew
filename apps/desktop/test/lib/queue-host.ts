import { join } from 'node:path'
import { type AgentRuntime } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { neutralHostDeps } from './host-fixture'
import { NULL_SESSION_STORE } from './null-session-store'

const bound = <T extends object>(target: T, prop: string | symbol): unknown => {
  const value = Reflect.get(target, prop) as unknown
  return typeof value === 'function' ? value.bind(target) : value
}

/** A `FakeRuntime` whose session handles answer a prop through `override` when it returns one. */
export function fakeWithHandles(
  override: (handle: Awaited<ReturnType<AgentRuntime['start']>>, prop: string | symbol) => unknown,
  sessions?: FakeProviderSessions,
): (provider: Provider) => AgentRuntime {
  return (provider) =>
    new Proxy(new FakeRuntime(provider, sessions === undefined ? {} : { sessions }), {
      get(target, prop) {
        if (prop !== 'start') return bound(target, prop)
        return async (opts: Parameters<AgentRuntime['start']>[0]) => {
          const handle = await target.start(opts)
          return new Proxy(handle, { get: (h, p) => override(h, p) ?? bound(h, p) })
        }
      },
    }) as AgentRuntime
}

/** A host with no recording, its provider homes and scratch folders under `userData`. */
export function aQueueHost(
  userData: string,
  newSessionId: () => string,
  createRuntime: (provider: Provider) => AgentRuntime = (provider) => new FakeRuntime(provider),
): RuntimeHost {
  return new RuntimeHost({
    store: NULL_SESSION_STORE,
    ...neutralHostDeps(() => userData),
    createRuntime,
    prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
    providerHomePath: (provider) => join(userData, 'provider-homes', provider),
    resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
    newSessionId,
    readProviderConfig: (provider, home) => ({
      home,
      homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
      model: 'm',
      authNote: null,
      files: [],
    }),
  })
}
