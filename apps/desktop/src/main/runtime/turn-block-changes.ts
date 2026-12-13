import type { PromptUpdateBaseline } from '../../shared/human-answer-contracts'
import {
  WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS,
  currentWorkLine,
  type AHelperInTheTurn,
  type CurrentWorkInTheTurn,
  type ExtraTurnFacts,
} from './what-this-app-adds-to-a-turn'

export const TURN_HELPER_OWNERS = 32
export const TURN_HELPER_PIECES = 256
const TURN_LIST_LINES = 5
const MEMORY_PREFIX = 'memory:'
export const SAVED_METHODS = 'Saved methods'

export type PromptCollectionPrefix = 'method:' | 'skill:' | `memory:${string}:`

export interface PromptUpdate {
  readonly key: keyof PromptUpdateBaseline
  readonly revision: string
  readonly description: string
  readonly text: string
  readonly at: number
  readonly observed?: boolean
  readonly untimed?: boolean
  readonly empty?: boolean
  readonly group?: boolean
}

export interface TurnBlockSnapshot {
  readonly promptUpdates?: PromptUpdateBaseline
  readonly personWait: { readonly signature: string; readonly at: number } | null
  readonly hintedTurn: string | null
  readonly currentWork: { readonly signature: string; readonly at: number } | null
  readonly givenWork: GivenWorkSnapshot | null
}

export const EMPTY_TURN_BLOCK: TurnBlockSnapshot = {
  personWait: null,
  hintedTurn: null,
  currentWork: null,
  givenWork: null,
}

interface GivenWorkSnapshot {
  readonly rows: ReadonlyMap<string, { readonly signature: string; readonly at: number }>
  readonly overflow: { readonly count: number; readonly at: number }
}

export function turnBlockChanges(
  input: {
    readonly promptUpdates?: readonly PromptUpdate[]
    readonly readCollections?: readonly PromptCollectionPrefix[]
    readonly leftOutMethods?: { has(path: string): boolean }
    readonly editableMemoryFolders?: readonly string[]
    readonly now: number
    readonly person: boolean
    readonly helpers: readonly AHelperInTheTurn[]
    readonly helpersIncomplete?: boolean
    readonly personWait: string | null
    readonly nobodyWaiting: boolean
    readonly replyQuestionTurn: string | null
    readonly current: CurrentWorkInTheTurn
    readonly conversation: string
  },
  before: TurnBlockSnapshot,
): { readonly extra: ExtraTurnFacts; readonly next: TurnBlockSnapshot } {
  const extra: {
    profileChanges?: readonly string[]
    helpers?: ExtraTurnFacts['helpers']
    nobodyWaiting?: boolean
    replyQuestion?: boolean
    currentWork?: CurrentWorkInTheTurn
    conversation?: string
  } = {}
  const promptUpdates = { ...before.promptUpdates }
  let baselineChanged = false
  const profileChanges: string[] = []
  const grouped = new Map<string, string[]>()
  const memoryChanges: string[] = []
  const newMemoryStores: string[] = []
  const removedMethods: string[] = []
  const updates = input.promptUpdates ?? []
  const say = (
    update: Pick<PromptUpdate, 'description' | 'text' | 'at' | 'observed' | 'untimed' | 'group'>,
  ): void => {
    const when = new Date(update.at).toISOString()
    const timing = update.observed ? `observed at ${when}` : `changed at ${when}`
    const heading = `${update.description} (${timing}).`
    if (update.group) {
      const lines = grouped.get(heading)
      if (lines === undefined) grouped.set(heading, [update.text])
      else lines.push(update.text)
    } else profileChanges.push(update.untimed ? update.text : `${heading}\n\n${update.text}`)
  }
  if (input.readCollections?.length) {
    const present = new Set(updates.map(({ key }) => key))
    for (const key of Object.keys(promptUpdates) as (keyof PromptUpdateBaseline)[]) {
      if (
        input.readCollections.some((prefix) => key !== prefix && key.startsWith(prefix)) &&
        !present.has(key)
      ) {
        const previous = promptUpdates[key]
        if (typeof previous === 'object') memoryChanges.push(`removed: \`${previous.path}\``)
        else if (key.startsWith('method:')) {
          const path = key.slice('method:'.length)
          if (input.leftOutMethods?.has(path)) {
            if (previous !== 'left-out') {
              promptUpdates[key] = 'left-out'
              baselineChanged = true
            }
            continue
          }
          removedMethods.push(`- Removed: ${path}`)
        }
        delete promptUpdates[key]
        baselineChanged = true
      }
    }
    for (const prefix of input.readCollections) {
      if (prefix === 'method:' || prefix === 'skill:' || promptUpdates[prefix] !== undefined)
        continue
      newMemoryStores.push(prefix)
      promptUpdates[prefix] = 'seen'
      baselineChanged = true
    }
  }
  for (const update of updates) {
    const seen = promptUpdates[update.key]
    if (update.key.startsWith(MEMORY_PREFIX)) {
      const path = update.text
      if (typeof seen === 'object' && seen.revision === update.revision && seen.path === path)
        continue
      promptUpdates[update.key] = { revision: update.revision, path }
      baselineChanged = true
      if (
        seen !== update.revision &&
        !newMemoryStores.some((prefix) => update.key.startsWith(prefix))
      )
        memoryChanges.push(`\`${path}\``)
      continue
    }
    if (seen === update.revision || (seen === undefined && update.empty)) continue
    promptUpdates[update.key] = update.revision
    baselineChanged = true
    say(update)
  }
  for (const text of removedMethods)
    say({ description: SAVED_METHODS, text, at: input.now, observed: true, group: true })
  for (const [heading, lines] of grouped) profileChanges.push(`${heading}\n\n${lines.join('\n')}`)
  if (memoryChanges.length > 0) {
    const paths = memoryChanges.slice(0, TURN_LIST_LINES).join(', ')
    const more = memoryChanges.length - TURN_LIST_LINES
    profileChanges.push(
      `Memory changed (observed at ${new Date(input.now).toISOString()}): ${paths}${more > 0 ? ` and ${more} more` : ''}.`,
    )
  }
  const memoryFolders = input.editableMemoryFolders ?? []
  const nudgeChecked =
    before.promptUpdates?.['memory-nudge'] === 'checked' ||
    Object.entries(before.promptUpdates ?? {}).some(
      ([key, revision]) => key.startsWith(MEMORY_PREFIX) && revision === 'seen',
    )
  if (input.editableMemoryFolders !== undefined && promptUpdates['memory-nudge'] === undefined) {
    promptUpdates['memory-nudge'] = 'checked'
    baselineChanged = true
  }
  if (memoryFolders.length > 0 && (memoryChanges.length > 0 || !nudgeChecked)) {
    const locations = memoryFolders.map((folder) => `\`${folder}\``).join(', ')
    profileChanges.push(`Fix or remove outdated memory in ${locations}.`)
  }
  if (profileChanges.length > 0) extra.profileChanges = profileChanges
  const order = (left: AHelperInTheTurn, right: AHelperInTheTurn): number =>
    Number(right.urgent) - Number(left.urgent) ||
    (left.changedAt ?? Infinity) - (right.changedAt ?? Infinity) ||
    left.givenAt - right.givenAt ||
    left.label.localeCompare(right.label)
  const eligible = input.helpers.filter((row) => row.state !== null).sort(order)
  const rows = eligible.slice(0, TURN_LIST_LINES)
  const latestFailure = new Map<string, number>()
  for (const row of rows) {
    const failure = row.providerTurnFailure
    if (failure !== undefined) {
      const latest = latestFailure.get(row.owner)
      if (latest === undefined || failure.turnOrdinal > latest)
        latestFailure.set(row.owner, failure.turnOrdinal)
    }
  }
  const diagnosed = new Set<string>()
  const helpers = {
    rows: rows.map((row) => {
      const { providerTurnFailure, ...ordinary } = row
      if (providerTurnFailure === undefined) return row
      if (
        providerTurnFailure.turnOrdinal !== latestFailure.get(row.owner) ||
        diagnosed.has(row.owner)
      )
        return ordinary
      diagnosed.add(row.owner)
      return row
    }),
    more: eligible.length - rows.length,
    ...(input.helpersIncomplete || eligible.length !== input.helpers.length
      ? { incomplete: true }
      : {}),
  }
  const given = givenWorkChanges(helpers, input.now, before.givenWork)
  if (given.helpers !== undefined) extra.helpers = given.helpers
  const due =
    input.person ||
    before.personWait === null ||
    input.personWait !== before.personWait.signature ||
    (input.personWait !== '[]' &&
      input.now - before.personWait.at > WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS)
  if (input.personWait !== null && input.nobodyWaiting && due) extra.nobodyWaiting = true
  const hint =
    input.nobodyWaiting &&
    input.replyQuestionTurn !== null &&
    input.replyQuestionTurn !== before.hintedTurn
  if (hint) extra.replyQuestion = true
  // The current work is said when the line it makes changes, and again once it has gone unsaid
  // for a while; an unchanged turn leaves it out.
  const currentWork = currentWorkLine(input.current, input.conversation)
  const currentDue =
    before.currentWork === null ||
    currentWork !== before.currentWork.signature ||
    input.now - before.currentWork.at > WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS
  if (currentDue) {
    extra.currentWork = input.current
    extra.conversation = input.conversation
  }
  return {
    extra,
    next: {
      promptUpdates: baselineChanged ? promptUpdates : before.promptUpdates,
      personWait:
        input.personWait === null
          ? before.personWait
          : due
            ? { signature: input.personWait, at: input.now }
            : before.personWait,
      hintedTurn: hint ? input.replyQuestionTurn : before.hintedTurn,
      currentWork: currentDue ? { signature: currentWork, at: input.now } : before.currentWork,
      givenWork: given.next,
    },
  }
}

function givenWorkChanges(
  helpers: NonNullable<ExtraTurnFacts['helpers']>,
  now: number,
  before: GivenWorkSnapshot | null,
): { helpers?: ExtraTurnFacts['helpers']; next: GivenWorkSnapshot | null } {
  if (helpers.incomplete) return { helpers, next: before }

  const { rows, more } = helpers
  const overflow = before?.overflow
  const overflowDue =
    overflow === undefined ||
    more !== overflow.count ||
    now - overflow.at > WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS
  // If the list fits again, show it whole: the absence of the overflow line is meaningful.
  const wholeListFits = more === 0 && (overflow?.count ?? 0) > 0
  const seen = new Map<string, { signature: string; at: number }>()
  const said = rows.filter((row) => {
    const previous = before?.rows.get(row.piece)
    const signature = JSON.stringify([
      row.label,
      row.owner,
      row.conversation,
      row.name,
      row.state,
      row.changedAt,
      row.urgent,
      row.providerTurnFailure,
    ])
    if (
      !wholeListFits &&
      !row.urgent &&
      row.providerTurnFailure === undefined &&
      previous?.signature === signature &&
      now - previous.at <= WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS
    ) {
      seen.set(row.piece, previous)
      return false
    }
    seen.set(row.piece, { signature, at: now })
    return true
  })
  const moreToSay = overflowDue ? more : 0
  return {
    helpers: said.length > 0 || moreToSay > 0 ? { rows: said, more: moreToSay } : undefined,
    next: { rows: seen, overflow: overflowDue ? { count: more, at: now } : overflow },
  }
}
