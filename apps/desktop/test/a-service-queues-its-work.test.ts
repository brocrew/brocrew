import { giveLateServiceTask } from './lib/give-fixture'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it, vi } from 'vitest'
import { writeProfileExecution } from '../src/main/profile-execution-file'
import { skipTheLedger } from '../src/main/db/session-store'
import { type RowsUnread } from '../src/main/db/rows-unread'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { type GiveOutcome, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { acceptedGive as accepted } from './helpers/a-service-world'
import {
  installServiceQueuesFixture,
  aServiceAndTwoCallers,
  handedOver,
  refusedAs,
  world,
} from './helpers/a-service-queues-fixture'

/**
 * Work given to a service queues on its one conversation: owned by it, given by its caller, in the
 * order it was given, and never handed over here — a service's pieces wait their turn, and nothing
 * yet takes them. Reached through the host alone: services are switched off in the app.
 */

describe('a service queues the work it is given', () => {
  installServiceQueuesFixture()

  describe('a give to a service', () => {
    it('is queued on its one conversation, given by its caller: the oldest is handed over, the rest wait their turn', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      const one = accepted(await world.gives(host, first, 'browser-driver', { title: 'One' }))
      const two = accepted(await world.gives(host, second, 'browser-driver', { title: 'Two' }))
      const three = accepted(await world.gives(host, first, 'browser-driver', { title: 'Three' }))
      expect(two.owner).toBe(one.owner)
      expect(three.owner).toBe(one.owner)
      expect([one.queuedBehind, two.queuedBehind, three.queuedBehind]).toEqual([0, 1, 2])
      expect([one.delivery, two.delivery, three.delivery]).toEqual(['held', 'held', 'held'])
      // Each hangs under its own caller's work, labelled there.
      expect(one.label).toMatch(/^W1\.\d+$/)
      expect(two.label).toMatch(/^W2\.\d+$/)

      const service = one.owner
      await handedOver(service, one.piece)
      const pieces = world.store.piecesOwnedBy(service)
      expect(pieces.map((piece) => [piece.title, piece.state, piece.giver])).toEqual([
        ['One', 'working', first],
        ['Two', 'waiting', second],
        ['Three', 'waiting', first],
      ])
      // Only the oldest's brief was held for it, and only the service was started for it.
      const held = world
        .ledger(service)
        .flatMap((row) => (row.type === 'message_queued' ? [row.piece] : []))
      expect(held).toEqual([one.piece])
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })

    it('says on each caller’s board how many pieces are ahead of its own', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      accepted(await world.gives(host, first, 'browser-driver', { title: 'One' }))
      accepted(await world.gives(host, second, 'browser-driver', { title: 'Two' }))
      accepted(await world.gives(host, first, 'browser-driver', { title: 'Three' }))
      const board = host.pieceBoard(first)
      expect(board.gave.map((row) => [row.title, row.queuedBehind])).toEqual([
        ['One', 0],
        ['Three', 2],
      ])
      expect(host.pieceBoard(second).gave.map((row) => row.queuedBehind)).toEqual([1])
    })

    it('records the folder it names for the piece, granted when its turn comes', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      const given = accepted(
        await world.gives(host, first, 'browser-driver', { folder: world.folder }),
      )
      expect(given.givenFolder).toMatchObject({ folder: world.folder, use: 'grant' })
      expect(given.grantReach).toBeNull()
    })

    it('outlives a restart queued: only the piece being worked on stalls', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      const one = accepted(await world.gives(host, first, 'browser-driver'))
      const two = accepted(await world.gives(host, second, 'browser-driver'))
      await handedOver(one.owner, one.piece)
      // The control: a person's conversation holding a held brief is swept.
      world.anAgent('worker', 'nothing kept')
      world.store.create({
        id: 'sess_worker',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'worker',
        parentSessionId: first,
      })
      const root = world.store.rootOf(first)
      if (root === null) throw new Error('the caller owns no root')
      world.store.recordGive(
        {
          piece: 'work_for_the_worker',
          parent: root.piece,
          number: 99,
          owner: 'sess_worker',
          givenBy: first,
          title: 'Sweep me',
          brief: 'a held brief',
          folder: null,
          inputs: [],
        },
        world.store.nextOrdinal('sess_worker'),
        {
          type: 'work_given',
          piece: 'work_for_the_worker',
          label: `${root.label}.99`,
          parent: root.piece,
          givenBy: first,
          title: 'Sweep me',
          brief: 'a held brief',
          messageId: 'msg_held',
        },
        world.clock++,
      )
      await host.closeAll()

      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      world.aHost()
      info.mockRestore()
      const restarted = world
        .ledger(one.owner)
        .flatMap((row) => (row.type === 'work_restarted' ? [...(row.pieces ?? [])] : []))
      expect(restarted).not.toContain(two.piece)
      expect(world.store.piecesOwnedBy(one.owner).map((piece) => piece.state)).toEqual([
        'stalled',
        'waiting',
      ])
      expect(world.ledger('sess_worker').some((row) => row.type === 'work_restarted')).toBe(true)
    })
  })

  describe('a give it refuses', () => {
    it('where its kind can’t be told and the database holds a service’s conversation for it', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      accepted(await world.gives(host, first, 'browser-driver'))
      await host.closeAll()
      world.loseTheKept()
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const next = world.aHost()
      const caller = await world.aPersonOpens(next, 'caller')
      expect(refusedAs(await world.gives(next, caller, 'browser-driver'))).toBe(
        'its-kind-is-unknown',
      )
      warned.mockRestore()
    })

    it('…while an agent with no service’s conversation is given work as today', async () => {
      world.anAgent('browser-driver', 'nothing kept')
      world.anAgent('caller', 'nothing kept')
      world.loseTheKept()
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const host = world.aHost()
      const caller = await world.aPersonOpens(host, 'caller')
      const given = accepted(await world.gives(host, caller, 'browser-driver'))
      expect(world.store.parentOf(given.owner)).toBe(caller)
      expect(given.queuedBehind).toBeUndefined()
      warned.mockRestore()
    })

    it('records a Give even when work links lead back to its caller', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      const { owner: service } = accepted(await world.gives(host, first, 'browser-driver'))
      // The service gave a piece to a helper, which gave one to the caller.
      world.anAgent('helper', 'nothing kept')
      world.store.create({
        id: 'sess_helper',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'helper',
        parentSessionId: first,
      })
      const servicePiece = world.store.piecesOwnedBy(service)[0]
      if (servicePiece === undefined) throw new Error('the service holds nothing')
      const aGive = (from: string, to: string, under: string, label: string, id: string): void =>
        world.store.recordGive(
          {
            piece: id,
            parent: under,
            number: 50,
            owner: to,
            givenBy: from,
            title: 'Wait',
            brief: 'wait',
            folder: null,
            inputs: [],
          },
          world.store.nextOrdinal(to),
          {
            type: 'work_given',
            piece: id,
            label,
            parent: under,
            givenBy: from,
            title: 'Wait',
            brief: 'wait',
          },
          world.clock++,
        )
      aGive(
        service,
        'sess_helper',
        servicePiece.piece,
        `${servicePiece.label}.50`,
        'work_to_helper',
      )
      const toHelper = world.store.piecesOwnedBy('sess_helper')[0]
      if (toHelper === undefined) throw new Error('the helper holds nothing')
      // Not a wait on the caller yet: the helper gave the caller nothing.
      expect(accepted(await world.gives(host, first, 'browser-driver')).owner).toBe(service)
      await host.closeAll()

      const root = world.store.rootOf(first)
      if (root === null) throw new Error('the caller owns no root')
      // The caller now holds a piece the helper gave it: the service waits on the caller.
      world.store.recordGive(
        {
          piece: 'work_to_caller',
          parent: toHelper.piece,
          number: 51,
          owner: first,
          givenBy: 'sess_helper',
          title: 'Wait',
          brief: 'wait',
          folder: null,
          inputs: [],
        },
        world.store.nextOrdinal(first),
        {
          type: 'work_given',
          piece: 'work_to_caller',
          label: `${toHelper.label}.51`,
          parent: toHelper.piece,
          givenBy: 'sess_helper',
          title: 'Wait',
          brief: 'wait',
        },
        world.clock++,
      )
      const next = world.aHost()
      const caller = await next.resumeSession(first, world.window, null)
      expect(accepted(await giveLateServiceTask(next, caller.sessionId, root.label)).owner).toBe(
        service,
      )
    })

    it('records a Give when those work links pass through a replacement', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      const { owner: service } = accepted(await world.gives(host, first, 'browser-driver'))
      const servicePiece = world.store.piecesOwnedBy(service)[0]
      if (servicePiece === undefined) throw new Error('the service holds nothing')
      await host.closeAll()
      // The service gave work to a helper, which gave the caller work, and could never be reopened:
      // another conversation took its place, and stands for what it gave.
      world.anAgent('helper', 'nothing kept')
      for (const id of ['sess_old_helper', 'sess_new_helper']) {
        world.store.create({
          id,
          provider: 'claude',
          cwd: world.folder,
          approvalMode: 'ask',
          profileId: 'helper',
          parentSessionId: first,
        })
      }
      const record = (from: string, to: string, parent: string, label: string, id: string) =>
        world.store.recordGive(
          {
            piece: id,
            parent,
            number: 60,
            owner: to,
            givenBy: from,
            title: 'Wait',
            brief: 'wait',
            folder: null,
            inputs: [],
          },
          world.store.nextOrdinal(to),
          {
            type: 'work_given',
            piece: id,
            label,
            parent,
            givenBy: from,
            title: 'Wait',
            brief: 'wait',
          },
          world.clock++,
        )
      record(service, 'sess_old_helper', servicePiece.piece, `${servicePiece.label}.60`, 'work_a')
      record('sess_old_helper', first, 'work_a', `${servicePiece.label}.60.1`, 'work_b')
      world.store.append(
        'sess_old_helper',
        world.store.nextOrdinal('sess_old_helper'),
        { type: 'replaced_by', sessionId: 'sess_new_helper' },
        world.clock++,
      )
      const next = world.aHost()
      const caller = await next.resumeSession(first, world.window, null)
      const root = world.store.rootOf(first)
      if (root === null) throw new Error('the caller owns no root')
      expect(accepted(await giveLateServiceTask(next, caller.sessionId, root.label)).owner).toBe(
        service,
      )
    })

    describe('where work reaches 256 downstream conversations', () => {
      /**
       * The service gives `helpers` conversations an open piece each; with `closing`, the first of
       * them gives the caller one. With `torn`, a status line in the first helper's ledger is
       * unreadable.
       */
      const aServiceThatGaveTo = async (
        helpers: number,
        closing: boolean,
        torn = false,
      ): Promise<{ host: RuntimeHost; caller: string; root: string }> => {
        const { host, first } = await aServiceAndTwoCallers()
        const { owner: service } = accepted(await world.gives(host, first, 'browser-driver'))
        const held = world.store.piecesOwnedBy(service)[0]
        if (held === undefined) throw new Error('the service holds nothing')
        await host.closeAll()
        world.anAgent('helper', 'nothing kept')
        const aGive = (from: string, to: string, parent: string, label: string, id: string): void =>
          world.store.recordGive(
            {
              piece: id,
              parent,
              number: 1000 + Number(id.split('_').at(-1)),
              owner: to,
              givenBy: from,
              title: 'Wait',
              brief: 'wait',
              folder: null,
              inputs: [],
            },
            world.store.nextOrdinal(to),
            {
              type: 'work_given',
              piece: id,
              label,
              parent,
              givenBy: from,
              title: 'Wait',
              brief: 'wait',
            },
            world.clock++,
          )
        for (let at = 0; at < helpers; at += 1) {
          const helper = `sess_helper_${String(at)}`
          world.store.create({
            id: helper,
            provider: 'claude',
            cwd: world.folder,
            approvalMode: 'ask',
            profileId: 'helper',
            parentSessionId: first,
          })
          aGive(
            service,
            helper,
            held.piece,
            `${held.label}.${String(1000 + at)}`,
            `work_h_${String(at)}`,
          )
        }
        if (closing) {
          aGive('sess_helper_0', first, 'work_h_0', `${held.label}.1000.1`, 'work_c_9999')
        }
        if (torn) {
          world.store.append(
            'sess_helper_0',
            world.store.nextOrdinal('sess_helper_0'),
            { type: 'work_status_set', piece: 'work_h_0', line: 'halfway', by: 'sess_helper_0' },
            world.clock++,
          )
          world.db
            .prepare(`UPDATE events SET payload = '{not json' WHERE session_id = ? AND type = ?`)
            .run('sess_helper_0', 'work_status_set')
        }
        const next = world.aHost()
        const caller = await next.resumeSession(first, world.window, null)
        const root = world.store.rootOf(first)
        if (root === null) throw new Error('the caller owns no root')
        return { host: next, caller: caller.sessionId, root: root.label }
      }
      const giveFrom = async (at: { host: RuntimeHost; caller: string; root: string }) =>
        at.host.giveWork(
          {
            definition_of_done: 'The requested result and its checks are recorded.',
            profile: 'browser-driver',
            title: 'Late',
            brief: 'late',
            under: at.root,
          },
          { ownerId: agentCallerId(at.caller) },
        )

      it('records a Give despite a long work chain back to the giver', async () => {
        const at = await aServiceThatGaveTo(256, true)
        expect(accepted(await giveFrom(at)).queuedBehind).toBe(1)
      })

      it('records a Give even with many downstream conversations', async () => {
        const at = await aServiceThatGaveTo(256, false)
        expect(accepted(await giveFrom(at)).queuedBehind).toBe(1)
      })

      it('records a Give despite an unrelated unread row in a long work chain', async () => {
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const at = await aServiceThatGaveTo(256, false, true)
          expect(accepted(await giveFrom(at)).queuedBehind).toBe(1)
        } finally {
          warned.mockRestore()
        }
      })

      it('preserves queue position with one fewer downstream conversation', async () => {
        const at = await aServiceThatGaveTo(256 - 1, false)
        expect(accepted(await giveFrom(at)).queuedBehind).toBe(1)
      })
    })

    describe('where a row of the work the service gave can’t be read', () => {
      /**
       * The service gave a helper an open piece and, with `closing`, the helper gave the caller one,
       * so the service waits on the caller. `hidden` hides the service's give to the helper: its row
       * torn, or the helper's whole ledger skipped, as the store skips one whose fold throws. With
       * `another-row`, the service also gave a second helper a piece whose row is torn. With
       * `an-ended-piece`, the service closed the helper's piece after a status line, which
       * `an-ended-row` tears.
       */
      const aGiveAfterTheServiceGaveAHelper = async (
        closing: boolean,
        hidden:
          'nothing' | 'its-row' | 'its-ledger' | 'another-row' | 'an-ended-piece' | 'an-ended-row',
      ): Promise<GiveOutcome> => {
        const { host, first } = await aServiceAndTwoCallers()
        const { owner: service } = accepted(await world.gives(host, first, 'browser-driver'))
        const held = world.store.piecesOwnedBy(service)[0]
        if (held === undefined) throw new Error('the service holds nothing')
        await host.closeAll()
        world.anAgent('helper', 'nothing kept')
        for (const id of ['sess_helper', 'sess_other_helper']) {
          world.store.create({
            id,
            provider: 'claude',
            cwd: world.folder,
            approvalMode: 'ask',
            profileId: 'helper',
            parentSessionId: first,
          })
        }
        const aGive = (from: string, to: string, parent: string, label: string, id: string) => {
          const number = Number(label.split('.').at(-1))
          world.store.recordGive(
            {
              piece: id,
              parent,
              number,
              owner: to,
              givenBy: from,
              title: 'Wait',
              brief: 'wait',
              folder: null,
              inputs: [],
            },
            world.store.nextOrdinal(to),
            {
              type: 'work_given',
              piece: id,
              label,
              parent,
              givenBy: from,
              title: 'Wait',
              brief: 'wait',
            },
            world.clock++,
          )
        }
        const tear = (ledger: string, type = 'work_given'): void => {
          world.db
            .prepare(`UPDATE events SET payload = '{not json' WHERE session_id = ? AND type = ?`)
            .run(ledger, type)
        }
        aGive(service, 'sess_helper', held.piece, `${held.label}.70`, 'work_to_helper')
        if (hidden === 'its-row') tear('sess_helper')
        if (hidden === 'an-ended-piece' || hidden === 'an-ended-row') {
          const events: TranscriptEvent[] = [
            {
              type: 'work_status_set',
              piece: 'work_to_helper',
              line: 'halfway',
              by: 'sess_helper',
            },
            { type: 'work_closed', piece: 'work_to_helper', by: service },
          ]
          for (const event of events) {
            world.store.append(
              'sess_helper',
              world.store.nextOrdinal('sess_helper'),
              event,
              world.clock++,
            )
          }
          if (hidden === 'an-ended-row') tear('sess_helper', 'work_status_set')
        }
        if (hidden === 'another-row') {
          aGive(service, 'sess_other_helper', held.piece, `${held.label}.71`, 'work_to_other')
          tear('sess_other_helper')
        }
        if (closing)
          aGive('sess_helper', first, 'work_to_helper', `${held.label}.70.1`, 'work_to_caller')
        const skipsTheHelper = new Proxy(world.store, {
          get(target, key, receiver) {
            if (key === 'piecesGivenBy') {
              return (giver: string, unread?: RowsUnread) => {
                const pieces = target.piecesGivenBy(giver, unread)
                if (!pieces.some((piece) => piece.owner === 'sess_helper')) return pieces
                skipTheLedger('sess_helper', new Error('its fold threw'), unread?.in('sess_helper'))
                return pieces.filter((piece) => piece.owner !== 'sess_helper')
              }
            }
            const value: unknown = Reflect.get(target, key, receiver)
            return typeof value === 'function'
              ? (value as (...args: unknown[]) => unknown).bind(target)
              : value
          },
        })
        const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          const next = world.aHost(hidden === 'its-ledger' ? { store: skipsTheHelper } : {})
          const caller = await next.resumeSession(first, world.window, null)
          const root = world.store.rootOf(first)
          if (root === null) throw new Error('the caller owns no root')
          return await next.giveWork(
            {
              definition_of_done: 'The requested result and its checks are recorded.',
              profile: 'browser-driver',
              title: 'Late',
              brief: 'late',
              under: root.label,
            },
            { ownerId: agentCallerId(caller.sessionId) },
          )
        } finally {
          warned.mockRestore()
        }
      }

      it('records a Give when a downstream row cannot be read', async () => {
        expect(accepted(await aGiveAfterTheServiceGaveAHelper(true, 'its-row')).queuedBehind).toBe(
          1,
        )
      })

      it('records a Give when an unrelated downstream ledger cannot be read', async () => {
        expect(
          accepted(await aGiveAfterTheServiceGaveAHelper(true, 'its-ledger')).queuedBehind,
        ).toBe(1)
      })

      it('records a Give when the complete downstream ledger links back to the giver', async () => {
        expect(accepted(await aGiveAfterTheServiceGaveAHelper(true, 'nothing')).queuedBehind).toBe(
          1,
        )
      })

      it('records a Give with a work link back and a separate unread row', async () => {
        expect(
          accepted(await aGiveAfterTheServiceGaveAHelper(true, 'another-row')).queuedBehind,
        ).toBe(1)
      })

      it('gives where every row is read and no wait would close', async () => {
        expect(accepted(await aGiveAfterTheServiceGaveAHelper(false, 'nothing')).queuedBehind).toBe(
          1,
        )
      })

      it('records a Give where an ended downstream row is unreadable', async () => {
        const result = accepted(await aGiveAfterTheServiceGaveAHelper(false, 'an-ended-row'))
        expect(result.queuedBehind).toBe(1)
      })

      it('…and gives where that work, ended, is read whole', async () => {
        expect(
          accepted(await aGiveAfterTheServiceGaveAHelper(false, 'an-ended-piece')).queuedBehind,
        ).toBe(1)
      })
    })

    it('a first give records the service’s profile on its conversation', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      const given = accepted(await world.gives(host, first, 'browser-driver'))
      expect(world.store.recordedOne(given.owner)?.profileId).toBe('browser-driver')
    })

    it('when its agent has no provider to record its conversation on', async () => {
      const svc = world.store.createAgentIdentity(
        { slug: 'browser-driver', displayName: null, provider: null },
        { by: 'a-person' },
      )
      if (svc === null) throw new Error('exists')
      writeProfileExecution(world.db, {
        profiles: { [svc.id]: { kind: 'service', identityCreatedAt: svc.createdAt } },
      })
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const caller = await world.aPersonOpens(host, 'caller')
      const refused = await world.gives(host, caller, 'browser-driver', { to: undefined })
      expect(refusedAs(refused)).toBe('its-provider-is-not-chosen')
      expect(refused.ok ? '' : refused.refusal.reason).toBe(
        'Ask a person to choose a provider for “browser-driver” on its sheet, or give the work to ' +
          'another agent: it has no provider saved and no conversation yet, so nothing was given.',
      )
    })
  })
})
