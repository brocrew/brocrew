import { isRecord } from '../wire-values'

/** One piece of an assistant message, in the order it was written. */
export type AssistantPiece =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'tool'
      readonly id: string
      readonly name: string
      readonly input: unknown
    }

/**
 * The pieces of an assistant message's content: text blocks that follow one another run together
 * into one piece, and each tool call closes the run before it. A string is one run.
 */
export function assistantPieces(content: unknown): AssistantPiece[] {
  const pieces: AssistantPiece[] = []
  let run = ''
  const flush = (): void => {
    if (run) pieces.push({ kind: 'text', text: run })
    run = ''
  }
  if (typeof content === 'string') {
    run = content
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (!isRecord(block)) continue
      if (block['type'] === 'text' && typeof block['text'] === 'string') {
        run += block['text']
      } else if (block['type'] === 'tool_use' && typeof block['id'] === 'string') {
        flush()
        pieces.push({
          kind: 'tool',
          id: block['id'],
          name: typeof block['name'] === 'string' ? block['name'] : 'tool',
          input: block['input'],
        })
      }
    }
  }
  flush()
  return pieces
}

/**
 * Whether an assistant message ends its turn with an answer: it stopped by itself, with no error,
 * not aborted, and asks for no tool.
 */
export function isFinalAssistantMessage(message: {
  readonly stopReason: unknown
  readonly error: unknown
  readonly aborted: unknown
  readonly content: unknown
}): boolean {
  return (
    message.stopReason === 'end_turn' &&
    message.error === undefined &&
    message.aborted !== true &&
    (typeof message.content === 'string' ||
      (Array.isArray(message.content) &&
        !message.content.some((block) => isRecord(block) && block['type'] === 'tool_use')))
  )
}
