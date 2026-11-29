/** A person's model or effort for one conversation: a field left out is not written. */
interface APersonsChoice {
  readonly model?: string | null
  readonly effort?: string | null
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
}
