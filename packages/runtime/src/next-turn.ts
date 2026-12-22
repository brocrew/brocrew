/**
 * A setting the user can change mid-conversation; it takes effect from the next turn.
 * A turn already sent keeps its value, so a UI needs both effective and requested.
 * effective is our record, not a value the provider reported.
 */
export class NextTurnSetting<T> {
  protected _effective: T
  protected _requested: T

  constructor(initial: T) {
    this._effective = initial
    this._requested = initial
  }

  get effective(): T {
    return this._effective
  }

  get requested(): T {
    return this._requested
  }

  /**
   * Compared with Object.is: a new array with the same contents still counts as pending.
   */
  get pending(): boolean {
    return !Object.is(this._effective, this._requested)
  }

  request(value: T): void {
    this._requested = value
  }

  /** Called before the turn is written. */
  adopt(): T {
    this._effective = this._requested
    return this._effective
  }

  /**
   * For an adapter that waits for the provider to acknowledge: a request made meanwhile stays
   * pending.
   */
  adoptSent(sent: T): T {
    this._effective = sent
    return this._effective
  }

  /**
   * For a turn that failed to start after adopt; requested is kept for the next turn.
   */
  rollback(previous: T): void {
    this._effective = previous
  }

  /**
   * For a change the provider already made (e.g. plan mode ending inside the SDK): moves requested
   * too, so nothing stays pending and the next adopt does not undo it.
   */
  settle(value: T): void {
    this._effective = value
    this._requested = value
  }
}

export type PlanPhase = 'never' | 'planning' | 'left'

export function sessionSettings(
  models: NextTurnSetting<string | undefined>,
  efforts: NextTurnSetting<string | undefined>,
  plan: NextTurnSetting<PlanPhase>,
) {
  return {
    model: { effective: models.effective, requested: models.requested },
    reasoningEffort: { effective: efforts.effective, requested: efforts.requested },
    planMode: {
      effective: plan.effective === 'planning',
      requested: plan.requested === 'planning',
    },
  }
}

/** The phase a launch starts in, from the pair a resume restores. */
export function planPhaseOf(options: { planMode?: unknown; planModeEnded?: unknown }): PlanPhase {
  if (options.planMode !== true) return 'never'
  return options.planModeEnded === true ? 'left' : 'planning'
}

// Never-planned and released-plan remain distinct when requesting the next phase.
export function requestPlanMode(plan: NextTurnSetting<PlanPhase>, on: boolean): Promise<void> {
  const current = plan.requested
  const next: PlanPhase = on ? 'planning' : current === 'never' ? 'never' : 'left'
  if (next === current) {
    return Promise.reject(
      new Error(
        on
          ? 'cannot start plan mode: this session is already planning'
          : current === 'never'
            ? 'cannot stop planning: this session was not planning'
            : 'cannot stop planning: this session has already been given the go-ahead',
      ),
    )
  }
  plan.request(next)
  return Promise.resolve()
}
