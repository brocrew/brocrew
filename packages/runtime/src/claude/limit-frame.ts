import { limitWindowFromNotice } from '@brobot2/shared'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { MAX_USAGE_WINDOWS, type RuntimeEvent } from '../events'
import { isRecord, readString } from '../wire-values'

/** What one `rate_limit_event` frame says, read once for the notice, the usage and the turn's wall. */
type ClaudeLimitFrame = {
  status: string
  window: string | undefined
  resetsAt: number | undefined
  utilization: number | undefined
  creditsRequired: boolean
  readings: Extract<RuntimeEvent, { type: 'provider_usage' }>['readings']
}

function limitNumbers(info: Record<string, unknown>) {
  const { utilization, resetsAt } = info
  return {
    utilization: typeof utilization === 'number' ? utilization : undefined,
    resetsAt: typeof resetsAt === 'number' ? resetsAt * 1000 : undefined,
  }
}

/**
 * Claude's extra-usage allowance, which resets monthly. Refusing it does not stop the plan's own
 * windows, which Claude reports separately, so its refusal is no wall and no turn limit.
 */
export const EXTRA_USAGE_WINDOW = 'overage'

export function decodeClaudeLimitFrame(message: SDKMessage): ClaudeLimitFrame | null {
  if (message.type !== 'rate_limit_event') return null
  const record = (message as unknown as { rate_limit_info?: unknown }).rate_limit_info
  const info = isRecord(record) ? record : {}
  const window = typeof info['rateLimitType'] === 'string' ? info['rateLimitType'] : undefined
  const numbers = limitNumbers(info)
  const unified = info['unifiedWindows']
  const windows = Object.entries({
    ...(window === undefined ? {} : { [window]: info }),
    ...(isRecord(unified) ? unified : {}),
  }).flatMap(([name, value]) => (isRecord(value) ? [[name, value] as const] : []))
  const readings = windows.slice(0, MAX_USAGE_WINDOWS).flatMap(([name, value]) => {
    const { utilization, resetsAt } = value === info ? numbers : limitNumbers(value)
    const usedPercent =
      utilization !== undefined && utilization >= 0 ? Math.round(utilization * 1000) / 10 : null
    const reset = resetsAt !== undefined && resetsAt >= 0 ? resetsAt : null
    return usedPercent === null && reset === null
      ? []
      : [{ window: name.slice(0, 120), usedPercent, resetsAt: reset }]
  })
  return {
    status: readString(info, 'status'),
    window,
    ...numbers,
    creditsRequired: readString(info, 'errorCode') === 'credits_required',
    readings,
  }
}

export function rateLimitNotice(frame: ClaudeLimitFrame): RuntimeEvent | null {
  const { status, window, resetsAt, utilization } = frame
  if (status === 'allowed') {
    return { type: 'provider_limit_clear', window: window ?? '', source: 'rate_limit_event' }
  }
  if (status !== 'rejected' && status !== 'allowed_warning') return null
  const stopped = status === 'rejected'
  if (stopped && window === EXTRA_USAGE_WINDOW)
    return { type: 'error', message: 'claude refused extra usage', fatal: false }
  const kind = window === undefined ? '' : ` (${window})`
  const reset = resetsAt ? new Date(resetsAt) : null
  const resets = reset === null ? '' : `; resets ${reset.toISOString()}`
  const used =
    utilization !== undefined && Number.isFinite(utilization) && utilization >= 0
      ? Math.round(utilization * 100)
      : null
  const suffix = stopped
    ? `${kind} — the turn may stall until it resets${resets}`
    : `${kind}${used === null ? '' : ` — ${String(used)}% used`}${resets}`
  const phrase = stopped ? 'is rate-limited' : 'is approaching its rate limit'
  const message = `claude ${phrase}${suffix}`
  return {
    type: 'error',
    message,
    fatal: false,
    providerLimit: {
      provider: 'claude',
      window: limitWindowFromNotice(suffix),
      standing: stopped ? 'stopped' : 'about-to-stop',
      resetsAt: reset?.getTime() ?? null,
      usedPercent: stopped || !Number.isFinite(used) ? null : used,
    },
  }
}
