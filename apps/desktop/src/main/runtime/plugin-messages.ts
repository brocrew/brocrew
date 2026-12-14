import { createHash } from 'node:crypto'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { THE_APP_ITSELF } from './conversation-caller'
import type { DeliveryAndWindow } from './host-split/delivery-and-window'
import type { SessionStore } from '../db/session-store'
import type { LedgerWrites } from './host-split/ledger-writes'
import type {
  ConversationMessage,
  ConversationMessageReceipt,
} from '../../../../../plugins/shared/conversation-messages'

interface PluginMessageHost {
  inLine: DeliveryAndWindow['inLineWithItsRails']
  conversationIds: DeliveryAndWindow['theIdsItStandsFor']
  evidence: SessionStore['whatBecameOfAMessage']
  waiting(to: string, id: string): boolean
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  start(to: string): Promise<unknown>
}

/** Records in the ordinary mailbox before acknowledging, including an idle recipient. */
export function pluginConversationDelivery(host: PluginMessageHost) {
  return async (
    plugin: string,
    message: ConversationMessage,
  ): Promise<ConversationMessageReceipt> => {
    const text = `From the ${plugin} plugin:\n\n${message.text}`
    const id =
      'msg_plugin_' +
      createHash('sha256')
        .update(JSON.stringify([plugin, message.workspace, message.conversation, message.id]))
        .digest('hex')
    const facts = { appNotice: 'a-plugin-message' as const, messageAct: id }
    const waitingForStart = await host.inLine(
      message.conversation,
      text,
      THE_APP_ITSELF,
      [],
      id,
      async (to, running) => {
        const recorded = () =>
          host.conversationIds(to).some((owner) => host.evidence(owner, id) !== 'absent')
        if (!recorded()) {
          await new Promise<void>((resolve, reject) => {
            try {
              host.holdUntilItStarts(
                to,
                text,
                facts,
                'work',
                (where) => {
                  if (where === 'nowhere')
                    reject(new Error('The plugin message could not be recorded.'))
                  else resolve()
                },
                id,
              )
            } catch (error) {
              reject(error)
            }
          })
          if (!recorded()) throw new Error('The plugin message could not be recorded.')
        }
        return !running && host.waiting(to, id) ? to : null
      },
    )
    if (waitingForStart !== null)
      void host.start(waitingForStart).catch((error: unknown) => {
        console.warn(
          `The plugin message is recorded but its conversation could not start: ${errorMessage(error)}`,
        )
      })
    return { accepted: true }
  }
}
