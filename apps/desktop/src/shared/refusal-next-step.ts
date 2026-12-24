import type { TranscriptEvent } from './conversation-events'

const NEXT_STEP = {
  model: 'Choose another model, then send your message again.',
  length: 'This conversation is full. Start a new one.',
}

/** What a person does next where the provider's own words don't say it: the same for every provider. */
export function nextStepAfter({
  refusedOver,
  outdated,
}: Extract<TranscriptEvent, { type: 'turn' }>): string | undefined {
  if (refusedOver !== 'version') return refusedOver && NEXT_STEP[refusedOver]
  return outdated && `Choose another model or update ${outdated}, then send again.`
}
