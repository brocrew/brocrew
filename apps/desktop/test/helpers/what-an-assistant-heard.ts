import type { SessionStore } from '../../src/main/db/session-store'
import type { AppNotice } from '../../src/shared/app-notice'
import { theMessagesOf } from '../../src/shared/runtime-ipc'

/** What an assistant was told of the endings of what it passed on, and what still waits there. */
export function whatItHeard(store: SessionStore, assistant: string): string[] {
  const words = (text: string, notice: AppNotice | undefined): string[] =>
    notice === 'what-was-passed-on-was-answered' ? [text] : []
  return [
    ...store
      .events(assistant)
      .flatMap(({ event }) => (event.type === 'user_turn' ? theMessagesOf(event) : []))
      .flatMap(({ text, appNotice }) => words(text, appNotice)),
    ...store
      .messagesWaitingIn(assistant)
      .flatMap(({ text, authorship }) => words(text, authorship.appNotice)),
  ]
}
