import { inflateSync } from 'node:zlib'
import { expect } from 'vitest'

/** A PNG with one data chunk: its size, and its rows, each after its filter byte. */
export function plainPng(png: Buffer): { width: number; height: number; rows: Buffer } {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect(png.subarray(37, 41).toString()).toBe('IDAT')
  return {
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    rows: inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))),
  }
}
