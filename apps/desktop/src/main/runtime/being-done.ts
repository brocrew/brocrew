import type { RuntimeEvent } from '@brobot2/runtime'
import type { SessionStatus } from '@brobot2/shared'
import { runningCallWords } from '@brobot2/shared/tool-naming'
import {
  NOTHING_HAS_ARRIVED,
  NOTHING_RIGHT_NOW,
  type ConversationAtWork,
  type WhatThisAppWasTold,
} from '../../shared/what-is-being-done'

/**
 * What each session has been told it is doing, folded in main from every session's events,
 * watched or not; the renderer's transcript fold sees only the conversation a window
 * streams. Holds facts only (sessionDoing derives the word) and publishes nothing.
 */
export class BeingDoneTracker {
  private told: WhatThisAppWasTold = NOTHING_HAS_ARRIVED
  private streaming = false
  private at: number
  /** This conversation's own calls without a result yet, by call id, oldest first, as a person reads them. */
  private readonly openCalls = new Map<string, string>()
  /** How its provider names this app's own tools, once it has said so. */
  private tools: Extract<RuntimeEvent, { type: 'tool_inventory' }> | null = null
  /**
   * The last status seen: the turn boundary in observe, and reported by current. Starts idle
   * because no turn is driven yet; whatAPlateCanDraw withholds it while nothing has arrived.
   */
  private status: SessionStatus = 'idle'

  /** @param registeredAt when this session was registered — see {@link ConversationAtWork.since}. */
  constructor(registeredAt: number) {
    this.at = registeredAt
  }

  get current(): Pick<ConversationAtWork, 'told' | 'streaming' | 'since' | 'status'> {
    return { told: this.told, streaming: this.streaming, since: this.at, status: this.status }
  }

  /**
   * Applies the renderer transcript's rules to runtime events; events with a parentToolCallId
   * belong to a sub-agent's card. This stream has no user_turn, so a status change is the
   * turn boundary that clears the phase, and a repeated status is not one.
   * working <-> waiting_permission is a card opening or settling: the phase stays, and
   * settling restarts since. Any event ends NOTHING_HAS_ARRIVED.
   */
  observe(event: RuntimeEvent, at: number): void {
    let told = this.told
    let streaming = this.streaming
    let aCardSettled = false

    switch (event.type) {
      case 'activity':
        told = { said: 'an-activity', phase: event.phase, detail: event.detail ?? null }
        break
      case 'tool_call':
        // A sub-agent's call belongs to its card, not this conversation.
        if (event.parentToolCallId === undefined) {
          const called =
            event.toolSaid ??
            (this.tools?.declared
              ? runningCallWords(this.tools.naming, this.tools.declared.server, event.name)
              : event.name)
          told = { said: 'an-activity', phase: 'tool', detail: called }
          streaming = false
          this.openCalls.set(event.id, called)
        }
        break
      case 'tool_inventory':
        this.tools = event
        break
      case 'tool_result':
        // ⚑ A settled call is no longer what the turn is doing: the newest open call, or nothing.
        if (
          this.openCalls.delete(event.id) &&
          told.said === 'an-activity' &&
          told.phase === 'tool'
        ) {
          const open = [...this.openCalls.values()].at(-1)
          told =
            open === undefined
              ? NOTHING_RIGHT_NOW
              : { said: 'an-activity', phase: 'tool', detail: open }
        }
        break
      case 'assistant_delta':
        streaming = true
        break
      case 'assistant_message':
        // A sub-agent's message does not end this conversation's streaming.
        if (!event.parentToolCallId) streaming = false
        break
      case 'turn':
        told = NOTHING_RIGHT_NOW
        streaming = false
        this.openCalls.clear()
        break
      case 'compaction':
        // A compaction row ends a compacting phase; a sub-agent's compaction ends nothing here.
        if (
          event.parentToolCallId === undefined &&
          told.said === 'an-activity' &&
          told.phase === 'compacting'
        )
          told = NOTHING_RIGHT_NOW
        break
      case 'status':
        if (aCardOpensOrSettles(this.status, event.state)) {
          // A card opened or settled: not a turn boundary, so the phase stays; settling restarts
          // the stamp.
          aCardSettled = event.state === 'working'
        } else if (event.state !== this.status) {
          // Any other status change is this stream's turn boundary.
          told = NOTHING_RIGHT_NOW
          this.openCalls.clear()
        }
        this.status = event.state
        break
      case 'unknown':
        // An activity frame that could not be read: drop the old phase and say why.
        if (event.degradedFrom === 'activity') {
          told = { said: 'nothing', because: 'a-frame-this-app-could-not-read' }
        }
        break
      default:
        break
    }

    if (told.said === 'nothing' && told.because === 'nothing-has-arrived') told = NOTHING_RIGHT_NOW

    // since moves only when the answer changes, or when a card settles.
    if (!aCardSettled && streaming === this.streaming && theSame(told, this.told)) return
    this.told = told
    this.streaming = streaming
    this.at = at
  }
}

function theSame(a: WhatThisAppWasTold, b: WhatThisAppWasTold): boolean {
  if (a.said === 'an-activity') {
    return b.said === 'an-activity' && a.phase === b.phase && a.detail === b.detail
  }
  return b.said === 'nothing' && a.because === b.because
}

function aCardOpensOrSettles(from: SessionStatus, to: SessionStatus): boolean {
  return (
    (from === 'working' && to === 'waiting_permission') ||
    (from === 'waiting_permission' && to === 'working')
  )
}
