import { expect, it, vi } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { normalizeMessage } from '../src/claude/normalize'
import { startCodexInTurn, has, type FakeTransport } from './helpers/fake-codex-transport'
import { startFake, init } from './fake-claude-query'
import { SessionMachine } from '../src/internal/session-machine'
import type { RuntimeEvent } from '../src/events'

const reason = 'The fictional request was declined. Try rephrasing your request.'
const metadata = (blocked: unknown) => ({
  prompt: {
    cyber_security: {
      outputs: [{ results: [], is_blocked: blocked, cyber_trusted_access: false }],
    },
    omnimod: {
      outputs: [{ results: [{ category_flags: { REFUSED: false } }], is_blocked: false }],
    },
  },
  generation: {},
  tool_call: {},
  tool_response: {},
})

async function startBlockedClaude(...options: Parameters<typeof startFake>) {
  const fake = await startFake(...options)
  try {
    fake.fq.emit(init('sess_1', '/tmp/x'))
    await vi.waitFor(has(fake.events, (event) => event.type === 'session'))
    await fake.handle.send('Review the fictional example.')
    fake.fq.emit({
      type: 'system',
      subtype: 'model_refusal_no_fallback',
      api_refusal_explanation: reason,
    })
  } catch (error) {
    await fake.handle.close()
    fake.fq.end()
    await fake.consumer
    throw error
  }
  return fake
}

function markCodexBlock(transport: FakeTransport) {
  transport.notification('turn/moderationMetadata', {
    threadId: 'th_1',
    turnId: transport.lastTurnId,
    metadata: metadata(true),
  })
}

function endCodexOnPolicy(transport: FakeTransport) {
  transport.notification('turn/completed', {
    threadId: 'th_1',
    turn: {
      id: transport.lastTurnId,
      status: 'failed',
      error: { message: reason, codexErrorInfo: 'cyberPolicy' },
    },
  })
}

it('recognises the observed blocked metadata and retains the provider reason on the terminal', async () => {
  const { transport, handle, events, consumer } = await startCodexInTurn()
  try {
    markCodexBlock(transport)
    transport.notification('error', {
      threadId: 'th_1',
      turnId: transport.lastTurnId,
      error: { message: reason },
    })
    transport.notification('turn/completed', {
      threadId: 'th_1',
      turn: { id: transport.lastTurnId, status: 'failed', error: { message: reason } },
    })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(events.find((event) => event.type === 'turn')).toMatchObject({
      state: 'failed',
      blocked: { reason, message: `Codex blocked this message: ${reason}` },
    })
    const errors = events.filter((event) => event.type === 'error')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ message: reason })
    expect(errors[0]).not.toHaveProperty('presentation')
  } finally {
    await handle.close()
    await consumer
  }
})

it.each([false, 'true', undefined])(
  'does not classify unblocked or unreadable metadata (%s)',
  async (blocked) => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    try {
      transport.notification('turn/moderationMetadata', {
        threadId: 'th_1',
        turnId: transport.lastTurnId,
        metadata: metadata(blocked),
      })
      transport.notification('turn/completed', {
        threadId: 'th_1',
        turn: { id: transport.lastTurnId, status: 'failed', error: { message: reason } },
      })
      await vi.waitFor(has(events, (event) => event.type === 'turn'))
      expect(events.find((event) => event.type === 'turn')).not.toHaveProperty('blocked')
      expect(
        events
          .filter((event) => event.type === 'error')
          .every((event) => event.presentation === undefined),
      ).toBe(true)
    } finally {
      await handle.close()
      await consumer
    }
  },
)

it('uses the same neutral presentation for an explicit Claude refusal', () => {
  const events = normalizeMessage({
    type: 'system',
    subtype: 'model_refusal_no_fallback',
    session_id: 'fictional-session',
    api_refusal_category: 'fictional-category',
    api_refusal_explanation: reason,
  } as unknown as SDKMessage)
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'error',
      fatal: false,
      presentation: expect.objectContaining({
        message: `Claude blocked this message: ${reason}`,
        repeat: 'same-message-once',
        terminal: false,
      }),
    }),
  )
})

it('marks a Claude refused result and clears the block before its next turn', async () => {
  const { fq, handle, events, consumer } = await startBlockedClaude()
  try {
    fq.emit({ type: 'result', subtype: 'error_during_execution', is_error: true })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(events.find((event) => event.type === 'turn')).toMatchObject({
      state: 'failed',
      blocked: { reason, message: `Claude blocked this message: ${reason}` },
    })
    const firstErrors = events.filter((event) => event.type === 'error')
    expect(firstErrors).toHaveLength(1)
    expect(firstErrors.map((event) => event.presentation?.message)).toEqual([
      `Claude blocked this message: ${reason}`,
    ])
    await handle.send('Review another fictional example.')
    fq.emit({ type: 'result', subtype: 'error_during_execution', is_error: true })
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'turn')).toHaveLength(2))
    expect(events.filter((event) => event.type === 'turn').at(-1)).not.toHaveProperty('blocked')
  } finally {
    await handle.close()
    fq.end()
    await consumer
  }
})

it.each(['old-turn', 'foreign-thread'])(
  'ignores a block on %s and preserves an ordinary failure',
  async (scope) => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    try {
      transport.notification('turn/moderationMetadata', {
        threadId: scope === 'foreign-thread' ? 'th_other' : 'th_1',
        turnId: scope === 'old-turn' ? 'tn_old' : transport.lastTurnId,
        metadata: metadata(true),
      })
      transport.notification('turn/completed', {
        threadId: 'th_1',
        turn: { id: transport.lastTurnId, status: 'failed', error: { message: reason } },
      })
      await vi.waitFor(has(events, (event) => event.type === 'turn'))
      expect(events.find((event) => event.type === 'turn')).not.toHaveProperty('blocked')
    } finally {
      await handle.close()
      await consumer
    }
  },
)

it('uses a terminal policy code even without earlier metadata or error notifications', async () => {
  const { transport, handle, events, consumer } = await startCodexInTurn()
  try {
    endCodexOnPolicy(transport)
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(events.find((event) => event.type === 'turn')).toMatchObject({
      state: 'failed',
      blocked: { reason, message: `Codex blocked this message: ${reason}` },
    })
    expect(events.filter((event) => event.type === 'error')).toHaveLength(0)
    await handle.send('Review another fictional example.')
    transport.notification('turn/completed', {
      threadId: 'th_1',
      turn: {
        id: transport.lastTurnId,
        status: 'failed',
        error: { message: 'A fictional transport error.' },
      },
    })
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'turn')).toHaveLength(2))
    expect(events.filter((event) => event.type === 'turn').at(-1)).not.toHaveProperty('blocked')
  } finally {
    await handle.close()
    await consumer
  }
})

it('does not spend a Claude block on a foreign result before the turn is answered', async () => {
  const { fq, handle, events, consumer } = await startBlockedClaude()
  try {
    fq.emit({
      type: 'result',
      subtype: 'success',
      is_error: false,
      user_message_uuid: 'foreign-message',
    })
    fq.emit({ type: 'result', subtype: 'error_during_execution', is_error: true })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(events.find((event) => event.type === 'turn')).toHaveProperty('blocked')
  } finally {
    await handle.close()
    fq.end()
    await consumer
  }
})

it('takes the canonical Codex terminal reason without labelling unrelated errors as blocks', async () => {
  const { transport, handle, events, consumer } = await startCodexInTurn()
  try {
    markCodexBlock(transport)
    for (const message of [reason, 'A fictional network diagnostic.']) {
      transport.notification('error', {
        threadId: 'th_1',
        turnId: transport.lastTurnId,
        error: { message },
      })
    }
    endCodexOnPolicy(transport)
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(events.find((event) => event.type === 'turn')).toMatchObject({
      providerFailure: { message: reason, code: 'cyberPolicy' },
    })
    expect(
      events
        .filter((event) => event.type === 'error')
        .slice(0, 2)
        .map((event) => event.presentation),
    ).toEqual([undefined, undefined])
  } finally {
    await handle.close()
    await consumer
  }
})

it.each([
  {
    message: 'The fictional sign-in was refused.',
    codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } },
  },
  { message: 'workspace routing discovery unauthorized (401)', codexErrorInfo: 'other' },
])('keeps ordinary login refusals out of generic work-failure provenance', async (error) => {
  const { transport, handle, events, consumer } = await startCodexInTurn()
  try {
    transport.notification('turn/completed', {
      threadId: 'th_1',
      turn: { id: transport.lastTurnId, status: 'failed', error },
    })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    const terminal = events.find((event) => event.type === 'turn')
    expect(terminal).toMatchObject({ loginRefused: true })
    expect(terminal).not.toHaveProperty('providerFailure')
  } finally {
    await handle.close()
    await consumer
  }
})

it('preserves independently observed terminal facts beside a block', () => {
  const events: RuntimeEvent[] = []
  const machine = new SessionMachine((event) => events.push(event))
  machine.markStarting()
  machine.sessionStarted(
    { provider: 'claude', sessionId: 'fictional-session', cwd: '/tmp/example', rotation: 0 },
    'started',
  )
  machine.beginTurn()
  const limit = { provider: 'claude' as const, window: 'fictional-window' }
  const blocked = {
    because: 'blocked-by-provider' as const,
    reason,
    message: `Claude blocked this message: ${reason}`,
  }
  const diagnostic = { message: 'The fictional diagnostic.', code: 'fictional-code' }
  machine.completeTurn(
    'failed',
    reason,
    limit,
    undefined,
    { blocked, loginRefused: true, billingRefused: true, onAKey: true },
    diagnostic,
  )
  expect(events.find((event) => event.type === 'turn')).toMatchObject({
    blocked: expect.objectContaining({ reason }),
    limit,
    loginRefused: true,
    billingRefused: true,
    onAKey: true,
    providerFailure: diagnostic,
  })
})

it.each([
  {
    message: 'The fictional sign-in was refused.',
    codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } },
  },
  { message: 'The fictional quota was reached.', codexErrorInfo: 'usageLimitExceeded' },
])(
  'keeps an explicit Codex policy reason beside a distinct credential or quota refusal',
  async (error) => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    try {
      markCodexBlock(transport)
      transport.notification('error', {
        threadId: 'th_1',
        turnId: transport.lastTurnId,
        error: { message: reason, codexErrorInfo: 'cyberPolicy' },
      })
      transport.notification('turn/completed', {
        threadId: 'th_1',
        turn: {
          id: transport.lastTurnId,
          status: 'failed',
          error,
        },
      })
      await vi.waitFor(has(events, (event) => event.type === 'turn'))
      const terminal = events.find((event) => event.type === 'turn')
      expect(terminal).toMatchObject({
        ...(error.codexErrorInfo === 'usageLimitExceeded' ? {} : { loginRefused: true }),
        blocked: { because: 'blocked-by-provider', reason },
      })
      expect(terminal).not.toHaveProperty('providerFailure')
    } finally {
      await handle.close()
      await consumer
    }
  },
)

it('retains Claude billing and key facts beside its explicit block', async () => {
  const { fq, handle, events, consumer } = await startBlockedClaude({ apiKey: 'fictional-key' })
  try {
    fq.emit({
      type: 'assistant',
      error: 'billing_error',
      parent_tool_use_id: null,
      message: {
        model: '<synthetic>',
        content: [{ type: 'text', text: 'The fictional account cannot pay.' }],
      },
    })
    fq.emit({ type: 'result', subtype: 'error_during_execution', is_error: true })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    const terminal = events.find((event) => event.type === 'turn')
    expect(terminal).toMatchObject({
      billingRefused: true,
      onAKey: true,
      blocked: { because: 'blocked-by-provider', reason },
    })
    expect(terminal).not.toHaveProperty('providerFailure')
  } finally {
    await handle.close()
    fq.end()
    await consumer
  }
})

it('retains a distinct Claude result diagnostic beside its block reason', async () => {
  const { fq, handle, events, consumer } = await startBlockedClaude()
  try {
    fq.emit({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['The fictional result diagnostic.'],
    })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(
      events.filter((event) => event.type === 'error').map((event) => event.message),
    ).toContain('turn failed: The fictional result diagnostic.')
    expect(events.find((event) => event.type === 'turn')).toMatchObject({ blocked: { reason } })
  } finally {
    await handle.close()
    fq.end()
    await consumer
  }
})

it.each(['completed', 'interrupted', 'failed'] as const)(
  'does not attribute a retryable Codex policy error to a later ending (%s)',
  async (status) => {
    const { transport, handle, events, consumer } = await startCodexInTurn()
    try {
      markCodexBlock(transport)
      transport.notification('error', {
        threadId: 'th_1',
        turnId: transport.lastTurnId,
        willRetry: true,
        error: { message: reason, codexErrorInfo: 'cyberPolicy' },
      })
      transport.notification('turn/completed', {
        threadId: 'th_1',
        turn: {
          id: transport.lastTurnId,
          status,
          ...(status === 'failed'
            ? {
                error: {
                  message: 'The fictional later transport error.',
                  codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 500 } },
                },
              }
            : {}),
        },
      })
      await vi.waitFor(has(events, (event) => event.type === 'turn'))
      expect(events.find((event) => event.type === 'turn')).toMatchObject({ state: status })
      expect(events.find((event) => event.type === 'turn')).not.toHaveProperty('blocked')
    } finally {
      await handle.close()
      await consumer
    }
  },
)

it('does not invent an unknown diagnostic when Codex supplies a block without a reason', async () => {
  const { transport, handle, events, consumer } = await startCodexInTurn()
  try {
    markCodexBlock(transport)
    transport.notification('turn/completed', {
      threadId: 'th_1',
      turn: { id: transport.lastTurnId, status: 'failed' },
    })
    await vi.waitFor(has(events, (event) => event.type === 'turn'))
    expect(events.find((event) => event.type === 'turn')).toMatchObject({
      blocked: { reason: '', message: 'Codex blocked this message.' },
    })
    expect(events.filter((event) => event.type === 'error')).toEqual([])
  } finally {
    await handle.close()
    await consumer
  }
})
