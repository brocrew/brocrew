import {
  CONTROLS,
  type AskedOfWindow,
  type FOR_EVERYONE,
  type WindowDid,
} from '../../../shared/asked-of-window'
import { theListedRow } from '../../../shared/model-choice'
import { useClientApi } from '../client-provider/injection'
import { recordsAFinishedPlan } from '../lib/held-provider-names'
import type { ResolveMessageLink } from '../lib/message-links'
import {
  pickInAConversation,
  theDraftEffort,
  theEffortsOffered,
  type ModelLists,
} from '../lib/model-lists'
import { LEAVE_PLAN_UNAVAILABLE, planAwaitsAGoAhead } from '../lib/plan-mode'
import { readableError, type SessionRecord } from '../lib/session-record'
import type { SessionStore } from '../lib/session-store'
import { conversationCalled, did, not } from '../lib/window-did'
import { usePause } from './usePause'
import { useSettingsForPerson } from './useSettingsForPerson'

type Control = Extract<AskedOfWindow, { kind: (typeof CONTROLS)[number] }>
type Asked<Kind extends Control['kind']> = Extract<Control, { kind: Kind }>

export const isAControl = (asked: AskedOfWindow): asked is Control =>
  CONTROLS.some((control) => control === asked.kind)

/** What each does at the top of the window, and what it says once done. */
const EVERYONE = {
  pause: { act: 'pause', says: 'Everyone is paused.' },
  resume: { act: 'resume', says: 'Everyone can go on.' },
  'stop-now': { act: 'stopTurns', says: 'Every agent is stopped, and everyone is paused.' },
  'emergency-stop': {
    act: 'endProcesses',
    says: 'Every agent is stopped, their programs are ended, and everyone is paused.',
  },
} as const satisfies Record<(typeof FOR_EVERYONE)[number], { act: string; says: string }>

/** What the window's own controls work with. */
export interface WindowControls {
  readonly store: Pick<SessionStore, 'get' | 'look' | 'forget' | 'setSessionSetting'>
  readonly lists: Pick<ModelLists, 'read' | 'held' | 'picked'>
  /** The conversation on screen, which this window keeps. */
  readonly onScreen: () => string | null
}

/** The row called this, by its id, by what it stands for or by its name in the menu. */
function called<Row extends { readonly id: string; readonly label: string }>(
  rows: readonly Row[],
  name: string,
): Row | undefined {
  const word = name.toLowerCase()
  return (
    rows.find(({ id }) => id.toLowerCase() === word) ??
    rows.find(({ label }) => label.toLowerCase() === word)
  )
}
const names = (rows: readonly { readonly label: string }[]): string =>
  rows.map(({ label }) => label).join(', ')

/** Does what the assistant is told to by what the person's own controls use. */
export function useControlsForPerson({
  resolveLink,
  store,
  lists,
  onScreen,
  openConversation,
}: WindowControls & {
  resolveLink: ResolveMessageLink
  openConversation: (target: string) => Promise<WindowDid>
}): (asked: Control) => Promise<WindowDid> {
  const client = useClientApi()
  const everyone = usePause()
  const set = useSettingsForPerson()

  /** The conversation this leads to, or why there is none. */
  async function conversation(target: string) {
    const found = await conversationCalled(resolveLink, target)
    if ('done' in found) return found
    if (!('sessionId' in found.opens)) return not('That is an agent, not a conversation.')
    return { sessionId: found.opens.sessionId, name: found.title ?? target }
  }

  /** A conversation as the window knows it. One it does not hold is read, and let go again. */
  async function asItStands(sessionId: string): Promise<SessionRecord | null> {
    const held = store.get(sessionId)
    if (held?.meta) return held
    const read = await store.look(sessionId, 'again')
    if (read === null) return null
    const record = store.get(read)
    if (onScreen() !== read) store.forget(read)
    return record
  }
  const whatItRunsOn = async (sessionId: string) => (await asItStands(sessionId))?.meta ?? null

  async function setModel(asked: Asked<'model'>): Promise<WindowDid> {
    const found = await conversation(asked.target)
    if ('done' in found) return found
    const { sessionId, name } = found
    const runs = await whatItRunsOn(sessionId)
    if (runs === null) return not(`${name} could not be read.`)
    const { provider, profileId, settings } = runs
    const connectionId = settings.nextPick?.connectionId ?? runs.connectionId
    await lists.read(provider, profileId, connectionId === undefined ? {} : { connectionId })
    const held = lists.held(provider, profileId, connectionId)
    if (held?.state !== 'answered')
      return not(`The models for ${name} could not be read. Try again in a moment.`)
    const { list } = held

    const now = settings.nextPick ?? { model: settings.model, effort: settings.reasoningEffort }
    const row =
      asked.model === ''
        ? undefined
        : (called(list.models, asked.model) ?? theListedRow(list.models, asked.model))
    if (asked.model !== '' && row === undefined)
      return not(`${name} can’t use ${asked.model}. It can use: ${names(list.models)}.`)
    if (row?.unusable !== undefined) return not(`${row.label}: ${row.unusable}`)
    const model = row?.id ?? now.model
    if (model === null) return not(`${name} has no model yet. Name one too.`)
    const label = row?.label ?? theListedRow(list.models, model)?.label ?? model

    const offered = theEffortsOffered(list, model)
    const levels = offered.known ? offered.levels : []
    const effort =
      asked.effort === ''
        ? theDraftEffort(list, model, now.effort)
        : called(levels, asked.effort)?.id
    if (effort === undefined) {
      if (levels.length > 0) return not(`Name one of these efforts for ${label}: ${names(levels)}.`)
      return not(
        offered.known ? `${label} has no efforts.` : `The efforts of ${label} could not be read.`,
      )
    }
    const picked = {
      provider,
      model,
      effort,
      ...(connectionId === undefined ? {} : { connectionId }),
    }
    await pickInAConversation(store, sessionId, picked, 'throw', lists)
    return did(
      `${name} runs on ${label}${effort === null ? '' : ` at ${effort} effort`} from its next message.`,
    )
  }

  async function planFirst({ target }: Asked<'plan-first'>): Promise<WindowDid> {
    const found = await conversation(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    const runs = await whatItRunsOn(sessionId)
    if (runs?.settings.pendingPlanMode === false)
      return not(`${name} stops planning with its next message. Try again after that.`)
    if (runs?.settings.planMode || runs?.settings.pendingPlanMode)
      return did(`${name} plans first already.`)
    await store.setSessionSetting(sessionId, { kind: 'planMode', on: true }, 'throw')
    return did(`${name} plans first from its next message.`)
  }

  /** As Leave planning over the message box. Once there is a plan, what becomes of it is their press. */
  async function leavePlanning({ target }: Asked<'leave-planning'>): Promise<WindowDid> {
    const found = await conversation(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    const record = await asItStands(sessionId)
    if (!record?.meta) return not(`${name} could not be read.`)
    const { planNeedsGoAhead, provider, settings } = record.meta
    if (!planNeedsGoAhead) {
      if (settings.pendingPlanMode === false)
        return did(`${name} stops planning with its next message already.`)
      return settings.planMode || settings.pendingPlanMode
        ? not(`${name} can’t leave planning from here. ${LEAVE_PLAN_UNAVAILABLE}`)
        : not(`${name} is not planning.`)
    }
    if (recordsAFinishedPlan(provider) !== false && planAwaitsAGoAhead(record)) {
      const { says } = await openConversation(target)
      return not(
        `${
          record.control.planCame ? `A plan waits in ${name}` : `A plan may wait in ${name}`
        }, so the person starts the work or leaves planning there. ${says}`,
      )
    }
    await client.sessions.endPlanMode({ sessionId })
    return did(`${name} no longer plans first. No plan was approved, and nothing was sent.`)
  }

  async function takeBack({ target, id }: Asked<'take-back'>): Promise<WindowDid> {
    const found = await conversation(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    await client.sessions.cancelQueuedMessage({ sessionId, messageId: id })
    return did(`Taken back. It stands in ${name}, not sent.`)
  }

  async function stopInTheBackground({ target, id }: Asked<'stop-background'>): Promise<WindowDid> {
    const found = await conversation(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    return (await client.sessions.stopBackgroundWork({ sessionId, id }))
      ? did(`${name} was asked to stop it. get_agent_status lists it for as long as it runs.`)
      : not('It was not stopped: it ended before, or it can’t be stopped from here.')
  }

  async function forEveryone(kind: (typeof FOR_EVERYONE)[number]): Promise<WindowDid> {
    const { act, says } = EVERYONE[kind]
    await everyone.act(act)
    const why = everyone.failed.value
    if (why === null) return did(says)
    return not(everyone.paused.value ? `${why} Everyone is paused.` : why)
  }

  function control(asked: Control): Promise<WindowDid> {
    if (asked.kind === 'model') return setModel(asked)
    if (asked.kind === 'plan-first') return planFirst(asked)
    if (asked.kind === 'leave-planning') return leavePlanning(asked)
    if (asked.kind === 'take-back') return takeBack(asked)
    if (asked.kind === 'stop-background') return stopInTheBackground(asked)
    if (asked.kind === 'setting') return set(asked)
    return forEveryone(asked.kind)
  }

  return async (asked) => {
    try {
      return await control(asked)
    } catch (cause) {
      return not(readableError(cause))
    }
  }
}
