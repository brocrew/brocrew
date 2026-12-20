import type { ListedModel, ModelAndEffort, ModelList } from '../../shared/model-choice-contracts'
import type { Provider } from '@brobot2/shared'
import {
  theEffortLadder,
  theEffortWhenNoneIsNamed,
  theEffortsOf,
  theListedRow,
  theListsSpelling,
} from '../../shared/model-choice'
import { PROVIDER_NAME } from '../../shared/runtime-ipc'
import type { RailPermanence, RefusalRemedy } from '../../shared/refusals'

export const MODEL_RAILS = [
  /**
   * ⚠️ **No model was named and the provider could not be asked for its default** — not
   * signed in, the program missing, a probe that timed out — ⚑ **or, for a give naming only an
   * effort, the list was read and marks no default model to run it on.** ⛔
   * **`until-a-person-changes-it`**, as `agent-did-not-start` is priced for its mixed causes: most of
   * them clear only when a person acts, and a retryable word would send an agent round a loop that
   * cannot pass (the list is asked again at the next call all the same).
   */
  'models-unavailable',
  /**
   * The provider did not answer in time when asked for its list, and no model was named. `while-this-holds`: nothing has to change before the same call, which asks again.
   */
  'models-not-read-in-time',
  /**
   * ⚠️ **The provider the give would start on moved while its list was read** — a person changed
   * that agent's provider in that moment. ⚑ `while-this-holds`: the same give again reads the list
   * of the provider it now starts on.
   */
  'the-provider-moved-meanwhile',
] as const

export type ModelRail = (typeof MODEL_RAILS)[number]

const PERMANENCE: Readonly<Record<ModelRail, RailPermanence>> = {
  'models-unavailable': 'until-a-person-changes-it',
  'models-not-read-in-time': 'while-this-holds',
  'the-provider-moved-meanwhile': 'while-this-holds',
}

/**
 * ⚑ **425 · the act a caller may take** — only for the rails this app can retry, the same give once
 * the provider has settled or answers. ⛔ Every other rail carries none: `shared/refusals.ts`' biconditional —
 * a rail carries an act if and only if this app can retry it.
 */
const REMEDY: Readonly<Record<ModelRail, RefusalRemedy | null>> = {
  'models-unavailable': null,
  'models-not-read-in-time': 'make-the-same-call-when-this-settles',
  'the-provider-moved-meanwhile': 'make-the-same-call-when-this-settles',
}

/** The facts a model refusal carries beside its sentence (`UnavailableContext`'s rule, 100). */
export interface ModelRefusalDetail {
  readonly door?: 'give' | 'create'
  readonly provider?: Provider
  readonly effort?: string
  /** `models-unavailable`: why, in the probe's own word — absent when the list WAS read. */
  readonly why?: string
}

/** ⚑ The `341` shape every rail at a tool's door answers in — `ResourceRefusal`'s, field for field. */
export interface ModelRefusal {
  readonly outcome: 'refused'
  readonly rail: ModelRail
  readonly permanence: RailPermanence
  readonly retryable: boolean
  readonly reason: string
  readonly remedy: RefusalRemedy | null
  readonly detail: ModelRefusalDetail
}

function describeModelRail(rail: ModelRail, detail: ModelRefusalDetail): string {
  const on = detail.provider === undefined ? 'the provider' : PROVIDER_NAME[detail.provider]
  const nothing =
    detail.door === 'create'
      ? 'no agent was made'
      : detail.door === 'give'
        ? 'nothing was given'
        : 'nothing was done'
  switch (rail) {
    case 'models-unavailable':
      return detail.why === undefined
        ? `Name a model too: ${on}’s list marks no default model to run the effort ` +
            `“${detail.effort ?? '?'}” on, so ${nothing}.`
        : `Ask a person to check ${on}: it could not be asked which models it offers ` +
            `(${detail.why}), so no model was found to run the effort “${detail.effort ?? '?'}” on, ` +
            `and ${nothing}.`
    case 'models-not-read-in-time': {
      const again = detail.door === 'create' ? 'Make the agent again' : 'Give again'
      return (
        `${again} in a moment: ${on} did not answer in time when asked which models it offers, so ` +
        `no model was found to run the effort “${detail.effort ?? '?'}” on and ${nothing}. Nobody has to change anything first.`
      )
    }
    case 'the-provider-moved-meanwhile':
      return (
        `Give again: that agent’s conversations now start on ${on}, which changed while this was ` +
        `being checked, so ${nothing}.`
      )
  }
}

/** ⛔ `retryable` is DERIVED from `permanence` through one table, so the two cannot disagree. */
export function refuseModel(rail: ModelRail, detail: ModelRefusalDetail = {}): ModelRefusal {
  const permanence = PERMANENCE[rail]
  return {
    outcome: 'refused',
    rail,
    permanence,
    retryable: permanence === 'while-this-holds',
    reason: describeModelRail(rail, detail),
    remedy: REMEDY[rail],
    detail,
  }
}

/** Each provider's list as this app last read it, with a person's models; a provider not read yet is absent. */
export type ListsAsLastRead = Partial<Record<Provider, readonly ListedModel[]>>

/** How many of one provider's models a tool's description names before it leaves the rest to a refusal. */
const MODELS_A_DESCRIPTION_NAMES = 8

/**
 * The models a description names for one provider: the whole list when it is short, else the
 * provider's own models up to {@link MODELS_A_DESCRIPTION_NAMES}, and how many it leaves out.
 */
function theModelsNamed(rows: readonly ListedModel[]): {
  readonly named: readonly ListedModel[]
  readonly left: number
} {
  if (rows.length <= MODELS_A_DESCRIPTION_NAMES) return { named: rows, left: 0 }
  const named = rows
    .filter((row) => row.addedBy === 'the-provider')
    .slice(0, MODELS_A_DESCRIPTION_NAMES)
  return { named, left: rows.length - named.length }
}

const theListsIn = (lists: ListsAsLastRead): (readonly [Provider, readonly ListedModel[]])[] =>
  (Object.keys(PROVIDER_NAME) as Provider[]).flatMap((provider) => {
    const rows = lists[provider]
    return rows === undefined ? [] : [[provider, rows] as const]
  })

/**
 * The words a `model` field's description ends with: the models in each provider's list, as the
 * refusal of a model outside it names them. Empty when no list has been read.
 */
export function theModelsSaid(lists: ListsAsLastRead): string {
  const read = theListsIn(lists)
  if (read.length === 0) return ''
  let anyLeft = false
  const said = read.map(([provider, rows]) => {
    const { named, left } = theModelsNamed(rows)
    anyLeft ||= left > 0
    const ids = named.length === 0 ? 'none' : named.map((row) => row.id).join(', ')
    return `${PROVIDER_NAME[provider]}: ${ids}${left === 0 ? '' : `, and ${String(left)} more`}`
  })
  return (
    ` Models to choose from, as last read — ${said.join(' · ')}` +
    (anyLeft ? '; a model outside its list is refused with the whole list.' : '.')
  )
}

/**
 * The words an `effort` field's description ends with: the efforts each model named by
 * {@link theModelsSaid} offers, models that offer the same ones said together. Empty when no list
 * has been read.
 */
export function theEffortsSaid(lists: ListsAsLastRead): string {
  const read = theListsIn(lists)
  if (read.length === 0) return ''
  const said = read.map(([provider, rows]) => {
    const { named, left } = theModelsNamed(rows)
    const groups = new Map<string, string[]>()
    for (const row of named) {
      const efforts = theEffortsOf(row)
      const offered = efforts.length === 0 ? 'none' : efforts.join(', ')
      groups.set(offered, [...(groups.get(offered) ?? []), row.id])
    }
    const each = [...groups].map(([offered, ids]) =>
      groups.size === 1 && left === 0 ? offered : `${offered} for ${ids.join(', ')}`,
    )
    return `${PROVIDER_NAME[provider]}: ${each.length === 0 ? 'none' : each.join('; ')}`
  })
  return ` Efforts each model offers, as last read — ${said.join(' · ')}.`
}

/** ⚑ **The list as the seam reads it** — its rows, and why the provider's own are missing. */
export interface TheListAsked {
  readonly rows: readonly ListedModel[]
  readonly notAsked: ModelList['notAsked']
}

/** ⚑ **Why the provider's rows are missing, in a word** — the probe's own, for the sentence. */
function whyNotAsked(notAsked: ModelList['notAsked']): string | undefined {
  if (notAsked === null) return undefined
  return notAsked.reason === 'refused' ? notAsked.detail : notAsked.reason
}

/**
 * Whether a list that was read, and holds models, does not hold this one. A list that could not be
 * read, or is empty, judges nothing.
 */
export function aModelTheListDoesNotHold(list: TheListAsked, model: string): boolean {
  return (
    list.notAsked === null && list.rows.length > 0 && theListedRow(list.rows, model) === undefined
  )
}

/** Complete an agent’s choice using discovery for omitted values. */
export function judgeAnAgentsChoice(
  asked: { readonly model?: string; readonly effort?: string },
  provider: Provider,
  list: TheListAsked,
  /** What it would run without this choice — the conversation's own pair, or what it starts on. */
  otherwise: ModelAndEffort | null,
  door: 'give' | 'create',
):
  | { readonly ok: true; readonly chosen: ModelAndEffort }
  | { readonly ok: false; readonly refusal: ModelRefusal } {
  const model = asked.model ?? otherwise?.model
  if (model === undefined) {
    const why = whyNotAsked(list.notAsked)
    const rail =
      list.notAsked?.reason === 'refused' && list.notAsked.tooSlow === true
        ? 'models-not-read-in-time'
        : 'models-unavailable'
    return {
      ok: false,
      refusal: refuseModel(rail, {
        door,
        provider,
        ...(asked.effort === undefined ? {} : { effort: asked.effort }),
        ...(why === undefined ? {} : { why }),
      }),
    }
  }
  const row = theListedRow(list.rows, model)
  const efforts = row === undefined ? theEffortLadder(list.rows) : theEffortsOf(row)
  const carried =
    otherwise !== null && otherwise.effort !== null && efforts.includes(otherwise.effort)
      ? otherwise.effort
      : null
  const effort = asked.effort ?? carried ?? theEffortWhenNoneIsNamed(row, list.rows) ?? null
  return {
    ok: true,
    chosen: { model: row === undefined ? model : theListsSpelling(row, model), effort },
  }
}
