import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { addProviderConnection } from '../src/main/connections/records'
import { agentHostBridge } from '../src/main/remote-server/session-link'
import { RuntimeHost } from './helpers/test-host'
import { aFernCodexWorld, closeAfterEach } from './helpers/a-fern-codex-world'
import type { AServiceWorld } from './helpers/a-service-world'
import { withADoor } from './helpers/a-door'

/**
 * The window holds a conversation's sends until its pick is answered, so these ordinary failures
 * have to answer it: a server that goes away, a program that stops, a removed connection.
 */

vi.mock('../src/main/remote-server/ssh', () => ({
  spawnSsh: () => {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const server = new RemoteLink(stdin, stdout)
    server.handle('session.call', () => new Promise(() => {}))
    return Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr: new PassThrough(),
      kill: () => {
        server.close()
        return true
      },
    })
  },
}))

let world: AServiceWorld
let host: RuntimeHost | undefined
closeAfterEach(() => ({ host: host!, world }))
afterEach(() => vi.useRealTimers())

const outcomeOf = (pick: Promise<unknown>) =>
  Promise.race([
    pick.then(
      () => 'answered',
      () => 'refused',
    ),
    new Promise<string>((done) => setTimeout(() => done('still waiting'), 5_000)),
  ])

/** A running conversation whose next pick waits on a model list the test answers. */
async function aPickOnItsWay(connectionOfItsOwn: boolean) {
  const codex = aFernCodexWorld(true)
  world = codex.world
  let answer = (): void => {}
  let fail = (_why: Error): void => {}
  const held = new Promise<void>((done, refuse) => {
    answer = done
    fail = refuse
  })
  const added = connectionOfItsOwn
    ? addProviderConnection(world.db, { provider: 'codex', name: 'Fictional bakery' })
    : undefined
  const handles: { simulateError(message: string, fatal: boolean): void }[] = []
  const listed = vi.fn()
  class Slow extends FakeRuntime {
    override async start(...args: Parameters<FakeRuntime['start']>) {
      const handle = await super.start(...args)
      handles.push(handle)
      return handle
    }
    override async listModels(...args: Parameters<FakeRuntime['listModels']>) {
      listed()
      await held
      return super.listModels(...args)
    }
  }
  host = new RuntimeHost(
    withADoor({
      ...codex.deps,
      prepareProviderLaunch: async (provider, profile) => ({
        home: codex.homeOf(provider, profile),
        runtime: new Slow(provider, { sessions: codex.native }),
      }),
      newSessionId: () => 'fictional-pick-on-its-way',
    }),
  )
  const { sessionId } = await host.createSession(
    {
      provider: 'codex',
      profileId: 'fern',
      ...(added && { connectionId: added.id }),
      model: 'fictional-small',
    },
    world.window,
  )
  const pick = host.setSessionSetting(
    sessionId,
    { kind: 'model', model: 'fictional-large' },
    world.window,
  )
  await vi.waitFor(() => expect(listed).toHaveBeenCalled())
  return { added, pick, handles, answer: () => answer(), fail: (why: Error) => fail(why) }
}

it('is answered when the provider program stops and its list read fails', async () => {
  const { pick, handles, fail } = await aPickOnItsWay(false)
  const outcome = outcomeOf(pick)
  handles[0]!.simulateError('the fictional program stopped', true)
  fail(new Error('the fictional program stopped'))
  expect(await outcome).not.toBe('still waiting')
})

it('is answered when its connection is removed while it waits', async () => {
  const { added, pick, answer } = await aPickOnItsWay(true)
  const outcome = outcomeOf(pick)
  world.db.prepare('UPDATE provider_connection SET enabled = 0 WHERE id = ?').run(added!.id)
  answer()
  expect(await outcome).not.toBe('still waiting')
})

it('is refused when the link to its server is lost, though the server never answers', async () => {
  const bridge = agentHostBridge({ connection: 'fictional-lost', host: 'fictional-host' })
  const asked = bridge.ask('session.call', { key: 'session' })
  const outcome = outcomeOf(asked)
  bridge.close()
  expect(await outcome).toBe('refused')
})
