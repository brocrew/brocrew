import type { Provider } from '@brobot2/shared'
import { claudeFacts } from './claude/registration'
import { codexFacts } from './codex/registration'
import { opencodeFacts } from './opencode/registration'
import type { ProviderFacts, ProviderKnowledge } from './provider-facts'
import type { ProviderDefinition } from './transcript-policy'

/**
 * Each adapter's one object of facts. The tables below are views of it. Kept apart from the
 * providers' door so what only reads these facts, on this Mac or on a server, brings in nothing of
 * connections or of this app's windows.
 */
const providerFacts: Readonly<Record<Provider, ProviderFacts>> = {
  claude: claudeFacts,
  codex: codexFacts,
  opencode: opencodeFacts,
}
export const providerDefinitions: Readonly<Record<Provider, ProviderDefinition>> = providerFacts
/** Instruction and memory readers supplied by each registered adapter. */
export const providerKnowledge: Readonly<Record<Provider, ProviderKnowledge>> = providerFacts

export { newestMemoryNotes, readInstructionFile, realPath } from './instruction-io'
export { composeSystemHint, conversationBlock, headingAsSent } from './instruction-composition'
