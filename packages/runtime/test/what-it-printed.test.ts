import { expect, it } from 'vitest'
import { whatItPrinted } from '../src/internal/what-it-printed'

it('shows the end of what a program printed, and nothing when it printed nothing', () => {
  expect(whatItPrinted('\u001B[31mError:\u001B[0m no space left on device\n', {})).toBe(
    'Error: no space left on device',
  )
  expect(whatItPrinted(`${'a'.repeat(3_000)}the end`, {})).toMatch(/^a{1993}the end$/)
  expect(whatItPrinted(' \n', {})).toBeUndefined()
})

it.each([
  ['the key it was handed', 'refused fictional-endpoint-key', 'refused …'],
  ['a key in a variable', 'env: fictional-variable-value', 'env: …'],
  ['a key it was not started with', 'key sk-ant-fictional-0123456789 is wrong', 'key … is wrong'],
  ['a header', 'Authorization: Bearer fictional.token.value', 'Authorization: Bearer …'],
  ['no ordinary setting', 'limit 4096 reached', 'limit 4096 reached'],
])('leaves out %s', (_, printed, shown) => {
  const env = { FICTIONAL_API_KEY: 'fictional-variable-value', MAX_TOKENS: '4096', HOME: '/fern' }
  expect(whatItPrinted(printed, env, 'fictional-endpoint-key')).toBe(shown)
})
