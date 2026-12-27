import type { ContextReading, CreatedSession } from '../../../shared/runtime-ipc'
import type { LastReported, ReportedFrom } from '../../../shared/who-called-whom'
import { clockTimeFrom } from '../../../shared/clock'
import type { RailSays } from './agent-state'
import { formatTokens, isRedline } from './context-meter'
import { processMemoryWords } from './process-memory'
import type { CastCard, CastReading } from './working-together'

/**
 * Fold the agent panel's facts and actions from reads the window already owns: transcript, cast, forest, rail and memory. This data layer adds no styling or independent polling timer.
 *
 * ⚑ A fact this window does not hold is `{ value: null, why }` — a plain sentence for an empty
 * state, never a zero.
 */

/** A fact, or why it is not here. */
export type Fact<T> =
  { readonly value: T; readonly why?: undefined } | { readonly value: null; readonly why: string }

const known = <T>(value: T): Fact<T> => ({ value })

/** Why a conversation whose process was looked for has no memory figure. */
export const NOT_RUNNING_NOW = 'Not running now.'
/** Why a conversation that is working has none: its process has not been measured yet. */
const NOT_MEASURED_YET = 'Not measured yet.'
/** The short word where a memory figure could not be measured. */
export const NOT_MEASURED = 'not measured'

/**
 * The total memory of running conversations, said as every surface says it: {@link NOT_MEASURED}
 * where main measured no process, null while a running conversation has no figure yet, else the sum.
 */
export function totalMemoryWords(
  rows: readonly { readonly sessionId: string }[],
  bytesBy: ReadonlyMap<string, number>,
  unmeasured: string | null,
): string | null {
  if (unmeasured !== null) return NOT_MEASURED
  let total = 0
  for (const { sessionId } of rows) {
    const bytes = bytesBy.get(sessionId)
    if (bytes === undefined) return null
    total += bytes
  }
  return processMemoryWords(total)
}
const missing = (why: string): Fact<never> => ({ value: null, why })

export interface AgentPanelSubAgent {
  readonly model: Fact<string>
  readonly effort: Fact<string>
  readonly context: Fact<string>
  /** Whether that context reading is at the meter's red line; never for an unknown window. */
  readonly contextLimit: boolean
  readonly memory: Fact<string>
  /**
   * ⚑ **where each figure came from**, for its title: *last ran*, *set to*, *asked for*,
   * *from its transcript*, *now*, or the time of a last reading. Absent where there is none.
   */
  readonly from: { readonly model?: string; readonly effort?: string; readonly context?: string }
}

/** What the conversation runs on, for the run strip. */
export interface AgentRun {
  readonly model: Fact<string>
  readonly effort: Fact<string>
}

const ACTIVE_DOINGS: ReadonlySet<string> = new Set([
  'working',
  'thinking',
  'tool',
  'compacting',
  'replying',
])

// ⚑ Partial, so a source this window has no word for says nothing rather than failing the build.
const MODEL_FROM: Readonly<Partial<Record<ReportedFrom, string>>> = {
  'its-provider': 'last ran',
  'its-setting': 'set to',
}
const EFFORT_FROM: Readonly<Partial<Record<ReportedFrom, string>>> = {
  'its-provider': 'last ran',
  'its-setting': 'asked for',
}
const NOT_RECORDED = 'Not recorded.'

/** ⚑ a sub-agent's model, effort and context: live while it runs, else its last report. */
function childFigures(
  rail: RailSays | undefined,
  last: LastReported | null,
  live: ContextReading | null,
  now: number,
): Pick<AgentPanelSubAgent, 'model' | 'effort' | 'context' | 'contextLimit' | 'from'> {
  const model = last?.model ?? rail?.model ?? null
  const effort = last?.effort ?? rail?.effort ?? null
  const from: { model?: string; effort?: string; context?: string } = {}
  const modelFrom = last?.modelFrom ? MODEL_FROM[last.modelFrom] : undefined
  const effortFrom = last?.effortFrom ? EFFORT_FROM[last.effortFrom] : undefined
  if (modelFrom) from.model = modelFrom
  if (effortFrom) from.effort = effortFrom
  let reading: ContextReading | null = null
  if (live !== null && live.kind !== 'unknown') {
    reading = live
    from.context = 'now'
  } else if (last?.context && last.context.reading.kind !== 'unknown') {
    reading = last.context.reading
    from.context = `last reported at ${clockTimeFrom(last.context.at, now)}`
  }
  return {
    model: model === null ? missing(NOT_RECORDED) : known(model),
    effort: effort === null ? missing(NOT_RECORDED) : known(effort),
    context: reading === null ? missing(NOT_RECORDED) : known(formatTokens(reading.used)),
    contextLimit: reading !== null && isRedline(reading),
    from,
  }
}

/** What it last reported, else what its settings ask for. */
export function agentRun(session: CreatedSession | null): AgentRun {
  const settings = session?.settings
  const model = settings?.reported?.model ?? settings?.model ?? null
  const effort = settings?.reported?.effort ?? settings?.reasoningEffort ?? null
  return {
    model: model === null ? missing('Not named yet.') : known(model),
    effort: effort === null ? missing('Not named for this model.') : known(effort),
  }
}

/** Only the agents shown in Work need their latest run figures. */
export function agentFigures(
  cards: readonly CastCard[],
  input: {
    readonly cast: CastReading | null
    readonly now: number
    readonly railSays: ReadonlyMap<string, RailSays> | null
    readonly processMemory: ReadonlyMap<string, number>
    /** Main's sentence where no process could be measured at all, else null. */
    readonly memoryUnmeasured: string | null
  },
) {
  /* ⚑ Each child's latest context reading rides on the poll the window already makes (F093 §4). */
  const childContext = new Map(
    (input.cast?.atWork?.conversations ?? []).map((one) => [one.conversation, one.context]),
  )

  const byConversation = new Map<string, AgentPanelSubAgent>()
  for (const card of cards) {
    const rail = input.railSays?.get(card.conversation)
    const facets = rail?.facets ?? card.facets
    const childBytes = input.processMemory.get(card.conversation)
    const active = card.replacedBy === undefined && ACTIVE_DOINGS.has(facets.doing ?? '')
    byConversation.set(card.conversation, {
      // ⚑ **what it last reported**, idle or ended alike (`lastReported`); the
      // live reading wins while it runs. ⛔ "Not recorded." only where the record has none.
      ...childFigures(
        rail,
        input.cast?.read.lastReported?.[card.conversation] ?? null,
        childContext.get(card.conversation) ?? null,
        input.now,
      ),
      memory:
        childBytes === undefined
          ? // A working conversation with no figure is between its start and its process.
            missing(input.memoryUnmeasured ?? (active ? NOT_MEASURED_YET : NOT_RUNNING_NOW))
          : known(processMemoryWords(childBytes)),
    })
  }
  return byConversation
}
