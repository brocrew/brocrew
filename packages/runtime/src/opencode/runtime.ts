import { assertNotCancelled, cancelWith } from '../internal/bounded'
import { startEndedBy } from '../internal/start-ended'
import {
  resolveReasoningEffort,
  type AgentRuntime,
  type ModelChoice,
  type ProviderRuntimeContext,
  type ResumeOptions,
  type SessionHandle,
  type StartOptions,
} from '../runtime'
import { ResumeError } from '../runtime'
import type { SessionRef } from '../session-ref'
import { MESSAGE_ACT_META, messageActMetadata } from '../message-act'
import { planPhaseOf } from '../next-turn'
import { prepareLaunch, spawnOpencodeAcp, type OpencodeTransportFactory } from './launch'
import { unusableModels } from './model-limits'
import { endpointModels } from './models'
import { OpencodeSessionHandle } from './session-handle'
import type { OpencodeStart } from './start'

export class OpencodeRuntime implements AgentRuntime {
  readonly provider = 'opencode' as const

  constructor(
    private readonly command: string,
    private readonly connection: OpencodeStart,
    private readonly transportFactory: OpencodeTransportFactory = spawnOpencodeAcp,
  ) {}

  start(opts: StartOptions): Promise<SessionHandle> {
    return this.launch(opts, opts.cwd, undefined, opts.onSessionCreated)
  }

  resume(ref: SessionRef, options: ResumeOptions): Promise<SessionHandle> {
    if (ref.provider !== this.provider) {
      return Promise.reject(new ResumeError(ref, `not an OpenCode session: ${ref.provider}`))
    }
    return this.launch(options, ref.cwd, ref, options.onSessionCreated)
  }

  /** The endpoint's own list; OpenCode is told the same one at each launch. */
  async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    const models = await endpointModels(this.connection, context.signal)
    const ids = models.map((model) => model.id)
    const { unusable } = await unusableModels(this.connection, ids, context.signal)
    const first = ids.find((id) => !unusable.has(id))
    return models.map(({ id, efforts, defaultEffort }) => {
      const why = unusable.get(id)
      return {
        id,
        label: id,
        ...(id === first && { isDefault: true as const }),
        ...(efforts && { efforts: efforts.map((level) => ({ id: level, label: level })) }),
        ...(defaultEffort !== undefined && { defaultEffort }),
        ...(why !== undefined && { unusable: why }),
      }
    })
  }

  private async launch(
    context: ProviderRuntimeContext & { systemHint?: string },
    cwd: string,
    target: SessionRef | undefined,
    created: ((handle: SessionHandle) => void) | undefined,
  ): Promise<SessionHandle> {
    assertNotCancelled(context.signal, 'opencode start')
    await context.beforeSkillDiscovery?.()
    let handle: OpencodeSessionHandle | undefined
    const prepared = await prepareLaunch(this.connection, context, cwd, async (call, run) => {
      const answered = await run()
      const receipt =
        call.name === 'message_agent' ? messageActMetadata(answered.structured) : undefined
      if (receipt !== undefined) {
        const messageAct = receipt[MESSAGE_ACT_META]!
        handle?.noteReceipt({ args: call.arguments, answer: answered.text, messageAct })
      }
      return answered
    })
    try {
      assertNotCancelled(context.signal, 'opencode start')
      const transport = this.transportFactory({
        program: this.command,
        key: this.connection.apiKey,
        ...prepared.launch,
      })
      context.startPhases?.('spawned')
      handle = new OpencodeSessionHandle(transport, prepared, {
        cwd,
        onAKey: this.connection.apiKey !== undefined,
        agentTools: context.agentTools,
        approvalMode: context.approvalMode,
        planPhase: planPhaseOf(context),
        model: context.model,
        effort: resolveReasoningEffort(context),
        workFolders: context.workFolders ?? [],
      })
    } catch (error) {
      await prepared.close()
      throw error
    }
    const opened = handle
    const cancel = cancelWith(context.signal, () => opened.close())
    try {
      created?.(opened)
      await opened.open(target, (phase) => context.startPhases?.(phase))
      assertNotCancelled(context.signal, 'opencode start')
      return opened
    } catch (error) {
      await opened.close()
      throw startEndedBy(error)
    } finally {
      cancel.release()
    }
  }
}

/** A runtime on one connection; `command` is the path to `opencode`. */
export function createOpencodeRuntime(command: string, start: OpencodeStart): AgentRuntime {
  return new OpencodeRuntime(command, start)
}
