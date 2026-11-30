import type { PluginFailureStage, PluginFailureCause } from '@brobot2/runtime/plugin-failure'
import { logWarn } from '../logging/log'

export type PluginToolFailureReason =
  | 'invalid'
  | 'unauthorized'
  | 'unavailable'
  | 'denied'
  | 'busy'
  | 'cancelled'
  | 'downstream'
  | 'proof-rejected'
  | 'cancel-failed'
  | 'execution-invalid'
  | 'execution-failed'
  | 'reply-invalid'
  | 'owner-invalidated'
  | 'host-exited'
  | 'host-exit-unproven'
  | 'recovery-broker-completed'
  | 'recovery-host-started'
  | 'recovery-host-proven'
  | 'recovery-host-unproven'
  | 'recovery-route-close-failed'
  | 'recovery-rebind-failed'
  | 'recovery-restart-failed'
  | 'recovery-restarted'
  | 'recovery-rate-limited'
  | 'transport-connect-failed'
  | 'transport-call-failed'
  | 'transport-close-failed'
  | 'tool-error'
  | 'binding-failed'
  | 'route-open-failed'
  | 'route-unavailable'
  | 'route-stale'
  | 'route-tool-unknown'
  | 'route-request-failed'
  | 'name-collision'
  | 'attachment-failed'
  | 'transport-connection-reset'
  | 'transport-connection-refused'
  | 'transport-timeout'
  | 'transport-aborted'
  | 'transport-auth-refused'
  | 'call-state'
export interface PluginToolFailureDetail {
  stage: PluginFailureStage
  cause: PluginFailureCause
  correlation: string
  /** The real messages of the errors behind it, outermost first. */
  reason?: string
}
export type PluginToolDiagnostic = ((
  reason: PluginToolFailureReason,
  detail?: PluginDiagnosticDetail,
) => void) & { pending?(stage: PluginFailureStage): void }
/** A plugin's own progress word, such as "page-ready", kept as the call's last stage; other progress text is not one. */
export function pluginActivityStage(message: unknown): string | undefined {
  return typeof message === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(message) ? message : undefined
}
export interface PluginCallDiagnostic {
  callId: string
  tool: string
  startedAt: string
  /** The last progress word the plugin sent, or "unknown". */
  lastStage: string
  state: 'completion-unknown' | 'completed' | 'host-exited'
  hostRun?: string
}
export type PluginDiagnosticDetail = PluginToolFailureDetail | PluginCallDiagnostic
/** Diagnostics are observers, never execution or ownership authority. */
export function reportPluginToolFailure(
  diagnostic: PluginToolDiagnostic | undefined,
  reason: PluginToolFailureReason,
  detail?: PluginDiagnosticDetail,
): void {
  try {
    if (detail) diagnostic?.(reason, detail)
    else diagnostic?.(reason)
  } catch {
    /* A diagnostic cannot change a call or its proof. */
  }
}
/** One line per failure, with the real error messages when they are known. */
export function recordPluginToolFailure(
  pluginId: string,
  reason: PluginToolFailureReason,
  detail?: PluginDiagnosticDetail,
): void {
  logWarn('plugin-tool', reason, {
    plugin: pluginId,
    ...(detail && 'tool' in detail
      ? {
          call: {
            callId: detail.callId,
            tool: detail.tool,
            startedAt: detail.startedAt,
            lastStage: detail.lastStage,
            state: detail.state,
            hostRun: detail.hostRun,
          },
        }
      : detail
        ? {
            stage: detail.stage,
            cause: detail.cause,
            correlation: detail.correlation,
            ...(detail.reason ? { error: detail.reason } : {}),
          }
        : {}),
  })
}
