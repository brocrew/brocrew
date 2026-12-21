import type { Bridge } from './bridge.js'
import { canReadChat, type SettingsStore } from './settings.js'
import type { Logger } from './logger.js'
import { conversationMessages } from '../../shared/conversation-messages.js'
import { agentMessageOrigin, callerOrigin } from './agent-origin.js'

interface MessageEvent {
  cursor: number
  id: string
  chat: string
  name: string
}

/** The plugin owns both delivery progress and the events that resume pending delivery. */
export function watchGroupMessages(options: {
  home: string
  bridge: Bridge
  settings: SettingsStore
  logger: Logger
  messages?: ReturnType<typeof conversationMessages>
}) {
  const { bridge, settings, logger } = options
  const messages = options.messages ?? conversationMessages()
  const closing = new AbortController()
  let dirty = false
  let work: Promise<void> | undefined
  const active = (id: string, group: string, workspace: string) =>
    !closing.signal.aborted &&
    settings.subscriptions().some((one) => one.id === id) &&
    canReadChat(settings.get(workspace), group)

  async function drain() {
    for (const subscription of settings.subscriptions()) {
      let cursor = subscription.cursor
      try {
        while (active(subscription.id, subscription.group, subscription.workspace)) {
          const reply = await bridge.call(
            '/message-events',
            { chat: subscription.group, after: cursor },
            { signal: closing.signal },
          )
          if (reply.status !== 200) throw new Error('Message events are unavailable.')
          const page = reply.body as { messages: MessageEvent[] }
          for (const event of page.messages) {
            if (!active(subscription.id, subscription.group, subscription.workspace)) break
            const origin = agentMessageOrigin(event.id)
            if (!origin || origin !== callerOrigin(options.home, subscription))
              await messages.send({
                workspace: subscription.workspace,
                conversation: subscription.conversation,
                label: subscription.label,
                id: `${subscription.id}:${event.cursor}`,
                text: `New message${origin ? ' from an agent' : ''} in ${event.name || event.chat} (${event.chat}). Message ID: ${event.id}. Read it with read_messages.`,
              })
            settings.advanceSubscription(subscription.id, event.cursor)
            cursor = event.cursor
          }
          if (page.messages.length < 100) break
        }
      } catch (error) {
        if (!closing.signal.aborted)
          logger.warn('group notification pending', {
            error: error instanceof Error ? error.message : String(error),
          })
      }
    }
  }
  const schedule = () => {
    dirty = true
    if (work || closing.signal.aborted) return
    work = (async () => {
      do {
        dirty = false
        await drain()
      } while (dirty && !closing.signal.aborted)
    })().finally(() => {
      work = undefined
      if (dirty && !closing.signal.aborted) schedule()
    })
  }
  const stopEvents = bridge.onMessages(schedule)
  const stopSettings = settings.onChange(schedule)
  const stopWorkspace = messages.onWorkspaceConnected(schedule)
  schedule()
  return {
    async close() {
      stopEvents()
      stopSettings()
      stopWorkspace()
      closing.abort()
      messages.close()
      await work
    },
  }
}
