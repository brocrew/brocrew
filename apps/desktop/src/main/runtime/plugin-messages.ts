import type { RuntimeHost } from './runtime-host'
import { THE_APP_ITSELF } from './conversation-caller'
import { AStartAfterItsWordsWereKept } from './host-split/deliveries'
import type {
  ConversationMessage,
  ConversationMessageReceipt,
} from '../../../../../plugins/shared/conversation-messages'

/** The same hold-before-start and busy queue that ordinary conversation messages use. */
export function pluginConversationDelivery(
  host: Pick<RuntimeHost, 'messageDestination' | 'holdAgentMessageForStart' | 'queueMessage'>,
) {
  return async (plugin: string, message: ConversationMessage): Promise<ConversationMessageReceipt> => {
    const to = host.messageDestination(message.conversation)
    if (to === null) throw new Error('This conversation no longer exists.')
    const text = `From the ${plugin} plugin:\n\n${message.text}`
    const facts = { appNotice: 'a-plugin-message' as const, messageAct: `plugin:${plugin}:${message.id}` }
    const held = await host.holdAgentMessageForStart(to, text, THE_APP_ITSELF, facts, 'note')
    if (held !== null) return { accepted: true }
    try {
      await host.queueMessage(to, text, THE_APP_ITSELF, [], 'work', facts, 'note')
    } catch (error) {
      // Starting may fail after the ordinary delivery already recorded the recipient's words.
      if (!(error instanceof AStartAfterItsWordsWereKept)) throw error
    }
    return { accepted: true }
  }
}
