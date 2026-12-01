import { describe, expect, it } from 'vitest'
import { circularWaits, type SweptPiece } from '../src/main/runtime/circular-waits'

/** A piece the sweep reads as validly waiting, with no holder working on it. */
const waiting = (piece: string, more: Partial<SweptPiece> = {}): SweptPiece => ({
  piece,
  waiting: true,
  driving: false,
  ...more,
})

describe('589 · the work check finds pieces that wait on each other', () => {
  describe('a circle', () => {
    it('two pieces marked waiting on each other', () => {
      expect(
        circularWaits([waiting('a', { waitsOnPiece: 'b' }), waiting('b', { waitsOnPiece: 'a' })]),
      ).toMatchObject([
        { piece: 'a', waitsOn: 'b', through: 'its-wait' },
        { piece: 'b', waitsOn: 'a', through: 'its-wait' },
      ])
    })

    it('a parent held by its child, while the child is marked waiting on the parent', () => {
      expect(
        circularWaits([
          waiting('p', { waitsOnChildren: ['c'] }),
          waiting('c', { waitsOnPiece: 'p' }),
        ]),
      ).toMatchObject([
        { piece: 'p', waitsOn: 'c', through: 'its-child' },
        { piece: 'c', waitsOn: 'p', through: 'its-wait' },
      ])
    })

    it('three pieces, each waiting on the next', () => {
      expect(
        circularWaits([
          waiting('a', { waitsOnPiece: 'b' }),
          waiting('b', { waitsOnPiece: 'c' }),
          waiting('c', { waitsOnPiece: 'a' }),
        ]),
      ).toMatchObject([
        { piece: 'a', waitsOn: 'b', through: 'its-wait' },
        { piece: 'b', waitsOn: 'c', through: 'its-wait' },
        { piece: 'c', waitsOn: 'a', through: 'its-wait' },
      ])
    })

    it('says which circle each piece is on', () => {
      const [a, b, y, z] = circularWaits([
        waiting('a', { waitsOnPiece: 'b' }),
        waiting('b', { waitsOnPiece: 'a' }),
        waiting('y', { waitsOnPiece: 'z' }),
        waiting('z', { waitsOnPiece: 'y' }),
      ])
      expect(a?.circle).toBe(b?.circle)
      expect(y?.circle).toBe(z?.circle)
      expect(a?.circle).not.toBe(y?.circle)
    })

    it('names only the pieces on the circle, not one that waits on it from outside', () => {
      expect(
        circularWaits([
          waiting('outside', { waitsOnPiece: 'a' }),
          waiting('a', { waitsOnPiece: 'b' }),
          waiting('b', { waitsOnPiece: 'a' }),
        ]).map((one) => one.piece),
      ).toEqual(['a', 'b'])
    })

    it('names the link that goes round its own circle when a piece has another one too', () => {
      // p waits on x, which only leads into the circle of y and z: p's own circle is through c.
      expect(
        circularWaits([
          waiting('p', { waitsOnPiece: 'x', waitsOnChildren: ['c'] }),
          waiting('c', { waitsOnPiece: 'p' }),
          waiting('x', { waitsOnPiece: 'y' }),
          waiting('y', { waitsOnPiece: 'z' }),
          waiting('z', { waitsOnPiece: 'y' }),
        ]),
      ).toMatchObject([
        { piece: 'p', waitsOn: 'c', through: 'its-child' },
        { piece: 'c', waitsOn: 'p', through: 'its-wait' },
        { piece: 'y', waitsOn: 'z', through: 'its-wait' },
        { piece: 'z', waitsOn: 'y', through: 'its-wait' },
      ])
    })
  })

  describe('no circle', () => {
    const pair = (a: Partial<SweptPiece>, b: Partial<SweptPiece> = {}): SweptPiece[] => [
      waiting('a', { waitsOnPiece: 'b', ...a }),
      waiting('b', { waitsOnPiece: 'a', ...b }),
    ]

    it('when one holder is working on its piece, or something is on its way to it', () => {
      expect(circularWaits(pair({ driving: true }))).toEqual([])
    })

    it('when one piece also waits on something no piece ends: a person, an answer, a time or a job', () => {
      expect(circularWaits(pair({ waitsOnMore: true }))).toEqual([])
    })

    it('when the other piece is not validly waiting: working, unresolved or unread', () => {
      expect(circularWaits(pair({}, { waiting: false }))).toEqual([])
    })

    it('when a chain ends at a piece that is being worked on', () => {
      expect(
        circularWaits([
          waiting('a', { waitsOnPiece: 'b' }),
          waiting('b', { waitsOnPiece: 'c' }),
          waiting('c', { driving: true }),
        ]),
      ).toEqual([])
    })

    it('when a piece comes back to itself only through a piece that has ended', () => {
      expect(
        circularWaits([
          waiting('a', { waitsOnPiece: 'b' }),
          waiting('b', { waiting: false, waitsOnPiece: 'a' }),
        ]),
      ).toEqual([])
    })

    it('when a parent has an open child that does not hold it', () => {
      expect(
        circularWaits([waiting('p', { waitsOnMore: true }), waiting('c', { waitsOnPiece: 'p' })]),
      ).toEqual([])
      expect(circularWaits([waiting('p'), waiting('c', { waitsOnPiece: 'p' })])).toEqual([])
    })

    it('when a parent is held by two children and only one waits back on it', () => {
      expect(
        circularWaits([
          waiting('p', { waitsOnChildren: ['c', 'd'] }),
          waiting('c', { waitsOnPiece: 'p' }),
          waiting('d', { waiting: false }),
        ]),
      ).toEqual([])
    })

    it('when another open child of the parent has no row in the sweep', () => {
      expect(
        circularWaits([
          waiting('p', { waitsOnChildren: ['c', 'd'] }),
          waiting('c', { waitsOnPiece: 'p' }),
        ]),
      ).toEqual([])
    })

    it('when a child holds a parent, but the sweep names none of its open children', () => {
      expect(
        circularWaits([
          waiting('p', { waitsOnChildren: [], waitsOnPiece: 'q' }),
          waiting('q', { waitsOnPiece: 'p' }),
        ]),
      ).toEqual([])
    })

    it('when a piece waits on a piece the sweep did not read', () => {
      expect(
        circularWaits([
          waiting('a', { waitsOnPiece: 'b' }),
          waiting('b', { waitsOnPiece: 'unread' }),
        ]),
      ).toEqual([])
    })
  })
})
