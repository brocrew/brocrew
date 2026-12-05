import { expect, it } from 'vitest'
import { runtimeEventSchema } from '@brobot2/runtime'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { holdTheCatalogue } from './lib/answered-catalogue'

holdTheCatalogue()

const reason = 'The fictional request was declined. Try rephrasing your request.'

function replay(events: TranscriptEvent[]) {
  const state = createTranscript()
  for (const event of events) {
    const row = transcriptMessageForDisplay({ event })
    applyEvent(state, row.event, 1000, undefined, undefined, undefined, undefined, row.errorFacts)
  }
  return state.items.filter((item) => item.kind === 'notice').map((item) => item.text)
}

it('reconstructs the three old recorded endings as one reason and one failed receipt each', () => {
  for (let turn = 0; turn < 3; turn += 1) {
    expect(
      replay([
        { type: 'user_turn', text: 'Review the fictional example.' },
        {
          type: 'unknown',
          provider: 'codex',
          category: 'lifecycle',
          label: 'turn/moderationMetadata',
          raw: { metadata: { prompt: { cyber_security: { outputs: [{ is_blocked: true }] } } } },
        },
        { type: 'error', message: reason, fatal: false },
        { type: 'error', message: `turn failed: ${reason}`, fatal: false },
        { type: 'turn', state: 'failed' },
      ]),
    ).toEqual([reason, 'turn failed'])
  }
})

it('folds the canonical block with an earlier matching reason while retaining distinct diagnostics', () => {
  expect(
    replay([
      { type: 'user_turn', text: 'Review the fictional example.' },
      { type: 'error', message: reason, fatal: false },
      { type: 'error', message: 'A fictional network diagnostic.', fatal: false },
      { type: 'error', message: reason, fatal: false },
      runtimeEventSchema.parse({
        type: 'turn',
        state: 'failed',
        blocked: {
          because: 'blocked-by-provider',
          reason,
          message: `Codex blocked this message: ${reason}`,
        },
      }),
    ]),
  ).toEqual([`Codex blocked this message: ${reason}`, 'A fictional network diagnostic.'])
})

it('shows a standalone terminal block when earlier history is outside the reading window', () => {
  expect(
    replay([
      runtimeEventSchema.parse({
        type: 'turn',
        state: 'failed',
        blocked: {
          because: 'blocked-by-provider',
          reason,
          message: `Codex blocked this message: ${reason}`,
        },
      }),
    ]),
  ).toEqual([`Codex blocked this message: ${reason}`])
})

it('does not reuse a matching reason from before a provider-started turn', () => {
  expect(
    replay([
      { type: 'user_turn', text: 'Review the fictional example.' },
      { type: 'error', message: reason, fatal: false },
      { type: 'turn', state: 'failed' },
      { type: 'provider_turn' },
      runtimeEventSchema.parse({
        type: 'turn',
        state: 'failed',
        blocked: {
          because: 'blocked-by-provider',
          reason,
          message: `Codex blocked this message: ${reason}`,
        },
      }),
    ]),
  ).toEqual([
    reason,
    'turn failed',
    'turn started by the agent itself',
    `Codex blocked this message: ${reason}`,
  ])
})

it('shows the neutral blocked ending once and keeps the next ordinary failure', () => {
  const block = {
    type: 'error',
    message: reason,
    fatal: false,
    presentation: { message: `Codex blocked this message: ${reason}`, repeat: 'same-message-once' },
  } as const
  expect(
    replay([
      { type: 'user_turn', text: 'Review the fictional example.' },
      block,
      block,
      runtimeEventSchema.parse({
        type: 'turn',
        state: 'failed',
        blocked: {
          because: 'blocked-by-provider',
          reason,
          message: `Codex blocked this message: ${reason}`,
        },
      }),
      { type: 'user_turn', text: 'Review another example.' },
      { type: 'error', message: 'The fictional connection ended.', fatal: false },
      { type: 'turn', state: 'failed' },
    ]),
  ).toEqual([
    `Codex blocked this message: ${reason}`,
    'The fictional connection ended.',
    'turn failed',
  ])
})

it('keeps the distinct block when sign-in renewal replaces the refused copy', () => {
  const notices = replay([
    {
      type: 'session',
      state: 'started',
      ref: { provider: 'codex', sessionId: 'fictional-session', cwd: '/tmp/example', rotation: 0 },
    },
    { type: 'user_turn', text: 'Review the fictional example.' },
    { type: 'error', message: reason, fatal: false },
    { type: 'error', message: 'The fictional sign-in was refused.', fatal: false },
    runtimeEventSchema.parse({
      type: 'turn',
      state: 'failed',
      loginRefused: true,
      blocked: {
        because: 'blocked-by-provider',
        reason,
        message: `Codex blocked this message: ${reason}`,
      },
    }),
    { type: 'reopened', because: 'the-sign-in-was-renewed', itsCopyWasReplaced: true },
  ])
  expect(notices).toContain(`Codex blocked this message: ${reason}`)
  expect(notices).not.toContain('The fictional sign-in was refused.')
  expect(notices).not.toContain('turn failed')
})

it('shows the block alongside a typed sign-in refusal', () => {
  const notices = replay([
    { type: 'user_turn', text: 'Review the fictional example.' },
    {
      type: 'error',
      message: 'The fictional sign-in was refused.',
      fatal: false,
      signIn: { state: 'refused', message: 'Sign in again.' },
    },
    runtimeEventSchema.parse({
      type: 'turn',
      state: 'failed',
      loginRefused: true,
      blocked: {
        because: 'blocked-by-provider',
        reason,
        message: `Codex blocked this message: ${reason}`,
      },
    }),
  ])
  expect(notices).toEqual(['Sign in again.', `Codex blocked this message: ${reason}`])
})

it('retains the independent usage and reset wording alongside the block', () => {
  const notices = replay([
    { type: 'user_turn', text: 'Review the fictional example.' },
    runtimeEventSchema.parse({
      type: 'turn',
      state: 'failed',
      limit: { provider: 'codex', window: 'fictional-window', resetsAt: 3600000 },
      blocked: {
        because: 'blocked-by-provider',
        reason,
        message: `Codex blocked this message: ${reason}`,
      },
    }),
  ])
  expect(notices).toHaveLength(2)
  expect(notices).toContain(`Codex blocked this message: ${reason}`)
  expect(
    notices.some((text) => text.startsWith('Codex’s usage limit was reached; it resets at ')),
  ).toBe(true)
  expect(notices.some((text) => text.includes('turn failed'))).toBe(false)
})
