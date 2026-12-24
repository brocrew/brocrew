import { assertAuthHealthy, logInWithCodexKey, defaultTransport } from './session-start'
import { errorMessage } from '../../wire-values'
import { sayingTheRelease, aFailedStart, planPhaseOf } from './request-params'
import {
  type AgentRuntime,
  type ModelChoice,
  type ProviderRuntimeContext,
  resolveReasoningEffort,
  ResumeError,
  type ResumeOptions,
  type SessionHandle,
  type StartOptions,
  phasesOf,
} from '../../runtime'
import type { SessionRef } from '../../session-ref'
import { AuthUnavailableError, type AuthHealth } from '../../internal/auth'
import { assertNotCancelled, cancelWith } from '../../internal/bounded'
import { startEndedBy } from '../../internal/start-ended'
import { codexNoLongerHasTheThread } from '../lost-thread'
import { beginCodexHomeBoot } from '../home-boot'
import {
  closeShortLivedServer,
  deadlineBudget,
  initializeShortLivedServer,
  leaveShortLivedServer,
  spawnShortLivedServer,
} from '../short-lived-server'
import { signInAtLaunch, type CodexFolderSignIn } from '../start'
import { ensureCodexMemoryConfig, type CodexMemoryConfigResult } from '../memory-config'
import { removeStaleCodexPermissionConfig } from '../stale-permission-config'
import type { CodexTransport, TransportFactory } from '../codex-transport'
import { MODEL_PROBE_TIMEOUT_MS, readEveryModelPage } from './model-catalogue'
import { CodexSessionHandle } from '../codex-runtime'

export type { TransportFactory }

export class CodexRuntime implements AgentRuntime {
  readonly provider = 'codex' as const
  readonly canRecreateMissingUnusedSession = true
  private readonly transportFactory: TransportFactory
  private readonly authHealth: ((providerHome: string) => AuthHealth) | undefined

  constructor(
    transportFactory: TransportFactory = defaultTransport,
    authHealth?: (providerHome: string) => AuthHealth,
    private readonly apiKey?: string,
    private readonly signIn?: CodexFolderSignIn,
  ) {
    this.transportFactory = transportFactory
    this.authHealth = authHealth
  }

  private assertAuthHealthy(providerHome: string): void {
    if (this.apiKey === undefined) assertAuthHealthy(providerHome, this.authHealth)
  }

  private createHandle(
    transport: CodexTransport,
    context: ProviderRuntimeContext,
    memoryConfig: CodexMemoryConfigResult,
    cwd: string,
    rotation: number,
    targetRef?: SessionRef,
  ): CodexSessionHandle {
    return new CodexSessionHandle(
      transport,
      cwd,
      rotation,
      context.providerHome,
      targetRef,
      context.approvalMode,
      resolveReasoningEffort(context),
      planPhaseOf(context),
      context.model,
      context.agentTools,
      context.externalMcp,
      context.workFolders,
      memoryConfig,
      context.builtInSkills,
      context.sharedSkillsRoot,
      context.beforeSkillDiscovery,
      context.managedPluginMcp,
      context.observeManagedPlugins,
      this.apiKey,
      this.signIn,
      context.tempFolder,
      context.agentFolder,
    )
  }

  /**
   * What a first start and a reopen do the same way once they hold the boot lease: the account the
   * launch signed in, and the transport. A transport that cannot be made gives the lease back.
   * Each caller awaits the lease itself, so what follows the wait runs in the same turn of the
   * event loop as it always did.
   */
  private spawnAfterLease(
    context: ProviderRuntimeContext,
    cwd: string,
    phase: ReturnType<typeof phasesOf>,
    lease: Parameters<typeof sayingTheRelease>[0],
  ) {
    const bootSettled = sayingTheRelease(lease, phase)
    phase('boot-gate-passed')
    const { launchAccount, launchCopy } = signInAtLaunch(
      this.signIn,
      this.apiKey,
      context.providerHome,
    )
    let transport: CodexTransport
    try {
      transport = this.transportFactory({
        cwd,
        providerHome: context.providerHome,
        ...(this.apiKey === undefined ? {} : { apiKeyBound: true }),
      })
    } catch (error) {
      bootSettled()
      throw error
    }
    phase('spawned')
    return { bootSettled, launchAccount, launchCopy, transport }
  }

  // Acquire the home boot lease before spawning; cancellation owns the transport until begin settles.
  async start(opts: StartOptions): Promise<SessionHandle> {
    assertNotCancelled(opts.signal, 'codex start')
    removeStaleCodexPermissionConfig(opts.providerHome)
    const memoryConfig = ensureCodexMemoryConfig(opts.providerHome)
    this.assertAuthHealthy(opts.providerHome)
    const phase = phasesOf(opts.startPhases)
    phase('boot-gate-entered')
    const { bootSettled, launchAccount, launchCopy, transport } = this.spawnAfterLease(
      opts,
      opts.cwd,
      phase,
      await beginCodexHomeBoot(opts.providerHome, { signal: opts.signal }),
    )
    const cancel = cancelWith(opts.signal, () => transport.close())
    const handle = this.createHandle(transport, opts, memoryConfig, opts.cwd, 0)
    handle.noteLaunchAccount(launchAccount, launchCopy)
    handle.noteStartPhases(phase)
    try {
      opts.onSessionCreated?.(handle)
      await handle.begin('started', opts.model, opts.systemHint, bootSettled)
      if (cancel.cancelled) throw new Error('codex start was cancelled')
    } catch (error) {
      await transport.close() // bounded process teardown, no leak, before rejecting
      throw aFailedStart(error, opts.agentTools?.server)
    } finally {
      bootSettled()
      cancel.release()
    }
    return handle
  }

  async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    assertNotCancelled(context.signal, 'codex model list')
    this.assertAuthHealthy(context.providerHome)
    const bootSettled = await beginCodexHomeBoot(context.providerHome, { signal: context.signal })
    const server = spawnShortLivedServer(
      bootSettled,
      (launch) =>
        this.transportFactory({
          ...launch,
          ...(this.apiKey === undefined ? {} : { apiKeyBound: true }),
        }),
      context.providerHome,
      context.providerHome,
      context.signal,
      true,
    )
    const { transport, cancel } = server
    let answered = false
    try {
      const bounded = deadlineBudget(MODEL_PROBE_TIMEOUT_MS)
      await initializeShortLivedServer(server, bounded)
      bootSettled() // the state runtime exists; `model/list` below is a network wait
      transport.notify('initialized', {})
      if (this.apiKey !== undefined)
        await bounded(logInWithCodexKey(transport, this.apiKey, this.signIn), 'key login')
      const choices = await readEveryModelPage(transport, bounded)
      if (cancel.cancelled) throw new Error('codex model list was cancelled')
      answered = true
      return choices
    } catch (error) {
      throw startEndedBy(error)
    } finally {
      if (answered) await closeShortLivedServer(server)
      else void leaveShortLivedServer(server)
    }
  }

  // AuthUnavailableError passes through unwrapped; noSuchSession is set only for a lost thread.
  async resume(ref: SessionRef, options: ResumeOptions): Promise<SessionHandle> {
    if (ref.provider !== 'codex') {
      throw new ResumeError(ref, `wrong provider: expected codex, got ${ref.provider}`)
    }
    let boot: ReturnType<CodexRuntime['spawnAfterLease']>
    let memoryConfig: CodexMemoryConfigResult
    const phase = phasesOf(options.startPhases)
    try {
      assertNotCancelled(options.signal, 'codex resume') // nothing spawned, nothing to unwind
      removeStaleCodexPermissionConfig(options.providerHome)
      memoryConfig = ensureCodexMemoryConfig(options.providerHome)
      this.assertAuthHealthy(options.providerHome)
      phase('boot-gate-entered')
      boot = this.spawnAfterLease(
        options,
        ref.cwd,
        phase,
        await beginCodexHomeBoot(options.providerHome, { signal: options.signal }),
      )
    } catch (error) {
      if (error instanceof ResumeError || error instanceof AuthUnavailableError) throw error
      throw new ResumeError(ref, `resume setup failed: ${errorMessage(error)}`, { cause: error })
    }
    const { bootSettled, launchAccount, launchCopy, transport } = boot
    const cancel = cancelWith(options.signal, () => transport.close()) // as in `start` above
    const handle = this.createHandle(transport, options, memoryConfig, ref.cwd, ref.rotation, ref)
    handle.noteLaunchAccount(launchAccount, launchCopy)
    handle.noteStartPhases(phase)
    try {
      options.onSessionCreated?.(handle)
      await handle.begin('resumed', options.model, options.systemHint, bootSettled)
      if (cancel.cancelled) throw new Error('codex resume was cancelled')
      // A resumed thread may already list background commands from an earlier app-server.
      handle.refreshBackgroundWork()
    } catch (error) {
      await transport.close() // bounded process teardown, no leak, before rejecting
      if (error instanceof AuthUnavailableError) throw error
      const noSuchSession = codexNoLongerHasTheThread(error, ref.sessionId, options.providerHome)
      throw new ResumeError(ref, `resume failed: ${errorMessage(error)}`, {
        cause: noSuchSession ? error : aFailedStart(error, options.agentTools?.server),
        noSuchSession,
      })
    } finally {
      bootSettled() // the backstop, as in `start`
      cancel.release()
    }
    return handle
  }
}
