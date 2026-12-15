import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import {
  readProfileExecution,
  writeProfileExecution,
  type KeptProfileExecution,
} from '../src/main/profile-execution-file'
import { RecordingSink, fixtureProviderConfig } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * A launch's model and effort become the connection's last pick only when a person launched it and
 * named the model: a new conversation from the window, or a new service with its connection and
 * model. An agent's launch, and a new agent that is not a service, leave the last pick alone.
 */

const ROWS: ModelChoice[] = ['default', 'fern-large'].map((id) => ({
  id,
  label: id,
  efforts: ['low', 'high'].map((level) => ({ id: level, label: level })),
  ...(id === 'default' ? { isDefault: true as const, defaultEffort: 'low' } : {}),
}))

class ListedCatalogue extends FakeRuntime {
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    return this.provider === 'claude' ? ROWS : []
  }
}

const aMacrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('what a launch keeps as the last pick', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-launch-pick-')
  const aPerson = new RecordingSink('webContents:1')
  const anAgent = new RecordingSink('mcp:fixture', false)
  let root: string
  let host: RuntimeHost

  beforeEach(() => {
    root = scratch.folder('brobot2-launch-pick-root-')
    host = scratch.host({
      createRuntime: (provider: Provider) => new ListedCatalogue(provider),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = join(scratch.dir, 'provider-homes', profileId ?? 'brobot', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      listProfiles: () => ['brobot'],
      readProviderConfig: fixtureProviderConfig,
      // A service is kept in the profile execution record, which this host owns.
      profileExecution: {
        read: () => readProfileExecution(scratch.db),
        write: (kept: KeptProfileExecution) => writeProfileExecution(scratch.db, kept),
        owned: true,
      },
    })
  })

  const asked = (sink: RecordingSink, body: { kind: string } & Record<string, unknown>) =>
    executeRuntimeCommand(host, sink, body as Parameters<typeof executeRuntimeCommand>[2])

  const theLastPick = async () => {
    for (let turn = 0; turn < 30; turn++) await aMacrotask()
    return scratch.store.lastPicked('claude', 'claude:sign-in')
  }

  const aNewConversation = {
    kind: 'createSession',
    provider: 'claude',
    profileId: 'brobot',
    approvalMode: 'ask',
    connectionId: 'claude:sign-in',
    model: 'fern-large',
    reasoningEffort: 'high',
  }

  it('keeps the pair a person launched a conversation on', async () => {
    await asked(aPerson, { ...aNewConversation, cwd: root })
    expect(await theLastPick()).toEqual({ model: 'fern-large', effort: 'high' })
  })

  it('leaves the last pick alone when an agent launched the conversation', async () => {
    await asked(anAgent, { ...aNewConversation, cwd: root })
    expect(await theLastPick()).toBeNull()
  })

  it('keeps the pair a person started a service on', async () => {
    await asked(aPerson, {
      kind: 'createAgent',
      slug: 'helper',
      displayName: null,
      provider: 'claude',
      asAService: true,
      connectionId: 'claude:sign-in',
      model: 'fern-large',
      effort: 'high',
    })
    expect(await theLastPick()).toEqual({ model: 'fern-large', effort: 'high' })
  })

  it('leaves the last pick alone for a new agent that is not a service', async () => {
    await asked(aPerson, {
      kind: 'createAgent',
      slug: 'helper',
      displayName: null,
      provider: 'claude',
      connectionId: 'claude:sign-in',
      model: 'fern-large',
      effort: 'high',
    })
    expect(await theLastPick()).toBeNull()
  })
})
