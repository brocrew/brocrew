import type { Provider, ProviderResources } from '../../../shared/runtime-ipc'
import { modelField } from './model-field'
import { inTheListsSpelling, theFormStartsOn, type ModelLists } from './model-lists'

/** Bytes as a person reads them: MB under a gigabyte, else GB to a tenth. */
function memoryWords(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return mb < 1024 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`
}

/** "2 agents running · 1.2 GB memory · 34% CPU", or why it can't be said. */
export function resourcesSays(
  resources: ProviderResources | null,
  paused: boolean,
  error: string | null,
): { text: string; tone: 'note' | 'warn' } {
  if (resources === null) {
    if (paused) return { text: 'Shown while BroCrew is in front.', tone: 'note' }
    return error === null ? { text: 'Reading…', tone: 'note' } : { text: error, tone: 'warn' }
  }
  if (error !== null) return { text: `Couldn’t measure just now: ${error}`, tone: 'warn' }
  if (resources.running === 0) return { text: 'No agents running.', tone: 'note' }
  const count = `${resources.running} ${resources.running === 1 ? 'agent' : 'agents'} running`
  if (resources.rssBytes === null) return { text: `${count}. ${resources.reason}`, tone: 'note' }
  return {
    text: `${count} · ${memoryWords(resources.rssBytes)} memory · ${Math.round(resources.cpuPercent)}% CPU`,
    tone: 'note',
  }
}

/** The band's figures; nothing before there are any, or once measuring them has failed. */
export function resourcesInShort(
  resources: ProviderResources | null,
  error: string | null,
): string {
  if (resources === null || error !== null) return ''
  if (resources.running === 0) return 'No agents'
  const agents = `${resources.running} ${resources.running === 1 ? 'agent' : 'agents'}`
  return resources.rssBytes === null
    ? agents
    : `${agents} · ${memoryWords(resources.rssBytes)} · ${Math.round(resources.cpuPercent)}% CPU`
}

/** What the Models part says over its list: reading, updating, or why there is no list. */
export function modelListSays(input: {
  held: ReturnType<ModelLists['held']>
  refreshing: boolean
  name: string
  /** The connection these models are of reads Ready. */
  ready?: boolean
}) {
  const now = input.held
  if (now?.state === 'answered' && (input.refreshing || now.refreshing)) {
    return { message: 'Updating models…', tone: 'note' as const }
  }
  if (now === null || now.state === 'asking') return null
  const catalogue =
    now.state === 'unread'
      ? { ok: false as const, reason: 'refused' as const, detail: now.why }
      : now.list.notAsked
  if (catalogue === null) return null
  const said = modelField({ catalogue, provider: input.name, ready: input.ready })
  // The Try again button follows these words, so they don't say it as well.
  if (!('notSetUp' in said && said.notSetUp))
    return { ...said, message: said.message?.replace(/ Try again\.$/, '') ?? null }
  // This is the page a connection is set up on, so it never sends a person elsewhere.
  // A Ready connection is never told to become ready: its list just didn't load.
  if (input.ready) return { ...said, message: `Couldn't load ${input.name}'s models.`, retry: true }
  // A connection still being set up has no list yet: nothing has failed, so nothing to try again.
  return {
    ...said,
    message: 'Models show once this connection is ready.',
    tone: 'note' as const,
    detail: undefined,
    retry: false,
  }
}

/** What a new conversation on this connection starts on, in the list's own spelling. */
export function modelsStartOn(
  lists: ModelLists,
  provider: Provider,
  connectionId: string | undefined,
  name: string,
): string {
  const held = lists.held(provider, undefined, connectionId)
  const pair = theFormStartsOn(lists.choices(provider, undefined, connectionId))
  if (pair === null) return `${name}’s own default`
  const model = inTheListsSpelling(held?.state === 'answered' ? held.list : null, pair.model)
  return pair.effort === null ? model : `${model} · ${pair.effort}`
}
