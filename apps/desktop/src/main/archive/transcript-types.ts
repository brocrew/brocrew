import type { TranscriptEvent } from '../../shared/conversation-events'

import type {
  ImportedTranscript as PortableTranscript,
  ImportedEntry as PortableEntry,
} from '@brobot2/runtime/provider-module'
import type { DesktopProviderValues } from '../providers/desktop-values'

export type ImportedEntry = PortableEntry<DesktopProviderValues>
export type ImportedTranscript = PortableTranscript<DesktopProviderValues>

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
