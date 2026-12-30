import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it, vi } from 'vitest'
import { writeProfileExecution } from '../src/main/profile-execution-file'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { type RuntimeHost } from '../src/main/runtime/runtime-host'
import { acceptedGive as accepted, callAs as call } from './helpers/a-service-world'
import {
  installServiceTakesFixture,
  handedOver,
  handedOverIn,
  piecesOf,
  stateOf,
  world,
} from './helpers/a-service-takes-fixture'

/**
 * A service takes one piece at a time: when the row holding its next brief can't be read, and at a
 * restart. Split from `a-service-takes-one-piece-at-a-time.test.ts` with the same describe name, so
 * every test name is unchanged.
 */

describe('a service takes one piece at a time', () => {
  installServiceTakesFixture()

  describe('when the row that holds its next brief can’t be written', () => {
    /** Which rows can't be written. */
    interface Fails {
      when: (conversation: string, event: TranscriptEvent) => boolean
    }
    /** The store, but its rows that `fails` names can't be written: the disk is full for them. */
    const aStoreThatFails = (fails: Fails): SessionStore =>
      new Proxy(world.store, {
        get(target, key, receiver) {
          if (key === 'append') {
            return (...args: Parameters<SessionStore['append']>) => {
              const [conversation, , event] = args
              if (fails.when(conversation, event)) throw new Error('the disk is full')
              target.append(...args)
            }
          }
          const value: unknown = Reflect.get(target, key, receiver)
          return typeof value === 'function'
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value
        },
      })
    const nothing: Fails['when'] = () => false
    /** The words each turn handed the service's provider. */
    const sentToTheService = (): string[] =>
      world.sent.filter((one) => one.as === 'browser-driver').map((one) => one.words)
    /** A running service on its first piece, stalled, with a second queued behind it. */
    const aSecondBriefAfterTheFirst = async (fails: Fails) => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      world.store.setDefaultApprovalMode('auto')
      const host = world.aHost({ store: aStoreThatFails(fails) })
      const caller = await world.aPersonOpens(host, 'caller')
      const one = accepted(
        await world.gives(host, caller, 'browser-driver', { brief: 'the first brief' }),
      )
      await vi.waitFor(() => {
        expect(stateOf(one.owner, one.piece)).toBe('stalled')
      })
      const two = accepted(
        await world.gives(host, caller, 'browser-driver', { brief: 'the second brief' }),
      )
      return { host, one, two }
    }

    it('hands nothing over when a running service can’t record the brief it would take', async () => {
      const fails: Fails = { when: nothing }
      const { host, one, two } = await aSecondBriefAfterTheFirst(fails)
      const runs = (): boolean =>
        (host as unknown as { slots: Map<string, { session: unknown }> }).slots.get(one.owner)
          ?.session != null
      expect(runs()).toBe(true)
      fails.when = (conversation, event) =>
        conversation === one.owner && event.type === 'message_queued'
      const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await call(host, one.owner, 'reply_to_parent', {
        piece: one.label,
        outcome: 'done',
        summary: 'Booked.',
      })
      await new Promise((settle) => setTimeout(settle, 200))
      // The failed brief is reported; the session is still eligible for a later write.
      const saidNoLonger = quiet.mock.calls.some((said) =>
        String(said[0]).includes('runtime write failed:'),
      )
      quiet.mockRestore()
      expect(saidNoLonger).toBe(true)
      expect(sentToTheService().filter((words) => words.includes('the first brief'))).toHaveLength(
        1,
      )
      expect(sentToTheService().filter((words) => words.includes('the second brief'))).toEqual([])
      expect(stateOf(one.owner, two.piece)).toBe('waiting')
    })

    it('…while one that records it hands it over, once', async () => {
      const { host, one, two } = await aSecondBriefAfterTheFirst({ when: nothing })
      await call(host, one.owner, 'reply_to_parent', {
        piece: one.label,
        outcome: 'done',
        summary: 'Booked.',
      })
      await handedOver(one.owner, two.piece)
      await new Promise((settle) => setTimeout(settle, 100))
      expect(sentToTheService().filter((words) => words.includes('the second brief'))).toHaveLength(
        1,
      )
    })

    it('…and a notice left waiting by a person’s stop does not keep the next brief from it', async () => {
      const { host, one, two } = await aSecondBriefAfterTheFirst({ when: nothing })
      const { store } = world
      const stop = { type: 'work_interrupted', by: 'a-person' } as const
      store.append(one.owner, store.nextOrdinal(one.owner), stop, world.clock++)
      const { ledgerWrites } = host as unknown as {
        ledgerWrites: { keepsNotice(id: string, words: string, now: object): Promise<boolean> }
      }
      const words = 'The pots are watered.'
      expect(await ledgerWrites.keepsNotice(one.owner, words, { paused: true })).toBe(true)
      await call(host, one.owner, 'reply_to_parent', {
        piece: one.label,
        outcome: 'done',
        summary: 'Booked.',
      })
      await handedOver(one.owner, two.piece)
      await vi.waitFor(() => {
        expect(sentToTheService().join()).toMatch(/The pots are watered\.[^]*the second brief/)
      })
    })

    it('starts nothing when a stopped service can’t record the brief it would take', async () => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const fails: Fails = { when: nothing }
      const host = world.aHost({ store: aStoreThatFails(fails) })
      const caller = await world.aPersonOpens(host, 'caller')
      fails.when = (conversation, event) =>
        conversation !== caller && event.type === 'message_queued'
      const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const one = accepted(await world.gives(host, caller, 'browser-driver'))
      await new Promise((settle) => setTimeout(settle, 200))
      quiet.mockRestore()
      expect(world.startedAs).not.toContain('browser-driver')
      expect(stateOf(one.owner, one.piece)).toBe('waiting')
    })
  })

  describe('at a restart', () => {
    /** Queue left at a stop, with first brief held or interrupted. */
    const aQueueLeftBehind = (
      held:
        | 'nothing'
        | 'for-its-next-start'
        | 'by-a-life-a-crash-cut'
        | 'after-a-note'
        | 'sent-before-its-turn',
      /** A caller a person opened and that has stopped since; else one recorded that never ran. */
      callerThatRan?: string,
      /** Another caller a person opened, and that has stopped since, gives the second piece. */
      other?: string,
    ): { service: string; pieces: readonly string[]; caller: string } => {
      const svc = world.anAgent('browser-driver', 'nothing kept')
      const caller = callerThatRan ?? 'sess_the_caller'
      if (callerThatRan === undefined) {
        world.anAgent('caller', 'nothing kept')
        world.store.create({
          id: caller,
          provider: 'claude',
          cwd: world.folder,
          approvalMode: 'ask',
          profileId: 'caller',
        })
      }
      const service = 'sess_the_service'
      world.store.create({
        id: service,
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'auto',
        profileId: 'browser-driver',
        service: true,
        connectionId: 'claude:sign-in',
        model: 'fake-claude-a',
      })
      writeProfileExecution(world.db, {
        profiles: {
          [svc.id]: {
            kind: 'service',
            identityCreatedAt: svc.createdAt,
            serviceConversation: service,
          },
        },
      })
      const root = world.store.rootOf(caller)
      if (root === null) throw new Error('the caller owns no root')
      if (held === 'by-a-life-a-crash-cut' || held === 'sent-before-its-turn') {
        world.store.append(
          service,
          world.store.nextOrdinal(service),
          { type: 'launched' },
          world.clock++,
        )
      }
      const pieces = [1, 2].map((number) => {
        const piece = `work_queued_${String(number)}`
        const givenBy = number === 2 && other !== undefined ? other : caller
        const under = world.store.rootOf(givenBy)
        if (under === null) throw new Error('the caller owns no root')
        world.store.recordGive(
          {
            piece,
            parent: under.piece,
            number,
            owner: service,
            givenBy,
            title: `Piece ${String(number)}`,
            brief: `do piece ${String(number)}`,
            folder: null,
            inputs: [],
          },
          world.store.nextOrdinal(service),
          {
            type: 'work_given',
            piece,
            label: `${under.label}.${String(number)}`,
            parent: under.piece,
            givenBy,
            title: `Piece ${String(number)}`,
            brief: `do piece ${String(number)}`,
            messageId: `msg_queued_${String(number)}`,
          },
          world.clock++,
        )
        return piece
      })
      if (held === 'after-a-note') {
        world.store.append(
          service,
          world.store.nextOrdinal(service),
          {
            type: 'message_queued',
            messageId: 'msg_a_note',
            kind: 'notice',
            text: 'a note held for its next start',
            forItsNextStart: true,
          },
          world.clock++,
        )
      }
      if (held !== 'nothing') {
        world.store.append(
          service,
          world.store.nextOrdinal(service),
          {
            type: 'message_queued',
            messageId: 'msg_queued_1',
            kind: 'work',
            text: 'do piece 1',
            piece: 'work_queued_1',
            label: `${root.label}.1`,
            ...(held === 'by-a-life-a-crash-cut' || held === 'sent-before-its-turn'
              ? {}
              : { forItsNextStart: true as const }),
          },
          world.clock++,
        )
      }
      if (held === 'sent-before-its-turn') {
        world.store.append(
          service,
          world.store.nextOrdinal(service),
          {
            type: 'message_unqueued',
            messageId: 'msg_queued_1',
            reason: 'sent',
          } as TranscriptEvent,
          world.clock++,
        )
      }
      return { service, pieces, caller }
    }

    it.each([false, true])(
      'starts the oldest piece of a queue nothing was on (deferred %s)',
      async (deferred) => {
        const { service, pieces } = aQueueLeftBehind('nothing')
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const next = world.aHost({ deferStartupUntilFirstList: deferred })
        if (deferred) await next.listConversations()
        await handedOver(service, pieces[0] ?? '')
        info.mockRestore()
        expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')
        expect(handedOverIn(service)).toEqual([pieces[0]])
      },
    )

    it.each([false, true])(
      'hands over a brief held for its next start, which never reached it (deferred %s)',
      async (deferred) => {
        const { service, pieces } = aQueueLeftBehind('for-its-next-start')
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const next = world.aHost({ deferStartupUntilFirstList: deferred })
        if (deferred) await next.listConversations()
        await handedOver(service, pieces[0] ?? '')
        info.mockRestore()
        expect(handedOverIn(service)).toEqual([pieces[0]])
        // The one held row was handed over; no second brief was queued for it.
        expect(world.ledger(service).filter((row) => row.type === 'message_queued')).toHaveLength(1)
      },
    )

    it('hands a brief held for its start over in a turn of its own, apart from words held before it', async () => {
      const { service, pieces } = aQueueLeftBehind('after-a-note')
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      world.aHost()
      await handedOver(service, pieces[0] ?? '')
      info.mockRestore()
      const turns = world.ledger(service).filter((row) => row.type === 'user_turn')
      expect(turns).toHaveLength(2)
      expect(turns.every((turn) => turn.type === 'user_turn' && turn.parts === undefined)).toBe(
        true,
      )
      expect(handedOverIn(service)).toEqual([pieces[0]])
    })

    it('launches nothing over a first launch cut before its provider named it, at this start or the next: the piece stalls, and its caller is told once', async () => {
      world.anAgent('caller', 'nothing kept')
      const before = world.aHost()
      const ran = await world.aPersonOpens(before, 'caller')
      await before.closeAll()
      const { service, pieces, caller } = aQueueLeftBehind('nothing', ran)
      const lost = 'claude-a-launch-that-was-cut'
      world.store.firstLaunchOf({ id: service, launchedAs: lost })
      const launchedAs = (): string | null =>
        (
          world.db
            .prepare('SELECT launched_as AS asked FROM provider_session WHERE id = ?')
            .get(service) as {
            asked: string | null
          }
        ).asked
      // Told as the waking tests count it: a stall notice sent, or held for the caller's next start.
      const told = (): number =>
        world
          .ledger(caller)
          .filter(
            (row) =>
              row.type === 'work_stall_told' ||
              (row.type === 'message_queued' &&
                ('report' in (row as object) || row.appNotice === 'a-work-wait-needs-attention')),
          ).length
      const quiet = [
        vi.spyOn(console, 'info').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
      ]
      world.aHost()
      await vi.waitFor(() => {
        expect(piecesOf(service)[0]).toMatchObject({
          state: 'stalled',
          stalledBecause: 'message_never_sent',
        })
      })
      await vi.waitFor(() => {
        expect(told()).toBe(1)
      })
      expect(launchedAs()).toBe(lost)
      expect(world.startedAs).not.toContain('browser-driver')
      expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')

      // The next start, after this one crashed: still nothing launched over it, and nothing said twice.
      world.aHost()
      await new Promise((settle) => setTimeout(settle, 200))
      for (const spy of quiet) spy.mockRestore()
      expect(launchedAs()).toBe(lost)
      expect(world.startedAs).not.toContain('browser-driver')
      expect(piecesOf(service)[0]).toMatchObject({
        state: 'stalled',
        stalledBecause: 'message_never_sent',
      })
      expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')
      expect(told()).toBe(1)
    })

    it('moves nothing where a row of its queue can’t be read', async () => {
      const { service } = aQueueLeftBehind('nothing')
      world.db
        .prepare(
          `UPDATE events SET payload = '{not json' WHERE session_id = ? AND type = ? AND payload LIKE ?`,
        )
        .run(service, 'work_given', '%work_queued_2%')
      const quiet = [
        vi.spyOn(console, 'info').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
      ]
      world.aHost()
      await new Promise((settle) => setTimeout(settle, 100))
      for (const spy of quiet) spy.mockRestore()
      expect(handedOverIn(service)).toEqual([])
      expect(world.startedAs).not.toContain('browser-driver')
    })

    it('never hands over again a brief a crash cut while it was held: that piece stalls, and the queue keeps', async () => {
      const { service, pieces } = aQueueLeftBehind('by-a-life-a-crash-cut')
      const quiet = [
        vi.spyOn(console, 'info').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
      ]
      world.aHost()
      await vi.waitFor(() => {
        expect(piecesOf(service)[0]).toMatchObject({
          state: 'stalled',
          stalledBecause: 'message_never_sent',
        })
      })
      await new Promise((settle) => setTimeout(settle, 50))
      for (const spy of quiet) spy.mockRestore()
      expect(handedOverIn(service)).toEqual([])
      expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')
      expect(world.startedAs).not.toContain('browser-driver')
    })

    describe('across a crash at each step of a handover, and the next start after it', () => {
      // ⚑ A give and its place in the queue are one write (`recordGive`): no crash falls between.
      /** Two callers a person opened, stopped since; the second gives the second piece. */
      const twoCallers = async (): Promise<{ first: string; other: string }> => {
        world.anAgent('caller', 'nothing kept')
        world.anAgent('other-caller', 'nothing kept')
        const before = world.aHost()
        const first = await world.aPersonOpens(before, 'caller')
        const other = await world.aPersonOpens(before, 'other-caller')
        await before.closeAll()
        return { first, other }
      }
      /** Stall notices a caller was sent, or that are held for its next start. */
      const told = (caller: string): number =>
        world
          .ledger(caller)
          .filter(
            (row) =>
              row.type === 'work_stall_told' ||
              (row.type === 'message_queued' &&
                ('report' in (row as object) || row.appNotice === 'a-work-wait-needs-attention')),
          ).length
      /** A start after a crash: a host with its own store, as the next launch has. */
      const afterACrash = (): RuntimeHost =>
        world.aHost({ store: createSessionStore(world.db, () => world.clock++) })
      /**
       * A person opens the callers again in `host`, as a giver hears of its stalled work once it
       * runs: with nothing else running in them, what they are told goes straight in.
       */
      const theyStart = async (host: RuntimeHost, callers: readonly string[]): Promise<void> => {
        for (const one of callers) await host.resumeSession(one, world.window)
      }
      const quietly = async (run: () => Promise<void>): Promise<void> => {
        const quiet = [
          vi.spyOn(console, 'info').mockImplementation(() => {}),
          vi.spyOn(console, 'warn').mockImplementation(() => {}),
        ]
        try {
          await run()
        } finally {
          for (const spy of quiet) spy.mockRestore()
        }
      }

      it('queued, not yet held: the first start hands it over once, under its own id, and the next start nothing', async () => {
        const { first, other } = await twoCallers()
        const { service, pieces, caller } = aQueueLeftBehind('nothing', first, other)
        await quietly(async () => {
          const host = world.aHost()
          const piece = pieces[0] ?? ''
          await handedOver(service, piece)
          await vi.waitFor(() => {
            expect(world.store.reconciliationReceipts(service, piece)).toContainEqual(
              expect.objectContaining({ step: 'holder', outcome: 'delivered' }),
            )
            expect(world.store.theOpenTurn(service)).toBeNull()
          })
          world.clock += 60 * 60_000
          await (
            host as unknown as { workReconciler: { run(holders: Set<string>): Promise<void> } }
          ).workReconciler.run(new Set([service]))
          await vi.waitFor(() => {
            expect(told(caller)).toBe(1)
          })
          await new Promise((settle) => setTimeout(settle, 100))
          await theyStart(afterACrash(), [caller, other])
          await new Promise((settle) => setTimeout(settle, 200))
        })
        expect(handedOverIn(service)).toEqual([pieces[0]])
        expect(
          world
            .ledger(service)
            .filter(
              (row) =>
                row.type === 'message_unqueued' &&
                row.reason === 'sent' &&
                world
                  .ledger(service)
                  .some(
                    (queued) =>
                      queued.type === 'message_queued' &&
                      queued.piece !== undefined &&
                      queued.messageId === row.messageId,
                  ),
            )
            .map((row) => (row.type === 'message_unqueued' ? row.messageId : null)),
        ).toEqual(['msg_queued_1'])
        expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')
        expect(told(caller)).toBe(1)
        expect(told(other)).toBe(0)
      })

      it('held, not yet handed over: never handed over, at this start or the next; it stalls, and only its caller is told, once', async () => {
        const { first, other } = await twoCallers()
        const { service, pieces, caller } = aQueueLeftBehind('by-a-life-a-crash-cut', first, other)
        await quietly(async () => {
          await theyStart(world.aHost(), [caller, other])
          await vi.waitFor(() => {
            expect(piecesOf(service)[0]).toMatchObject({
              state: 'stalled',
              stalledBecause: 'message_never_sent',
            })
          })
          await vi.waitFor(() => {
            expect(told(caller)).toBe(1)
          })
          await new Promise((settle) => setTimeout(settle, 100))
          await theyStart(afterACrash(), [caller, other])
          await new Promise((settle) => setTimeout(settle, 200))
        })
        expect(handedOverIn(service)).toEqual([])
        expect(world.startedAs).not.toContain('browser-driver')
        expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')
        expect(told(caller)).toBe(1)
        expect(told(other)).toBe(0)
      })

      it('handed over, before its turn was recorded: never handed over again, at this start or the next; it stalls, and only its caller is told, once', async () => {
        const { first, other } = await twoCallers()
        const { service, pieces, caller } = aQueueLeftBehind('sent-before-its-turn', first, other)
        await quietly(async () => {
          await theyStart(world.aHost(), [caller, other])
          await vi.waitFor(() => {
            expect(stateOf(service, pieces[0] ?? '')).toBe('stalled')
          })
          await vi.waitFor(() => {
            expect(told(caller)).toBe(1)
          })
          await new Promise((settle) => setTimeout(settle, 100))
          await theyStart(afterACrash(), [caller, other])
          await new Promise((settle) => setTimeout(settle, 200))
        })
        expect(handedOverIn(service)).toEqual([pieces[0]])
        expect(world.startedAs).not.toContain('browser-driver')
        expect(stateOf(service, pieces[1] ?? '')).toBe('waiting')
        expect(told(caller)).toBe(1)
        expect(told(other)).toBe(0)
      })
    })
  })
})
