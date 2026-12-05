import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it, vi } from 'vitest'
import { normalizeMessage } from '../src/claude/normalize'
import { parseRuntimeEvent } from '../src/events'

// Observed system-event fields with fictional repository, identifiers and URL.
const published = {
  type: 'system',
  subtype: 'code_change_published',
  provider: 'github',
  url: 'https://github.com/fictional-bakery/checkout/pull/42',
  repo: 'fictional-bakery/checkout',
  identifier: '42',
  action: 'edited',
  uuid: 'fictional-publication',
  session_id: 'fictional-session',
}
const normalize = (raw: unknown) => normalizeMessage(raw as SDKMessage)

describe('published code changes', () => {
  it('maps only reported publication fields into a neutral event', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const event = {
        type: 'code_change_published',
        provider: published.provider,
        url: published.url,
        repo: published.repo,
        identifier: published.identifier,
        action: published.action,
      }
      expect(normalize(published)).toEqual([event])
      expect(parseRuntimeEvent(event)).toEqual({ ok: true, event })
      expect(warning).not.toHaveBeenCalled()
    } finally {
      warning.mockRestore()
    }
  })

  it('retains provider, identifier and action strings without translating them', () => {
    expect(
      normalize({ ...published, provider: 'forge', identifier: 'change-42', action: 'updated' }),
    ).toEqual([
      {
        type: 'code_change_published',
        provider: 'forge',
        identifier: 'change-42',
        action: 'updated',
        url: published.url,
        repo: published.repo,
      },
    ])
  })

  it.each([
    { url: undefined },
    { url: '' },
    { url: 'not a URL' },
    { url: 'ftp://fictional.example/checkout/pull/42' },
    { identifier: undefined },
    { identifier: 42 },
    { identifier: ' ' },
    { provider: undefined },
    { repo: [] },
    { action: false },
  ])('retains the existing warning and unknown-event path for malformed fields: %j', (fields) => {
    const raw = { ...published, ...fields }
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const unknown = {
        type: 'unknown',
        provider: 'claude',
        category: 'unrecognized',
        label: 'code_change_published',
        raw,
      }
      expect(normalize(raw)).toEqual([unknown])
      expect(warning).toHaveBeenCalledExactlyOnceWith('Unmodeled provider event', unknown)
    } finally {
      warning.mockRestore()
    }
  })
})
