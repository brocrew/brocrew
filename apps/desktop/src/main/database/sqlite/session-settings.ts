import type { SessionStore } from '../../db/session-store'
import type { SessionSettingRows } from '../session-settings'

/**
 * A conversation's settings over today's synchronous store. The writes a running conversation's
 * doors made inside a record transaction keep one; the default mode never had one.
 */
export function asyncSessionSettingRows(
  store: () => Pick<
    SessionStore,
    | 'atomically'
    | 'aPersonSetItsModelOrEffort'
    | 'endPlanMode'
    | 'setApprovalMode'
    | 'setDefaultApprovalMode'
    | 'setModel'
    | 'setReasoningEffort'
    | 'setReportedModel'
    | 'startPlanMode'
    | 'whatItRunsOn'
  >,
): SessionSettingRows {
  return {
    async keepAPersonsChoice(sessionId, { model, effort, connectionId, at }) {
      const rows = store()
      rows.atomically(() => {
        if (effort !== undefined) rows.setReasoningEffort(sessionId, effort)
        if (model !== undefined) rows.setModel(sessionId, model, connectionId)
        rows.aPersonSetItsModelOrEffort(sessionId, at)
      })
    },
    async setApprovalMode(sessionId, mode) {
      const rows = store()
      rows.atomically(() => rows.setApprovalMode(sessionId, mode))
    },
    async startPlanMode(sessionId, at) {
      const rows = store()
      rows.atomically(() => rows.startPlanMode(sessionId, at))
    },
    async endPlanMode(sessionId, at) {
      const rows = store()
      rows.atomically(() => rows.endPlanMode(sessionId, at))
    },
    async setDefaultApprovalMode(mode) {
      store().setDefaultApprovalMode(mode)
    },
    async keepAnEarlierReport(sessionId, model) {
      const rows = store()
      const runsOn = rows.whatItRunsOn(sessionId)
      if (runsOn === null || runsOn.reportedModel !== null || runsOn.model !== null) return false
      rows.setReportedModel(sessionId, model, runsOn.reportedEffort)
      return true
    },
  }
}
