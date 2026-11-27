import type { CapabilityStatus, ProviderResources } from '../../../shared/runtime-ipc'
import { modelField } from './model-field'
import type { ModelLists } from './model-lists'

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

/** What the Models part says over its list: reading, updating, or why there is no list. */
export function modelListSays(input: {
  held: ReturnType<ModelLists['held']>
  refreshing: boolean
  name: string
  signIn: CapabilityStatus
  reprovision: CapabilityStatus
}) {
  const now = input.held
  if (now?.state === 'answered' && (input.refreshing || now.refreshing)) {
    return { message: 'Updating models…', tone: 'note' as const, remedy: null }
  }
  if (now === null || now.state === 'asking') {
    return { message: `Reading ${input.name}’s models…`, tone: 'note' as const, remedy: null }
  }
  const catalogue =
    now.state === 'unread'
      ? { ok: false as const, reason: 'refused' as const, detail: now.why }
      : now.list.notAsked
  if (catalogue === null) return null
  return modelField({
    catalogue,
    profileExists: true,
    provider: input.name,
    signIn: input.signIn,
    reprovision: input.reprovision,
  })
}
