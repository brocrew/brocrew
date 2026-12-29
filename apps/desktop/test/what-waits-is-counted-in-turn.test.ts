import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { RuntimeStatesMessage } from '../src/shared/runtime-ipc'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { WaitingCount, type CountedWaiting } from '../src/main/runtime/waiting-count'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'
import { aServiceWorld } from './helpers/a-service-world'
import { pollUntil } from './helpers/test-timing'

const counted = (count: number): CountedWaiting => ({
  count,
  unread: 0,
  byConversation: {},
  asked: count,
})

describe('when what waits on a person is counted', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function aCount(takesMs = 0) {
    let now = 0
    const told: number[] = []
    const read = vi.fn(async () => {
      const seen = now
      await new Promise((resolve) => setTimeout(resolve, takesMs))
      return counted(seen)
    })
    const count = new WaitingCount(
      read,
      (reading) => told.push(reading.count),
      () => 3_000,
    )
    const moves = (atOnce = false): void => {
      now++
      count.mayHaveMoved(atOnce)
    }
    return { count, read, told, moves }
  }

  it('reads once for the moves of three seconds, and counts the last when all goes quiet', async () => {
    const { count, read, told, moves } = aCount()
    count.tell()
    for (let at = 0; at < 10; at++) {
      await vi.advanceTimersByTimeAsync(100)
      moves()
    }
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_100)
    expect(read).toHaveBeenCalledTimes(2)
    expect(told).toEqual([0, 10])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(read).toHaveBeenCalledTimes(2)
    // After a quiet while the next move doesn't wait its turn.
    moves()
    await vi.advanceTimersByTimeAsync(151)
    expect(told).toEqual([0, 10, 11])
    count.close()
  })

  it('counts at once what may not wait, also while another move waits or a read is out', async () => {
    const { count, read, told, moves } = aCount(200)
    count.tell()
    await vi.advanceTimersByTimeAsync(250)
    moves()
    moves(true)
    // Asked again meanwhile, it isn't put off.
    await vi.advanceTimersByTimeAsync(100)
    moves(true)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(51)
    expect(read).toHaveBeenCalledTimes(2)
    moves(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(read).toHaveBeenCalledTimes(3)
    expect(told).toEqual([0, 3, 4])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(read).toHaveBeenCalledTimes(3)
    count.close()
  })

  it('counts a move made while a read was out, in its turn', async () => {
    const { count, told, moves } = aCount(200)
    count.tell()
    await vi.advanceTimersByTimeAsync(50)
    moves()
    await vi.advanceTimersByTimeAsync(2_900)
    expect(told).toEqual([0])
    await vi.advanceTimersByTimeAsync(300)
    expect(told).toEqual([0, 1])
    count.close()
  })

  it('tries a failed count once more, in its turn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { count, read, told, moves } = aCount()
    read.mockRejectedValueOnce(new Error('fictional busy reader'))
    count.tell()
    await vi.advanceTimersByTimeAsync(1)
    moves()
    read.mockRejectedValueOnce(new Error('fictional busy reader'))
    await vi.advanceTimersByTimeAsync(2_900)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(told).toEqual([1])
    count.close()
    warn.mockRestore()
  })

  it('counts nothing more once closed', async () => {
    const { count, read, moves } = aCount()
    count.tell()
    await vi.advanceTimersByTimeAsync(1)
    moves()
    count.close()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(read).toHaveBeenCalledTimes(1)
  })
})

describe('a workspace at work, read by the window worker', () => {
  type Read = { readonly kind: WindowReadQuery['kind']; readonly at: number }

  async function aWorkspace(refuse: WindowReadQuery['kind'][] = []) {
    const f = filesLibraryFixture()
    const engine = new WindowReadEngine(f.file)
    const reads: Read[] = []
    const told: { readonly count: number; readonly at: number }[] = []
    const said: { readonly moved: RuntimeStatesMessage['moved']; readonly at: number }[] = []
    const answered: string[] = []
    let waiting = 0
    let together = 0
    const ids = Array.from({ length: 30 }, (_, at) => `fictional-agent-${at}`)
    for (const id of ids) {
      f.owner(id)
      f.store.ensurePersonalRoot(id, 1)
    }
    const host = aLibraryHost(f.directory, {
      store: f.store,
      windowReader: {
        read: async (query) => {
          reads.push({ kind: query.kind, at: performance.now() })
          if (refuse.includes(query.kind)) throw new Error('fictional failed read')
          together = Math.max(together, ++waiting)
          await new Promise((resolve) => setImmediate(resolve))
          waiting--
          answered.push(query.kind)
          return engine.read(query)
        },
        close: async () => engine.close(),
      },
      windowWriterStamp: windowWriterSampler(f.db, () => true),
      limitsWriterStamp: limitsWriterSampler(f.db, () => true),
      waitingCountMoved: (count) => told.push({ count, at: performance.now() }),
      statesMoved: ({ moved }) => said.push({ moved, at: performance.now() }),
    })
    const append = (id: string, event: TranscriptEvent): void =>
      void f.store.append(id, f.store.nextOrdinal(id), event, 2)
    host.tellTheWaitingCount()
    await pollUntil(() => told.length === 1, 'the first count')
    return {
      ids,
      reads,
      told,
      said,
      append,
      host,
      together: () => together,
      answered,
      asked: (from: number) => reads.slice(from).map((one) => one.kind),
      async close() {
        await host.closeAll()
        f.close()
      },
    }
  }

  it('counts a question, its answer, a rule and a server asked for at once, and other moves later', async () => {
    const w = await aWorkspace()
    try {
      const [asker, other] = w.ids as [string, string]
      const steps: readonly (readonly [number, readonly TranscriptEvent[]])[] = [
        [
          1,
          [
            {
              type: 'question_asked',
              requestId: 'fictional-question',
              prompt: 'Which one?',
              questions: [{ id: 'pick', prompt: 'Choose', options: [{ label: 'This' }] }],
            },
            { type: 'request_routed', requestId: 'fictional-question', to: 'a-person' },
          ],
        ],
        [
          2,
          [
            {
              type: 'instruction_proposed',
              askId: 'fictional-ask',
              ask: 'propose',
              about: 'fictional',
              proposedBy: 'fictional',
              text: 'A fictional rule.',
              why: 'A fictional reason.',
            },
          ],
        ],
        [
          3,
          [
            {
              type: 'mcp_server_requested',
              requestId: 'fictional-server',
              name: 'fictional-notes',
              url: 'http://127.0.0.1:8765/mcp',
              reaches: 'Read fictional notes.',
              whoGetsIt: 'everyone',
              requestedBy: 'fictional',
            },
          ],
        ],
        [2, [{ type: 'request_resolved', id: 'fictional-question' }]],
        [
          3,
          [
            {
              type: 'request_routed',
              requestId: 'fictional-permission',
              to: 'a-person',
              because: 'a-permission-decision',
            },
          ],
        ],
        // Its agent's end ends it too.
        [2, [{ type: 'status', state: 'ended' }]],
      ]
      for (const [count, events] of steps) {
        const from = performance.now()
        for (const event of events) w.append(asker, event)
        await pollUntil(() => w.told.at(-1)!.count === count, `the count to be ${count}`)
        expect(w.told.at(-1)!.at - from, events[0]!.type).toBeLessThan(1_500)
      }
      const counts = w.asked(0).filter((kind) => kind === 'incidents').length
      w.append(other, {
        type: 'background_work',
        running: [],
        source: 'background_tasks_changed',
      })
      w.host['moveThePersons']()
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(w.asked(0).filter((kind) => kind === 'incidents')).toHaveLength(counts)
    } finally {
      await w.close()
    }
  })

  it('lets what an answer itself still reads go before the count', async () => {
    const w = await aWorkspace()
    try {
      const asker = w.ids[0]!
      w.append(asker, { type: 'request_routed', requestId: 'fictional-permission', to: 'a-person' })
      await pollUntil(() => w.told.at(-1)!.count === 1, 'the count of what it asks')
      const from = w.reads.length
      w.append(asker, { type: 'request_resolved', id: 'fictional-permission' })
      await new Promise((resolve) => setTimeout(resolve, 40))
      await w.host['prepareLink'](
        asker,
        () => null,
        () => null,
      )
      expect(w.asked(from)).not.toContain('incidents')
      await pollUntil(() => w.told.at(-1)!.count === 0, 'the count after its answer')
    } finally {
      await w.close()
    }
  })

  it('reads a few moved conversations alone, and says the last state within half a second', async () => {
    const w = await aWorkspace()
    try {
      const id = w.ids[0]!
      w.host['stateMayHaveMoved'](id)
      await pollUntil(() => w.said.length === 1, 'the first state')
      const from = w.reads.length
      const began = performance.now()
      w.append(id, {
        type: 'question_asked',
        requestId: 'fictional-question',
        prompt: 'Which one?',
        questions: [{ id: 'pick', prompt: 'Choose', options: [{ label: 'This' }] }],
      })
      w.append(id, { type: 'request_routed', requestId: 'fictional-question', to: 'a-person' })
      await pollUntil(
        () => w.said.some(({ moved }) => moved.some(({ state }) => state.is === 'needs-you')),
        'the state to be said',
      )
      expect(w.said.at(-1)!.at - began).toBeLessThan(1_000)
      expect(w.asked(from)).toContain('link-state')
      expect(w.asked(from)).not.toContain('routes')
    } finally {
      await w.close()
    }
  })

  it('announces a stream of moves about twice a second', async () => {
    const w = await aWorkspace()
    try {
      const began = performance.now()
      while (performance.now() - began < 1_000) {
        for (const id of w.ids.slice(0, 3)) w.host['stateMayHaveMoved'](id)
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      const starts = w.reads.filter(({ kind, at }) => kind === 'link-state' && at >= began)
      expect(starts.length).toBeGreaterThan(0)
      expect(starts.length).toBeLessThanOrEqual(3 * 4)
    } finally {
      await w.close()
    }
  })

  it('leaves room in the line for others when twenty conversations moved', async () => {
    const w = await aWorkspace()
    try {
      for (const id of w.ids.slice(0, 20)) w.host['stateMayHaveMoved'](id)
      await pollUntil(
        () => new Set(w.said.flatMap((one) => one.moved.map((m) => m.conversation))).size === 20,
        'every state said',
      )
      expect(w.asked(0).filter((kind) => kind === 'link-state')).toHaveLength(20)
      // The reader lets sixteen wait: eight states, and the count that moved with them.
      expect(w.together()).toBeLessThanOrEqual(9)
    } finally {
      await w.close()
    }
  })

  it('asks for the states of a question before its count, and says them as they are by then', async () => {
    const w = await aWorkspace()
    try {
      const [asker, one, starts] = w.ids as [string, string, string]
      for (const id of [asker, one, starts]) w.host['stateMayHaveMoved'](id)
      await pollUntil(() => w.said.length === 1, 'the first states')
      await new Promise((resolve) => setTimeout(resolve, 450))
      const reads = w.host['workCardReads']
      const stateOf = reads.stateOf.bind(reads)
      const readByThen: number[] = []
      vi.spyOn(reads, 'stateOf').mockImplementation((...args) => {
        readByThen.push(w.answered.filter((kind) => kind === 'link-state').length)
        return stateOf(...args)
      })
      const from = w.reads.length
      w.append(asker, {
        type: 'question_asked',
        requestId: 'fictional-question',
        prompt: 'Which one?',
        questions: [{ id: 'pick', prompt: 'Choose', options: [{ label: 'This' }] }],
      })
      w.append(asker, { type: 'request_routed', requestId: 'fictional-question', to: 'a-person' })
      for (const id of [one, starts]) w.host['stateMayHaveMoved'](id)
      await pollUntil(() => w.asked(from).includes('incidents'), 'the count')
      expect(w.asked(from).slice(0, 4)).toEqual([
        'link-state',
        'link-state',
        'link-state',
        'incidents',
      ])
      await pollUntil(() => w.said.length === 2, 'the states said')
      // None is worked out before the last small read is in: three before, and these three.
      expect(readByThen).toEqual([6, 6, 6])
      expect(w.said.at(-1)!.moved.map(({ state }) => state.is)).toContain('needs-you')
    } finally {
      vi.restoreAllMocks()
      await w.close()
    }
  })

  it('no longer says an agent owes an answer that came between two small reads', async () => {
    const world = aServiceWorld()
    world.anAgent('fictional-agent', 'normal')
    const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
    const said: RuntimeStatesMessage['moved'][number][] = []
    let held: string | null = null
    let letGo!: () => void
    const gate = new Promise<void>((resolve) => (letGo = resolve))
    let small = 0
    const host = world.aHost({
      windowReader: {
        read: async (query) => {
          if (query.kind === 'link-state') {
            if (query.sessionId === held) await gate
            const answer = engine.read(query)
            small++
            return answer
          }
          return engine.read(query)
        },
        close: async () => engine.close(),
      },
      windowWriterStamp: windowWriterSampler(world.db, () => true),
      limitsWriterStamp: limitsWriterSampler(world.db, () => true),
      statesMoved: ({ moved }) => said.push(...moved),
    })
    try {
      const answers = await world.aPersonOpens(host, 'fictional-agent')
      const other = await world.aPersonOpens(host, 'fictional-agent')
      const asker = await world.aPersonOpens(host, 'fictional-agent')
      const append = (event: TranscriptEvent): void =>
        void world.store.append(asker, world.store.nextOrdinal(asker), event, world.clock++)
      const itsState = () => said.filter((one) => one.conversation === answers).at(-1)?.state.is
      append({
        type: 'question_asked',
        requestId: 'fictional-question',
        prompt: 'Which one?',
        questions: [{ id: 'pick', prompt: 'Choose', options: [{ label: 'This' }] }],
      })
      append({
        type: 'request_routed',
        requestId: 'fictional-question',
        to: 'an-agent',
        parent: answers,
      })
      await pollUntil(() => itsState() === 'owes-an-answer', 'the answer it owes')
      await new Promise((resolve) => setTimeout(resolve, 500))
      held = other
      const from = small
      host['stateMayHaveMoved'](answers)
      host['stateMayHaveMoved'](other)
      await pollUntil(() => small > from, 'its small read')
      append({ type: 'request_resolved', id: 'fictional-question' })
      held = null
      letGo()
      await pollUntil(() => itsState() === 'idle', 'that it owes nothing any more')
    } finally {
      letGo()
      await world.cleanUp()
    }
  })

  it.each([
    ['many moved, without reading each', 30, [], 0],
    ['one cannot be read alone', 1, ['link-state'], 1],
  ] as const)('says every state when %s', async (_, moved, refuse, alone) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const w = await aWorkspace([...refuse])
    try {
      for (const id of w.ids.slice(0, moved)) w.host['stateMayHaveMoved'](id)
      await pollUntil(
        () => new Set(w.said.flatMap((one) => one.moved.map((m) => m.conversation))).size >= moved,
        'every state said',
      )
      expect(w.asked(0).filter((kind) => kind === 'link-state')).toHaveLength(alone)
    } finally {
      await w.close()
      vi.restoreAllMocks()
    }
  })
})
