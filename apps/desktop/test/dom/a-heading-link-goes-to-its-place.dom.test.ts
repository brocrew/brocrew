import { afterEach, expect, it } from 'vitest'
import DocumentBody from '../../src/renderer/src/components/DocumentBody.vue'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const lines = Array.from({ length: 60 }, (_, line) => `Line ${line}`)
const source = [
  '[Beds](#beds--pots) [Nowhere](#missing)',
  ...lines,
  '## Beds & pots',
  ...lines,
].join('\n\n')

it('a link in a document goes to its heading, and one without a heading does nothing', () => {
  const { host } = mount(DocumentBody, { source }, { width: 600, height: 500 })
  const address = location.href
  const heading = () => host.querySelector('.md-doc h2')!.getBoundingClientRect().top
  const link = (name: string) =>
    [...host.querySelectorAll<HTMLElement>('.md-doc a')].find((one) => one.textContent === name)!
  const before = heading()

  link('Nowhere').click()
  expect(heading()).toBe(before)
  link('Beds').click()
  expect(heading()).toBeLessThan(before)
  expect(location.href).toBe(address)
})
