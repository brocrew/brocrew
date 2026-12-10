import { nativeRun, agentInput, runLine } from '../native-run'
import type { RuntimeEvent } from '../events'
import { codexTurnOutcome, isCodexToolItem, subAgentBirth } from './normalize'
import { isRecord, readField, readString } from '../wire-values'

/**
 * Attributes frames keyed by a child's thread id to the `sub_agent` card its
 * birth opened, so normalizeNotification stays pure. One instance per session.
 */

interface Child {
  prompt?: string
  kind?: string
  model?: string
  outcome?: Extract<RuntimeEvent, { type: 'sub_agent' }>['outcome']
  result?: string
  /** Mirrors the last status frame, so a repeated `active` is not a new transition. */
  working: boolean
  /** Whether an ending was reported, so a repeated `idle` does not report a second. */
  ended: boolean
  /**
   * Whether the thread was announced, not just seen by `observe`; an unannounced card
   * gets only its status.
   */
  announced: boolean
  /**
   * The parent's turn closed this card. Distinct from `ended`, which the child's
   * own `idle` sets before its `turn/completed`. Set only by `seal`.
   */
  sealed: boolean
  /** The child's current turn, from its `turn/started`. */
  turnId: string | null
  /** An id, not a flag, so a later turn's outcome can still be reported. */
  outcomeFor: string | null
  toolCalls: number
  /** Summed across turns: the renderer's mergeUsage keeps the larger value. */
  ms: number
}

export class CodexSubAgents {
  private readonly children = new Map<string, Child>()

  /**
   * @param ownThreadId this session's own thread, read fresh because the handshake sets it after
   * construction. Its status must never open a card; see {@link observe}.
   */
  constructor(private readonly ownThreadId: () => string | undefined) {}

  /**
   * An `interrupted` birth arrives already ended and leaves the entry ended, so a
   * trailing `idle` reports no second ending.
   */
  note(event: RuntimeEvent, params?: unknown): RuntimeEvent {
    if (event.type !== 'sub_agent') return event
    const child = this.children.get(event.agentId) ?? blankChild()
    const item = readField(params, 'item')
    const prompt = readString(item, 'prompt')
    if (prompt && child.ended)
      event = {
        ...event,
        phase: 'ended',
        ...(child.outcome ? { outcome: child.outcome } : {}),
        run: nativeRun('agent', { ...event.run, result: child.result }),
      }
    child.prompt = prompt || child.prompt
    child.kind = event.kind ?? child.kind
    child.model = readString(item, 'model') || child.model
    if (event.phase === 'ended') {
      child.ended = true
      child.outcome = event.outcome ?? child.outcome
      child.result = event.run?.result ?? child.result
    }
    // Announced is a one-way door set from the event: `observe` marks its own events
    // `origin: 'observed'`, and later phases of an observed card carry no origin, so test for `observed`.
    if (event.origin !== 'observed') child.announced = true
    this.children.set(event.agentId, child)
    const noted: RuntimeEvent = {
      ...event,
      run: nativeRun('agent', {
        ...event.run,
        input:
          params === undefined
            ? event.run?.input
            : agentInput(child.prompt, child.kind, child.model),
      }),
    }
    if (event.phase === 'ended') delete child.prompt
    return noted
  }

  /**
   * The parent's turn ended and closed this card. The child's later `turn/completed`, token readings
   * and tool completions would otherwise speak about a closed card and reopen it.
   */
  seal(event: RuntimeEvent): void {
    this.note(event)
    if (event.type !== 'sub_agent') return
    const child = this.children.get(event.agentId)
    if (child) child.sealed = true
  }

  /**
   * Each session spawns its own app-server (createSpawnTransportFactory), so a known
   * child's thread id is that child's card, not another conversation.
   */
  report(method: string, params: unknown): RuntimeEvent[] {
    const agentId = readString(params, 'threadId')
    const child = this.children.get(agentId)
    if (!child || !child.announced || child.sealed) return []
    switch (method) {
      // Not shown for a card, but the correlation the outcome below is checked against.
      case 'turn/started':
        child.turnId = readString(readField(params, 'turn'), 'id')
        return []
      case 'item/started':
        return child.ended ? [] : this.descendant(agentId, params)
      case 'item/completed':
        return child.ended ? [] : tools(agentId, child, params)
      case 'thread/tokenUsage/updated':
        return child.ended ? [] : tokens(agentId, params)
      case 'turn/completed':
        // Not gated on `ended`: the child's `idle` sets it one frame before this arrives, and this
        // frame says how it went. `sealed` is the guard that applies.
        return this.finished(agentId, child, params)
      default:
        return []
    }
  }

  /**
   * The id comes from the payload, so an item naming our own thread or its
   * announcer is refused.
   */
  private descendant(announcer: string, params: unknown): RuntimeEvent[] {
    const item = readField(params, 'item')
    if (!isRecord(item) || item['type'] !== 'subAgentActivity') return []
    const born = subAgentBirth(item)
    if (!born || born.type !== 'sub_agent') return []
    const own = this.ownThreadId()
    if (!own || born.agentId === own || born.agentId === announcer) return []
    // Registered as well as emitted, so the grandchild's own frames are read.
    return [this.note(born, params)]
  }

  /** Uses codexTurnOutcome so a child's ending fails closed like the parent's. */
  private finished(agentId: string, child: Child, params: unknown): RuntimeEvent[] {
    const turn = readField(params, 'turn')
    const turnId = readString(turn, 'id')
    // Refuse a turn already answered or not the child's current turn, so a delayed frame cannot report another turn's outcome.
    if (child.outcomeFor === turnId) return []
    if (child.turnId !== null && turnId !== child.turnId) return []
    child.outcomeFor = turnId
    child.ended = true
    const summary = finalAnswer(turn)
    child.outcome = codexTurnOutcome(params).outcome
    child.result = runLine(summary) ?? child.outcome
    const ms = readCount(turn, 'durationMs')
    if (ms !== undefined) child.ms += ms
    const ended: RuntimeEvent = {
      type: 'sub_agent',
      agentId,
      phase: 'ended',
      outcome: child.outcome,
      ...(summary ? { summary } : {}),
      run: nativeRun('agent', {
        result: child.result,
      }),
      ...(child.ms > 0 ? { usage: { ms: child.ms } } : {}),
    }
    delete child.prompt
    return [ended]
  }

  /**
   * Kept out of TURN_SCOPED_METHODS: it carries the child's thread id and no turn
   * id. A child's first status is an `idle` before its birth, so `active` must come
   * first. The fold cannot un-end a card.
   */
  status(method: string, params: unknown): RuntimeEvent[] {
    if (method !== 'thread/status/changed') return []
    const agentId = readString(params, 'threadId')
    const state = readString(readField(params, 'status'), 'type')
    const child = this.children.get(agentId)
    if (!child) return this.observe(agentId, state)
    // Transitions only; the provider repeats a status freely.
    if (state === 'active') {
      if (child.working) return []
      child.working = true
      child.ended = false
      delete child.outcome
      delete child.result
      // Turn correlation stays intact while presentation facts are cleared.
      return [
        {
          type: 'sub_agent',
          phase: 'progress',
          agentId,
          run: nativeRun('agent', { progress: 'Running' }),
        },
      ]
    }
    if (state !== 'idle' || !child.working || child.ended) return []
    child.working = false
    child.ended = true
    // No outcome: an idle thread only says it stopped. The child's `turn/completed` supplies it.
    return [{ type: 'sub_agent', phase: 'ended', agentId, run: nativeRun('agent') }]
  }

  /**
   * A working thread nobody announced, shown without guessing a parent. Only
   * `active` opens a card: a thread's first status is idle.
   */
  private observe(agentId: string, state: string): RuntimeEvent[] {
    const own = this.ownThreadId()
    if (!agentId || !own || agentId === own) return []
    if (state !== 'active') return []
    // `announced` stays false, so this card gets its status only.
    this.children.set(agentId, { ...blankChild(), working: true })
    // From here it is an ordinary child; a later announcement merges onto this card because `note` keeps the existing entry.
    return [
      {
        type: 'sub_agent',
        agentId,
        idKind: 'thread',
        phase: 'started',
        origin: 'observed',
        run: nativeRun('agent', { progress: 'Running' }),
      },
    ]
  }
}

function readCount(value: unknown, key: string): number | undefined {
  const field = readField(value, key)
  return typeof field === 'number' && Number.isFinite(field) && field >= 0 ? field : undefined
}

function blankChild(): Child {
  return {
    working: false,
    ended: false,
    announced: false,
    sealed: false,
    turnId: null,
    outcomeFor: null,
    toolCalls: 0,
    ms: 0,
  }
}

/** `total`, not `last`: the card shows the whole spend. */
function tokens(agentId: string, params: unknown): RuntimeEvent[] {
  const total = readCount(readField(readField(params, 'tokenUsage'), 'total'), 'totalTokens')
  if (total === undefined) return []
  return [
    {
      type: 'sub_agent',
      agentId,
      phase: 'progress',
      run: nativeRun('agent', { progress: `${total} tokens` }),
      usage: { tokens: total },
    },
  ]
}

/** One more tool call finished inside a child; counted on `item/completed` so the number is what it has done. */
function tools(agentId: string, child: Child, params: unknown): RuntimeEvent[] {
  const type = readString(readField(params, 'item'), 'type')
  if (!isCodexToolItem(type)) return []
  child.toolCalls += 1
  return [
    {
      type: 'sub_agent',
      agentId,
      phase: 'progress',
      run: nativeRun('agent', { progress: `${child.toolCalls} tool calls` }),
      usage: { toolCalls: child.toolCalls },
    },
  ]
}

function finalAnswer(turn: unknown): string | undefined {
  const items = readField(turn, 'items')
  if (!Array.isArray(items)) return undefined
  return items
    .filter((item) => readString(item, 'type') === 'agentMessage')
    .map((item) => readString(item, 'text'))
    .at(-1)
}
