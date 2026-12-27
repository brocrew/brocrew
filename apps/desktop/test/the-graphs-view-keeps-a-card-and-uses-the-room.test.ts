import { describe, expect, it } from 'vitest'
import { viewOfTree } from '../src/renderer/src/lib/forest-view'

const pane = { width: 1000, height: 600 }
const tree = { x: 0, y: 0, width: 2000, height: 3000 }
const card = (x: number, y: number) => ({ x, y, width: 300, height: 200 })

describe('where the Graph stands', () => {
  it('puts the card at the place asked for when the tree goes on around it', () => {
    const view = viewOfTree(tree, pane, 1, { card: card(800, 1400), at: { x: 350, y: 200 } })
    expect(view).toEqual({ x: -450, y: -1200, zoom: 1 })
  })

  it('leaves no empty room before the first or after the last column', () => {
    const middle = { x: 350, y: 200 }
    expect(viewOfTree(tree, pane, 1, { card: card(0, 1400), at: middle }).x).toBe(24)
    const last = viewOfTree(tree, pane, 1, { card: card(1700, 1400), at: middle })
    expect(last.x + tree.width).toBe(pane.width - 24)
  })

  it('shows the whole card although it stood partly outside', () => {
    const view = viewOfTree(tree, pane, 0.5, { card: card(800, 1400), at: { x: 960, y: -80 } })
    expect(view.x + 800 * 0.5 + 300 * 0.5).toBe(pane.width - 24)
    expect(view.y + 1400 * 0.5).toBe(24)
  })

  it('centres a tree that fits, whatever was asked for', () => {
    const small = { x: 40, y: 20, width: 600, height: 300 }
    const view = viewOfTree(small, pane, 1, { card: card(40, 20), at: { x: 0, y: 0 } })
    expect(view).toEqual({ x: 160, y: 130, zoom: 1 })
  })

  it('stays where it is without a card, as long as the tree fills the pane', () => {
    expect(viewOfTree(tree, pane, 1, null, { x: -300, y: -900 })).toMatchObject({ x: -300, y: -900 })
    expect(viewOfTree(tree, pane, 1, null, { x: -300, y: -9000 }).y).toBe(600 - 24 - 3000)
  })
})
