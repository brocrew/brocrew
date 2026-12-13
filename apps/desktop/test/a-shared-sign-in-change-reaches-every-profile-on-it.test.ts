import { RecordingSink, fixtureHostPaths } from './lib/host-fixture'
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { usageKeptIn } from '../src/main/provider-usage-file'
import {
  type KeptAccounts,
  providerAccountsFile,
  readKeptAccounts,
  writeKeptAccounts,
} from '../src/main/providers/claude/account-record'
import { ProviderDouble, anOpenGate } from './lib/provider-double'
import { hostsOverAScratchDatabase, providerConfigOf } from './lib/hosts-over-a-scratch-database'

/**
 * # A shared sign-in's change reaches every profile on it, and nothing else
 *
 * Every Codex profile in a workspace runs on the workspace's one sign-in, unless it runs on an API
 * key. A conversation's sign-in tag names the account it started on; a key, or an account it cannot
 * name, has none.
 *
 *  - **§1 · usage**: a reading from a life older than the one whose readings are held, on another
 *    account, is not taken, whichever profile it is in, and a reading with no tag between them
 *    does not reopen the door to it. What a restart reads back is unchanged.
 *  - **§2 · a reported move**: it marks the reporter and the lives on the old account that started
 *    strictly before it, in every profile; never a life on another account, one begun at the same
 *    clock reading or later, a life on a key or on an account nobody can name, nor what their
 *    recorded limits say, and never through a local sign-in or re-copy signal.
 *
 * Fake handles, tags and readings only: no provider, credential, home or network is touched.
 */

const HOUR = 60 * 60_000
const WEEK = 7 * 24 * HOUR
const OLD = 'native-account:fictional-old'
const NEW = 'native-account:fictional-new'

interface Life {
  readonly id: string
  readonly handle: FakeSessionHandle
  readonly lifeSince: number
}

describe('a shared sign-in’s change reaches every profile on it, and nothing else', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-shared-sign-in-')
  let host: RuntimeHost
  let window: RecordingSink
  let handles: FakeSessionHandle[]
  let clock: number
  let counter = 0

  const keptAccounts = () => ({
    read: () => readKeptAccounts(providerAccountsFile(scratch.dir)),
    write: (accounts: KeptAccounts) =>
      writeKeptAccounts(providerAccountsFile(scratch.dir), accounts),
  })
  const hostOn = (): RuntimeHost => {
    const issued = new FakeProviderSessions()
    return scratch.host({
      ...fixtureHostPaths(() => scratch.dir),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, issued, anOpenGate()),
      newSessionId: () => `sess_${String(++counter)}`,
      now: () => clock,
      usageKept: usageKeptIn(scratch.db),
      accountsKept: keptAccounts(),
      readProviderConfig: providerConfigOf('CODEX_HOME', 'm'),
    })
  }

  beforeEach(() => {
    window = new RecordingSink(sinkOwnerId({ id: 1 }))
    handles = []
    clock = Date.UTC(2026, 10, 30, 3, 0)
    host = hostOn()
  })

  const pump = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  }
  /** A Codex life in `profileId`, started now on `tag` (null: a key, or an account it cannot name). */
  const lifeOn = async (profileId: string, tag: string | null, advance = true): Promise<Life> => {
    if (advance) clock += 1_000
    const lifeSince = clock
    const { sessionId } = await host.createSession(
      {
        provider: 'codex',
        profileId,
        connectionId: 'codex:sign-in',
        model: 'fake-codex-a',
        cwd: scratch.dir,
      },
      window,
    )
    const handle = handles.at(-1)!
    Object.assign(handle, { signInTag: () => tag })
    return { id: sessionId, handle, lifeSince }
  }
  const reading = async (life: Life, window: string, usedPercent: number | null): Promise<void> => {
    clock += 1_000
    life.handle.simulateProviderUsage([
      { window, usedPercent, resetsAt: usedPercent === null ? null : clock + WEEK },
    ])
    await pump()
  }
  const figures = (): Record<string, number | null> =>
    Object.fromEntries(host.providerUsage().codex.map((one) => [one.window, one.usedPercent]))
  const marked = (life: Life): boolean => {
    const slots = (
      host as unknown as {
        slots: Map<string, { session: { id: string; runsOnAnOlderLogin?: true } | null }>
      }
    ).slots
    return [...slots.values()].some(
      (slot) => slot.session?.id === life.id && slot.session.runsOnAnOlderLogin === true,
    )
  }
  /** `reporter`'s turn gate found the sign-in it started on, `oldTag`, moved. */
  const itReportsAMove = (reporter: Life, oldTag: string | null): void => {
    ;(
      host as unknown as {
        aSignInChanged(
          provider: Provider,
          lifeSince: number,
          oldTag: string | null,
          reporter: string,
        ): void
      }
    ).aSignInChanged('codex', reporter.lifeSince, oldTag, reporter.id)
  }

  describe('§1 · usage', () => {
    it('an older life on the account before, in another profile, does not replace what a newer one read', async () => {
      const older = await lifeOn('willow', OLD)
      const newer = await lifeOn('fern', NEW)
      await reading(newer, 'a 7-day window', 30)
      await reading(older, 'a 7-day window', 90)
      expect(figures()).toEqual({ 'a 7-day window': 30 })
    })

    it('a reading with no tag between them does not let the late old one in', async () => {
      const older = await lifeOn('willow', OLD)
      const newer = await lifeOn('fern', NEW)
      const onAKey = await lifeOn('hazel', null)
      await reading(newer, 'a 7-day window', 30)
      await reading(onAKey, 'a 5-hour window', 12)
      await reading(older, 'a 7-day window', 90)
      expect(figures()['a 7-day window']).toBe(30)
    })

    it('a restart does not take figures read with no tag as the tagged account’s', async () => {
      const newer = await lifeOn('fern', NEW)
      const onAKey = await lifeOn('hazel', null)
      await reading(newer, 'a 5-hour window', 10)
      await reading(onAKey, 'a 7-day window', 50)
      await host.closeAll()
      clock += 25 * 60_000
      host = hostOn()
      const again = await lifeOn('fern', NEW)
      await reading(again, 'a 7-day window', null)
      expect(figures()).toEqual({ 'a 7-day window': null })
    })
  })

  describe('§3 · mail a usage refusal held, when a sign-in change is reported', () => {
    /** Words a provider refused for its usage limit, held for `id` (live: in its mailbox; else at a stop). */
    const holdMail = (
      id: string,
      provider: Provider,
      profileId: string,
      lifeSince: number,
    ): object => {
      const message = { authorship: {}, retryAfterUsageRefusal: { account: null, at: 0 } }
      const inner = host as unknown as {
        usageRefusedMail: Map<string, { provider: Provider; profileId: string; lifeSince: number }>
        heldAtAStop: Map<string, unknown[]>
        slots: Map<string, { session: { mailbox: unknown[] } | null }>
        flushQueued: () => void
        finalizeAndArchive: { startToSendWhatItHeld: () => void }
      }
      inner.flushQueued = () => undefined
      inner.finalizeAndArchive.startToSendWhatItHeld = () => undefined
      inner.usageRefusedMail.set(id, { provider, profileId, lifeSince })
      const live = inner.slots.get(id)?.session
      if (live) live.mailbox.push(message)
      else inner.heldAtAStop.set(id, [message])
      return message
    }
    const held = (message: object): boolean => 'retryAfterUsageRefusal' in message

    it('live mail on the old account in another profile is released, and live mail on another account is not', async () => {
      const onOld = await lifeOn('fern', OLD)
      const onNew = await lifeOn('hazel', NEW)
      const reporter = await lifeOn('willow', OLD)
      const oldMail = holdMail(onOld.id, 'codex', 'fern', onOld.lifeSince)
      const newMail = holdMail(onNew.id, 'codex', 'hazel', onNew.lifeSince)
      itReportsAMove(reporter, OLD)
      expect(held(oldMail)).toBe(false)
      expect(held(newMail)).toBe(true)
    })

    it('stopped Codex mail in another profile goes: nothing else would ever wake a stopped conversation', async () => {
      const reporter = await lifeOn('willow', OLD)
      const stopped = holdMail('sess_stopped', 'codex', 'fern', reporter.lifeSince - 500)
      itReportsAMove(reporter, OLD)
      expect(held(stopped)).toBe(false)
    })

    it('stopped Codex mail goes when the reporter cannot name the account it left', async () => {
      const reporter = await lifeOn('willow', null)
      const stopped = holdMail('sess_stopped_unnamed', 'codex', 'fern', reporter.lifeSince - 500)
      itReportsAMove(reporter, null)
      expect(held(stopped)).toBe(false)
    })

    it('stopped Codex mail from a life that began after the change stays held', async () => {
      const reporter = await lifeOn('willow', OLD)
      const stopped = holdMail('sess_stopped_later', 'codex', 'fern', reporter.lifeSince + 500)
      itReportsAMove(reporter, OLD)
      expect(held(stopped)).toBe(true)
    })

    it('live mail stays held when the reporter cannot name the account it left', async () => {
      const recipient = await lifeOn('willow', OLD)
      const reporter = await lifeOn('willow', null)
      const mail = holdMail(recipient.id, 'codex', 'willow', recipient.lifeSince)
      itReportsAMove(reporter, null)
      expect(held(mail)).toBe(true)
    })

    it('stopped Claude mail still goes: its sign-in change reaches every life', async () => {
      const stopped = holdMail('sess_stopped_claude', 'claude', 'fern', clock - 500)
      ;(
        host as unknown as {
          aSignInChanged(
            provider: Provider,
            lifeSince: number,
            oldTag: null,
            reporter: string,
          ): void
        }
      ).aSignInChanged('claude', clock, null, 'sess_reporter')
      expect(held(stopped)).toBe(false)
    })
  })

  describe('§2 · a reported move', () => {
    it('it marks the lives on the old account in every profile, and not one on the new account', async () => {
      const elsewhereOld = await lifeOn('fern', OLD)
      const reporter = await lifeOn('willow', OLD)
      const elsewhereNew = await lifeOn('fern', NEW)
      itReportsAMove(reporter, OLD)
      expect(marked(reporter)).toBe(true)
      expect(marked(elsewhereOld)).toBe(true)
      expect(marked(elsewhereNew)).toBe(false)
    })

    it('a life begun at the same clock reading as the reporter is left to its own check', async () => {
      const reporter = await lifeOn('willow', OLD)
      const sameMoment = await lifeOn('fern', OLD, false)
      itReportsAMove(reporter, OLD)
      expect(marked(reporter)).toBe(true)
      expect(marked(sameMoment)).toBe(false)
    })

    it('a life that started on the same account after the reporter is left to its own check', async () => {
      const reporter = await lifeOn('willow', OLD)
      await lifeOn('fern', NEW)
      const backOnIt = await lifeOn('willow', OLD)
      itReportsAMove(reporter, OLD)
      expect(marked(backOnIt)).toBe(false)
    })

    it('lives on a key, or on an account nobody can name, keep their usage and their recorded limit', async () => {
      const onAKey = await lifeOn('hazel', null)
      const unnamed = await lifeOn('fern', null)
      await reading(onAKey, 'a 7-day window', 40)
      const wall = `codex is rate-limited (weekly) — the turn may stall until it resets; resets ${new Date(clock + WEEK).toISOString()}`
      scratch.store.create({
        id: 'sess_wall',
        provider: 'codex',
        cwd: scratch.dir,
        approvalMode: 'ask',
        profileId: 'hazel',
      })
      scratch.store.append('sess_wall', 0, { type: 'error', message: wall, fatal: false }, clock)
      const recorded = () =>
        host
          .limitsForAPerson()
          .rows.filter((row) => row.said === wall && row.standing === 'stopped')
      expect(recorded()).toHaveLength(1)
      const reporter = await lifeOn('willow', OLD)
      itReportsAMove(reporter, OLD)
      expect(marked(onAKey)).toBe(false)
      expect(marked(unnamed)).toBe(false)
      expect(figures()).toEqual({ 'a 7-day window': 40 })
      expect(recorded()).toHaveLength(1)
    })

    it('a sign-in or re-copy in one profile still marks only that profile’s lives', async () => {
      const here = await lifeOn('willow', OLD)
      const there = await lifeOn('fern', OLD)
      ;(
        host as unknown as { providerLoginChanged(provider: Provider, profileId?: string): void }
      ).providerLoginChanged('codex', 'willow')
      expect(marked(here)).toBe(true)
      expect(marked(there)).toBe(false)
    })
  })
})
