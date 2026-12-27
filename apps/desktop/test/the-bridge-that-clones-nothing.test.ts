import { membersOf, withoutProse } from './lib/source-without-prose'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { createAgentStore } from '../src/renderer/src/lib/agent-store'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { NOT_THE_WIRE, asTheWireWouldCarry, everythingOverTheWire } from './lib/the-wire'
import { agentRosterForWire } from './lib/agent-roster-fixture'
import { spreadBridgeMembers } from './lib/spread-preload-bridges'
import type { RuntimeBridge, RuntimeCommandKind } from '../src/shared/runtime-ipc'
import { storageBridge } from '../src/preload/storage'
import { STORAGE_CHANNELS, type CacheClearState } from '../src/shared/storage'
import { emptyStateReads } from './lib/listing-of'

const HERE = dirname(fileURLToPath(import.meta.url))
const source = (relative: string): string => readFileSync(join(HERE, '..', relative), 'utf8')

/* ------------------------------------------------------------- §1 · the walk, planted and found */

describe('§1 · the clone can fail, and it says where (361 §2)', () => {
  it('⚑ carries a plain payload — and hands back a COPY, the way the far side of a wire holds one', () => {
    const payload = { sessionId: 's1', text: 'hello', attachments: [{ path: '/a', kind: 'file' }] }
    const carried = asTheWireWouldCarry('send', payload)
    expect(carried).toEqual(payload)
    // ⛔ The half that says this is a WIRE and not a passthrough. A double that returned the
    // original would still let a test observe a mutation the shipped app can never see.
    expect(carried).not.toBe(payload)
    expect(carried.attachments[0]).not.toBe(payload.attachments[0])
  })

  /**
   * Shapes a renderer produces. CARRIED pairs each with a plain twin, so the test measures the
   * payload rather than the thrower.
   */
  const REFUSED = [
    ['a reactive object', () => reactive({ provider: 'codex', profileId: 'work' })],
    ['a `ref` holding an object, read through `.value`', () => ref({ provider: 'codex' }).value],
    ['a `ref` holding an array, read through `.value`', () => ref(['worker']).value],
    ['a member of a `reactive(new Map())`', () => reactive(new Map([['k', { a: 1 }]])).get('k')],
    ['a proxy nested one level down', () => ({ target: reactive({ of: 'cwd' }) })],
    ['a proxy inside an array', () => ({ attachments: [reactive({ path: '/a' })] })],
    ['a function', () => ({ onDone: (): void => {} })],
  ] as const

  it.each(REFUSED)('🔴 refuses %s', (_what, build) => {
    expect(() => asTheWireWouldCarry('revealPath', build())).toThrow(
      /would not survive ipcRenderer\.invoke/,
    )
  })

  /**
   * Plain twins of REFUSED, in the same order. Without them, a wire that refused everything would
   * pass.
   */
  const CARRIED = [
    ['a plain object', () => ({ provider: 'codex', profileId: 'work' })],
    ['a copy of what a `ref` holds', () => ({ ...ref({ provider: 'codex' }).value })],
    ['a copy of an array a `ref` holds', () => [...ref(['worker']).value]],
    ['a copy of a map member', () => ({ ...reactive(new Map([['k', { a: 1 }]])).get('k') })],
    ['a plain value one level down', () => ({ target: { of: 'cwd' } })],
    ['plain members of an array', () => ({ attachments: [{ path: '/a' }] })],
    ['no function at all', () => ({ onDone: 'done' })],
  ] as const

  it.each(CARRIED)('⚑ carries %s', (_what, build) => {
    expect(() => asTheWireWouldCarry('revealPath', build())).not.toThrow()
  })

  it('⚠️ names a `ref` as a `ref`, because the fix for one is not the fix for the other', () => {
    // `ref({ … })` itself fails to clone, so a forgotten `.value` reaches this branch, which names
    // the ref rather than its `_value`.
    let said = ''
    try {
      asTheWireWouldCarry('setSessionSetting', { body: ref({ kind: 'model' }) })
    } catch (error) {
      said = error instanceof Error ? error.message : String(error)
    }
    expect(said).toContain('body is a Vue `ref`')
  })

  it('⛔ names WHERE it broke, so the failure is a diagnosis and not a category', () => {
    let said = ''
    try {
      // The second attachment is the proxy, so the path must carry its index.
      asTheWireWouldCarry('startAndSend', {
        sessionId: 's1',
        attachments: [{ path: '/a' }, reactive({ path: '/b' })],
      })
    } catch (error) {
      said = error instanceof Error ? error.message : String(error)
    }
    expect(said).toContain('attachments[1]')
    expect(said).toContain('Vue reactive Proxy')
    // ⚠️ The label the caller passed is in the sentence too — a failure that does not name the verb
    // sends the reader to look for a proxy in every call the test made.
    expect(said).toContain('startAndSend')
  })

  /**
   * The cycle must be the first key: with the function first, the walk names it and returns before
   * reaching the loop, so the `seen` guard goes untested. A pure cycle clones, so the function is
   * what makes the walk run.
   */
  it('⛔ the walk survives a cycle rather than replacing the diagnosis with its own stack overflow', () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    loop.onDone = (): void => {}
    expect(Object.keys(loop)).toEqual(['self', 'onDone'])
    expect(() => asTheWireWouldCarry('send', loop)).toThrow(/would not survive/)
  })
})

interface Producer {
  /** The file it is built in, relative to `apps/desktop/`. */
  at: string
  /** The construction text from that file; nothing here checks it is still there. */
  builds: string
}

/** Every `handed-over` row must carry a `producers` list. */
type VerbRow =
  | { how: 'nothing' | 'plain-by-construction'; note?: string }
  | { how: 'handed-over'; note: string; producers: readonly Producer[] }

/**
 * `Record<RuntimeCommandKind, …>` needs a row for every command. Classify how callers build the
 * payload, not its declared type: a two-string object can still arrive as a Vue proxy.
 */
const HOW_EACH_VERB_IS_BUILT: Record<RuntimeCommandKind, VerbRow> = {
  skills: {
    how: 'handed-over',
    note: 'Settings builds list and toggle requests from primitive fields; the agent book builds a profile metadata request from a primitive profile and offset. None hands over a reactive skill object. The DOM controls exercise structured clone before each fake reply.',
    producers: [
      {
        at: 'src/renderer/src/components/SkillsSection.vue',
        builds: "callSkills()({ operation: 'shared-list' })",
      },
      {
        at: 'src/renderer/src/components/SkillsSection.vue',
        builds:
          "operation: 'shared-toggle',\n      folder: skill.folder,\n      enabled: !skill.enabled,",
      },
      {
        at: 'src/renderer/src/components/ProfileSkills.vue',
        builds: "operation: 'profile-list',\n      profileId: profile,",
      },
    ],
  },
  // ── the launcher and the conversation ────────────────────────────────────────────────────────
  createSession: { how: 'plain-by-construction' },
  send: { how: 'plain-by-construction' },
  sendInterrupting: { how: 'plain-by-construction' },
  queueMessage: { how: 'plain-by-construction' },
  cancelQueuedMessage: { how: 'plain-by-construction' },
  takeBackAndStop: { how: 'plain-by-construction' },
  interrupt: { how: 'plain-by-construction' },
  pause: { how: 'plain-by-construction' },
  stopBackgroundWork: { how: 'plain-by-construction' },
  close: { how: 'plain-by-construction' },
  refreshConfig: { how: 'plain-by-construction' },
  compact: { how: 'plain-by-construction' },
  setApprovalMode: { how: 'plain-by-construction' },
  endPlanMode: { how: 'plain-by-construction' },
  resume: { how: 'plain-by-construction' },
  look: { how: 'plain-by-construction' },
  stopLooking: { how: 'plain-by-construction' },
  // The store sends `overTheWire`'s copy of the attachments, not the composer's reactive array.
  startAndSend: { how: 'plain-by-construction' },
  cancelLaunch: { how: 'plain-by-construction' },
  attachOpen: { how: 'nothing' },
  claim: { how: 'plain-by-construction' },
  release: { how: 'plain-by-construction' },
  decisionsForAPerson: { how: 'nothing' },
  readLimitsDisplay: { how: 'nothing' },
  currentEpoch: { how: 'nothing' },
  personsQueue: { how: 'nothing' },
  listConversations: { how: 'nothing' },
  listRecentConversations: { how: 'nothing' },
  readWorkspace: { how: 'nothing' },
  whatIsBeingDone: { how: 'nothing' },
  whatEachConversationIsWaitingOn: { how: 'nothing' },
  // The preload writes the scope's literal field by field, and copies the asked conversations.
  forestReading: { how: 'plain-by-construction' },
  forestNodes: { how: 'plain-by-construction' },
  workUnder: { how: 'plain-by-construction' },
  processMemory: { how: 'nothing' },
  digest: { how: 'plain-by-construction' },
  recentActivity: { how: 'plain-by-construction' },
  workGivenBy: { how: 'plain-by-construction' },
  whoCalledWhom: { how: 'plain-by-construction' },
  // The preload copies each message's two ids.
  whatBecameOfHeldMessages: { how: 'plain-by-construction' },
  respondPermission: {
    how: 'handed-over',
    note:
      '🔴 THE VERB `469` FOUND, and this note is why the census missed it. It used to read ' +
      '“`decision` comes from `PermissionCard.toDecision(outcome)`, an object literal” — true of ' +
      'that producer and silent about the SECOND one. `attention.ts`’ `answerFor` returned ' +
      '`decision.decision`, the nested object, and the person’s queue keeps its world in a deep ' +
      '`ref`: pressing Deny on a spawned child rejected at the bridge, wrote no `user_decision`, ' +
      'and left the provider on `waiting_permission` under a card that read settled. ⛔ Since ' +
      '`473` there is ONE construction — `permissionDecisionFor` — and both surfaces call it. ⚑ ' +
      'The one field that could hold an object, `updatedInput`, is never set from either.',
    producers: [
      { at: 'src/renderer/src/lib/permission-offer.ts', builds: "case 'allow_for_session':" },
      {
        at: 'src/renderer/src/components/PermissionCard.vue',
        builds: 'permissionDecisionFor(outcome)',
      },
      {
        at: 'src/renderer/src/lib/attention.ts',
        builds: 'permissionDecisionFor(decision.decision.outcome)',
      },
    ],
  },
  resolveLink: { how: 'plain-by-construction' },
  decideMoveRequest: { how: 'plain-by-construction' },
  // A person's answer to a to-do: two strings, a boolean and a note, written by the preload.
  answerAction: { how: 'plain-by-construction' },
  respondUserInput: {
    how: 'handed-over',
    note:
      '`response.answers` is built by `answerOf` on `Object.create(null)`, and each ' +
      'value is a string or a fresh array, even ' +
      'when the draft holding it is a `reactive(new Map())`. Measured, not assumed. ⚠️ **And it ' +
      'has a second producer too** (473): `answerFor`’s three user-input arms, reached from the ' +
      "overview and the person’s queue. Two of them are closed literals — `{kind:'reject'}` and " +
      "`{kind:'answer', answers:{}}` — and the third keys a STRING by a STRING " +
      '(`questionId`/`option`), so none of the three can carry an object. That is why this verb ' +
      'survived what `respondPermission` did not, and exactly why the row has to name both ' +
      'producers rather than the one somebody happened to look at.',
    producers: [
      {
        at: 'src/renderer/src/lib/question-card.ts',
        builds: 'answers[part.id] = useSingleValues && !part.multiSelect ? first : [...values]',
      },
      {
        at: 'src/renderer/src/lib/attention.ts',
        builds:
          "return { userInput: { kind: 'answer', answers: { [decision.questionId]: decision.option } } }",
      },
    ],
  },
  setSessionSetting: {
    how: 'handed-over',
    note:
      '`body` is one of three object literals over primitives: the model and the effort built by ' +
      "`pickInAConversation` from the picker's pick (UI-012), and plan mode built by " +
      '`useConversationControls` for the agent card and relayed unchanged through `SessionPanel` → ' +
      '`SessionDrawer`/`ConversationPane`.',
    producers: [
      {
        at: 'src/renderer/src/composables/useConversationControls.ts',
        builds: "sources.setSessionSetting({ kind: 'planMode', on: true })",
      },
      {
        at: 'src/renderer/src/lib/model-lists.ts',
        builds: "{ kind: 'model', value: pick.model }",
      },
      {
        at: 'src/renderer/src/lib/model-lists.ts',
        builds: "{ kind: 'reasoningEffort', value: pick.effort }",
      },
    ],
  },
  cancelProviderSignIn: {
    how: 'handed-over',
    note:
      '🔴 THE DEFECT. `authFor` is a `ref` holding an object, so `authFor.value` is a Proxy and ' +
      'every cancel of a sign-in that was really running threw at the bridge. The `?? { provider }' +
      '` fallback is a literal, so cancelling with nothing in flight worked — which is why it ' +
      'never looked like a bridge fault. Fixed in the shared sign-in gesture: every payload it sends ' +
      'is rebuilt field by field by its `literal`, the running pair included.',
    producers: [
      {
        at: 'src/renderer/src/lib/sign-in-gesture.ts',
        builds: 'provider: pair.provider,\n    profileId: pair.profileId,',
      },
    ],
  },
  revealPath: {
    how: 'handed-over',
    note:
      '⚑ THE VERB `356` ADDED, and `plain-by-construction` here is the wrong answer that compiles ' +
      '(365). `session-store.revealPath` writes the wrapper `{ sessionId, target }` itself — but ' +
      '`target` is a `SessionPathTarget`, an OBJECT handed in whole, which is the half ' +
      '`setSessionSetting` and `respondPermission` share. All four producers are literals written at the press: `{ of: ' +
      "'cwd' }`, `{ of: 'home' }` and `{ of: 'config-file', name: file.name }` in `SessionInfo`, " +
      "and `{ of: 'instruction-source', index }` in `ReportedInstructionFiles`. 🔴 A proxy here would " +
      'be SILENT rather than loud — the store catches and answers `no-path`, which the panel ' +
      'renders as *this conversation does not report that file*. ⚑ Measured in §8, planted.',
    producers: [
      { at: 'src/renderer/src/components/SessionInfo.vue', builds: "reveal('cwd', { of: 'cwd' })" },
      {
        at: 'src/renderer/src/components/SessionInfo.vue',
        builds: "reveal('home', { of: 'home' })",
      },
      {
        at: 'src/renderer/src/components/SessionInfo.vue',
        builds: "{ of: 'config-file', name: file.name }",
      },
      {
        at: 'src/renderer/src/components/ReportedInstructionFiles.vue',
        builds: "ask({ of: 'instruction-source', index })",
      },
    ],
  },
  // ── the library, the history and the reads ───────────────────────────────────────────────────
  listResumable: { how: 'nothing' },
  listUnresumable: { how: 'nothing' },
  adoptSessions: { how: 'nothing' },
  exportSession: { how: 'plain-by-construction' },
  importBundleFile: { how: 'plain-by-construction' },
  listLibrary: { how: 'plain-by-construction' },
  listStarredConversations: { how: 'nothing' },
  setStarredConversation: { how: 'plain-by-construction' },
  importRecordedSession: { how: 'plain-by-construction' },
  importUserHomeSession: { how: 'plain-by-construction' },
  rebuildLedger: { how: 'plain-by-construction' },
  readWorkflowOutput: { how: 'plain-by-construction' },
  // An index into the provider's reported list, not a path: `{ sessionId, index }`, a string and a
  // number.
  readInstructionSource: { how: 'plain-by-construction' },
  readConfigFile: { how: 'plain-by-construction' },
  readCommandOutput: { how: 'plain-by-construction' },
  readToolAnswer: { how: 'plain-by-construction' },
  readResource: { how: 'plain-by-construction' },
  searchWork: {
    how: 'handed-over',
    note: 'SessionWork hands over the successful strict-schema parse, which creates a fresh query record containing only primitive fields.',
    producers: [
      {
        at: 'src/renderer/src/components/SessionWork.vue',
        builds: 'const parsed = workSearchQuery.safeParse(query)',
      },
    ],
  },
  drawResource: { how: 'plain-by-construction' },
  revealResource: { how: 'plain-by-construction' },
  documents: { how: 'nothing' },
  openDocument: { how: 'plain-by-construction' },
  documentNow: { how: 'plain-by-construction' },
  // The preload writes each literal itself, copying the texts.
  resolveMessagePaths: { how: 'plain-by-construction' },
  openMessagePath: { how: 'plain-by-construction' },
  revealMessagePath: { how: 'plain-by-construction' },
  filesKept: { how: 'plain-by-construction' },
  filesLibrary: { how: 'plain-by-construction' },
  teamProfileGraph: { how: 'plain-by-construction' },
  readChildWork: { how: 'plain-by-construction' },
  readChildState: { how: 'plain-by-construction' },
  sendToChild: { how: 'plain-by-construction' },
  earlierHistory: { how: 'plain-by-construction' },
  latestHistory: { how: 'plain-by-construction' },
  targetHistory: { how: 'plain-by-construction' },
  capabilities: { how: 'nothing' },
  providerCatalogue: { how: 'nothing' },
  providerConnections: { how: 'nothing' },
  connectionKinds: {
    how: 'plain-by-construction',
    note: 'A provider id string; preload builds the command literal.',
  },
  connectionViews: {
    how: 'plain-by-construction',
    note: 'An optional provider id string; preload builds the command literal.',
  },
  updateProviderConnection: {
    how: 'plain-by-construction',
    note: 'The editor captures provider/id and copies primitive name/description fields into a fresh literal; preload builds the command literal.',
  },
  addProviderConnection: { how: 'plain-by-construction' },
  addServerConnection: { how: 'plain-by-construction' },
  removeProviderConnection: { how: 'plain-by-construction' },
  profiles: { how: 'nothing' },
  checkProviderAuth: { how: 'plain-by-construction' },
  reprovisionProviderAuth: { how: 'plain-by-construction' },
  signInProvider: { how: 'plain-by-construction' },
  createAgent: { how: 'plain-by-construction' },
  registerExternalMcpServer: { how: 'plain-by-construction' },
  removeExternalMcpServer: { how: 'plain-by-construction' },
  // ── who may spawn whom ──
  agentIdentities: { how: 'nothing' },
  setAgentProvider: { how: 'plain-by-construction' },
  setAgentDisplayName: { how: 'plain-by-construction' },
  instructAgent: { how: 'plain-by-construction' },
  agentInstructions: { how: 'plain-by-construction' },
  agentMethods: { how: 'plain-by-construction' },
  agentMethodBody: { how: 'plain-by-construction' },
  agentMethodChanges: { how: 'plain-by-construction' },
  removeAgentMethod: { how: 'plain-by-construction' },
  undoAgentMethod: { how: 'plain-by-construction' },
  checkInterruptedAgentMethods: { how: 'plain-by-construction' },
  agentOwnNotes: { how: 'plain-by-construction' },
  agentOwnNotesUnread: { how: 'plain-by-construction' },
  saveOwnNotes: { how: 'plain-by-construction' },
  undoOwnNotes: { how: 'plain-by-construction' },
  markOwnNotesSeen: { how: 'plain-by-construction' },
  agentRulesUnread: { how: 'plain-by-construction' },
  undoAgentRules: { how: 'plain-by-construction' },
  markAgentRulesSeen: { how: 'plain-by-construction' },
  modelList: { how: 'plain-by-construction' },
  providerLaunchChoices: { how: 'plain-by-construction' },
  resolveProviderLaunch: { how: 'plain-by-construction' },
  addHandAddedModel: { how: 'plain-by-construction' },
  deleteHandAddedModel: { how: 'plain-by-construction' },
  // 🔒 The API-key doors: each is built by the preload from `{ kind, ...input }`, every field a
  // string.
  apiKeyStatus: { how: 'plain-by-construction' },
  setApiKey: { how: 'plain-by-construction' },
  removeApiKey: { how: 'plain-by-construction' },
  checkApiKey: { how: 'plain-by-construction' },
  // ⚑ The Providers screen's four reads carry no payload: `{ kind }` alone.
  providerVersions: { how: 'nothing' },
  providerSetup: { how: 'nothing' },
  providerUsage: { how: 'nothing' },
  keptOnThePreviousAccount: { how: 'nothing' },
  // One string, which the preload writes into the literal.
  moveToTheCurrentAccount: { how: 'plain-by-construction' },
  providerResources: { how: 'nothing' },
  // ⚑ The kept rules: the list carries no payload; a removal, three strings the preload writes.
  keptRules: { how: 'nothing' },
  removeKeptRule: { how: 'plain-by-construction' },
  agentMemory: { how: 'plain-by-construction' },
  // One string, passed as an argument; the preload writes the literal.
  whatThisAgentWasGiven: { how: 'plain-by-construction' },
  // A string and a number, passed as arguments; the preload writes the literal.
  whatTheModelGot: { how: 'plain-by-construction' },
  amendAgentMemory: { how: 'plain-by-construction' },
  undoAgentMemory: { how: 'plain-by-construction' },
  checkInterruptedMemory: { how: 'plain-by-construction' },
  // A string and a boolean, written as an object literal at the call site.
  decideInstruction: { how: 'plain-by-construction' },
  // A string and a boolean, written as an object literal at the call site.
  decideMcpServerRequest: { how: 'plain-by-construction' },
  removeAgent: { how: 'plain-by-construction' },
  // The preload writes each literal: a session id, and for the delete a copy of the ticked ids.
  archiveConversation: { how: 'plain-by-construction' },
  restoreConversation: { how: 'plain-by-construction' },
  checkDeleteConversation: { how: 'plain-by-construction' },
  deleteConversation: { how: 'plain-by-construction' },
  setDefaultApprovalMode: { how: 'plain-by-construction' },
  readConversationIdentity: { how: 'plain-by-construction' },
  readConversationIdentities: { how: 'plain-by-construction' },
  readConversationTasks: { how: 'plain-by-construction' },
  readScheduledWork: { how: 'nothing' },
  cancelScheduledWork: { how: 'plain-by-construction' },
  dismissScheduledReminder: { how: 'plain-by-construction' },
  claimScheduledReminderToast: { how: 'plain-by-construction' },
  readAllConversationTasks: { how: 'plain-by-construction' },
  readConversationTitleHistory: { how: 'plain-by-construction' },
  renameConversation: { how: 'plain-by-construction' },
  setCurrentRules: { how: 'plain-by-construction' },
  takeBackWork: { how: 'plain-by-construction' },
  closeWork: { how: 'plain-by-construction' },
}

/* ------------------------------------------- §3 · the exempt roster comes from the preload itself */

/** The members of a bridge that a preload file of its own returns frozen. */
const frozenBridge = (name: string): Map<string, string> =>
  membersOf(
    withoutProse(source(`src/preload/${name}.ts`))
      .split('return Object.freeze({')[1]!
      .replace(/^ {4}(?=\w)/gm, '  '),
  )

const namesOf = (bridge: Map<string, string>): string => [...bridge.keys()].sort().join(' ')

function preloadSurface(): Map<string, string> {
  const preload = withoutProse(source('src/preload/index.ts'))
  const runtimeAt = preload.indexOf('const runtime: RuntimeBridge = Object.freeze({')
  const apiAt = preload.indexOf('const api = Object.freeze({')
  const exposeAt = preload.indexOf('contextBridge.exposeInMainWorld')
  expect(
    runtimeAt,
    'the preload no longer declares `runtime` the way this census reads it',
  ).toBeGreaterThan(-1)
  expect(apiAt).toBeGreaterThan(runtimeAt)
  expect(exposeAt).toBeGreaterThan(apiAt)
  const surface = new Map([
    ...membersOf(preload.slice(runtimeAt, apiAt)),
    ...membersOf(preload.slice(apiAt, exposeAt)),
  ])
  expect(surface.get('themes')).toMatch(/^ {2}themes: themesBridge\(ipcRenderer\),/)
  // This member is an object of verbs, read separately below, not a subscription exemption.
  surface.delete('themes')
  surface.set(
    'runtime.providerSetup',
    membersOf(preload.slice(runtimeAt, apiAt)).get('providerSetup')!,
  )
  expect(surface.get('providerSetup')).toMatch(
    /^ {2}providerSetup: providerSetupBridge\(ipcRenderer\),/,
  )
  surface.delete('providerSetup')
  const setup = membersOf(
    withoutProse(source('src/preload/provider-setup.ts'))
      .split('return Object.freeze({')[1]!
      .replace(/^ {4}(?=\w)/gm, '  '),
  )
  expect([...setup.keys()].sort()).toEqual(['cancel', 'install', 'onState', 'signIn', 'state'])
  for (const [name, body] of setup)
    surface.set(
      name === 'onState' ? name : `providerSetup.${name}`,
      body.replaceAll('ipc.invoke', 'ipcRenderer.invoke'),
    )
  expect(surface.get('plugins')).toMatch(/^ {2}plugins: pluginsBridge\(ipcRenderer\),/)
  surface.delete('plugins')
  const plugins = membersOf(
    withoutProse(source('src/preload/plugins.ts')).replace(/^ {4}(?=\w)/gm, '  '),
  )
  expect([...plugins.keys()].sort()).toEqual([
    'onClosed',
    'onReviewInvalidated',
    'onReviewProgress',
    'request',
  ])
  expect(plugins.get('onClosed')).toContain('ipc.on(PLUGIN_SCREEN_CLOSED, notify)')
  expect(plugins.get('onClosed')).toContain('ipc.off(PLUGIN_SCREEN_CLOSED, notify)')
  expect(plugins.get('onReviewInvalidated')).toContain('ipc.on(PLUGIN_REVIEW_INVALIDATED, notify)')
  expect(plugins.get('onReviewInvalidated')).toContain('ipc.off(PLUGIN_REVIEW_INVALIDATED, notify)')
  expect(plugins.get('onReviewInvalidated')).not.toContain('ipc.invoke')
  expect(plugins.get('onReviewProgress')).toContain('ipc.on(PLUGIN_REVIEW_PROGRESS, notify)')
  expect(plugins.get('onReviewProgress')).toContain('ipc.off(PLUGIN_REVIEW_PROGRESS, notify)')
  expect(plugins.get('onReviewProgress')).not.toContain('ipc.invoke')
  for (const [name, body] of plugins)
    surface.set(name, body.replace('ipc.invoke', 'ipcRenderer.invoke'))
  expect(surface.get('storage')).toMatch(/^ {2}storage: storageBridge\(ipcRenderer\),/)
  surface.delete('storage')
  const storage = frozenBridge('storage')
  expect([...storage.keys()].sort()).toEqual([
    'checkOwnFolders',
    'children',
    'clearCache',
    'freeSpace',
    'measure',
    'nearlyFull',
    'ownFolders',
    'pruneBackups',
    'reveal',
    'trashOwnFolders',
    'watchCacheClear',
  ])
  for (const [name, body] of storage)
    surface.set(`storage.${name}`, body.replaceAll('ipc.invoke', 'ipcRenderer.invoke'))
  expect(surface.get('voice')).toMatch(/^ {2}voice: voiceBridge\(ipcRenderer, process.platform\),/)
  surface.delete('voice')
  const voice = frozenBridge('voice')
  expect(namesOf(voice)).toBe('cancel onState openSettings start stop supported')
  expect(surface.get('dictation')).toMatch(/^ {2}dictation: dictationBridge\(ipcRenderer\),/)
  surface.delete('dictation')
  const dictation = frozenBridge('dictation')
  expect(namesOf(dictation)).toBe('cancel choose microphone onChanged read transcribe')
  expect(dictation.get('onChanged')).not.toContain('ipc.invoke')
  dictation.delete('onChanged')
  for (const [name, body] of dictation)
    surface.set(`dictation.${name}`, body.replaceAll('ipc.invoke', 'ipcRenderer.invoke'))
  expect(voice.get('supported')).toContain("platform === 'darwin'")
  expect(voice.get('onState')).toContain('ipc.on(VOICE_CHANNELS.state, receive)')
  expect(voice.get('onState')).toContain('ipc.removeListener(VOICE_CHANNELS.state, receive)')
  expect(voice.get('onState')).not.toContain('ipc.invoke')
  expect(NOT_THE_WIRE.has('onState')).toBe(true)
  for (const name of ['start', 'stop', 'cancel', 'openSettings'])
    surface.set(`voice.${name}`, voice.get(name)!.replaceAll('ipc.invoke', 'ipcRenderer.invoke'))
  for (const [name, body] of spreadBridgeMembers(preload, source)) surface.set(name, body)
  return surface
}

describe('§3 · what is exempt is derived from the preload, not written down (361 §2)', () => {
  const surface = preloadSurface()
  /** A member reaches the wire if its own body invokes, or goes through the `command` helper. */
  const invokes = (body: string): boolean =>
    body.includes('ipcRenderer.invoke') || /(?:^|[^\w.])command\(/.test(body)

  it('Storage has ten payload invokes and one local listener facade with internal ID invokes', () => {
    expect(surface.has('storage')).toBe(false)
    const storage = [...surface].filter(([name]) => name.startsWith('storage.'))
    expect(storage.map(([name]) => name).sort()).toEqual([
      'storage.checkOwnFolders',
      'storage.children',
      'storage.clearCache',
      'storage.freeSpace',
      'storage.measure',
      'storage.nearlyFull',
      'storage.ownFolders',
      'storage.pruneBackups',
      'storage.reveal',
      'storage.trashOwnFolders',
      'storage.watchCacheClear',
    ])
    const actions = storage.filter(([name]) => name !== 'storage.watchCacheClear')
    expect(actions).toHaveLength(10)
    for (const [name, body] of actions) {
      expect(invokes(body), name).toBe(true)
      expect(NOT_THE_WIRE.has(name), name).toBe(false)
    }
    const watch = surface.get('storage.watchCacheClear')!
    expect(invokes(watch)).toBe(true)
    expect(NOT_THE_WIRE.has('storage.watchCacheClear')).toBe(false)
    expect(NOT_THE_WIRE.has('watchCacheClear')).toBe(false)
  })

  it('the real Storage factory carries plain arguments and refuses reactive locations over the wire', async () => {
    const seen: { channel: string; arguments: unknown[] }[] = []
    const bridge = storageBridge({
      on: vi.fn(),
      removeListener: vi.fn(),
      invoke: async (channel: string, ...args: unknown[]) => {
        seen.push({ channel, arguments: asTheWireWouldCarry(channel, args) })
        return { ok: true }
      },
    })
    const location = { part: 'workspace' as const, segments: ['one'] }
    await bridge.measure()
    await bridge.children(location)
    await bridge.reveal(location)
    await bridge.clearCache()
    await bridge.pruneBackups()
    await bridge.freeSpace()
    expect(seen).toEqual([
      { channel: STORAGE_CHANNELS.measure, arguments: [] },
      { channel: STORAGE_CHANNELS.children, arguments: [location] },
      { channel: STORAGE_CHANNELS.reveal, arguments: [location] },
      { channel: STORAGE_CHANNELS.clearCache, arguments: [] },
      { channel: STORAGE_CHANNELS.pruneBackups, arguments: [] },
      { channel: STORAGE_CHANNELS.freeSpace, arguments: [] },
    ])
    expect(seen[1]!.arguments[0]).not.toBe(location)
    await expect(bridge.children(reactive(location))).rejects.toThrow(
      /would not survive ipcRenderer\.invoke/,
    )
    await expect(bridge.reveal(reactive(location))).rejects.toThrow(
      /would not survive ipcRenderer\.invoke/,
    )
    expect(seen).toHaveLength(6)
  })

  function cacheBridge(readSnapshot: (id: unknown) => Promise<CacheClearState | null>) {
    const events = new EventEmitter()
    const seen: { channel: string; arguments: unknown[] }[] = []
    const on = vi.fn()
    on.mockImplementation((channel: string, listener: (...args: unknown[]) => void) => {
      events.on(channel, listener)
    })
    const removeListener = vi.fn()
    removeListener.mockImplementation((channel: string, listener: (...args: unknown[]) => void) => {
      events.removeListener(channel, listener)
    })
    const invoke = vi.fn(async (channel: string, ...args: unknown[]) => {
      seen.push({ channel, arguments: asTheWireWouldCarry(channel, args) })
      if (channel === STORAGE_CHANNELS.watchCacheClear) {
        expect(events.listenerCount(STORAGE_CHANNELS.cacheClearChanged)).toBe(1)
        return readSnapshot(args[0])
      }
    })
    const real = storageBridge({ on, removeListener, invoke })
    return { events, seen, invoke, real }
  }

  it('keeps cache callbacks local while the real factory clones only numeric subscription IDs', async () => {
    let finish!: (state: CacheClearState | null) => void
    const snapshot = new Promise<CacheClearState | null>((resolve) => {
      finish = resolve
    })
    const { events, seen, invoke, real } = cacheBridge(() => snapshot)
    const watch = vi.fn(real.watchCacheClear)
    const wired = everythingOverTheWire({ storage: { ...real, watchCacheClear: watch } })
    const onState = vi.fn()
    const onError = vi.fn()
    expect(wired.storage.watchCacheClear).toBe(watch)
    const stop = wired.storage.watchCacheClear(onState, onError)
    expect(watch).toHaveBeenCalledExactlyOnceWith(onState, onError)
    expect(typeof stop).toBe('function')
    const pending: CacheClearState = { id: 1, status: 'pending' }
    events.emit(STORAGE_CHANNELS.cacheClearChanged, {}, pending)
    expect(onState).toHaveBeenCalledExactlyOnceWith(pending)
    expect(onState.mock.calls[0]![0]).toBe(pending)
    const complete: CacheClearState = { id: 1, status: 'complete' }
    finish(complete)
    await invoke.mock.results[0]!.value
    expect(onState).toHaveBeenLastCalledWith(complete)
    stop()
    expect(events.listenerCount(STORAGE_CHANNELS.cacheClearChanged)).toBe(0)
    events.emit(STORAGE_CHANNELS.cacheClearChanged, {}, pending)
    expect(onState).toHaveBeenCalledTimes(2)
    expect(onError).not.toHaveBeenCalled()
    expect(seen).toEqual([
      { channel: STORAGE_CHANNELS.watchCacheClear, arguments: [1] },
      { channel: STORAGE_CHANNELS.unwatchCacheClear, arguments: [1] },
    ])
    const location = reactive({ part: 'workspace' as const, segments: ['one'] })
    await expect(wired.storage.children(location)).rejects.toThrow(
      /would not survive ipcRenderer\.invoke/,
    )
    await expect(wired.storage.reveal(location)).rejects.toThrow(
      /would not survive ipcRenderer\.invoke/,
    )
    expect(seen).toHaveLength(2)
  })

  it('delivers cache snapshot errors locally and suppresses a snapshot after unsubscribe', async () => {
    const failure = new Error('Snapshot could not be read')
    let finish!: (state: CacheClearState | null) => void
    const snapshot = new Promise<CacheClearState | null>((resolve) => {
      finish = resolve
    })
    const { events, seen, invoke, real } = cacheBridge(async (id) => {
      if (id === 1) throw failure
      return snapshot
    })
    const wired = everythingOverTheWire({ storage: real })
    const onState = vi.fn()
    const onError = vi.fn()
    const stopError = wired.storage.watchCacheClear(onState, onError)
    await expect(invoke.mock.results[0]!.value).rejects.toBe(failure)
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
    expect(onError.mock.calls[0]![0]).toBe(failure)
    stopError()
    const stopLate = wired.storage.watchCacheClear(onState, onError)
    stopLate()
    finish({ id: 2, status: 'complete' })
    await invoke.mock.results[2]!.value
    events.emit(STORAGE_CHANNELS.cacheClearChanged, {}, { id: 2, status: 'complete' })
    expect(onState).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(events.listenerCount(STORAGE_CHANNELS.cacheClearChanged)).toBe(0)
    expect(seen).toEqual([
      { channel: STORAGE_CHANNELS.watchCacheClear, arguments: [1] },
      { channel: STORAGE_CHANNELS.unwatchCacheClear, arguments: [1] },
      { channel: STORAGE_CHANNELS.watchCacheClear, arguments: [2] },
      { channel: STORAGE_CHANNELS.unwatchCacheClear, arguments: [2] },
    ])
  })

  it('does not pass a same-named callback through outside the exact cache subscription path', async () => {
    const other = vi.fn<(listener: () => void) => Promise<void>>()
    const wired = everythingOverTheWire({ other: { watchCacheClear: other } })
    await expect(wired.other.watchCacheClear(() => {})).rejects.toThrow(
      /would not survive ipcRenderer\.invoke/,
    )
    expect(other).not.toHaveBeenCalled()
  })

  it('the separate theme surface classifies each verb and exempts only its subscription', () => {
    const themeSource = withoutProse(source('src/preload/themes.ts'))
    const members = membersOf(themeSource.replace(/^ {4}(?=\w)/gm, '  '))
    expect([...members.keys()].sort()).toEqual([
      'delete',
      'duplicate',
      'list',
      'onChanged',
      'openFolder',
      'read',
      'set',
    ])
    const invokesTheme = (body: string): boolean => body.includes('ipc.invoke')
    expect([...members].filter(([, body]) => !invokesTheme(body)).map(([name]) => name)).toEqual([
      'onChanged',
    ])
    expect(NOT_THE_WIRE.has('onChanged')).toBe(true)
    expect(members.get('onChanged')).toContain('ipc.on(THEMES_CHANNELS.changed, forward)')
    expect(members.get('onChanged')).toContain('ipc.off(THEMES_CHANNELS.changed, forward)')
    expect(invokesTheme('ipc.invoke(THEMES_CHANNELS.read)')).toBe(true)
    expect(invokesTheme('ipc.on(THEMES_CHANNELS.changed, forward)')).toBe(false)
  })

  it('setup actions all invoke; only the passive setup subscription is exempt', () => {
    for (const name of ['state', 'install', 'signIn', 'cancel']) {
      expect(invokes(surface.get(`providerSetup.${name}`)!)).toBe(true)
      expect(NOT_THE_WIRE.has(`providerSetup.${name}`)).toBe(false)
    }
    const body = surface.get('onState')!
    expect(body).toContain('ipc.on(PROVIDER_SETUP_CHANNELS.changed, forward)')
    expect(body).toContain('ipc.off(PROVIDER_SETUP_CHANNELS.changed, forward)')
  })

  it.each(['onState', 'onReviewInvalidated', 'onReviewProgress'])(
    'the %s subscription alone is exempt; planting any invoke makes it a wire member',
    (name) => {
      const body = surface.get(name)!
      expect(NOT_THE_WIRE.has(name)).toBe(true)
      expect(invokes(body)).toBe(false)
      const planted =
        body +
        (name === 'onState'
          ? "\nipcRenderer.invoke('planted-setup-command')"
          : "\nif (false) ipcRenderer.invoke('planted-review-command')")
      expect(invokes(planted)).toBe(true)
      expect(
        [...surface]
          .filter(([key, member]) => !invokes(key === name ? planted : member))
          .map(([name]) => name)
          .sort(),
      ).not.toEqual([...NOT_THE_WIRE].sort())
      expect(NOT_THE_WIRE.has('request')).toBe(false)
    },
  )

  it('⛔ the census really read the preload — the surface is the size the app has', () => {
    // A floor, so a census that read too few members fails here; the NOT_THE_WIRE comparison is
    // the equality.
    expect(surface.size).toBeGreaterThanOrEqual(63)
    for (const named of [
      'send',
      'setSessionSetting',
      'onEvent',
      'pathForDroppedFile',
      'pasteImage',
    ]) {
      expect(surface.has(named), `${named} is not in the derived surface`).toBe(true)
    }
  })

  it('🔴 every member that invokes is carried over the wire, and every one that does not is exempt', () => {
    const shouldBeExempt = [...surface].filter(([, body]) => !invokes(body)).map(([name]) => name)
    const shouldNotBe = [...surface].filter(([, body]) => invokes(body)).map(([name]) => name)
    expect([...shouldBeExempt].sort()).toEqual([...NOT_THE_WIRE].sort())
    for (const name of shouldNotBe) {
      expect(
        NOT_THE_WIRE.has(name),
        `${name} reaches ipcRenderer.invoke and is exempt from the clone`,
      ).toBe(false)
    }
  })

  it('⚑ and the derivation can tell the two apart — the pair, one fact over', () => {
    // Both answers, so a predicate stuck on true or false fails here.
    expect(invokes("command({ kind: 'send', ...input })")).toBe(true)
    expect(invokes("ipcRenderer.invoke('app:info')")).toBe(true)
    expect(invokes('ipcRenderer.on(RUNTIME_EVENT_CHANNEL, forward)')).toBe(false)
    expect(invokes('webUtils.getPathForFile(file)')).toBe(false)
  })
})

/** §5 · the node-side double, planted and found */

describe('§5 · a bridge double refuses what the wire refuses (361 §2)', () => {
  function doubleBridge(): { wired: RuntimeBridge; seen: unknown[]; listeners: unknown[] } {
    const seen: unknown[] = []
    const listeners: unknown[] = []
    const wired = everythingOverTheWire({
      send: async (input: unknown): Promise<void> => void seen.push(input),
      onEvent: (listener: unknown): (() => void) => {
        listeners.push(listener)
        return () => {}
      },
    }) as unknown as RuntimeBridge
    return { wired, seen, listeners }
  }

  it('🔴 a send whose attachments are proxies is refused, the way 218 was refused in production', async () => {
    const { wired, seen } = doubleBridge()
    const book = reactive(new Map([['/a', { path: '/a', kind: 'file', outsideCwd: false }]]))
    await expect(
      wired.send({ sessionId: 's1', text: 'read this', attachments: [...book.values()] as never }),
    ).rejects.toThrow(/would not survive ipcRenderer\.invoke/)
    expect(seen, 'the double answered a payload the wire would never have delivered').toEqual([])
  })

  it('⚑ …and the same send one fact over, with the members copied, is delivered', async () => {
    const { wired, seen } = doubleBridge()
    const book = reactive(new Map([['/a', { path: '/a', kind: 'file', outsideCwd: false }]]))
    const attachments = [...book.values()].map(({ path, kind, outsideCwd }) => ({
      path,
      kind,
      outsideCwd,
    }))
    await wired.send({ sessionId: 's1', text: 'read this', attachments: attachments as never })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual({
      sessionId: 's1',
      text: 'read this',
      attachments: [{ path: '/a', kind: 'file', outsideCwd: false }],
    })
  })

  it('⛔ it REJECTS rather than throwing, because that is how the refusal really travels', () => {
    const { wired } = doubleBridge()
    const proxied = { sessionId: 's1', text: 'x', attachments: [reactive({ path: '/a' })] }
    // `ipcRenderer.invoke` is async, so a clone failure arrives as a rejection; a synchronous throw
    // would reach a caller that forgot to await differently.
    let threwSynchronously = false
    let promise: unknown
    try {
      promise = wired.send(proxied as never)
    } catch {
      threwSynchronously = true
    }
    expect(threwSynchronously).toBe(false)
    expect(promise).toBeInstanceOf(Promise)
    return expect(promise).rejects.toThrow(/would not survive/)
  })

  it('⛔ a subscription still takes its listener — an exemption that stopped working would be silent', () => {
    const { wired, listeners } = doubleBridge()
    const listener = (): void => {}
    wired.onEvent(listener as never)
    // ⚠️ `toBe`, not `toEqual`: what makes this exemption real is that the SAME function arrives.
    // A clone of a listener is not a listener, and structured clone refuses one outright.
    expect(listeners[0]).toBe(listener)
  })
})

const IMPORTS_THE_WIRE = /from '(?:\.\.?\/)*(?:lib\/)?the-wire'/

/**
 * Matches a call, not just the import. `throughTheWire` is `session-store-double.ts`'s wrapper
 * around `asTheWireWouldCarry`.
 */
const RUNS_THE_WIRE = /\b(?:asTheWireWouldCarry|everythingOverTheWire|throughTheWire)\s*\(/

describe('§6 · every double the renderer store runs on is a wire (361 §2)', () => {
  it('⚑ …and the two halves of that really are two halves', () => {
    const importOnly = "import { everythingOverTheWire } from './lib/the-wire'\nreturn ({})"
    expect(IMPORTS_THE_WIRE.test(importOnly)).toBe(true)
    expect(RUNS_THE_WIRE.test(importOnly)).toBe(false)
  })
})

/** §7 · the agent store over the wire */

/**
 * `createAgentStore` takes the bridge as an argument, so its call sites run in the node project
 * with the wire in between.
 */

/** A store over a bridge whose every verb crosses the wire, and the payloads that got through. */
function agentStoreOverTheWire(): {
  store: ReturnType<typeof createAgentStore>
  seen: { verb: string; input: unknown }[]
} {
  const roster = agentRosterForWire()
  const seen: { verb: string; input: unknown }[] = []
  const bridge = everythingOverTheWire({
    ...emptyStateReads(),
    agentIdentities: async (input: unknown) => {
      seen.push({ verb: 'agentIdentities', input })
      return roster
    },
    setDefaultApprovalMode: async (input: unknown) => {
      seen.push({ verb: 'setDefaultApprovalMode', input })
      return { defaultApprovalMode: 'auto' }
    },
  }) as unknown as RuntimeBridge
  return { store: createAgentStore(bridge), seen }
}

describe('§7 · the agent store crosses a wire (363)', () => {
  it('loads the roster and carries the approval default over the bridge', async () => {
    const { store, seen } = agentStoreOverTheWire()
    await store.load()
    expect(await store.setApprovalDefault('auto')).toBeNull()
    expect(seen).toEqual([
      { verb: 'agentIdentities', input: undefined },
      { verb: 'setDefaultApprovalMode', input: { mode: 'auto' } },
    ])
  })
})

/** §8 · two session-store reads over the wire */

/**
 * `readInstructionSource` sends a string and a number; `revealPath` sends a `target` object the
 * store did not build. A proxy in `target` fails silently: the store catches and answers `no-path`.
 */

/** A session store whose two reads cross the wire, and the payloads that got through. */
function sessionStoreOverTheWire(): {
  store: ReturnType<typeof createSessionStore>
  seen: { verb: string; input: unknown }[]
} {
  const seen: { verb: string; input: unknown }[] = []
  const bridge = everythingOverTheWire({
    ...emptyStateReads(),
    // The store subscribes at construction, so these two are needed; both are in NOT_THE_WIRE and
    // pass through unwrapped.
    onEvent: () => () => {},
    onLiveness: () => () => {},
    readInstructionSource: async (input: unknown) => {
      seen.push({ verb: 'readInstructionSource', input })
      return {
        ok: true,
        path: '/p/AGENTS.md',
        name: 'AGENTS.md',
        text: '# hi',
        truncated: false,
        bytes: 4,
      }
    },
    revealPath: async (input: unknown) => {
      seen.push({ verb: 'revealPath', input })
      return { ok: true, path: '/p/AGENTS.md' }
    },
  }) as unknown as RuntimeBridge
  return { store: createSessionStore(bridge), seen }
}

describe('§8 · the session store crosses a wire, and one of its two verbs can be broken (365)', () => {
  it('⚑ both payloads survive the clone, and the one with an object in it arrives as a COPY', async () => {
    const { store, seen } = sessionStoreOverTheWire()
    const target = { of: 'config-file', name: 'auth.json' } as const

    expect((await store.readInstructionSource('s1', 2)).ok).toBe(true)
    expect((await store.revealPath('s1', target)).ok).toBe(true)

    expect(seen.map(({ verb }) => verb)).toEqual(['readInstructionSource', 'revealPath'])
    expect(seen[0]?.input).toEqual({ sessionId: 's1', index: 2 })
    expect(seen[1]?.input).toEqual({ sessionId: 's1', target })
    // ⚠️ The half that says a wire ran rather than a passthrough — and it is only askable of the
    // second, because the first payload has nothing in it that a copy could differ from.
    expect((seen[1]?.input as { target: unknown }).target).not.toBe(target)
  })

  /**
   * Both fields are read off a `reactive` and still cross, because primitives clone however they
   * were read.
   */
  it('⚑ a row read straight off reactive state still crosses, because both its fields are primitives', async () => {
    const { store, seen } = sessionStoreOverTheWire()
    const box = reactive({ id: 's1', at: 2 })
    expect((await store.readInstructionSource(box.id, box.at)).ok).toBe(true)
    expect(seen[0]?.input).toEqual({ sessionId: 's1', index: 2 })
  })

  /** A component that kept the row it last revealed in reactive state and handed it back. */
  it('🔴 a target read out of reactive state is refused, and the panel is told the path is missing', async () => {
    const { store, seen } = sessionStoreOverTheWire()
    const remembered = reactive({ of: 'config-file', name: 'auth.json' })

    const said = await store.revealPath('s1', remembered as never)

    expect(seen, 'the wire delivered a payload the shipped app would have refused').toEqual([])
    // The panel gets `no-path`, which names no proxy.
    expect(said).toEqual({ ok: false, reason: 'no-path' })
  })

  /** ⚑ The pair, one fact over: the same target as the literal the template really writes. */
  it('⚑ …and the same target written as a literal is delivered', async () => {
    const { store, seen } = sessionStoreOverTheWire()
    expect(await store.revealPath('s1', { of: 'config-file', name: 'auth.json' })).toEqual({
      ok: true,
      path: '/p/AGENTS.md',
    })
    expect(seen[0]?.input).toEqual({
      sessionId: 's1',
      target: { of: 'config-file', name: 'auth.json' },
    })
  })
})

/** §9 · who builds what goes through the door */

/**
 * Each handed-over verb names its producers. Not a guard: a new producer does not redden this; it
 * makes an omission visible in a diff.
 */
describe('§9 · every handed-over verb names its producers, and they exist (473)', () => {
  const handed = Object.entries(HOW_EACH_VERB_IS_BUILT).flatMap(([kind, entry]) =>
    entry.how === 'handed-over' ? [[kind, entry] as const] : [],
  )

  it('⛔ each names its producers, with their independently pinned total', () => {
    // ⚑ Non-vacuity: an empty list would satisfy every `for` below without asserting anything.
    expect(handed.map(([kind]) => kind).sort()).toEqual([
      'cancelProviderSignIn',
      'respondPermission',
      'respondUserInput',
      'revealPath',
      'searchWork',
      'setSessionSetting',
      'skills',
    ])
    for (const [kind, entry] of handed) {
      expect(
        entry.producers.length,
        `${kind} is handed a payload nobody is named for`,
      ).toBeGreaterThan(0)
    }
    // The total is pinned separately: a missing producer is invisible to a walk over the list it is
    // missing from.
    expect(handed.reduce((so, [, entry]) => so + entry.producers.length, 0)).toBe(17)
  })
})
