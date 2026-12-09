import { expect, it, vi } from 'vitest'
import type { AgentToolset } from '../src/agent-tools'
import type { RuntimeEvent } from '../src/events'
import { RequestBroker } from '../src/internal/request-broker'
import { SessionMachine } from '../src/internal/session-machine'
import type { PermissionDecision } from '../src/permission'
import type { SessionRef } from '../src/session-ref'
import { handleAgentToolCall } from '../src/codex/runtime-parts/agent-tool-call'
import { newCodexTurn, type CodexTurn } from '../src/codex/runtime-parts/turn-state'
import { requestKey } from '../src/wire-values'

const REF: SessionRef = { provider: 'codex', sessionId: 'thr_1', cwd: '/tmp/x', rotation: 0 }

const tools: AgentToolset = {
  server: 'brobot',
  tools: [
    {
      name: 'spawn_agent',
      description: 'start a conversation',
      input: {},
      beyondItsRails: 'it-starts-something-outside-this-app',
      call: async () => ({ text: 'never called' }),
    },
  ],
}

it('an agent-tool card settled after its turn ended leaves the session idle', async () => {
  const events: RuntimeEvent[] = []
  const machine = new SessionMachine((event) => events.push(event))
  machine.markStarting()
  machine.sessionStarted(REF, 'started')
  machine.beginTurn()
  let turn: CodexTurn | null = newCodexTurn(1)
  const permissions = new RequestBroker<PermissionDecision>(
    () => false,
    () => ({ outcome: 'deny', message: 'nobody answered' }),
  )
  const handled = handleAgentToolCall(
    {
      tools,
      cwd: '/tmp/x',
      states: new Map(),
      permissions,
      machine,
      isShuttingDown: () => false,
      turn: () => turn,
      calls: () => undefined,
      mode: () => 'ask',
      emit: (event) => events.push(event),
      respond: () => undefined,
      track: () => undefined,
      stopTurn: async () => undefined,
    },
    7,
    { tool: 'spawn_agent', arguments: {}, callId: 'call_1' },
  )
  expect(machine.waiting).toBe(1)

  // The turn ends while the card is open, then the provider resolves the card.
  machine.completeTurn('interrupted')
  turn = null
  permissions.respond(requestKey(7), { outcome: 'deny', message: 'resolved by the provider' })
  await handled

  expect(machine.waiting).toBe(0)
  const statuses = events.flatMap((event) => (event.type === 'status' ? [event.state] : []))
  expect(statuses.at(-1)).toBe('idle')
})

it('a classification returning after Stop cannot execute the stopped tool call', async () => {
  let classify!: (value: 'nothing-its-rails-do-not-cover') => void
  const pending = new Promise<'nothing-its-rails-do-not-cover'>((resolve) => {
    classify = resolve
  })
  const call = vi.fn(async () => ({ text: 'done' }))
  const machine = new SessionMachine(() => {})
  machine.markStarting()
  machine.sessionStarted(REF, 'started')
  machine.beginTurn()
  let turn: CodexTurn | null = newCodexTurn(1)
  const reply = vi.fn()
  const handled = handleAgentToolCall(
    {
      tools: {
        server: 'brobot',
        tools: [{ ...tools.tools[0]!, beyondItsRailsWhen: () => pending, call }],
      },
      cwd: REF.cwd,
      states: new Map(),
      machine,
      permissions: new RequestBroker<PermissionDecision>(
        () => false,
        () => ({ outcome: 'deny' }),
      ),
      isShuttingDown: () => false,
      turn: () => turn,
      calls: () => undefined,
      mode: () => 'ask',
      emit: () => {},
      respond: reply,
      track: () => {},
      stopTurn: async () => {},
    },
    8,
    { tool: 'spawn_agent', arguments: {}, callId: 'call_2' },
  )
  machine.completeTurn('interrupted')
  turn = null
  classify('nothing-its-rails-do-not-cover')
  await handled
  expect(call).not.toHaveBeenCalled()
  expect(reply).toHaveBeenCalledOnce()
  expect(machine.waiting).toBe(0)
})
