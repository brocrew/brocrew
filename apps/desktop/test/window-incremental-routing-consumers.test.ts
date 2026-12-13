import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { RuntimeStatesMessage } from '../src/shared/runtime-ipc'
import { aServiceWorld } from './helpers/a-service-world'

afterEach(() => {
  vi.useRealTimers()
})

it('publishes the same states and Dock count through consecutive routing snapshots', async () => {
  vi.useFakeTimers({ toFake: ['setImmediate', 'clearImmediate'] })

  const sample = async (full: boolean) => {
    const world = aServiceWorld()
    const profile = world.anAgent('fictional-routing-agent', 'normal', 'codex')
    const previous = 'fictional-predecessor'
    const replacement = 'fictional-successor'
    const openAsker = 'fictional-open-asker'
    const resolvedAsker = 'fictional-resolved-asker'
    const personAsker = 'fictional-person-asker'
    const unreadAsker = 'fictional-unread-asker'
    for (const id of [previous, replacement, openAsker, resolvedAsker, personAsker, unreadAsker])
      world.store.create({
        id,
        provider: 'codex',
        profileId: profile.id,
        cwd: world.folder,
        approvalMode: 'ask',
      })

    const record = (id: string, event: TranscriptEvent) =>
      world.store.append(id, world.store.nextOrdinal(id), event, world.clock++)
    const question = (
      id: string,
      destination: { to: 'a-person' } | { to: 'an-agent'; parent: string },
    ) => {
      // Startup repair keeps app questions open for conversations that launched.
      record(id, { type: 'launched' })
      const requestId = `request-${id}`
      record(id, {
        type: 'question_asked',
        requestId,
        prompt: 'A fictional question',
        questions: [{ id: 'pick', prompt: 'Choose', options: [{ label: 'Continue' }] }],
      })
      record(id, { type: 'request_routed', requestId, ...destination })
      return requestId
    }
    const open = question(openAsker, { to: 'an-agent', parent: previous })
    const resolved = question(resolvedAsker, { to: 'an-agent', parent: previous })
    record(resolvedAsker, { type: 'request_resolved', id: resolved })
    const person = question(personAsker, { to: 'a-person' })
    question(unreadAsker, { to: 'a-person' })
    world.db
      .prepare(
        "UPDATE events SET payload = json_set(payload, '$.to', 'bad-route') WHERE session_id = ? AND type = 'request_routed'",
      )
      .run(unreadAsker)
    record(previous, { type: 'replaced_by', sessionId: replacement })
    record(replacement, { type: 'replaces', sessionId: previous })

    const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
    const pushed: RuntimeStatesMessage[] = []
    let patches = 0
    const host = world.aHost({
      deferStartupUntilFirstList: true,
      windowReader: {
        async read(query): Promise<WindowReadResult> {
          const result = engine.read(
            full && 'reuse' in query && query.reuse !== undefined
              ? { ...query, reuse: { ...query.reuse, routing: undefined } }
              : query,
          )
          const routing =
            result.kind === 'incidents'
              ? result.routing
              : result.kind === 'publication'
                ? result.states
                : result.kind === 'routes'
                  ? result
                  : null
          if (routing?.routingDelta !== undefined) patches++
          return result
        },
        close: async () => engine.close(),
      },
      windowWriterStamp: windowWriterSampler(world.db, () => true),
      statesMoved: (message) => pushed.push(message),
    })
    async function observe() {
      const count = await host['listingsAndWindowReads'].waitingOnAPersonForTheDock(undefined)
      const unread = host['waitingRowsUnread']
      for (const id of [replacement, personAsker, openAsker]) host['stateMayHaveMoved'](id)
      await vi.runAllTimersAsync()
      const last = new Map(
        pushed.flatMap((message) =>
          message.moved.map(({ conversation, state }) => [conversation, state] as const),
        ),
      )
      expect(last.get(replacement)).toBeDefined()
      expect(last.get(openAsker)).toBeDefined()
      expect(last.get(personAsker)).toBeDefined()
      const states = [...last].sort(([left], [right]) => left.localeCompare(right))
      const { published, ...waiting } = await host.personsQueue()
      void published
      expect(waiting).not.toHaveProperty('refused')
      return { count, unread, states, waiting }
    }
    try {
      expect(host['deliveryAndWindow'].theIdsItStandsFor(replacement)).toContain(previous)
      expect(world.store.routedRequestsOf(openAsker)).toEqual([
        expect.objectContaining({ requestId: open, state: 'open', parent: previous }),
      ])
      expect(world.store.questionStatesIn(openAsker).get(open)?.raisedBy).toBe('this-app')
      const first = await observe()
      record(openAsker, { type: 'request_resolved', id: open })
      record(personAsker, { type: 'question_withdrawn', requestId: person })
      const second = await observe()
      if (!full) expect(patches).toBeGreaterThan(0)
      return { first, second }
    } finally {
      await world.cleanUp()
    }
  }

  const full = await sample(true)
  expect(full.first.count).toBeGreaterThan(full.second.count)
  expect(full.first.unread).toBeGreaterThan(0)
  expect(full.first.states.map(([, state]) => state.is)).toEqual([
    'waiting-on-an-answer',
    'needs-you',
    'owes-an-answer',
  ])
  expect(full.second.states.map(([, state]) => state.is)).toEqual(['idle', 'idle', 'idle'])
  expect(await sample(false)).toEqual(full)
})
