import type { RefusedOver } from '../events'
import type { ProviderBlock } from '../provider-block'

/**
 * ⚑ **F076** — what a provider said about the login: that it refused the one this session was
 * launched with (Claude's fatal error, Codex's failed turn), and whether that login was an API key.
 */
export interface RefusedLoginSaid {
  /** An explicit content block, with the provider's reason (empty when none was supplied). */
  readonly blocked?: ProviderBlock
  readonly loginRefused?: true
  readonly onAKey?: true
  /**
   * On a failed turn only: the provider would not bill the account the session runs on. It ends
   * no session; {@link onAKey} beside it says the account is the saved key's.
   */
  readonly billingRefused?: true
  /** On a failed turn only: what the provider refused it over. */
  readonly refusedOver?: RefusedOver
  readonly outdated?: string
}

export interface TrackedTurn {
  readonly id: number
  interruptRequested: boolean
  /**
   * This turn opened while the provider still owed a terminal for work we had ended ourselves, so
   * the FIRST terminal it sees is not its own (123). See {@link SessionMachine.forceEnd}.
   *
   * ⚑ **Carried on the turn rather than on the machine, so it can protect exactly one turn.**
   *
   * ⚠️ **It is NOT "bounded by construction", which is what this comment said first** (corrected in
   * review, which reproduced the difference). Between {@link SessionMachine.forceEnd} and the next
   * {@link SessionMachine.beginTurn} the debt sits on the machine for unbounded wall-clock time —
   * ten minutes, if that is how long the user waits — and it is handed to whichever turn opens next.
   * What actually bounds it is {@link SessionMachine.noteProviderWork}: the first content the turn
   * produces retires it, because content is proof the provider has moved on to this turn's work.
   * The honest sentence is *"it cannot survive the next turn's first content event"* — ⚠️ other
   * than a `tool_result`, which since D-002 is read as the stopped work's receipt, and other than a
   * sub-agent's content, which since D-040 is not the main agent's ({@link isProviderWork}).
   */
  absorbsForeignTerminal: boolean
  /**
   * 🔴 **F080 — this turn opened while a burst its provider started was running.** The CLI folds
   * the message into the loop it is running, so this turn IS that one: the store keeps the burst's
   * row open for it, and every ending of it is marked `startedBy`, as the burst's would have been.
   */
  readonly joinedABurst: boolean
  /**
   * ⚑ **F084 — the commands a stop of this turn ended**, by tool call id
   * ({@link SessionMachine.noteWhatTheStopEnded}): what its ending says, in `endedCommands`.
   */
  readonly endedCommands: string[]
}

/**
 * ⚑ **F080** — the marks a turn's ending carries: `startedBy` when it joined a burst. ⚑ **F084** —
 * and the commands its stop ended, when it ended any.
 */
export function endingMarksOf(turn: TrackedTurn | null): {
  readonly startedBy?: 'the-provider'
  readonly endedCommands?: string[]
} {
  return {
    ...(turn?.joinedABurst === true ? { startedBy: 'the-provider' as const } : {}),
    ...(turn !== null && turn.endedCommands.length > 0
      ? { endedCommands: [...turn.endedCommands] }
      : {}),
  }
}
