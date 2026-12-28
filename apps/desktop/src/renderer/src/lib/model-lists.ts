import {
  launchStanding,
  type ProviderLaunchChoices,
  type ProviderModelReadInput,
  type ProviderReadiness,
  type ResolveProviderLaunchInput,
  type ResolvedProviderLaunch,
} from '../../../shared/provider-launch'
import type {
  ListedModel,
  ModelAndEffort,
  ModelList,
  WhatAPickBecame,
} from '../../../shared/model-choice-contracts'
import { onAServer } from '@brobot2/shared'
import { shallowRef } from 'vue'
import type { EffortChoice, Provider } from '../../../shared/runtime-ipc'
import type { ClientProviderApi } from '../../../shared/client-provider-api'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import {
  judgeAgainstTheList,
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
 * Use one popover picker wherever a model is chosen: launch form and conversation settings. `modelList` supplies the provider's models followed by models the person added.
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
      /**
       * Read again, with what is held in doubt until the answer: all of it, or only the connections
       * on a sign-in.
       */
      readonly refreshing?: boolean | 'sign-ins'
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
  /**
   * Whether a changed sign-in leaves a connection in doubt until it is read. Its own list says so
   * where it is held; else the one shown, for `shownFor`, or the one read with none named.
   */
  isBeingChecked(
    provider: Provider,
    profileId: string | undefined,
    connectionId: string,
    shownFor: string | undefined,
  ): boolean
  resolve(input: ResolveProviderLaunchInput): Promise<ResolvedProviderLaunch>
  /**
   * Read one list. ⚑ Joins a read already out, and never re-asks a list the provider answered.
   * `once` (a screen warming up) re-asks nothing already held; without it (a person opening the
   * picker) a failed list is asked again. `afresh` asks this one again whatever is held. What is
   * known stays usable until the new answer; only what is not ready is being checked until then,
   * unless asked `quiet`.
   */
  read(
    provider: Provider,
    profileId?: string,
    options?: {
      readonly once?: boolean
      readonly afresh?: boolean
      readonly quiet?: boolean
      readonly connectionId?: string
    },
  ): Promise<void>
  /**
   * ⚑ **The agents subject moved** — a last pick, a default or a hand-added model: every list the
   * provider ANSWERED is read again (the host's memo answers it with no child). ⛔ A failing one is
   * not, and a failed re-read keeps the answer it had. With a provider named, what moved may be its
   * connections: a list without the provider's own models is read again for those it can offer, and
   * the provider is asked for its models once more. So is one still being read, which may bring what
   * was true before the move. What is held stays usable until the answer.
   *
   * With `leavingServers`, a server's own list is read only where `forget` put it in doubt: a
   * sign-in here is not its own, and asking it can take long. A list on a server is never waited for.
   */
  reread(provider?: Provider, options?: { readonly leavingServers?: boolean }): Promise<void>
  /**
   * Retire outstanding catalogue reads after a credential gesture. A forced reread can retain
   * successful rows for display while launch readiness waits for the current account's answer.
   * What `changed` is every profile's: the `connections`, or the provider's sign-ins alone, where
   * what is on a saved key or a server stays usable.
   */
  forget(
    profileId: string,
    options?: {
      readonly retainAnswered?: boolean
      readonly provider?: Provider
      readonly changed?: 'sign-ins' | 'connections'
    },
  ): void
  /**
   * A person's pick became the last one: the lists of its connection start on it at once, where they
   * hold it, and the list read with none named moves to that connection. A read under way that can
   * be from before does not take it back.
   */
  picked(pick: PickedModel): void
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
  /** Whether a connection is one of its provider's built-in ones, which share one catalogue. */
  isBuiltIn: (provider: Provider, connectionId: string) => boolean,
  signInOf: SignInFacts = ownSignInFacts(),
  /** Whether a connection runs on the program's own sign-in here; undefined until known. */
  signsIn: (provider: Provider, connectionId: string) => boolean | undefined = () => undefined,
): ModelLists {
  const lists = shallowRef<Readonly<Record<string, HeldList>>>({})
  /** What each read supplied, and the sign-in ticket it was asked under. */
  const choices = new Map<
    string,
    {
      readonly supplied: Omit<ProviderLaunchChoices, 'list'>
      readonly ticket: number | null
      readonly connectionId?: string
    }
  >()
  const asked = new Map<string, ProviderModelReadInput>()
  const inFlight = new Map<string, Promise<void>>()
  /** Where a pick moved a list read with no connection named, until an answer says the same. */
  const movedTo = new Map<string, string>()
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
  const catalogueKey = (provider: Provider, connectionId?: string): string => {
    const own =
      connectionId === undefined || isBuiltIn(provider, connectionId) ? undefined : connectionId
    return own === undefined ? provider : JSON.stringify([provider, own])
  }

  /** Whether a connection is a server, as any list that names it says. */
  function isAServer(connectionId: string | undefined): boolean {
    return Object.values(lists.value).some(
      (held) =>
        held.state === 'answered' &&
        onAServer(held.connections?.find(({ id }) => id === connectionId)),
    )
  }

  /** Whether a changed sign-in leaves this connection in doubt until the held list is read again. */
  function isInDoubt(
    provider: Provider,
    held: HeldList | null,
    connectionId: string | undefined,
  ): boolean {
    return (
      held?.state === 'answered' &&
      held.refreshing === 'sign-ins' &&
      (connectionId === undefined || signsIn(provider, connectionId) !== false)
    )
  }

  function put(key: string, next: HeldList): void {
    lists.value = { ...lists.value, [key]: next }
  }

  function heldFor(provider: Provider, profileId?: string, connectionId?: string): HeldList | null {
    return lists.value[keyOf(provider, profileId, connectionId)] ?? null
  }

  function ask(
    provider: Provider,
    profileId: string | undefined,
    connectionId?: string,
    quiet = false,
  ): Promise<void> {
    const key = keyOf(provider, profileId, connectionId)
    const slot = key
    const running = inFlight.get(key)
    if (running !== undefined) return running
    const scope = catalogueKey(provider, connectionId)
    const ticket = tickets.get(scope) ?? 0
    const ours = (): boolean => (tickets.get(scope) ?? 0) === ticket
    const issuedRoute = connectionId ?? choices.get(key)?.supplied.defaultConnectionId
    const signIn =
      issuedRoute === undefined
        ? null
        : signInOf({ provider, profileId: profileOf(profileId), connectionId: issuedRoute })
    const signInTicket = signIn === null ? null : ticketFor(signIn)
    asked.set(key, {
      provider,
      ...(profileId === undefined ? {} : { profileId }),
      ...(connectionId === undefined ? {} : { connectionId }),
    })
    // Keep the last answer visible while its replacement is pending.
    const previous = lists.value[slot]
    if (previous?.state !== 'answered') put(slot, { state: 'asking' })
    else if (!quiet) {
      const now = standingNow(provider, profileId, previous.list, connectionId)
      if (now === null || previous.why !== undefined) put(slot, { ...previous, refreshing: true })
      else if (now.ready === false)
        put(slot, { ...previous, refreshing: previous.refreshing || 'sign-ins' })
    }
    const read = async (): Promise<void> => {
      const before = lists.value[slot]
      const pickBefore = before?.state === 'answered' ? before.list.lastPicked : null
      try {
        const resolved = await bridge().providerLaunchChoices({
          provider,
          ...(profileId === undefined ? {} : { profileId }),
          ...(connectionId === undefined ? {} : { connectionId }),
        })
        if (ours()) {
          const expected = movedTo.get(key)
          movedTo.delete(key)
          // Can be from before the pick that moved this list: asked once more, then taken as it is.
          if (expected !== undefined && resolved.defaultConnectionId !== expected)
            return await read()
          const { connections, ...facts } = resolved
          const now = lists.value[slot]
          const pickNow = now?.state === 'answered' ? now.list.lastPicked : pickBefore
          const list =
            pickNow === pickBefore ? resolved.list : { ...resolved.list, lastPicked: pickNow }
          const answeredRoute = connectionId ?? resolved.defaultConnectionId
          const answeredAuth =
            connectionId === undefined
              ? connections?.find((row) => row.id === answeredRoute)?.auth
              : resolved.auth
          const published =
            signIn !== null &&
            signInTicket !== null &&
            issuedRoute === answeredRoute &&
            answeredAuth !== undefined
          if (published) observe(signIn, signInTicket, answeredAuth)
          const auth = answeredAuth ?? resolved.auth
          choices.set(key, {
            supplied: {
              ...facts,
              auth,
              ...(connectionId === undefined && answeredAuth !== undefined
                ? launchStanding(auth, list.notAsked)
                : {}),
            },
            ticket: published ? signInTicket : null,
            ...(answeredRoute === undefined ? {} : { connectionId: answeredRoute }),
          })
          put(slot, {
            state: 'answered',
            list,
            ...(connections === undefined ? {} : { connections }),
          })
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
    connectionId?: string,
  ): ProviderLaunchChoices | null {
    const read = choices.get(keyOf(provider, profileId, connectionId))
    if (read === undefined) return null
    const route = connectionId ?? read.connectionId
    const fact = signInOf({
      provider,
      profileId: profileOf(profileId),
      ...(route === undefined ? {} : { connectionId: route }),
    })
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
    if (asked.has(key)) await ask(provider, profileId, connectionId, true)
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
        (held.state === 'answered' && held.refreshing === true) ||
        isInDoubt(provider, held, connectionId ?? choices.get(key)?.connectionId)
      )
        return { state: 'pending' }
      if (held.state === 'unread' || held.why !== undefined)
        return { state: 'settled', ready: null, reason: held.why ?? null }
      const now = standingNow(provider, profileId, held.list, connectionId)
      if (now === null) return { state: 'settled', ready: null, reason: null }
      return { state: 'settled', ready: now.ready, reason: now.reason ?? null }
    },
    isBeingChecked(provider, profileId, connectionId, shownFor) {
      const own = heldFor(provider, profileId, connectionId)
      const read =
        own?.state === 'answered'
          ? [own]
          : [heldFor(provider, profileId, shownFor), heldFor(provider, profileId)]
      return read.some((held) => isInDoubt(provider, held, connectionId))
    },
    resolve(input) {
      return bridge().resolveProviderLaunch(input)
    },
    choices(provider, profileId, connectionId) {
      const held = heldFor(provider, profileId, connectionId)
      if (held?.state !== 'answered' || held.refreshing === true) return null
      const facts = standingNow(provider, profileId, held.list, connectionId)
      if (facts === null) return null
      return {
        ...facts,
        ...(isInDoubt(provider, held, connectionId ?? facts.defaultConnectionId)
          ? { ready: null, reason: undefined }
          : {}),
        ...(held.connections === undefined ? {} : { connections: held.connections }),
      }
    },
    read(provider, profileId, options) {
      const connectionId = options?.connectionId
      const key = keyOf(provider, profileId, connectionId)
      const running = inFlight.get(key)
      const held = heldFor(provider, profileId, connectionId)
      // What is known is enough, though it is being read again.
      if (
        options?.once === true &&
        options.afresh !== true &&
        held?.state === 'answered' &&
        held.refreshing !== true
      )
        return Promise.resolve()
      if (running !== undefined) return running
      if (options?.afresh === true) return ask(provider, profileId, connectionId, options.quiet)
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
    async reread(provider, options) {
      await Promise.all(
        [...asked.values()]
          .filter((parts) => {
            if (provider !== undefined && parts.provider !== provider) return false
            const held = heldFor(parts.provider, parts.profileId, parts.connectionId)
            if (
              options?.leavingServers &&
              held?.state === 'answered' &&
              !held.refreshing &&
              isAServer(parts.connectionId)
            )
              return false
            return held?.state === 'asking'
              ? provider !== undefined || held.refreshing === true
              : held?.state === 'answered' &&
                  (held.refreshing ||
                    (held.why === undefined &&
                      (provider !== undefined || held.list.notAsked === null)))
          })
          .map((parts) => {
            const { provider, profileId, connectionId } = parts
            const going = askAfresh(provider, profileId, connectionId)
            const route =
              connectionId ?? choices.get(keyOf(provider, profileId, connectionId))?.connectionId
            return isAServer(route) ? undefined : going
          }),
      )
    },
    forget(profileId, options) {
      const reached = [...asked].filter(
        ([, parts]) =>
          (options?.provider === undefined || options.provider === parts.provider) &&
          !(options?.changed === 'sign-ins' && isAServer(parts.connectionId)),
      )
      for (const scope of new Set(
        reached.map(([, parts]) => catalogueKey(parts.provider, parts.connectionId)),
      )) {
        tickets.set(scope, (tickets.get(scope) ?? 0) + 1)
      }
      for (const [key] of reached) inFlight.delete(key)
      const next = { ...lists.value }
      for (const [key, parts] of reached) {
        const slot = key
        const held = next[slot]
        if (options?.changed !== undefined && held?.state === 'answered') {
          const all = options.changed === 'connections' || held.refreshing === true
          next[slot] = { ...held, refreshing: all || 'sign-ins' }
          continue
        }
        if (profileOf(parts.profileId) !== profileId && held?.state !== 'asking') {
          if (held?.state === 'answered' && held.refreshing === true)
            next[slot] = { ...held, refreshing: false }
          continue
        }
        if (options?.retainAnswered) {
          // Any answer keeps its connection rows: a screen judges what can be picked on them.
          if (held?.state === 'answered') {
            next[slot] = { ...held, refreshing: true }
          } else {
            choices.delete(key)
            next[slot] = { state: 'asking', refreshing: true }
          }
          continue
        }
        delete next[slot]
        choices.delete(key)
        inFlight.delete(key)
        asked.delete(key)
      }
      lists.value = next
    },
    picked(pick) {
      const { provider, connectionId, model, effort } = pick
      if (connectionId === undefined) return
      const lastPicked = { model, effort }
      const next = { ...lists.value }
      const on = [...asked].filter(([, parts]) => parts.provider === provider)
      for (const [key, parts] of on) {
        const held = next[key]
        if (
          (parts.connectionId ?? choices.get(key)?.connectionId) === connectionId &&
          held?.state === 'answered' &&
          judgeAgainstTheList(held.list.models, lastPicked) === null
        )
          next[key] = { ...held, list: { ...held.list, lastPicked } }
      }
      for (const [key, parts] of on) {
        const held = next[key]
        if (parts.connectionId !== undefined || held?.state !== 'answered') continue
        if (choices.get(key)?.connectionId === connectionId) continue
        movedTo.set(key, connectionId)
        const named = keyOf(provider, parts.profileId, connectionId)
        const there = next[named]
        const supplied = choices.get(named)
        if (there?.state === 'answered' && supplied !== undefined) {
          next[key] = there
          choices.set(key, supplied)
        } else {
          // Its models are not known here: nothing is started on it until they are read.
          next[key] = { ...held, refreshing: true }
          choices.delete(key)
        }
      }
      lists.value = next
      // A list that waits for an answer has one on its way.
      for (const [key, { profileId }] of on) {
        const held = next[key]
        if (movedTo.has(key) && held?.state === 'answered' && held.refreshing && !inFlight.has(key))
          void ask(provider, profileId, undefined, true)
      }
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

/** “a Codex”, “an OpenCode”. */
export function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`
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
 * *"none"*. ⚑ A model with no row offers the provider's whole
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

/** A pick, unless the list says its model cannot work here. */
export function ifUsable<Held extends ModelAndEffort>(
  pick: Held | null,
  choices: ProviderLaunchChoices | null,
): Held | null {
  if (pick === null) return null
  return theListedRow(choices?.list.models ?? [], pick.model)?.unusable === undefined ? pick : null
}

/** The applicable last pick for the connection whose list was read. */
export function theFormStartsOn(choices: ProviderLaunchChoices | null): ModelAndEffort | null {
  return ifUsable(choices?.list.lastPicked ?? null, choices)
}

/** Send the current pick or the last pick shown on the form. */
export function theFormSends(
  choices: LaunchChoices,
  supplied: ProviderLaunchChoices | null,
): ModelAndEffort | null {
  const model = choices.model.trim()
  if (model !== '') {
    const effort = choices.reasoningEffort === '' ? null : choices.reasoningEffort
    return ifUsable({ model, effort }, supplied)
  }
  return theFormStartsOn(supplied)
}

/**
 * 🔴 **A person's pick in a conversation**, sent as one press: the host sets the model, then the
 * effort where it differs, and a later press overtakes this one. The model is always sent, even when
 * it already runs, so the pick becomes the last pick.
 *
 * ⚑ A refusal is the conversation's own error line, where every conversation command's refusal goes.
 *
 * ⚑ **D-048 · it answers what the pick became** — `undefined` where nothing answered.
 */
export async function pickInAConversation(
  store: Pick<SessionStore, 'setSessionSetting'>,
  sessionId: string,
  pick: PickedModel,
  refusals: 'record' | 'throw' = 'record',
  /** Told of a pick that became the last one, so that the next conversation starts on it. */
  lists?: Pick<ModelLists, 'picked'>,
): Promise<WhatAPickBecame | null | undefined> {
  const body = {
    kind: 'model',
    value: pick.model,
    ...(pick.effort === null ? {} : { effort: pick.effort }),
    ...(pick.connectionId === undefined ? {} : { connectionId: pick.connectionId }),
  } as const
  // 'throw' asks the store to throw this call's refusal; 'record' leaves it on the record.
  const became = await (refusals === 'throw'
    ? store.setSessionSetting(sessionId, body, 'throw')
    : store.setSessionSetting(sessionId, body))
  if (became?.theLastPick === true) lists?.picked(pick)
  return became
}
/** What a person's pick in a conversation changed: this conversation, and nothing else of the agent. */
export const WHAT_A_PICK_CHANGED = 'This conversation only.'
