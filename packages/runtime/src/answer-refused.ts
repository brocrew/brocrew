/**
 * Adapters throw AnswerRefused: .message is the diagnostic for logs, .refusal is the reason the
 * host turns into words (provider-answers.ts, via answerRefusalOf). The host does this before IPC
 * because ipcMain.handle turns a rejection into a string.
 */

/**
 * not-pending: the request is gone. not-offered: an outcome this request cannot take. not-usable:
 * the answer cannot be forwarded (e.g. a blank question). not-kept: an 'always' answer could not be
 * stored before sending. not-usable and not-kept send nothing, so the card stays open.
 */
export type AnswerRefusal = 'not-pending' | 'not-offered' | 'not-usable' | 'not-kept'

export class AnswerRefused extends Error {
  constructor(
    readonly refusal: AnswerRefusal,
    message: string,
  ) {
    super(message)
    this.name = 'AnswerRefused'
  }
}

export function answerRefusalOf(error: unknown): AnswerRefusal | null {
  return error instanceof AnswerRefused ? error.refusal : null
}
