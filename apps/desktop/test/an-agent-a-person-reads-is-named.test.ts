import { fixtureProviderConfig, RecordingSink, syntheticProviderHome } from './lib/host-fixture'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { ProviderDouble, anOpenGate } from './lib/provider-double'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const NAMED = 'Hedda'

describe('an agent a person reads is named', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-707-r41-', { now: () => tick() })
  let userData: string
  let store: SessionStore
  let host: RuntimeHost
  let counter: number
  let clock: number
  let window: RecordingSink
  const START = Date.UTC(2030, 0, 1)
  const tick = (): number => clock++

  beforeEach(() => {
    ;({ dir: userData, store } = scratch)
    // ⛔ **Past `0013`'s own wall clock**: its policy row is stamped with the real time.
    clock = START
    counter = 0
    const handles: FakeSessionHandle[] = []
    const issued = new FakeProviderSessions()
    const gate = anOpenGate()
    host = scratch.host({
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued, gate),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      readProviderConfig: fixtureProviderConfig,
    })
    window = new RecordingSink('webContents:1')
  })

  describe('`not-its-provider` — the identity a person was choosing for', () => {
    const refusedFor = async (displayName: string | null): Promise<string> => {
      expect(
        store.createAgentIdentity(
          { slug: 'builder', displayName: null, provider: 'codex' },
          { by: 'a-person' },
        ),
      ).not.toBeNull()
      expect(store.setAgentDisplayName('builder', displayName)).toBe(true)
      const out = (await executeRuntimeCommand(host, window, {
        kind: 'setAgentModelAndEffort',
        profileId: 'builder',
        provider: 'claude',
        model: 'narrow',
        effort: null,
      })) as { ok: boolean; rail?: string; reason?: string }
      expect(out).toMatchObject({ ok: false, rail: 'not-its-provider' })
      return String(out.reason)
    }

    it('an identity a person named is refused by its NAME', async () => {
      const said = await refusedFor(NAMED)
      expect(said).toContain(`Choose a Codex model: ${NAMED} runs on Codex,`)
      expect(said).not.toContain('builder')
    })
  })
})
