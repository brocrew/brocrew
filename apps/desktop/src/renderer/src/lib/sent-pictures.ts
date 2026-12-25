import type { InjectionKey } from 'vue'

/**
 * Where a page that can't open this computer's files reads a picture a message handed over: by its
 * turn's place in the conversation, the message's in the turn and the picture's in the message.
 * Provided by the phone.
 */
export const SENT_PICTURE_URL: InjectionKey<(ordinal: number, part: number, at: number) => string> =
  Symbol('sent-picture-url')
