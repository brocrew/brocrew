import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { has, init, startFake } from './fake-claude-query'

/**
 * A loop the CLI runs for itself (a finished background task or a timer wakes it) has no message of
 * ours to answer. When its first request is refused, the CLI writes only its own notice and a
 * result: nothing the model produced. The refusal still belongs in a turn's ending, which is what
 * the key's card, the giver and the continue at a limit's reset are read from.
 */

/** An hour from now, in the frames' own unit: epoch seconds. */
const AHEAD_S = Math.floor(Date.now() / 1000) + 3_600

type Frame = Record<string, unknown>

/** The measured usage-limit frames, naming no message of ours. */
const limitFrames = (
  JSON.parse(
    readFileSync(new URL('./fixtures/claude-limit-notice.json', import.meta.url), 'utf8').replace(
      /"resetsAt": ?\d+/g,
      `"resetsAt":${AHEAD_S}`,
    ),
  ) as { arms: { 'usage-limit': { frames: Frame[] } } }
).arms['usage-limit'].frames
  .filter((frame) => ['rate_limit_event', 'assistant', 'result'].includes(frame['type'] as string))
  .map((frame): Frame =>
    Object.fromEntries(
      Object.entries(frame).filter(([key]) => !key.startsWith('user_message_uuid')),
    ),
  )

/** The refusal an account that can't pay gets, as the CLI writes it. */
const billingFrames: Frame[] = [
  {
    type: 'assistant',
    parent_tool_use_id: null,
    is_api_error_message: true,
    message: {
      role: 'assistant',
      model: '<synthetic>',
      content: [{ type: 'text', text: 'Credit balance is too low' }],
    },
    error: 'billing_error',
  },
  {
    type: 'result',
    subtype: 'success',
    is_error: true,
    result: 'Credit balance is too low',
    api_error_status: 400,
    terminal_reason: 'api_error',
  },
]

/** The refusal of a model that is gone, or that the account may not use. */
const modelFrames: Frame[] = billingFrames.map((frame) =>
  JSON.parse(
    JSON.stringify(frame)
      .replaceAll('Credit balance is too low', 'There is an issue with the fictional model')
      .replace('billing_error', 'model_not_found'),
  ),
)

/** The refusal of a conversation too long for its model. */
const lengthFrames = (reason: string): Frame[] =>
  billingFrames.map((frame) =>
    JSON.parse(
      JSON.stringify(frame)
        .replaceAll('Credit balance is too low', 'Prompt is too long')
        .replace('billing_error', 'invalid_request')
        .replace('"api_error"', `"${reason}"`),
    ),
  )

/** The refusal of a provider that blocks the message. */
const blockFrames: Frame[] = [
  {
    type: 'system',
    subtype: 'model_refusal_no_fallback',
    api_refusal_explanation: 'The fictional request was declined.',
  },
  { type: 'result', subtype: 'error_during_execution', is_error: true },
]

const WROTE_FIRST: Frame = {
  type: 'assistant',
  parent_tool_use_id: null,
  message: { role: 'assistant', content: [{ type: 'text', text: 'The build finished.' }] },
}

/** The events, and the turn rows, of a session whose CLI ran this loop with no message sent to it. */
async function endingsOfItsOwnLoop(loop: Frame[]) {
  const { fq, handle, events, consumer } = await startFake({ apiKey: 'sk-ant-fake-not-a-key' })
  fq.emit(init('sess_1', '/tmp/x'))
  await vi.waitFor(has(events, (e) => e.type === 'session'))
  for (const frame of loop) fq.emit(frame)
  await vi.waitFor(has(events, (e) => e.type === 'error'))
  await new Promise((resolve) => setTimeout(resolve, 20))
  const endings = events.filter((e) => e.type === 'turn')
  const seen = [...events]
  fq.end()
  await handle.close()
  await consumer
  return { endings, seen }
}

const limited = {
  type: 'turn',
  state: 'failed',
  limit: { provider: 'claude', window: 'five_hour', resetsAt: AHEAD_S * 1000 },
}
const unbilled = { type: 'turn', state: 'failed', billingRefused: true, onAKey: true }
const noModel = { type: 'turn', state: 'failed', refusedOver: 'model' }
const tooLong = { type: 'turn', state: 'failed', refusedOver: 'length' }
const blocked = {
  type: 'turn',
  state: 'failed',
  blocked: expect.objectContaining({ reason: 'The fictional request was declined.' }),
}

describe('a refusal in a loop the CLI ran for itself', () => {
  it.each([
    ['the usage limit', limitFrames, limited],
    ['the bill', billingFrames, unbilled],
    ['the model', modelFrames, noModel],
    ['its length', lengthFrames('prompt_too_long'), tooLong],
    ['a length nothing helps', lengthFrames('blocking_limit'), tooLong],
    ['a length that comes back', lengthFrames('rapid_refill_breaker'), tooLong],
    ['a block', blockFrames, blocked],
  ])('control: %s, after the loop wrote something, is on its turn', async (_, frames, ending) => {
    const { endings } = await endingsOfItsOwnLoop([WROTE_FIRST, ...frames])
    expect(endings).toContainEqual(expect.objectContaining(ending))
  })

  it.each([
    ['the usage limit', limitFrames, limited, '5-hour limit'],
    ['the bill', billingFrames, unbilled, 'Credit balance'],
    ['the model', modelFrames, noModel, 'fictional model'],
    ['a block', blockFrames, blocked, 'fictional request'],
  ])(
    '%s, refused before the loop wrote anything, is on a turn opened before its words',
    async (_, frames, ending, words) => {
      const { endings, seen } = await endingsOfItsOwnLoop(frames)
      expect(endings).toContainEqual(expect.objectContaining(ending))
      const opened = seen.findIndex((e) => e.type === 'provider_turn')
      expect(opened).toBeGreaterThan(-1)
      expect(JSON.stringify(seen.slice(0, opened))).not.toContain(words)
    },
  )
})
