import { expect, it } from 'vitest'
import {
  aProviderNotChosenSays,
  noProviderSavedSays,
  providerTakesEffectNextTime,
} from '../src/renderer/src/lib/front-door-words'
import { holdTheCatalogue } from './lib/answered-catalogue'

holdTheCatalogue()

it.each(['claude', 'codex'] as const)(
  'explains new gives and existing work after a %s default change',
  (provider) => {
    const said = providerTakesEffectNextTime()
    expect(said, provider).toBe('Changes apply to new conversations.')
  },
)

const names = { claude: 'Fern', codex: 'Birch' }

it('uses supplied counted names and keeps no-provider and service branches intact', () => {
  const counts = { claude: 2, codex: 1, opencode: 0 }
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
  expect(providerTakesEffectNextTime()).toBe('Changes apply to new conversations.')
  expect(providerTakesEffectNextTime(true)).toMatch(/^New work shares one service conversation/)
  expect(counts).toEqual({ claude: 2, codex: 1, opencode: 0 })
})
