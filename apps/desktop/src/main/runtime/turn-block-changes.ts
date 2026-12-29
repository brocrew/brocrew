import type { PromptUpdateBaseline } from '../../shared/human-answer-contracts'
import type { DueReminder } from '../../shared/scheduled-work-contract'
import { sha256Hex } from '../resources/resources'
import {
  WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS,
  currentWorkLine,
  shownLines,
  type AHelperInTheTurn,
  type CurrentWorkInTheTurn,
  type ExtraTurnFacts,
  type ShownLately,
} from './what-this-app-adds-to-a-turn'

export { TURN_HELPER_OWNERS, TURN_HELPER_PIECES } from '../../shared/turn-helper-bounds'
const TURN_LIST_LINES = 5
const MEMORY_PREFIX = 'memory:'
const NOTE_PREFIX = 'note:'
export const PROMPT_SKILL_PREFIX = 'skill:'
export const SAVED_METHODS = 'Saved methods'

export type PromptCollectionPrefix = 'method:' | typeof PROMPT_SKILL_PREFIX | `memory:${string}:`

export function notePromptUpdate(note: { readonly id: string; readonly version: number }) {
  return { key: `${NOTE_PREFIX}${note.id}` as const, revision: String(note.version) }
}

export function notePromptUpdateBaseline(
  notes: readonly { readonly id: string; readonly version: number }[] | undefined,
  wholePageVersion: number,
): PromptUpdateBaseline {
  return notes === undefined
    ? { notes: String(wholePageVersion) }
    : {
        [NOTE_PREFIX]: 'seen',
        ...Object.fromEntries(
          notes.map((note) => {
            const { key, revision } = notePromptUpdate(note)
            return [key, revision]
          }),
        ),
      }
}

export function skillPromptUpdate(skill: { readonly id: string; readonly revision: string }) {
  return { key: `${PROMPT_SKILL_PREFIX}${skill.id}` as const, revision: skill.revision }
}

export function pluginPromptUpdate(section: string | null) {
  return { key: 'plugins' as const, revision: sha256Hex(Buffer.from(section ?? '')) }
}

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
  readonly shown: { readonly signature: string; readonly at: number } | null
  readonly dueReminders?: { readonly signature: string; readonly at: number } | null
}

export const EMPTY_TURN_BLOCK: TurnBlockSnapshot = {
  personWait: null,
  hintedTurn: null,
  currentWork: null,
  shown: null,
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
    /** What the conversation showed last; undefined when that could not be read. */
    readonly shown?: readonly ShownLately[]
    readonly dueReminders?: readonly DueReminder[]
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
    shown?: readonly ShownLately[]
    dueReminders?: readonly DueReminder[]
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
      if (
        prefix === 'method:' ||
        prefix === PROMPT_SKILL_PREFIX ||
        promptUpdates[prefix] !== undefined
      )
        continue
      newMemoryStores.push(prefix)
      promptUpdates[prefix] = 'seen'
      baselineChanged = true
    }
  }
  const notes = updates.filter(({ key }) => key.startsWith(NOTE_PREFIX))
  if (notes.length > 0 && promptUpdates[NOTE_PREFIX] === undefined) {
    // Until now this conversation was told whole notes pages, up to version `told`.
    const told = Number(promptUpdates.notes ?? 0)
    for (const note of notes)
      if (Number(note.revision) <= told) promptUpdates[note.key] = note.revision
      else if (note.empty) promptUpdates[note.key] = 'told as a page'
    delete promptUpdates.notes
    promptUpdates[NOTE_PREFIX] = 'seen'
    baselineChanged = true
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
  extra.helpers = {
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
  const shown = input.shown === undefined ? null : shownLines(input.shown).join('\n')
  const shownDue =
    shown !== null &&
    (shown !== (before.shown?.signature ?? '') ||
      (shown !== '' && input.now - before.shown!.at > WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS))
  if (shownDue && shown !== '') extra.shown = input.shown
  // Reminders the person has not dismissed are said when that set changes, and again once they
  // have gone unsaid for a while: one nobody dismisses is not repeated in every turn.
  const standing = (input.dueReminders ?? []).map((one) => one.id).join('|')
  const standingDue =
    standing !== '' &&
    (!before.dueReminders ||
      standing !== before.dueReminders.signature ||
      input.now - before.dueReminders.at > WHAT_IS_OPEN_IS_SAID_AGAIN_AFTER_MS)
  if (standingDue) extra.dueReminders = input.dueReminders
  return {
    extra,
    next: {
      dueReminders: standingDue
        ? { signature: standing, at: input.now }
        : standing === ''
          ? null
          : before.dueReminders,
      promptUpdates: baselineChanged ? promptUpdates : before.promptUpdates,
      personWait:
        input.personWait === null
          ? before.personWait
          : due
            ? { signature: input.personWait, at: input.now }
            : before.personWait,
      hintedTurn: hint ? input.replyQuestionTurn : before.hintedTurn,
      currentWork: currentDue ? { signature: currentWork, at: input.now } : before.currentWork,
      shown: shownDue ? { signature: shown, at: input.now } : before.shown,
    },
  }
}
