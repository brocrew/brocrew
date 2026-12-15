import { expect, it } from 'vitest'
import { parseArgs } from '../src/schema.js'

it('rejects a wrong integer type before reading numeric bounds', () => {
  expect(() =>
    parseArgs(
      {
        name: 'test',
        description: 'Test',
        props: {
          limit: {
            type: 'number',
            description: 'Limit',
            integer: true,
            get min(): number {
              throw new Error('minimum read')
            },
            get max(): number {
              throw new Error('maximum read')
            },
          },
        },
      },
      { limit: '1' },
    ),
  ).toThrow('invalid arguments: "limit" must be a whole number')
})

it('reports the lower string bound first when both bounds reject', () => {
  expect(() =>
    parseArgs(
      {
        name: 'test',
        description: 'Test',
        props: { text: { type: 'string', description: 'Text', minLength: 5, maxLength: 2 } },
      },
      { text: 'abc' },
    ),
  ).toThrow('invalid arguments: "text" must be at least 5 characters')
})
