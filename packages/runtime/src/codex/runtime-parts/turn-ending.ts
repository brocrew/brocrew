import { CODEX_STOPPED_FOR_A_NEW_LOGIN } from '../auth-probe'
import { blockedTurn } from '../provider-block'
import { COMMANDS_END_WITHIN_MS, type CodexTurn, observedTurnFailure } from './turn-state'
import { readString, readOptionalString, readField } from '../../wire-values'
import { withTimeout } from '../../internal/bounded'
import type { SessionMachine } from '../../internal/session-machine'
import {
  type RateLimitWatch,
  codexTurnHitItsUsageLimit,
  codexRefusal,
  codexTurnFailedOnItsCredential,
  codexTurnOutcome,
} from '../normalize'
import type { BackgroundTerminals } from '../background-terminals'

export interface TurnEndingHost {
  readonly machine: SessionMachine
  readonly backgroundTerminals: BackgroundTerminals
  readonly rateLimits: RateLimitWatch
  launchedOnAKey(): boolean
  /** The folder holds another sign-in than the one this program started on. */
  aNewLoginIsThere(): boolean
  currentTurn(): CodexTurn | null
  endCurrentTurn(): void
  closeMessageCalls(): void
  isCurrentProviderTurn(turnId: string): boolean
  isShuttingDown(): boolean
}

/** How a Codex turn ends: its completion, and what became of the commands it started. */
export class CodexTurnEnding {
  // Keep the machine turn open while what became of its commands is settled; a stop can widen it.
  private completing: { readonly turn: CodexTurn; readonly done: Promise<void> } | null = null

  /** Settles when the turn that is still waiting on its commands has completed. */
  get pendingCompletion(): Promise<void> | null {
    return this.completing?.done ?? null
  }

  constructor(private readonly host: TurnEndingHost) {}

  onTurnCompleted(params: unknown): boolean {
    const turn = readField(params, 'turn')
    const completedTurnId = readString(turn, 'id')
    if (!this.host.isCurrentProviderTurn(completedTurnId)) return false
    const error = readField(turn, 'error')
    const block =
      readField(turn, 'status') === 'failed'
        ? blockedTurn(this.host.currentTurn(), error)
        : undefined
    const outcome = codexTurnOutcome(params, block !== undefined)
    const ended = this.host.currentTurn()
    this.host.closeMessageCalls()
    this.host.endCurrentTurn()
    const hitItsUsage = codexTurnHitItsUsageLimit(params)
    const outOfQuota = hitItsUsage && this.host.launchedOnAKey()
    const limit = hitItsUsage && !outOfQuota ? this.host.rateLimits.reachedLimit() : undefined
    const stoppedForANewLogin =
      readField(turn, 'status') === 'failed' &&
      readOptionalString(error, 'message')?.endsWith(CODEX_STOPPED_FOR_A_NEW_LOGIN) === true &&
      this.host.aNewLoginIsThere()
    const refused =
      codexTurnFailedOnItsCredential(params) || stoppedForANewLogin
        ? {
            loginRefused: true as const,
            ...(this.host.launchedOnAKey() ? { onAKey: true as const } : {}),
          }
        : outOfQuota
          ? { billingRefused: true as const, onAKey: true as const }
          : undefined
    const over = codexRefusal(readField(error, 'codexErrorInfo'), readString(error, 'message'))
    const refusalFacts = { ...refused, ...block, ...over }
    const providerFailure =
      readField(turn, 'status') === 'failed' && !hitItsUsage && refused === undefined
        ? observedTurnFailure(error, readOptionalString(error, 'codexErrorInfo'))
        : undefined
    const complete = () =>
      this.host.machine.completeTurn(
        outcome.outcome,
        outcome.message,
        limit,
        undefined,
        refusalFacts,
        providerFailure,
      )
    if (ended === null || ended.commands.size === 0) {
      complete()
      return true
    }
    // A command that is still running is said before the turn's end is: the app reads the end as a
    // moment at which it may close the conversation's program, which would end the command.
    const settled =
      ended.interruptAsked === true
        ? this.itsCommandsHaveEnded(ended)
        : withTimeout(this.host.backgroundTerminals.readNow(), COMMANDS_END_WITHIN_MS)
    this.completing = { turn: ended, done: this.completeOnce(ended, settled, complete) }
    return true
  }

  private async completeOnce(
    turn: CodexTurn,
    settled: Promise<unknown>,
    complete: () => void,
  ): Promise<void> {
    await settled
    if (this.completing?.turn === turn) this.completing = null
    if (this.host.machine.openTurnId === turn.localId) complete()
  }

  // Wait for the last serialized ending pass, including a pass added by an explicit stop.
  private async itsCommandsHaveEnded(turn: CodexTurn): Promise<void> {
    const giveUpAt = Date.now() + COMMANDS_END_WITHIN_MS
    let waited: Promise<void> = this.endWhatTheTurnStarted(turn)
    await withTimeout(waited, COMMANDS_END_WITHIN_MS)
    while (waited !== turn.commandsEnding && Date.now() < giveUpAt) {
      waited = turn.commandsEnding
      await withTimeout(waited, giveUpAt - Date.now())
    }
  }

  endWhatTheTurnStarted(turn: CodexTurn): Promise<void> {
    turn.commandsEnding = turn.commandsEnding.then(() => this.endTheCommandsOf(turn))
    return turn.commandsEnding
  }

  // Read movedOn and endsAll when the command list answers, so a stop can widen a pass already running.
  private async endTheCommandsOf(turn: CodexTurn): Promise<void> {
    if (turn.commands.size === 0 || this.host.isShuttingDown()) return
    try {
      const ended = await this.host.backgroundTerminals.endTheseCommands((toolCallId) => {
        const command = turn.commands.get(toolCallId)
        return command !== undefined && (turn.endsAll || !command.movedOn)
      })
      this.host.machine.noteWhatTheStopEnded(
        turn.localId,
        ended.map((one) => one.toolCallId),
      )
    } catch {
      // A refused list ends nothing.
    }
  }

  endEverythingTheTurnStarted(): void {
    const current = this.host.currentTurn()
    if (current !== null) {
      current.endsAll = true
      return
    }
    const ending = this.completing?.turn
    if (ending === undefined || ending.endsAll) return
    ending.endsAll = true
    void this.endWhatTheTurnStarted(ending)
  }
}
