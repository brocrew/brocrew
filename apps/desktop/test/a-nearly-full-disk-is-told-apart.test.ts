import { describe, expect, it, vi } from 'vitest'
import { diskNearlyFull, NEARLY_FULL_BYTES, usableFreeBytes } from '../src/main/storage/disk-room'

const reads = (bytes: number | null) => vi.fn(async () => bytes)

describe('a nearly full disk', () => {
  it('does not ask for the system estimate when there is room or the read fails', async () => {
    const room = reads(0)
    expect(await diskNearlyFull(reads(NEARLY_FULL_BYTES), room)).toBe(false)
    expect(await diskNearlyFull(reads(null), room)).toBeNull()
    expect(room).not.toHaveBeenCalled()
  })

  it.each([
    ['there is no other figure', null, true],
    ['the computer cannot make more room either', NEARLY_FULL_BYTES - 1, true],
    ['the computer frees room by itself', NEARLY_FULL_BYTES, false],
  ])('when little is free and %s', async (_when, room, said) => {
    expect(await diskNearlyFull(reads(NEARLY_FULL_BYTES - 1), reads(room))).toBe(said)
  })
})

describe('the free room a person can use', () => {
  it.each([
    ['the system has no figure of its own', 10, null, 10],
    ['the system can free more by itself', 10, 70, 70],
    ['its figure is no help on this volume', 10, 0, 10],
    ['the plain figure cannot be read', null, 70, null],
  ])('when %s', async (_when, free, room, usable) => {
    expect(await usableFreeBytes(reads(free), reads(room))).toBe(usable)
  })
})
