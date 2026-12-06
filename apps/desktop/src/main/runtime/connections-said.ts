import { PROVIDER_NAME } from '../../shared/runtime-ipc'
import type { ConnectionView } from '../../shared/connection-views'

/**
 * The connections an agent can name, in the words a refusal and a tool description share: name (id),
 * provider. A status is said only where one is known to need attention, never as "ready", and no
 * models are named.
 */
export function theConnectionsSaid(views: readonly ConnectionView[]): string {
  if (views.length === 0) return ''
  const said = views.map((one) => {
    const needsAttention = one.status.state === 'absent' || one.status.state === 'stale'
    return `${one.name} (${one.id}), ${PROVIDER_NAME[one.provider]}${needsAttention ? ', needs attention' : ''}`
  })
  return ` Connections you can use: ${said.join(' · ')}.`
}
