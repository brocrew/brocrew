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
    let asked: number
    /** What the program answers a model change, or null when it takes it. */
    let refusal: string | null
    /** Whether the program ends each turn by itself. */
    let isAnswering: boolean

    const runtime = () =>
      new ClaudeRuntime(
        (params) => {
          const mine = new FakeQuery()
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
          mine.setModel = async () => {
            asked += 1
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

    /** The worker is busy with the rye, holds the oats, and its turn then ends. */
    const refusedOats = async (said: string, idleStopAfterMs?: number, isRyeOpen = false) => {
      host = hostOver(() => reached(place, runtime()), idleStopAfterMs)
      giver = await giverOn(host)
      const named = { connectionId: 'claude:sign-in', model: 'sonnet', effort: 'medium' }
      await give(host, giver, 'rye', { to: 'new', conversation_title: 'Count', ...named })
      await vi.waitFor(() => expect(handed).toBe(1))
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
      asked = 0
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
