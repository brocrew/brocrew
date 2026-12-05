import { expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { visibleItems } from '../src/renderer/src/lib/transcript-mode'
import { fromOutside, inACard } from '../src/renderer/src/lib/from-outside'
import { codeChangeLine } from '../src/renderer/src/lib/code-change-line'

const publication = {
  type: 'code_change_published',
  provider: 'github',
  url: 'https://github.com/fictional-bakery/checkout/pull/42',
  repo: 'fictional-bakery/checkout',
  identifier: '42',
  action: 'edited',
} satisfies TranscriptEvent

it('retains one publication in normal and Debug transcripts with its ledger time', () => {
  const state = createTranscript()
  applyEvent(state, publication, 123_000, 7)
  expect(state.items).toEqual([
    {
      kind: 'codeChange',
      id: expect.any(String),
      provider: publication.provider,
      url: publication.url,
      repo: publication.repo,
      identifier: publication.identifier,
      action: publication.action,
      at: 123_000,
      ordinal: 7,
    },
  ])
  expect(visibleItems(state.items)).toEqual(state.items)
  expect(visibleItems(state.items, true)).toEqual(state.items)
  expect(fromOutside(state.items[0]!)).toBeNull()
  expect(inACard(state.items[0]!)).toBe(false)
  expect(codeChangeLine(publication)).toBe('PR #42 edited · checkout')
})

it('uses the identifier verbatim for other links and keeps the action word unchanged', () => {
  expect(
    codeChangeLine({
      ...publication,
      provider: 'forge',
      identifier: 'change-42',
      action: 'updated',
      url: 'https://forge.example/fictional-bakery/checkout/changes/42',
    }),
  ).toBe('change-42 updated · checkout')
  expect(codeChangeLine({ ...publication, url: 'https://github.com/org/repo/issues/42' })).toBe(
    '42 edited · checkout',
  )
  expect(codeChangeLine({ ...publication, identifier: 'change-42' })).toBe(
    'change-42 edited · checkout',
  )
})
