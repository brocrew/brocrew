import { randomUUID } from 'node:crypto'
import type { Provider } from '@brobot2/shared'
import type { RemoteLink } from '@brobot2/shared/remote-link'
import { AsyncQueue } from '../internal/async-queue'
import type { RuntimeEvent } from '../events'
import type { AgentToolset } from '../agent-tools'
import {
  type AgentRuntime,
  type ApprovalMode,
  type CompactResult,
  type ModelChoice,
  type ProviderRuntimeContext,
  type ResumeOptions,
  type SessionHandle,
  type StartOptions,
  type TurnProvenance,
} from '../runtime'
import type { PermissionDecision, UserInputResponse } from '../permission'
import type { SessionRef } from '../session-ref'
import type { RemoteEvent, RemoteSessionState } from './state'
import { offerTools, type AroundToolCall } from './tools'
import { localFailure, RemoteSessionDisconnected } from './errors'

/** Only launch selections and paths prepared on the server cross the link. */
function launchOptions(
  options: ProviderRuntimeContext & { cwd?: string; systemHint?: string; ultracode?: boolean },
) {
  const {
    providerHome,
    cwd,
    startedByAgent,
    approvalMode,
    reasoningEffort,
    model,
    planMode,
    planModeEnded,
    systemHint,
    ultracode,
    builtInSkills,
  } = options
  return {
    providerHome,
    cwd,
    startedByAgent,
    approvalMode,
    reasoningEffort,
    model,
    planMode,
    planModeEnded,
    systemHint,
    ultracode,
    builtInSkills,
  }
}

interface RemoteTurnStatus {
  readonly status: 'working' | 'finished' | 'gone'
  readonly answer?: Extract<RuntimeEvent, { type: 'assistant_message' }>
  readonly ending?: Extract<RuntimeEvent, { type: 'turn' }>
  readonly ref?: SessionRef | null
}

interface RemoteSessionHandle extends SessionHandle {
  readonly serverSessionKey: string
  readonly released: boolean
  /** Release this client's registrations while the transport and server session stay open. */
  dispose(): void
}

export interface RemoteRuntime extends AgentRuntime {
  start(options: StartOptions): Promise<RemoteSessionHandle>
  resume(ref: SessionRef, options: ResumeOptions): Promise<RemoteSessionHandle>
  checkStatus(key: string): Promise<RemoteTurnStatus>
  reconnect(
    key: string,
    agentTools: AgentToolset | undefined,
    cwd: string,
  ): Promise<RemoteTurnStatus & { session?: RemoteSessionHandle }>
}

class RemoteSession implements RemoteSessionHandle {
  private readonly queue = new AsyncQueue<RuntimeEvent>()
  private readonly accepted = new Map<string, () => void>()
  private state!: RemoteSessionState
  private detachedForQuit = false
  private releasedOnServer = false
  private readonly removeEvents: () => void
  private readonly removeClosed: () => void
  private removeTools: () => void = () => {}

  constructor(
    private readonly link: RemoteLink,
    private readonly key: string,
    private readonly provider: Provider,
    private readonly onTheAppsMachine: boolean,
  ) {
    this.removeEvents = link.handle(`event:${key}`, (raw) => {
      const message = raw as RemoteEvent
      this.state = message.state
      if (message.accepted) {
        const accepted = this.accepted.get(message.accepted)
        this.accepted.delete(message.accepted)
        accepted?.()
      }
      if (message.event) this.queue.push(message.event)
      if (message.error) this.queue.fail(new Error(message.error))
      if (message.ended) this.queue.close()
    })
    this.removeClosed = link.onClose((error) =>
      this.queue.fail(new RemoteSessionDisconnected(error)),
    )
  }

  adopt(state: RemoteSessionState, removeTools: () => void): void {
    this.state = state
    this.removeTools = removeTools
    for (const name of [
      'stopBackgroundWork',
      'childState',
      'childInput',
      'carryOn',
      'providerCommands',
      'commandOutput',
      'toolAnswer',
    ] as const) {
      if (state.methods.includes(name))
        Object.assign(this, { [name]: (...args: unknown[]) => this.call(name, args) })
    }
    if (state.methods.includes('awaitProcessExit')) {
      const exited = this.call<void>('awaitProcessExit')
      // A host may ask after close, when the server has released its session entry.
      Object.assign(this, {
        awaitProcessExit: () => (this.detachedForQuit ? undefined : exited),
      })
      void exited.catch(() => {})
    }
  }

  adoptReleased(state: RemoteSessionState): void {
    this.releasedOnServer = true
    this.state = state
    this.dispose()
  }

  get released(): boolean {
    return this.releasedOnServer
  }

  get serverSessionKey(): string {
    return this.key
  }

  get ref() {
    return this.state.ref
  }
  get launchedAs() {
    return this.state.launchedAs
  }
  get agentInfo() {
    return this.state.agentInfo
  }
  get instructionSources() {
    return this.state.instructionSources
  }
  get launchSettings() {
    return this.state.launchSettings
  }
  get approval() {
    return this.state.approval
  }
  get blanketGrants() {
    return this.state.blanketGrants
  }
  get settings() {
    return this.state.settings
  }
  get workFolders() {
    return this.state.workFolders
  }
  get planNeedsGoAhead() {
    return this.state.planNeedsGoAhead
  }
  isRetiring() {
    return this.state.retiring
  }
  signInTag() {
    return this.state.signInTag ?? null
  }
  account() {
    return this.state.account
  }
  status() {
    return this.state.status
  }
  events() {
    return this.queue
  }

  private async call<T>(method: string, args: unknown[] = []): Promise<T> {
    try {
      const reply = await this.link.ask<{ value: T; state: RemoteSessionState }>('turn.call', {
        key: this.key,
        method,
        args,
      })
      this.state = reply.state
      return reply.value
    } catch (error) {
      if (method === 'send' && this.link.lost(error))
        throw new RemoteSessionDisconnected(error as Error)
      throw localFailure(error, this.provider)
    }
  }

  async send(text: string, origin?: TurnProvenance, onInputAccepted?: () => void): Promise<void> {
    const accepted = randomUUID()
    if (onInputAccepted) this.accepted.set(accepted, onInputAccepted)
    try {
      await this.call('send', [text, origin, accepted])
    } catch (error) {
      this.accepted.delete(accepted)
      throw error
    }
  }
  compact(instructions?: string) {
    return this.call<CompactResult>('compact', [instructions])
  }
  respondPermission(id: string, decision: PermissionDecision) {
    return this.call<void>('respondPermission', [id, decision])
  }
  respondUserInput(id: string, response: UserInputResponse) {
    return this.call<void>('respondUserInput', [id, response])
  }
  setApprovalMode(mode: ApprovalMode) {
    return this.call<void>('setApprovalMode', [mode])
  }
  setModel(model: string | undefined) {
    return this.call<void>('setModel', [model])
  }
  setReasoningEffort(effort: string | undefined) {
    return this.call<void>('setReasoningEffort', [effort])
  }
  setPlanMode(on: boolean) {
    return this.call<void>('setPlanMode', [on])
  }
  setWorkFolders(): void {
    // Host work-folder grants name folders on the client machine.
  }

  interrupt() {
    return this.call<void>('interrupt')
  }
  endEverythingTheTurnStarted() {
    if (this.state.methods.includes('endEverythingTheTurnStarted')) {
      void this.call('endEverythingTheTurnStarted').catch((error) => this.queue.fail(error))
    }
  }
  waitForAPerson(): () => void {
    const wait = randomUUID()
    void this.link
      .ask('turn.wait', { key: this.key, wait, waiting: true })
      .catch((error) => this.queue.fail(error))
    let released = false
    return () => {
      if (released) return
      released = true
      void this.link
        .ask('turn.wait', { key: this.key, wait, waiting: false })
        .catch((error) => this.queue.fail(error))
    }
  }
  async close(reason?: 'app-quit'): Promise<void> {
    if (this.released) return
    if (reason === 'app-quit' && !this.onTheAppsMachine) {
      this.detachedForQuit = true
      this.dispose()
      this.link.close()
      return
    }
    try {
      await this.call('close', [reason])
    } finally {
      this.dispose()
    }
  }
  dispose(): void {
    this.removeEvents()
    this.removeTools()
    this.removeClosed()
    this.accepted.clear()
    this.queue.close()
  }
}

export function createRemoteRuntime(
  provider: Provider,
  link: RemoteLink,
  callbacks: {
    onStarted?(facts: unknown): void
    /** How a BroCrew tool call from the server runs, given the folder the conversation is in. */
    toolCalls?(cwd: string): AroundToolCall
    /**
     * The host runs on the app's machine: the app's quit closes its conversations.
     * Absent: a server's host, where they keep running.
     */
    onTheAppsMachine?: boolean
  } = {},
): RemoteRuntime {
  const launch = async (options: StartOptions | ResumeOptions, ref?: SessionRef) => {
    options.signal?.throwIfAborted()
    const key = randomUUID()
    const session = new RemoteSession(link, key, provider, callbacks.onTheAppsMachine === true)
    const cwd = ref?.cwd ?? ('cwd' in options ? options.cwd : undefined)
    const tools = offerTools(
      link,
      key,
      options.agentTools,
      cwd === undefined ? undefined : callbacks.toolCalls?.(cwd),
    )
    const cancel = () => {
      void link.ask('turn.cancel', { key }).catch(() => {})
    }
    options.signal?.addEventListener('abort', cancel, { once: true })
    try {
      const { state, facts } = await link.ask<{ state: RemoteSessionState; facts?: unknown }>(
        ref ? 'turn.resume' : 'turn.start',
        {
          key,
          provider,
          options: launchOptions(options),
          ref,
          tools: tools.offered,
        },
      )
      session.adopt(state, tools.dispose)
      callbacks.onStarted?.(facts)
      options.onSessionCreated?.(session)
      return session
    } catch (error) {
      tools.dispose()
      session.dispose()
      throw localFailure(error, provider)
    } finally {
      options.signal?.removeEventListener('abort', cancel)
    }
  }
  const reconnect: RemoteRuntime['reconnect'] = async (key, agentTools, cwd) => {
    const tools = offerTools(link, key, agentTools, callbacks.toolCalls?.(cwd))
    const session = new RemoteSession(link, key, provider, callbacks.onTheAppsMachine === true)
    let attached = false
    try {
      const { state, released, ...status } = await link.ask<
        RemoteTurnStatus & { state?: RemoteSessionState; released?: RemoteSessionState }
      >('turn.reconnect', { key })
      if (released !== undefined) {
        session.adoptReleased(released)
        return { ...status, session }
      }
      if (state === undefined) return status
      session.adopt(state, tools.dispose)
      attached = true
      return { ...status, session }
    } catch (error) {
      throw localFailure(error, provider)
    } finally {
      if (!attached) {
        tools.dispose()
        session.dispose()
      }
    }
  }
  return {
    provider,
    start: (options) => launch(options),
    resume: (ref, options) => launch(options, ref),
    listModels: () => link.ask<ModelChoice[]>('models', { provider }),
    checkStatus: (key) => link.ask<RemoteTurnStatus>('turn.status', { key }),
    reconnect,
  }
}
