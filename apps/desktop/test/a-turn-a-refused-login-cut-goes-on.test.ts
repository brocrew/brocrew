import { describe, expect, it } from 'vitest'
import { whatACarryOnWouldAnswer } from '../src/main/runtime/host-split/reopens'
import { SignInReopens } from '../src/main/runtime/host-split/signin-reopens'
import type { HostedSession } from '../src/main/runtime/host-split/hosted-session'
import type { SessionStore } from '../src/main/db/session-store'
import { aTurnARefusedLoginCutText } from '../src/main/runtime/session-disclosures'
import type { TranscriptEvent } from '../src/shared/conversation-events'

/** Rows as the record holds them; only what the decision reads is given. */
const row = (event: object) => event as TranscriptEvent
const lifecycle = (label: string) =>
  row({ type: 'unknown', provider: 'claude', category: 'lifecycle', label, raw: {} })
const refused = (message: string, fatal: boolean) =>
  row({ type: 'error', message, fatal, ...(fatal ? { cause: 'auth_stale' } : {}) })

const MESSAGE = row({ type: 'user_turn', text: 'fictional message' })
/** What Claude Code 2.1.290 left before its login was refused, in a conversation and in a new one. */
const TAKEN = [lifecycle('command_lifecycle'), lifecycle('command_lifecycle')]
const NEW_PROGRAM = [
  row({ type: 'background_work', running: [], source: 'init' }),
  row({ type: 'tool_inventory', source: 'init' }),
  row({ type: 'session', state: 'started' }),
]
const WAITS = row({ type: 'activity', phase: 'waiting' })
const REFUSED = [
  refused('claude could not authenticate; retrying (attempt 1/10)', false),
  refused('claude could not authenticate; retrying (attempt 2/10)', false),
  refused('Failed to authenticate.', true),
  row({ type: 'turn', state: 'failed', loginRefused: true }),
  row({ type: 'status', state: 'errored', loginRefused: true }),
]
const REOPENED = [
  row({ type: 'work_recovery', phase: 'pending' }),
  row({ type: 'reopened', because: 'the-sign-in-was-renewed' }),
  row({ type: 'launched' }),
  lifecycle('plugin/launch'),
  lifecycle('plugin/attachment'),
  row({ type: 'provider_commands', source: 'initializationResult' }),
]

/** Whether a turn goes on in a record of these rows. */
function goesOn(...events: readonly TranscriptEvent[]): boolean {
  const rows = events.map((event, ordinal) => ({ ordinal, event }))
  const store = {
    newestOfType: (_id: string, type: string) =>
      rows.filter((one) => one.event.type === type).at(-1) ?? null,
    nextOrdinal: () => rows.length,
    eventsFrom: (_id: string, first: number, count: number) => rows.slice(first, first + count),
  } as unknown as SessionStore
  const life = { id: 'fictional', provider: 'claude', ordinal: rows.length } as HostedSession
  return whatACarryOnWouldAnswer(store, new WeakSet(), life) !== null
}

describe('a Claude turn whose login was refused', () => {
  it.each([
    ['it did nothing', TAKEN],
    ['it was the first of a new program', [...TAKEN, ...NEW_PROGRAM]],
    ['it had said something', [row({ type: 'assistant_message', text: 'fictional part' })]],
    ['it had used a tool', [row({ type: 'tool_call', id: 'one', name: 'Bash', summary: 'x' })]],
    ['it was longer than is read back', Array.from({ length: 500 }, () => WAITS)],
    ['Claude Code said something new', [row({ type: 'unknown', provider: 'claude', label: 'x' })]],
  ])('goes on where %s, before and after the reopening', (_what, before) => {
    const later = row({ type: 'unknown', provider: 'claude', label: 'task_notification' })
    expect(goesOn(MESSAGE, ...before, WAITS, ...REFUSED)).toBe(true)
    expect(goesOn(MESSAGE, ...before, WAITS, ...REFUSED, ...REOPENED, later)).toBe(true)
  })

  it('is left alone once another turn has run, or where it was not refused', () => {
    const completed = row({ type: 'turn', state: 'completed' })
    expect(goesOn(MESSAGE, ...TAKEN, ...REFUSED, ...REOPENED, completed)).toBe(false)
    expect(goesOn(MESSAGE, ...TAKEN, completed)).toBe(false)
    expect(goesOn(MESSAGE, ...TAKEN, row({ type: 'turn', state: 'failed' }))).toBe(false)
    expect(goesOn(MESSAGE, ...TAKEN, WAITS)).toBe(false)
  })

  it('says what was cut off, and what stopped with it', () => {
    const at = Date.UTC(2026, 11, 24, 15, 19)
    const cut = { words: true, finished: [], stillRunning: [], at }
    expect(aTurnARefusedLoginCutText(cut, at, 'claude')).toMatch(
      /^Your turn was cut off at .+, when Claude’s sign-in changed\. Check what already happened and whether the last message is answered, then continue\.$/,
    )
    expect(
      aTurnARefusedLoginCutText({ ...cut, stillRunning: ['a build'] }, at, 'claude'),
    ).toContain('Your background work stopped with it: a build. ')
  })

  it.each([
    ['is still on that work', 'work_one', true],
    ['is no service', null, true],
    ['has moved on to its next work', false, false],
  ] as const)(
    'is told of it by its next turn where the conversation %s',
    async (_who, on, told) => {
      const named: unknown[] = []
      const reopens = new SignInReopens(
        () =>
          ({
            store: {
              theNewestTurn: () => null,
              newestOfType: () => ({ event: { ...MESSAGE, piece: 'work_one' } }),
            },
          }) as never,
        {
          aReopenIsBeingDecidedFor: () => new Map(),
          now: () => 0,
          whatACarryOnWouldAnswer: () => ({ opened: 1, drives: null, piece: null }),
          theServicesPieceToGoOnWith: (_id: string, pieces: readonly string[]) => {
            named.push(...pieces)
            return on
          },
        } as never,
      )
      const life = {
        id: 'fictional',
        provider: 'claude',
        diedOnAStaleSignIn: true,
        renewItsRejectedLogin: true,
        whatItsFailedTurnWasFor: { words: true, finished: [], stillRunning: [], at: 0 },
      } as unknown as HostedSession
      await reopens.doReopenOnARenewedSignIn(life)
      expect(reopens.howItsTurnWasCut(life) !== null).toBe(told)
      expect(named).toEqual(['work_one'])
    },
  )
})
