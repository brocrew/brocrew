import type { ModelChoice } from '@brobot2/runtime'
import { describe, expect, it } from 'vitest'
import {
  aPairInWords,
  theEffortToPick,
  theEffortWhenNoneIsNamed,
  theListsSpelling,
} from '../src/shared/model-choice'

describe('the effort control says what it asks for in plain words', () => {
  it('an effort the model does not offer', () => {
    expect(theEffortToPick('fictional', [])).toBe(
      'Leave the effort out: “fictional” reports no effort levels.',
    )
    expect(theEffortToPick('fictional', ['low', 'high'])).toBe(
      'Pick an effort “fictional” offers: “low”, “high”.',
    )
  })
})

describe('a pair and a spelling, as the list has them', () => {
  it('says a model that offers no effort by its name alone', () => {
    expect(aPairInWords({ model: 'haiku', effort: null })).toBe('“haiku”')
  })

  it('spells a model named by what an alias points at as the alias row spells it', () => {
    const alias: ModelChoice = { id: 'opus', label: 'Opus', resolvesTo: 'claude-opus-5-5' }
    expect(theListsSpelling(alias, 'OPUS')).toBe('opus')
    expect(theListsSpelling(alias, 'Claude-Opus-5-5')).toBe('claude-opus-5-5')
    expect(theListsSpelling({ id: 'haiku', label: 'Haiku' }, 'claude-haiku')).toBe('haiku')
  })
})

describe('the effort a model runs at when none is named', () => {
  const efforts = [
    { id: 'low', label: 'Low' },
    { id: 'high', label: 'High' },
  ]
  const row: ModelChoice = { id: 'fictional', label: 'Fictional', efforts }

  it('is the provider default row’s own default, when this row offers it', () => {
    const list: ModelChoice[] = [
      { id: 'default', label: 'Default', isDefault: true, defaultEffort: 'high' },
      row,
    ]
    expect(theEffortWhenNoneIsNamed(row, list)).toBe('high')
  })

  it('is unnamed when this row does not offer the provider’s default', () => {
    const list: ModelChoice[] = [
      { id: 'default', label: 'Default', isDefault: true, defaultEffort: 'max' },
      row,
    ]
    expect(theEffortWhenNoneIsNamed(row, list)).toBeUndefined()
  })
})
