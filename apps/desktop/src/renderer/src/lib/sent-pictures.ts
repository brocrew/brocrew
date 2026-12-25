import type { InjectionKey } from 'vue'

/**
 * Where a page that can't open this computer's files reads a picture a message handed over, by the
 * message's place in the conversation and the picture's in the message. Provided by the phone.
 */
export const SENT_PICTURE_URL: InjectionKey<(ordinal: number, at: number) => string> =
  Symbol('sent-picture-url')
