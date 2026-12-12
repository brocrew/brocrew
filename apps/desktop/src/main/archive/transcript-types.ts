import type { TranscriptEvent } from '../../shared/conversation-events'

import type { Provider } from '@brobot2/shared'
import type { providerDefinitions } from '../providers/provider-table'

export type ImportedTranscript = ReturnType<
  (typeof providerDefinitions)[Provider]['transcripts']['parse']
>
export type ImportedEntry = ImportedTranscript['entries'][number]

/** Whether an imported entry is CONVERSATION, as opposed to the file's own bookkeeping. */
export function isConversation(event: TranscriptEvent): boolean {
  return (
    event.type === 'user_turn' ||
    event.type === 'assistant_message' ||
    event.type === 'assistant_delta' ||
    event.type === 'tool_call' ||
    event.type === 'tool_result' ||
    event.type === 'image'
  )
}

/**
 * The claimed saved_path comes from model-run code; with no resolver, image events carry no path.
 */
export type { ResolveImagePath } from '@brobot2/runtime/provider-module'
