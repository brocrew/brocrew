import { describe, expect, it } from 'vitest'
import { RESOURCE_RAILS, refuseResource, resourceRemedyOf } from '../src/main/resources/resources'

const OFFER = 'offer-a-workspace-markdown-file-that-reads'

describe('a refused resource carries a remedy exactly when it can be retried', () => {
  it('names every rail with its permanence, retry and remedy', () => {
    const seen = Object.fromEntries(
      RESOURCE_RAILS.map((rail) => {
        const refusal = refuseResource(rail)
        return [rail, [refusal.permanence, refusal.retryable, refusal.remedy]]
      }),
    )
    expect(seen).toEqual({
      'resource-unreadable': ['while-this-holds', true, OFFER],
      'resource-not-a-form-this-app-keeps': ['permanent', false, null],
      'resource-too-large': ['while-this-holds', true, OFFER],
      'resource-empty': ['while-this-holds', true, OFFER],
      'resource-not-text': ['while-this-holds', true, OFFER],
      'resource-could-not-be-kept': ['until-a-person-changes-it', false, null],
      'no-such-resource': ['permanent', false, null],
      'resource-bytes-missing': ['permanent', false, null],
      'resource-bytes-unreadable': ['until-a-person-changes-it', false, null],
      'resource-store-unavailable': ['until-a-person-changes-it', false, null],
    })
  })

  it('gives the same remedy through the refusal and through the reader', () => {
    for (const rail of RESOURCE_RAILS) {
      expect(refuseResource(rail).remedy).toBe(resourceRemedyOf(rail))
    }
  })
})
