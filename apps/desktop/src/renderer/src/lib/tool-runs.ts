import type { ThinkingItem, ToolItem, TranscriptItem } from './transcript'
import { drawsAsACard } from './draws-as-a-card'
import { callHeading, callWords, undoneWord } from './own-call'
import {
  TOOL_OUTCOME_WORD,
  didNotPlainlySucceed,
  toolOutcome,
  toolSettled,
  toolTook,
} from './tool-outcome'

export type RunCall = ToolItem & Pick<TranscriptItem, 'at' | 'ordinal'>

export type RunThought = ThinkingItem & Pick<TranscriptItem, 'at' | 'ordinal'>

export type RunMember = RunCall | RunThought

const isCall = (member: RunMember): member is RunCall => member.kind === 'tool'

/** A refusal notice has no call id, so it stays where it sat instead of joining a collapsed run. */
export type TranscriptRow =
  | {
      kind: 'item'
      item: TranscriptItem
      /** Its index in the list this was folded from — `TranscriptView`'s `dimmed` reads it. */
      at: number
    }
  | {
      kind: 'run'
      /**
       * Keyed on the first member: a run grows at its end, so a last-member key would remount
       * it mid-turn.
       */
      id: string
      members: readonly RunMember[]
      calls: readonly RunCall[]
      at: number
    }

export function joinsARun(item: TranscriptItem): item is RunMember {
  // Finished thoughts join so they do not split a run of calls.
  if (item.kind === 'thinking') return !item.streaming
  if (item.kind !== 'tool') return false
  if (item.subAgents !== undefined && item.subAgents.length > 0) return false
  if (item.workflow !== undefined) return false
  if (drawsAsACard(item)) return false
  return toolSettled(item)
}

/** A single call is still a run, so it gets the same line as its neighbours. */
export function transcriptRows(items: readonly TranscriptItem[]): readonly TranscriptRow[] {
  const rows: TranscriptRow[] = []
  let run: RunMember[] = []
  let runAt = 0

  const close = (): void => {
    const first = run[0]
    const calls = run.filter(isCall)
    // A lone thought stays an item.
    if (first !== undefined && calls.length === 0 && run.length === 1)
      rows.push({ kind: 'item', item: first, at: runAt })
    else if (first !== undefined)
      rows.push({ kind: 'run', id: `run:${first.id}`, members: run, calls, at: runAt })
    run = []
  }

  items.forEach((item, at) => {
    if (joinsARun(item)) {
      if (run.length === 0) runAt = at
      run.push(item)
      return
    }
    close()
    rows.push({ kind: 'item', item, at })
  })
  close()
  return rows
}

/**
 * A plain item keeps keyOfItem's key so a re-fold keeps the same component instance and
 * an open disclosure stays open.
 */
export function rowKey(row: TranscriptRow, keyOfItem: (item: TranscriptItem) => string): string {
  return row.kind === 'run' ? row.id : keyOfItem(row.item)
}

/** The one thing that was not done, or how many were not: a row has no room for the words of each. */
function undoneSaid(calls: readonly RunCall[]): readonly string[] {
  return (['not-done', 'not-known'] as const).flatMap((how) => {
    const says = calls.flatMap(({ undone }) => (undone?.how === how ? [undone.says] : []))
    const kinds = new Set(says)
    if (kinds.size > 1) return [`${says.length} ${undoneWord('', how)}`]
    return [...kinds].map((one) => timesOver(one, says.length))
  })
}

/** Chosen, not measured; past it the line says `+N more`. Exported so the test reads it. */
export const NAMES_SPELLED = 3

/**
 * `amiss` uses didNotPlainlySucceed, so a new tool outcome is shown rather than read as
 * success.
 */
export interface RunLine {
  /** ⚑ What the call did or its name when there is one, the count when there are several or none. */
  head: string
  /** The names tallied, or the one call's duration when nothing is amiss. */
  detail: string
  /** How many thoughts the run holds beside its calls, worded. Empty when there are none. */
  thoughts: string
  /** Calls that did not plainly succeed, counted and worded. */
  amiss: readonly string[]
  /** The app's own calls that did nothing, in plain words and in place of their names. */
  undone: readonly string[]
  /** Kept on the folded line so a call on a memory file is visible without opening the run. */
  memory: boolean
}

export function runLine(members: readonly RunMember[]): RunLine {
  const calls = members.filter(isCall)
  const counted = members.length - calls.length
  const thoughts = counted === 1 ? '1 thought' : `${counted} thoughts`
  if (calls.length === 0)
    return { head: thoughts, detail: '', thoughts: '', amiss: [], undone: [], memory: false }
  const one = calls.length === 1 ? calls[0] : undefined
  const amiss = tally(
    calls
      .filter((call) => call.undone === undefined && didNotPlainlySucceed(call))
      .map((call) => TOOL_OUTCOME_WORD[toolOutcome(call)]),
    // Uncapped: unlike names, outcomes must not be counted away.
    Number.POSITIVE_INFINITY,
    (word, count) => (one === undefined ? `${count} ${word}` : word),
  )
  const memory = calls.some((call) => call.memoryPath !== undefined)
  if (one !== undefined) {
    return {
      head: callHeading(one),
      detail: amiss.length > 0 || one.undone !== undefined ? '' : (toolTook(one, one.at) ?? ''),
      thoughts: counted > 0 ? thoughts : '',
      amiss,
      undone: [],
      memory,
    }
  }
  const names = tally(
    calls.filter((call) => call.undone === undefined).map(callWords),
    NAMES_SPELLED,
    timesOver,
  )
  return {
    head: `${calls.length} tool calls`,
    // "Speak, with ElevenLabs" has a comma of its own.
    detail: names.join(names.some((name) => name.includes(',')) ? '; ' : ', '),
    thoughts: counted > 0 ? thoughts : '',
    amiss,
    undone: undoneSaid(calls),
    memory,
  }
}

const timesOver = (word: string, count: number): string =>
  count === 1 ? word : `${word} ×${count}`

/**
 * First-seen order follows the calls; a Map, so a tool named `constructor` is counted
 * correctly.
 */
function tally(words: readonly string[], cap: number, say: (word: string, n: number) => string) {
  const counts = new Map<string, number>()
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  const said = [...counts].slice(0, cap).map(([word, n]) => say(word, n))
  const left = counts.size - said.length
  return left > 0 ? [...said, `+${left} more`] : said
}
