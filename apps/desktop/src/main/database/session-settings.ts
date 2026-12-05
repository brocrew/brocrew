/** A person's model or effort for one conversation: a field left out is not written. */
interface APersonsChoice {
  readonly model?: string | null
  readonly effort?: string | null
  /** The connection a chosen model runs through, when the person chose one. */
  readonly connectionId?: string
  /** When the person chose it. */
  readonly at: number
}

/** A conversation's settings on its row, and the mode new ones start with, as awaited commands (card 327). */
export interface SessionSettingRows {
  /** The model and effort a person chose, with when they chose it, in one transaction. */
  keepAPersonsChoice(sessionId: string, choice: APersonsChoice): Promise<void>
  setApprovalMode(sessionId: string, mode: 'ask' | 'auto'): Promise<void>
  startPlanMode(sessionId: string, at: number): Promise<void>
  endPlanMode(sessionId: string, at: number): Promise<void>
  setDefaultApprovalMode(mode: 'ask' | 'auto'): Promise<void>
  /**
   * The model an older conversation's own transcript names, kept as what its provider reported,
   * while its row still names no model and no report. `true` when it was written.
   */
  keepAnEarlierReport(sessionId: string, model: string): Promise<boolean>
}
