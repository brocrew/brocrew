import { expect, it } from 'vitest'
import { importCodexRollout } from '../src/main/providers/codex/import-transcript'

it('keeps the generated image in a paginated Codex rollout', () => {
  const image = { status: 'completed', revised_prompt: 'A blue square', result: 'AA==' }
  const event = (payload: object) => JSON.stringify({ type: 'event_msg', payload })
  const legacy = event({ type: 'image_generation_end', call_id: 'image-example', ...image })
  const paginated = event({
    type: 'item_completed',
    thread_id: '00000000-0000-4000-8000-000000000001',
    turn_id: 'example-turn',
    completed_at_ms: 1000,
    item: { type: 'ImageGeneration', id: 'image-example', ...image },
  })
  const expected = [{ type: 'image', imageId: 'image-example', prompt: 'A blue square' }]

  expect(importCodexRollout([legacy], 1000).entries.map(({ event }) => event)).toEqual(expected)
  expect(importCodexRollout([paginated], 1000).entries.map(({ event }) => event)).toEqual(expected)
})
