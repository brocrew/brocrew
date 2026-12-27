import type { RuntimeEvent } from '@brobot2/runtime'
import type { RuntimeHostDeps } from '../host-dependencies'
import { CONTEXT_LOOKBACK_ROWS } from './conversation-inspection'

/**
 * A provider may name a model's context size only when a turn ends. A size named once holds for the
 * model's later readings on the same connection, and after a restart the conversation's own newest
 * reading still says it.
 */
export class ContextSizes {
  private readonly sizes = new Map<string, number>()

  constructor(private readonly store: () => RuntimeHostDeps['store']) {}

  sized(conversation: string, connection: string, event: RuntimeEvent): RuntimeEvent {
    if (event.type !== 'context_reading' || event.reading.model === undefined) return event
    const { reading } = event
    const key = `${connection}\n${event.reading.model}`
    const window =
      reading.kind === 'proportional'
        ? reading.window
        : (this.sizes.get(key) ?? this.recorded(conversation, event.reading.model))
    if (window === undefined) return event
    this.sizes.set(key, window)
    return reading.kind === 'proportional'
      ? event
      : {
          ...event,
          reading: { ...reading, kind: 'proportional', window, windowSource: 'reported' },
        }
  }

  private recorded(conversation: string, model: string): number | undefined {
    const store = this.store()
    const floor = Math.max(0, store.nextOrdinal(conversation) - CONTEXT_LOOKBACK_ROWS)
    const event = store.newestOfType?.(
      conversation,
      'context_reading',
      Number.MAX_SAFE_INTEGER,
      floor,
    )?.event
    return event?.type === 'context_reading' &&
      event.reading.kind === 'proportional' &&
      event.reading.model === model
      ? event.reading.window
      : undefined
  }
}
