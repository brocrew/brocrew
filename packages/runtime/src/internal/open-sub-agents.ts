import type { RuntimeEvent } from '../events'

/**
 * Tracks sub-agent cards still open, so the adapter can emit their ending at a boundary.
 * Both adapters can leave a card open: Claude may never send a closing notification, and
 * Codex's ending rides the child thread going idle, which can follow the parent turn.
 * The ending carries only agentId: not seeing an agent end is not success.
 */
export class OpenSubAgents {
  private readonly open = new Set<string>()
  /**
   * Ids from the latest background_work.running list, which replaces the previous one.
   */
  private backgrounded = new Set<string>()

  /** Any phase except 'ended' opens a card, progress included: a joined session sees one first. */
  note(event: RuntimeEvent): void {
    if (event.type === 'background_work' && event.running !== undefined) {
      this.backgrounded = new Set(event.running.map((one) => one.id))
      return
    }
    if (event.type !== 'sub_agent') return
    if (event.phase === 'ended') this.open.delete(event.agentId)
    else this.open.add(event.agentId)
  }

  /**
   * Emits an ending for each open card and forgets them. At a terminal turn, backgrounded
   * agents stay open; with a status boundary or none (Codex passes none), every card closes.
   */
  closeAll(boundary?: RuntimeEvent): RuntimeEvent[] {
    if (this.open.size === 0) return []
    const sparing = boundary?.type === 'turn' ? this.backgrounded : new Set<string>()
    const closing: RuntimeEvent[] = []
    for (const agentId of this.open) {
      if (sparing.has(agentId)) continue
      closing.push({ type: 'sub_agent', phase: 'ended', agentId })
      this.open.delete(agentId)
    }
    return closing
  }

  get size(): number {
    return this.open.size
  }
}

/**
 * A terminal turn, or status ended or errored. The status case is needed because
 * SessionMachine.closeSession clears its turn without emitting a terminal turn.
 */
export function endsOpenSubAgents(event: RuntimeEvent): boolean {
  if (event.type === 'turn') return true
  return event.type === 'status' && (event.state === 'ended' || event.state === 'errored')
}
