import { describe, expect, it } from 'vitest'
import { sanitizeDownloadName } from '../src/files.js'

describe('download names Windows can hold', () => {
  it('ends a name cut to fit without a space or a dot', () => {
    const name = `${'a'.repeat(119)} bbb`
    expect(sanitizeDownloadName(name, 'win32')).toBe('a'.repeat(119))
  })
})
