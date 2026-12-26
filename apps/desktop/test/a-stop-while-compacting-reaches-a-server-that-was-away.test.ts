import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { describe, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/** An agent on a server that compacts what it was told: it works, and no turn is open. */
async function compacting(provider: 'codex' | 'claude') {
  const f = fixture('normal', [], undefined, provider)
  const { store } = f.world
  const sink = new RecordingSink('webContents:1')
  let app = f.host()
  const id = await create(app, sink, f.connection.id, undefined, provider)
  await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Look up.' })
  await vi.waitFor(() => {
    expect(store.lastEndedTurn(id)).not.toBeNull()
    expect(store.theOpenTurn(id)).toBeNull()
  })
  const handle = (await f.start.mock.results[0]!.value) as FakeSessionHandle
  const newest = () => store.newestOfType?.(id, 'status')?.event
  const work = async () => {
    handle['machine'].beginTurn()
    handle['push']({ type: 'assistant_delta', text: 'Compacting.' })
  }
  await work()
  await vi.waitFor(() => expect(newest()).toMatchObject({ state: 'working' }))
  expect(store.theOpenTurn(id)).toBeNull()
  const stopped = vi.spyOn(handle, 'interrupt').mockImplementation(async () => {
    handle['machine'].completeTurn('interrupted')
  })
  const quit = async (one: RuntimeHost) => {
    await one.recordOpenForQuit()
    await one.closeAll()
  }
  return {
    id,
    work,
    newest,
    stopped,
    finish: () => handle['machine'].completeTurn('completed'),
    asks: () => store.events(id).filter(({ event }) => event.type === 'work_interrupted'),
    stop: () => executeRuntimeCommand(app, sink, { kind: 'interrupt', sessionId: id }),
    look: () =>
      executeRuntimeCommand(app, sink, { kind: 'look', sessionId: id, checkStatus: true }),
    says: () => sink.liveness.at(-1),
    async goesAway(how: 'the link is lost' | 'BroCrew is opened again') {
      f.client.close()
      await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      if (how === 'the link is lost') return
      await quit(app)
      app = f.host()
    },
    isBack: () => f.nextLink(),
    async done() {
      await quit(app)
      await handle.close()
      f.close()
      await f.world.cleanUp()
    },
  }
}

describe.each(['codex', 'claude'] as const)('Stop while %s compacts on a server', (provider) => {
  it.each(['the link is lost', 'BroCrew is opened again'] as const)(
    'is said and kept while it is away, and goes once it is back: %s',
    async (how) => {
      const one = await compacting(provider)
      try {
        await one.goesAway(how)
        await one.stop()
        await one.stop()
        expect(one.asks()).toHaveLength(1)
        expect(await one.look()).toMatchObject({
          liveness: { state: 'disconnected', stopRequested: true },
        })
        expect(one.stopped).not.toHaveBeenCalled()

        one.isBack()
        await one.look()
        await vi.waitFor(() => expect(one.stopped).toHaveBeenCalledOnce())
        // At rest, one met again is put away.
        await vi.waitFor(() => expect(one.newest()).toMatchObject({ state: 'ended' }))
        await vi.waitFor(() => expect(one.says()?.stopRequested).toBeUndefined())
      } finally {
        await one.done()
      }
    },
  )

  it.each(['is at rest', 'works on something else'] as const)(
    'stops nothing once it is back when the compaction is over and it %s',
    async (then) => {
      const one = await compacting(provider)
      try {
        await one.goesAway('the link is lost')
        await one.stop()
        one.finish()
        if (then === 'works on something else') await one.work()
        one.isBack()
        const [state, says] = then === 'is at rest' ? ['ended', 'ended'] : ['working', 'live']
        await one.look()
        await vi.waitFor(() => expect(one.newest()).toMatchObject({ state }))
        await vi.waitFor(() => expect(one.says()).toMatchObject({ state: says }))
        expect(one.says()?.stopRequested).toBeUndefined()
        expect(one.stopped).not.toHaveBeenCalled()
      } finally {
        await one.done()
      }
    },
  )
})
