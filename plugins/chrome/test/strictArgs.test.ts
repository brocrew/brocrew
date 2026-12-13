import { expect, it } from 'vitest'
import { validateArgs, type PropSchema } from '../src/shared/strictArgs.js'

it.each([
  ['string', 7, 1, '"arg" must be a string'],
  ['string', 'value', 1, null],
  ['number', 'value', 1, '"arg" must be a number'],
  ['number', Infinity, 1, '"arg" must be a number'],
  ['number', 7, 2, null],
  ['integer', 1.5, 2, '"arg" must be a whole number'],
] as const)('preserves argument schema reads for %s and %s', (type, value, reads, error) => {
  let count = 0
  const prop = {
    get type() {
      if (++count > reads) throw new Error('unexpected schema type read')
      return type
    },
  } as PropSchema
  const errors = validateArgs({ type: 'object', properties: { arg: prop } }, { arg: value })
  expect(errors).toEqual(error === null ? [] : [error])
  expect(count).toBe(reads)
})
