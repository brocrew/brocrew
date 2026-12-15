import { describe, expect, it } from 'vitest'
import { counted } from '../src/shared/count-words'

describe('the one wording for a number and what it counts', () => {
  it('says one thing singular and every other number plural', () => {
    expect(counted(0, 'item')).toBe('0 items')
    expect(counted(1, 'item')).toBe('1 item')
    expect(counted(2, 'item')).toBe('2 items')
    expect(counted(12, 'conversation')).toBe('12 conversations')
  })
})
