import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { ResolveMessageLink } from './message-links'

export function createMessageLinkResolver(
  sessions: Pick<ClientSessionApi, 'resolveLink'>,
): ResolveMessageLink {
  return async (target) => sessions.resolveLink(target)
}
