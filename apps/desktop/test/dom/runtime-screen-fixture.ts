import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { listingOf } from '../lib/listing-of'
import { expect, vi } from 'vitest'
import type { LedgerWalk, PersonsQuestion } from '../../src/shared/question-contracts'
import type { WorkIncident } from '../../src/shared/work-incidents'
import type { PersonsQuestionsRead } from '../../src/shared/persons-questions-read'
import { readingOf } from './forest-fixture'
import { createSessionStore, type SessionStore } from '../../src/renderer/src/lib/session-store'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import { launchFacts, resolveProviderLaunch } from '../lib/provider-launch-fixture'
import { createModelLists } from '../lib/model-lists-fixture'
import { providersBridge } from '../../look/fixtures/providers'
import type { ModelLists } from '../../src/renderer/src/lib/model-lists'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { useAttentionSignals } from '../../src/renderer/src/composables/useAttentionSignals'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import {
  forgetProfileSignIns,
  useProfileSignIn,
} from '../../src/renderer/src/composables/useProfileSignIn'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type { SavedDraft, SavedDrafts } from '../../src/shared/saved-drafts'
import { draftsKeptBy } from './draft-saves.fixture'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type {
  AgentIdentities,
  RuntimeBridge,
  RuntimeEventMessage,
  ResumedSession,
  CreatedSession,
  RefusedLaunch,
} from '../../src/shared/runtime-ipc'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { META, unmountAll, type mount } from './harness'

export function transcriptLinks(screen: ReturnType<typeof mount>) {
  return screen.all('message-link').filter((element) => element.closest('[data-cy="transcript"]'))
}

export function transcriptLink(screen: ReturnType<typeof mount>) {
  const links = transcriptLinks(screen)
  expect(links).toHaveLength(1)
  return links[0]!
}

// Provider setup has its own tests; this screen fixture never enters sign-in.
vi.mock('../../src/renderer/src/components/ProviderSetupAtLaunch.vue', () => ({
  default: { render: () => null },
}))

let suppliedLists: ModelLists | null = null
let fixtureLists: ModelLists
export let sessions: SessionStore
export let agentStore: ReturnType<typeof createAgentStore>
const changeListeners = new Set<Parameters<RuntimeBridge['onChanged']>[0]>()
export const changed: Parameters<RuntimeBridge['onChanged']>[0] = (change) => {
  for (const listener of [...changeListeners]) listener(change)
}
/** Changes the agents made, and the second after which the graph is read again for them. */
export async function changedInItsTurn(...changes: Parameters<typeof changed>[0][]): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    for (const change of changes) changed(change)
    await vi.advanceTimersByTimeAsync(1_000)
  } finally {
    vi.useRealTimers()
  }
}
vi.mock('../../src/renderer/src/composables/useSessionStore', () => ({
  useSessionStore: () => sessions,
}))
vi.mock('../../src/renderer/src/composables/useAgentStore', () => ({
  useAgentStore: () => agentStore,
}))
vi.mock('../../src/renderer/src/composables/useModelLists', () => ({
  useModelLists: () => suppliedLists ?? fixtureLists,
}))

const agents: AgentIdentities = {
  identities: [
    {
      id: 'agent:editor',
      slug: 'editor',
      displayName: 'Editor',
      createdAt: 1,
      createdBy: null,
      provider: 'codex',
      externalMcpServerIds: [],
    },
  ],
  use: [
    {
      slug: 'editor',
      conversations: 0,
      thisAppMintsIt: false,
      isLaunching: false,
      isStarting: false,
      runsOn: { provider: 'codex', from: 'saved' },
    },
  ],
  foldersWithoutARow: [],
  defaultApprovalMode: 'ask',
  externalMcpServers: [],
}
/**
 * The window's draft saves, and the call that makes it save its last words as a quit does. `onDisk`
 * is what main's book held when the window started.
 */
export function recordDraftSaves(onDisk: SavedDrafts = { drafts: [] }): {
  saves: SavedDrafts[]
  lastSave: () => void
  onFile: () => SavedDraft[]
} {
  const saves: SavedDrafts[] = []
  let listener: (() => void) | undefined
  window.api = {
    ...window.api,
    saveDrafts: async (saved: SavedDrafts) => {
      saves.push(saved)
    },
    onLastDraftSave: (next: () => void) => {
      listener = next
      return () => {
        listener = undefined
      }
    },
  }
  return { saves, lastSave: () => listener?.(), onFile: () => draftsKeptBy([onDisk, ...saves]) }
}

export const walk = () => ({
  rows: [],
  walk: 'every-conversation-that-routed' as const,
  ledgers: 0,
  rowsUnread: 0,
})
const forestWalk = () => ({ ...walk(), walk: 'every-conversation-this-app-placed' as const })
const NO_ASSISTANT = { on: false, conversation: null } as const

export const runtime = {
  personsQueue: vi.fn<RuntimeBridge['personsQueue']>((): ReturnType<typeof combinedPersonsQueue> =>
    combinedPersonsQueue(runtime),
  ),
  onEvent: vi.fn(() => () => {}),
  onLiveness: vi.fn(() => () => {}),
  onChanged: vi.fn((listener: Parameters<RuntimeBridge['onChanged']>[0]) => {
    changeListeners.add(listener)
    return () => {
      changeListeners.delete(listener)
    }
  }),
  onStates: vi.fn(() => () => {}),
  onLimitsDisplayChanged: vi.fn(() => () => {}),
  attachOpen: vi.fn(async (): Promise<ResumedSession[]> => []),
  resolveLink: vi.fn<RuntimeBridge['resolveLink']>(async () => ({
    state: 'unavailable',
    kind: 'piece',
    title: null,
    status: null,
    opens: null,
  })),
  look: vi.fn(async ({ sessionId }: { sessionId: string }): Promise<ResumedSession> => ({
    ...META,
    sessionId,
    handover: 'recorded',
    history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
  })),
  latestHistory: vi.fn<RuntimeBridge['latestHistory']>(async () => ({
    entries: [],
    from: 0,
    hasOlder: false,
    turnAligned: true,
  })),
  startAndSend: vi.fn(),
  createSession:
    vi.fn<
      (
        input: Parameters<RuntimeBridge['createSession']>[0],
      ) => Promise<CreatedSession | RefusedLaunch>
    >(),
  cancelLaunch: vi.fn<RuntimeBridge['cancelLaunch']>(),
  stopLooking: vi.fn(async () => {}),
  send: vi.fn(),
  resume: vi.fn(),
  interrupt: vi.fn<RuntimeBridge['interrupt']>(async () => {}),
  assistant: vi.fn<RuntimeBridge['assistant']>(async () => NO_ASSISTANT),
  switchAssistant: vi.fn<RuntimeBridge['switchAssistant']>(async () => NO_ASSISTANT),
  startAssistant: vi.fn<RuntimeBridge['startAssistant']>(async () => NO_ASSISTANT),
  listResumable: vi.fn(async () => []),
  listUnresumable: vi.fn(async () => []),
  listConversations: vi.fn<RuntimeBridge['listConversations']>(
    listingOf(
      () => window.api.runtime.listResumable(),
      () => window.api.runtime.listUnresumable(),
    ),
  ),
  agentIdentities: vi.fn(async () => agents),
  profiles: vi.fn<RuntimeBridge['profiles']>(async () => [DEFAULT_PROFILE_ID]),
  capabilities: vi.fn(async () => ({})),
  providerLaunchChoices: async (input: Parameters<RuntimeBridge['providerLaunchChoices']>[0]) => ({
    ...launchFacts(
      await window.api.runtime.modelList(input),
      await window.api.runtime.checkProviderAuth(input),
    ),
    defaultConnectionId: input.connectionId ?? `${input.provider}:sign-in`,
  }),
  resolveProviderLaunch: async (input: Parameters<RuntimeBridge['resolveProviderLaunch']>[0]) =>
    resolveProviderLaunch(input, null),
  providerVersions: vi.fn(async () => []),
  questionsForAPerson: vi.fn<() => Promise<PersonsQuestionsRead<PersonsQuestion>>>(async () =>
    walk(),
  ),
  decisionsForAPerson: vi.fn(async () => walk()),
  stalledWorkForAPerson: vi.fn(async () => walk()),
  stoppedWorkForAPerson: vi.fn(async () => walk()),
  workIncidentsForAPerson: vi.fn<() => Promise<LedgerWalk<WorkIncident>>>(async () => walk()),
  instructionAsksForAPerson: vi.fn(async () => []),
  mcpServerRequestsForAPerson: vi.fn(async () => []),
  readLimitsDisplay: vi.fn(async () => null),
  readWorkspace: vi.fn(async () => null),
  documents: vi.fn<RuntimeBridge['documents']>(async () => []),
  documentNow: vi.fn<RuntimeBridge['documentNow']>(async () => ({
    ok: false,
    reason: 'no-such-resource',
    at: 0,
  })),
  filesKept: vi.fn<RuntimeBridge['filesKept']>(async () => ({ ok: true, files: [], added: [] })),
  whatEachConversationIsWaitingOn: vi.fn(async () => null),
  whoCalledWhom: vi.fn<RuntimeBridge['whoCalledWhom']>(),
  whatBecameOfHeldMessages: vi.fn<RuntimeBridge['whatBecameOfHeldMessages']>(async ({ messages }) =>
    messages.map(() => 'waiting' as const),
  ),
  whatIsBeingDone: vi.fn<RuntimeBridge['whatIsBeingDone']>(async () => ({
    readAt: 1,
    conversations: [],
  })),
  processMemory: vi.fn<RuntimeBridge['processMemory']>(async () => ({ conversations: [] })),
  forestReading: vi.fn<RuntimeBridge['forestReading']>(async (scope) => readingOf([], scope)),
  forestNodes: vi.fn<RuntimeBridge['forestNodes']>(async () => ({
    nodes: forestWalk(),
    gone: [],
    readAt: 1,
  })),
}

export function installRuntimeScreenFixture(): void {
  suppliedLists = null
  forgetProfileSignIns()
  for (const provider of ['claude', 'codex'] as const)
    useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = {
      state: 'usable',
      login: 'account',
      expiresAt: null,
    }
  vi.clearAllMocks()
  runtime.forestReading.mockReset().mockImplementation(async (scope) => readingOf([], scope))
  runtime.forestNodes.mockReset().mockResolvedValue({ nodes: forestWalk(), gone: [], readAt: 1 })
  runtime.createSession.mockReset()
  runtime.assistant.mockReset().mockResolvedValue(NO_ASSISTANT)
  runtime.startAssistant.mockReset().mockResolvedValue(NO_ASSISTANT)
  runtime.cancelLaunch.mockReset().mockResolvedValue(true)
  runtime.profiles.mockReset().mockResolvedValue([DEFAULT_PROFILE_ID])
  runtime.resolveLink.mockReset()
  runtime.latestHistory.mockReset()
  changeListeners.clear()
  runtime.whoCalledWhom.mockReset().mockRejectedValue(new Error('No relationship reading supplied'))
  screenFacts().update({ reading: null })
  useOverlays().close()
  localStorage.clear()
  useAttentionSignals().value = true
  usePersonsQueue().forget()
  runtime.questionsForAPerson.mockReset().mockResolvedValue(walk())
  runtime.workIncidentsForAPerson.mockReset().mockResolvedValue(walk())
  providersBridge()
  const providerFacts = window.api.runtime
  window.api = {
    ...window.api,
    runtime: {
      ...providerFacts,
      ...runtime,
      async modelList(input: Parameters<RuntimeBridge['modelList']>[0]) {
        const list = await providerFacts.modelList(input)
        const model = list.models[0]
        return model === undefined
          ? list
          : { ...list, lastPicked: { model: model.id, effort: model.defaultEffort ?? null } }
      },
    },
    getAppInfo: async () => ({
      name: 'Fictional BroBot',
      windowTitle: 'Fictional BroBot',
      version: '0.0.0',
      step: 'test',
      workspace: { name: 'Fiction', path: '/fictional/work', isDefault: false },
      build: { id: 'test', commit: '', dirty: false, branches: null },
      db: { migrationsApplied: 0, providerSessionCount: 0 },
    }),
  } as unknown as Window['api']
  fixtureLists = createModelLists(() => window.api.runtime)
  sessions = createSessionStore(window.api.runtime as RuntimeBridge)
  agentStore = createAgentStore(window.api.runtime)
}

/**
 * The person's assistant, whose program starts as the window opens and runs once `started`.
 * Answers how its events come.
 */
export function anAssistant(
  sessionId: string,
  before: readonly TranscriptEvent[] = [],
  started?: Promise<void>,
) {
  runtime.assistant.mockResolvedValue({ on: true, conversation: sessionId })
  runtime.switchAssistant.mockImplementation(async ({ on }) => ({
    on,
    conversation: on ? sessionId : null,
  }))
  runtime.resume.mockImplementationOnce(async () => {
    await started
    return {
      ...META,
      sessionId,
      handover: 'resumed',
      history: {
        entries: before.map((event, at) => ({ ordinal: at + 1, at: at + 1, event })),
        from: 0,
        hasOlder: false,
        turnAligned: true,
      },
    }
  })
  const [hear] = runtime.onEvent.mock.lastCall as unknown as [
    (message: RuntimeEventMessage) => void,
  ]
  let ordinal = before.length
  return (...events: TranscriptEvent[]): void => {
    for (const event of events) hear({ sessionId, ordinal: ++ordinal, at: ordinal, event })
  }
}

/** One conversation without a line in it, open as the window starts. */
export async function openTheFictionalSource(): Promise<void> {
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: 'fictional-source',
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  await sessions.attachOpen()
}

export function disposeRuntimeScreenFixture(): void {
  applyTheme(null)
  unmountAll()
  sessions.dispose()
  vi.useRealTimers()
  useOverlays().close()
  for (const toast of useOverlays().toasts.value) useOverlays().dismiss(toast.id)
  localStorage.clear()
}

export function replaceFixtureAgentStore(store: ReturnType<typeof createAgentStore>): void {
  agentStore = store
}

export function agentBookAnswers() {
  const skills = vi.fn(async (raw: unknown) => {
    const request = raw as { operation: string; profileId: string }
    return request.operation === 'profile-list'
      ? {
          operation: 'profile-list',
          profileId: request.profileId,
          skills: [],
          nextOffset: null,
          readAt: 1700000000000,
        }
      : { operation: 'shared-list', skills: [] }
  })
  const book: Partial<RuntimeBridge> = {
    skills: skills as unknown as RuntimeBridge['skills'],
    agentInstructions: async () => ({
      own: { identity: 'editor', versions: [] },
      waiting: [],
      readAt: 1700000000000,
    }),
    agentRulesUnread: async () => ({ unread: false, seenThrough: 0, newestDirectVersion: 0 }),
    agentMethods: async () => ({
      state: 'missing',
      items: [],
      total: 0,
      offset: 0,
      nextOffset: null,
      indexState: 'absent',
      indexFingerprint: null,
      malformedLines: 0,
      truncated: false,
      readAt: 1700000000000,
    }),
    agentMethodChanges: async () => ({ ok: true, changes: [] }),
    agentMemory: async ({ profileId }) => ({
      profileId,
      stores: [],
      amendments: [],
      readAt: 1700000000000,
    }),
  }
  return { skills, book }
}

export function replaceFixtureModelLists(lists: ModelLists | null): void {
  suppliedLists = lists
}

export function replaceFixtureSessionStore(store: SessionStore): void {
  sessions = store
}
