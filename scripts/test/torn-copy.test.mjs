import { describe, expect, it, vi } from 'vitest'
import { whileTorn } from '../lib/torn-copy.mjs'

/**
 * The step reads a copy of a database the app is writing, and a copy taken mid-write can be torn:
 * SQLite says so, and the next copy is whole. That one answer is retried; any other failure is not.
 */
const torn = Object.assign(new Error('Command failed'), {
  stderr: 'Error: stepping, database disk image is malformed (11)\n',
})

describe('reading a copy of a database that is being written', () => {
  it('reads again when the copy was torn, and returns the first whole read', () => {
    const read = vi
      .fn()
      .mockImplementationOnce(() => {
        throw torn
      })
      .mockImplementation(() => 'rows')
    expect(whileTorn(read)).toBe('rows')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('gives up after its tries, with the error it last saw', () => {
    const read = vi.fn(() => {
      throw torn
    })
    expect(() => whileTorn(read, 3)).toThrow(torn)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('does not read again for any other failure', () => {
    const other = Object.assign(new Error('Command failed'), { stderr: 'Error: no such table\n' })
    const read = vi.fn(() => {
      throw other
    })
    expect(() => whileTorn(read)).toThrow(other)
    expect(read).toHaveBeenCalledTimes(1)
  })
})
