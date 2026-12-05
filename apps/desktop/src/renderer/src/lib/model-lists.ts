<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
import {
  launchStanding,
  type ProviderLaunchChoices,
  type ProviderReadiness,
  type ResolveProviderLaunchInput,
  type ResolvedProviderLaunch,
=======
import { additionalConnectionId } from '@brobot2/shared/provider-connections'
import type {
  ProviderLaunchChoices,
  ProviderModelReadInput,
  ProviderReadiness,
  ResolveProviderLaunchInput,
  ResolvedProviderLaunch,
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
} from '../../../shared/provider-launch'
import type {
  ListedModel,
  ModelAndEffort,
  ModelList,
  WhatAPickBecame,
} from '../../../shared/model-choice-contracts'
import { shallowRef } from 'vue'
import type { EffortChoice, Provider } from '../../../shared/runtime-ipc'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import {
  sameModel,
  theEffortLadder,
  theEffortWhenNoneIsNamed,
  theListedRow,
} from '../../../shared/model-choice'
import type { LaunchChoices } from './launch-choices'
import { readableError } from './session-record'
import { observe, ownSignInFacts, ticketFor, type SignInFacts } from './sign-in-gesture'
import type { SessionStore } from './session-store'

/**
 * # 🔴 UI-012 · the lists the one model picker reads, and the window's one holder of them
 *
 * Use one popover picker wherever a model is chosen: launch form, conversation settings and agent sheet. `modelList` supplies the provider's models followed by models the person added.
 *
 * Every screen uses the answer held for its provider, profile and connection. Hand-added models
 * are shared by the provider's profiles and a model edit refreshes their held lists.
 *
 * ## ⚠️ A list read is a probe, and a probe is a LAUNCH
 *
 * ⚑ The host memoizes catalogue answers, so a GOOD list is re-read at no cost — that
 * is what {@link ModelLists.reread} does when the agents subject moves (a last pick, a default, a
 * hand-added model). ⛔ **A FAILED list is asked again only on a person's press** — the host
 * re-probes a cached failure once — and never on a roster change, which would be one child per
 * change.
 *
 * ## ⛔ No provider is named here
 *
 * Presentation receives the provider's supplied name; nothing compares one to a literal
 * (`provider-neutrality.test.ts`).
 */

/** ⚑ **What a person picks** — a provider's model and the effort it runs at (`null`: none to name). */
export interface PickedModel {
  readonly provider: Provider
  readonly connectionId?: string
  readonly model: string
  readonly effort: string | null
}

/**
 * ⚑ **What the window holds for one list** — the read in flight, its answer, or why the read itself
 * threw (a quit's refusal, a missing person). ⚠️ An ANSWER may still say why the provider's own rows
 * are missing (`ModelList.notAsked`): that is the host's fact, and this is the window's.
 */
type HeldList =
  | { readonly state: 'asking'; readonly refreshing?: true }
  | {
      readonly state: 'answered'
      readonly list: ModelList
      readonly connections?: ProviderLaunchChoices['connections']
      readonly refreshing?: boolean
      readonly why?: string
    }
  | { readonly state: 'unread'; readonly why: string }

export interface ModelLists {
  /** What is held for one connection's list in one profile — `null`: nobody asked yet. */
  held(provider: Provider, profileId?: string, connectionId?: string): HeldList | null
  choices(
    provider: Provider,
    profileId?: string,
    connectionId?: string,
  ): ProviderLaunchChoices | null
  readiness(provider: Provider, profileId?: string, connectionId?: string): ProviderReadiness
  resolve(input: ResolveProviderLaunchInput): Promise<ResolvedProviderLaunch>
  /**
   * Read one list. ⚑ Joins a read already out, and never re-asks a list the provider answered.
   * `once` (a screen warming up) re-asks nothing already held; without it (a person opening the
   * picker) a failed list is asked again.
   */
  read(
    provider: Provider,
    profileId?: string,
    options?: { readonly once?: boolean; readonly connectionId?: string },
  ): Promise<void>
  /**
   * ⚑ **The agents subject moved** — a last pick, a default or a hand-added model: every list the
   * provider ANSWERED is read again (the host's memo answers it with no child). ⛔ A failing one is
   * not, and a failed re-read keeps the answer it had.
   */
  reread(provider?: Provider): Promise<void>
  /**
   * Retire outstanding catalogue reads after a credential gesture. A forced reread can retain
   * successful rows for display while launch readiness waits for the current account's answer.
   */
  forget(
    profileId: string,
    options?: { readonly retainAnswered?: boolean; readonly provider?: Provider },
  ): void
  /** ⚑ Add a model to a provider's list by hand — `null`, or the door's words. */
  add(provider: Provider, model: string): Promise<string | null>
  /** ⚑ Take a hand-added model off a provider's list — `null`, or the door's words. */
  remove(provider: Provider, model: string): Promise<string | null>
}

/** The supplied read, selection and model-edit operations the holder reaches. */
type ListDoors = Pick<
  ClientProviderApi,
  'providerLaunchChoices' | 'resolveProviderLaunch' | 'addHandAddedModel' | 'deleteHandAddedModel'
>

/**
 * ⚑ **The holder, over a bridge it asks for only when it reads** — a thunk, so a server render that
 * draws the picker's face never reaches `window` (`useAgentStore`'s rule). Readiness follows
 * `signInOf`: each read's sign-in answer goes there, and a newer one from any surface wins.
 */
export function createModelLists(
  bridge: () => ListDoors,
  signInOf: SignInFacts = ownSignInFacts(),
): ModelLists {
  const lists = shallowRef<Readonly<Record<string, HeldList>>>({})
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
  /** What each read supplied, and the sign-in ticket it was asked under. */
  const choices = new Map<
    string,
    { readonly supplied: Omit<ProviderLaunchChoices, 'list'>; readonly ticket: number }
  >()
  const asked = new Map<string, { readonly provider: Provider; readonly profileId?: string }>()
=======
  const choices = new Map<string, Omit<ProviderLaunchChoices, 'list'>>()
  const asked = new Map<string, ProviderModelReadInput>()
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
  const inFlight = new Map<string, Promise<void>>()
  // A sign-in change invalidates outstanding reads for the affected connection.
  const tickets = new Map<string, number>()

  const profileOf = (profileId: string | undefined): string => profileId ?? DEFAULT_PROFILE_ID
  const keyOf = (
    provider: Provider,
    profileId: string | undefined,
    connectionId?: string,
  ): string =>
    connectionId === undefined
      ? `${provider}:${profileOf(profileId)}`
      : JSON.stringify([provider, profileOf(profileId), connectionId])
  /**
   * The model rows a provider's two built-in connections share, in one profile: one provider
   * answers both with the same models, so the newest answer of either is the rows of both. ⛔ Only
   * the rows are shared. What was asked, what is refreshing, what failed and what is ready stay
   * with the connection asked, so a read on one never changes what the other settled on.
   */
  const builtInRows = shallowRef<Readonly<Record<string, ModelList['models']>>>({})
  const sharesRows = (provider: Provider, connectionId?: string): boolean =>
    connectionId !== undefined && additionalConnectionId(provider, connectionId) === undefined
  const rowsKey = (provider: Provider, profileId: string | undefined): string =>
    keyOf(provider, profileId, 'built-in')
  const catalogueKey = (provider: Provider, connectionId?: string): string => {
    const own = additionalConnectionId(provider, connectionId)
    return own === undefined ? provider : JSON.stringify([provider, own])
  }

  function put(key: string, next: HeldList): void {
    lists.value = { ...lists.value, [key]: next }
  }

  function heldFor(provider: Provider, profileId?: string, connectionId?: string): HeldList | null {
    const held = lists.value[keyOf(provider, profileId, connectionId)] ?? null
    const shared = sharesRows(provider, connectionId)
      ? builtInRows.value[rowsKey(provider, profileId)]
      : undefined
    return held?.state === 'answered' && shared !== undefined
      ? { ...held, list: { ...held.list, models: shared } }
      : held
  }

  function ask(
    provider: Provider,
    profileId: string | undefined,
    connectionId?: string,
  ): Promise<void> {
    const key = keyOf(provider, profileId, connectionId)
    const slot = key
    const running = inFlight.get(key)
    if (running !== undefined) return running
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
    const ticket = tickets.get(provider) ?? 0
    const ours = (): boolean => (tickets.get(provider) ?? 0) === ticket
    const signIn = signInOf({ provider, profileId: profileOf(profileId) })
    const signInTicket = ticketFor(signIn)
    asked.set(key, profileId === undefined ? { provider } : { provider, profileId })
=======
    const scope = catalogueKey(provider, connectionId)
    const ticket = tickets.get(scope) ?? 0
    const ours = (): boolean => (tickets.get(scope) ?? 0) === ticket
    asked.set(key, {
      provider,
      ...(profileId === undefined ? {} : { profileId }),
      ...(connectionId === undefined ? {} : { connectionId }),
    })
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
    // Keep the last answer visible while its replacement is pending.
    const previous = lists.value[slot]
    if (previous?.state !== 'answered') put(slot, { state: 'asking' })
    else lists.value = { ...lists.value, [slot]: { ...previous, refreshing: true } }
    const read = async (): Promise<void> => {
      try {
        const resolved = await bridge().providerLaunchChoices({
          provider,
          ...(profileId === undefined ? {} : { profileId }),
          ...(connectionId === undefined ? {} : { connectionId }),
        })
        if (ours()) {
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
          const { list, ...facts } = resolved
          observe(signIn, signInTicket, resolved.auth)
          choices.set(key, { supplied: facts, ticket: signInTicket })
          put(key, { state: 'answered', list })
=======
          const { list, connections, ...facts } = resolved
          choices.set(key, facts)
          put(slot, {
            state: 'answered',
            list,
            ...(connections === undefined ? {} : { connections }),
          })
          if (sharesRows(provider, connectionId) && list.notAsked === null)
            builtInRows.value = {
              ...builtInRows.value,
              [rowsKey(provider, profileId)]: list.models,
            }
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
        }
      } catch (error) {
        // A failed refresh retains rows without retaining launch readiness.
        if (ours()) {
          const held = lists.value[slot]
          if (held?.state === 'answered') {
            choices.delete(key)
            lists.value = {
              ...lists.value,
              [slot]: { ...held, refreshing: false, why: readableError(error) },
            }
          } else put(slot, { state: 'unread', why: readableError(error) })
        }
      }
    }
    const going: Promise<void> = read().finally(() => {
      if (inFlight.get(key) === going) inFlight.delete(key)
    })
    inFlight.set(key, going)
    return going
  }

  /**
   * What a read supplied. Once the sign-in holds an answer other than that read's own (another
   * surface asked since, or the read's check timed out), readiness is judged on the held one.
   */
  function standingNow(
    provider: Provider,
    profileId: string | undefined,
    list: ModelList,
  ): ProviderLaunchChoices | null {
    const read = choices.get(keyOf(provider, profileId))
    if (read === undefined) return null
    const fact = signInOf({ provider, profileId: profileOf(profileId) })
    if (fact.observed === read.ticket || fact.auth === null) return { ...read.supplied, list }
    const standing = launchStanding(fact.auth, list.notAsked)
    return { ...read.supplied, list, auth: fact.auth, reason: undefined, ...standing }
  }

  /** ⚑ Asked again AFTER a read already out, so an answer from before a write is not the last word. */
  async function askAfresh(
    provider: Provider,
    profileId: string | undefined,
    connectionId?: string,
  ): Promise<void> {
    const key = keyOf(provider, profileId, connectionId)
    await inFlight.get(key)
    if (asked.has(key)) await ask(provider, profileId, connectionId)
  }

  /** ⚑ Every held list of one provider, read again — hand-added models are per provider. */
  async function rereadProvider(provider: Provider): Promise<void> {
    await Promise.all(
      [...asked.values()]
        .filter((parts) => parts.provider === provider)
        .map((parts) => askAfresh(parts.provider, parts.profileId, parts.connectionId)),
    )
  }

  return {
    held(provider, profileId, connectionId) {
      return heldFor(provider, profileId, connectionId)
    },
    readiness(provider, profileId, connectionId) {
      const key = keyOf(provider, profileId, connectionId)
      const held = lists.value[key]
      if (
        held === undefined ||
        held.state === 'asking' ||
        (held.state === 'answered' && held.refreshing)
      )
        return { state: 'pending' }
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
      if (held.state === 'unread') return { state: 'settled', ready: null, reason: held.why }
      const now = standingNow(provider, profileId, held.list)
      if (now === null) return { state: 'settled', ready: null, reason: null }
      return { state: 'settled', ready: now.ready, reason: now.reason ?? null }
=======
      if (held.why !== undefined) return { state: 'settled', ready: null, reason: held.why }
      const supplied = choices.get(key)
      if (supplied === undefined) return { state: 'settled', ready: null, reason: null }
      return { state: 'settled', ready: supplied.ready, reason: supplied.reason ?? null }
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
    },
    resolve(input) {
      return bridge().resolveProviderLaunch(input)
    },
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
    choices(provider, profileId) {
      const held = heldFor(provider, profileId)
      return held?.state === 'answered' && !held.refreshing
        ? standingNow(provider, profileId, held.list)
=======
    choices(provider, profileId, connectionId) {
      const key = keyOf(provider, profileId, connectionId)
      const held = heldFor(provider, profileId, connectionId)
      const facts = choices.get(key)
      return held?.state === 'answered' && !held.refreshing && facts !== undefined
        ? {
            ...facts,
            list: held.list,
            ...(held.connections === undefined ? {} : { connections: held.connections }),
          }
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
        : null
    },
    read(provider, profileId, options) {
      const connectionId = options?.connectionId
      const key = keyOf(provider, profileId, connectionId)
      const running = inFlight.get(key)
      if (running !== undefined) return running
      const now = heldFor(provider, profileId, connectionId)
      if (
        now?.state === 'answered' &&
        now.why === undefined &&
        now.list.notAsked === null &&
        choices.has(key)
      )
        return Promise.resolve()
      if (options?.once === true && now !== null) return Promise.resolve()
      return ask(provider, profileId, connectionId)
    },
    async reread(provider) {
      await Promise.all(
        [...asked.values()]
          .filter((parts) => {
            if (provider !== undefined && parts.provider !== provider) return false
            const held = heldFor(parts.provider, parts.profileId, parts.connectionId)
            return held?.state === 'asking'
              ? held.refreshing === true
              : held?.state === 'answered' &&
                  (held.refreshing || (held.why === undefined && held.list.notAsked === null))
          })
          .map(({ provider, profileId, connectionId }) =>
            askAfresh(provider, profileId, connectionId),
          ),
      )
    },
    forget(profileId, options) {
      for (const scope of new Set(
        [...asked.values()]
          .filter((parts) => options?.provider === undefined || options.provider === parts.provider)
          .map((parts) => catalogueKey(parts.provider, parts.connectionId)),
      )) {
        tickets.set(scope, (tickets.get(scope) ?? 0) + 1)
      }
      for (const [key, parts] of asked)
        if (options?.provider === undefined || options.provider === parts.provider)
          inFlight.delete(key)
      const next = { ...lists.value }
      for (const [key, parts] of asked) {
        if (options?.provider !== undefined && options.provider !== parts.provider) continue
        const slot = key
        const held = next[slot]
        if (profileOf(parts.profileId) !== profileId && held?.state !== 'asking') {
          if (held?.state === 'answered' && held.refreshing)
            next[slot] = { ...held, refreshing: false }
          continue
        }
        if (options?.retainAnswered) {
          if (held?.state === 'answered' && held.list.notAsked === null) {
            next[slot] = { ...held, refreshing: true }
          } else {
            choices.delete(key)
            next[slot] = { state: 'asking', refreshing: true }
          }
          continue
        }
        delete next[slot]
        if (sharesRows(parts.provider, parts.connectionId)) {
          const rest = { ...builtInRows.value }
          delete rest[rowsKey(parts.provider, parts.profileId)]
          builtInRows.value = rest
        }
        choices.delete(key)
        inFlight.delete(key)
        asked.delete(key)
      }
      lists.value = next
    },
    async add(provider, model) {
      try {
        await bridge().addHandAddedModel({ provider, model: model.trim() })
      } catch (error) {
        return readableError(error)
      }
      await rereadProvider(provider)
      return null
    },
    async remove(provider, model) {
      try {
        await bridge().deleteHandAddedModel({ provider, model })
      } catch (error) {
        return readableError(error)
      }
      await rereadProvider(provider)
      return null
    },
  }
}

/* ------------------------------------------------------------------ what the picker draws */

/**
 * ⚑ **The mark beside a model a list no longer holds** — a deleted hand-added one, a retired one, one
 * set before the list existed. ⚠️ Kept as a row, so the control never reads as another model.
 */
export const NO_LONGER_LISTED = '(no longer listed)'

/** One row of the picker — the list's own, or the current pick it does not hold (`row: null`). */
export interface PickerRow {
  /** The id sent, verbatim. */
  readonly id: string
  readonly row: ListedModel | null
}

/**
 * ⚑ **The rows a provider's section draws** — the provider's own, then the person's (`theList`'s
 * order), and the current pick as a row of its own when the list holds no row by its id.
 */
export function thePickerRows(list: ModelList | null, current: string | null): PickerRow[] {
  const rows: PickerRow[] = (list?.models ?? []).map((row) => ({ id: row.id, row }))
  return current === null || rows.some((one) => sameModel(one.id, current))
    ? rows
    : [...rows, { id: current, row: null }]
}

/**
 * ⚑ **A model id as the list spells it** — the row whose own id is the same model (`sameModel`:
 * case and surrounding spaces aside), else the id as given. ⚠️ Not an alias's target: a row is
 * matched by its own id only, so the picker checks the row a person picked.
 */
export function inTheListsSpelling(list: ModelList | null, id: string): string {
  return list?.models.find((row) => sameModel(row.id, id))?.id ?? id
}

/**
 * ⚑ **Whether a model is NOT in a list that answered** — `false` while the provider's own rows are
 * missing (`notAsked`): then nobody knows, and the mark would be a guess.
 */
export function isNoLongerListed(list: ModelList | null, id: string): boolean {
  return list !== null && list.notAsked === null && theListedRow(list.models, id) === undefined
}

/**
 * ⚑ **The efforts a model offers, as the host reads them** — known (possibly none), or UNKNOWN: a
 * model a person added while the provider's list cannot be read offers efforts nobody knows, never
 * *"none"* (`setAgentModelAndEffort`'s reading). ⚑ A model with no row offers the provider's whole
 * ladder (`model-rails.ts`).
 */
export type EffortsOffered =
  { readonly known: true; readonly levels: readonly EffortChoice[] } | { readonly known: false }

export function theEffortsOffered(list: ModelList | null, id: string): EffortsOffered {
  if (list === null) return { known: false }
  const row = theListedRow(list.models, id)
  if (row === undefined) {
    if (list.notAsked !== null) return { known: false }
    return {
      known: true,
      levels: theEffortLadder(list.models).map((level) => ({ id: level, label: level })),
    }
  }
  if (row.addedBy === 'a-person' && list.notAsked !== null) return { known: false }
  return { known: true, levels: row.efforts ?? [] }
}

/**
 * 🔴 **The effort a draft runs at — the host's own rule**, so what the panel shows is what runs:
 * the one held, where the model offers it; else the model's own default
 * (`theEffortWhenNoneIsNamed`). ⚑ `null` — none to name (the model offers none, or nobody knows
 * which). ⛔ `undefined` — the model offers efforts and nothing names one: a person picks one.
 */
export function theDraftEffort(
  list: ModelList | null,
  id: string,
  held: string | null,
): string | null | undefined {
  const offered = theEffortsOffered(list, id)
  if (!offered.known || offered.levels.length === 0) return null
  const row = list === null ? undefined : theListedRow(list.models, id)
  // ⚑ A model of no row keeps the effort it runs at, as the host keeps it (`theSettingNamed`).
  if (row === undefined) return held
  if (held !== null && offered.levels.some((level) => level.id === held)) return held
  return theEffortWhenNoneIsNamed(row, list?.models ?? [])
}

/**
 * 🔴 **R-1 · what the new-conversation form starts on — the last pick** (`09` §8: *"last one
 * picked"*), else what the host would start BroBot on. ⚑ Shown by name, like any choice.
 */
export function theFormStartsOn(choices: ProviderLaunchChoices | null): ModelAndEffort | null {
  return choices?.defaultModel ?? null
}

/**
 * 🔴 **R-1 · what the form SENDS** — a person's pick; else the last pick, only where it is not what
 * the host would start on anyway; else nothing, and the host resolves the same pair. ⚑ So a form
 * nobody touched, with no last pick, puts exactly `{provider, profileId, approvalMode}` on the wire.
 */
export function theFormSends(
  choices: LaunchChoices,
  supplied: ProviderLaunchChoices | null,
): ModelAndEffort | null {
  const model = choices.model.trim()
  if (model !== '') {
    return { model, effort: choices.reasoningEffort === '' ? null : choices.reasoningEffort }
  }
  return supplied?.defaultModelToSend ?? null
}

/**
 * 🔴 **A person's pick in a conversation — the model, then the effort, in that order** (`09` §7).
 *
 * Always send the model command, even when the model already runs: the person's selection updates the agent default and last pick. Then set effort only if it differs from the updated record. Sending both concurrently could reorder them while the host carries or reseeds effort.
 *
 * ⚑ A refusal is the conversation's own error line, where every conversation command's refusal goes
 * — so it stops the sequence and is not said twice.
 *
 * ⚑ **D-048 · it answers what the pick became**: the last command's own answer, for the pair as it
 * then stands — `undefined` where nothing answered.
 */
export async function pickInAConversation(
  store: Pick<SessionStore, 'get' | 'setSessionSetting'>,
  sessionId: string,
  pick: PickedModel,
  refusals: 'record' | 'throw' = 'record',
): Promise<WhatAPickBecame | null | undefined> {
  // 'throw' asks the store to throw this call's refusal; 'record' leaves it on the record.
  const send = (body: Parameters<SessionStore['setSessionSetting']>[1]) =>
    refusals === 'throw'
      ? store.setSessionSetting(sessionId, body, 'throw')
      : store.setSessionSetting(sessionId, body)
  const became = await send({
    kind: 'model',
    value: pick.model,
    ...(pick.connectionId === undefined ? {} : { connectionId: pick.connectionId }),
  })
  const record = store.get(sessionId)
  // A record's refusal stops the sequence; with 'throw' a refusal has already been thrown.
  if (refusals === 'record' && (record === null || record.error !== null)) return became
  if (pick.effort === null) return became
  const settings = record?.meta?.settings
  // A later pick made while this one waited holds the model now; its effort is that pick's to set.
  const runs =
    settings?.nextConnection !== undefined
      ? settings.nextConnection.model
      : settings?.pendingModel != null
        ? settings.pendingModel.value
        : settings?.model
  if (runs != null && !sameModel(runs, pick.model)) return became
  const holds =
    settings?.nextConnection !== undefined
      ? settings.nextConnection.effort
      : settings?.pendingReasoningEffort != null
        ? (settings.pendingReasoningEffort.value ?? null)
        : (settings?.reasoningEffort ?? null)
  if (holds === pick.effort) return became
  const effort = { kind: 'reasoningEffort', value: pick.effort } as const
  const then = await send(effort)
  // ⚠️ An effort that stayed this conversation's alone does not undo a default the model already
  // made: the pair standing beyond it is still the one the model's answer named.
  if (then === undefined || (became?.itsAgentsDefault === true && then?.theLastPick !== true)) {
    return became
  }
  return then
}

/**
 * 🔴 **D-048 · what a person's pick in a conversation became**, from the host's answer — never a
 * prediction. Beyond this conversation, a pick becomes the agent's default (its new conversations
 * that name no model start on it) and the person's last pick on this provider, or it does not, and
 * the sentence says why in plain words.
 */
export function whatAPickBecameSays(became: WhatAPickBecame): string {
  return became.itsAgentsDefault ? "Also sets this agent's default." : 'This conversation only.'
}
