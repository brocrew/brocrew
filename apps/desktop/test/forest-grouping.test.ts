import { describe, expect, it } from 'vitest'
import { forestNodes, waitsOnIt } from '../src/renderer/src/lib/forest-graph'
import { conv, task, viewOf } from './lib/forest-fixture'

const repeated = () =>
  viewOf([
    conv('aster', null),
    conv('teo-old', 'aster', { identity: 'teo', updatedAt: 10 }),
    conv('helper', 'teo-old'),
    conv('teo-new', 'aster', { identity: 'teo', updatedAt: 20 }),
    task('teo-new', 'piece', 'W1.2', 'Review layout', 'aster'),
    conv('other-parent', null),
    conv('teo-elsewhere', 'other-parent', { identity: 'teo' }),
  ])

describe('same-agent conversations share a card under their recorded parent', () => {
  it('separates omitted parents from each other and from conversations the person started', () => {
    const view = viewOf([
      conv('left-one', 'missing-left', { identity: 'neri' }),
      conv('left-two', 'missing-left', { identity: 'neri' }),
      conv('right-one', 'missing-right', { identity: 'neri' }),
      conv('right-two', 'missing-right', { identity: 'neri' }),
      conv('root-one', null, { identity: 'neri' }),
      conv('root-two', null, { identity: 'neri' }),
    ])
    const cards = forestNodes(view, true)
    expect(cards).toHaveLength(3)
    expect(
      cards.map((node) => node.members!.map((member) => member.row.conversation).sort()).sort(),
    ).toEqual([
      ['left-one', 'left-two'],
      ['right-one', 'right-two'],
      ['root-one', 'root-two'],
    ])
    expect(cards.every((node) => node.parent === null)).toBe(true)
  })

  it('uses the newest member for status, retains every member and keeps a different parent separate', () => {
    const cards = forestNodes(repeated(), true)
    const group = cards.find((node) => node.members)!
    expect(group.members!.map((node) => node.row.conversation)).toEqual(['teo-new', 'teo-old'])
    expect(group.row.conversationRow?.updatedAt).toBe(20)
    expect(group.parent).toBe('aster')
    expect(cards.find((node) => node.row.conversation === 'helper')!.parent).toBe(
      group.row.conversation,
    )
    expect(cards.find((node) => node.row.conversation === 'teo-elsewhere')!.members).toBeUndefined()
    expect(waitsOnIt(group)).toBe(true)
    // One line per card that has a parent: aster to the group, the group to helper, the other pair.
    expect(cards.filter((node) => node.parent !== null)).toHaveLength(3)
  })

  it('groups the same profile beneath one displayed parent at every depth', () => {
    const cards = forestNodes(
      viewOf([
        conv('gallery', null),
        conv('rowan-one', 'gallery', { identity: 'rowan' }),
        conv('rowan-two', 'gallery', { identity: 'rowan' }),
        conv('mira', 'gallery'),
        conv('niko-one', 'rowan-one', { identity: 'niko', updatedAt: 10 }),
        conv('niko-two', 'rowan-one', { identity: 'niko', updatedAt: 20 }),
        conv('niko-three', 'rowan-two', { identity: 'niko', updatedAt: 30 }),
        task('niko-three', 'piece', 'W1.1', 'Check the gallery', 'rowan-two'),
        conv('niko-workshop', 'mira', { identity: 'niko' }),
        conv('inez-one', 'niko-one', { identity: 'inez' }),
        conv('inez-two', 'niko-three', { identity: 'inez' }),
      ]),
      true,
    )
    const rowan = cards.find((card) => card.row.identity === 'rowan')!
    const underRowan = cards.filter((card) => card.parent === rowan.row.conversation)
    expect(underRowan).toHaveLength(1)
    const niko = underRowan[0]!
    expect(niko.members!.map((member) => [member.row.conversation, member.parent])).toEqual([
      ['niko-three', 'rowan-two'],
      ['niko-two', 'rowan-one'],
      ['niko-one', 'rowan-one'],
    ])
    expect(waitsOnIt(niko)).toBe(true)
    const underNiko = cards.filter((card) => card.parent === niko.row.conversation)
    expect(underNiko).toHaveLength(1)
    expect(underNiko[0]!.members!.map((member) => member.row.conversation).sort()).toEqual([
      'inez-one',
      'inez-two',
    ])
    expect(cards.find((card) => card.row.conversation === 'niko-workshop')?.parent).toBe('mira')
  })

  it('keeps context parents separate even if their identities match admitted siblings', () => {
    const view = viewOf([
      conv('aster', null),
      conv('old-teo', 'aster', { identity: 'teo' }),
      conv('child', 'old-teo'),
      conv('new-teo', 'aster', { identity: 'teo' }),
    ])
    const context = {
      ...view,
      rows: view.rows.map((row) =>
        row.conversation === 'old-teo'
          ? { ...row, conversationRow: { ...row.conversationRow!, context: 'window' as const } }
          : row,
      ),
    }
    const cards = forestNodes(context, true)
    expect(cards).toHaveLength(4)
    expect(cards.every((node) => !node.members)).toBe(true)
    expect(cards.find((node) => node.row.conversation === 'child')!.parent).toBe('old-teo')
  })

  it('retains the original giver relation when the parent itself is grouped', () => {
    const cards = forestNodes(
      viewOf([
        conv('aster', null),
        conv('parent-one', 'aster', { identity: 'neri' }),
        conv('child', 'parent-one'),
        task('child', 'piece', 'W2.1', 'Draw chart', 'parent-one'),
        conv('parent-two', 'aster', { identity: 'neri' }),
      ]),
      true,
    )
    const child = cards.find((node) => node.row.conversation === 'child')!
    expect(child.parent).toBe(cards.find((node) => node.members)!.row.conversation)
    expect(waitsOnIt(child)).toBe(true)
  })
})
