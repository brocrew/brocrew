import {
  COMPACTION_START_TIMEOUT_MS,
  A_COMPACTION_IS_STILL_OUTSTANDING,
  type CodexTurn,
} from './turn-state'
import { errorMessage, isRecord, readString } from '../../wire-values'
import type { CompactResult } from '../../runtime'
import type { SessionRef } from '../../session-ref'
import type { SessionMachine } from '../../internal/session-machine'
import type { ThreadCompactStartParams } from '../protocol/v2/ThreadCompactStartParams'
import type { CodexTransport } from '../codex-transport'

export interface TurnBindingHost {
  readonly machine: SessionMachine
  readonly transport: CodexTransport
  currentTurn(): CodexTurn | null
  startCurrentTurn(turn: CodexTurn): void
  endCurrentTurn(): void
  ref(): SessionRef | null
  terminated(): boolean
  sendInterruptRpc(providerTurnId: string): Promise<void>
  finishUnexpected(reason: string, endedByThisAdapter?: boolean): void
}

/** Which provider turn is ours: binding a turn's id, and compaction, which is a turn of its own. */
export class CodexTurnBinding {
  private lastBoundTurnId: string | null = null

  // A timed-out accepted compaction may still start. Block another until it appears or our turn ends.
  private compactionOutstanding = false

  clearOutstandingCompaction(): void {
    this.compactionOutstanding = false
  }

  constructor(private readonly host: TurnBindingHost) {}

  // Binds once; an interrupt asked before the id was known is sent now.
  bindProviderTurn(providerTurnId: string): void {
    const turn = this.host.currentTurn()
    if (!turn || turn.providerTurnId !== null || !providerTurnId) return
    turn.providerTurnId = providerTurnId
    this.lastBoundTurnId = providerTurnId
    if (turn.interruptPending) {
      turn.interruptPending = false
      void this.host.sendInterruptRpc(providerTurnId)
    }
  }

  // A delayed response for an earlier local turn must not bind the current one.
  onTurnStartResult(localId: number, result: unknown, onInputAccepted?: () => void): void {
    if (this.host.terminated()) return
    if (this.host.currentTurn()?.localId !== localId) return
    const providerTurnId = readString(isRecord(result) ? result['turn'] : undefined, 'id')
    if (!providerTurnId) {
      this.host.finishUnexpected(
        'codex turn/start returned a malformed result (missing turn id); cannot correlate the turn',
        true,
      )
      return
    }
    this.bindProviderTurn(providerTurnId)
    onInputAccepted?.()
  }

  // Only an unbound compaction can bind from a new started id; reject the previously bound id.
  bindsACompactionAt(startedId: string): boolean {
    const turn = this.host.currentTurn()
    return (
      turn?.bindsAtItsStart === true &&
      turn.providerTurnId === null &&
      startedId !== '' &&
      startedId !== this.lastBoundTurnId
    )
  }

  // Content does not bind a turn; it must match the current turn's bound id.
  isCurrentProviderTurn(turnId: string): boolean {
    const turn = this.host.currentTurn()
    if (!turn || turn.providerTurnId === null) return false
    return turnId === turn.providerTurnId
  }

  // Compaction is a local turn. Its empty response starts a deadline; its notification binds the id.
  async compact(instructions?: string): Promise<CompactResult> {
    if (this.compactionOutstanding) throw new Error(A_COMPACTION_IS_STILL_OUTSTANDING)
    const turn = this.host.machine.beginTurn()
    if (turn === null) throw this.host.machine.refusedTurn()
    this.host.startCurrentTurn({
      localId: turn,
      providerTurnId: null,
      interruptPending: false,
      bindsAtItsStart: true,
      interruptAsked: false,
      commands: new Map(),
      endsAll: false,
      commandsEnding: Promise.resolve(),
    })
    const params: ThreadCompactStartParams = { threadId: this.host.ref()!.sessionId }
    void Promise.resolve(this.host.transport.request('thread/compact/start', params)).then(
      () => this.onCompactStartAnswered(turn),
      (error: unknown) => {
        if (this.host.currentTurn()?.localId !== turn) return
        this.host.endCurrentTurn()
        this.host.machine.failTurn(`thread/compact/start failed: ${errorMessage(error)}`)
      },
    )
    return instructions?.trim()
      ? { compacted: true, note: 'Codex compacts without instructions; your words were not used.' }
      : { compacted: true }
  }

  private onCompactStartAnswered(localId: number): void {
    const turn = this.host.currentTurn()
    if (this.host.terminated() || turn?.localId !== localId || turn.providerTurnId !== null) return
    const giveUp = setTimeout(() => {
      if (
        this.host.terminated() ||
        this.host.currentTurn() !== turn ||
        turn.providerTurnId !== null
      )
        return
      this.host.endCurrentTurn()
      this.compactionOutstanding = true
      this.host.machine.failTurn(
        `Codex accepted the compaction and did not start it within ` +
          `${String(COMPACTION_START_TIMEOUT_MS / 1000)} seconds`,
      )
    }, COMPACTION_START_TIMEOUT_MS)
    giveUp.unref?.()
  }
}
