import { neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isRef, unref } from 'vue'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { appClosing } from '../src/renderer/src/lib/app-closing'
import {
  executeRuntimeCommand,
  refusedDuringAQuit,
  runtimeCommandSchema,
} from '../src/main/runtime/ipc'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { RuntimeHost } from './helpers/test-host'
import type { RuntimeCommand, RuntimeCommandKind } from '../src/shared/runtime-ipc'

/**
 * Every command kind goes through the quit door, from a table typed Record<RuntimeCommandKind,
 * ...>, so a new kind does not compile until its quit behaviour is decided here. That the database
 * close finds the door shut is tested in shutdown-ownership.test.ts.
 */

const SESSION = 'sess_1'
const REQUEST = 'req_1'

/** One payload per kind. The host only records calls, so each sample only has to parse. */
const SAMPLES: Record<RuntimeCommandKind, RuntimeCommand> = {
  resolveLink: { kind: 'resolveLink', target: 'W1' },
  createSession: { kind: 'createSession', provider: 'codex' },
  send: { kind: 'send', sessionId: SESSION, text: 'hello' },
  sendInterrupting: { kind: 'sendInterrupting', sessionId: SESSION, text: 'hello' },
  queueMessage: { kind: 'queueMessage', sessionId: SESSION, text: 'hello' },
  cancelQueuedMessage: { kind: 'cancelQueuedMessage', sessionId: SESSION, messageId: 'msg_1' },
  takeBackAndStop: { kind: 'takeBackAndStop', sessionId: SESSION, messageId: 'msg_1' },
  respondPermission: {
    kind: 'respondPermission',
    sessionId: SESSION,
    requestId: REQUEST,
    decision: { outcome: 'cancel' },
  },
  decideMoveRequest: {
    kind: 'decideMoveRequest',
    sessionId: 's',
    requestId: 'r',
    decision: 'move',
  },
  respondUserInput: {
    kind: 'respondUserInput',
    sessionId: SESSION,
    requestId: REQUEST,
    response: { kind: 'reject' },
  },
  answerAction: { kind: 'answerAction', sessionId: SESSION, request: REQUEST, done: true },
  interrupt: { kind: 'interrupt', sessionId: SESSION },
  pause: { kind: 'pause', act: 'read' },
  assistantConversation: { kind: 'assistantConversation' },
  chooseAssistant: { kind: 'chooseAssistant', sessionId: null },
  stopBackgroundWork: { kind: 'stopBackgroundWork', sessionId: SESSION, id: 'bg_1' },
  readCommandOutput: { kind: 'readCommandOutput', sessionId: SESSION, toolCallId: 'exec_1' },
  readToolAnswer: { kind: 'readToolAnswer', sessionId: SESSION, toolCallId: 'exec_1' },
  readResource: { kind: 'readResource', resourceId: 'res_1' },
  searchWork: { kind: 'searchWork', conversation: SESSION, query: { scope: 'all' } },
  drawResource: { kind: 'drawResource', resourceId: 'res_1' },
  revealResource: { kind: 'revealResource', resourceId: 'res_1' },
  documents: { kind: 'documents' },
  openDocument: { kind: 'openDocument', id: 'doc_1' },
  documentNow: { kind: 'documentNow', id: 'doc_1' },
  resolveMessagePaths: { kind: 'resolveMessagePaths', sessionId: SESSION, texts: ['notes.md'] },
  openMessagePath: { kind: 'openMessagePath', sessionId: SESSION, text: 'notes.md' },
  revealMessagePath: { kind: 'revealMessagePath', sessionId: null, text: '/tmp' },
  filesKept: { kind: 'filesKept', scope: 'piece', piece: 'W1' },
  filesLibrary: { kind: 'filesLibrary', request: { operation: 'release' } },
  teamProfileGraph: { kind: 'teamProfileGraph', request: { operation: 'snapshot' } },
  close: { kind: 'close', sessionId: SESSION },
  refreshConfig: { kind: 'refreshConfig', sessionId: SESSION },
  compact: { kind: 'compact', sessionId: SESSION },
  setApprovalMode: { kind: 'setApprovalMode', sessionId: SESSION, mode: 'ask' },
  setSessionSetting: {
    kind: 'setSessionSetting',
    sessionId: SESSION,
    body: { kind: 'model', value: 'a-model' },
  },
  endPlanMode: { kind: 'endPlanMode', sessionId: SESSION, text: 'go ahead' },
  listResumable: { kind: 'listResumable' },
  listUnresumable: { kind: 'listUnresumable' },
  adoptSessions: { kind: 'adoptSessions' },
  exportSession: { kind: 'exportSession', sessionId: SESSION, exportKind: 'bundle' },
  importBundleFile: { kind: 'importBundleFile', path: '/tmp/one.brobot-session.json' },
  resume: { kind: 'resume', sessionId: SESSION },
  look: { kind: 'look', sessionId: SESSION, claim: true },
  stopLooking: { kind: 'stopLooking', sessionId: SESSION },
  startAndSend: { kind: 'startAndSend', sessionId: SESSION, text: 'hello' },
  cancelLaunch: { kind: 'cancelLaunch', launchKey: 'launch_1' },
  attachOpen: { kind: 'attachOpen' },
  claim: { kind: 'claim', sessionId: SESSION },
  release: { kind: 'release', sessionId: SESSION },
  decisionsForAPerson: { kind: 'decisionsForAPerson' },
  readLimitsDisplay: { kind: 'readLimitsDisplay' },
  currentEpoch: { kind: 'currentEpoch' },
  personsQueue: { kind: 'personsQueue' },
  listConversations: { kind: 'listConversations' },
  listRecentConversations: { kind: 'listRecentConversations' },
  digest: { kind: 'digest', from: 0, to: 1 },
  recentActivity: { kind: 'recentActivity', from: 0, to: 1 },
  workGivenBy: { kind: 'workGivenBy', sessionId: SESSION },
  whoCalledWhom: { kind: 'whoCalledWhom', sessionId: SESSION },
  whatBecameOfHeldMessages: { kind: 'whatBecameOfHeldMessages', messages: [] },
  readWorkspace: { kind: 'readWorkspace' },
  whatIsBeingDone: { kind: 'whatIsBeingDone' },
  whatEachConversationIsWaitingOn: { kind: 'whatEachConversationIsWaitingOn' },
  forestReading: { kind: 'forestReading', scope: { is: 'the-workspace', window: 'day' } },
  forestNodes: { kind: 'forestNodes', drawn: [SESSION], conversations: [SESSION] },
  workUnder: {
    kind: 'workUnder',
    level: 'under',
    of: 'work_fictional',
    list: 'open',
    limit: 20,
  },
  processMemory: { kind: 'processMemory' },
  listLibrary: { kind: 'listLibrary' },
  listStarredConversations: { kind: 'listStarredConversations' },
  setStarredConversation: {
    kind: 'setStarredConversation',
    target: { recordId: SESSION },
    starred: true,
  },
  importRecordedSession: { kind: 'importRecordedSession', sessionId: SESSION },
  importUserHomeSession: {
    kind: 'importUserHomeSession',
    provider: 'claude',
    providerSessionId: 'provider_1',
  },
  rebuildLedger: { kind: 'rebuildLedger', sessionId: SESSION },
  readWorkflowOutput: { kind: 'readWorkflowOutput', sessionId: SESSION, taskId: 'task_1' },
  readInstructionSource: { kind: 'readInstructionSource', sessionId: SESSION, index: 0 },
  revealPath: { kind: 'revealPath', sessionId: SESSION, target: { of: 'cwd' } },
  readConfigFile: { kind: 'readConfigFile', sessionId: SESSION, name: 'config.toml' },
  readChildWork: {
    kind: 'readChildWork',
    sessionId: SESSION,
    part: 'transcript',
    agentId: 'agent_1',
  },
  readChildState: { kind: 'readChildState', sessionId: SESSION, agentId: 'agent_1' },
  sendToChild: {
    kind: 'sendToChild',
    sessionId: SESSION,
    agentId: 'agent_1',
    // Non-blank: childMessage refuses text with nothing to send.
    text: 'how is it going',
  },
  earlierHistory: { kind: 'earlierHistory', sessionId: SESSION, before: 3 },
  latestHistory: { kind: 'latestHistory', sessionId: SESSION },
  targetHistory: {
    kind: 'targetHistory',
    sessionId: SESSION,
    target: { kind: 'question', requestId: REQUEST },
  },
  capabilities: { kind: 'capabilities' },
  providerCatalogue: { kind: 'providerCatalogue' },
  providerLaunchChoices: { kind: 'providerLaunchChoices', provider: 'claude' },
  resolveProviderLaunch: {
    kind: 'resolveProviderLaunch',
    askedProvider: 'claude',
    providers: [{ provider: 'claude', ready: true }],
  },
  providerConnections: { kind: 'providerConnections' },
  connectionKinds: { kind: 'connectionKinds', provider: 'claude' },
  connectionViews: { kind: 'connectionViews' },
  updateProviderConnection: {
    kind: 'updateProviderConnection',
    provider: 'claude',
    connectionId: 'claude:sign-in',
    name: 'Fictional renamed connection',
    description: null,
  },
  addProviderConnection: {
    kind: 'addProviderConnection',
    provider: 'claude',
    name: 'Fictional added connection',
    kindId: 'claude-api-key',
    fields: { key: 'fictional-key' },
  },
  addServerConnection: {
    kind: 'addServerConnection',
    provider: 'codex',
    name: 'Fictional server',
    host: 'fictional-host',
  },
  removeProviderConnection: {
    kind: 'removeProviderConnection',
    provider: 'claude',
    connectionId: 'fictional-added-connection',
  },
  profiles: { kind: 'profiles' },
  checkProviderAuth: { kind: 'checkProviderAuth', provider: 'claude' },
  reprovisionProviderAuth: { kind: 'reprovisionProviderAuth', provider: 'claude' },
  signInProvider: { kind: 'signInProvider', provider: 'claude' },
  cancelProviderSignIn: { kind: 'cancelProviderSignIn', provider: 'claude' },
  skills: { kind: 'skills', request: { operation: 'shared-list' } },
  agentIdentities: { kind: 'agentIdentities' },
  createAgent: {
    kind: 'createAgent',
    slug: 'a-second-agent',
    provider: null,
  },
  setAgentProvider: { kind: 'setAgentProvider', profileId: 'pm', provider: null },
  setAgentDisplayName: { kind: 'setAgentDisplayName', profileId: 'pm', displayName: null },
  readConversationIdentity: { kind: 'readConversationIdentity', sessionId: SESSION },
  readConversationIdentities: { kind: 'readConversationIdentities', sessionIds: [SESSION] },
  readConversationTasks: { kind: 'readConversationTasks', sessionId: SESSION },
  readScheduledWork: { kind: 'readScheduledWork' },
  cancelScheduledWork: { kind: 'cancelScheduledWork', id: 'schedule' },
  dismissScheduledReminder: { kind: 'dismissScheduledReminder', id: 'schedule', dueAt: 1 },
  claimScheduledReminderToast: { kind: 'claimScheduledReminderToast', id: 'schedule', dueAt: 1 },
  readAllConversationTasks: { kind: 'readAllConversationTasks', sessionId: SESSION, filter: 'all' },
  readConversationTitleHistory: { kind: 'readConversationTitleHistory', sessionId: SESSION },
  renameConversation: {
    kind: 'renameConversation',
    conversation: 'W0',
    title: 'The fictional job',
  },
  setCurrentRules: { kind: 'setCurrentRules', conversation: 'W0', text: 'A fictional rule.' },
  takeBackWork: { kind: 'takeBackWork', piece: 'W0.1' },
  closeWork: { kind: 'closeWork', piece: 'W0.1' },
  modelList: { kind: 'modelList', provider: 'claude' },
  addHandAddedModel: { kind: 'addHandAddedModel', provider: 'claude', model: 'nobody-added-this' },
  deleteHandAddedModel: {
    kind: 'deleteHandAddedModel',
    provider: 'claude',
    model: 'nobody-added-this',
  },
  apiKeyStatus: { kind: 'apiKeyStatus', provider: 'claude' },
  setApiKey: { kind: 'setApiKey', provider: 'claude', key: 'sk-ant-fake-for-tests' },
  removeApiKey: { kind: 'removeApiKey', provider: 'claude' },
  checkApiKey: { kind: 'checkApiKey', provider: 'claude' },
  providerVersions: { kind: 'providerVersions' },
  providerSetup: { kind: 'providerSetup' },
  providerUsage: { kind: 'providerUsage' },
  keptOnThePreviousAccount: { kind: 'keptOnThePreviousAccount' },
  moveToTheCurrentAccount: { kind: 'moveToTheCurrentAccount', connectionId: 'claude:sign-in' },
  providerResources: { kind: 'providerResources' },
  keptRules: { kind: 'keptRules' },
  removeKeptRule: {
    kind: 'removeKeptRule',
    provider: 'claude',
    file: '/tmp/x/.claude/settings.local.json',
    kept: 'Bash(make build *)',
  },
  instructAgent: { kind: 'instructAgent', profileId: 'pm', text: 'never force-push' },
  agentInstructions: { kind: 'agentInstructions', profileId: 'pm' },
  agentMethods: { kind: 'agentMethods', profileId: 'lark' },
  agentMethodBody: { kind: 'agentMethodBody', profileId: 'lark', key: 'method:review.md' },
  agentMethodChanges: { kind: 'agentMethodChanges', profileId: 'lark' },
  removeAgentMethod: {
    kind: 'removeAgentMethod',
    profileId: 'lark',
    selection: {
      key: 'method:review.md',
    },
  },
  undoAgentMethod: { kind: 'undoAgentMethod', profileId: 'lark', changeId: 'method-change-one' },
  checkInterruptedAgentMethods: {
    kind: 'checkInterruptedAgentMethods',
    profileId: 'lark',
  },
  agentOwnNotes: { kind: 'agentOwnNotes', profileId: 'pm' },
  agentOwnNotesUnread: { kind: 'agentOwnNotesUnread', profileId: 'pm' },
  saveOwnNotes: {
    kind: 'saveOwnNotes',
    profileId: 'pm',
    expectedVersion: 0,
    noteId: null,
    title: 'Scope',
    text: 'Keep scope.',
    why: 'Person edit.',
  },
  undoOwnNotes: { kind: 'undoOwnNotes', profileId: 'pm', expectedVersion: 1 },
  markOwnNotesSeen: { kind: 'markOwnNotesSeen', profileId: 'pm', throughVersion: 1 },
  agentRulesUnread: { kind: 'agentRulesUnread', profileId: 'pm' },
  undoAgentRules: { kind: 'undoAgentRules', profileId: 'pm', expectedVersion: 1 },
  markAgentRulesSeen: { kind: 'markAgentRulesSeen', profileId: 'pm', throughVersion: 1 },
  agentMemory: { kind: 'agentMemory', profileId: 'pm' },
  whatThisAgentWasGiven: { kind: 'whatThisAgentWasGiven', sessionId: SESSION },
  whatTheModelGot: { kind: 'whatTheModelGot', sessionId: SESSION, ordinal: 0 },
  amendAgentMemory: {
    kind: 'amendAgentMemory',
    profileId: 'pm',
    provider: 'claude',
    entry: '/nowhere/memory/MEMORY.md',
    act: 'removed',
    text: '',
  },
  undoAgentMemory: {
    kind: 'undoAgentMemory',
    profileId: 'lark',
    sourceId: 'mem:lark:1',
  },
  checkInterruptedMemory: { kind: 'checkInterruptedMemory', profileId: 'lark' },
  decideInstruction: { kind: 'decideInstruction', askId: 'iprop_1', approve: true },
  decideMcpServerRequest: { kind: 'decideMcpServerRequest', requestId: 'msreq_1', approve: true },
  removeAgent: { kind: 'removeAgent', profileId: 'pm' },
  archiveConversation: { kind: 'archiveConversation', sessionId: 's' },
  restoreConversation: { kind: 'restoreConversation', sessionId: 's' },
  checkDeleteConversation: { kind: 'checkDeleteConversation', sessionId: 's' },
  deleteConversation: { kind: 'deleteConversation', sessionId: 's', parts: ['records'] },
  registerExternalMcpServer: {
    kind: 'registerExternalMcpServer',
    name: 'nothing-listens-here',
    url: 'http://127.0.0.1:9/mcp',
    reach: 'everyone',
  },
  removeExternalMcpServer: {
    kind: 'removeExternalMcpServer',
    serverId: 'ems:nothing-listens-here',
  },
  setDefaultApprovalMode: { kind: 'setDefaultApprovalMode', mode: 'auto' },
}

// A second copy of ipc-doors.ts's exception list on purpose: changing that list alone fails here.
const ANSWERED_DURING_A_QUIT: ReadonlySet<RuntimeCommandKind> = new Set([
  'capabilities',
  'providerCatalogue',
  'profiles',
  'checkProviderAuth',
  'reprovisionProviderAuth',
  'signInProvider',
  'cancelProviderSignIn',
  'createSession',
  // ⚑ The newest usage readings, held in memory: no database, no process.
  'providerUsage',
  // ⚑ Which window looks at a conversation, held in memory.
  'stopLooking',
])

const KINDS = Object.keys(SAMPLES) as RuntimeCommandKind[]

/** The boundary reads these answers: a file that was not there is asked for once more. */
const PRESSES_ON_A_FILE = new Set(['openDocument', 'openMessagePath', 'revealMessagePath'])

/** A Proxy records any method the boundary reaches; a hand-written stub could miss one. */
function recordingHost(closing: boolean): { host: RuntimeHost; touched: string[] } {
  const touched: string[] = []
  const host = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'closing') return closing
        if (typeof property !== 'string') return undefined
        return (): unknown => {
          touched.push(property)
          return PRESSES_ON_A_FILE.has(property) ? { ok: true } : undefined
        }
      },
    },
  ) as RuntimeHost
  return { host, touched }
}

describe('the shutdown door (273)', () => {
  it('every sample is a command the real wire schema accepts', () => {
    for (const kind of KINDS) {
      const parsed = runtimeCommandSchema.safeParse(SAMPLES[kind])
      expect(parsed.success, `${kind}: ${parsed.success ? '' : parsed.error.message}`).toBe(true)
    }
  })

  it('the samples cover exactly the kinds the wire declares — no more, no fewer', () => {
    /** Walk the union, descending into the nested unions filesKept and readChildWork use. */
    const kindsIn = (schema: unknown): string[] => {
      const options = (schema as { options?: unknown[] }).options
      if (!Array.isArray(options)) return []
      return options.flatMap((option) => {
        const shape = (option as { shape?: Record<string, { value?: unknown }> }).shape
        const literal = shape?.kind?.value
        return typeof literal === 'string' ? [literal] : kindsIn(option)
      })
    }
    const onTheWire = [...new Set(kindsIn(runtimeCommandSchema))].sort()
    // ⚑ The sample table is `Record<RuntimeCommandKind, …>`, so this pins the TYPE against the
    // SCHEMA as well: a command in one and not the other fails here rather than at a user.
    expect(onTheWire).toEqual([...KINDS].sort())
    // Said out loud, because a comparison of two empty arrays is also `toEqual`.
    expect(onTheWire.length).toBeGreaterThan(30)
  })

  it('changes nothing at all while the app is running', async () => {
    // ⛔ The paired positive. Without it, "refused during a quit" would be satisfied by a boundary
    // that refused everything always.
    for (const kind of KINDS) {
      const { host, touched } = recordingHost(false)
      await executeRuntimeCommand(host, new RecordingSink(), SAMPLES[kind])
      expect(touched, `${kind} did not reach the host`).not.toEqual([])
    }
  })

  it('refuses every database-reaching command once a quit has begun, and asks the host nothing', async () => {
    for (const kind of KINDS) {
      if (
        ANSWERED_DURING_A_QUIT.has(kind) ||
        kind === 'personsQueue' ||
        kind === 'listConversations'
      )
        continue
      const { host, touched } = recordingHost(true)
      await expect(
        executeRuntimeCommand(host, new RecordingSink('owner:1', false), SAMPLES[kind]),
      ).rejects.toThrow(refusedDuringAQuit(kind))
      // Asserted by the host not being asked: catching the closed-database error would hide the
      // call.
      expect(touched, `${kind} reached the host during a quit`).toEqual([])
    }
  })

  it('refuses currentEpoch before it can read the closing database', async () => {
    const { host, touched } = recordingHost(true)
    await expect(
      executeRuntimeCommand(host, new RecordingSink(), SAMPLES.currentEpoch),
    ).rejects.toThrow(refusedDuringAQuit('currentEpoch'))
    expect(touched).toEqual([])
  })

  it('refuses the stamped queue during a quit with its stamp, reading nothing', async () => {
    const { host, touched } = recordingHost(true)
    await executeRuntimeCommand(host, new RecordingSink('owner:1', false), SAMPLES.personsQueue)
    expect(touched).toEqual(['personsQueueRefused'])
  })

  it('refuses the stamped listing during a quit with its stamp, reading nothing', async () => {
    const { host, touched } = recordingHost(true)
    await executeRuntimeCommand(
      host,
      new RecordingSink('owner:1', false),
      SAMPLES.listConversations,
    )
    expect(touched).toEqual(['listingRefused'])
  })

  it('preserves the exceptions’ own answers during quit', async () => {
    for (const kind of ANSWERED_DURING_A_QUIT) {
      const { host, touched } = recordingHost(true)
      await executeRuntimeCommand(host, new RecordingSink('owner:1', false), SAMPLES[kind])
      expect(touched, `${kind} was refused at the door`).not.toEqual([])
    }
  })

  it('an unparseable command is still told it is unparseable, quit or no quit', async () => {
    // The door sits after the parse: there is no kind to judge until the input is checked.
    const { host } = recordingHost(true)
    await expect(
      executeRuntimeCommand(host, new RecordingSink('owner:1', false), { kind: 'nonsense' }),
    ).rejects.toThrow(/invalid runtime command/)
  })

  it('the refusal is in the same family as every other shutdown sentence', () => {
    // Same opening as other shutdown messages, so a log reads them as one kind of failure.
    for (const kind of KINDS) {
      expect(refusedDuringAQuit(kind)).toMatch(/^BroCrew is shutting down, so /)
      expect(refusedDuringAQuit(kind)).toContain(kind)
    }
  })
})

describe('when the door shuts (273 §1)', () => {
  let userData: string
  let host: RuntimeHost

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-door-'))
    host = new RuntimeHost({
      store: NULL_SESSION_STORE,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider) => new FakeRuntime(provider),
      prepareProviderHome: (provider, profileId) =>
        join(userData, 'provider-homes', profileId, provider),
      providerHomePath: (provider, profileId) =>
        join(userData, 'provider-homes', profileId, provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      newSessionId: () => 'sess_door',
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        model: `${provider} config model`,
        authNote: null,
        files: [],
      }),
    })
  })

  afterEach(() => {
    rmSync(userData, { recursive: true, force: true })
  })

  it('is open until a quit, and shut before closeAll awaits anything', async () => {
    expect(host.closing).toBe(false)
    const closing = host.closeAll()
    // Checked before awaiting: closeAll shuts the door synchronously, before the database closes.
    expect(host.closing).toBe(true)
    await closing
    expect(host.closing).toBe(true)
  })
})

describe("the window's closing flag", () => {
  it('the flag is still a REF, so a template unwraps it rather than testing an object', () => {
    // App.vue's v-if="appClosing" unwraps only a ref; a plain readonly proxy would be truthy
    // always.
    expect(isRef(appClosing)).toBe(true)
    expect(unref(appClosing)).toBe(false)
  })
})
