import { expect, it } from 'vitest'
import {
  aProviderNotChosenSays,
  noProviderSavedSays,
  providerTakesEffectNextTime,
} from '../src/renderer/src/lib/front-door-words'
import { aChoiceInWords, whatAModelChoiceReaches } from '../src/shared/model-choice'
import {
  aChoiceForAnotherProviderSays,
  heldReachesSays,
  whatAProviderPressWouldClear,
  whatTheProviderPressCleared,
} from '../src/renderer/src/lib/agent-model-choice'
import type { AgentModelChoice } from '../src/shared/model-choice-contracts'
import { holdTheCatalogue } from './lib/answered-catalogue'

holdTheCatalogue()

it.each(['claude', 'codex'] as const)(
  'explains new gives and existing work after a %s default change',
  (provider) => {
    const said = providerTakesEffectNextTime()
    expect(said, provider).toBe('For new conversations only.')
  },
)

const held: AgentModelChoice = { provider: 'claude', model: 'held-model', effort: 'high' }
const names = { claude: 'Fern', codex: 'Birch' }

it('distinguishes absent native presentation context from explicit unread selected names', () => {
  expect(aChoiceInWords(held)).toBe('“held-model” at high effort on Claude')
  expect(aChoiceInWords(held, {})).toBe('“held-model” at high effort on the provider')
  expect(aChoiceInWords(held, names)).toBe('“held-model” at high effort on Fern')
  expect(whatAModelChoiceReaches(held)).toContain('on Claude')
  expect(whatAModelChoiceReaches(held, {})).toContain('on the provider')
  expect(whatAModelChoiceReaches(held, names)).toContain('on Fern')
  expect(heldReachesSays(held, 'claude', names)).toBe(whatAModelChoiceReaches(held, names))
  expect(heldReachesSays(held, 'codex', names)).toBeNull()
  expect(aChoiceForAnotherProviderSays(held, 'codex', names)).toContain(
    'This model is for Fern; unused. Clear it.',
  )
  expect(aChoiceForAnotherProviderSays(held, 'codex', {})).not.toMatch(/Claude|Codex/)
  expect(whatTheProviderPressCleared()).toBe('Model cleared: provider changed.')
  expect(whatAProviderPressWouldClear(held)).toBe('Another provider clears this model.')
  expect(whatAProviderPressWouldClear(null)).toBeNull()
  expect(held).toEqual({ provider: 'claude', model: 'held-model', effort: 'high' })
})

it('uses supplied counted names and keeps no-provider and service branches intact', () => {
  const counts = { claude: 2, codex: 1 }
  expect(aProviderNotChosenSays('Worker')).toBe('Worker has no provider. Choose one.')
  expect(aProviderNotChosenSays('Worker')).toBe('Worker has no provider. Choose one.')
  expect(aProviderNotChosenSays(null)).toBe('This agent has no provider. Choose one.')
  expect(noProviderSavedSays(null, names)).toBe('Not chosen yet')
  expect(
    noProviderSavedSays(
      { provider: null, from: 'its-conversations-differ', startedOn: counts },
      names,
    ),
  ).toBe('Not chosen: its conversations ran on both')
  expect(noProviderSavedSays({ provider: 'claude', from: 'its-conversations' }, names)).toBe(
    'Not saved: its conversations ran on Fern',
  )
  expect(providerTakesEffectNextTime()).toBe('For new conversations only.')
  expect(providerTakesEffectNextTime(true)).toMatch(/^New work shares one service conversation/)
  expect(counts).toEqual({ claude: 2, codex: 1 })
})
