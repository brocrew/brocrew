import { waitFor } from './lib/f093-host'
import { expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { PieceRow } from '../src/shared/task-contracts'
import type { WorkOutOf } from '../src/main/runtime/work-records'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { WindowReadUnavailable } from '../src/main/database/window-reads'
import { THE_APP_ITSELF } from '../src/main/runtime/conversation-caller'
import { RecordingSink } from './lib/host-fixture'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'

async function aDelayedRead() {
  const stackLimit = Error.stackTraceLimit
  Error.stackTraceLimit = 40
  const f = filesLibraryFixture()
  const runtime = new FakeRuntime('codex')
  const engine = new WindowReadEngine(f.file)
  for (const id of ['fictional-giver', 'fictional-holder'])
    f.store.create({
      id,
      provider: 'codex',
      model: 'fake-codex-a',
      profileId: 'fictional-profile',
      cwd: f.directory,
      approvalMode: 'ask',
    })
  const root = f.store.ensurePersonalRoot('fictional-giver', 1)
  const piece = {
    piece: 'fictional-piece',
    parent: root.piece,
    givenBy: 'fictional-giver',
    title: 'Fictional work',
    brief: 'Return a fictional result.',
  }
  for (const id of ['fictional-giver', 'fictional-holder']) {
    const issued = await runtime.start({
      providerHome: f.directory,
      cwd: f.directory,
      approvalMode: 'ask',
      model: 'fake-codex-a',
    })
    f.store.append(
      id,
      f.store.nextOrdinal(id),
      { type: 'session', state: 'started', ref: issued.ref },
      3,
    )
    await issued.close()
  }
  const announced: { what: string }[] = []
  const host = aLibraryHost(f.directory, {
    announce: (message) => announced.push(message),
    store: f.store,
    createRuntime: () => runtime,
    afterFirstWindowLoad: new Promise<void>(() => {}),
    windowWriterStamp: windowWriterSampler(f.db, () => true),
    windowReader: { read: async (query) => engine.read(query), close: async () => {} },
  })
  await host.resumeSession('fictional-giver', new RecordingSink('fictional-window'))
  await host.resumeSession('fictional-holder', new RecordingSink('fictional-holder-window'))
  const parent = host['slots'].get('fictional-giver')!.session!
  const holder = host['slots'].get('fictional-holder')!.session!
  f.store.recordGive(
    { ...piece, owner: 'fictional-holder', number: 1, folder: null, inputs: [] },
    f.store.nextOrdinal('fictional-holder'),
    { ...piece, type: 'work_given', label: root.label + '.1' },
    2,
  )
  await new Promise<void>((resolve) => setImmediate(resolve))
  await parent.telling
  const original = f.store.piecesOwnedBy.bind(f.store)
  let held: readonly PieceRow[] = original('fictional-holder').map((row) => ({
    ...row,
    state: 'stalled',
    stalledBecause: 'turn_interrupted',
    stalledAt: Date.now() + 10,
  }))
  const heldRead = vi
    .spyOn(f.store, 'piecesOwnedBy')
    .mockImplementation((id, ...rest) =>
      id === 'fictional-holder' ? [...held] : original(id, ...rest),
    )
  const reads: { resolve: (work: WorkOutOf) => void; reject: (error: unknown) => void }[] = []
  const workerReads = vi
    .spyOn(host, 'openWorkOfEach')
    .mockImplementation(() => new Promise((resolve, reject) => reads.push({ resolve, reject })))
  const queued = vi
    .spyOn(host, 'queueMessage')
    .mockResolvedValue({ outcome: 'queued', messageId: 'fictional-notice' })
  const foldStacks: string[] = []
  const given = f.store.piecesGivenBy.bind(f.store)
  const folded = vi.spyOn(f.store, 'piecesGivenBy').mockImplementation((...args) => {
    foldStacks.push(new Error().stack ?? '')
    return given(...args)
  })
  return {
    host,
    reads,
    queued,
    folded,
    foldStacks,
    parent,
    holder,
    announced,
    restoreHeldRead: () => heldRead.mockRestore(),
    restoreWorkerRead: () => workerReads.mockRestore(),
    notices: host['stallNotices'],
    move(state: 'working' | 'answered') {
      held = held.map((row) => ({ ...row, state, stalledBecause: null, stalledAt: null }))
    },
    answer(index: number) {
      reads[index]!.resolve(() => [])
    },
    async close() {
      workerReads.mockRestore()
      for (const read of reads) read.resolve(() => [])
      await host.closeAll()
      await parent.telling
      engine.close()
      vi.restoreAllMocks()
      f.close()
      Error.stackTraceLimit = stackLimit
    },
  }
}

it.each(['working', 'answered'] as const)(
  'a delayed reply does not report work that is now %s',
  async (state) => {
    const f = await aDelayedRead()
    try {
      const reading = f.notices.tellWhoeverGaveTheWork('fictional-holder')
      await Promise.resolve()
      expect(f.reads).toHaveLength(1)
      f.move(state)
      f.answer(0)
      await reading
      await f.parent.telling
      expect(f.queued).not.toHaveBeenCalled()
      expect(f.folded, f.foldStacks.join('\n')).not.toHaveBeenCalled()
    } finally {
      await f.close()
    }
  },
)

it('statuses during a read share the next read and deliver one notice', async () => {
  const f = await aDelayedRead()
  try {
    const first = f.notices.tellWhoeverGaveTheWork('fictional-holder')
    await Promise.resolve()
    const second = f.notices.tellWhoeverGaveTheWork('fictional-holder')
    expect(f.reads).toHaveLength(1)
    f.answer(0)
    await waitFor(() => f.reads.length === 2, 'the next batch to be read')
    f.answer(1)
    await Promise.all([first, second])
    await f.parent.telling
    expect(f.queued).toHaveBeenCalledTimes(1)
    expect(f.folded, f.foldStacks.join('\n')).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('a final notice completes after its holder has released its slot', async () => {
  const f = await aDelayedRead()
  try {
    // A finalizer's notice belongs to the work, even after its provider life ends.
    const reading = f.notices.settleTheNoticesFor(f.holder)
    await Promise.resolve()
    expect(f.reads).toHaveLength(1)
    await f.host.close(f.holder.id, THE_APP_ITSELF)
    expect(f.host['slots'].has(f.holder.id)).toBe(false)
    f.restoreWorkerRead()
    for (let index = 0; index < f.reads.length; index++) f.answer(index)
    await reading
    await f.parent.telling
    expect(f.queued).toHaveBeenCalledTimes(1)
  } finally {
    await f.close()
  }
})

it('a genuinely failed reader sends the notice by the old read once', async () => {
  const f = await aDelayedRead()
  try {
    f.restoreWorkerRead()
    const reader = vi
      .spyOn(f.host['deps'].windowReader!, 'read')
      .mockRejectedValue(new WindowReadUnavailable('failed', 'worker-read-failed'))
    await f.notices.tellWhoeverGaveTheWork('fictional-holder')
    await f.parent.telling
    expect(f.queued).toHaveBeenCalledTimes(1)
    expect(reader).toHaveBeenCalledTimes(1)
    expect(f.folded.mock.calls.map(([giver]) => giver)).toEqual(['fictional-holder'])
  } finally {
    await f.close()
  }
})

it('a busy reader retries without another status and never folds on main', async () => {
  const f = await aDelayedRead()
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.useFakeTimers()
  try {
    const reading = f.notices.tellWhoeverGaveTheWork('fictional-holder')
    await Promise.resolve()
    f.reads[0]!.reject(new WindowReadUnavailable('busy'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.reads).toHaveLength(2)
    f.reads[1]!.reject(new WindowReadUnavailable('busy'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.reads).toHaveLength(3)
    expect(f.queued).not.toHaveBeenCalled()
    expect(f.folded).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('worker-busy'))
    f.answer(2)
    await reading
    await f.parent.telling
    expect(f.queued).toHaveBeenCalledTimes(1)
    expect(f.folded).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    await f.close()
  }
})

it('a busy notice stops retrying when the app closes', async () => {
  const f = await aDelayedRead()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.useFakeTimers()
  try {
    const reading = f.notices.tellWhoeverGaveTheWork('fictional-holder')
    await Promise.resolve()
    f.reads[0]!.reject(new WindowReadUnavailable('busy'))
    await vi.advanceTimersByTimeAsync(0)
    await f.host.closeAll()
    await vi.advanceTimersByTimeAsync(1000)
    await reading
    expect(f.reads).toHaveLength(1)
    expect(f.queued).not.toHaveBeenCalled()
    expect(f.folded).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    await f.close()
  }
})

it('a failed window refresh is reported without rejecting the notice read', async () => {
  const f = await aDelayedRead()
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const windowChanges: { theWorldMoved(what: 'work'): void } = f.notices['host']
    vi.spyOn(windowChanges, 'theWorldMoved').mockImplementationOnce(() => {
      throw new Error('Fictional window refresh failed')
    })
    const reading = f.notices.sayWhatMoved('fictional-holder')
    await Promise.resolve()
    const later = f.notices.tellWhoeverGaveTheWork('fictional-holder')
    f.answer(0)
    await waitFor(() => f.reads.length === 2, 'the next batch despite the failed refresh')
    f.answer(1)
    await expect(Promise.all([reading, later])).resolves.toEqual([undefined, undefined])
    await f.parent.telling
    expect(f.queued).toHaveBeenCalledTimes(1)
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Fictional window refresh failed'))
  } finally {
    await f.close()
  }
})

it('a reply after the app closes neither reads the store nor tells a giver', async () => {
  const f = await aDelayedRead()
  try {
    const reading = f.notices.tellWhoeverGaveTheWork('fictional-holder')
    await Promise.resolve()
    const closing = f.host.closeAll()
    const owned = vi.spyOn(f.host['deps'].store, 'piecesOwnedBy')
    owned.mockClear()
    f.answer(0)
    await reading
    await closing
    expect(owned).not.toHaveBeenCalled()
    expect(f.queued).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('sixty registration baselines issue no reads, refreshes or agent messages', async () => {
  const f = await aDelayedRead()
  try {
    f.announced.length = 0
    for (let index = 0; index < 60; index++) f.notices.takeWhatItHolds('fictional-holder-' + index)
    expect(f.reads).toHaveLength(0)
    expect(f.announced).toHaveLength(0)
    expect(f.queued).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('sixty first status reads share one worker read and one work announcement', async () => {
  const f = await aDelayedRead()
  try {
    const store = f.host['deps'].store
    const before = store.piecesOwnedBy.bind(store)
    const row = before('fictional-holder')[0]!
    vi.spyOn(store, 'piecesOwnedBy').mockImplementation((id, ...rest) =>
      id.startsWith('fictional-returning-')
        ? [
            {
              ...row,
              owner: id,
              piece: id + '-work',
              state: 'working',
              stalledBecause: null,
              stalledAt: null,
            },
          ]
        : before(id, ...rest),
    )
    f.announced.length = 0
    const pending = Array.from({ length: 60 }, (_, index) => {
      const holder = 'fictional-returning-' + index
      f.notices.takeWhatItHolds(holder)
      return f.notices.tellWhoeverGaveTheWork(holder)
    })
    await Promise.resolve()
    expect(f.reads).toHaveLength(1)
    f.answer(0)
    await Promise.all(pending)
    expect(f.announced.filter(({ what }) => what === 'work')).toHaveLength(1)
    expect(f.queued).not.toHaveBeenCalled()
    expect(f.folded, f.foldStacks.join('\n')).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('held words that start the next life do not send a false stall notice', async () => {
  const f = await aDelayedRead()
  try {
    f.restoreHeldRead()
    f.queued.mockRestore()
    const queued = vi.spyOn(f.host, 'queueMessage')
    const window = new RecordingSink('fictional-holder-window')
    await f.host.send(f.holder.id, 'Fictional work before the close.', window)
    expect(
      await f.host.queueMessage(f.holder.id, 'Fictional words after the close.', window),
    ).toMatchObject({ outcome: 'queued' })
    const reading = f.notices.tellWhoeverGaveTheWork(f.holder.id)
    await f.host.close(f.holder.id, THE_APP_ITSELF)
    await waitFor(() => {
      const session = f.host['slots'].get(f.holder.id)?.session
      return session !== undefined && session !== null && session !== f.holder
    }, 'the held words to start another life')
    f.restoreWorkerRead()
    for (let index = 0; index < f.reads.length; index++) f.answer(index)
    await reading
    await f.parent.telling
    expect(queued.mock.calls.filter(([target]) => target === f.parent.id)).toHaveLength(0)
    // Partial reconciliation snapshots still use the existing main read; that is a separate fix.
    expect(
      f.foldStacks.every((stack) => stack.includes('Reconciliation.reconciliationReading')),
      f.foldStacks.join('\n'),
    ).toBe(true)
  } finally {
    await f.close()
  }
})
