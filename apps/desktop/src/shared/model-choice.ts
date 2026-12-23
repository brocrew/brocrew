import type { ListedModel, ModelAndEffort } from './model-choice-contracts'
import type { ModelChoice } from '@brobot2/runtime'
import { DEFAULT_PROFILE_ID } from './runtime-ipc'

/**
 * ⚑ **682 · whose home a list is read in for an agent with no folder of its own** — the product's
 * own identity, whose home the app may always open. ⛔ Asking in the agent's own home would create
 * its folder, and only a launch does that. ⚠️ Its login is the machine's as BroBot's home holds it.
 */
export const STAND_IN_PROFILE: string = DEFAULT_PROFILE_ID

/**
 * ⚑ **D-042 · the provider's effort ladder** — every level any of its rows offers, in the
 * provider's own order: each row's list is merged in, a level it adds placed after the one before it
 * in that row. ⚑ What a hand-added model offers ({@link theList}), and a model the list no longer
 * holds (`main/models/model-rails.ts`).
 */
export function theEffortLadder(rows: readonly ModelChoice[]): readonly string[] {
  const ladder: string[] = []
  for (const row of rows) {
    let after = -1
    for (const { id } of row.efforts ?? []) {
      const at = ladder.indexOf(id)
      if (at === -1) {
        ladder.splice(after + 1, 0, id)
        after += 1
      } else {
        after = at
      }
    }
  }
  return ladder
}

/**
 * 🔴 **D-042 · R3 — the list: the provider's rows, then each model a person added by hand** that no
 * provider row lists (by its id or what it points at).
 *
 * ⚑ **A hand-added model is never checked** (R3: no test call, nothing spent), so it offers the
 * provider's whole {@link theEffortLadder}, at the provider's default row's own default effort. ⚠️ A
 * provider that refuses it says so in its own words at the call that names it (D-039).
 */
export function theList(
  rows: readonly ModelChoice[],
  handAdded: readonly string[],
): readonly ListedModel[] {
  const ladder = theEffortLadder(rows)
  const itsDefault = rows.find((row) => row.isDefault === true)?.defaultEffort
  const theirs = rows.map((row): ListedModel => ({ ...row, addedBy: 'the-provider' }))
  const added = handAdded
    .filter((id) => theListedRow(rows, id) === undefined)
    .map((id): ListedModel => ({
      id,
      label: id,
      ...(ladder.length === 0 ? {} : { efforts: ladder.map((one) => ({ id: one, label: one })) }),
      ...(itsDefault !== undefined && ladder.includes(itsDefault)
        ? { defaultEffort: itsDefault }
        : {}),
      addedBy: 'a-person',
    }))
  return [...theirs, ...added]
}

/**
 * ⚑ **Whether two model ids name the same model, as a person types one** — letter case, and spaces
 * around the id, are no part of a model's name: Claude took `claude-opus-5-5[1M]` and reports it as
 * `claude-opus-5-5[1m]`, and every provider's own ids are lower case.
 */
export function sameModel(one: string, other: string): boolean {
  return one.trim().toLowerCase() === other.trim().toLowerCase()
}

/**
 * ⚑ **The row a model id names** — its own id first, else the alias row that points at it (Claude's
 * `opus` for `claude-opus-5-5`), each as {@link sameModel} reads them. ⚠️ What is stored and sent
 * is the list's own spelling ({@link theListsSpelling}).
 */
export function theListedRow<Row extends ModelChoice>(
  list: readonly Row[],
  id: string,
): Row | undefined {
  return (
    list.find((row) => sameModel(row.id, id)) ??
    list.find((row) => row.resolvesTo !== undefined && sameModel(row.resolvesTo, id))
  )
}

/**
 * ⚑ **The list's own spelling of a model id one of its rows names** ({@link theListedRow}): the row's
 * id, or — named as what an alias points at — that model's id as the row spells it.
 */
export function theListsSpelling(row: ModelChoice, named: string): string {
  return sameModel(row.id, named) ? row.id : (row.resolvesTo ?? row.id)
}

/**
 * ⚑ **The effort levels a row offers**, exactly. ⚠️ A row the provider left undescribed offers NONE:
 * *"the provider did not say"* is not *"it takes anything"*.
 */
export function theEffortsOf(row: ModelChoice | undefined): readonly string[] {
  return (row?.efforts ?? []).map((one) => one.id)
}

/**
 * ⚑ **The default effort a row names for itself** — `null` when it names none, as a row that offers
 * no effort never does. ⚠️ Not what a model named alone runs at: that is
 * {@link theEffortWhenNoneIsNamed}, which reads the provider's default row too.
 */
function theDefaultEffortOf(row: ModelChoice | undefined): string | null {
  return theEffortsOf(row).length === 0 ? null : (row?.defaultEffort ?? null)
}

/**
 * 🔴 **D-042 · R1 — the effort a model runs at when none is named**: its row's own default
 * ({@link theDefaultEffortOf}); else the provider's default row's own default effort, where this
 * row offers it. ⚑ **`null` only for a row that offers no effort**: there is none to name. ⛔
 * **`undefined` when the row offers efforts and nothing names one of them** — a Claude row without
 * `medium`, a Codex row without `defaultReasoningEffort`: a caller refuses rather than send an
 * unnamed default (D-042 F2).
 */
export function theEffortWhenNoneIsNamed(
  row: ModelChoice | undefined,
  list: readonly ModelChoice[],
): string | null | undefined {
  const efforts = theEffortsOf(row)
  if (efforts.length === 0) return null
  const theProviders = list.find((one) => one.isDefault === true)?.defaultEffort
  return (
    theDefaultEffortOf(row) ??
    (theProviders !== undefined && efforts.includes(theProviders) ? theProviders : undefined)
  )
}

/**
 * ⚑ **The list's verdict on a pair** — `null` when the list admits it: the model is a row of it, and
 * the effort one that row offers (`null` only for a row that offers none).
 */
export function judgeAgainstTheList(
  list: readonly ModelChoice[],
  choice: ModelAndEffort,
): 'model-not-offered' | 'effort-not-offered' | null {
  const row = theListedRow(list, choice.model)
  if (row === undefined) return 'model-not-offered'
  const efforts = theEffortsOf(row)
  if (choice.effort === null ? efforts.length > 0 : !efforts.includes(choice.effort)) {
    return 'effort-not-offered'
  }
  return null
}

const quoted = (values: readonly string[]): string => values.map((one) => `“${one}”`).join(', ')

/**
 * What the effort control asks for when a model offers efforts and none is picked: one sentence,
 * the act first.
 */
export function theEffortToPick(model: string, offered: readonly string[]): string {
  return offered.length === 0
    ? `Leave the effort out: “${model}” reports no effort levels.`
    : `Pick an effort “${model}” offers: ${quoted(offered)}.`
}

/** ⚑ **D-042 · a pair in words** — `“opus” at max effort`, or `“haiku”` for a model with none. */
export function aPairInWords(pair: ModelAndEffort): string {
  return `“${pair.model}”${pair.effort === null ? '' : ` at ${pair.effort} effort`}`
}
