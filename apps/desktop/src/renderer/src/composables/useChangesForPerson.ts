import { watch } from 'vue'
import { CHANGES, type AskedOfWindow, type WindowDid } from '../../../shared/asked-of-window'
import { afterTheUpdateSays, type UpdateState } from '../../../shared/updates'
import type { WorkspaceOpened, WorkspaceRow } from '../../../shared/workspaces'
import { useClientApi } from '../client-provider/injection'
import type { ResolveMessageLink } from '../lib/message-links'
import { readableError } from '../lib/session-record'
import { renameThisWorkspace } from '../lib/this-workspace'
import { NO_UPDATES_HERE, stopsSays } from '../lib/update-words'
import { did, not } from '../lib/window-did'
import { useAgentChanges } from './useAgentChanges'
import { useConnectionChanges } from './useConnectionChanges'
import { useConversationFiles } from './useConversationFiles'
import { useSettingsChanges, type OpensPage } from './useSettingsChanges'
import { useUpdates } from './useUpdates'

type Change = Extract<AskedOfWindow, { kind: (typeof CHANGES)[number] }>

export const isAChange = (asked: AskedOfWindow): asked is Change =>
  CHANGES.some((change) => change === asked.kind)

/** A workspace that starts is looked at this often, for this long. */
const LOOKS_EVERY_MS = 500
const OPENS_WITHIN_MS = 60_000

const isDownloaded = (state: UpdateState | undefined) =>
  state?.kind === 'ready' || state?.kind === 'waiting-to-restart'

/** Does the rarer things the assistant is told to, with what the person's own presses use. */
export function useChangesForPerson(does: {
  readonly openPage: OpensPage
  readonly resolveLink: ResolveMessageLink
  /** Reads All conversations again where it is open. */
  readonly rereadLibrary: () => Promise<void>
}): (asked: Change) => Promise<WindowDid> {
  const changes = {
    ...useWorkspaceChanges(),
    ...useUpdateChanges(),
    ...useConnectionChanges(() => does.openPage('providers')),
    ...useSettingsChanges(does.openPage),
    ...useAgentChanges(),
    ...useConversationFiles(does),
  }
  return async (asked) => {
    try {
      return await changes[asked.kind](asked)
    } catch (cause) {
      return not(readableError(cause))
    }
  }
}

function useWorkspaceChanges() {
  const client = useClientApi()

  /** The app answers once the workspace is started; it is open once the list says so. */
  async function opened(answer: WorkspaceOpened, name: string, done: string): Promise<WindowDid> {
    if (!answer.opened) return not(answer.refusal)
    const warning = answer.warning === null ? '' : ` ${answer.warning}`
    for (const until = Date.now() + OPENS_WITHIN_MS; Date.now() < until;) {
      const rows = await client.workspaces.list().catch((): WorkspaceRow[] => [])
      if (rows.some(({ path, state }) => path === answer.path && state === 'open'))
        return did(`${done}${warning}`)
      await new Promise((next) => setTimeout(next, LOOKS_EVERY_MS))
    }
    return not(`${name} was started, but it is not known whether it is open.${warning}`)
  }

  async function open({ target }: Change): Promise<WindowDid> {
    const rows = await client.workspaces.list()
    const called = target.toLowerCase()
    const byFolder = rows.filter(({ path }) => path === target)
    const found = byFolder.length
      ? byFolder
      : rows.filter(({ name }) => name.toLowerCase() === called)
    const [row] = found
    if (row === undefined)
      return not(
        `There is no workspace called ${target}. There are: ${rows.map(({ name }) => name).join(', ')}.`,
      )
    if (found.length > 1)
      return not(
        `Several workspaces are called ${target}: ${found.map(({ path }) => path).join(', ')}.`,
      )
    if (row.isThisOne) return not(`${row.name} is the workspace this window is in.`)
    return opened(
      await client.workspaces.open(row.path),
      row.name,
      row.state === 'open'
        ? `${row.name} was open already. Its window was called to the front.`
        : `${row.name} is open in a window of its own.`,
    )
  }

  async function create({ name }: Change): Promise<WindowDid> {
    const path = await client.workspaces.folderFor(name)
    return opened(
      await client.workspaces.create({ name, path }),
      name,
      `${name} is made, and open in a window of its own.`,
    )
  }

  async function rename({ target, name }: Change): Promise<WindowDid> {
    const row = (await client.workspaces.list()).find(({ isThisOne }) => isThisOne)
    if (row === undefined) return not('The workspaces could not be read.')
    if (target !== '' && target !== row.path && target.toLowerCase() !== row.name.toLowerCase())
      return not(
        `Only the workspace this window is in can be renamed, and that is ${row.name}. Another is renamed in its own window.`,
      )
    const renamed = await renameThisWorkspace(client.workspaces, row.path, name)
    return renamed.done ? did(`${row.name} is now called ${renamed.name}.`) : not(renamed.refusal)
  }

  return { 'open-workspace': open, 'create-workspace': create, 'rename-workspace': rename }
}

function useUpdateChanges() {
  const client = useClientApi()
  const updates = useUpdates()

  /** Where the update stands once it is none of these any more. */
  function once(...passing: UpdateState['kind'][]): Promise<UpdateState | undefined> {
    return new Promise((settled) => {
      const stop = watch(
        () => updates.snapshot.value?.state,
        (state) => {
          if (state !== undefined && passing.includes(state.kind)) return
          settled(state)
          queueMicrotask(() => stop())
        },
        { immediate: true, flush: 'sync' },
      )
    })
  }

  /** Where the update stands before anything is done; read again where it was never answered. */
  async function before(): Promise<UpdateState | undefined> {
    if (updates.snapshot.value === null) await updates.refresh()
    return updates.snapshot.value?.state
  }

  function stands(state: UpdateState | undefined): WindowDid {
    switch (state?.kind) {
      case undefined:
        return not('Where the update stands could not be read.')
      case 'not-here':
        return not(NO_UPDATES_HERE[state.why])
      case 'error':
        return not(state.message)
      case 'available':
        return did(`BroCrew ${state.version} is available. It is not downloaded yet.`)
      case 'downloading':
        return did(
          `BroCrew ${state.version} is being downloaded: ${String(Math.round(state.percent))}%.`,
        )
      case 'ready':
        return did(`BroCrew ${state.version} is downloaded and ready to install.`)
      case 'waiting-to-restart':
        return did(`BroCrew restarts to update to ${state.version} once nothing is running.`)
      case 'checking':
        return not('BroCrew is still looking for a new version.')
      case 'idle':
        return state.upToDate
          ? did(`BroCrew is up to date: ${updates.snapshot.value?.version ?? ''}.`)
          : not('BroCrew has not looked for a new version yet.')
    }
  }

  async function check(): Promise<WindowDid> {
    await updates.checkNow()
    return stands(await once('checking'))
  }

  async function download(): Promise<WindowDid> {
    const state = await before()
    if (state?.kind === 'not-here') return stands(state)
    if (state === undefined || state.kind === 'idle' || state.kind === 'error')
      return not('No new version is there to download. Look for one with check-updates first.')
    await updates.download()
    const after = await once('checking', 'downloading')
    return { ...stands(after), done: isDownloaded(after) }
  }

  /** Why there is nothing to restart into, or null where there is. */
  async function nothingToInstall(): Promise<WindowDid | null> {
    const state = await before()
    if (isDownloaded(state)) return null
    const { says } = stands(state)
    return not(`${says} There is no downloaded version to restart into.`)
  }

  async function whenQuiet(): Promise<WindowDid> {
    const nothing = await nothingToInstall()
    if (nothing) return nothing
    await updates.restartWhenQuiet()
    const state = updates.snapshot.value?.state
    if (state?.kind === 'ready') return not('BroCrew did not take the restart.')
    if (state?.kind !== 'waiting-to-restart') return stands(state)
    const others = (await client.workspaces.list().catch((): WorkspaceRow[] => [])).filter(
      (row) => row.state === 'open' && !row.isThisOne,
    )
    return did(
      [
        `${stands(state).says} Your own turn counts too, so your answer still arrives.`,
        ...(state.stops.conversations.length
          ? [`It waits for now for ${state.stops.conversations.map(stopsSays).join('; ')}.`]
          : []),
        ...(others.length
          ? [`It also waits until these are quit: ${others.map(({ name }) => name).join(', ')}.`]
          : []),
        afterTheUpdateSays(
          updates.snapshot.value?.installerShows ? 'an-installer-shows' : 'it-opens-by-itself',
        ),
      ].join(' '),
    )
  }

  async function now(): Promise<WindowDid> {
    const nothing = await nothingToInstall()
    if (nothing) return nothing
    if (!updates.snapshot.value?.updateNow)
      return not(
        'On this computer BroCrew only restarts once nothing is running: that is update-when-quiet.',
      )
    await updates.restartNow()
    return did('BroCrew is closing to update.')
  }

  async function cancel(): Promise<WindowDid> {
    if ((await before())?.kind !== 'waiting-to-restart') return not('No restart was waiting.')
    await updates.cancelRestart()
    const state = updates.snapshot.value?.state
    return state?.kind === 'ready'
      ? did(`BroCrew no longer waits to restart. ${state.version} stays downloaded.`)
      : not('It was too late to take the restart back.')
  }

  return {
    'check-updates': check,
    'download-update': download,
    'update-when-quiet': whenQuiet,
    'update-now': now,
    'cancel-update': cancel,
  }
}
