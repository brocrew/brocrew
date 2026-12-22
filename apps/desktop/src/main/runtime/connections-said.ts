import { OFFERED_PROVIDERS } from '@brobot2/shared'
import { PROVIDER_NAME } from '../../shared/runtime-ipc'
import type { ConnectionView } from '../../shared/connection-views'

/** The connections agents are told of; one of a provider this build does not offer is left out. */
export function connectionsOffered(views: readonly ConnectionView[]): readonly ConnectionView[] {
  return views.filter((one) => OFFERED_PROVIDERS.includes(one.provider))
}

/** The label an agent can name, with an attention note only when the caller knows one. */
export function connectionSaid(
  one: Pick<ConnectionView, 'id' | 'name' | 'provider'>,
  needsAttention = false,
): string {
  return `${one.name} (${one.id}, ${PROVIDER_NAME[one.provider]}${needsAttention ? ', needs attention' : ''})`
}

/** A connection and the models its list holds: name (id): the ids, or none. */
export function connectionModelsSaid(
  one: Pick<ConnectionView, 'id' | 'name'>,
  models: readonly { readonly id: string }[],
): string {
  return `${one.name} (${one.id}): ${models.map((row) => row.id).join(', ') || 'none'}`
}

export function connectionNeedsAttention({ status }: Pick<ConnectionView, 'status'>): boolean {
  return status.state === 'absent' || status.state === 'stale'
}

/**
 * The connections an agent can name, in the words a refusal and the profile list share:
 * name (id, provider). A status is said only where one needs attention, never as "ready", and no
 * models are named.
 */
export function theConnectionsSaid(views: readonly ConnectionView[]): string {
  if (views.length === 0) return ''
  const said = views.map((one) => connectionSaid(one, connectionNeedsAttention(one)))
  return ` Connections you can use: ${said.join('; ')}.`
}
