import { describe, expect, it } from 'vitest'
import {
  THE_BLOCK_BEGINS,
  whatThisAppAddsToATurn,
} from '../src/main/runtime/what-this-app-adds-to-a-turn'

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
})
