import type { SendReceipt } from '../src/shared/tool-outcome'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readProfileExecution, writeProfileExecution } from '../src/main/profile-execution-file'
import { type SessionStore } from '../src/main/db/session-store'
import { agentCallerId, agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { admitGive, type GiveFacts, type ServiceAtAGive } from '../src/main/runtime/spawn-rails'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { acceptedGive as accepted } from './helpers/a-service-world'
import {
  installServiceQueuesFixture,
  aServiceAndTwoCallers,
  aServiceAtWork,
  handedOver,
  refusedAs,
  world,
} from './helpers/a-service-queues-fixture'

/**
 * A service queues the work it is given: a queued piece changed or taken back, the rails, what the
 * tools say, and races, restarts and failed writes. Split from `a-service-queues-its-work.test.ts`
 * with the same describe name, so every test name is unchanged.
 */

describe('a service queues the work it is given', () => {
  installServiceQueuesFixture()

  describe('a queued piece changed by its caller', () => {
    const change = (
      host: RuntimeHost,
      caller: string,
      piece: string,
      what: { brief?: string; close?: boolean; resources?: readonly string[] },
    ) =>
      host.updateWork(
        {
          piece,
          title: null,
          status: null,
          on: null,
          brief: what.brief ?? null,
          close: what.close ?? false,
          resources: what.resources ?? [],
        },
        { ownerId: agentCallerId(caller) },
      )

    it('takes a new brief in its ledger alone: it goes with the give, nothing is sent', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      await aServiceAtWork(host, first)
      const one = accepted(await world.gives(host, first, 'browser-driver'))
      const changed = await change(host, first, one.label, { brief: 'book it for Wednesday' })
      expect(changed).toMatchObject({ ok: true, rebriefed: true, delivery: 'with-its-give' })
      const itsRows = world
        .ledger(one.owner)
        .filter((row) => 'piece' in row && row.piece === one.piece)
        .map((row) => row.type)
      expect(itsRows).toEqual(['work_given', 'work_rebriefed'])
      expect(world.store.piecesOwnedBy(one.owner)[1]?.state).toBe('waiting')
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })

    it('is closed without a word to the service, and the pieces behind it move up', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      await aServiceAtWork(host, first)
      const one = accepted(await world.gives(host, first, 'browser-driver'))
      accepted(await world.gives(host, second, 'browser-driver'))
      const closed = await change(host, first, one.label, { close: true })
      expect(closed).toMatchObject({
        ok: true,
        delivery: 'not-delivered',
        whyNotTold: 'The piece was queued and had not reached it, so nothing was sent.',
      })
      expect(world.store.piecesOwnedBy(one.owner).map((piece) => piece.state)).toEqual([
        'working',
        'closed',
        'waiting',
      ])
      expect(host.pieceBoard(second).gave.map((row) => row.queuedBehind)).toEqual([1])
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })

    it('keeps the files its caller adds, for its turn, without a word to the service', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      await aServiceAtWork(host, first)
      const one = accepted(await world.gives(host, first, 'browser-driver'))
      const notes = join(world.folder, 'notes.md')
      writeFileSync(notes, '# the room\nthe big one\n')
      const added = await change(host, first, one.label, { resources: [notes] })
      expect(added).toMatchObject({
        ok: true,
        delivery: 'not-delivered',
        whyNotTold: 'The piece was queued and had not reached it, so nothing was sent.',
      })
      expect(world.store.resourcesOf(one.piece).map((file) => [file.name, file.role])).toEqual([
        ['notes.md', 'input'],
      ])
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })
  })

  describe('the rails, as a give to a service meets them', () => {
    /** Facts in which `profile` is a service as `service` says, and nothing else stands in the way. */
    const facts = (service: ServiceAtAGive): GiveFacts => ({
      giver: () => ({
        sessionId: 'sess_caller',
        profileId: 'caller',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
      }),
      held: () => [{ piece: 'work_root', label: 'W1', root: true, giver: null, received: true }],
      drivenByTheTurn: () => null,
      agentExists: () => true,
      conversationAt: () => null,
      recentWith: () => ({ rows: [], more: false }),
      serviceAt: () => service,
      itsProvider: () => ({ provider: 'claude', from: 'saved' }),
      theNamedModelsProvider: () => null,
      checkFolder: (path) => ({ ok: true, path }),
    })
    const admitted = (service: ServiceAtAGive, normalGive = {}): string => {
      const admission = admitGive(
        {
          definition_of_done: 'The requested result and its checks are recorded.',
          profile: 'browser-driver',
          title: 'A piece',
          brief: 'a piece',
          ...normalGive,
        },
        { ownerId: agentCallerId('sess_caller') },
        facts(service),
      )
      return admission.ok ? admission.goes.to : admission.refusal.rail
    }
    const aService = {
      is: 'service',
      conversation: 'sess_service',
      provider: null,
    } as const

    it('a service goes to its one conversation, recorded first when it has none', () => {
      expect(admitted(aService)).toBe('a-service')
      expect(
        admitted(
          { ...aService, conversation: null, provider: 'claude' },
          { connectionId: 'claude:sign-in', model: 'fake-claude-a' },
        ),
      ).toBe('a-service')
    })

    it('refuses if this app does not own the service queue, and where the kind can’t be told', () => {
      expect(admitted({ is: 'queue-not-owned' })).toBe('service-queue-not-owned')
      expect(admitted({ is: 'unknown' })).toBe('its-kind-is-unknown')
    })

    it('lets a give to a normal agent name a new conversation', () => {
      expect(
        admitted(
          { is: 'normal' },
          {
            to: 'new',
            conversation_title: 'A job',
            connectionId: 'claude:sign-in',
            model: 'fake-claude-a',
          },
        ),
      ).toBe('a-new-conversation')
    })
  })

  describe('a start that would make a second conversation under a service', () => {
    it('is refused at a person’s launcher', async () => {
      world.anAgent('browser-driver')
      const host = world.aHost()
      await expect(world.aPersonOpens(host, 'browser-driver')).rejects.toThrow(
        'Not started: it’s a service.',
      )
      expect(world.conversationsRecorded()).toBe(0)
      expect(world.startedAs).toEqual([])
    })

    it('is refused for an agent whose kind can’t be told and a service’s conversation is in the database', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      accepted(await world.gives(host, first, 'browser-driver'))
      await host.closeAll()
      world.loseTheKept()
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const next = world.aHost()
      await expect(world.aPersonOpens(next, 'browser-driver')).rejects.toThrow(
        'Not started: it’s a service.',
      )
      // The control: another agent starts as today.
      await expect(world.aPersonOpens(next, 'caller')).resolves.toMatch(/^sess_/)
      warned.mockRestore()
    })
  })

  describe('a queued piece taken back', () => {
    it.each(['giver', 'third party'])('queued withdrawal by the %s', async (who) => {
      const { host, first, second } = await aServiceAndTwoCallers()
      await aServiceAtWork(host, first)
      const one = accepted(await world.gives(host, first, 'browser-driver', { title: 'One' }))
      accepted(await world.gives(host, second, 'browser-driver', { title: 'Two' }))
      const before = world.ledger(one.owner).length

      const actor = who === 'giver' ? first : second
      const taken = await host.takeBackPiece(
        { piece: one.label },
        { ownerId: agentCallerId(actor) },
      )
      expect(taken).toMatchObject({
        ok: true,
        label: one.label,
        owner: one.owner,
        tookBackTheMessage: false,
        delivery: 'not-delivered',
        whyNotTold: 'The piece was queued and had not reached it, so nothing was sent.',
      })
      if (actor !== first) {
        await vi.waitFor(() => {
          // The giver's notice is held for its next input, with the fallback reason.
          const notices = world
            .ledger(first)
            .filter(
              (row) =>
                row.type === 'message_queued' && row.appNotice === 'a-piece-it-gave-taken-back',
            )
            .map((row) => (row.type === 'message_queued' ? row.text : ''))
          expect(notices).toHaveLength(1)
          expect(notices[0]).toContain(
            `${host.whatToCallTheConversation(actor)} took back ${one.label} · One.`,
          )
          expect(notices[0]).toContain('Reason: no reason given.')
        })
      }
      expect(
        world
          .ledger(one.owner)
          .slice(before)
          .map((row) => row.type),
      ).toEqual(['work_taken_back'])
      expect(world.store.piecesOwnedBy(one.owner).map((piece) => piece.state)).toEqual([
        'working',
        'withdrawn',
        'waiting',
      ])
      expect(world.ledger(one.owner).at(-1)).toMatchObject({ type: 'work_taken_back', by: actor })
      expect(host.pieceBoard(second).gave.map((row) => row.queuedBehind)).toEqual([1])
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })

    it('admits another conversation over the existing service ending path', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      const active = await aServiceAtWork(host, first)
      const queued = accepted(await world.gives(host, first, 'browser-driver'))
      expect(await host.takeBackPiece({ piece: queued.label }, THE_APP_ITSELF)).toEqual({
        ok: false,
        refused: { rail: 'no-piece-by-that-name' },
      })
      expect(
        await host.takeBackPiece({ piece: active.label }, { ownerId: agentCallerId(second) }),
      ).toMatchObject({ ok: true, piece: active.piece })
    })
  })

  describe('what the tools say of a queued piece', () => {
    const call = async (
      host: RuntimeHost,
      caller: string,
      name: ToolName,
      args: Record<string, unknown>,
    ): Promise<{ structured: Record<string, unknown>; text: string }> => {
      const tool = agentToolsFor(host, caller).tools.find((one) => one.name === name)
      if (tool === undefined) throw new Error(`no such tool: ${name}`)
      const result = await tool.call(args)
      return { structured: result.structured as Record<string, unknown>, text: result.text }
    }
    const NOT_TOLD =
      'could not be told. The piece was queued and had not reached it, so nothing was sent.'

    it('update_work and withdraw_task say the service was not told, and why', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      await aServiceAtWork(host, first)
      const one = accepted(await world.gives(host, first, 'browser-driver', { title: 'One' }))
      const two = accepted(await world.gives(host, first, 'browser-driver', { title: 'Two' }))
      const three = accepted(await world.gives(host, first, 'browser-driver', { title: 'Three' }))
      const name = host.whatToCallTheConversation(one.owner)
      const notes = join(world.folder, 'notes.md')
      writeFileSync(notes, '# the room\nthe big one\n')

      const added = await call(host, first, 'update_work', { piece: one.label, resources: [notes] })
      const closed = await call(host, first, 'update_work', { piece: two.label, close: true })
      const taken = await call(host, first, 'withdraw_task', { piece: three.label })
      for (const answered of [added, closed, taken]) {
        expect(answered.structured).toMatchObject({
          outcome: 'ok',
          delivery: 'not-delivered',
          whyNotTold: 'The piece was queued and had not reached it, so nothing was sent.',
        })
        expect(answered.text).toContain(`${name} ${NOT_TOLD}`)
      }
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })
  })

  describe('races, restarts and failed writes', () => {
    /**
     * Two agents whose running conversations the services list names as theirs: a person opened
     * them before they were services, a second host reads the list and runs them again.
     */
    const twoRunningServices = async (): Promise<{
      host: RuntimeHost
      one: string
      two: string
    }> => {
      const first = world.anAgent('svc-one', 'nothing kept')
      const second = world.anAgent('svc-two', 'nothing kept')
      const before = world.aHost()
      const one = await world.aPersonOpens(before, 'svc-one')
      const two = await world.aPersonOpens(before, 'svc-two')
      await before.closeAll()
      writeProfileExecution(world.db, {
        profiles: {
          [first.id]: {
            kind: 'service',
            identityCreatedAt: first.createdAt,
            serviceConversation: one,
          },
          [second.id]: {
            kind: 'service',
            identityCreatedAt: second.createdAt,
            serviceConversation: two,
          },
        },
      })
      const host = world.aHost()
      await host.resumeSession(one, world.window, null)
      await host.resumeSession(two, world.window, null)
      return { host, one, two }
    }

    it('records a service giving work to itself on that conversation', async () => {
      const { host, one } = await twoRunningServices()
      const result = accepted(await world.gives(host, one, 'svc-one', { to: undefined }))
      expect(result.owner).toBe(one)
      expect(world.store.workById(result.piece)).toMatchObject({ owner: one, givenBy: one })
    })

    it('two simultaneous reciprocal Gives both reach their respective service queues', async () => {
      const { host, one, two } = await twoRunningServices()
      const [toTwo, toOne] = await Promise.all([
        world.gives(host, one, 'svc-two', { title: 'To two', to: undefined }),
        world.gives(host, two, 'svc-one', { title: 'To one', to: undefined }),
      ])
      expect(world.store.workById(accepted(toTwo).piece)).toMatchObject({
        owner: two,
        givenBy: one,
      })
      expect(world.store.workById(accepted(toOne).piece)).toMatchObject({
        owner: one,
        givenBy: two,
      })
    })

    it('keeps its place in the queue across a restart, read off the order the pieces were given', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      const one = accepted(await world.gives(host, first, 'browser-driver', { title: 'One' }))
      await handedOver(one.owner, one.piece)
      await vi.waitFor(() => {
        expect(world.ledger(one.owner).some((row) => row.type === 'permission_request')).toBe(true)
      })
      accepted(await world.gives(host, second, 'browser-driver', { title: 'Two' }))
      accepted(await world.gives(host, first, 'browser-driver', { title: 'Three' }))
      await host.closeAll()
      const info = vi.spyOn(console, 'info').mockImplementation(() => {})
      const next = world.aHost()
      info.mockRestore()
      expect(next.pieceBoard(first).gave.map((row) => [row.title, row.queuedBehind])).toEqual([
        ['One', undefined],
        ['Three', 2],
      ])
      expect(next.pieceBoard(second).gave.map((row) => row.queuedBehind)).toEqual([1])
    })

    it('outlives a restart queued even where the services list can’t be read', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      const busy = await aServiceAtWork(host, first)
      const given = accepted(await world.gives(host, first, 'browser-driver'))
      await host.closeAll()
      world.loseTheKept()
      const quiet = [
        vi.spyOn(console, 'info').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
      ]
      const next = world.aHost()
      for (const spy of quiet) spy.mockRestore()
      const restarted = world
        .ledger(given.owner)
        .flatMap((row) => (row.type === 'work_restarted' ? [...(row.pieces ?? [])] : []))
      expect(restarted).not.toContain(given.piece)
      expect(world.store.piecesOwnedBy(busy.owner).map((piece) => piece.state)).toEqual([
        'stalled',
        'waiting',
      ])
      expect(next.pieceBoard(first).gave.map((row) => row.queuedBehind)).toEqual([undefined, 1])
    })

    it('a give whose piece can’t be written leaves the one conversation recorded, and nothing given', async () => {
      const svc = world.anAgent('browser-driver')
      world.anAgent('caller', 'nothing kept')
      let refuseThePiece = true
      const failing = new Proxy(world.store, {
        get(target, key, receiver) {
          if (key === 'recordGive') {
            return (...args: Parameters<SessionStore['recordGive']>) => {
              if (refuseThePiece) throw new Error('database disk image is malformed')
              target.recordGive(...args)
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
      const before = world.conversationsRecorded()
      await expect(world.gives(host, caller, 'browser-driver')).rejects.toThrow()
      const service = world.kept(svc.id)?.serviceConversation
      expect(service).toBeDefined()
      expect(world.conversationsRecorded()).toBe(before + 1)
      expect(world.store.piecesOwnedBy(service ?? '')).toEqual([])
      expect(world.store.piecesGivenBy(caller)).toEqual([])

      refuseThePiece = false
      const given = accepted(await world.gives(host, caller, 'browser-driver'))
      expect(given.owner).toBe(service)
      expect(given.queuedBehind).toBe(0)
      await handedOver(given.owner, given.piece)
      expect(world.conversationsRecorded()).toBe(before + 1)
      expect(world.startedAs).toEqual(['caller', 'browser-driver'])
    })

    it('keeps the model and effort a give asked for, for its turn', async () => {
      const { host, first } = await aServiceAndTwoCallers()
      const given = accepted(
        await world.gives(host, first, 'browser-driver', {
          model: 'fake-claude-a',
          effort: 'high',
        }),
      )
      const row = world
        .ledger(given.owner)
        .find((event) => event.type === 'work_given' && event.piece === given.piece)
      expect(row).toMatchObject({ asked: { model: 'fake-claude-a', effort: 'high' } })
      // The answer says the pair kept for its turn, not what the service's row last ran on.
      expect(given.runsOn).toMatchObject({ model: 'fake-claude-a', effort: 'high' })
      // …and a give that asks for none keeps none.
      const plain = accepted(await world.gives(host, first, 'browser-driver'))
      const plainRow = world
        .ledger(plain.owner)
        .find((event) => event.type === 'work_given' && event.piece === plain.piece)
      expect(plainRow).not.toHaveProperty('asked')
    })

    it('an agent whose entry can’t be settled is given work as today, unless the database holds its service’s conversation', async () => {
      // An entry naming a conversation the database never recorded: it can't be settled.
      const lost = world.anAgent('lost-service', 'nothing kept')
      const born = world.anAgent('born-service', 'nothing kept')
      world.anAgent('caller', 'nothing kept')
      world.store.create({
        id: 'sess_born_unnamed',
        provider: 'claude',
        cwd: world.folder,
        approvalMode: 'ask',
        profileId: 'born-service',
        service: true,
      })
      writeProfileExecution(world.db, {
        profiles: {
          [lost.id]: {
            kind: 'service',
            identityCreatedAt: lost.createdAt,
            serviceConversation: 'sess_never_recorded',
          },
          [born.id]: {
            kind: 'service',
            identityCreatedAt: born.createdAt,
            serviceConversation: 'sess_other',
          },
        },
      })
      const host = world.aHost()
      expect(host.profileKindOf('lost-service')).toBe('unknown')
      const caller = await world.aPersonOpens(host, 'caller')
      const ordinary = accepted(await world.gives(host, caller, 'lost-service'))
      expect(world.store.parentOf(ordinary.owner)).toBe(caller)
      const unknown = await world.gives(host, caller, 'born-service')
      expect(refusedAs(unknown)).toBe('its-kind-is-unknown')
      // The give answer adds "Not sent: " only to a reason without it, so the reason opens with it once.
      expect(unknown.ok ? '' : unknown.refusal.reason).toMatch(/^Not sent: (?!Not )/)
    })

    it('records a public Message from the queued caller and keeps the internal queue rule', async () => {
      const { host, first, second } = await aServiceAndTwoCallers()
      const { owner: service } = await aServiceAtWork(host, first)
      accepted(await world.gives(host, second, 'browser-driver', { title: 'Queued' }))
      const before = world.ledger(service).length
      await expect(
        host.queueMessage(service, 'a note', { ownerId: agentCallerId(second) }),
      ).rejects.toThrow()
      expect(world.ledger(service).length).toBe(before)
      const tool = agentToolsFor(host, second).tools.find((one) => one.name === 'message_agent')!
      const said = await tool.call({ agent: service, text: 'a note from the queued caller' })
      expect(said.structured, said.text).toMatchObject({
        outcome: 'ok',
        delivery: 'queued',
        receipt: { recipient: { id: service, state: { kind: 'queued' } } },
      })
      const receipt = (said.structured as { receipt: SendReceipt }).receipt
      expect(world.ledger(service).slice(before)).toContainEqual(
        expect.objectContaining({
          type: 'message_queued',
          messageId: receipt.recorded.id,
          relayedFrom: second,
          text: 'a note from the queued caller',
        }),
      )
      await expect(
        host.queueMessage(service, 'a note', { ownerId: agentCallerId(first) }),
      ).resolves.toMatchObject({ outcome: 'queued' })
      expect(world.startedAs).toEqual(['caller', 'other-caller', 'browser-driver'])
    })
  })

  it('a service is never given work in the services list’s file without its one conversation in it', async () => {
    const svc = world.anAgent('browser-driver')
    world.anAgent('caller', 'nothing kept')
    const host = world.aHost()
    const caller = await world.aPersonOpens(host, 'caller')
    const given = accepted(await world.gives(host, caller, 'browser-driver'))
    const read = readProfileExecution(world.db)
    expect(read.readable && read.kept.profiles[svc.id]?.serviceConversation).toBe(given.owner)
  })
})
