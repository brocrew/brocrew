import { randomUUID } from 'node:crypto'

/** Host-supplied invocation context; tools never take a recipient from their arguments. */
export const CONVERSATION_CONTEXT = 'brocrew/conversation'
/** Where the calling agent travels: its own key, so the conversation value stays as it always was. */
export const CALLER_AGENT = 'brocrew/caller-agent'
export const CONVERSATION_MESSAGES_FEATURE = 'conversation-messages-v1'
export const CALLER_IDENTITY_FEATURE = 'caller-identity-v1'
export interface ConversationContext {
  workspace: string
  conversation: string
  label: string
}
/** Who is calling: the agent's profile slug in folded form, and its current display name. */
export interface CallerAgent {
  slug: string
  name: string
}
/** What a tool call carries: the conversation, and the calling agent when the host knows it. */
export interface CallContext extends ConversationContext {
  agent?: CallerAgent
}
export interface ConversationMessage extends ConversationContext {
  id: string
  text: string
}
export function conversationContext(
  meta: Record<string, unknown> | undefined,
): ConversationContext | undefined {
  const value = meta?.[CONVERSATION_CONTEXT] as Partial<ConversationContext> | undefined
  return typeof value?.workspace === 'string' &&
    typeof value.conversation === 'string' &&
    typeof value.label === 'string'
    ? { workspace: value.workspace, conversation: value.conversation, label: value.label }
    : undefined
}
/** The calling agent, when the host supplied one; a plugin that does not call this never sees it. */
export function callerAgent(meta: Record<string, unknown> | undefined): CallerAgent | undefined {
  const value = meta?.[CALLER_AGENT] as Partial<CallerAgent> | undefined
  return typeof value?.slug === 'string' && value.slug !== '' && typeof value.name === 'string'
    ? { slug: value.slug, name: value.name }
    : undefined
}
export interface ConversationMessageReceipt {
  accepted: true
}

/** Uses the plugin's existing host channel, including its ordinary disconnect behavior. */
export function conversationMessages(parent: NodeJS.Process = process) {
  const pending = new Map<
    string,
    { resolve(value: ConversationMessageReceipt): void; reject(error: Error): void }
  >()
  const available = new Set<(workspace: string) => void>()
  const receive = (input: unknown) => {
    const value = input as {
      channel?: string
      runId?: string
      type?: string
      request?: string
      workspace?: string
      accepted?: boolean
      error?: string
    } | null
    if (
      value?.channel !== 'brocrew-plugin-node:v1' ||
      value.runId !== parent.env.BROCREW_PLUGIN_RUN_ID
    )
      return
    if (value.type === 'workspace-connected' && typeof value.workspace === 'string') {
      for (const listener of available) listener(value.workspace)
    } else if (value.type === 'conversation-message-reply' && value.request) {
      const waiter = pending.get(value.request)
      if (!waiter) return
      pending.delete(value.request)
      if (value.accepted === true) waiter.resolve({ accepted: true })
      else waiter.reject(new Error(value.error ?? 'The conversation message was not accepted.'))
    }
  }
  const disconnected = () => {
    for (const waiter of pending.values()) waiter.reject(new Error('The plugin host disconnected.'))
    pending.clear()
  }
  parent.on('message', receive)
  parent.on('disconnect', disconnected)
  return {
    send(message: ConversationMessage): Promise<ConversationMessageReceipt> {
      if (!parent.connected || !parent.send)
        return Promise.reject(new Error('The plugin host is not connected.'))
      const request = randomUUID()
      return new Promise((resolve, reject) => {
        pending.set(request, { resolve, reject })
        parent.send!(
          {
            channel: 'brocrew-plugin-node:v1',
            runId: parent.env.BROCREW_PLUGIN_RUN_ID,
            type: 'conversation-message',
            request,
            message,
          },
          (error: Error | null) => {
            if (!error) return
            pending.delete(request)
            reject(error)
          },
        )
      })
    },
    onWorkspaceConnected(listener: (workspace: string) => void) {
      available.add(listener)
      return () => {
        available.delete(listener)
      }
    },
    close() {
      parent.off('message', receive)
      parent.off('disconnect', disconnected)
      available.clear()
      disconnected()
    },
  }
}
