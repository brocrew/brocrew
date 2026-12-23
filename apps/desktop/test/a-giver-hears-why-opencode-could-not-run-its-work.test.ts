import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { StdioRequestRefused } from '../../../packages/runtime/src/internal/stdio-transport'
import { OpencodeRuntime } from '../../../packages/runtime/src/opencode'
import { ScriptedAcp } from '../../../packages/runtime/test/helpers/scripted-opencode-acp'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { answerOn } from './helpers/call-tool'
import { RecordingSink, fixtureProviderConfig } from './lib/host-fixture'
import {
  homesPerProfileUnder,
  hostsOverAScratchDatabase,
} from './lib/hosts-over-a-scratch-database'

/**
 * An agent gives work to a conversation on OpenCode. When the turn cannot run, the giver is told
 * why, once, in the notice every provider's giver gets. The adapter is the product's own; the
 * program behind it and the model service are scripted.
 */

const CONNECTIONS: ProviderConnection[] = [
  {
    id: 'claude:sign-in',
    provider: 'claude',
    name: 'Sign-in',
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  },
  {
    id: 'opencode:rye',
    provider: 'opencode',
    name: 'Rye',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
    baseUrl: 'http://rye.example/v1',
    enabled: true,
  },
]

/** The program's words for a model its service turned down, as OpenCode 2.4.5 writes them. */
const TURNED_DOWN = 'Internal error: The model small-model does not exist.'

const refusal = new StdioRequestRefused('session/prompt', { code: -32603, message: TURNED_DOWN })

describe('work given to an OpenCode conversation', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-opencode-giver-')
  const window = new RecordingSink('webContents:1')
  let models: Server
  let program: ScriptedAcp
  let host: RuntimeHost
  let giver: string

  beforeEach(async () => {
    models = createServer((request, response) => {
      if (!request.url?.endsWith('/models')) return void response.writeHead(404).end()
      response.end(JSON.stringify({ data: [{ id: 'small-model' }] }))
    })
    await new Promise<void>((resolve) => models.listen(0, '127.0.0.1', resolve))
    const { port } = models.address() as { port: number }
    const start = { baseUrl: `http://127.0.0.1:${String(port)}/v1`, apiKey: 'fictional-key' }
    program = new ScriptedAcp()
    const root = scratch.folder('brobot2-opencode-giver-root-')
    host = scratch.host({
      records: CONNECTIONS,
      createRuntime: (provider: Provider) =>
        provider === 'opencode'
          ? new OpencodeRuntime('/opt/opencode', start, () => program)
          : new FakeRuntime(provider),
      ...homesPerProfileUnder(() => scratch.dir),
      listProfiles: () => ['planner', 'worker'],
      readProviderConfig: fixtureProviderConfig,
    })
    scratch.db
      .prepare(
        `INSERT INTO provider_connection(id, provider, name, auth_method, credential_source, base_url)
         VALUES ('opencode:rye', 'opencode', 'Rye', 'api-key', 'provider-api-key', 'http://rye.example/v1')`,
      )
      .run()
    const agent = { slug: 'worker', displayName: null, provider: 'opencode' as const }
    expect(scratch.store.createAgentIdentity(agent, { by: 'a-person' })).not.toBeNull()
    const planner = {
      provider: 'claude' as const,
      profileId: 'planner',
      cwd: root,
      approvalMode: 'auto' as const,
      connectionId: 'claude:sign-in',
    }
    giver = (await host.createSession(planner, window)).sessionId
  })

  afterEach(() => {
    vi.restoreAllMocks()
    models.close()
  })

  const give = () =>
    answerOn(agentToolsFor(host, giver), 'give_work', {
      to: 'new',
      profile: 'worker',
      conversation_title: 'Count the rye',
      title: 'Count the rye',
      brief: 'Count the rye.',
      definition_of_done: 'Counted.',
      connectionId: 'opencode:rye',
      model: 'small-model',
    })

  const theWorker = () => {
    const found = scratch.store.recorded().find((one) => one.provider === 'opencode')
    if (found === undefined) throw new Error('no OpenCode conversation was made')
    return found.sessionId
  }

  const prompts = () => program.requests.filter((one) => one.method === 'session/prompt').length

  /** Every word the giver's conversation was handed, after two looks at the worker's work. */
  const heard = async (): Promise<string[]> => {
    const lane = host as unknown as {
      workReconciler: { run(holders: Set<string>): Promise<void> }
      deliveryAndWindow: {
        afterWhatArrivedFirst<T>(id: string, then: () => Promise<T>): Promise<T>
      }
    }
    for (let look = 0; look < 2; look++) {
      await lane.workReconciler.run(new Set([theWorker()]))
      await lane.deliveryAndWindow.afterWhatArrivedFirst(giver, async () => undefined)
    }
    return scratch.store
      .events(giver)
      .flatMap(({ event }) => (event.type === 'message_queued' ? [event.text] : []))
  }

  const ended = (state: string) =>
    vi.waitFor(() =>
      expect(
        scratch.store
          .events(theWorker())
          .some(({ event }) => event.type === 'turn' && event.state === state),
      ).toBe(true),
    )

  const itRuns = () => vi.waitFor(() => expect(prompts()).toBe(1))

  it('tells the giver once why the model service turned it down', async () => {
    expect(await give()).toMatchObject({ structured: { outcome: 'ok' } })
    await itRuns()
    program.prompt!.reject(refusal)
    await ended('failed')

    expect(await heard()).toEqual([
      expect.stringMatching(/Count the rye couldn't run: .*small-model does not exist/),
    ])
  })

  it('says nothing of a turn that ends well', async () => {
    await give()
    await itRuns()
    program.prompt!.resolve({ stopReason: 'end_turn' })
    await ended('completed')
    expect(await heard()).toEqual([])
  })

  it('says nothing of a refusal when the turn was stopped', async () => {
    await give()
    await itRuns()
    await host.interrupt(theWorker(), window)
    program.prompt!.resolve({ stopReason: 'cancelled' })
    await ended('interrupted')
    expect(await heard()).toEqual([])
  })

  it('says nothing while a slow model has not answered', async () => {
    await give()
    await itRuns()
    expect(await heard()).toEqual([])
  })
})
