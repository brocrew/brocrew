import { describe, expect, it } from 'vitest'
import {
  aTurnIsRunning,
  takesAMessage,
  takesWriting,
  type ComposerState,
} from '../src/renderer/src/lib/composer-state'

/**
 * What each composer state allows, in one table: whether a turn is running (Stop and Esc apply) and
 * whether the box can be written in, and whether a message can go.
 */
const STATES: readonly {
  state: ComposerState
  running: boolean
  writing: boolean
  takes: boolean
}[] = [
  { state: 'idle', running: false, writing: true, takes: true },
  { state: 'busy', running: true, writing: true, takes: true },
  { state: 'starting', running: false, writing: false, takes: false },
  { state: 'frozen', running: true, writing: true, takes: false },
]

describe('what each composer state allows', () => {
  it.each(STATES)('$state: running $running, writing $writing, sending $takes', (row) => {
    expect(aTurnIsRunning(row.state)).toBe(row.running)
    expect(takesWriting(row.state)).toBe(row.writing)
    expect(takesAMessage(row.state)).toBe(row.takes)
  })
})
