import { errorMessage } from '@brobot2/runtime/wire-values'
import { aServerNotReached } from '@brobot2/runtime/remote'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import { unavailableOn } from '../session-unavailable'
import { aLaunchThatDidNotStart } from '../tool-families/launch-failures'

type ErrorEvent = Extract<TranscriptEvent, { type: 'error' }>

/**
 * The line a conversation shows when a start this app made for the messages waiting in it failed.
 * It says only what this app does next: `startsByItself` is whether it will start once its server
 * is back, which holds until this app is closed. Null when a line of its own already says it.
 */
export function whyItsMessagesWait(
  error: unknown,
  it: { readonly onAServer: boolean; readonly startsByItself: boolean },
): ErrorEvent | null {
  if (unavailableOn(error) === 'nothing-names-a-model') return null
  const signIn = aLaunchThatDidNotStart(error)?.what
  const words =
    aServerNotReached(error) !== null && it.startsByItself
      ? {
          message: 'Its server can’t be reached. Messages go with your next one.',
          whileOpen: 'Its server can’t be reached. Messages go once it’s back.',
        }
      : it.onAServer && (signIn === 'sign-in' || signIn === 'no-sign-in-to-copy')
        ? { message: 'Not signed in on its server. Sign in, then send a message.' }
        : { message: 'Couldn’t start. Messages go with your next one.' }
  return {
    type: 'error',
    message: errorMessage(error),
    presentation: { ...words, repeat: 'same-message-once' },
    fatal: false,
  }
}
