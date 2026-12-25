import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { EventDelivery } from '../src/main/runtime/host-split/event-delivery'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * What an agent did while the app was away is handed over when they meet again. Wherever that
 * breaks off, all of it is in the record afterwards: once, and in order.
 */

afterEach(() => {
  vi.restoreAllMocks()
})

const aTick = () => new Promise<void>((resolve) => setImmediate(resolve))
const STEPS = ['1', '2', '3', '4', '5', '6']

describe.each(['codex', 'claude'] as const)(
  'a server hands over what was missed: %s',
  (provider) => {
    async function away(
      how: 'closed' | 'closed again' | 'link lost',
      run: (on: {
        f: ReturnType<typeof fixture>
        step: (name: string) => Promise<void>
        /** Meets the server on a new link, in this run of the app or, once it was closed, the next. */
        meet: () => Promise<unknown>
        /** Stops this run of the app here: what follows is neither said nor in the record. */
        dies: () => void
        steps: () => string[]
        isThere: () => Promise<void>
      }) => Promise<void>,
    ): Promise<void> {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const f = fixture('normal', [], undefined, provider)
      let app = f.host()
      let sink = new RecordingSink('webContents:1')
      const runs = [app]
      let gone = false
      let store = f.world.store
      const left: ReturnType<typeof openDatabase>[] = []
      try {
        const id = await create(app, sink, f.connection.id, undefined, provider)
        const say = (text: string) =>
          executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text })
        if (how === 'closed again') {
          // The next start of its program is known by the same key there, and counts from 1 again.
          for (const text of ['One.', 'Two.', 'Three.', 'Four.']) {
            await say(text)
            await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).toBeNull())
          }
          await app.close(id, sink)
          await say('Five.')
        }
        const started = how === 'closed again' ? f.resume : f.start
        const handle = (await started.mock.results.at(-1)!.value) as FakeSessionHandle
        await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).toBeNull())
        const sent = vi.spyOn(handle, 'send')
        handle.holdNextTurn()
        await say('Work.')
        await vi.waitFor(() => expect(f.world.store.theOpenTurn(id)).not.toBeNull())
        if (how !== 'link lost') {
          await app.recordOpenForQuit()
          await app.closeAll()
          f.close()
          gone = true
        } else {
          f.close()
          await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
        }
        await aTick()
        const steps = () =>
          store
            .events(id)
            .flatMap(({ event }) =>
              event.type === 'tool_call' && STEPS.includes(event.id) ? [event.id] : [],
            )
        const meet = async () => {
          if (gone) await app.closeAll()
          f.nextLink()
          if (gone) {
            app = f.host(false, {}, { store })
            runs.push(app)
            sink = new RecordingSink(`webContents:${runs.length}`)
            gone = false
          }
          return app.checkServerStatus(id, sink)
        }
        await run({
          f,
          step: async (name) => {
            handle['push']({ type: 'tool_call', id: name, name: 'Bash', summary: `step ${name}` })
            await aTick()
          },
          meet,
          dies: () => {
            f.close()
            const file = join(f.world.folder, `left-${left.length}.sqlite`)
            f.world.db.exec(`VACUUM INTO '${file}'`)
            left.push(openDatabase(file))
            store = createSessionStore(left.at(-1)!)
            gone = true
          },
          steps,
          isThere: async () => {
            await vi.waitFor(async () => {
              await meet()
              expect(steps()).toEqual(STEPS)
            })
            await meet()
            expect(steps()).toEqual(STEPS)
            expect(sent).toHaveBeenCalledOnce()
          },
        })
      } finally {
        for (const one of runs) {
          await one.recordOpenForQuit().catch(() => {})
          await one.closeAll().catch(() => {})
        }
        f.close()
        for (const one of left) one.close()
        await f.world.cleanUp()
      }
    }

    it.each(['closed', 'link lost'] as const)(
      'has it all when the answer is lost on its way, twice in a row: %s',
      async (how) =>
        away(how, async ({ f, step, meet, isThere }) => {
          for (const name of ['1', '2']) await step(name)
          f.holdReconnectReply(async () => f.close())
          await meet().catch(() => {})
          for (const name of ['3', '4']) await step(name)
          await meet().catch(() => {})
          f.holdReconnectReply(async () => {})
          for (const name of ['5', '6']) await step(name)
          await isThere()
        }),
    )

    it.each([0, 1, 3, 5])(
      'has each once when the app dies with %i of them in its record',
      async (stored) =>
        away('closed', async ({ step, meet, dies, steps, isThere }) => {
          for (const name of STEPS) await step(name)
          const { deliver } = EventDelivery.prototype
          let taken = 0
          vi.spyOn(EventDelivery.prototype, 'deliver').mockImplementation(function (
            this: EventDelivery,
            session,
            event,
          ) {
            if (event.type === 'tool_call' && taken++ === stored) dies()
            deliver.call(this, session, event)
          })
          await meet()
          expect(steps()).toEqual(STEPS.slice(0, stored))
          await isThere()
        }),
    )

    it('has each once when its program was started again in its place before that', async () =>
      away('closed again', async ({ f, step, meet, isThere }) => {
        for (const name of ['1', '2', '3']) await step(name)
        f.holdReconnectReply(async () => f.close())
        await meet().catch(() => {})
        f.holdReconnectReply(async () => {})
        for (const name of ['4', '5', '6']) await step(name)
        await isThere()
      }))

    it('has each once when one of them could not be written at first', async () =>
      away('link lost', async ({ f, step, meet, steps }) => {
        for (const name of STEPS) await step(name)
        const { append } = f.world.store
        let failed = false
        const failing = vi.spyOn(f.world.store, 'append').mockImplementation((...row) => {
          if (!failed && row[2].type === 'tool_call' && row[2].id === '3') {
            failed = true
            throw new Error('Fictional: the disk is full.')
          }
          append(...row)
        })
        await meet()
        failing.mockRestore()
        expect(steps()).toEqual(['1', '2', '4', '5', '6'])
        f.close()
        await vi.waitFor(async () => {
          await meet()
          expect(steps()).toEqual(['1', '2', '4', '5', '6', '3'])
        })
      }))

    it('has each once when only the word that it took them is lost', async () =>
      away('closed', async ({ f, step, meet, dies, steps, isThere }) => {
        for (const name of STEPS) await step(name)
        f.loseWhatItTook()
        await meet()
        expect(steps()).toEqual(STEPS)
        dies()
        await isThere()
      }))
  },
)
