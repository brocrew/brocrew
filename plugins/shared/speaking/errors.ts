export class SpeechError extends Error {
  /** `next`: what an agent hears besides the message, namely who can change it. */
  constructor(
    message: string,
    readonly next?: string,
  ) {
    super(message)
  }
}
/** No sound came out of this computer, whoever made the speech. */
export class NotPlayed extends SpeechError {}
