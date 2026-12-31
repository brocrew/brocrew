import type { RefusalFacts } from './refusals'

type Refusal = Omit<RefusalFacts, 'told'> & { readonly reason: string }

export type ToolOutcome<T, R extends Refusal = Refusal> =
  ({ readonly ok: true } & T) | { readonly ok: false; readonly refusal: R }

/** Why a conversation that was sent something cannot run now; what was recorded stays recorded. */
export type CannotRun = {
  readonly code: 'provider-file-missing' | 'could-not-start'
  readonly reason: string
}

export type SendRecipientState =
  | { readonly kind: 'started' }
  | { readonly kind: 'queued'; readonly behind: number }
  | { readonly kind: 'cannot-run'; readonly cause: CannotRun; readonly needsPerson?: true }

export type MessageRecipientState = SendRecipientState | { readonly kind: 'delivery-unknown' }

export interface SendReceipt {
  readonly senderHistoryUnconfirmed?: true
  readonly recorded: {
    readonly kind: 'task' | 'message' | 'question' | 'reply'
    readonly id: string
    readonly taskLabel: string | null
  }
  readonly recipient: {
    readonly id: string
    readonly address: string
    readonly title: string
    readonly state: MessageRecipientState
  }
  readonly attachments: readonly (
    | { readonly resource: string; readonly name: string; readonly overflowField?: string }
    | { readonly path: string; readonly name?: string; readonly overflowField?: string }
  )[]
}

/** How a recording's answer begins when there is no text of it. */
export const NOT_TEXT = 'Not turned into text: '

/** Refusals whose published text starts directly with the app's reason. */
export function hasDirectRefusalOpening(text: string): boolean {
  return ['Not sent: ', 'Not answered: ', NOT_TEXT].some((opening) => text.startsWith(opening))
}
