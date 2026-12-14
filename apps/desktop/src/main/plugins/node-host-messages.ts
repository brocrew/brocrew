import type { ChildProcess } from 'node:child_process'
import { z } from 'zod'
import {
  type ConversationMessage,
  type ConversationMessageReceipt,
} from '../../../../../plugins/shared/conversation-messages'
import { ConversationMessageSchema } from './conversation-message-contract'

const Request = z.object({
  channel: z.literal('brocrew-plugin-node:v1'),
  runId: z.string(),
  type: z.literal('conversation-message'),
  request: z.string(),
  message: ConversationMessageSchema,
})

/** The launch supplies plugin attribution; the plugin supplies only its message and destination. */
export class PluginHostMessages {
  private readonly connections = new Set<(workspace: string) => void>()
  receive?: (plugin: string, message: ConversationMessage) => Promise<ConversationMessageReceipt>

  attach(child: ChildProcess, runId: string, plugin: string): void {
    const send = (value: object) => {
      if (child.connected)
        child.send({ channel: 'brocrew-plugin-node:v1', runId, ...value }, () => {})
    }
    const connected = (workspace: string) => send({ type: 'workspace-connected', workspace })
    this.connections.add(connected)
    child.once('close', () => this.connections.delete(connected))
    child.on('message', (input: unknown) => {
      const parsed = Request.safeParse(input)
      if (!parsed.success || parsed.data.runId !== runId) return
      const { request, message } = parsed.data
      void Promise.resolve()
        .then(() => {
          if (!this.receive) throw new Error('The app is not connected.')
          return this.receive(plugin, message)
        })
        .then(
          (receipt) => send({ type: 'conversation-message-reply', request, ...receipt }),
          (error: unknown) =>
            send({
              type: 'conversation-message-reply',
              request,
              accepted: false,
              error: error instanceof Error ? error.message : String(error),
            }),
        )
    })
  }

  workspaceConnected(workspace: string): void {
    for (const connected of this.connections) connected(workspace)
  }
}
