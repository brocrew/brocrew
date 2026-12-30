import { PassThrough, Transform } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, vi } from 'vitest'
import { withAgentLaunch } from '../../src/main/agent-launch'
import { addServerConnection } from '../../src/main/connections/records'
import type { PluginInstructionSource } from '../../src/main/plugins/instructions'
import type { RuntimeHostDeps } from '../../src/main/runtime/host-dependencies'
import { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { SavedMethodsReading } from '../../src/main/saved-methods'
import { aDoor, aSignInRecord } from '../helpers/a-door'
import { aServiceWorld } from '../helpers/a-service-world'
import { deferredRelease } from '../helpers/test-timing'
import { fixtureHostPaths, fixtureProviderConfig, RecordingSink } from './host-fixture'

const cwd = '/fictional-work'
const providerHome = '/fictional-provider-home'

/** A plugin route as this Mac's plugin host serves one to an agent. */
export const A_ROUTE = {
  name: 'plugin-chrome',
  url: 'http://127.0.0.1:4100/mcp',
  capability: 'a'.repeat(64),
  pluginId: 'chrome',
}

export function fixture(
  how: 'drop' | 'quit' | 'approval' | 'normal',
  routes: readonly (typeof A_ROUTE)[] = [],
  plugins?: PluginInstructionSource,
  provider: 'codex' | 'claude' = 'codex',
  /** What the server reads of its own saved methods once a program there has started. */
  savedMethodsThere: () => SavedMethodsReading | undefined = () => undefined,
) {
  const world = aServiceWorld()
  const connection = addServerConnection(world.db, {
    provider,
    name: 'Build box',
    host: 'fictional-host',
  })
  const fake = new FakeRuntime(provider)
  const resume = vi.spyOn(fake, 'resume')
  const answerMayLeave = deferredRelease()
  const start = vi.spyOn(fake, 'start').mockImplementation(async (options) => {
    const handle = await FakeRuntime.prototype.start.call(fake, options)
    if (how === 'drop') handle.holdNextTurn()
    if (how === 'quit') {
      const events = handle.events()
      handle.events = async function* () {
        for await (const event of events) {
          if (event.type === 'assistant_message') await answerMayLeave.promise
          yield event
        }
      }
    }
    return handle
  })
  const serverTurns = () =>
    turnOperations({
      runtimeFor: () => fake,
      afterStart: () => ({
        config: fixtureProviderConfig(provider, providerHome),
        memoryNotes: { dir: null, names: [] },
        savedMethods: savedMethodsThere(),
      }),
    })
  const turns = serverTurns()
  let beforeReconnectReply: (() => Promise<void>) | undefined
  let beforeCloseReply: (() => Promise<void>) | undefined
  let beforeStatusReply: (() => Promise<void>) | undefined
  let nextInputDropped: (() => void) | undefined
  let losesWhatItTook = false
  const meetings: { keepsCalls?: boolean }[] = []
  let hangsAtPrepare = false
  let isFolderGone = false
  let nextWriteFails: true | string | undefined
  let cutUnnoticed = () => {}
  let goSilent = () => {}
  let serverExits = () => {}
  const bridge = (operations = turns) => {
    const toServer = new Transform({
      transform(chunk, _encoding, done) {
        if (
          nextWriteFails === true ||
          (nextWriteFails && JSON.parse(String(chunk)).args?.method === nextWriteFails)
        ) {
          nextWriteFails = undefined
          return done(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
        }
        if (losesWhatItTook && JSON.parse(String(chunk)).op === 'turn.took') return done()
        if (!nextInputDropped) return done(null, chunk)
        const request = JSON.parse(String(chunk)) as { op?: string; args?: { method?: string } }
        if (request.op !== 'turn.call' || request.args?.method !== 'send') return done(null, chunk)
        const dropped = nextInputDropped
        nextInputDropped = undefined
        dropped()
        done()
      },
    })
    const toApp = new PassThrough()
    // What the app writes reaches the server through this, so a cut can leave the server unaware.
    const fromApp = new PassThrough()
    fromApp.pipe(toServer)
    toServer.on('error', (error) => fromApp.destroy(error))
    const client = new RemoteLink(toApp, fromApp)
    const server = new RemoteLink(toServer, toApp)
    goSilent = () => void fromApp.unpipe(toServer)
    serverExits = () => void toApp.end()
    cutUnnoticed = () => {
      fromApp.unpipe(toServer)
      client.close()
    }
    const handle = server.handle.bind(server)
    vi.spyOn(server, 'handle').mockImplementation((operation, run) => {
      if (!['turn.reconnect', 'turn.call', 'turn.status'].includes(operation))
        return handle(operation, run)
      return handle(operation, async (args, link) => {
        const result = await run(args, link)
        if (operation === 'turn.reconnect') meetings.push(args as (typeof meetings)[number])
        if (operation === 'turn.reconnect') await beforeReconnectReply?.()
        else if (operation === 'turn.status') await beforeStatusReply?.()
        else if ((args as { method?: string }).method === 'close') await beforeCloseReply?.()
        return result
      })
    })
    operations.bind(server)
    return client
  }
  let client = bridge()
  let launches = 0
  const pluginsLetGo = vi.fn(async () => {})
  const door = withAgentLaunch(
    aDoor(() => world.folder, [connection, aSignInRecord('codex'), aSignInRecord('claude')]),
    { resolveCwd: () => world.folder, readProviderConfig: fixtureProviderConfig },
    {
      runtime: (_of, onStarted) => createRemoteRuntime(provider, client, { onStarted }),
      prepare: (_of, _request, signal) =>
        hangsAtPrepare
          ? new Promise((_answer, refuse) => {
              signal?.addEventListener('abort', () => refuse(signal.reason), { once: true })
            })
          : Promise.resolve(
              isFolderGone
                ? { refused: 'Fictional: not there. Pick another.', folderNotThere: true }
                : { cwd, providerHome },
            ),
      files: () => ({
        copy: async (paths) => {
          expect(paths).toEqual([])
          return []
        },
      }),
    },
  )
  const host = (
    deferStartupUntilFirstList = false,
    timing: {
      idleStopAfterMs?: number
      closeDrainTimeoutMs?: number
      startGapMs?: number
      resumeTimeouts?: Partial<Record<'codex' | 'claude', number>>
    } = {},
    ofThisComputer: Pick<
      RuntimeHostDeps,
      | 'announce'
      | 'leftOnServers'
      | 'pause'
      | 'readPromptSkills'
      | 'readSavedMethodsFor'
      | 'statesMoved'
      | 'turnsTheAppCut'
      | 'providersMoved'
    > &
      Partial<Pick<RuntimeHostDeps, 'store'>> = {},
  ) =>
    new RuntimeHost({
      ...timing,
      ...fixtureHostPaths(() => world.folder),
      store: world.store,
      ...ofThisComputer,
      door,
      deferStartupUntilFirstList,
      listProfiles: () => ['brobot'],
      ...(plugins ? { plugins } : {}),
      pluginAttachments: {
        agent: () => ({
          read: async () => ({ revision: '', servers: routes }),
          close: pluginsLetGo,
        }),
      },
      readProviderConfig: () => {
        throw new Error('A server conversation must not read config from this Mac.')
      },
      newSessionId: () => `fictional-conversation-${++launches}`,
    })
  return {
    door,
    host,
    fake,
    world,
    start,
    resume,
    client,
    turns,
    connection,
    expectOriginalTurn: (id: string) => {
      expect(start).toHaveBeenCalledOnce()
      expect(resume).not.toHaveBeenCalled()
      expect(turns.running()).toBe(1)
      expect(world.store.events(id).filter(({ event }) => event.type === 'user_turn')).toHaveLength(
        1,
      )
    },
    nextLink: (restarted = false) => {
      client.close()
      client = bridge(restarted ? serverTurns() : turns)
      return client
    },
    answerMayLeave,
    holdReconnectReply: (wait: () => Promise<void>) => {
      beforeReconnectReply = wait
    },
    holdStatusReply: (wait: () => Promise<void>) => {
      beforeStatusReply = wait
    },
    holdCloseReply: (wait: () => Promise<void>) => {
      beforeCloseReply = wait
    },
    pluginsLetGo,
    /** What the app asked for each time it met the conversation again. */
    meetings,
    /** The app's word that it took what was handed over never arrives. */
    loseWhatItTook: () => {
      losesWhatItTook = true
    },
    dropNextInput: (dropped: () => void) => {
      nextInputDropped = dropped
    },
    /** Break the pipe at the next write, or at the next call of this session method. */
    failNextWrite: (method?: string) => {
      nextWriteFails = method ?? true
    },
    /** The server stays connected and never answers a start's preparation; false: it answers again. */
    hangAtPrepare: (hangs: boolean) => {
      hangsAtPrepare = hangs
    },
    /** The folder conversations run in is removed on the server. */
    removeTheFolder: () => {
      isFolderGone = true
    },
    close: () => client.close(),
    /**
     * The app loses its link and the server never notices: its end stays open, so the program it
     * runs for the conversation keeps running, as across a network that dropped without a word.
     */
    loseTheLinkUnnoticed: () => cutUnnoticed(),
    /** The server's output ends, as when the ssh that carries it exits. */
    theServerGoesAway: () => serverExits(),
    /** Nothing the app sends arrives any more, and neither end knows it yet. */
    theLinkGoesSilent: () => goSilent(),
  }
}

/** One conversation gives another work through its tool. */
export const giveThePlants = (app: RuntimeHost, giver: string, worker: string) =>
  agentToolsFor(app, giver)
    .tools.find((one) => one.name === 'give_work')!
    .call({
      profile: 'brobot',
      to: worker,
      title: 'Plants',
      brief: 'Water the fictional plants.',
      definition_of_done: 'They are wet.',
    })

export async function create(
  app: RuntimeHost,
  sink: RecordingSink,
  connectionId: string,
  launch: { approvalMode?: 'auto'; planMode?: boolean } = { approvalMode: 'auto' },
  provider: 'codex' | 'claude' = 'codex',
): Promise<string> {
  const opened = await executeRuntimeCommand(app, sink, {
    kind: 'createSession',
    provider,
    profileId: 'brobot',
    connectionId,
    model: `fake-${provider}-a`,
    reasoningEffort: 'medium',
    ...launch,
  })
  if (
    !opened ||
    typeof opened !== 'object' ||
    !('sessionId' in opened) ||
    typeof opened.sessionId !== 'string'
  )
    throw new Error('Missing session id.')
  return opened.sessionId
}

/** Two conversations on the server, with the programs that run them there. */
export async function oneInATurnAndOneAtRest(
  made: ReturnType<typeof fixture>,
  app: RuntimeHost,
  sink: RecordingSink,
  provider: 'codex' | 'claude',
) {
  const inATurn = await create(app, sink, made.connection.id, undefined, provider)
  await executeRuntimeCommand(app, sink, {
    kind: 'send',
    sessionId: inATurn,
    text: 'Look out of the window.',
  })
  const atRest = await create(app, sink, made.connection.id, undefined, provider)
  const there = await Promise.all(made.start.mock.results.map(({ value }) => value))
  return { inATurn, atRest, there: there as FakeSessionHandle[] }
}
