import { PassThrough } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { ClaudeUnavailableError } from '../src/claude/claude-binary'
import { NoCodexSignInOnThisComputerError } from '../src/codex/auth'
import { CodexUnavailableError } from '../src/codex/codex-unavailable'
import { failureTypesOnThisMachine } from '../src/host'
import { AsyncQueue } from '../src/internal/async-queue'
import { AuthUnavailableError } from '../src/internal/auth'
import type { RuntimeEvent } from '../src/events'
import type { ManagedPluginMcpServer } from '../src/managed-plugin-mcp'
import { observeManagedPlugins } from '../src/managed-plugin-observation'
import {
  folderAPersonMustFixOf,
  phasesOf,
  ResumeError,
  spawnNoWaitClearsOf,
  StartFailed,
  StartRefused,
  transientSetupFailureOf,
  type AgentRuntime,
  type ApprovalMode,
  type ProviderRuntimeContext,
  type ResumeOptions,
  type SessionHandle,
  type StartOptions,
} from '../src/runtime'
import type { SessionRef } from '../src/session-ref'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'

/**
 * A host on the app's machine answers through the link exactly as its runtime answers when called
 * directly: every member and event of a handle, the launch's callbacks, cancels and failures.
 */

const links: RemoteLink[] = []
afterEach(() => {
  for (const link of links.splice(0)) link.close()
})

const REF: SessionRef = { provider: 'codex', sessionId: 'thread-1', cwd: '/work', rotation: 0 }
const MISSING: SessionRef = { ...REF, sessionId: 'thread-gone' }
const PLUGIN: ManagedPluginMcpServer = {
  name: 'chrome',
  url: 'http://127.0.0.1:4100/mcp',
  capability: 'browse',
}

/** Trailing absent arguments and absent values read the same either way. */
function plain(value: unknown): unknown {
  return value === undefined ? null : JSON.parse(JSON.stringify(value))
}
function argsOf(args: unknown[]): unknown {
  const kept = [...args]
  while (kept.length > 0 && kept.at(-1) === undefined) kept.pop()
  return plain(kept)
}

/** What reached the stand-in: launch values, model-list contexts and handle calls, in order. */
type Heard = unknown[]

class StandInHandle implements SessionHandle {
  private readonly queue = new AsyncQueue<RuntimeEvent>()
  private requested: readonly string[] = []
  private mode: ApprovalMode = 'ask'
  constructor(
    private readonly heard: Heard,
    readonly ref: SessionRef | null,
  ) {}
  private note(name: string, ...args: unknown[]): void {
    this.heard.push(['call', name, argsOf(args)])
  }
  readonly launchedAs = 'thread-1'
  readonly agentInfo = { model: 'stand-in-model', reasoningEffort: 'high' }
  readonly providerPid = 4242
  readonly instructionSources = ['/work/AGENTS.md']
  readonly launchSettings = [{ name: 'sandbox', value: 'workspace-write' }] as never
  readonly signInSuperseded = false
  readonly blanketGrants = ['Read']
  readonly planNeedsGoAhead = false
  get approval() {
    return { effective: this.mode, requested: this.mode }
  }
  get settings() {
    return {
      model: { effective: 'stand-in-model', requested: 'stand-in-model' },
      reasoningEffort: { effective: 'high', requested: 'high' },
      planMode: { effective: false, requested: false },
    } as never
  }
  get workFolders() {
    return { effective: [] as readonly string[], requested: this.requested }
  }
  isRetiring = () => false
  signInTag = () => 'work'
  account = () => ({ email: 'someone@example.invalid' }) as never
  signInCopyAtLaunch = () => ({ dev: '1', ino: '9007199254740993', size: '120', mtimeNs: '7' })
  checkSignIn = async () => {
    this.note('checkSignIn')
    return true
  }
  refreshManagedPlugins = async (
    servers: readonly ManagedPluginMcpServer[],
    reconnect?: readonly string[],
  ) => this.note('refreshManagedPlugins', servers, reconnect)
  awaitManagedPlugins = (servers: readonly ManagedPluginMcpServer[]) =>
    this.note('awaitManagedPlugins', servers)
  managedPluginHealth = async (servers: readonly ManagedPluginMcpServer[]) => {
    this.note('managedPluginHealth', servers)
    return ['chrome']
  }
  awaitProcessExit = () => Promise.resolve()
  carryOn = async () => this.note('carryOn')
  providerCommands = async () => {
    this.note('providerCommands')
    return { commands: [{ name: 'review', description: 'Review the change.' }] } as never
  }
  stopBackgroundWork = async (id: string) => {
    this.note('stopBackgroundWork', id)
    return true
  }
  childState = async (id: string) => {
    this.note('childState', id)
    return { state: 'idle' } as never
  }
  childInput = async (id: string, text: string) => {
    this.note('childInput', id, text)
    return { outcome: 'sent' } as never
  }
  commandOutput = async (id: string) => {
    this.note('commandOutput', id)
    return { text: 'tail', complete: true } as never
  }
  toolAnswer = async (id: string) => {
    this.note('toolAnswer', id)
    return null
  }
  endEverythingTheTurnStarted = () => this.note('endEverythingTheTurnStarted')
  async send(text: string, origin?: unknown, onInputAccepted?: () => void): Promise<void> {
    this.note('send', text, origin)
    onInputAccepted?.()
    this.queue.push({ type: 'assistant_message', text: `heard ${text}` } as unknown as RuntimeEvent)
    this.queue.push({ type: 'turn', outcome: 'completed' } as unknown as RuntimeEvent)
  }
  async compact(instructions?: string) {
    this.note('compact', instructions)
    return { compacted: true as const, note: 'kept the plan' }
  }
  events() {
    return this.queue
  }
  async respondPermission(id: string, decision: unknown) {
    this.note('respondPermission', id, decision)
  }
  async respondUserInput(id: string, response: unknown) {
    this.note('respondUserInput', id, response)
  }
  async setApprovalMode(mode: ApprovalMode) {
    this.note('setApprovalMode', mode)
    this.mode = mode
  }
  async setModel(model: string | undefined) {
    this.note('setModel', model)
  }
  async setReasoningEffort(effort: string | undefined) {
    this.note('setReasoningEffort', effort)
  }
  async setPlanMode(on: boolean) {
    this.note('setPlanMode', on)
  }
  setWorkFolders(folders: readonly string[]): void {
    this.note('setWorkFolders', folders)
    this.requested = folders
  }
  async interrupt() {
    this.note('interrupt')
  }
  status() {
    return 'idle' as const
  }
  waitForAPerson() {
    this.note('waitForAPerson')
    return () => this.note('released')
  }
  async close(reason?: 'app-quit') {
    this.note('close', reason)
    this.queue.close()
  }
}

/** Never resolves until its launch's signal ends it, as a provider still starting does. */
function heldUntilCancelled(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('the launch was cancelled')), {
      once: true,
    })
  })
}

class StandIn implements AgentRuntime {
  readonly provider = 'codex' as const
  readonly canRecreateMissingUnusedSession = true
  readonly heard: Heard = []
  held = false
  failWith: unknown
  /** Fails its launch after handing its handle over early. */
  failOnceCreated: unknown
  /** Hands its handle over early, as Codex does; Claude's runtime never does. */
  handsOverEarly = true
  /** The latest launch's options, so a test can call its callbacks once it has started. */
  launched: StartOptions | ResumeOptions | undefined
  reached!: () => void
  private launchValues(options: ProviderRuntimeContext): unknown {
    return plain(
      Object.fromEntries(
        Object.entries(options).filter(
          ([, value]) => typeof value !== 'function' && !(value instanceof AbortSignal),
        ),
      ),
    )
  }
  async start(options: StartOptions) {
    return this.launch(options, null)
  }
  async resume(ref: SessionRef, options: ResumeOptions) {
    if (ref.sessionId === MISSING.sessionId)
      throw new ResumeError(ref, 'no such thread', { noSuchSession: true })
    return this.launch(options, ref)
  }
  async listModels(context: ProviderRuntimeContext) {
    this.heard.push(['models', this.launchValues(context)])
    if (this.held) {
      this.reached()
      await heldUntilCancelled(context.signal)
    }
    return [{ id: 'stand-in-model', label: 'Stand-in', isDefault: true as const }]
  }
  private async launch(options: StartOptions | ResumeOptions, ref: SessionRef | null) {
    this.heard.push(['launch', this.launchValues(options)])
    this.launched = options
    // Reported through the helpers both providers use.
    const phase = phasesOf(options.startPhases)
    phase('spawned')
    phase('thread-answered', { bytes: 42 })
    await options.beforeSkillDiscovery?.()
    observeManagedPlugins(options.observeManagedPlugins, {
      server: 'chrome',
      outcome: 'discovered',
      tools: ['open'],
    })
    if (this.failWith !== undefined) throw this.failWith
    const handle = new StandInHandle(this.heard, ref)
    if (this.handsOverEarly) options.onSessionCreated?.(handle)
    if (this.failOnceCreated !== undefined) throw this.failOnceCreated
    if (this.held) {
      this.reached()
      await heldUntilCancelled(options.signal)
    }
    return handle
  }
}

/**
 * The same stand-in behind a host reached through a linked pair: by default a host on the app's
 * machine, or a server's host.
 */
function throughTheLink(standIn: StandIn, onTheAppsMachine = true): AgentRuntime {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const host = new RemoteLink(toHost, toApp)
  links.push(app, host)
  turnOperations({ runtimeFor: () => standIn, onTheAppsMachine }).bind(host)
  return createRemoteRuntime('codex', app, {
    onTheAppsMachine,
    failureTypes: failureTypesOnThisMachine,
  })
}

/** The calls that reached a stand-in's handles. */
const callsHeard = (standIn: StandIn) =>
  standIn.heard.filter((one) => (one as unknown[])[0] === 'call')

const OPTIONAL = [
  'isRetiring',
  'refreshManagedPlugins',
  'awaitManagedPlugins',
  'managedPluginHealth',
  'awaitProcessExit',
  'checkSignIn',
  'signInCopyAtLaunch',
  'signInTag',
  'account',
  'carryOn',
  'providerCommands',
  'endEverythingTheTurnStarted',
  'stopBackgroundWork',
  'childState',
  'childInput',
  'commandOutput',
  'toolAnswer',
] as const

function launchOptions(seen: unknown[]): StartOptions {
  return {
    cwd: '/work',
    providerHome: '/homes/codex',
    model: 'stand-in-model',
    reasoningEffort: 'high',
    approvalMode: 'ask',
    startedByAgent: true,
    systemHint: 'Be brief.',
    builtInSkills: {
      root: '/skills',
      skills: [{ name: 'tidy', description: 'Tidy.', path: '/skills/tidy' }],
    },
    sharedSkillsRoot: '/shared-skills',
    externalMcp: { servers: [{ name: 'hub', url: 'http://127.0.0.1:3066/mcp' }] } as never,
    managedPluginMcp: [PLUGIN],
    workFolders: ['/elsewhere'],
    startPhases: (...args) => seen.push(['phase', argsOf(args)]),
    beforeSkillDiscovery: async () => {
      seen.push(['before skills'])
    },
    observeManagedPlugins: (event) => seen.push(['plugin seen', plain(event)]),
    onSessionCreated: () => seen.push(['created']),
  }
}

/** Everything the app can observe of one runtime, in the order it observed it. */
async function everythingObserved(runtime: AgentRuntime, standIn: StandIn): Promise<unknown[]> {
  const seen: unknown[] = []
  const handle = await runtime.start(launchOptions(seen))
  seen.push(['started'], ['recreates', runtime.canRecreateMissingUnusedSession])
  seen.push([
    'present',
    OPTIONAL.filter(
      (name) => typeof (handle as unknown as Record<string, unknown>)[name] === 'function',
    ),
  ])
  const read = () =>
    plain({
      ref: handle.ref,
      launchedAs: handle.launchedAs,
      agentInfo: handle.agentInfo,
      providerPid: handle.providerPid,
      instructionSources: handle.instructionSources,
      launchSettings: handle.launchSettings,
      signInSuperseded: handle.signInSuperseded,
      approval: handle.approval,
      blanketGrants: handle.blanketGrants,
      settings: handle.settings,
      workFolders: handle.workFolders,
      planNeedsGoAhead: handle.planNeedsGoAhead,
      status: handle.status(),
      retiring: handle.isRetiring?.(),
      signInTag: handle.signInTag?.(),
      account: handle.account?.(),
      copy: handle.signInCopyAtLaunch?.(),
    })
  seen.push(['read', read()])
  handle.setWorkFolders(['/elsewhere', '/more'])
  seen.push(['requested at once', plain(handle.workFolders.requested)])
  seen.push(['signed in', await handle.checkSignIn?.()])
  handle.awaitManagedPlugins?.([PLUGIN])
  await handle.refreshManagedPlugins?.([PLUGIN], ['chrome'])
  seen.push(['health', plain(await handle.managedPluginHealth?.([PLUGIN]))])
  seen.push(['compact', plain(await handle.compact('keep the plan'))])
  await handle.setApprovalMode('auto')
  await handle.setModel(undefined)
  await handle.setReasoningEffort('low')
  await handle.setPlanMode(true)
  await handle.respondPermission('p1', { outcome: 'allow' } as never)
  await handle.respondUserInput('q1', { answers: {} } as never)
  seen.push(['stopped', await handle.stopBackgroundWork?.('bg1')])
  seen.push(['child', plain(await handle.childState?.('c1'))])
  seen.push(['child input', plain(await handle.childInput?.('c1', 'go on'))])
  seen.push(['output', plain(await handle.commandOutput?.('t1'))])
  seen.push(['answer', plain(await handle.toolAnswer?.('t1'))])
  seen.push(['commands', plain(await handle.providerCommands?.())])
  await handle.carryOn?.()
  let accepted = false
  await handle.send('hello', { kind: 'person' }, () => {
    accepted = true
  })
  const events = handle.events()[Symbol.asyncIterator]()
  seen.push(
    ['event', plain((await events.next()).value)],
    ['event', plain((await events.next()).value)],
  )
  seen.push(['accepted', accepted])
  await handle.interrupt()
  handle.waitForAPerson()()
  seen.push(['read again', read()])
  await handle.close()
  seen.push(['heard', standIn.heard])
  return seen
}

/** A launch cancelled while its provider is still starting, then its early handle closed by the app. */
async function aCancelledLaunch(runtime: AgentRuntime, standIn: StandIn, resume: boolean) {
  const seen: unknown[] = []
  standIn.held = true
  const reached = new Promise<void>((resolve) => {
    standIn.reached = resolve
  })
  const cancel = new AbortController()
  let early: SessionHandle | undefined
  const options = {
    ...launchOptions(seen),
    signal: cancel.signal,
    onSessionCreated: (one: SessionHandle) => {
      early = one
      seen.push(['created'])
    },
  }
  const launching = resume ? runtime.resume(REF, options) : runtime.start(options)
  await reached
  cancel.abort()
  seen.push([
    'ended',
    await launching.then(
      () => 'started',
      (error: Error) => error.message,
    ),
  ])
  await early?.close()
  seen.push(['heard', callsHeard(standIn)])
  return seen
}

/** A model list asked with its context, then one cancelled while it is being read. */
async function modelLists(runtime: AgentRuntime, standIn: StandIn) {
  const seen: unknown[] = []
  seen.push([
    'models',
    plain(await runtime.listModels({ providerHome: '/homes/codex', model: 'x' })),
  ])
  standIn.held = true
  const reached = new Promise<void>((resolve) => {
    standIn.reached = resolve
  })
  const cancel = new AbortController()
  const listing = runtime.listModels({ providerHome: '/homes/codex', signal: cancel.signal })
  await reached
  cancel.abort()
  seen.push([
    'ended',
    await listing.then(
      () => 'listed',
      (error: Error) => error.message,
    ),
  ])
  seen.push(['heard', standIn.heard])
  return seen
}

/** What the app's failure readers make of a refusal and a failed start. */
async function failures(runtime: AgentRuntime, standIn: StandIn) {
  const seen: unknown[] = []
  const resumed = await runtime
    .resume(MISSING, { providerHome: '/homes/codex' })
    .catch((error: unknown) => error)
  seen.push([
    'refused',
    resumed instanceof ResumeError && {
      message: resumed.message,
      noSuchSession: resumed.noSuchSession,
      ref: resumed.ref,
    },
    runtime.canRecreateMissingUnusedSession,
  ])
  const errno = Object.assign(new Error('EACCES: permission denied, mkdir'), {
    code: 'EACCES',
    syscall: 'mkdir',
    path: '/homes/codex/sessions',
  })
  standIn.failWith = new StartFailed('Codex could not start', { cause: errno })
  const failed = await runtime
    .start({ cwd: '/work', providerHome: '/homes/codex' })
    .catch((error: unknown) => error)
  seen.push([
    'failed',
    failed instanceof StartFailed,
    (failed as Error).message,
    folderAPersonMustFixOf(failed),
    transientSetupFailureOf(failed),
    spawnNoWaitClearsOf(failed),
  ])
  standIn.failWith = new StartRefused('codex', 'thread/resume', 'first line\nprovider detail', {
    cause: undefined,
    requiredToolsTimedOut: true,
  })
  const refused = await runtime
    .start({ cwd: '/work', providerHome: '/homes/codex' })
    .catch((error: unknown) => error)
  seen.push([
    'refused to start',
    refused instanceof StartRefused && {
      message: refused.message,
      said: refused.said,
      requiredToolsTimedOut: refused.requiredToolsTimedOut,
    },
  ])
  return seen
}

/**
 * A launch whose `onSessionCreated` throws fails with what it threw and hands the app no handle,
 * whether its provider then answers, is still starting, or fails.
 */
async function anEarlyHandleRefused(
  runtime: AgentRuntime,
  standIn: StandIn,
  then: 'answers' | 'is still starting' | 'fails',
) {
  standIn.held = then === 'is still starting'
  standIn.reached = () => {}
  if (then === 'fails') standIn.failOnceCreated = new Error('the provider stopped')
  const seen: unknown[] = []
  const thrown = new Error('cannot track this launch')
  const launched = await runtime
    .start({
      ...launchOptions(seen),
      onSessionCreated: () => {
        seen.push(['onSessionCreated'])
        throw thrown
      },
    })
    .then(
      () => 'started',
      (error: unknown) => (error === thrown ? 'what it threw' : String(error)),
    )
  seen.push(['ended', launched])
  return seen
}

/**
 * A phase report or a plugin sighting whose callback throws ends nothing, during the launch or
 * after it: the providers report them through helpers that swallow the error, and later reports
 * still reach the app.
 */
async function aReportThrows(
  runtime: AgentRuntime,
  standIn: StandIn,
  which: 'startPhases' | 'observeManagedPlugins',
) {
  const seen: unknown[] = []
  const handle = await runtime.start({
    ...launchOptions(seen),
    [which]: (...args: unknown[]) => {
      seen.push([which, argsOf(args)])
      throw new Error('cannot record this')
    },
  } as StartOptions)
  seen.push(['started'])
  const later = standIn.launched!
  if (which === 'startPhases') {
    phasesOf(later.startPhases)('validated')
    phasesOf(later.startPhases)('thread-answered', { bytes: 7 })
  } else {
    for (const tools of [['open'], ['open', 'read']])
      observeManagedPlugins(later.observeManagedPlugins, {
        server: 'chrome',
        outcome: 'discovered',
        tools,
      })
  }
  // The host's reports reach the app before its answer to a later call.
  await handle.checkSignIn?.()
  await handle.close()
  return seen
}

/** A provider that never hands its handle over early, as Claude's runtime does not. */
async function noEarlyHandle(runtime: AgentRuntime, standIn: StandIn) {
  standIn.handsOverEarly = false
  const seen: unknown[] = []
  const handle = await runtime.start(launchOptions(seen))
  seen.push(['started'])
  await handle.close()
  return seen
}

it('answers every member and event of a handle the same, called directly or through the link', async () => {
  const direct = new StandIn()
  const hosted = new StandIn()
  expect(await everythingObserved(throughTheLink(hosted), hosted)).toEqual(
    await everythingObserved(direct, direct),
  )
})

it.each([false, true])(
  'cancels a launch still starting the same way (resume: %s)',
  async (resume) => {
    const direct = new StandIn()
    const hosted = new StandIn()
    expect(await aCancelledLaunch(throughTheLink(hosted), hosted, resume)).toEqual(
      await aCancelledLaunch(direct, direct, resume),
    )
  },
)

it('lists models with their context and cancels a list the same way', async () => {
  const direct = new StandIn()
  const hosted = new StandIn()
  expect(await modelLists(throughTheLink(hosted), hosted)).toEqual(await modelLists(direct, direct))
})

it.each(['answers', 'is still starting', 'fails'] as const)(
  'fails a launch whose onSessionCreated throws the same way when its provider then %s',
  async (then) => {
    const direct = new StandIn()
    const hosted = new StandIn()
    expect(await anEarlyHandleRefused(throughTheLink(hosted), hosted, then)).toEqual(
      await anEarlyHandleRefused(direct, direct, then),
    )
    // The host made its session before the callback threw, and nobody here took it.
    expect(callsHeard(hosted)).toEqual([['call', 'close', []]])
  },
)

it.each(['startPhases', 'observeManagedPlugins'] as const)(
  'ends nothing when %s throws, during the launch or after it, the same way',
  async (which) => {
    const direct = new StandIn()
    const hosted = new StandIn()
    expect(await aReportThrows(throughTheLink(hosted), hosted, which)).toEqual(
      await aReportThrows(direct, direct, which),
    )
  },
)

it('hands no handle over early when its provider hands none', async () => {
  const direct = new StandIn()
  const hosted = new StandIn()
  expect(await noEarlyHandle(throughTheLink(hosted), hosted)).toEqual(
    await noEarlyHandle(direct, direct),
  )
})

/** The launch failures the app tells apart by type: a missing program, a missing sign-in to copy. */
const MACHINE_FAILURES = [
  () =>
    new ClaudeUnavailableError('Claude Code isn’t installed on this Mac.', {
      cause: new Error('spawn claude ENOENT'),
    }),
  () => new CodexUnavailableError('Codex isn’t available in this build.'),
  () => new NoCodexSignInOnThisComputerError('this workspace has no Codex sign-in yet'),
]

/** What the app can read of a failed launch: each type it checks, the words and the fields. */
async function aFailureReadByType(runtime: AgentRuntime, standIn: StandIn, failure: () => Error) {
  standIn.failWith = failure()
  const error = (await runtime.start({ cwd: '/work', providerHome: '/homes/codex' }).then(
    () => new Error('it started'),
    (thrown: unknown) => thrown,
  )) as Error
  return {
    types: [
      ClaudeUnavailableError,
      CodexUnavailableError,
      NoCodexSignInOnThisComputerError,
      AuthUnavailableError,
    ]
      .filter((type) => error instanceof type)
      .map((type) => type.name),
    name: error.name,
    message: error.message,
    provider: (error as { provider?: unknown }).provider,
    cause: (error.cause as Error | undefined)?.message,
  }
}

it.each(MACHINE_FAILURES.map((failure) => [failure().name, failure] as const))(
  'fails a launch with %s as the same type, words and fields',
  async (_name, failure) => {
    const direct = new StandIn()
    const hosted = new StandIn()
    expect(await aFailureReadByType(throughTheLink(hosted), hosted, failure)).toEqual(
      await aFailureReadByType(direct, direct, failure),
    )
  },
)

it("keeps a server's failure kinds as they are today", async () => {
  const onAServer = new StandIn()
  const read = await aFailureReadByType(
    throughTheLink(onAServer, false),
    onAServer,
    MACHINE_FAILURES[2]!,
  )
  expect(read.types).toEqual(['AuthUnavailableError'])
})

it('fails a launch the same way, as the app reads a failure', async () => {
  const direct = new StandIn()
  const hosted = new StandIn()
  expect(await failures(throughTheLink(hosted), hosted)).toEqual(await failures(direct, direct))
})
