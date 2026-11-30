import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentToolset, ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'

/** The provider double: collects every handle it issues and the toolset each launch was handed. */
export class ProviderDouble extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly handles: FakeSessionHandle[],
    private readonly handed: AgentToolset[],
    sessions: FakeProviderSessions,
  ) {
    super(provider, { sessions })
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    const handle = await super.start(options)
    this.handles.push(handle)
    if (options.agentTools) this.handed.push(options.agentTools)
    return handle
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    const handle = await super.resume(ref, options)
    this.handles.push(handle)
    if (options.agentTools) this.handed.push(options.agentTools)
    return handle
  }
}

/** One countdown the host armed: the timer it got back and the callback it armed it with. */
export interface Countdown {
  readonly timer: ReturnType<typeof setTimeout>
  readonly fn: () => void
}
