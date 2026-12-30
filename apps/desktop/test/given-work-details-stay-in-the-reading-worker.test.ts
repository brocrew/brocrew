import { expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { RecordingSink } from './lib/host-fixture'
import { createSessionStore } from '../src/main/db/session-store'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { WindowReadUnavailable } from '../src/main/database/window-reads'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { agentCallerId, agentToolsFor } from '../src/main/runtime/agent-tools'
import { answerOn } from './helpers/call-tool'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'

it.each(['board', 'piece', 'invalid wait'] as const)(
  '%s keeps its answer without folding the holder given work on main',
  async (read) => {
    const f = filesLibraryFixture()
    const hosts: ReturnType<typeof aLibraryHost>[] = []
    const engine = new WindowReadEngine(f.file)
    try {
      for (const id of ['coordinator', 'giver', 'worker']) f.owner(id)
      const root = f.store.ensurePersonalRoot('coordinator', 1)
      const parent = f.store.ensurePersonalRoot('giver', 1)
      const give = (
        owner: string,
        giver: string,
        parent: string,
        piece: string,
        number: number,
      ) => {
        const title = 'Fictional work ' + piece
        const brief = 'Return a fictional result.'
        f.store.recordGive(
          { piece, parent, number, owner, givenBy: giver, title, brief, folder: null, inputs: [] },
          f.store.nextOrdinal(owner),
          { type: 'work_given', piece, parent, label: piece, givenBy: giver, title, brief },
          number * 1000,
        )
      }
      give('coordinator', 'giver', parent.piece, 'assignment', 1)
      for (let index = 1; index <= 100; index++) {
        const piece = 'child-' + index
        give('worker', 'coordinator', root.piece, piece, index)
        if (index > 3)
          f.store.append(
            'worker',
            f.store.nextOrdinal('worker'),
            {
              type: 'work_replied',
              piece,
              outcome: 'done',
              summary: 'Fictional result.',
              resources: [],
            },
            index * 1000 + 1,
          )
      }
      const main = aLibraryHost(f.directory, {
        store: createSessionStore(f.db),
        now: () => 200_000,
        afterFirstWindowLoad: new Promise<void>(() => {}),
      })
      const worker = aLibraryHost(f.directory, {
        store: f.store,
        windowWriterStamp: windowWriterSampler(f.db, () => true),
        now: () => 200_000,
        afterFirstWindowLoad: new Promise<void>(() => {}),
        windowReader: { read: async (query) => engine.read(query), close: async () => {} },
      })
      hosts.push(main, worker)
      const answer = (host: typeof main) => {
        const tools = agentToolsFor(host, 'coordinator')
        if (read === 'invalid wait')
          return answerOn(tools, 'update_work', {
            piece: root.label,
            status: 'Fictional wait',
            on: { agent: 'child-100' },
          })
        return answerOn(tools, 'list_tasks', read === 'piece' ? { piece: 'assignment' } : {})
      }
      const before = await answer(main)
      const folded = vi.spyOn(f.store, 'piecesGivenBy')
      const after = await answer(worker)
      expect(after).toEqual(before)
      expect(folded.mock.calls.map(([giver]) => giver)).not.toContain('coordinator')
      const ids = ['coordinator', 'giver', 'worker', 'absent']
      expect(await worker.agentCards(ids)).toEqual(
        new Map(
          ids.map((id) => [
            id,
            main.agentCard(id, { ownerId: agentCallerId('coordinator') }, 'coordinator'),
          ]),
        ),
      )
    } finally {
      for (const host of hosts) await host.closeAll()
      engine.close()
      vi.restoreAllMocks()
      f.close()
    }
  },
)

it.each(['given', 'board', 'piece'] as const)(
  '%s keeps answering through main when the reader is full',
  async (read) => {
    const f = filesLibraryFixture()
    f.owner('fictional-giver')
    const root = f.store.ensurePersonalRoot('fictional-giver', 1)
    f.owner('fictional-holder')
    const piece = {
      piece: 'fictional-child',
      parent: root.piece,
      givenBy: 'fictional-giver',
      title: 'Fictional child',
      brief: 'Return a fictional result.',
    }
    f.store.recordGive(
      { ...piece, owner: 'fictional-holder', number: 1, folder: null, inputs: [] },
      1,
      { ...piece, type: 'work_given', label: root.label + '.1' },
      2,
    )
    const host = aLibraryHost(f.directory, {
      store: f.store,
      windowWriterStamp: windowWriterSampler(f.db, () => true),
      afterFirstWindowLoad: new Promise<void>(() => {}),
      windowReader: {
        read: async () => {
          throw new WindowReadUnavailable('busy')
        },
        close: async () => {},
      },
    })
    try {
      const folded = vi.spyOn(f.store, 'piecesGivenBy')
      const answer =
        read === 'given'
          ? host.openWorkGivenBy(['fictional-giver'])
          : read === 'board'
            ? host.listedBoard('fictional-giver', { listing: 'open', limit: 50 }, new Set())
            : host.pieceRecordForRead('fictional-giver', root.label)
      await expect(Promise.resolve(answer)).resolves.toBeDefined()
      expect(folded).toHaveBeenCalled()
    } finally {
      await host.closeAll()
      vi.restoreAllMocks()
      f.close()
    }
  },
)

it('resumes and accepts its first message without folding its given work on main', async () => {
  const f = filesLibraryFixture()
  const engine = new WindowReadEngine(f.file)
  const runtime = new FakeRuntime('codex')
  let host: ReturnType<typeof aLibraryHost> | undefined
  try {
    f.owner('fictional-parent')
    f.owner('fictional-helper')
    f.store.create({
      id: 'fictional-giver',
      provider: 'codex',
      model: 'fake-codex-a',
      profileId: 'fictional-profile',
      cwd: f.directory,
      approvalMode: 'ask',
    })
    const root = f.store.ensurePersonalRoot('fictional-giver', 1)
    const parent = f.store.ensurePersonalRoot('fictional-parent', 1)
    for (const [owner, giver, under, piece] of [
      ['fictional-giver', 'fictional-parent', parent.piece, 'fictional-assignment'],
      ['fictional-helper', 'fictional-giver', root.piece, 'fictional-child'],
    ]) {
      const work = {
        piece: piece!,
        parent: under!,
        givenBy: giver!,
        title: 'Fictional work',
        brief: 'Return a fictional result.',
      }
      f.store.recordGive(
        { ...work, owner: owner!, number: 1, folder: null, inputs: [] },
        f.store.nextOrdinal(owner!),
        { ...work, type: 'work_given', label: piece! },
        2,
      )
    }
    const issued = await runtime.start({
      providerHome: f.directory,
      cwd: f.directory,
      approvalMode: 'ask',
      model: 'fake-codex-a',
    })
    f.store.append(
      'fictional-giver',
      f.store.nextOrdinal('fictional-giver'),
      { type: 'session', state: 'started', ref: issued.ref },
      3,
    )
    await issued.close()
    host = aLibraryHost(f.directory, {
      store: f.store,
      createRuntime: () => runtime,
      windowWriterStamp: windowWriterSampler(f.db, () => true),
      afterFirstWindowLoad: new Promise<void>(() => {}),
      windowReader: { read: async (query) => engine.read(query), close: async () => {} },
    })
    const folded = vi.spyOn(f.store, 'piecesGivenBy')
    const window = new RecordingSink('fictional-window')
    await host.resumeSession('fictional-giver', window)
    const sent = vi.spyOn(host['slots'].get('fictional-giver')!.session!.handle, 'send')
    await host.send('fictional-giver', 'Fictional first message.', window)
    await host['stallNotices'].tellWhoeverGaveTheWork('fictional-giver')
    expect(sent).toHaveBeenCalledTimes(1)
    expect(folded.mock.calls.map(([giver]) => giver)).not.toContain('fictional-giver')
  } finally {
    const telling = [...(host?.['slots'].values() ?? [])].flatMap((slot) =>
      slot.session === null ? [] : [slot.session.telling],
    )
    await host?.closeAll()
    await Promise.all(telling)
    engine.close()
    vi.restoreAllMocks()
    f.close()
  }
})
