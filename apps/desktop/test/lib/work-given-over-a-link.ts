import { mkdirSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { afterEach } from 'vitest'
import type { AgentRuntime, StartOptions } from '@brobot2/runtime'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { failureTypesOnThisMachine } from '../../../../packages/runtime/src/host'
import { createRemoteRuntime } from '../../../../packages/runtime/src/remote/runtime'
import { turnOperations } from '../../../../packages/runtime/src/remote/server'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { answerOn } from '../helpers/call-tool'
import type { TestHostDeps } from '../helpers/test-host'
import { RecordingSink, fixtureProviderConfig } from './host-fixture'
import { homesPerProfileUnder, hostsOverAScratchDatabase } from './hosts-over-a-scratch-database'

/**
 * One agent gives work to another whose provider is a real adapter over a scripted program, reached
 * over a link as the app reaches it: on its own machine, or on a server.
 */

export const OVER_A_LINK = ['behind the app’s own host', 'behind a server’s host'] as const

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const signIn = (provider: Provider): ProviderConnection => ({
  id: `${provider}:sign-in`,
  provider,
  name: 'subscription',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  enabled: true,
})

/** The giver's own stand-in conversation, kept so a test can hold its turn. */
class GiverRuntime extends FakeRuntime {
  static latest: FakeSessionHandle
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    return (GiverRuntime.latest = await super.start(options))
  }
}

export function workGivenOverALink(worker: 'claude' | 'codex') {
  const scratch = hostsOverAScratchDatabase('brobot2-refused-work-', { idsAcrossHosts: true })
  const window = new RecordingSink('webContents:1')
  const giverProvider = worker === 'claude' ? 'codex' : 'claude'
  const links: RemoteLink[] = []
  afterEach(() => {
    for (const link of links.splice(0)) link.close()
  })

  const eventsOf = (conversation: string) =>
    scratch.store.events(conversation).map(({ event }) => event)

  return {
    scratch,
    window,
    eventsOf,

    /** `adapter` behind a host at `place`, one of {@link OVER_A_LINK}. */
    reachedOverALink(place: (typeof OVER_A_LINK)[number], adapter: AgentRuntime): AgentRuntime {
      const onTheAppsMachine = place === OVER_A_LINK[0]
      const toHost = new PassThrough()
      const toApp = new PassThrough()
      const app = new RemoteLink(toApp, toHost)
      const its = new RemoteLink(toHost, toApp)
      links.push(app, its)
      turnOperations({ runtimeFor: () => adapter, onTheAppsMachine }).bind(its)
      return createRemoteRuntime(worker, app, {
        onTheAppsMachine,
        failureTypes: failureTypesOnThisMachine,
      })
    },

    /** An app whose worker runs on `runtime`, and whose giver's provider is a stand-in. */
    hostOver(runtime: () => AgentRuntime, idleStopAfterMs?: number): RuntimeHost {
      const homes = homesPerProfileUnder(() => scratch.dir)
      return scratch.host({
        records: [signIn('claude'), signIn('codex')],
        createRuntime: (one: Provider) => (one === worker ? runtime() : new GiverRuntime(one)),
        ...homes,
        prepareProviderHome: (one: Provider, profile: string) => {
          const home = homes.providerHomePath(one, profile) as string
          mkdirSync(home, { recursive: true })
          return home
        },
        listProfiles: () => ['planner', 'worker'],
        readProviderConfig: fixtureProviderConfig,
        ...(idleStopAfterMs !== undefined && { idleStopAfterMs }),
      } as Partial<TestHostDeps>)
    },

    async giverOn(host: RuntimeHost): Promise<string> {
      scratch.store.createAgentIdentity(
        { slug: 'worker', displayName: null, provider: worker },
        { by: 'a-person' },
      )
      const { sessionId } = await host.createSession(
        {
          provider: giverProvider,
          profileId: 'planner',
          cwd: scratch.folder('brobot2-refused-work-root-'),
          approvalMode: 'auto',
          connectionId: `${giverProvider}:sign-in`,
          model: giverProvider === 'claude' ? 'sonnet' : 'gpt-5',
          reasoningEffort: 'medium',
        },
        window,
      )
      return sessionId
    },

    /** The giver takes a turn that does not end. */
    async keepTheGiverBusy(host: RuntimeHost, giver: string): Promise<void> {
      GiverRuntime.latest.holdNextTurn()
      await host.send(giver, 'something else', window)
    },

    give: (host: RuntimeHost, giver: string, what: string, more: Record<string, unknown> = {}) =>
      answerOn(agentToolsFor(host, giver), 'give_work', {
        to: 'W1.1',
        profile: 'worker',
        title: `Count the ${what}`,
        brief: `Count the ${what}.`,
        definition_of_done: 'Counted.',
        ...more,
      }),

    theWorker: (): string =>
      scratch.store.recorded().find((one) => one.provider === worker)!.sessionId,

    /** Every notice a giver was sent, in order. */
    toldTo: (giver: string): string[] =>
      eventsOf(giver).flatMap((event) => (event.type === 'message_queued' ? [event.text] : [])),

    /** The first line of every turn's words, in order. */
    turnsOf: (conversation: string): string[] =>
      eventsOf(conversation).flatMap((event) =>
        event.type === 'user_turn' ? [event.text.split('\n')[0]!] : [],
      ),

    waitingIn: (conversation: string): string[] =>
      scratch.store.messagesWaitingIn(conversation).map((one) => one.text),
  }
}
