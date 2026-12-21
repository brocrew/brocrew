import { createHash } from 'node:crypto'
import type { ConversationContext } from '../../shared/conversation-messages.js'

/** Routing identity, not authentication. Separate app data roots must not share an origin. */
export function callerOrigin(home: string, caller?: ConversationContext): string | undefined {
  if (!caller) return undefined
  return createHash('sha256')
    .update(JSON.stringify([home, caller.workspace, caller.conversation]))
    .digest('hex')
    .slice(0, 32)
    .toUpperCase()
}

/** The bridge stamps this format before sending; other linked devices retain the ID. */
export function agentMessageOrigin(id: string): string | undefined {
  return /^3EB0BC01([0-9A-F]{32})[0-9A-F]{18}$/.exec(id)?.[1]
}
