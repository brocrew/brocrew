import { describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import type { Provider } from '@brobot2/shared'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'

/**
 * A provider's own words say what went wrong, not what a person can do in this app. The line under
 * them does, and reads the same for every provider.
 */

/** The rows a person reads, live and from the record. */
function rowsOf(provider: Provider, events: readonly RuntimeEvent[]): string[] {
  const state = createTranscript()
  for (const event of events) {
    const recorded = JSON.parse(JSON.stringify(event)) as RuntimeEvent
    const row = transcriptMessageForDisplay({ event: recorded }, provider)
    applyEvent(
      state,
      row.event,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      row.errorFacts,
    )
  }
  return state.items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
}

const refused = (
  said: string,
  over: Extract<RuntimeEvent, { type: 'turn' }>['refusedOver'],
  more: object = {},
): RuntimeEvent[] => [
  { type: 'error', message: said, fatal: false },
  { type: 'error', message: `turn failed: ${said}`, fatal: false },
  { type: 'turn', state: 'failed', ...(over && { refusedOver: over }), ...more },
]

describe.each(OFFERED_PROVIDERS)('%s', (provider) => {
  it.each([
    ['refused by the provider', {}],
    ['refused before it was sent', { wordOf: 'this-app' }],
  ])('a model %s: its words, then the next step, and nothing else', (_, more) => {
    const said = 'The fictional model does not exist.'
    expect(rowsOf(provider, refused(said, 'model', more))).toEqual([
      said,
      'Choose another model, then send your message again.',
    ])
  })

  it('a conversation that is full: its words, then the next step', () => {
    const said = 'The fictional prompt is too long.'
    expect(rowsOf(provider, refused(said, 'length'))).toEqual([
      said,
      'This conversation is full. Start a new one.',
    ])
  })

  it('a failure with no such step reads as before', () => {
    expect(rowsOf(provider, refused('The fictional service is busy.', undefined))).toEqual([
      'The fictional service is busy.',
      'turn failed',
    ])
  })
})
