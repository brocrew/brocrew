import { describe, expect, it } from 'vitest'
import {
  aTurnIsRunning,
  takesAMessage,
  type ComposerState,
} from '../src/renderer/src/lib/composer-state'

/**
 * What each composer state allows, in one table: whether a turn is running (Stop and Esc apply) and
 * whether the box takes a message (typing and Send apply).
 */
const STATES: readonly { state: ComposerState; running: boolean; takes: boolean }[] = [
  { state: 'idle', running: false, takes: true },
  { state: 'busy', running: true, takes: true },
  { state: 'starting', running: false, takes: false },
  { state: 'frozen', running: true, takes: false },
]

describe('what each composer state allows', () => {
  it.each(STATES)('$state: a turn running is $running, a message taken is $takes', (row) => {
    expect(aTurnIsRunning(row.state)).toBe(row.running)
    expect(takesAMessage(row.state)).toBe(row.takes)
  })
})
