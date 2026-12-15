import { listingOf } from '../lib/listing-of'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import type { ResumableSessionInfo, RuntimeStatesMessage } from '../../src/shared/runtime-ipc'
import { agentNamer } from '../../src/shared/runtime-ipc'
import { facetsForRecord } from '../../src/renderer/src/lib/agent-state'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)
vi.mock('../../src/shared/runtime-ipc', { spy: true })
vi.mock('../../src/renderer/src/lib/agent-state', { spy: true })
// The rail names its rows through the namer agentNamer returns (614), so count the rows it names.
const { agentNamer: realNamer } = await vi.importActual<
  typeof import('../../src/shared/runtime-ipc')
>('../../src/shared/runtime-ipc')
let namesRead = 0
vi.mocked(agentNamer).mockImplementation((identities) => {
  const nameOf = realNamer(identities)
  return (profile) => {
    if (profile === 'synthetic-worker') namesRead += 1
    return nameOf(profile)
  }
})
const conversationNamesRead = () => namesRead
/** Each listed row the rail builds reads its state's facets once. */
const railRowsBuilt = () => vi.mocked(facetsForRecord).mock.calls.length

const syntheticRows = (folder: string): ResumableSessionInfo[] =>
  Array.from({ length: 1960 }, (_, i) => ({
    sessionId: `conversation-${i}`,
    provider: 'claude',
    cwd: folder,
    profileId: 'synthetic-worker',
    status: 'idle',
    state: { is: 'idle' },
    named: null,
    approvalMode: 'ask',
    reasoningEffort: null,
    model: null,
    planMode: null,
    adoptedAt: null,
    hasTranscript: true,
    child: null,
    lastEnding: 'completed',
    updatedAt: 10000 - i,
    running: 'not-running',
    ref: { provider: 'claude', sessionId: `thread-${i}`, cwd: folder, rotation: 0 },
    resumeRefusal: null,
  }))

/** The real rail over 1960 listed conversations, each read a fresh copy as main sends it. */
async function railOver(folder: () => string) {
  window.api = {
    runtime: {
      listResumable: async () => syntheticRows(folder()),
      listUnresumable: async () => [],
      listConversations: listingOf(
        async () => syntheticRows(folder()),
        async () => [],
      ),
    },
  } as unknown as typeof window.api
  const mounted = mount(
    SideRail,
    { open: [], activeId: null, place: null, onSelect: () => undefined },
    { width: 252, height: 900 },
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
  return mounted
}

it('updates nine states without deriving the details of 1960 conversations again', async () => {
  let folder = '/synthetic/workspace'
  const conversations = syntheticRows(folder)
  const beforeApi = window.api
  try {
    const mounted = await railOver(() => folder)
    expect(mounted.host.querySelectorAll('[data-session-id]')).toHaveLength(15)
    expect(conversationNamesRead()).toBe(1960)
    const order = () =>
      [...mounted.host.querySelectorAll('[data-session-id]')].map((row) =>
        row.getAttribute('data-session-id'),
      )
    const before = order()
    expect(before).toEqual(conversations.slice(0, 15).map((row) => row.sessionId))
    namesRead = 0
    const moved = Array.from({ length: 9 }, (_, i) => ({
      conversation: `conversation-${i}`,
      state: { is: 'active' as const },
    }))
    ;(mounted.vm.hearStates as (message: RuntimeStatesMessage) => void)({ moved, kept: [] })
    await nextTick()
    expect(mounted.host.querySelectorAll('small[data-standing="working"]')).toHaveLength(9)
    expect(mounted.host.querySelectorAll('small[data-standing="idle"]')).toHaveLength(6)
    expect(order()).toEqual(before)
    expect(conversationNamesRead(), 'a state notice must not derive unchanged names').toBe(0)

    folder = '/synthetic/renamed-folder'
    await (mounted.vm.refreshResumable as () => Promise<void>)()
    await nextTick()
    expect(conversationNamesRead()).toBe(1960)
    expect(mounted.q('open-session-conversation-0').textContent).toContain('renamed-folder')
    expect(mounted.host.querySelectorAll('small[data-standing="idle"]')).toHaveLength(15)
  } finally {
    window.api = beforeApi
  }
})

it('keeps every unchanged row: a re-read that finds nothing new, and a move of one conversation', async () => {
  const beforeApi = window.api
  try {
    const mounted = await railOver(() => '/synthetic/workspace')
    type Rail = {
      theOneList: readonly object[]
      says: ReadonlyMap<string, object>
      refreshResumable: () => Promise<void>
      hearStates: (message: RuntimeStatesMessage) => void
    }
    const rail = mounted.vm as unknown as Rail
    const list = rail.theOneList
    const says = rail.says
    namesRead = 0

    await rail.refreshResumable()
    await nextTick()
    expect(conversationNamesRead(), 'an unchanged re-read derives no names').toBe(0)
    expect(rail.theOneList).toBe(list)
    expect(rail.says).toBe(says)

    vi.mocked(facetsForRecord).mockClear()
    rail.hearStates({
      moved: [{ conversation: 'conversation-3', state: { is: 'active' } }],
      kept: [],
    })
    await nextTick()
    expect(mounted.q('open-session-conversation-3').querySelector('small')?.dataset.standing).toBe(
      'working',
    )
    expect(railRowsBuilt(), 'a move of one conversation builds its row alone').toBe(1)
    const changed = rail.theOneList.filter((row, at) => row !== list[at])
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({ sessionId: 'conversation-3' })
    const movedSays = [...rail.says].filter(([id, one]) => one !== says.get(id))
    expect(movedSays.map(([id]) => id)).toEqual(['conversation-3'])
  } finally {
    window.api = beforeApi
  }
})
