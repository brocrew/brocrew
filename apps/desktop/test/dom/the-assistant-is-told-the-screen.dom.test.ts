import { afterEach, expect, it } from 'vitest'
import { whatIsOnScreen } from '../../src/renderer/src/lib/what-is-on-screen'

afterEach(() => document.body.replaceChildren())

/** The ids it tells of a page with this in it, in their order. */
function told(html: string): string[] {
  document.body.innerHTML = `<div class="shell"><main>${html}</main></div>`
  return [
    ...whatIsOnScreen('a fictional page', []).matchAll(/\((?:conversation|request) (\w+)\)/g),
  ].map(([, id]) => id!)
}
const card = (id: string, left: number, top: number): string =>
  `<div class="vue-flow__node" style="position:absolute;left:${left}px;top:${top}px;width:100px;height:40px"><div data-conversation="${id}" style="height:40px">${id}</div></div>`

it('numbers the cards of a graph line by line, as they stand', () => {
  const cards = [card('low', 10, 200), card('right', 200, 12), card('left', 10, 20)]
  expect(told(cards.join(''))).toEqual(['left', 'right', 'low'])
})

it('leaves out what was moved out sideways, and what a panel covers', () => {
  const graph = `<div style="position:relative;overflow:hidden;width:150px;height:100px">${card('seen', 10, 10)}${card('gone', 160, 10)}</div>`
  const covered = '<div inert><p data-request-id="covered">Covered</p></div>'
  expect(told(graph + covered)).toEqual(['seen'])
})
