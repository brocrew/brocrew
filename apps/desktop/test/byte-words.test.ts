import { describe, expect, it } from 'vitest'
import { inWords, sizeWords } from '../src/shared/byte-words'

describe('the one wording for a file’s size', () => {
  it.each([
    [0, '0 B'],
    [70, '70 B'],
    [1023, '1023 B'],
    [1024, '1 KB'],
    [1536, '2 KB'],
    [2150, '2 KB'],
    [1024 ** 2 - 1, '1024 KB'],
    [1024 ** 2, '1.0 MB'],
    [1.4 * 1024 ** 2, '1.4 MB'],
    [1536 * 1024, '1.5 MB'],
    [100 * 1024 ** 2, '100.0 MB'],
    [5 * 1024 ** 3, '5120.0 MB'],
  ])('says %s bytes as %s', (bytes, words) => {
    expect(sizeWords(bytes)).toBe(words)
  })
})

describe('the one wording for disk space', () => {
  it.each([
    [0, '1 MB'],
    [1, '1 MB'],
    [499_999, '1 MB'],
    [500_000, '1 MB'],
    [1_500_000, '2 MB'],
    [999_999_999, '1000 MB'],
    [1e9, '1.0 GB'],
    [1.25e9, '1.3 GB'],
    [12.34e9, '12.3 GB'],
  ])('says %s bytes as %s', (bytes, words) => {
    expect(inWords(bytes)).toBe(words)
  })
})
