import { afterEach, beforeEach } from 'vitest'
import { type RuntimeEvent } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { SessionStore } from '../../src/main/db/session-store'
import { sinkOwnerId } from '../../src/main/runtime/window-caller'
import { RuntimeHost } from '../helpers/test-host'
import { scratchStore } from '../helpers/scratch-host'
import {
  RecordingSink,
  fixtureLaunches,
  neutralHostDeps,
  syntheticProviderHome,
} from './host-fixture'
import { resourcesRoot } from '../../src/main/resources/resources'
import { ProviderDouble, anOpenGate } from './provider-double'

/**
 * A host over a scratch store, with a provider double and a recording window, made fresh for each
 * test of the suite that calls this. `emit` pushes an event into the first handle the provider
 * issued; session ids run from `sess_1` across the suite.
 */
export function hostReceivingProviderEvents(prefix: string) {
  const handles: FakeSessionHandle[] = []
  let counter = 0
  let scratch!: ReturnType<typeof scratchStore>
  let host!: RuntimeHost
  let window!: RecordingSink

  beforeEach(() => {
    scratch = scratchStore(prefix)
    window = new RecordingSink(sinkOwnerId({ id: 1 }))
    const issued = new FakeProviderSessions()
    const userData = scratch.folder
    host = new RuntimeHost({
      store: scratch.store,
      ...neutralHostDeps(() => userData),
      resourcesRoot: () => resourcesRoot(userData),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, issued, anOpenGate()),
      prepareProviderHome: syntheticProviderHome(() => userData),
      ...fixtureLaunches(() => userData),
      newSessionId: () => `sess_${String(++counter)}`,
    })
  })

  afterEach(async () => {
    await host.closeAll()
    scratch.close()
    handles.length = 0
  })

  /** ⚑ The provider says it, and the host's pump has run before anyone looks. */
  const emit = async (event: RuntimeEvent): Promise<void> => {
    ;(handles[0] as unknown as { push(event: RuntimeEvent): void }).push(event)
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  }

  return {
    emit,
    get userData(): string {
      return scratch.folder
    },
    get store(): SessionStore {
      return scratch.store
    },
    get host(): RuntimeHost {
      return host
    },
    get window(): RecordingSink {
      return window
    },
  }
}
