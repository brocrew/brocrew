import { randomUUID } from 'node:crypto'
import { z } from 'zod'

/** Host-supplied invocation context; tools never take a recipient from their arguments. */
export const CONVERSATION_CONTEXT = 'brocrew/conversation'
export const CONVERSATION_MESSAGES_FEATURE = 'conversation-messages-v1'
export const ConversationContext = z.object({
  workspace: z.string(),
  conversation: z.string(),
  label: z.string(),
})
export type ConversationContext = z.infer<typeof ConversationContext>
export const ConversationMessage = ConversationContext.extend({
  id: z.string(),
  text: z.string(),
})
export type ConversationMessage = z.infer<typeof ConversationMessage>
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
      channel?: string; runId?: string; type?: string; request?: string
      workspace?: string; accepted?: boolean; error?: string
    } | null
    if (value?.channel !== 'brocrew-plugin-node:v1' ||
        value.runId !== parent.env.BROCREW_PLUGIN_RUN_ID) return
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
      const checked = ConversationMessage.parse(message)
      return new Promise((resolve, reject) => {
        pending.set(request, { resolve, reject })
        parent.send!({
          channel: 'brocrew-plugin-node:v1', runId: parent.env.BROCREW_PLUGIN_RUN_ID,
          type: 'conversation-message', request, message: checked,
        }, (error: Error | null) => {
          if (!error) return
          pending.delete(request)
          reject(error)
        })
      })
    },
    onWorkspaceConnected(listener: (workspace: string) => void) {
      available.add(listener)
      return () => { available.delete(listener) }
    },
    close() {
      parent.off('message', receive)
      parent.off('disconnect', disconnected)
      available.clear()
      disconnected()
    },
  }
}
