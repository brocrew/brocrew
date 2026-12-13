import { expect, it } from 'vitest'
import { conversationRowTitle } from '../../src/renderer/src/lib/conversation-row-view'
import type { RailSectionRow } from '../../src/renderer/src/composables/useRailSections'

const brobotRow = (over: Partial<RailSectionRow> = {}): RailSectionRow =>
  ({ sessionId: 'sess_0a1b2c3d', label: 'BroBot', brobot: true, named: null, ...over }) as never

it('a BroBot row without an address reads as its agent, never as its session id', () => {
  expect(conversationRowTitle(brobotRow(), null)).toBe('BroBot')
  expect(conversationRowTitle(brobotRow(), undefined)).toBe('BroBot')
})

it('a BroBot row with an address keeps it, and its title after it', () => {
  const identity = { conversation: 'sess_0a1b2c3d', address: 'W1.2', title: 'Plan', author: null }
  expect(conversationRowTitle(brobotRow(), identity)).toBe('W1.2 · Plan')
})
