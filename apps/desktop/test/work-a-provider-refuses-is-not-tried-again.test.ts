import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentRuntime } from '@brobot2/runtime'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import { FakeQuery } from '../../../packages/runtime/test/fake-claude-query'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { ToolName } from '../src/main/runtime/tool-families/catalog'
import { answerOn } from './helpers/call-tool'
import { OVER_A_LINK, pause, workGivenOverALink } from './lib/work-given-over-a-link'

/**
 * Work given to a busy conversation waits for its turn to end. When Claude then refuses to switch to
 * the model it names, it is tried once, stays held and its giver is told why, once. The adapter is
 * the product's own over a scripted program.
 */

const NOT_FOUND = "Model 'birch' not found"
/** Long enough for hundreds of rounds of a loop, and for the idle stop below several times. */
const A_WHILE = 400
const IDLE_STOP_MS = 40

const {
  eventsOf,
  give,
  giverOn,
  hostOver,
  reachedOverALink,
  scratch,
  theWorker,
  toldTo,
  turnsOf,
  waitingIn,
  window,
} = workGivenOverALink('claude')

/**
 * Over the app's link the end of the refused turn is usually read before the refusal; called
 * directly, the refusal comes first. In the app both happen.
 */
const PLACES = [...OVER_A_LINK, 'answering directly'] as const
const reached = (place: (typeof PLACES)[number], adapter: AgentRuntime): AgentRuntime =>
  place === 'answering directly' ? adapter : reachedOverALink(place, adapter)

describe.each(PLACES)(
  'a Claude conversation %s, refused the model its next work names',
  (place) => {
    let host: RuntimeHost
    let giver: string
    let query: FakeQuery
    let child: EventEmitter
    let handed: number
    /** Everything the program was handed, as it received it. */
    let received: string[]
    let launchedOn: string[]
    let asked: number
    let askedFor: (string | undefined)[]
    /** What the program answers a model change, or null when it takes it. */
    let refusal: string | null
    /** Whether the program ends each turn by itself. */
    let isAnswering: boolean

    const runtime = () =>
      new ClaudeRuntime(
        (params) => {
          const mine = new FakeQuery()
          // A list of models is read by a program of its own, on no model.
          if (params.options.model !== undefined) launchedOn.push(params.options.model)
          const putAway = mine.return.bind(mine)
          params.options.spawnClaudeCodeProcess?.({
            command: 'claude',
            args: [],
            env: {},
            signal: new AbortController().signal,
          })
          const program = child
          // The program exits once its query is put away.
          mine.return = async () => {
            const answer = await putAway()
            program.emit('exit', 0, null)
            return answer
          }
          mine.cli.listen(
            (async function* () {
              for await (const message of params.prompt) {
                query = mine
                handed += 1
                received.push(JSON.stringify(message.message.content))
                if (isAnswering) setTimeout(endTheTurn, 3)
                yield message
              }
            })(),
          )
          mine.setModel = async (model) => {
            asked += 1
            askedFor.push(model)
            await pause(1)
            if (refusal !== null) throw new Error(refusal)
          }
          mine.emit({
            type: 'system',
            subtype: 'init',
            session_id: params.options.resume ?? params.options.sessionId,
            cwd: params.options.cwd,
          })
          return mine
        },
        async () => true,
        undefined,
        undefined,
        () => {
          child = Object.assign(new EventEmitter(), {
            pid: 4242,
            stderr: Object.assign(new EventEmitter(), { setEncoding: () => {} }),
          })
          return child as never
        },
        undefined,
        process.platform,
        undefined,
        '/fictional/claude',
      )

    const endTheTurn = () => query.emit({ type: 'result', subtype: 'success' })

    /** The worker is on its first task, on sonnet at medium. */
    const busyWithRye = async (idleStopAfterMs?: number) => {
      host = hostOver(() => reached(place, runtime()), idleStopAfterMs)
      giver = await giverOn(host)
      const named = { connectionId: 'claude:sign-in', model: 'sonnet', effort: 'medium' }
      await give(host, giver, 'rye', { to: 'new', conversation_title: 'Count', ...named })
      await vi.waitFor(() => expect(handed).toBe(1))
    }

    /** The worker is busy with the rye, holds the oats, and its turn then ends. */
    const refusedOats = async (said: string, idleStopAfterMs?: number, isRyeOpen = false) => {
      await busyWithRye(idleStopAfterMs)
      // Its own first task is settled, so only the refused one is in play.
      if (!isRyeOpen)
        await answerOn(agentToolsFor(host, giver), 'update_work', { piece: 'W1.1', close: true })
      refusal = said
      await give(host, giver, 'oats', { model: 'opus' })
      endTheTurn()
      await vi.waitFor(() => expect(asked).toBe(1))
      await vi.waitFor(() => expect(toldTo(giver)).toHaveLength(1))
    }

    beforeEach(() => {
      handed = 0
      received = []
      launchedOn = []
      asked = 0
      askedFor = []
      refusal = null
      isAnswering = false
    })

    it('asks once, keeps the work and tells its giver why, once', async () => {
      await refusedOats(NOT_FOUND, IDLE_STOP_MS)
      await pause(A_WHILE)

      expect(asked).toBe(1)
      expect(handed).toBe(1)
      expect(waitingIn(theWorker())).toContain('Count the oats.')
      const told = toldTo(giver)
      expect(told).toHaveLength(1)
      expect(told[0]).toContain(`did not confirm receiving the brief for task W1.2`)
      expect(told[0]).toContain(NOT_FOUND)
    })

    it('sends the work once a person picks another model', async () => {
      await refusedOats(NOT_FOUND)
      refusal = null
      await host.setSessionSetting(theWorker(), { kind: 'model', model: 'haiku' }, window)

      await vi.waitFor(() => expect(handed).toBe(2))
      expect(turnsOf(theWorker())).toEqual(['Count the rye.', 'Count the oats.'])
    })

    it('sends the work after a message that went straight in has worked', async () => {
      await refusedOats(NOT_FOUND)
      refusal = null
      await host.send(theWorker(), 'hello', window)
      await vi.waitFor(() => expect(handed).toBe(2))
      expect(turnsOf(theWorker())).toEqual(['Count the rye.', 'hello'])
      endTheTurn()

      await vi.waitFor(() => expect(handed).toBe(3))
      expect(turnsOf(theWorker()).at(-1)).toBe('Count the oats.')
    })

    const cancel = () => {
      const waiting = scratch.store.messagesWaitingIn(theWorker())
      const held = waiting.find((one) => one.text === 'Count the oats.')
      return host.cancelQueuedMessage(theWorker(), held!.messageId, window)
    }
    const ask = (tool: ToolName, input: Record<string, unknown>) =>
      answerOn(agentToolsFor(host, giver), tool, input)
    const message = () => ask('message_agent', { agent: theWorker(), text: 'Hello.' })
    const question = { who_answers: 'an-agent', question: 'Which oats?' }

    it.each<[string, () => Promise<unknown>, string[]]>([
      ['a message', message, ['Hello.', 'Count the oats.']],
      [
        'a question',
        () => ask('ask_question', { ...question, agent: theWorker() }),
        ['Which oats?', 'Count the oats.'],
      ],
      ['new work', () => give(host, giver, 'barley'), ['Count the barley.', 'Count the oats.']],
      [
        'its withdrawal and a message',
        () => ask('update_work', { piece: 'W1.2', close: true }).then(message),
        ['Hello.'],
      ],
      ['a person’s cancel and a message', () => cancel().then(message), ['Hello.']],
    ])('beside refused work, %s arrives once and nothing is left', async (_, act, arrives) => {
      await refusedOats(NOT_FOUND)
      const before = received.length
      refusal = null
      isAnswering = true
      await act()

      // A task's title, which the app names above its brief as “W1.2 · title”, is no copy of it.
      const words = /(?<!· )(?:Hello\.|Which oats\?|Count the barley\.|Count the oats\.)/g
      const arrived = () => received.slice(before).flatMap((one) => one.match(words) ?? [])
      await vi.waitFor(() => expect(arrived()).toHaveLength(arrives.length), 5000)
      await pause(150)
      expect(arrived()).toEqual(arrives)
      expect(waitingIn(theWorker())).toEqual([])
    })

    /** The model saved for the worker, and the one its program is asked for, a link's answer later. */
    const asksFor = (model: string) =>
      vi.waitFor(() => {
        const running = host['slots'].get(theWorker())!.session!.handle.settings.model
        expect([running.requested, scratch.store.whatItRunsOn(theWorker())?.model]).toEqual([
          model,
          model,
        ])
      })
    const withdraw = (piece: string) => ask('update_work', { piece, close: true })

    it.each<[string, () => Promise<unknown>]>([
      ['withdrawn', () => withdraw('W1.2')],
      ['cancelled by a person', cancel],
    ])('leaves no refused model behind when its work is %s', async (_, end) => {
      await refusedOats(NOT_FOUND)
      await asksFor('opus')
      await end()

      await asksFor('sonnet')
      await host.send(theWorker(), 'Hello.', window)
      await vi.waitFor(() => expect(handed).toBe(2))
      expect(asked).toBe(1)
    })

    it.each<[string, string, string[], string[]]>([
      ['the first goes first', 'haiku', ['W1.2', 'W1.3'], ['haiku', 'sonnet']],
      ['the second goes first', 'haiku', ['W1.3', 'W1.2'], ['opus', 'sonnet']],
      ['both named the same model', 'opus', ['W1.2', 'W1.3'], ['opus', 'sonnet']],
      ['both the same, the second first', 'opus', ['W1.3', 'W1.2'], ['opus', 'sonnet']],
    ])(
      'goes back to the model before two withdrawn pieces: %s',
      async (_, second, order, between) => {
        await refusedOats(NOT_FOUND)
        // Nothing is tried while a second piece, with a model of its own, joins it.
        host['slots'].get(theWorker())!.session!.holdingQueue += 1
        await give(host, giver, 'barley', { model: second })
        await asksFor(second)
        for (const [at, piece] of order.entries()) {
          await withdraw(piece)
          await asksFor(between[at]!)
        }
        expect(asked).toBe(1)
      },
    )

    it('sends waiting work on its own model once newer work is withdrawn', async () => {
      await refusedOats(NOT_FOUND)
      const session = host['slots'].get(theWorker())!.session!
      session.holdingQueue += 1
      await give(host, giver, 'barley', { model: 'haiku' })
      await asksFor('haiku')
      session.holdingQueue -= 1
      refusal = null
      await withdraw('W1.3')

      await vi.waitFor(() => expect(handed).toBe(2))
      expect(turnsOf(theWorker()).at(-1)).toBe('Count the oats.')
      expect(askedFor).toEqual(['opus', 'opus'])
    })

    it('goes back to the effort before when withdrawn work changed only that', async () => {
      await busyWithRye()
      const effort = () => scratch.store.whatItRunsOn(theWorker())?.reasoningEffort
      await give(host, giver, 'oats', { model: 'sonnet', effort: 'high' })
      await vi.waitFor(() => expect(effort()).toBe('high'))
      await withdraw('W1.2')

      await vi.waitFor(() => expect(effort()).toBe('medium'))
    })

    it.each([
      ['works', undefined],
      ['sleeps', 60],
    ])(
      'keeps the model of work it began, closed while it %s with a changed brief waiting',
      async (_, idleStop) => {
        await busyWithRye(idleStop)
        await give(host, giver, 'oats', { model: 'opus' })
        endTheTurn()
        await vi.waitFor(() => expect(handed).toBe(2))
        if (idleStop !== undefined) {
          // A reminder about its open work ends by itself too.
          isAnswering = true
          endTheTurn()
          await vi.waitFor(() => expect(host['slots'].get(theWorker())).toBeUndefined(), 5000)
        }
        await ask('update_work', { piece: 'W1.2', brief: 'Count the oats twice.' })
        expect(scratch.store.messagesWaitingIn(theWorker()).map((one) => one.rebrief)).toEqual([
          true,
        ])
        await withdraw('W1.2')

        expect(scratch.store.messagesWaitingIn(theWorker()).some((one) => one.rebrief)).toBe(false)
        expect(scratch.store.whatItRunsOn(theWorker())?.model).toBe('opus')
      },
    )

    it.each(['haiku', 'opus'])('keeps %s when a person picked it meanwhile', async (model) => {
      await refusedOats(NOT_FOUND)
      await host.setSessionSetting(theWorker(), { kind: 'model', model }, window)
      // The pick lets the waiting work go once more, and it is refused again.
      await vi.waitFor(() => expect(asked).toBe(2))
      await vi.waitFor(() => expect(host['slots'].get(theWorker())!.session!.flushing).toBeNull())
      await withdraw('W1.2')

      await asksFor(model)
    })

    it('starts on the model before when the program slept after the withdrawal', async () => {
      await refusedOats(NOT_FOUND, 60)
      await withdraw('W1.2')
      await vi.waitFor(() => expect(host['slots'].get(theWorker())).toBeUndefined())
      launchedOn = []
      refusal = null
      await host.send(theWorker(), 'Hello.', window)

      await vi.waitFor(() => expect(handed).toBe(2))
      expect(launchedOn).toEqual(['sonnet'])
    })

    it('sends a changed brief with the next message while refused work waits', async () => {
      await refusedOats(NOT_FOUND, undefined, true)
      refusal = null
      const tools = agentToolsFor(host, giver)
      await answerOn(tools, 'update_work', { piece: 'W1.1', brief: 'Count the rye twice.' })
      await answerOn(tools, 'message_agent', { agent: 'W1.1', text: 'Hello.' })

      await vi.waitFor(() => expect(handed).toBe(2))
      const said = eventsOf(theWorker()).filter((event) => event.type === 'user_turn')
      expect(JSON.stringify(said.at(-1))).toContain('Count the rye twice.')
      expect(JSON.stringify(said.at(-1))).toContain('Hello.')
      expect(waitingIn(theWorker())).toEqual(['Count the oats.'])
    })

    it('asks once more for new work behind it, and is quiet again', async () => {
      await refusedOats(NOT_FOUND)
      await give(host, giver, 'barley', { model: 'opus' })
      await vi.waitFor(() => expect(asked).toBe(2))
      await pause(A_WHILE)

      expect(asked).toBe(2)
      expect(handed).toBe(1)
    })

    it('asks once after this app was quit and opened again, and keeps the work', async () => {
      await refusedOats(NOT_FOUND)
      await host.closeAll()
      asked = 0
      handed = 0
      hostOver(() => reached(place, runtime()))
      await pause(A_WHILE)

      expect(asked + handed).toBeLessThanOrEqual(1)
      expect([...waitingIn(theWorker()), ...turnsOf(theWorker())]).toContain('Count the oats.')
    })
  },
)
