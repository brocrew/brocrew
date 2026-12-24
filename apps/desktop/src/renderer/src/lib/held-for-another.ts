import type { QueuedItem } from './transcript-message-contracts'

/** Whether a held message carries another's words: a work report, an agent's, or a go-ahead. */
export const heldForAnother = (
  item: Partial<Pick<QueuedItem, 'report' | 'relayed' | 'goAhead'>>,
): boolean => item.report !== undefined || item.relayed === true || item.goAhead === true
