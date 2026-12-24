import { OFFERED_PROVIDERS } from '@brobot2/shared'
import { PROVIDER_NAME } from '../../shared/runtime-ipc'
import type { ConnectionView } from '../../shared/connection-views'

/** The connections agents are told of; one of a provider this build does not offer is left out. */
export function connectionsOffered(views: readonly ConnectionView[]): readonly ConnectionView[] {
  return views.filter((one) => OFFERED_PROVIDERS.includes(one.provider))
}

/** A connection and the models its list holds: name (id): the ids, or none. */
export function connectionModelsSaid(
  one: Pick<ConnectionView, 'id' | 'name'>,
  models: readonly { readonly id: string }[],
): string {
  return `${one.name} (${one.id}): ${models.map((row) => row.id).join(', ') || 'none'}`
}

/** A connection as one agent reads it. */
export interface ConnectionForAgents extends ConnectionView {
  /** The reading agent's own conversation runs on it. */
  readonly isTheReaders?: true
  /** Its server could not be reached just now; absent where that is not known. */
  readonly cannotBeReached?: true
}

export function connectionNeedsAttention({ status }: Pick<ConnectionView, 'status'>): boolean {
  return status.state === 'absent' || status.state === 'stale'
}

/**
 * The connections an agent can name, one label each: name (id, provider). Where each one is, is
 * said once any of them is on a server. A status is said only where something is wrong.
 */
export function connectionsSaid(views: readonly ConnectionForAgents[]): readonly string[] {
  const saysWhere = views.some((one) => one.host !== undefined)
  return views.map((one) => {
    const notes = [
      one.id,
      PROVIDER_NAME[one.provider],
      saysWhere && (one.host === undefined ? 'on this computer' : `on server ${one.host}`),
      one.isTheReaders && 'you run on it',
      one.cannotBeReached && "can't be reached",
      connectionNeedsAttention(one) && 'needs attention',
    ]
    return `${one.name} (${notes.filter(Boolean).join(', ')})`
  })
}

/** The same labels as a sentence, for a refusal and the profile list. */
export function theConnectionsSaid(views: readonly ConnectionForAgents[]): string {
  return views.length === 0 ? '' : ` Connections you can use: ${connectionsSaid(views).join('; ')}.`
}
