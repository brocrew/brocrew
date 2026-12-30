import { errorMessage } from '@brobot2/runtime/wire-values'
import { aServerNotReached } from '@brobot2/runtime/remote'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import { unavailableOn } from '../session-unavailable'
import { aLaunchThatDidNotStart } from '../tool-families/launch-failures'

const COULD_NOT_START = 'Couldn’t start. Write to try again.'
const CANNOT_GO_ON = 'This can’t go on here. Start a new conversation.'

type ErrorEvent = Extract<TranscriptEvent, { type: 'error' }>

/** Whether a start was refused because nobody is signed in where the conversation runs. */
export function refusedForItsSignIn(error: unknown): boolean {
  const what = aLaunchThatDidNotStart(error)?.what
  return what === 'sign-in' || what === 'no-sign-in-to-copy'
}

/**
 * The line a conversation shows when a start this app made for the messages waiting in it failed.
 * It says only what this app does next: `startsByItself` is whether it will start once its server
 * is back, which holds until this app is closed, as does the wait for a sign-in there. Null when a
 * line of its own already says it.
 */
export function whyItsMessagesWait(
  error: unknown,
  it: { readonly onAServer: boolean; readonly startsByItself: boolean },
): ErrorEvent | null {
  if (unavailableOn(error) === 'nothing-names-a-model') return null
  const isGone = unavailableOn(error) === 'its-session-is-gone'
  const signedOut = it.onAServer && refusedForItsSignIn(error)
  const words =
    aServerNotReached(error) !== null && it.startsByItself
      ? {
          message: COULD_NOT_START,
          whileOpen: 'Server away. Sends when it’s back.',
        }
      : signedOut
        ? {
            message: 'Sign in on its server, then write.',
            whileOpen: 'Sign in on its server, then check again.',
          }
        : { message: isGone ? CANNOT_GO_ON : COULD_NOT_START }
  return {
    type: 'error',
    message: errorMessage(error),
    presentation: { ...words, repeat: 'same-message-once' },
    fatal: false,
    // The conversation then shows how to sign in there.
    ...(signedOut ? { cause: 'auth', onAServer: true } : {}),
  }
}
