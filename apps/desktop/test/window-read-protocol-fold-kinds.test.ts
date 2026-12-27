import { expect, it } from 'vitest'
import {
  keepsFolds,
  keepsFoldsWithoutAToken,
  takesAFoldToken,
  windowReadQuery,
  type WindowReadQuery,
} from '../src/main/database/window-read-protocol'

const token = { token: 'fictional-token', changed: [] }
const kept = [
  ['routes', {}],
  ['listing', {}],
  ['publication', { kept: [] }],
  ['incidents', {}],
  ['checkpoint', {}],
] as const
const askedOnly = [
  ['reconciliation-folds', { holders: [] }],
  ['work-given', { sessionId: 'fictional' }],
  ['work-given-edges', { sessionId: 'fictional' }],
  ['work-under', { level: 'under', of: 'fictional', list: 'open', limit: 20 }],
  ['pieces-given', { givers: ['fictional'] }],
  ['board-given', { givers: ['fictional'], listing: 'open', limit: 20, kept: [] }],
  ['files', { sessionId: 'fictional', givers: [] }],
  ['link-state', { nameNeeded: false, sessionId: 'fictional', represented: [] }],
] as const
const noToken = [
  ['reconciliation-owners', {}],
  ['schedule-evidence', { sessionId: 'fictional' }],
  ['activity', { from: 0, to: 1 }],
  ['forest-nodes', { conversations: ['fictional'], drawn: [], hidden: [] }],
  ['target-history', { sessionId: 'fictional', target: { kind: 'brief', label: 'W1.1' } }],
  [
    'forest',
    {
      asked: {
        scope: { is: 'the-tree-of', conversation: 'fictional' },
        measuredFrom: 0,
        running: [],
        hidden: [],
        insteadOf: [],
      },
    },
  ],
] as const

const query = (kind: string, fields: object, reuse?: object): WindowReadQuery =>
  windowReadQuery.parse({ kind, ...fields, ...(reuse === undefined ? {} : { reuse }) })

it('a query takes a fold token exactly when its wire shape has a reuse field', () => {
  for (const [kind, fields] of [...kept, ...askedOnly]) {
    expect(takesAFoldToken(query(kind, fields)), kind).toBe(true)
    expect(() => query(kind, fields, token), kind).not.toThrow()
  }
  for (const [kind, fields] of noToken) {
    expect(takesAFoldToken(query(kind, fields)), kind).toBe(false)
    expect(() => query(kind, fields, token), kind).toThrow()
  }
})

it('the worker keeps the folds of five kinds always and of eight only when it is handed a token', () => {
  for (const [kind, fields] of kept) {
    expect(keepsFoldsWithoutAToken(kind), kind).toBe(true)
    expect(keepsFolds(query(kind, fields)), kind).toBe(true)
    expect(keepsFolds(query(kind, fields, token)), kind).toBe(true)
  }
  for (const [kind, fields] of askedOnly) {
    expect(keepsFoldsWithoutAToken(kind), kind).toBe(false)
    expect(keepsFolds(query(kind, fields)), kind).toBe(false)
    expect(keepsFolds(query(kind, fields, token)), kind).toBe(true)
  }
  for (const [kind, fields] of noToken) {
    expect(keepsFoldsWithoutAToken(kind), kind).toBe(false)
    expect(keepsFolds(query(kind, fields)), kind).toBe(false)
  }
})
