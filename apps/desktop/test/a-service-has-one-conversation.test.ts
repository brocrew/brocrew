import { StartFailed } from '@brobot2/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { readProfileExecution, writeProfileExecution } from '../src/main/profile-execution-file'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'

/**
 * A historical service identity without a recorded conversation acquires one on its first Give.
 * The reservation is recovered across a restart; later Gives reuse the same conversation.
 */

describe('a service’s one conversation', () => {
  let world: AServiceWorld
  beforeEach(() => {
    world = aServiceWorld()
  })
  afterEach(async () => {
    await world.cleanUp()
  })

  /**
   * A caller, opened by a person, gives `profile` its first piece: the service's birth. With
   * `itsStartFails`, the launch that piece makes fails, so the conversation is never launched.
   */
  const theFirstGive = async (
    host: RuntimeHost,
    profile = 'browser-driver',
    itsStartFails = false,
  ): Promise<{ caller: string; service: string }> => {
    const caller = await world.aPersonOpens(host, 'caller')
    world.startsFail = itsStartFails
    const given = await world.gives(host, caller, profile)
    if (!given.ok) throw new Error(`refused: ${given.refusal.reason}`)
    if (itsStartFails) {
      await vi.waitFor(() => {
        expect(
          world
            .ledger(given.owner)
            .some((row) => row.type === 'message_unqueued' && row.reason === 'abandoned'),
        ).toBe(true)
      })
      world.startsFail = false
    }
    return { caller, service: given.owner }
  }

  describe('its birth', () => {
    it('is recorded at its first give, by no conversation, owning no root, nothing launched', async () => {
      const svc = world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const { caller, service } = await theFirstGive(host)
      expect(service).not.toBe(caller)
      expect(world.store.parentOf(service)).toBeNull()
      expect(world.store.rootOf(service)).toBeNull()
      expect(world.store.identityOf(service)).toEqual({ profileSlug: 'browser-driver' })
      expect(world.kept(svc.id)).toEqual({
        kind: 'service',
        identityCreatedAt: svc.createdAt,
        serviceConversation: service,
      })
      expect(host.profileKindOf('browser-driver')).toBe('service')
      // Only the caller ran; nothing was launched as the service.
      expect(world.startedAs).toEqual(['caller'])
      expect(world.store.recordedOne(service)?.neverStarted).toBe(true)
      // The control: the caller, which a person opened, owns its root.
      expect(world.store.rootOf(caller)).not.toBeNull()
    })

    it('happens once: a later give queues on the same conversation', async () => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const { caller, service } = await theFirstGive(host)
      const before = world.conversationsRecorded()
      const again = await world.gives(host, caller, 'browser-driver')
      expect(again).toMatchObject({ ok: true, owner: service })
      expect(world.conversationsRecorded()).toBe(before)
    })

    it('happens once when two gives arrive at the same moment', async () => {
      const svc = world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const caller = await world.aPersonOpens(host, 'caller')
      const before = world.conversationsRecorded()
      const [one, two] = await Promise.all([
        world.gives(host, caller, 'browser-driver', { title: 'One' }),
        world.gives(host, caller, 'browser-driver', { title: 'Two' }),
      ])
      if (!one.ok || !two.ok) throw new Error('a give was refused')
      expect(one.owner).toBe(two.owner)
      expect(world.conversationsRecorded()).toBe(before + 1)
      expect(world.kept(svc.id)?.serviceConversation).toBe(one.owner)
    })

    it('is not recorded where its reservation can’t be kept, and nothing is given', async () => {
      const svc = world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const caller = await world.aPersonOpens(host, 'caller')
      const before = world.conversationsRecorded()
      world.writesFail = 'all'
      await expect(world.gives(host, caller, 'browser-driver')).rejects.toThrow()
      expect(world.conversationsRecorded()).toBe(before)
      expect(world.kept(svc.id)).toEqual({ kind: 'service', identityCreatedAt: svc.createdAt })
      expect(world.store.piecesGivenBy(caller)).toEqual([])
    })

    it('whose row can’t be written lets its reservation go, so a later give records it', async () => {
      const svc = world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      let refuseTheRow = true
      const failing = new Proxy(world.store, {
        get(target, key, receiver) {
          if (key === 'create') {
            return (record: Parameters<SessionStore['create']>[0]) => {
              if (refuseTheRow && record.service === true) {
                throw new Error('database disk image is malformed')
              }
              target.create(record)
            }
          }
          const value: unknown = Reflect.get(target, key, receiver)
          return typeof value === 'function'
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value
        },
      })
      const host = world.aHost({ store: failing })
      const caller = await world.aPersonOpens(host, 'caller')
      await expect(world.gives(host, caller, 'browser-driver')).rejects.toThrow()
      expect(world.kept(svc.id)).toEqual({ kind: 'service', identityCreatedAt: svc.createdAt })

      refuseTheRow = false
      const given = await world.gives(host, caller, 'browser-driver')
      if (!given.ok) throw new Error('refused')
      expect(world.kept(svc.id)?.serviceConversation).toBe(given.owner)
    })

    it('cut off after its row and before it is kept as the service’s is kept so at the next start', async () => {
      const svc = world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      world.writesFail = 'serviceConversation'
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { service } = await theFirstGive(world.aHost())
      expect(world.kept(svc.id)).toEqual({
        kind: 'service',
        identityCreatedAt: svc.createdAt,
        reserved: service,
      })
      warned.mockRestore()

      world.writesFail = 'none'
      const before = world.conversationsRecorded()
      const next = world.aHost()
      expect(world.kept(svc.id)).toEqual({
        kind: 'service',
        identityCreatedAt: svc.createdAt,
        serviceConversation: service,
      })
      expect(next.profileKindOf('browser-driver')).toBe('service')
      expect(world.conversationsRecorded()).toBe(before)
    })
  })

  describe('when it can never be reopened', () => {
    it('is refused, and no other conversation is started in its place', async () => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { service } = await theFirstGive(host, 'browser-driver', true)
      const before = world.conversationsRecorded()

      expect(world.store.recordedOne(service)?.neverStarted).toBe(true)
      await expect(host.reopenForAPerson(service, world.window, null)).rejects.toMatchObject({
        cause: { unavailable: 'never-started' },
      })
      expect(world.conversationsRecorded()).toBe(before)
      expect(world.ledger(service).some((row) => row.type === 'replaced_by')).toBe(false)
      // Its own first launch, which failed, and nothing in its place.
      expect(world.startedAs).toEqual(['caller', 'browser-driver'])
      warned.mockRestore()

      world.store.create({
        id: 'sess_persons_row',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'caller',
        connectionId: 'claude:sign-in',
        model: 'fake-claude-a',
      })
      await expect(
        host.reopenForAPerson('sess_persons_row', world.window, null),
      ).resolves.toMatchObject({
        sessionId: 'sess_persons_row',
      })
      expect(world.conversationsRecorded()).toBe(before + 1)
      expect(world.store.replacements()).toEqual([])
    })

    it('is refused even where which agents are services can’t be read', async () => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const first = world.aHost()
      const { service } = await theFirstGive(first, 'browser-driver', true)
      await first.closeAll()
      world.loseTheKept()
      const host = world.aHost()
      const before = world.conversationsRecorded()
      await expect(host.reopenForAPerson(service, world.window, null)).rejects.toMatchObject({
        cause: { unavailable: 'never-started' },
      })
      expect(world.conversationsRecorded()).toBe(before)
      expect(world.store.replacements()).toEqual([])
      warned.mockRestore()
    })

    it('keeps a never-started service read-only for the person and lets a normal row keep settings', async () => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { service } = await theFirstGive(host, 'browser-driver', true)
      warned.mockRestore()
      world.store.create({
        id: 'sess_persons_row',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'caller',
        connectionId: 'claude:sign-in',
        model: 'fake-claude-a',
      })
      const view = await host.look(service, world.window, false)
      expect(view.cannotTakeAMessage).not.toBeNull()
      expect(view.settingsFixed).toBe(true)
      await expect(host.setApprovalMode(service, 'auto', world.window)).rejects.toThrow(
        'no message continues this conversation, so a setting changed here would not reach it',
      )
      const persons = await host.look('sess_persons_row', world.window, false)
      expect(persons.cannotTakeAMessage).toBeNull()
      expect(persons.settingsFixed).toBe(false)
      await expect(
        host.setApprovalMode('sess_persons_row', 'auto', world.window),
      ).resolves.toMatchObject({
        approvalMode: 'auto',
      })
      await expect(
        host.reopenForAPerson('sess_persons_row', world.window, null),
      ).resolves.toMatchObject({
        sessionId: 'sess_persons_row',
        approvalMode: 'auto',
      })
    })
  })

  it.each(['message', 'person reopens'] as const)(
    'starts a recorded normal give under the same id after its first provider launch fails: %s',
    async (retry) => {
      world.anAgent('caller', 'nothing kept')
      world.anAgent('worker', 'normal')
      const host = world.aHost()
      const caller = await world.aPersonOpens(host, 'caller')
      const parent = world.store.rootOf(caller)
      if (parent === null) throw new Error('the caller has no root')
      const conversation = 'sess_recorded_worker'
      const piece = 'work_recorded_first_give'
      const title = 'Finish the recorded task'
      const brief = 'Finish the recorded task once the provider can start.'
      const label = `${parent.label}.1`
      // The sender records this give before asking the provider to start.
      world.store.atomically(() => {
        world.store.create({
          id: conversation,
          provider: 'claude',
          cwd: world.folder,
          approvalMode: 'auto',
          profileId: 'worker',
          connectionId: 'claude:sign-in',
          model: 'fake-claude-a',
          parentSessionId: caller,
        })
        world.store.recordGive(
          {
            piece,
            parent: parent.piece,
            number: 1,
            owner: conversation,
            givenBy: caller,
            title,
            brief,
            folder: null,
            inputs: [],
          },
          world.store.nextOrdinal(conversation),
          { type: 'work_given', piece, label, parent: parent.piece, givenBy: caller, title, brief },
          100,
        )
      })
      const count = world.conversationsRecorded()
      const failure = new StartFailed('the provider could not start')
      world.startsFail = failure
      const continued =
        'This conversation did not continue: its provider could not be started again. The conversation is kept; if its provider fails the same way next time, a person has to look — BroCrew records why in its log.'
      await expect(host.reopenForAPerson(conversation, world.window, null)).rejects.toMatchObject({
        message: continued,
        cause: { unavailable: 'its-provider-could-not-be-started', cause: failure },
      })
      expect(world.store.recordedOne(conversation)?.neverStarted).toBe(true)
      expect(world.store.workByLabel(label)).toMatchObject({ piece, owner: conversation })
      const recorded = await host.look(conversation, world.window, false)
      expect(recorded.cannotTakeAMessage).toBeNull()
      if (retry === 'person reopens') {
        expect(await host.archiveConversation(conversation)).toEqual({
          done: true,
          conversations: [conversation],
        })
        await expect(host.reopenForAPerson(conversation, world.window, null)).rejects.toThrow(
          continued,
        )
        expect((await host.listLibrary({ filters: { archived: 'only' } })).entries).toContainEqual(
          expect.objectContaining({ recordId: conversation }),
        )
      }
      world.startsFail = false
      if (retry === 'message') {
        const message = agentToolsFor(host, caller).tools.find(
          (one) => one.name === 'message_agent',
        )
        if (message === undefined) throw new Error('message_agent is unavailable')
        const result = await message.call({
          agent: label,
          kind: 'note',
          text: 'Continue this task.',
        })
        expect(result.structured).toMatchObject({ outcome: 'ok', delivery: 'sent' })
        expect(
          world.sent.some(
            ({ as, words }) => as === 'worker' && words.includes('Continue this task.'),
          ),
        ).toBe(true)
      } else {
        const resumed = await host.reopenForAPerson(conversation, world.window, null)
        expect(resumed).toMatchObject({ sessionId: conversation, hasACommander: true })
        expect(resumed.history.entries.map(({ event }) => event)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: 'work_given', piece }),
            { type: 'reopened', broughtBack: 'Brought back from the archive: you opened it.' },
          ]),
        )
        expect(
          world.ledger(conversation).filter((event) => event.type === 'reopened'),
        ).toHaveLength(1)
      }
      expect(world.conversationsRecorded()).toBe(count)
      expect(world.startedAs).toEqual(
        retry === 'message'
          ? ['caller', 'worker', 'worker']
          : ['caller', 'worker', 'worker', 'worker'],
      )
      expect(world.resumesAsked).toBe(0)
      expect(world.store.workByLabel(label)).toMatchObject({ piece, owner: conversation })
      expect(world.store.replacements()).toEqual([])
    },
  )

  describe('its delete', () => {
    /**
     * A service whose conversation was recorded and given nothing: a give cut off between the
     * conversation's row and its piece.
     */
    const aServiceGivenNothing = (): { id: string; createdAt: number; conversation: string } => {
      const svc = world.anAgent('browser-driver')
      world.store.create({
        id: 'sess_service',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'browser-driver',
        service: true,
      })
      writeProfileExecution(world.db, {
        profiles: {
          [svc.id]: {
            kind: 'service',
            identityCreatedAt: svc.createdAt,
            serviceConversation: 'sess_service',
          },
        },
      })
      return { ...svc, conversation: 'sess_service' }
    }

    it('takes a service’s conversation nobody gave work, and its next give records a new one', async () => {
      const svc = aServiceGivenNothing()
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      expect(host.deleteVerdict(svc.conversation)).toMatchObject({ ok: true })
      const done = await host.deleteConversation(svc.conversation, ['records'], world.window)
      expect(done).toMatchObject({ done: true, recordsKept: null })
      expect(world.store.recordedOne(svc.conversation)).toBeNull()
      expect(world.kept(svc.id)).toEqual({ kind: 'service', identityCreatedAt: svc.createdAt })

      const { service } = await theFirstGive(host)
      expect(service).not.toBe(svc.conversation)
      expect(world.kept(svc.id)?.serviceConversation).toBe(service)
    })

    it('deletes nothing when it can’t first note that the conversation is going', async () => {
      const svc = aServiceGivenNothing()
      const host = world.aHost()
      world.writesFail = 'removing'
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const done = await host.deleteConversation(svc.conversation, ['records'], world.window)
      expect(done).toEqual({
        done: false,
        refusal: 'Not deleted: the services list could not be saved.',
      })
      expect(world.store.recordedOne(svc.conversation)).not.toBeNull()
      expect(world.kept(svc.id)).toEqual({
        kind: 'service',
        identityCreatedAt: svc.createdAt,
        serviceConversation: svc.conversation,
      })
      warned.mockRestore()
    })

    it('cut off after its records went is settled at the next start: the service has none', async () => {
      const svc = aServiceGivenNothing()
      await world.aHost().deleteConversation(svc.conversation, ['records'], world.window)
      expect(world.store.recordedOne(svc.conversation)).toBeNull()
      // A crash between the note that it is going and the one that it is gone leaves the first.
      writeProfileExecution(world.db, {
        profiles: {
          [svc.id]: {
            kind: 'service',
            identityCreatedAt: svc.createdAt,
            serviceConversation: svc.conversation,
            removing: svc.conversation,
          },
        },
      })
      world.aHost()
      expect(world.kept(svc.id)).toEqual({ kind: 'service', identityCreatedAt: svc.createdAt })
    })

    it('cut off before its records went is settled at the next start: the conversation stays the service’s', () => {
      const svc = aServiceGivenNothing()
      writeProfileExecution(world.db, {
        profiles: {
          [svc.id]: {
            kind: 'service',
            identityCreatedAt: svc.createdAt,
            serviceConversation: svc.conversation,
            removing: svc.conversation,
          },
        },
      })
      const next = world.aHost()
      expect(world.kept(svc.id)).toEqual({
        kind: 'service',
        identityCreatedAt: svc.createdAt,
        serviceConversation: svc.conversation,
      })
      expect(next.profileKindOf('browser-driver')).toBe('service')
    })

    it('deletes nothing of a service whose kept entry is unsettled', async () => {
      const svc = world.anAgent('browser-driver')
      for (const id of ['sess_made', 'sess_reserved']) {
        world.store.create({
          id,
          provider: 'claude',
          cwd: world.folder,
          approvalMode: 'ask',
          profileId: 'browser-driver',
          service: true,
        })
      }
      writeProfileExecution(world.db, {
        profiles: {
          [svc.id]: {
            kind: 'service',
            identityCreatedAt: svc.createdAt,
            serviceConversation: 'sess_made',
            reserved: 'sess_reserved',
          },
        },
      })
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const host = world.aHost()
      expect(await host.deleteConversation('sess_made', ['records'], world.window)).toMatchObject({
        done: false,
      })
      expect(world.store.recordedOne('sess_made')).not.toBeNull()
      warned.mockRestore()
    })

    it('lets a service given work be deleted, and the caller that gave it, and neither tree takes in the other', async () => {
      world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      const host = world.aHost()
      const { caller, service } = await theFirstGive(host)
      await host.close(caller, THE_APP_ITSELF)
      expect(world.store.conversationTree(caller)).not.toContain(service)
      expect(world.store.conversationTree(service)).not.toContain(caller)
      expect(host.deleteVerdict(service)).toMatchObject({ ok: true })
      expect(host.deleteVerdict(caller)).toMatchObject({ ok: true })
    })

    it('refuses a conversation that may be a service’s where which agents are services can’t be read', async () => {
      const svc = aServiceGivenNothing()
      world.loseTheKept()
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const host = world.aHost()
      expect(await host.deleteConversation(svc.conversation, ['records'], world.window)).toEqual({
        done: false,
        refusal:
          'This may be a service’s conversation, and which agents are services can’t be read, so ' +
          'nothing was deleted.',
      })
      expect(world.store.recordedOne(svc.conversation)).not.toBeNull()
      expect(readProfileExecution(world.db)).toMatchObject({ readable: true, absent: true })
      warned.mockRestore()
    })
  })
})
