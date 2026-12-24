import { expect, it } from 'vitest'
import { whatItPrinted } from '../src/internal/what-it-printed'

it('shows the end of what a program printed as plain text, and nothing when it printed nothing', () => {
  expect(whatItPrinted('\u001B[31mError:\u001B[0m the disk is full\n')).toBe(
    'Error: the disk is full',
  )
  expect(whatItPrinted(`${'a'.repeat(3_000)}the end`)).toMatch(/^a{1993}the end$/)
  expect(whatItPrinted(`${'a'.repeat(100)}\n${'b'.repeat(1_950)}\nthe end`)).toMatch(
    /^b{1950}\nthe end$/,
  )
  expect(whatItPrinted(' \n')).toBeUndefined()
})
