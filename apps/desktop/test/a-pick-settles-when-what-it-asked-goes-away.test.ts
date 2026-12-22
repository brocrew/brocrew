import { FakeRuntime } from '@brobot2/runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { addProviderConnection, removeProviderConnection } from '../src/main/connections/records'
import { RuntimeHost } from './helpers/test-host'
import { aFernCodexWorld, closeAfterEach } from './helpers/a-fern-codex-world'
import type { AServiceWorld } from './helpers/a-service-world'
import { withADoor } from './helpers/a-door'

/**
 * The window holds a conversation's sends until its pick is answered. A stopped program or a removed
 * connection does not end a list read already out, so the pick is still waiting after either; what
 * these show is that it is answered once the read itself ends.
 */

let world: AServiceWorld
let host: RuntimeHost | undefined
/** Ends a read a failed test left out, so closing the host does not wait on it. */
let endTheRead = (): void => {}
closeAfterEach(() => ({ host: host!, world }))
afterEach(() => endTheRead())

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
  const held = new Promise<void>((done) => (answer = done))
  endTheRead = answer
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
      // Naming the effort too leaves the list unread until the pick.
      reasoningEffort: 'low',
    },
    world.window,
  )
  await vi.waitFor(() => expect(handles).toHaveLength(1))
  expect(listed).not.toHaveBeenCalled()
  const pick = host.setSessionSetting(
    sessionId,
    { kind: 'model', model: 'fictional-large' },
    world.window,
  )
  await vi.waitFor(() => expect(listed).toHaveBeenCalled())
  return { added, pick, handles, answer: () => answer() }
}

const stillWaiting = async (pick: Promise<unknown>) => {
  let answered = false
  void pick.then(
    () => (answered = true),
    () => (answered = true),
  )
  await new Promise((done) => setTimeout(done, 200))
  return !answered
}

it('is answered once its list read ends, though the program stopped meanwhile', async () => {
  const { pick, handles, answer } = await aPickOnItsWay(false)
  const outcome = outcomeOf(pick)
  handles[0]!.simulateError('the fictional program stopped', true)
  expect(await stillWaiting(pick)).toBe(true)
  answer()
  expect(await outcome).not.toBe('still waiting')
})

it('is answered once its list read ends, though its connection was removed meanwhile', async () => {
  const { added, pick, answer } = await aPickOnItsWay(true)
  const outcome = outcomeOf(pick)
  await removeProviderConnection(
    world.db,
    { remove: async () => true },
    { provider: 'codex', connectionId: added!.id },
  )
  expect(await stillWaiting(pick)).toBe(true)
  answer()
  expect(await outcome).not.toBe('still waiting')
})
