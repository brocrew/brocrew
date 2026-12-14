import { createdSession } from './created-session'
import { emptyForestBridge } from './forest-fixture'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { launchFacts, resolveProviderLaunch } from './provider-launch-fixture'
import type { PersistedEventInfo, TranscriptEvent } from '../../src/shared/conversation-events'
import { allProviderCapabilities } from '@brobot2/runtime'
import { runtimeCommandSchema } from '../../src/main/runtime/ipc'
import { asTheWireWouldCarry } from './the-wire'
import type { TranscriptState } from '../../src/renderer/src/lib/transcript'
import type {
  CreatedSession,
  ResumedSession,
  FirstMessageAnswer,
  RuntimeBridge,
  RuntimeEventMessage,
  SessionLivenessMessage,
  SessionLiveness,
} from '../../src/shared/runtime-ipc'

/**
 * Every command first meets the wire's checks: the structured clone ipcRenderer.invoke
 * performs, then runtimeCommandSchema on { kind: name, ...body }. A failure rejects, as an
 * invoke does. onEvent/onLiveness are subscriptions and skipped.
 */
/** When a store drew the card it holds under this id: the `at` a press on that card carries. */
export function drawnAt(
  store: { get(sessionId: string): { control: TranscriptState } | null | undefined },
  sessionId: string,
  requestId: string,
): number {
  const control = store.get(sessionId)?.control
  const itemId = control?.requestItems.get(requestId)
  const at = control?.items.find((item) => item.id === itemId)?.at
  if (at === undefined) throw new Error(`no card ${requestId} is drawn in ${sessionId}`)
  return at
}

function throughTheWire(impl: RuntimeBridge): RuntimeBridge {
  const subscriptions = new Set(['onEvent', 'onLiveness'])
  const checked: Record<string, unknown> = { ...impl }
  for (const [name, member] of Object.entries(impl)) {
    if (typeof member !== 'function' || subscriptions.has(name)) continue
    const answer = member as (...args: unknown[]) => unknown
    checked[name] = (...args: unknown[]) => {
      const body = (args[0] as object | undefined) ?? {}
      // Clone before parse, the order the real wire runs them; zod reads through a Proxy.
      let carried: unknown[]
      try {
        carried = args.map((argument, index) =>
          asTheWireWouldCarry(args.length === 1 ? name : `${name} argument ${index + 1}`, argument),
        )
      } catch (cause) {
        return Promise.reject(cause as Error)
      }
      const parsed = runtimeCommandSchema.safeParse({ kind: name, ...body })
      if (parsed.success) return answer(...carried)
      const why = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')
      return Promise.reject(
        new Error(
          `⛔ the wire would refuse this ${name} — ${why}. A store test may not assert a shape ` +
            '`runtimeCommandSchema` rejects (221 §4).',
        ),
      )
    }
  }
  return checked as unknown as RuntimeBridge
}

/** A bridge that records what was asked of it and lets a test push events back. */
function fakeBridge() {
  let listener: ((message: RuntimeEventMessage) => void) | null = null
  let livenessListener: ((message: SessionLivenessMessage) => void) | null = null
  const calls: string[] = []
  /** The whole input of each send-like call, so a test can check attachments. */
  const inputs: { sessionId: string; text: string; attachments?: unknown[] }[] = []
  const created = new Map<string, CreatedSession>()
  let counter = 0
  const histories = new Map<string, PersistedEventInfo[]>()
  /** Sessions the host still runs for this window; attachOpen hands them back. */
  const held = new Set<string>()
  /** Stalled launches by launch key; cancelLaunch or __reject settles one by rejecting it. */
  const stalled = new Map<string, (reason: Error) => void>()
  let stall = false

  const liveness = { state: 'live' as const, since: 0 }

  /** from is the first entry's ordinal, not a constant 0, as the host sends it. */
  function windowOf(sessionId: string) {
    const entries = histories.get(sessionId) ?? []
    return {
      entries,
      from: entries[0]?.ordinal ?? 0,
      hasOlder: false,
      turnAligned: true,
    }
  }

  function session(sessionId: string, provider: 'claude' | 'codex' = 'claude'): CreatedSession {
    return createdSession({
      sessionId,
      provider,
      cwd: `/work/${sessionId}`,
      providerHome: `/homes/${provider}`,
      ref: { provider, sessionId: `${sessionId}-ref`, cwd: `/work/${sessionId}`, rotation: 0 },
      config: { home: `/homes/${provider}`, homeEnv: 'X', model: 'm' },
      liveness,
    })
  }

  /** Never resolves; cancelLaunch or __reject rejects it. */
  function neverAnswers<T>(launchKey: string): Promise<T> {
    return new Promise<T>((_resolve, reject) => stalled.set(launchKey, reject))
  }

  const impl: RuntimeBridge = {
    listRecentConversations: async () => [],
    providerCatalogue: async () => PROVIDER_DESCRIPTORS,
    providerLaunchChoices: async (input) => launchFacts(await impl.modelList(input)),
    resolveProviderLaunch: async (input) => resolveProviderLaunch(input, null),
    skills: async () => ({ operation: 'refused', reason: 'source-unavailable' }),
    createSession: async (input) => {
      calls.push(`create:${input.provider}`)
      if (stall && input.launchKey !== undefined) return neverAnswers(input.launchKey)
      const record = session(`sess_${++counter}`, input.provider)
      created.set(record.sessionId, record)
      return record
    },
    resume: async ({ sessionId, launchKey }) => {
      calls.push(`resume:${sessionId}`)
      if (stall && launchKey !== undefined) return neverAnswers(launchKey)
      return {
        ...session(sessionId),
        history: windowOf(sessionId),
        handover: 'resumed',
      } satisfies ResumedSession
    },
    release: async ({ sessionId }) => {
      calls.push(`release:${sessionId}`)
      // No slots are held, so it answers as a host would for a conversation nobody watches.
      return { sessionId, running: 'unwatched', waitingForAHuman: false }
    },
    // The whole input is recorded, as the sends' are; a test needing another answer replaces it.
    startAndSend: async (input) => {
      calls.push(`startAndSend:${input.sessionId}`)
      inputs.push(input)
      return {
        sent: {
          ...session(input.sessionId),
          history: windowOf(input.sessionId),
          handover: 'resumed',
        },
      } satisfies FirstMessageAnswer
    },
    look: async ({ sessionId }) => {
      calls.push(`look:${sessionId}`)
      return {
        ...session(sessionId),
        history: windowOf(sessionId),
        handover: held.has(sessionId) ? 'attached' : 'recorded',
      } satisfies ResumedSession
    },
    stopLooking: async ({ sessionId }) => {
      calls.push(`stopLooking:${sessionId}`)
    },
    claim: async ({ sessionId }) => {
      calls.push(`claim:${sessionId}`)
      return {
        ...session(sessionId),
        history: windowOf(sessionId),
        handover: 'attached',
      } satisfies ResumedSession
    },
    // Empty is the ordinary answer; the store turns a rejection into null, so null never means
    // empty.
    decisionsForAPerson: async () => {
      calls.push('decisionsForAPerson')
      return {
        rows: [],
        walk: 'every-conversation-that-routed' as const,
        ledgers: 0,
        rowsUnread: 0,
      }
    },
    readLimitsDisplay: async () => ({ is: 'unavailable', databaseEpoch: 1, signInEpoch: 1 }),
    onLimitsDisplayChanged: () => () => {},
    currentEpoch: async () => ({ run: 'fictional-run', n: 0 }),
    personsQueue: async () => {
      throw new Error('the stamped queue is not read by this store yet')
    },
    listConversations: async () => {
      throw new Error('the stamped listing is not read by this store yet')
    },
    recentActivity: async (window) => ({
      window,
      read: { walk: 'one-window-over-every-agents-conversation', ledgers: 0, rowsUnread: 0 },
      lines: [],
      capped: false,
    }),
    digest: async () => {
      calls.push('digest')
      return {
        window: { from: 0, to: 0 },
        limit: { says: '' },
        digest: {
          sessions: 0,
          read: {
            walk: 'one-window-over-every-agents-conversation' as const,
            ledgers: 0,
            rowsUnread: 0,
          },
          lines: [],
          gaps: [],
          fanOut: { children: 0, reported: 0, missing: 0, tokens: null },
        },
        heldByNoAgent: 0,
        cost: { totalMs: 0 },
      }
    },
    workGivenBy: async () => {
      calls.push('workGivenBy')
      return {
        rows: [],
        walk: 'every-conversation-this-one-gave-work-to' as const,
        ledgers: 0,
        rowsUnread: 0,
      }
    },
    whoCalledWhom: async () => {
      calls.push('whoCalledWhom')
      return {
        conversation: 'sess_x',
        parent: null,
        children: {
          rows: [],
          walk: 'every-conversation-this-one-spawned' as const,
          ledgers: 0,
          rowsUnread: 0,
        },
        workGivenOut: {
          rows: [],
          walk: 'every-conversation-this-one-gave-work-to' as const,
          ledgers: 0,
          rowsUnread: 0,
        },
        workTakenIn: {
          rows: [],
          walk: 'every-piece-of-work-this-one-was-given' as const,
          ledgers: 1,
          rowsUnread: 0,
        },
        readAt: 1_700_000_000_000,
      }
    },
    readWorkspace: async () => {
      calls.push('readWorkspace')
      return {
        open: { counted: 'in-full' as const, count: 0 },
        needsYou: { counted: 'in-full' as const, count: 0 },
        readAt: 1_700_000_000_000,
      }
    },
    whatIsBeingDone: async () => {
      calls.push('whatIsBeingDone')
      return { conversations: [], readAt: 1_700_000_000_000 }
    },
    whatEachConversationIsWaitingOn: async () => {
      calls.push('whatEachConversationIsWaitingOn')
      return { conversations: [], readAt: 1_700_000_000_000, rowsUnread: 0 }
    },
    ...emptyForestBridge(calls),
    processMemory: async () => {
      calls.push('processMemory')
      return { conversations: [] }
    },
    attachOpen: async () => {
      calls.push('attachOpen')
      // Held sessions never stopped, so they come back attached, not resumed.
      return [...held].map(
        (sessionId) =>
          ({
            ...session(sessionId),
            history: windowOf(sessionId),
            handover: 'attached',
          }) satisfies ResumedSession,
      )
    },
    // As the host on Cancel: the stalled launch rejects with the host's sentence; false when
    // nothing is stalled under that key.
    cancelLaunch: async ({ launchKey }) => {
      calls.push(`cancelLaunch:${launchKey}`)
      const reject = stalled.get(launchKey)
      if (reject === undefined) return false
      stalled.delete(launchKey)
      reject(
        new Error(
          'This conversation was stopped before it opened. Start it again whenever you are ready.',
        ),
      )
      return true
    },
    send: async (input) => {
      calls.push(`send:${input.sessionId}`)
      inputs.push(input)
    },
    sendInterrupting: async (input) => {
      calls.push(`sendInterrupting:${input.sessionId}`)
      inputs.push(input)
    },
    // 'queued' because these tests queue while a turn runs; a fake saying 'sent' would hide a
    // store ignoring the outcome.
    queueMessage: async (input) => {
      calls.push(`queueMessage:${input.sessionId}`)
      inputs.push(input)
      return { outcome: 'queued', messageId: 'msg_fake' }
    },
    // The message id is recorded so a store cancelling by session alone fails.
    cancelQueuedMessage: async ({ sessionId, messageId }) =>
      void calls.push(`cancelQueued:${sessionId}:${messageId}`),
    takeBackAndStop: async ({ sessionId, messageId }) =>
      void calls.push(`takeBackAndStop:${sessionId}:${messageId}`),
    // Acks as the host does, so a store that ignored the ack would fail.
    respondPermission: async ({ sessionId }) => {
      calls.push(`permission:${sessionId}`)
      return { outcome: 'taken' as const }
    },
    resolveLink: async () => ({
      state: 'unavailable',
      kind: 'conversation',
      title: null,
      status: null,
      opens: null,
    }),
    decideMoveRequest: async () => ({ outcome: 'refused' as const, reason: 'No move offer.' }),
    respondUserInput: async ({ sessionId }) => {
      calls.push(`userInput:${sessionId}`)
      return { outcome: 'taken' as const }
    },
    answerAction: async ({ sessionId }) => {
      calls.push(`answerAction:${sessionId}`)
      return { outcome: 'taken' as const }
    },
    interrupt: async ({ sessionId }) => void calls.push(`interrupt:${sessionId}`),
    pause: async (act) => {
      calls.push(`pause:${act}`)
      return false
    },
    stopBackgroundWork: async ({ sessionId, id }) => {
      calls.push(`stopBackgroundWork:${sessionId}:${id}`)
      // true is the host's answer that the request went out; the ending arrives as an event.
      return true
    },
    // The text carries the call id, so a test asserting on it checks what was asked for.
    readCommandOutput: async ({ sessionId, toolCallId }) => {
      calls.push(`readCommandOutput:${sessionId}:${toolCallId}`)
      return { text: `tail for ${toolCallId}`, dropped: 0, closed: false }
    },
    // Carries the call id for the same reason.
    readToolAnswer: async ({ sessionId, toolCallId }) => {
      calls.push(`readToolAnswer:${sessionId}:${toolCallId}`)
      return { parts: [{ text: `answer for ${toolCallId}`, dropped: 0 }], partsDropped: 0 }
    },
    searchWork: async ({ conversation, query }) => {
      calls.push(`searchWork:${conversation}:${query.scope}`)
      return {
        ok: true,
        page: {
          hits: [],
          searched: 0,
          rows_unread: 0,
          ledgers_skipped: 0,
          complete: true,
          next_cursor: null,
        },
      }
    },
    readResource: async ({ resourceId }) => {
      calls.push(`readResource:${resourceId}`)
      return {
        ok: true,
        form: 'markdown',
        resourceId,
        name: 'response.md',
        path: '/fictional/kept/file',
        text: `bytes for ${resourceId}`,
        bytes: 9,
      }
    },
    close: async ({ sessionId }) => void calls.push(`close:${sessionId}`),
    compact: async () => {},
    refreshConfig: async ({ sessionId }) => {
      calls.push(`refreshConfig:${sessionId}`)
      return { home: '/homes/x', homeEnv: 'X', model: 'reread', authNote: null, files: [] }
    },
    setApprovalMode: async ({ sessionId, mode }) => {
      calls.push(`setApprovalMode:${sessionId}:${mode}`)
      // As the host: a live session keeps ask for the running turn and names the change as pending.
      return {
        blanketGrants: [],
        approvalMode: 'ask',
        pendingApprovalMode: mode === 'ask' ? null : mode,
        approvalNote:
          mode === 'ask' ? 'approvals: ask' : 'approvals: ask · YOLO from your next message',
      }
    },
    endPlanMode: async ({ sessionId, text }) => {
      // As the host: the change arrives on the liveness channel; publish it via __liveness.
      calls.push(`endPlanMode:${sessionId}:${text}`)
    },
    setSessionSetting: async ({ sessionId, body }) => {
      calls.push(`setSessionSetting:${sessionId}:${body.kind}`)
      // As the host: a live session names the change as pending.
      return {
        settings: {
          model: null,
          pendingModel: body.kind === 'model' ? { value: body.value } : null,
          reasoningEffort: null,
          pendingReasoningEffort: body.kind === 'reasoningEffort' ? { value: body.value } : null,
          planMode: false,
          pendingPlanMode: body.kind === 'planMode' ? true : null,
        },
        thePick: null,
      }
    },
    listResumable: async () => [],
    listUnresumable: async () => [],
    // The bridge is implemented in full so a missing method is a compile error.
    listLibrary: async () => ({
      entries: [],
      matched: 0,
      counts: {
        total: 0,
        ours: 0,
        userHome: 0,
        restored: 0,
        imported: 0,
        notImported: 0,
        onlyHere: 0,
        providers: [],
      },
      skipped: [],
      skippedTotal: 0,
    }),
    listStarredConversations: async () => [],
    setStarredConversation: async () => {},
    importRecordedSession: async ({ sessionId }) => {
      calls.push(`importRecorded:${sessionId}`)
      return { outcome: 'imported', readable: true, note: 'Imported.' }
    },
    importUserHomeSession: async ({ providerSessionId }) => {
      calls.push(`import:${providerSessionId}`)
      return { outcome: 'imported', sessionId: 'sess_imported', readable: true, note: 'Imported.' }
    },
    rebuildLedger: async ({ sessionId }) => {
      calls.push(`rebuild:${sessionId}`)
      return {
        outcome: 'imported',
        status: {
          present: true,
          derived: 'current',
          derivedThrough: 1,
          rawFrames: 1,
          normalizerVersion: 1,
          failure: null,
        },
      }
    },
    // The refusal the host returns for a run with no output file.
    readWorkflowOutput: async () => ({ ok: false, reason: 'no-output' }) as const,
    readInstructionSource: async () => ({ ok: false, reason: 'no-source' }) as const,
    revealPath: async () => ({ ok: false, reason: 'no-path' }) as const,
    readConfigFile: async () => ({ ok: false, reason: 'no-path' }) as const,
    readChildWork: async () => ({ ok: false, reason: 'unknown-agent' }) as const,
    readChildState: async () => ({ ok: false, reason: 'not-live' }) as const,
    sendToChild: async () => ({ ok: false, reason: 'not-live' }) as const,
    targetHistory: async ({ sessionId }) => {
      calls.push(`targetHistory:${sessionId}`)
      return null
    },
    latestHistory: async ({ sessionId }) => {
      calls.push(`latestHistory:${sessionId}`)
      return windowOf(sessionId)
    },
    earlierHistory: async ({ sessionId, before }) => {
      calls.push(`earlierHistory:${sessionId}:${before}`)
      const entries = (histories.get(sessionId) ?? []).filter((entry) => entry.ordinal < before)
      return { entries, from: entries[0]?.ordinal ?? 0, hasOlder: false, turnAligned: true }
    },
    // The real declarations, so this stub cannot drift from the wire.
    capabilities: async () => allProviderCapabilities(),
    providerConnections: async () => [],
    connectionKinds: async () => [],
    connectionViews: async () => [],
    updateProviderConnection: async () => {
      throw new Error('No connection metadata edit expected by this store test')
    },
    addProviderConnection: async () => {
      throw new Error('No connection is added by this store test')
    },
    addServerConnection: async () => {
      throw new Error('No server is added by this store test')
    },
    removeProviderConnection: async () => {
      throw new Error('No connection is removed by this store test')
    },
    profiles: async () => ['default'],
    createAgent: async () => {
      throw new Error('this test bridge creates no agents')
    },
    agentIdentities: async () => ({
      identities: [],
      foldersWithoutARow: [],
      use: [],
      // ask fails closed: somebody is still consulted.
      defaultApprovalMode: 'ask' as const,
      externalMcpServers: [],
    }),
    registerExternalMcpServer: async () => {
      throw new Error('this test bridge registers no MCP servers')
    },
    removeExternalMcpServer: async () => false,
    setAgentProvider: async () => null,
    setAgentDisplayName: async () => null,
    setAgentModelAndEffort: async ({ profileId }) => ({
      ok: false as const,
      rail: 'no-such-agent' as const,
      reason: `There is no agent called “${profileId}”, so there is nothing to choose a model for.`,
      detail: { profileId },
    }),
    agentModelAndEffort: async () => null,
    modelList: async ({ provider }) => ({
      provider,
      notAsked: { ok: false as const, reason: 'no-profile' as const },
      standIn: null,
      models: [],
      lastPicked: null,
      startsOn: null,
    }),
    addHandAddedModel: async () => {
      throw new Error('this test bridge adds no models')
    },
    deleteHandAddedModel: async () => [],
    apiKeyStatus: async ({ provider }) => ({ provider, set: false, setAt: null, inUse: false }),
    setApiKey: async () => {
      throw new Error('this test bridge keeps no API key')
    },
    removeApiKey: async ({ provider }) => ({ provider, set: false, setAt: null, inUse: false }),
    checkApiKey: async () => ({ ok: false, reason: 'this test bridge checks no API key' }),
    providerVersions: async () => ({
      claude: { version: null, reason: 'this test bridge bundles nothing' },
      codex: { version: null, reason: 'this test bridge bundles nothing' },
    }),
    providerSetup: async () => ({ claude: null, codex: null }),
    keptRules: async () => ({ claude: [], codex: [] }),
    removeKeptRule: async () => ({ removed: false, why: 'this test bridge keeps no rules' }),
    providerUsage: async () => ({ claude: [], codex: [] }),
    providerResources: async () => ({
      claude: { running: 0, at: 0, rssBytes: 0, cpuPercent: 0 },
      codex: { running: 0, at: 0, rssBytes: 0, cpuPercent: 0 },
    }),
    instructAgent: async () => null,
    agentMethods: async () => null,
    agentMethodBody: async () => null,
    agentMethodChanges: async () => ({ ok: true, changes: [] }),
    removeAgentMethod: async () => ({ ok: false, reason: 'source-unavailable' }),
    undoAgentMethod: async () => ({ ok: false, reason: 'source-unavailable' }),
    checkInterruptedAgentMethods: async () => ({ ok: false, reason: 'source-unavailable' }),
    agentOwnNotes: async () => null,
    agentOwnNotesUnread: async () => ({ newestAgentVersion: 0, seenThrough: 0, unread: false }),
    saveOwnNotes: async () => null,
    undoOwnNotes: async () => null,
    markOwnNotesSeen: async () => false,
    agentRulesUnread: async () => ({ newestDirectVersion: 0, seenThrough: 0, unread: false }),
    undoAgentRules: async () => null,
    markAgentRulesSeen: async () => false,
    agentInstructions: async () => ({
      own: { identity: 'nobody', versions: [] },
      waiting: [],
      readAt: 0,
    }),
    // no-home, not nothing-written: this double reaches no filesystem, so it never looked.
    agentMemory: async () => ({
      profileId: 'nobody',
      stores: [
        {
          provider: 'claude' as const,
          state: 'no-home' as const,
          dir: null,
          entries: [],
          refused: [],
        },
        {
          provider: 'codex' as const,
          state: 'no-home' as const,
          dir: null,
          entries: [],
          refused: [],
        },
      ],
      amendments: [],
      readAt: 0,
    }),
    // Refuses, as the host does for a session it has no record of.
    whatThisAgentWasGiven: async (sessionId: string) => {
      throw new Error(`session ${sessionId} has no record`)
    },
    whatTheModelGot: async (sessionId: string) => {
      throw new Error(`session ${sessionId} has no record`)
    },
    amendAgentMemory: async () => null,
    undoAgentMemory: async () => null,
    checkInterruptedMemory: async () => null,
    // Refused, not taken: this double has no ledger for a decision to land in.
    decideInstruction: async () => ({
      outcome: 'refused' as const,
      reason: 'this test bridge decides nothing',
      stillOpen: false,
    }),
    decideMcpServerRequest: async () => ({
      outcome: 'refused' as const,
      reason: 'this test bridge decides nothing',
      stillOpen: false,
    }),
    removeAgent: async () => ({ ok: false, rail: 'no-such-agent' }) as const,
    archiveConversation: async () => ({ done: false, refusal: 'not here' }) as const,
    restoreConversation: async () => ({ done: false, refusal: 'not here' }) as const,
    checkDeleteConversation: async () => ({ ok: false, refusal: 'not here' }) as const,
    deleteConversation: async () => ({ done: false, refusal: 'not here' }) as const,
    setDefaultApprovalMode: async () => ({ defaultApprovalMode: 'ask' as const }),
    readConversationIdentity: async () => null,
    readConversationIdentities: async () => [],
    readConversationTasks: async () => ({ ok: false, reason: 'unknown-conversation' }),
    readScheduledWork: async () => [],
    cancelScheduledWork: async () => false,
    dismissScheduledReminder: async () => false,
    claimScheduledReminderToast: async () => false,
    readAllConversationTasks: async () => ({ ok: false, reason: 'unknown-conversation' }),
    readConversationTitleHistory: async () => null,
    renameConversation: async () => ({
      ok: false as const,
      code: 'unknown-conversation' as const,
      reason: 'No matching conversation.',
    }),
    setCurrentRules: async () => ({ ok: false as const, reason: 'Conversation not found.' }),
    takeBackWork: async () => ({
      ok: false as const,
      rail: 'not-a-stopped-piece' as const,
    }),
    closeWork: async () => ({ ok: false as const, rail: 'not-a-stopped-piece' as const }),
    adoptSessions: async () => ({
      found: 0,
      adopted: 0,
      alreadyKnown: 0,
      archived: 0,
      imported: 0,
      descentsLearned: 0,
      named: 0,
      skipped: [],
    }),
    exportSession: async () => ({
      kind: 'bundle' as const,
      path: '/tmp/x',
      frames: 0,
      ledgerEntries: 0,
      resumable: false,
      note: '',
    }),
    importBundleFile: async () => ({ ok: false as const, reason: 'no bundle in this test' }),
    checkProviderAuth: async () => ({
      state: 'usable' as const,
      login: 'account' as const,
      expiresAt: null,
    }),
    reprovisionProviderHomes: async () => ({
      replaced: 0,
      pending: 0,
      skipped: 0,
      failed: 0,
      profiles: [],
    }),
    reprovisionProviderAuth: async () => 'unchanged' as const,
    signInProvider: async () => ({
      success: false,
      state: { state: 'usable' as const, login: 'account' as const, expiresAt: null },
    }),
    cancelProviderSignIn: async () => {},
    onEvent: (fn: (message: RuntimeEventMessage) => void) => {
      listener = fn
      return () => void (listener = null)
    },
    onLiveness: (fn: (message: SessionLivenessMessage) => void) => {
      livenessListener = fn
      return () => void (livenessListener = null)
    },
    onChanged: () => () => {},
    onProvidersChanged: () => () => {},
    onStates: () => () => {},
    filesKept: async () => ({ ok: true, files: [] }),
    filesLibrary: async () => ({ type: 'released' }),
    teamProfileGraph: async () => ({ type: 'released' }),
    drawResource: async () => ({ ok: false, reason: 'no-store' }),
    revealResource: async () => ({ ok: false, reason: 'no-store' }),
    resolveMessagePaths: async () => [],
    openMessagePath: async () => ({ ok: false, reason: 'no-path' }),
    revealMessagePath: async () => ({ ok: false, reason: 'no-path' }),
  }

  const bridge = Object.assign(throughTheWire(impl), {
    __history: histories,
    __held: held,
    __calls: calls,
    __inputs: inputs,
    /** Hang later createSession and resume calls that carry a launchKey. */
    __stall: (on = true) => void (stall = on),
    __stalledCount: () => stalled.size,
    /** End a stalled launch for a reason of its OWN, so a later cancel finds nothing to stop. */
    __reject: (launchKey: string, cause: Error) => {
      const reject = stalled.get(launchKey)
      if (reject === undefined) return false
      stalled.delete(launchKey)
      reject(cause)
      return true
    },
    __emit: (sessionId: string, ordinal: number, event: TranscriptEvent, at = 1_700_000_000_000) =>
      listener?.({ sessionId, ordinal, at, event }),
    __liveness: (
      sessionId: string,
      state: 'live' | 'silent' | 'ended' | 'errored',
      packet: Partial<SessionLiveness> = {},
      notice: Omit<SessionLivenessMessage, 'sessionId' | 'liveness'> = {},
    ) => livenessListener?.({ ...notice, sessionId, liveness: { state, since: 0, ...packet } }),
    __listening: () => listener !== null,
  })
  return bridge
}

const hello = (text: string): TranscriptEvent => ({ type: 'user_turn', text })
const reply = (text: string): TranscriptEvent => ({ type: 'assistant_message', text })
const ended: TranscriptEvent = { type: 'status', state: 'ended' }

export { ended, fakeBridge, hello, reply }
