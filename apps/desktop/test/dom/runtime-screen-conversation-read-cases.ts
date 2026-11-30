import type { Mounted } from './harness'
import { transcriptLink, runtime, changed } from './runtime-screen-fixture'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { screenFacts, useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { panelRead } from './conversation-panel-screen'
import { drawnReady } from './drawn'
import { conv, forestDrawn, readingOf } from './forest-fixture'
import { deferred } from '../helpers/test-timing'

export function registerRuntimeConversationReads(
  panelScreen: (withSecond?: boolean) => Promise<Mounted>,
  screenWithLink: () => Promise<Mounted>,
) {
  it.each(['activity', 'forest'] as const)(
    'shows the first relationship answer before slow %s finishes',
    async (slow) => {
      const answer = deferred<Awaited<ReturnType<RuntimeBridge['whoCalledWhom']>>>()
      const activity = deferred<Awaited<ReturnType<RuntimeBridge['whatIsBeingDone']>>>()
      const forest = deferred<Awaited<ReturnType<RuntimeBridge['forestReading']>>>()
      runtime.whoCalledWhom.mockReturnValueOnce(answer.promise)
      runtime.whatIsBeingDone.mockImplementationOnce(() =>
        slow === 'activity' ? activity.promise : Promise.resolve({ readAt: 2, conversations: [] }),
      )
      runtime.forestReading.mockImplementationOnce(() =>
        slow === 'forest'
          ? forest.promise
          : Promise.resolve(
              readingOf([], { is: 'the-tree-of', conversation: 'fictional-source' }, { readAt: 2 }),
            ),
      )
      const screen = await panelScreen()
      await expect.poll(() => screen.all('main-tab-graph').length).toBe(1)
      screen.q('main-tab-graph').click()
      try {
        await expect.poll(() => screen.all('cast-loading').length).toBe(1)
        expect(screen.q('cast-loading').getAttribute('role')).toBe('status')
        expect(screen.all('cast-not-read')).toHaveLength(0)
        expect(screen.all('cast-sub-agents')).toHaveLength(0)
        answer.resolve(panelRead())
        await expect.poll(() => screen.all('cast-sub-agents').length).toBe(1)
        expect(screen.all('cast-loading')).toHaveLength(0)
        expect(screen.all('cast-not-read')).toHaveLength(0)
        expect(screen.q('cast-sub-agents').querySelector('.count')?.textContent).toBe('(1)')
        expect(useWhoCalledWhom().reading.value?.answered).toBe(true)
        expect(runtime.whoCalledWhom).toHaveBeenCalledTimes(1)
      } finally {
        activity.resolve({ readAt: 3, conversations: [] })
        forest.resolve(
          readingOf([], { is: 'the-tree-of', conversation: 'fictional-source' }, { readAt: 3 }),
        )
      }
      await expect
        .poll(() => useWhoCalledWhom().reading.value?.atWork?.readAt)
        .toBe(slow === 'activity' ? 3 : 2)
    },
  )

  it('ends first-read loading on a refusal and keeps the unread line distinct from a real empty answer', async () => {
    const answer = deferred<Awaited<ReturnType<RuntimeBridge['whoCalledWhom']>>>()
    runtime.whoCalledWhom.mockReturnValueOnce(answer.promise)
    const screen = await panelScreen()
    await expect.poll(() => screen.all('cast-loading').length).toBe(1)
    // The bridge rejects; the session store returns null, rather than an invented empty list.
    runtime.whoCalledWhom.mockRejectedValueOnce(new Error('fictional read refused'))
    changed({ what: 'work' })
    await expect.poll(() => screen.all('cast-not-read').length).toBe(1)
    expect(screen.all('cast-loading')).toHaveLength(0)
    expect(screen.all('cast-children-empty')).toHaveLength(0)
    answer.resolve(panelRead())
    await drawnReady()
    expect(screen.all('cast-not-read')).toHaveLength(1)
    runtime.whoCalledWhom.mockResolvedValueOnce(panelRead(0))
    changed({ what: 'work' })
    await expect.poll(() => screen.all('cast-children-empty').length).toBe(1)
    expect(screen.all('cast-loading')).toHaveLength(0)
    expect(screen.all('cast-not-read')).toHaveLength(0)
  })

  it('coalesces graph refreshes and discards stale activity after a newer relationship answer', async () => {
    const oldActivity = deferred<Awaited<ReturnType<RuntimeBridge['whatIsBeingDone']>>>()
    const oldForest = deferred<Awaited<ReturnType<RuntimeBridge['forestReading']>>>()
    const scope = { is: 'the-tree-of', conversation: 'fictional-source' } as const
    runtime.whoCalledWhom.mockResolvedValueOnce(panelRead())
    runtime.whatIsBeingDone.mockReturnValueOnce(oldActivity.promise)
    runtime.forestReading.mockReturnValueOnce(oldForest.promise)
    const screen = await panelScreen()
    await expect.poll(() => screen.all('main-tab-graph').length).toBe(1)
    screen.q('main-tab-graph').click()
    try {
      await expect.poll(() => screen.all('cast-sub-agents').length).toBe(1)
      await expect.poll(() => runtime.forestReading.mock.calls.length).toBe(1)
      runtime.whoCalledWhom.mockResolvedValueOnce(panelRead(2))
      runtime.whatIsBeingDone.mockResolvedValueOnce({ readAt: 200, conversations: [] })
      runtime.forestReading.mockResolvedValueOnce(readingOf([], scope, { readAt: 200 }))
      changed({ what: 'work' })
      await expect.poll(() => useWhoCalledWhom().reading.value?.atWork?.readAt).toBe(200)
      expect(runtime.forestReading).toHaveBeenCalledTimes(1)
      oldForest.resolve(readingOf([], scope, { readAt: 100 }))
      oldActivity.resolve({ readAt: 100, conversations: [] })
      await expect.poll(() => useWhoCalledWhom().forest.value?.readAt).toBe(200)
      expect(runtime.forestReading).toHaveBeenCalledTimes(2)
      expect(useWhoCalledWhom().reading.value?.atWork?.readAt).toBe(200)
    } finally {
      oldActivity.resolve({ readAt: 100, conversations: [] })
      oldForest.resolve(readingOf([], scope, { readAt: 100 }))
    }
  })

  it.each(['B', 'A'] as const)(
    'keeps A’s late answer out of a direct A→B→A switch when it arrives on %s',
    async (arrival) => {
      const firstA = deferred<Awaited<ReturnType<RuntimeBridge['whoCalledWhom']>>>()
      const secondA = deferred<Awaited<ReturnType<RuntimeBridge['whoCalledWhom']>>>()
      const answerB = deferred<Awaited<ReturnType<RuntimeBridge['whoCalledWhom']>>>()
      let readsA = 0
      runtime.whoCalledWhom.mockImplementation(({ sessionId }) => {
        if (sessionId === 'fictional-source')
          return ++readsA === 1 ? firstA.promise : secondA.promise
        if (sessionId === 'fictional-target') return answerB.promise
        throw new Error('Unexpected fictional conversation')
      })
      const screen = await panelScreen(true)
      const a1 = { ...panelRead(1), readAt: 100 }
      const a2 = { ...panelRead(3), readAt: 300 }
      const b = { ...panelRead(2), conversation: 'fictional-target', readAt: 200 }
      const count = () => screen.q('cast-sub-agents').querySelector('.count')?.textContent
      try {
        await expect.poll(() => readsA).toBe(1)
        expect(screen.all('cast-loading')).toHaveLength(1)
        screen.q('open-session-fictional-target').click()
        await expect.poll(() => useWhoCalledWhom().loadingFor.value).toBe('fictional-target')
        answerB.resolve(b)
        await expect
          .poll(() => useWhoCalledWhom().reading.value?.conversation)
          .toBe('fictional-target')
        expect(count()).toBe('(2)')
        if (arrival === 'B') {
          firstA.resolve(a1)
          await drawnReady()
          expect(useWhoCalledWhom().reading.value?.conversation).toBe('fictional-target')
          expect(useWhoCalledWhom().reading.value?.read.readAt).toBe(200)
          expect(count()).toBe('(2)')
        }
        screen.q('open-session-fictional-source').click()
        await expect.poll(() => readsA).toBe(2)
        expect(screen.all('cast-loading')).toHaveLength(1)
        secondA.resolve(a2)
        await expect.poll(() => useWhoCalledWhom().reading.value?.read.readAt).toBe(300)
        expect(count()).toBe('(3)')
        if (arrival === 'A') {
          firstA.resolve(a1)
          await drawnReady()
        }
        expect(useWhoCalledWhom().reading.value?.conversation).toBe('fictional-source')
        expect(useWhoCalledWhom().reading.value?.read.readAt).toBe(300)
        expect(count()).toBe('(3)')
        expect(runtime.whoCalledWhom.mock.calls.map(([input]) => input.sessionId)).toEqual([
          'fictional-source',
          'fictional-target',
          'fictional-source',
        ])
        expect(runtime.send).not.toHaveBeenCalled()
        expect(runtime.resume).not.toHaveBeenCalled()
        expect(runtime.startAndSend).not.toHaveBeenCalled()
      } finally {
        firstA.resolve(a1)
        secondA.resolve(a2)
        answerB.resolve(b)
      }
    },
  )

  it('keeps Graph unread until the independent forest arrives, then draws the current tree', async () => {
    screenFacts().update({ forest: null })
    const forest = deferred<Awaited<ReturnType<RuntimeBridge['forestReading']>>>()
    const complete = readingOf(
      [
        conv('fictional-source', null, { identity: 'editor' }),
        conv('fictional-reader-1', 'fictional-source', { identity: 'reader-1' }),
      ],
      { is: 'the-tree-of', conversation: 'fictional-source' },
    )
    runtime.whoCalledWhom.mockResolvedValueOnce(panelRead())
    runtime.forestReading.mockReturnValueOnce(forest.promise)
    const screen = await panelScreen()
    try {
      await expect.poll(() => screen.all('cast-sub-agents').length).toBe(1)
      expect(useWhoCalledWhom().forest.value).toBeNull()
      screen.q('main-tab-graph').click()
      await forestDrawn()
      expect(screen.all('forest-not-read')).toHaveLength(1)
      expect(screen.all('forest-row-fictional-source')).toHaveLength(0)
      forest.resolve(complete)
      await expect.poll(() => screen.all('forest-row-fictional-source').length).toBe(1)
      await forestDrawn()
      expect(screen.all('forest-not-read')).toHaveLength(0)
      expect(screen.all('forest-row-fictional-reader-1')).toHaveLength(1)
      expect(screen.q('forest-row-fictional-source').dataset.current).toBe('true')
      expect(runtime.forestReading).toHaveBeenCalledTimes(1)
      expect(runtime.send).not.toHaveBeenCalled()
      expect(runtime.resume).not.toHaveBeenCalled()
    } finally {
      forest.resolve(complete)
    }
  })

  it('serializes Work reads and keeps only the latest visible conversation after a burst', async () => {
    type Answer = Awaited<ReturnType<RuntimeBridge['workGivenBy']>>
    const reading = (piece: string): Answer => ({
      rows: [
        {
          piece,
          label: 'W1.4',
          title: piece,
          state: 'working',
          givenToProfile: 'worker',
          givenAt: 1,
        },
      ],
      walk: 'every-conversation-this-one-gave-work-to',
      ledgers: 1,
      rowsUnread: 0,
    })
    const a = deferred<Answer>()
    const b = deferred<Answer>()
    const leaving = deferred<Answer>()
    const closing = deferred<Answer>()
    const bridge = window.api.runtime
    const previous = Object.getOwnPropertyDescriptor(bridge, 'workGivenBy')
    const read = vi.fn<RuntimeBridge['workGivenBy']>(({ sessionId }) =>
      sessionId === 'fictional-source' ? a.promise : b.promise,
    )
    Object.assign(bridge, { workGivenBy: read })
    const workChanged = async () => {
      changed({ what: 'work' })
      await nextTick()
    }
    try {
      const screen = await panelScreen(true)
      await expect.poll(() => read.mock.calls.length).toBeGreaterThan(0)
      await workChanged()
      await workChanged()
      await workChanged()
      screen.q('open-session-fictional-target').click()
      await expect
        .poll(() =>
          runtime.whoCalledWhom.mock.calls.some(
            ([input]) => input.sessionId === 'fictional-target',
          ),
        )
        .toBe(true)
      await expect.poll(() => screen.all('drawer-tab-work').length).toBe(1)
      screen.q('drawer-tab-work').click()
      await workChanged()
      expect(read.mock.calls.map(([input]) => input.sessionId)).toEqual(['fictional-source'])

      a.resolve(reading('stale-source'))
      await expect.poll(() => read.mock.calls.length).toBe(2)
      expect(read).toHaveBeenLastCalledWith({ sessionId: 'fictional-target' })
      expect(screen.all('work-row-stale-source')).toHaveLength(0)
      b.resolve(reading('current-target'))
      await expect.poll(() => screen.all('work-row-current-target').length).toBe(1)

      read.mockRejectedValueOnce(new Error('Fictional Work read refusal'))
      await workChanged()
      await expect.poll(() => screen.all('work-doubt').length).toBe(1)
      expect(screen.all('work-row-current-target')).toHaveLength(1)
      expect(read).toHaveBeenCalledTimes(3)

      read.mockReturnValueOnce(leaving.promise)
      await workChanged()
      await expect.poll(() => read.mock.calls.length).toBe(4)
      await workChanged()
      screen.q('rail-team').click()
      await expect.poll(() => screen.all('team-workspace').length).toBe(1)
      leaving.resolve(reading('arrived-after-leaving'))
      await drawnReady()
      expect(read).toHaveBeenCalledTimes(4)

      read.mockReturnValueOnce(closing.promise)
      screen.q('open-session-fictional-target').click()
      await expect.poll(() => read.mock.calls.length).toBe(5)
      await expect.poll(() => screen.all('work-row-current-target').length).toBe(1)
      expect(screen.all('work-row-arrived-after-leaving')).toHaveLength(0)
      await workChanged()
      screen.unmount()
      closing.resolve(reading('arrived-after-close'))
      await drawnReady()
      expect(read).toHaveBeenCalledTimes(5)
    } finally {
      if (previous) Object.defineProperty(bridge, 'workGivenBy', previous)
      else Reflect.deleteProperty(bridge, 'workGivenBy')
      a.resolve(reading('stale-source'))
      b.resolve(reading('current-target'))
      leaving.resolve(reading('arrived-after-leaving'))
      closing.resolve(reading('arrived-after-close'))
    }
  })

  it('reads the two file lists once per conversation opening, including mount', async () => {
    runtime.resolveLink.mockResolvedValueOnce({
      state: 'available',
      kind: 'piece',
      title: 'Target',
      status: 'Idle',
      opens: { sessionId: 'fictional-target' },
    })
    const screen = await screenWithLink()
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(1)
    expect(runtime.filesKept).toHaveBeenCalledWith({
      scope: 'tree',
      conversation: 'fictional-source',
      withAdded: true,
    })
    runtime.resolveLink.mockResolvedValueOnce({
      state: 'available',
      kind: 'piece',
      title: 'Target',
      status: 'Idle',
      opens: { sessionId: 'fictional-target' },
    })
    transcriptLink(screen).click()
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(2)
    expect(runtime.filesKept).toHaveBeenLastCalledWith({
      scope: 'tree',
      conversation: 'fictional-target',
      withAdded: true,
    })
    await nextTick()
    expect(runtime.filesKept.mock.calls).toHaveLength(2)
  })

  it('keeps one file read in flight and answers a burst of notices with one more', async () => {
    await screenWithLink()
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(1)
    const held = deferred<Awaited<ReturnType<RuntimeBridge['filesKept']>>>()
    runtime.filesKept.mockReturnValueOnce(held.promise)
    changed({ what: 'work' })
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(2)
    for (let n = 0; n < 5; n++) changed({ what: 'work' })
    await nextTick()
    expect(runtime.filesKept.mock.calls).toHaveLength(2)
    held.resolve({ ok: true, files: [], added: [] })
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(3)
    await drawnReady()
    expect(runtime.filesKept.mock.calls).toHaveLength(3)
  })

  it('retries a failed paired file read on the next work notice', async () => {
    await screenWithLink()
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(1)
    const previous = useWhoCalledWhom().treeFiles.value?.files
    runtime.filesKept.mockRejectedValueOnce(new Error('fictional read failure'))
    changed({ what: 'work' })
    await expect.poll(() => useWhoCalledWhom().treeFiles.value?.answered).toBe(false)
    expect(runtime.filesKept.mock.calls).toHaveLength(2)
    expect(useWhoCalledWhom().treeFiles.value?.files).toEqual(previous)
    changed({ what: 'work' })
    await expect.poll(() => runtime.filesKept.mock.calls.length).toBe(3)
    await expect.poll(() => useWhoCalledWhom().treeFiles.value?.answered).toBe(true)
  })
}
