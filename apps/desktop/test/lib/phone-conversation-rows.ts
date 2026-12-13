import type { RailRow } from '../../src/renderer/src/composables/useRailRows'

export function phoneConversationRows(count: number): RailRow[] {
  return Array.from({ length: count }, (_, i) => ({
    sessionId: `conversation-${i + 1}`,
    section: 'agents',
    brobot: false,
    facets: { doing: 'working' },
    standing: 'working',
    label: `Conversation ${i + 1}`,
    named: null,
    word: 'working',
    provider: null,
    place: null,
    opening: null,
    elsewhere: false,
  }))
}
