import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CodexRuntime, type CodexLaunchContext } from '@brobot2/runtime/codex'
import {
  completedTurn,
  threadStartResponse,
  turnCompletedNotification,
} from '../../../packages/runtime/test/fixtures/codex-protocol'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { answerOn } from './helpers/call-tool'
import { ScriptedAppServer } from './lib/scripted-codex-host'
import { OVER_A_LINK, pause, workGivenOverALink } from './lib/work-given-over-a-link'

/**
 * A conversation holds two open tasks and its service refuses every turn. This app's reminder of
 * the one must not wake it for the other again and again, and the giver hears of both.
 */

const NOT_FOUND = "Model 'birch' not found"
/** Long enough for dozens of rounds, and for the idle stop below several times. */
const A_WHILE = 400
const IDLE_STOP_MS = 40

const { eventsOf, give, giverOn, hostOver, keepTheGiverBusy, reachedOverALink, theWorker, toldTo } =
  workGivenOverALink('codex')

describe.each(OVER_A_LINK)(
  'a Codex conversation %s, with two open tasks and every turn refused',
  (place) => {
    let host: RuntimeHost
    let giver: string
    let server: ScriptedAppServer
    let turns: number
    let isRefusing: boolean
    let isAnswering: boolean

    const runtime = () =>
      new CodexRuntime((launch: CodexLaunchContext) => {
        const mine = new ScriptedAppServer(launch.providerHome)
        server = mine
        const ask = mine.request.bind(mine)
        mine.request = async (method, params) => {
          const answer = await ask(method, params)
          if (method === 'thread/start' || method === 'thread/resume')
            return {
              ...threadStartResponse('th_1', (params as { cwd?: string }).cwd ?? launch.cwd),
              approvalPolicy: 'never',
              sandbox: { type: 'dangerFullAccess' },
            }
          if (method === 'turn/start') {
            turns += 1
            const refused = completedTurn(mine.lastTurn, {
              status: 'failed',
              error: {
                message: NOT_FOUND,
                codexErrorInfo: 'modelNotFound',
                additionalDetails: null,
              } as never,
            })
            if (isAnswering) {
              const its = mine.lastTurn
              setTimeout(() => mine.end(its, 'completed'), 3)
            }
            if (isRefusing)
              setTimeout(() => {
                mine.announce(
                  'turn/completed',
                  turnCompletedNotification('th_1', refused) as unknown as Record<string, unknown>,
                )
              }, 3)
          }
          return answer
        }
        return mine
      })

    const refusedTwice = async (isGiverBusy = false, idleStopAfterMs?: number) => {
      host = hostOver(() => reachedOverALink(place, runtime()), idleStopAfterMs)
      giver = await giverOn(host)
      const named = { connectionId: 'codex:sign-in', model: 'gpt-5', effort: 'medium' }
      await give(host, giver, 'rye', { to: 'new', conversation_title: 'Count', ...named })
      await vi.waitFor(() => expect(turns).toBe(1))
      await give(host, giver, 'oats')
      if (isGiverBusy) await keepTheGiverBusy(host, giver)
      isRefusing = true
      server.end('tn_1', 'completed')
      await vi.waitFor(() => {
        const told = toldTo(giver).join('\n')
        expect(told).toContain('W1.1 · Count the rye')
        expect(told).toContain('W1.2 · Count the oats')
      }, 5000)
      await pause(A_WHILE)
    }

    beforeEach(() => {
      turns = 0
      isRefusing = false
      isAnswering = false
    })

    it.each(['busy', 'free'])(
      'stops after one turn a task, and a %s giver hears of both',
      async (how) => {
        await refusedTwice(how === 'busy', IDLE_STOP_MS)

        expect(turns - 1).toBeLessThanOrEqual(2)
        expect(toldTo(giver)).toHaveLength(2)
      },
    )

    it.each(['at once', 'after this app was quit and opened again'])(
      'reminds of both tasks as before once a message has worked, %s',
      async (when) => {
        await refusedTwice()
        const worker = theWorker()
        if (when !== 'at once') {
          await host.closeAll()
          host = hostOver(() => reachedOverALink(place, runtime()))
        }
        const before = eventsOf(worker).length
        isRefusing = false
        isAnswering = true
        await answerOn(agentToolsFor(host, giver), 'message_agent', {
          agent: 'W1.1',
          text: 'Hello.',
        })

        const since = () =>
          eventsOf(worker)
            .slice(before)
            .flatMap((event) => (event.type === 'user_turn' ? [event.text.slice(0, 20)] : []))
        await vi.waitFor(
          () => expect(since()).toEqual(['Hello.', 'W1.1 needs attention', 'W1.2 needs attention']),
          5000,
        )
      },
    )
  },
)
