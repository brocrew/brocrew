import { expect, it } from 'vitest'
import { followSavedTitles } from '../src/renderer/src/composables/useConversationIdentities'

// Card 1254: the Mac and the phone read saved titles again by this one rule.
it('saved titles are read again for the work, the agents and a first message, and nothing else', () => {
  const titles = followSavedTitles()
  for (const what of ['conversations', 'persons', 'files', 'starred-conversations'] as const)
    titles.heardChange(what)
  titles.heardEvent({ sessionId: 's', event: { type: 'user_turn', text: 'From the app' } } as never)
  expect(titles.revision.value).toBe(0)
  titles.heardChange('work')
  titles.heardChange('agents')
  titles.heardEvent({
    sessionId: 's',
    event: { type: 'user_turn', text: 'Plan the bakery', humanInitiated: true },
  } as never)
  titles.connectedAgain()
  expect(titles.revision.value).toBe(4)
})
