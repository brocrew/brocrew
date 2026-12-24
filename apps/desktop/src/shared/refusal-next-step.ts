import type { TranscriptEvent } from './conversation-events'

const NEXT_STEP = {
  model: 'Choose another model, then send your message again.',
  length: 'This conversation is full. Start a new one.',
}

/** What a person does next where the provider's own words don't say it: the same for every provider. */
export function nextStepAfter({
  refusedOver,
  outdated,
  onAServer,
}: Extract<TranscriptEvent, { type: 'turn' }>): string | undefined {
  if (refusedOver !== 'version') return refusedOver && NEXT_STEP[refusedOver]
  // BroCrew installs its own programs on a server; any other is the server's, and is updated there.
  const there = onAServer && outdated !== 'BroCrew' ? ' on the server' : ''
  return outdated && `Choose another model or update ${outdated}${there}, then send again.`
}
