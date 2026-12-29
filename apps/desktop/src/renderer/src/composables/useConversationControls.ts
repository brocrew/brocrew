import { computed, type ComputedRef } from 'vue'
import {
  type CreatedSession,
  type ProviderCapabilityMap,
  type SetSessionSettingInput,
} from '../../../shared/runtime-ipc'
import { LEAVE_PLAN_UNAVAILABLE } from '../lib/plan-mode'
import { askMeans, YOLO_MEANS } from '../lib/approval-mode'

/**
 * A conversation's plan and approval mode, and what is queued for its next message, as the agent
 * panel draws them: the Plan chip beside the model and effort, the approval mode beside the plate,
 * and the queued changes under the run strip.
 */
export interface ConversationControlsSources {
  readonly session: () => CreatedSession | null
  readonly capabilities: () => ProviderCapabilityMap | null
  /** Whether the conversation runs on a server rather than on this computer. */
  readonly onServer: () => boolean
  readonly saving?: () => boolean
  /** Whether this host offers approval and planning changes. */
  readonly fixed: () => boolean
  /** Drawn from its ledger: its next start leaves planning, so plan first is not offered. */
  readonly recorded: () => boolean
  /** Whether there is a plan to start work on. */
  readonly planIsHere: () => boolean
  readonly setApprovalMode: (mode: 'ask' | 'auto') => void
  readonly setSessionSetting: (body: SetSessionSettingInput['body']) => void
}

/** Said in every explanation of a change: no setting moves a turn already running. */
export const CHANGES_APPLY_NEXT = 'Changes apply from your next message.'

const PLAN_OFF_WORD = 'Plan off'
const PLANNING_WORD = 'Planning'

const NOT_A_SAFETY_GATE = 'Commands can still run.'

/** The words a fixed conversation's controls say instead of offering a change. */
export const FIXED_SAYS = "Settings can't change from this window."
const RECORDED_PLAN_SAYS = "Plan first isn't available on a recorded conversation."

interface PlanControl {
  /** What the chip shows: whether the conversation plans now, never what was asked for. */
  readonly word: string
  readonly state: 'off' | 'starting' | 'planning' | 'stopping' | 'deferred'
  /** Whether a press turns plan first on; elsewhere the chip is plain text. */
  readonly canTurnOn: boolean
  /** A change is queued for the next message, in either direction. */
  readonly pending: boolean
  readonly title: string
  /** The press's accessible name, where it is a press. */
  readonly label: string
}

export interface ApprovalControl {
  readonly saving?: boolean
  readonly mode: 'ask' | 'auto'
  readonly pending: 'ask' | 'auto' | null
  /** The mode now, as the button shows it. */
  readonly word: string
  /** Now and next, while a change is queued; `null` with nothing queued. */
  readonly pendingLine: string | null
  readonly changeable: boolean
  readonly label: string
  /** What the mode does now, and when a change applies. */
  readonly now: string
  /** The host's own line for the mode. */
  readonly note: string
  /** This provider's half of what yolo means; empty where its map has not arrived. */
  readonly reach: string
  /** What the confirm asks for: the other mode, or back to the current one while one is queued. */
  readonly next: 'ask' | 'auto'
  readonly confirmWords: string
}

interface PendingLine {
  readonly cy: string
  readonly text: string
}

export interface ConversationControls {
  readonly plan: ComputedRef<PlanControl | null>
  readonly approval: ComputedRef<ApprovalControl | null>
  /** What is queued for the next message, against what runs now; empty with nothing queued. */
  readonly pending: ComputedRef<readonly PendingLine[]>
  turnPlanOn(): void
  chooseApproval(mode: 'ask' | 'auto'): void
}

const modeWord = (mode: 'ask' | 'auto'): string => (mode === 'auto' ? 'Auto' : 'Ask')

export function useConversationControls(
  sources: ConversationControlsSources,
): ConversationControls {
  const plan = computed<PlanControl | null>(() => {
    const session = sources.session()
    if (session === null) return null
    const settings = session.settings
    const pending = settings.pendingPlanMode
    const planningTitle =
      pending === false
        ? 'Planning stops from your next message.'
        : `${LEAVE_PLAN_UNAVAILABLE} ${NOT_A_SAFETY_GATE}`
    const text = (word: string, state: PlanControl['state'], title: string): PlanControl => ({
      word,
      state,
      canTurnOn: false,
      pending: pending !== null,
      title,
      label: '',
    })

    if (sources.fixed() || sources.recorded()) {
      if (settings.planMode) return text(PLANNING_WORD, 'planning', planningTitle)
      return text(PLAN_OFF_WORD, 'off', sources.fixed() ? FIXED_SAYS : RECORDED_PLAN_SAYS)
    }
    // The plan itself holds the go-ahead below the transcript, so the chip offers no second exit.
    if (session.planNeedsGoAhead) {
      return text(
        PLANNING_WORD,
        'deferred',
        sources.planIsHere() ? 'Review the plan below to start work.' : NOT_A_SAFETY_GATE,
      )
    }
    if (settings.planMode) {
      return text(PLANNING_WORD, pending === false ? 'stopping' : 'planning', planningTitle)
    }
    if (pending === true) {
      return text(
        PLAN_OFF_WORD,
        'starting',
        `Plans first from your next message. ${NOT_A_SAFETY_GATE}`,
      )
    }
    return {
      word: PLAN_OFF_WORD,
      state: 'off',
      canTurnOn: true,
      pending: false,
      title: `Plans first. Applies from your next message. ${NOT_A_SAFETY_GATE}`,
      label: 'Plan first is off. Turn it on from your next message',
    }
  })

  const approval = computed<ApprovalControl | null>(() => {
    const session = sources.session()
    if (session === null) return null
    const mode = session.approvalMode
    const pending = session.pendingApprovalMode
    const auto = mode === 'auto'
    const word = modeWord(mode)
    // Indexed by the session's provider, never compared to one.
    const status = sources.capabilities()?.[session.provider]?.approvals
    const nowSays = auto ? YOLO_MEANS : askMeans(status, sources.onServer())
    const now = pending
      ? `${nowSays} ${modeWord(pending)} starts with your next message.`
      : `${nowSays} ${CHANGES_APPLY_NEXT}`
    const changeable = !sources.fixed()
    const next = (pending ?? mode) === 'auto' ? 'ask' : 'auto'
    const pendingLine = pending ? `${modeWord(pending)} starts with your next message.` : null
    return {
      mode,
      saving: sources.saving?.() ?? false,
      pending,
      word,
      pendingLine,
      changeable,
      label: `Approval mode: ${word}${pending ? `; ${modeWord(pending)} from your next message` : ''}`,
      now,
      note: session.approvalNote,
      reach: status?.state === 'available' ? (status.note ?? '') : '',
      next,
      confirmWords: pending
        ? auto
          ? 'Keep Auto on'
          : 'Keep asking'
        : next === 'auto'
          ? 'Turn Auto on from your next message'
          : 'Ask again from your next message',
    }
  })

  const pending = computed<readonly PendingLine[]>(() => {
    const session = sources.session()
    if (session === null) return []
    const settings = session.settings
    const lines: PendingLine[] = []
    const asked = (
      cy: string,
      noun: string,
      queued: { value: string | undefined } | null,
      runs: string | null,
    ): void => {
      if (queued === null) return
      const value = queued.value ?? 'the provider default'
      lines.push({
        cy,
        text: `${noun} ${value} is asked for${runs === null ? '' : `; ${runs} runs now`}.`,
      })
    }
    asked('card-pending-model', 'Model', settings.pendingModel, settings.model)
    asked(
      'card-pending-effort',
      'Effort',
      settings.pendingReasoningEffort,
      settings.reasoningEffort,
    )
    if (settings.pendingPlanMode === true && !settings.planMode) {
      lines.push({ cy: 'card-pending-plan', text: 'Plan first is asked for; it is off now.' })
    } else if (settings.pendingPlanMode === false && settings.planMode) {
      lines.push({
        cy: 'card-pending-plan',
        text: 'Leaving planning is asked for; it is planning now.',
      })
    }
    return lines
  })

  return {
    plan,
    approval,
    pending,
    turnPlanOn() {
      if (plan.value?.canTurnOn) sources.setSessionSetting({ kind: 'planMode', on: true })
    },
    chooseApproval(mode) {
      if (approval.value?.changeable) sources.setApprovalMode(mode)
    },
  }
}
