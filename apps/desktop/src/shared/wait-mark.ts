import type { WaitOn } from './task-contracts'

/** A stored row's {@link WaitOn}, or `undefined` where the row does not say one. */
function aWaitOnOf(value: unknown): WaitOn | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const one = value as Record<string, unknown>
  const text = (key: string): string | null =>
    typeof one[key] === 'string' && one[key] !== '' ? (one[key] as string) : null
  const piece = text('piece')
  const label = text('label')
  const request = text('request')
  const job = text('job')
  const background = text('background')
  switch (one.kind) {
    case 'agent':
      if (piece !== null && label !== null) return { kind: 'agent', piece, label }
      return request === null ? undefined : { kind: 'agent', request }
    case 'person':
      return request === null ? undefined : { kind: 'person', request }
    case 'time':
      return typeof one.at === 'number' && Number.isFinite(one.at)
        ? { kind: 'time', at: one.at }
        : undefined
    case 'event':
      if (job !== null) return { kind: 'event', job }
      return background === null ? undefined : { kind: 'event', background }
    default:
      return undefined
  }
}

/**
 * The wait a status row marks, as its line carries it: none, one that names nothing, or one on a
 * target the row states in full ({@link aWaitOnOf}).
 */
export function theWaitItMarks(event: { readonly waiting?: unknown; readonly on?: unknown }): {
  readonly waiting?: true
  readonly on?: WaitOn
} {
  if (event.waiting !== true) return {}
  const on = aWaitOnOf(event.on)
  return on === undefined ? { waiting: true } : { waiting: true, on }
}
