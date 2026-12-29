import { afterEach, describe, expect, it } from 'vitest'
import { readLocalTimeFrom } from '../src/shared/local-time'
import {
  THE_BLOCK_BEGINS,
  whatThisAppAddsToATurn,
} from '../src/main/runtime/what-this-app-adds-to-a-turn'
import { PARIS } from './lib/paris-zone'

describe('this app adds a block at the end of what a turn hands its agent', () => {
  describe('the words', () => {
    const NOW = new Date(2026, 9, 9, 10, 42).getTime()
    const MINUTE = 60_000
    const THE_MARKER = 'This app adds what follows; the message above comes first.'

    it('🔴 a person’s turn carries the mark, that their message comes first, and the time — and nothing of a list it was not given', () => {
      const block = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: true,
        thePersonLastWroteAt: NOW - MINUTE,
        questions: null,
        waiting: null,
      })
      const lines = block.split('\n')
      expect(lines).toHaveLength(3)
      expect(lines[0]).toBe(THE_BLOCK_BEGINS)
      expect(lines[1]).toBe(THE_MARKER)
      expect(lines[2]).toMatch(/^It is .*2026.*\.$/)
      // ⛔ When the person last wrote is for a turn this app started: theirs says nothing of it.
      expect(block).not.toContain('last wrote')
    })

    it('⚑ a turn this app started also says when the person last wrote, by its day when that was not today', () => {
      const today = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: false,
        thePersonLastWroteAt: NOW - 87 * MINUTE,
        questions: null,
        waiting: null,
      }).split('\n')
      expect(today).toHaveLength(3)
      expect(today[1]).toBe(THE_MARKER)
      expect(today[2]).toMatch(
        /^It is .*2026.*\. The person last wrote in this conversation at [^.]*09[^.]*15[^.]*\.$/,
      )
      expect(today[2]).not.toContain('assume they have read nothing')
      const yesterday = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: false,
        thePersonLastWroteAt: NOW - 17 * 60 * MINUTE,
        questions: null,
        waiting: null,
      })
      expect(yesterday).toMatch(
        /The person last wrote in this conversation at [^.]*8[^.]*42[^.]*\.$/,
      )
      const unknown = whatThisAppAddsToATurn({
        now: NOW,
        aPersonStartedIt: false,
        thePersonLastWroteAt: null,
        questions: null,
        waiting: null,
      })
      // An unknown time says nothing, so nothing is said: the time alone.
      expect(unknown.split('\n')).toHaveLength(3)
      expect(unknown.split('\n')[2]).toMatch(/^It is .*2026.*\.$/)
      expect(unknown).not.toMatch(/last wrote|wrote here/)
    })
  })

  describe('the offset beside each time', () => {
    const linesAt = (now: string, breadDue = now): string[] =>
      whatThisAppAddsToATurn({
        now: Date.parse(now),
        aPersonStartedIt: true,
        thePersonLastWroteAt: null,
        questions: null,
        waiting: null,
        extra: {
          scheduledWork: [
            {
              id: 's1',
              kind: 'reminder',
              from: { conversation: 'c1', title: 'Ada', named: 'W1 · Baking' },
              to: { kind: 'person' },
              title: 'Bread',
              text: 'Bread',
              nextDueAt: Date.parse(breadDue),
              dailyAt: null,
              everyHours: null,
              reminderOccurrences: [],
              held: null,
              lastDelivery: null,
            },
          ],
        },
      }).split('\n')

    afterEach(() => readLocalTimeFrom(() => null))

    it('is the computer’s own, on both sides of a clock change', () => {
      readLocalTimeFrom(() => PARIS)
      expect(linesAt('2027-03-28T00:59:00Z')[2]).toMatch(/2027.*01:59.*\(UTC\+01:00\)\.$/)
      expect(linesAt('2027-03-28T01:00:00Z')[2]).toMatch(/2027.*03:00.*\(UTC\+02:00\)\.$/)
      // The hour that comes twice in autumn reads the same but for its offset.
      expect(linesAt('2026-10-25T00:30:00Z')[2]).toMatch(/02:30.*\(UTC\+02:00\)\.$/)
      expect(linesAt('2026-10-25T01:30:00Z')[2]).toMatch(/02:30.*\(UTC\+01:00\)\.$/)
    })

    it('follows the computer’s zone when its rule changed, not the zone data this app came with', () => {
      const moved = Date.UTC(2026, 8, 20)
      readLocalTimeFrom(() => ({
        before: -12_600_000,
        changes: [{ at: moved, offset: 20_700_000 }],
        rule: { standard: 20_700_000, daylight: null },
      }))
      expect(linesAt('2026-09-19T12:00:00Z')[2]).toMatch(/08:30.*\(UTC-03:30\)\.$/)
      expect(linesAt('2026-12-29T03:15:00Z')[2]).toMatch(/09:00.*\(UTC\+05:45\)\.$/)
      expect(linesAt('2027-07-01T03:15:00Z')[2]).toMatch(/09:00.*\(UTC\+05:45\)\.$/)
    })

    it('is each scheduled time’s own, also when the clock changes before it', () => {
      readLocalTimeFrom(() => PARIS)
      const lines = linesAt('2026-10-24T07:00:00Z', '2026-10-26T08:00:00Z')
      expect(lines[2]).toMatch(/09:00.*\(UTC\+02:00\)\.$/)
      expect(lines.find((line) => line.includes('Bread'))).toMatch(/09:00.*\(UTC\+01:00\) · from/)
    })
  })
})
