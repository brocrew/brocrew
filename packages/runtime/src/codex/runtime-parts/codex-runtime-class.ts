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
import { codexNoLongerHasTheThread } from '../lost-thread'
import { beginCodexHomeBoot } from '../home-boot'
import {
  closeShortLivedServer,
  deadlineBudget,
  initializeShortLivedServer,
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
    )
  }

  /**
   * What a first start and a reopen do the same way before they take the boot lease: the home's
   * configuration and the account check. Each caller then awaits the lease itself, so what follows
   * the wait runs in the same turn of the event loop as it always did.
   */
  private prepareHome(context: ProviderRuntimeContext) {
    removeStaleCodexPermissionConfig(context.providerHome)
    const memoryConfig = ensureCodexMemoryConfig(context.providerHome)
    this.assertAuthHealthy(context.providerHome)
    const phase = phasesOf(context.startPhases)
    phase('boot-gate-entered')
    return { memoryConfig, phase }
  }

  /**
   * What they do the same way once they hold the lease: the account the launch signed in and the
   * transport. A transport that cannot be made gives the lease back.
   */
  private spawnAfterLease(
    context: ProviderRuntimeContext,
    cwd: string,
    home: ReturnType<CodexRuntime['prepareHome']>,
    lease: Parameters<typeof sayingTheRelease>[0],
  ) {
    const { memoryConfig, phase } = home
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
    return { memoryConfig, bootSettled, launchAccount, launchCopy, transport, phase }
  }

  /** The handle over a prepared transport, with a cancellation that closes the transport. */
  private openHandle(
    boot: ReturnType<CodexRuntime['spawnAfterLease']>,
    context: ProviderRuntimeContext,
    cwd: string,
    rotation: number,
    targetRef?: SessionRef,
  ) {
    const cancel = cancelWith(context.signal, () => boot.transport.close())
    const handle = this.createHandle(
      boot.transport,
      context,
      boot.memoryConfig,
      cwd,
      rotation,
      targetRef,
    )
    handle.noteLaunchAccount(boot.launchAccount, boot.launchCopy)
    handle.noteStartPhases(boot.phase)
    return { handle, cancel }
  }

  // Acquire the home boot lease before spawning; cancellation owns the transport until begin settles.
  async start(opts: StartOptions): Promise<SessionHandle> {
    assertNotCancelled(opts.signal, 'codex start')
    const home = this.prepareHome(opts)
    const boot = this.spawnAfterLease(
      opts,
      opts.cwd,
      home,
      await beginCodexHomeBoot(opts.providerHome, { signal: opts.signal }),
    )
    const { transport, bootSettled } = boot
    const { handle, cancel } = this.openHandle(boot, opts, opts.cwd, 0)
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
    )
    const { transport, cancel } = server
    try {
      const bounded = deadlineBudget(MODEL_PROBE_TIMEOUT_MS)
      await initializeShortLivedServer(server, bounded)
      bootSettled() // the state runtime exists; `model/list` below is a network wait
      transport.notify('initialized', {})
      if (this.apiKey !== undefined)
        await bounded(logInWithCodexKey(transport, this.apiKey, this.signIn), 'key login')
      const choices = await readEveryModelPage(transport, bounded)
      if (cancel.cancelled) throw new Error('codex model list was cancelled')
      return choices
    } finally {
      await closeShortLivedServer(server)
    }
  }

  // AuthUnavailableError passes through unwrapped; noSuchSession is set only for a lost thread.
  async resume(ref: SessionRef, options: ResumeOptions): Promise<SessionHandle> {
    if (ref.provider !== 'codex') {
      throw new ResumeError(ref, `wrong provider: expected codex, got ${ref.provider}`)
    }
    let boot: ReturnType<CodexRuntime['spawnAfterLease']>
    try {
      assertNotCancelled(options.signal, 'codex resume') // nothing spawned, nothing to unwind
      const home = this.prepareHome(options)
      boot = this.spawnAfterLease(
        options,
        ref.cwd,
        home,
        await beginCodexHomeBoot(options.providerHome, { signal: options.signal }),
      )
    } catch (error) {
      if (error instanceof ResumeError || error instanceof AuthUnavailableError) throw error
      throw new ResumeError(ref, `resume setup failed: ${errorMessage(error)}`, { cause: error })
    }
    const { transport, bootSettled } = boot
    const { handle, cancel } = this.openHandle(boot, options, ref.cwd, ref.rotation, ref) // as in `start` above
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
