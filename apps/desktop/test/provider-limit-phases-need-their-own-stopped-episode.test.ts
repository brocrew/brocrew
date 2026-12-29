import type { LedgerWalk } from '../src/shared/question-contracts'
import { describe, expect, it } from 'vitest'
import { CurrentProviderLimitFacts } from '../src/main/runtime/current-provider-limit-facts'
import type { ProviderLimitSeen } from '../src/shared/provider-limit'

const AT = Date.UTC(2026, 9, 8, 10)
const wall = (resetsAt: number | null, window = 'five_hour'): ProviderLimitSeen => ({
  provider: 'claude',
  standing: 'stopped',
  window,
  resetsAt,
  at: AT,
  said: 'fictional provider wall',
})
const walk = (
  rows: readonly ProviderLimitSeen[],
  rowsUnread = 0,
): LedgerWalk<ProviderLimitSeen> => ({
  walk: 'every-provider-wall-recently-recorded',
  rows,
  rowsUnread,
  ledgers: 2,
})
const clear = { status: 'current', value: null }
const unavailable = { status: 'unavailable' }

function stopped() {
  const facts = new CurrentProviderLimitFacts()
  const life = {}
  facts.begin('A', life, 'claude', true)
  facts.observe(
    'A',
    life,
    'claude',
    {
      type: 'error',
      message: 'claude is rate-limited (five_hour)',
      fatal: false,
    },
    AT,
  )
  facts.prepare(walk([wall(null)]), AT)
  facts.gate('claude', null, AT)
  return { facts, life }
}

describe('current provider stops and unchanged global holds', () => {
  it.each([false, true])(
    'has no limit override without an own stop, with automatic mail %s',
    (mail) => {
      const facts = new CurrentProviderLimitFacts()
      const life = {}
      facts.begin('idle', life, 'claude', false)
      expect(facts.block('idle', life, 'claude', false, mail, AT)).toEqual(clear)
      expect(facts.block('recorded', null, 'claude', false, mail, AT)).toEqual(clear)
      expect(facts.block('never-run', {}, 'claude', false, mail, AT)).toEqual(clear)
      expect(facts.hold('claude', false, AT)).toEqual(unavailable)
      facts.observe('idle', life, 'claude', { type: 'turn', state: 'completed' }, AT)
      expect(facts.block('idle', life, 'claude', false, mail, AT)).toEqual(clear)
      facts.invalidate()
      expect(facts.block('idle', life, 'claude', false, mail, AT + 1)).toEqual(clear)
    },
  )

  it('keeps unavailable specific to an own stopped episode while the reading is unknown', () => {
    const { facts, life } = stopped()
    facts.invalidate()
    expect(facts.block('A', life, 'claude', false, false, AT)).toEqual(unavailable)
    expect(facts.block('A', {}, 'claude', false, false, AT)).toEqual(clear)
    expect(facts.block('A', life, 'codex', false, false, AT)).toEqual(clear)
    facts.prepare(walk([wall(null)]), AT)
    expect(facts.block('A', life, 'claude', false, false, AT)).toEqual({
      status: 'current',
      value: { provider: 'claude', resetsAt: null },
    })
    facts.observe('A', life, 'claude', { type: 'turn', state: 'completed' }, AT + 1)
    expect(facts.block('A', life, 'claude', false, true, AT + 1)).toEqual(clear)
  })

  it('never turns a display-only poll into a gate decision', () => {
    const facts = new CurrentProviderLimitFacts()
    facts.prepare(walk([wall(AT + 20_000)]), AT)
    expect(facts.hold('claude', false, AT)).toEqual(unavailable)
    facts.gate('claude', AT + 20_000, AT)
    facts.prepare(walk([]), AT + 1)
    expect(facts.hold('claude', false, AT + 1)).toMatchObject({ value: { resetsAt: AT + 20_000 } })
    facts.invalidate()
    facts.prepare(walk([]), AT + 2)
    expect(facts.hold('claude', false, AT + 2)).toEqual(unavailable)
  })

  it('keeps an omitted turn window and reset unknown without requiring a preceding error', () => {
    const facts = new CurrentProviderLimitFacts()
    const life = {}
    facts.begin('A', life, 'claude', true)
    facts.observe(
      'A',
      life,
      'claude',
      { type: 'turn', state: 'failed', limit: { provider: 'claude' } },
      AT,
    )
    facts.prepare(walk([wall(null, '')]), AT)
    facts.gate('claude', null, AT)
    expect(facts.block('A', life, 'claude', false, false, AT)).toEqual({
      status: 'current',
      value: { provider: 'claude', resetsAt: null },
    })
    expect(facts.hold('claude', false, AT)).toEqual(clear)
  })

  it('requires an own unknown-reset episode rather than an unrelated global wall', () => {
    const { facts, life } = stopped()
    const other = {}
    facts.begin('B', other, 'claude', true)
    expect(facts.block('A', life, 'claude', false, false, AT)).toEqual({
      status: 'current',
      value: { provider: 'claude', resetsAt: null },
    })
    expect(facts.block('B', other, 'claude', false, false, AT)).toEqual(clear)
    expect(facts.block('recorded', null, 'claude', false, false, AT)).toEqual(clear)
    expect(facts.hold('claude', false, AT)).toEqual(clear)
  })

  it('uses the unchanged global maximum finite reset and exempts the actual person origin', () => {
    const facts = new CurrentProviderLimitFacts()
    facts.prepare(walk([wall(null), wall(AT + 10_000, 'short'), wall(AT + 20_000, 'long')]), AT)
    facts.gate('claude', AT + 20_000, AT)
    const held = {
      status: 'current',
      value: { is: 'provider-limit', provider: 'claude', resetsAt: AT + 20_000 },
    }
    expect(facts.hold('claude', false, AT)).toEqual(held)
    expect(facts.hold('claude', true, AT)).toEqual(clear)
    expect(facts.block('unrelated', null, 'claude', false, true, AT)).toEqual({
      status: 'current',
      value: { provider: 'claude', resetsAt: AT + 20_000 },
    })
  })

  it('does not retire an episode just because a requested start temporarily takes precedence', () => {
    const { facts, life } = stopped()
    expect(facts.block('A', life, 'claude', true, false, AT)).toEqual(clear)
    expect(facts.block('A', life, 'claude', false, false, AT)).toMatchObject({
      status: 'current',
      value: { resetsAt: null },
    })
    facts.observe('A', life, 'claude', { type: 'status', state: 'working' }, AT)
    expect(facts.block('A', life, 'claude', false, false, AT)).toMatchObject({
      value: { resetsAt: null },
    })
  })

  it('retires the unknown stop on real output and never borrows the global wall to revive it', () => {
    const { facts, life } = stopped()
    facts.observe(
      'A',
      life,
      'claude',
      { type: 'assistant_delta', text: 'actual new words' },
      AT + 1,
    )
    expect(facts.block('A', life, 'claude', false, false, AT + 1)).toEqual(clear)
  })

  it('suppresses the primary phase during a person turn while automatic words keep their finite reason', () => {
    const { facts, life } = stopped()
    facts.prepare(walk([wall(AT + 20_000)]), AT)
    facts.gate('claude', AT + 20_000, AT)
    expect(facts.block('A', life, 'claude', true, true, AT)).toEqual(clear)
    expect(facts.hold('claude', false, AT)).toMatchObject({ value: { resetsAt: AT + 20_000 } })
    expect(facts.hold('claude', true, AT)).toEqual(clear)
    expect(facts.block('A', life, 'claude', false, true, AT)).toMatchObject({
      value: { resetsAt: AT + 20_000 },
    })
  })

  it('keeps the failed ending of a recognized limit, then supersedes it on a different ending', () => {
    const { facts, life } = stopped()
    facts.observe('A', life, 'claude', { type: 'turn', state: 'failed' }, AT + 1)
    expect(facts.block('A', life, 'claude', false, false, AT + 1)).toMatchObject({
      value: { resetsAt: null },
    })
    facts.observe('A', life, 'claude', { type: 'turn', state: 'failed' }, AT + 2)
    expect(facts.block('A', life, 'claude', false, false, AT + 2)).toEqual(clear)
  })

  it.each(['rowsUnread', 'ledgersSkipped'] as const)(
    'does not prove an own stop across incomplete %s coverage',
    (field) => {
      const { facts, life } = stopped()
      facts.invalidate()
      facts.prepare({ ...walk([wall(null)]), [field]: 1 }, AT)
      expect(facts.block('A', life, 'claude', false, false, AT)).toEqual(unavailable)
      expect(facts.hold('claude', false, AT)).toEqual(unavailable)
      facts.prepare({ ...walk([wall(AT + 20_000)]), [field]: 1 }, AT)
      facts.gate('claude', AT + 20_000, AT)
      expect(facts.hold('claude', false, AT)).toMatchObject({ value: { resetsAt: AT + 20_000 } })
      expect(facts.hold('claude', true, AT)).toEqual(clear)
    },
  )

  it('keeps the own stop until the limits are read again, and looks at it when its end has passed', () => {
    const { facts, life } = stopped()
    const says = (now: number) => facts.block('A', life, 'claude', false, false, now)
    facts.toBeReadAgain()
    expect(says(AT + 1)).toEqual({
      status: 'current',
      value: { provider: 'claude', resetsAt: null },
    })

    // The turn's ending names the limit without its end: what was said before of the end stands.
    facts.observe(
      'A',
      life,
      'claude',
      {
        type: 'error',
        message: `claude is rate-limited (five_hour); resets ${new Date(AT + 50_000).toISOString()}`,
        fatal: false,
      },
      AT + 1,
    )
    facts.observe(
      'A',
      life,
      'claude',
      { type: 'turn', state: 'failed', limit: { provider: 'claude', window: 'five_hour' } },
      AT + 1,
    )
    expect(says(AT + 2)).toMatchObject({ value: { resetsAt: AT + 50_000 } })
  })

  it('keeps the end a reading knew, and does not doubt a stop named after a failed reading', () => {
    const { facts, life } = stopped()
    const says = (now: number) => facts.block('A', life, 'claude', false, false, now)
    // The end that a reading knew stands too, and past it nobody knows until the next one.
    facts.prepare(walk([wall(AT + 100)]), AT + 2)
    facts.toBeReadAgain()
    expect(says(AT + 3)).toMatchObject({ value: { resetsAt: AT + 100 } })
    expect(facts.nextChange(AT + 3)).toBe(AT + 100)
    expect(says(AT + 100)).toEqual(unavailable)

    // A stop named after a failed reading is not doubted by it.
    facts.invalidate()
    expect(says(AT + 4)).toEqual(unavailable)
    facts.observe(
      'A',
      life,
      'claude',
      { type: 'turn', state: 'failed', limit: { provider: 'claude', resetsAt: AT + 900 } },
      AT + 5,
    )
    expect(says(AT + 6)).toMatchObject({ value: { resetsAt: AT + 900 } })
  })

  it.each([
    ['its provider named', false],
    ['a reading knew', true],
  ])(
    'takes a refusal after an end that %s for a new stop, with no end of its own',
    (_which, read) => {
      const facts = new CurrentProviderLimitFacts()
      const life = {}
      const says = (now: number) => facts.block('A', life, 'codex', false, false, now)
      const refused = (at: number, resetsAt?: number) =>
        facts.observe(
          'A',
          life,
          'codex',
          {
            type: 'turn',
            state: 'failed',
            limit: {
              provider: 'codex',
              window: 'five_hour',
              ...(resetsAt === undefined ? {} : { resetsAt }),
            },
          },
          at,
        )
      facts.begin('A', life, 'codex', true)
      refused(AT, read ? undefined : AT + 100)
      if (read) {
        facts.prepare(walk([{ ...wall(AT + 100), provider: 'codex' }]), AT + 1)
        facts.toBeReadAgain()
      }
      // Refused again before the end: that end still stands.
      refused(AT + 50)
      expect(says(AT + 60)).toMatchObject({ value: { resetsAt: AT + 100 } })

      refused(AT + 200)
      const stopped = { status: 'current', value: { provider: 'codex', resetsAt: null } }
      expect(says(AT + 201)).toEqual(stopped)
      // A reading that never knew the new stop does not lift it either.
      facts.prepare(walk([]), AT + 202)
      expect(says(AT + 202)).toEqual(stopped)
    },
  )

  it('publishes unavailability after invalidation or failure without a false clear', () => {
    const { facts, life } = stopped()
    facts.invalidate()
    expect(facts.block('A', life, 'claude', false, false, AT)).toEqual(unavailable)
    expect(facts.hold('claude', false, AT)).toEqual(unavailable)
    facts.prepare(walk([wall(null)]), AT)
    expect(facts.block('A', life, 'claude', false, false, AT)).toMatchObject({
      value: { resetsAt: null },
    })
  })

  it('does not declare clear when expiry can reveal a discarded older wall', () => {
    const facts = new CurrentProviderLimitFacts()
    facts.prepare(walk([wall(AT + 100)]), AT)
    facts.gate('claude', AT + 100, AT)
    expect(facts.hold('claude', false, AT + 99)).toMatchObject({ value: { resetsAt: AT + 100 } })
    expect(facts.hold('claude', false, AT + 100)).toEqual(unavailable)
    facts.prepare(walk([wall(null)]), AT + 100)
    expect(facts.hold('claude', false, AT + 100)).toEqual(unavailable)
    facts.gate('claude', null, AT + 100)
    expect(facts.hold('claude', false, AT + 100)).toEqual(clear)
  })

  it('does not let a clear episode revive from a later unrelated provider wall', () => {
    const { facts, life } = stopped()
    facts.prepare(walk([]), AT + 1)
    expect(facts.block('A', life, 'claude', false, false, AT + 1)).toEqual(clear)
    facts.prepare(walk([{ ...wall(null), at: AT + 2 }]), AT + 2)
    expect(facts.block('A', life, 'claude', false, false, AT + 2)).toEqual(clear)
  })

  it('declines episodes from an older life and does not invent stopped history after a restart', () => {
    const { facts, life } = stopped()
    const renewed = {}
    facts.begin('A', renewed, 'claude', false)
    facts.observe('A', life, 'claude', { type: 'assistant_delta', text: 'late old output' }, AT + 1)
    expect(facts.block('A', renewed, 'claude', false, false, AT + 1)).toEqual(clear)
    facts.signInChanged(['A'])
    expect(facts.block('A', renewed, 'claude', false, false, AT + 1)).toEqual(clear)
    facts.observe(
      'A',
      renewed,
      'claude',
      { type: 'assistant_delta', text: 'new life output' },
      AT + 2,
    )
    expect(facts.block('A', renewed, 'claude', false, false, AT + 2)).toEqual(clear)
  })

  it('copies prepared evidence and rejects clock reversal', () => {
    const { facts, life } = stopped()
    const rows = [{ ...wall(AT + 20_000) }]
    facts.prepare(walk(rows), AT)
    rows[0]!.resetsAt = AT + 10
    expect(facts.block('A', life, 'claude', false, false, AT)).toMatchObject({
      value: { resetsAt: AT + 20_000 },
    })
    expect(facts.block('A', life, 'claude', false, false, AT - 1)).toEqual(unavailable)
  })
  it('does not revive an expired snapshot when the clock later moves backwards', () => {
    const { facts, life } = stopped()
    facts.prepare(walk([wall(AT + 100)]), AT)
    facts.gate('claude', AT + 100, AT)
    facts.expire(AT + 100)
    expect(facts.block('A', life, 'claude', false, false, AT + 99)).toEqual(unavailable)
    expect(facts.hold('claude', false, AT + 99)).toEqual(unavailable)
  })

  it('does not erase an unconfirmed turn-only stop just because the error population is empty', () => {
    const facts = new CurrentProviderLimitFacts(),
      life = {}
    facts.begin('A', life, 'claude', true)
    facts.observe(
      'A',
      life,
      'claude',
      { type: 'turn', state: 'failed', limit: { provider: 'claude' } },
      AT,
    )
    facts.prepare(walk([]), AT + 1)
    const stoppedStill = { status: 'current', value: { provider: 'claude', resetsAt: null } }
    expect(facts.block('A', life, 'claude', false, false, AT + 1)).toEqual(stoppedStill)

    // Another account taking work says nothing of this one; this account taking work lifts it.
    facts.bindAccount('A', life, 'fern-account')
    for (const [other, account, says] of [
      ['B', 'willow-account', stoppedStill],
      ['C', 'fern-account', clear],
    ] as const) {
      const theirs = {}
      facts.begin(other, theirs, 'claude', true, account)
      facts.observe(other, theirs, 'claude', { type: 'turn', state: 'completed' }, AT + 2)
      expect(facts.block('A', life, 'claude', false, false, AT + 2)).toEqual(says)
    }
  })

  it('does not borrow a discarded older wall for a newer own stopped episode', () => {
    const { facts, life } = stopped()
    facts.prepare(walk([wall(AT + 100)]), AT)
    facts.expire(AT + 100)
    facts.prepare(walk([{ ...wall(null), at: AT - 1 }]), AT + 100)
    expect(facts.block('A', life, 'claude', false, false, AT + 100)).toEqual(unavailable)
  })
})
