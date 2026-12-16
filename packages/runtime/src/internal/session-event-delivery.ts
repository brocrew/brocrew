import type { SessionStatus } from '@brobot2/shared'
import type { RuntimeEvent } from '../events'
import type { SessionRef } from '../session-ref'
import { endsOpenSubAgents, OpenSubAgents } from './open-sub-agents'
import { isProviderWork } from './provider-work'
import type { SessionMachine } from './session-machine'
import { StallWatchdog } from './stall-watchdog'

interface SessionEventDeliveryOptions {
  machine: SessionMachine
  watchdog: StallWatchdog
  terminated: () => boolean
  emitStall: (event: RuntimeEvent) => void
  push: (event: RuntimeEvent) => void
  retireSettledRequests: () => void
  refFrom?: (event: RuntimeEvent) => SessionRef | undefined
  keepBackgroundSubAgentsOnTurnEnd?: boolean
  sealSubAgent?: (ending: RuntimeEvent) => void
}

export class SessionEventDelivery {
  private readonly openSubAgents = new OpenSubAgents()
  ref: SessionRef | null = null
  status: SessionStatus = 'idle'
  readonly reportStall: ReturnType<typeof StallWatchdog.reporterFor>

  constructor(private readonly options: SessionEventDeliveryOptions) {
    this.reportStall = StallWatchdog.reporterFor(
      options.machine,
      options.terminated,
      () => this.status,
      options.emitStall,
    )
  }

  deliver(event: RuntimeEvent): void {
    const { machine, watchdog } = this.options
    // The watchdog reads hasProviderWork before noteProviderWork sees this event.
    watchdog.progress(event, machine.hasProviderWork)
    if (isProviderWork(event)) machine.noteProviderWork(event.type)
    if (event.type === 'status') this.status = event.state
    if (event.type === 'session' && event.state !== 'ended') this.ref = event.ref
    else this.ref = this.options.refFrom?.(event) ?? this.ref

    if (endsOpenSubAgents(event)) {
      const boundary = this.options.keepBackgroundSubAgentsOnTurnEnd ? event : undefined
      for (const ending of this.openSubAgents.closeAll(boundary)) {
        this.options.sealSubAgent?.(ending)
        this.options.push(ending)
      }
    }
    this.openSubAgents.note(event)
    if (event.type === 'turn') this.options.retireSettledRequests()
    this.options.push(event)
  }
}
