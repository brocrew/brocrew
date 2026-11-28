import { type AnsweredQuestion, theAnswerItCarries } from './human-answer-contracts'
import type { AgentMessageKind, WorkReport } from './work-report-contracts'

/**
 * What another conversation lost when a held message for a busy conversation ends unsent: a
 * piece's reply ({@link theAnswerItCarries}), an agent's answer to a question this app asked, or
 * a message one agent sent with `message_agent`. `null` for words nobody else is owed news of —
 * a person's own, this app's notices, a brief, a question carried for a child.
 *
 * `owner` is the conversation whose words they were, which is where the loss is recorded.
 */
export type WhatItsSenderLost =
  | { readonly owner: string; readonly piece: string }
  | { readonly owner: string; readonly question: string }
  | { readonly owner: string; readonly message: string }

export function whatItsSenderLost(
  authorship: {
    readonly work?: WorkReport
    readonly relayedFrom?: string
    readonly answeredQuestion?: AnsweredQuestion
    readonly says?: AgentMessageKind
  },
  messageId: string,
): WhatItsSenderLost | null {
  const reply = theAnswerItCarries(authorship)
  if (reply !== null) return { owner: reply.owner, piece: reply.piece }
  const sender = authorship.relayedFrom
  if (typeof sender !== 'string' || sender.length === 0 || authorship.work !== undefined) {
    return null
  }
  const answered = authorship.answeredQuestion
  if (answered !== undefined) {
    return answered.answeredBy === sender && typeof answered.requestId === 'string'
      ? { owner: sender, question: answered.requestId }
      : null
  }
  return authorship.says === undefined ? null : { owner: sender, message: messageId }
}
