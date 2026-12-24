import type { TranscriptEvent } from './conversation-events'

/**
 * What a person does next where the provider's own words don't say it: the same for every provider.
 * `nobodySent`: another agent, a schedule or the provider itself began the turn.
 */
export function nextStepAfter(
  { refusedOver, outdated, onAServer }: Extract<TranscriptEvent, { type: 'turn' }>,
  nobodySent = false,
): string | undefined {
  if (refusedOver === undefined) return undefined
  if (refusedOver === 'length') return 'This conversation is full. Start a new one.'
  const carryOn = 'then send a message to carry on.'
  if (refusedOver === 'model')
    return `Choose another model, ${nobodySent ? carryOn : 'then send your message again.'}`
  if (outdated === undefined) return undefined
  // BroCrew installs its own programs on a server; any other is the server's, and is updated there.
  return onAServer && outdated !== 'BroCrew'
    ? `Choose another model or update the server's ${outdated}.`
    : `Choose another model or update ${outdated}, ${nobodySent ? carryOn : 'then send again.'}`
}
