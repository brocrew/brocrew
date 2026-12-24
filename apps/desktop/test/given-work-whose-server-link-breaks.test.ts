import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

/**
 * Work given on a server is on its way when the link is lost: its agent may be at it already. The
 * piece stands, its giver can read how it went, and it is sent once.
 */

const BRIEF = 'Water the fictional plants.'
const DONE = { piece: 'W1.1', outcome: 'done', summary: 'They are wet.' }

afterEach(() => {
  vi.restoreAllMocks()
})

const callOn = (
  host: Parameters<typeof agentToolsFor>[0],
  who: string,
  name: ToolName,
  args: object,
) =>
  agentToolsFor(host, who)
    .tools.find((one) => one.name === name)!
    .call(args as Record<string, unknown>)

const giveTo = (to: string, profile: string, title = 'Plants') => ({
  profile,
  to,
  title,
  brief: BRIEF,
  definition_of_done: 'They are wet.',
})

/** The messages a conversation still holds or held, by how each ended. */
const endingsIn = (store: Pick<SessionStore, 'events'>, id: string) =>
  store
    .events(id)
    .flatMap(({ event }) =>
      event.type === 'message_unqueued' && event.text === BRIEF ? [event.reason] : [],
    )

const noticesIn = (store: Pick<SessionStore, 'events'>, id: string) =>
  store.events(id).flatMap(({ event }) => (event.type === 'message_queued' ? [event.text] : []))

describe.each(['codex', 'claude'] as const)(
  'given work whose server link breaks: %s',
  (provider) => {
    async function onAServer(
      how: 'it arrived' | 'it never arrived' | 'it waited its turn, then arrived',
      then: (on: {
        app: RuntimeHost
        giver: string
        worker: string
        store: SessionStore
        said: string
        briefs: () => number
        goOn: () => void
        itsTool: (name: ToolName, args: object) => Promise<unknown>
        meetAgain: () => Promise<void>
      }) => Promise<void>,
    ) {
      const f = fixture('normal', [], undefined, provider)
      const app = f.host()
      const sink = new RecordingSink('fictional-window')
      const [left, mayGoOn] = [deferredRelease(), deferredRelease()]
      try {
        const giver = await create(app, sink, f.connection.id, undefined, provider)
        const worker = await create(app, sink, f.connection.id, undefined, provider)
        const handle = await f.start.mock.results[1]!.value
        const proto = Object.getPrototypeOf(handle) as {
          send: (...args: unknown[]) => Promise<void>
        }
        const send = proto.send
        const waits = how === 'it waited its turn, then arrived'
        if (waits) {
          handle.holdNextTurn()
          await executeRuntimeCommand(app, sink, {
            kind: 'send',
            sessionId: worker,
            text: 'Look out of the window first.',
          })
        }
        const sent = vi.spyOn(proto, 'send')
        if (how === 'it never arrived') f.dropNextInput(() => left.release())
        else
          sent.mockImplementationOnce(async function (this: unknown, ...args) {
            left.release()
            await mayGoOn.promise
            return send.apply(this, args)
          })
        const giving = callOn(app, giver, 'give_work', giveTo(worker, 'brobot'))
        if (waits) {
          await giving
          handle['machine'].completeTurn('completed')
        }
        await left.promise
        if (how !== 'it never arrived') f.loseTheLinkUnnoticed()
        else f.client.close()
        const said = (await giving).text
        await then({
          app,
          giver,
          worker,
          store: f.world.store,
          said,
          briefs: () => sent.mock.calls.filter(([text]) => String(text).includes(BRIEF)).length,
          goOn: () => mayGoOn.release(),
          itsTool: (name, args) =>
            f.start.mock.calls[1]![0].agentTools!.tools.find((one) => one.name === name)!.call(
              args as Record<string, unknown>,
            ),
          meetAgain: async () => {
            f.nextLink()
            await app.checkServerStatus(worker, sink)
            await new Promise((done) => setTimeout(done, 300))
          },
        })
      } finally {
        mayGoOn.release()
        await app.recordOpenForQuit()
        await app.closeAll()
        f.close()
        await f.world.cleanUp()
      }
    }

    it('stands on both sides, says it may have arrived, and is not sent again', () =>
      onAServer(
        'it arrived',
        async ({ app, giver, worker, store, said, briefs, goOn, meetAgain }) => {
          expect(said).toContain('Task W1.1 is recorded')
          expect(said).toContain(
            'may have arrived. Look at the conversation before you give it again.',
          )
          goOn()
          await meetAgain()
          expect(briefs()).toBe(1)
          expect(endingsIn(store, worker)).toEqual(['handover'])
          expect(noticesIn(store, giver)).toContainEqual(
            expect.stringContaining('did not confirm receiving the brief for task W1.1'),
          )
          expect((await callOn(app, giver, 'list_tasks', {})).text).toContain('W1.1 · Plants')
          // Met again and idle, it was closed: the giver's question opens it, and it answers.
          await callOn(app, giver, 'message_agent', { agent: worker, text: 'Any news?' })
          expect((await callOn(app, worker, 'reply_to_parent', DONE)).text).toContain(
            'W1.1 answered',
          )
          expect(store.piecesOwnedBy(worker)[0]).toMatchObject({
            state: 'answered',
            outcome: 'done',
          })
          expect(briefs()).toBe(1)
        },
      ))

    it('takes the answer given before the server was met again', () =>
      onAServer('it arrived', async ({ worker, store, goOn, itsTool, meetAgain, briefs }) => {
        goOn()
        const replying = itsTool('reply_to_parent', DONE).catch(() => undefined)
        await meetAgain()
        await replying
        if (store.piecesOwnedBy(worker)[0]?.state !== 'answered')
          await itsTool('reply_to_parent', DONE)
        expect(store.piecesOwnedBy(worker)[0]).toMatchObject({ state: 'answered', outcome: 'done' })
        expect(briefs()).toBe(1)
      }))

    it('that waited its turn is not sent again either', () =>
      onAServer(
        'it waited its turn, then arrived',
        async ({ app, giver, worker, store, said, briefs, goOn, meetAgain }) => {
          expect(said).toContain('Task W1.1 held for')
          goOn()
          await meetAgain()
          // Its next message opens it again, and would take along whatever still waits for it.
          await callOn(app, giver, 'message_agent', { agent: worker, text: 'Any news?' })
          await new Promise((done) => setTimeout(done, 500))
          expect(briefs()).toBe(1)
          expect(endingsIn(store, worker)).toEqual(['handover'])
          expect(noticesIn(store, giver)).toContainEqual(
            expect.stringContaining('did not confirm receiving the brief for task W1.1'),
          )
        },
      ))

    it('that never arrived does not start late, and can be closed and given again', () =>
      onAServer('it never arrived', async ({ app, giver, worker, store, briefs, meetAgain }) => {
        await meetAgain()
        const asked = await callOn(app, giver, 'message_agent', {
          agent: worker,
          text: 'Any news?',
        })
        expect(asked.structured).toMatchObject({ outcome: 'ok' })
        await new Promise((done) => setTimeout(done, 300))
        expect(briefs()).toBe(0)
        expect(store.piecesOwnedBy(worker)[0]?.state).not.toBe('answered')
        expect(noticesIn(store, giver)).toContainEqual(
          expect.stringContaining('Check that conversation before giving the work again.'),
        )
        await callOn(app, giver, 'update_work', {
          piece: 'W1.1',
          close: true,
          status: 'Given again.',
        })
        const again = await callOn(
          app,
          giver,
          'give_work',
          giveTo(worker, 'brobot', 'Plants again'),
        )
        expect(again.structured).toMatchObject({ outcome: 'ok', label: 'W1.2' })
        await vi.waitFor(() => expect(briefs()).toBe(1))
      }))
  },
)
