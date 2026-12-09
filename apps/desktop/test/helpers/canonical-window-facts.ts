import { expect } from 'vitest'
import type { WindowReadResult, WindowRoutes } from '../../src/main/database/window-read-protocol'

/** Independent engines have independent opaque reuse handles, but identical canonical facts. */
export function canonicalWindowFacts(value: WindowReadResult) {
  if (value.kind === 'incidents') return { ...value, routing: canonicalRoutes(value.routing) }
  if (value.kind === 'routes') return canonicalRoutes(value)
  throw new Error('Expected a routing or incidents answer')
}

function canonicalRoutes(value: WindowRoutes) {
  const { cacheToken, snapshot, ...facts } = value
  expect(cacheToken).toEqual(expect.any(String))
  expect(snapshot).toEqual(expect.any(String))
  expect(facts.routingDelta).toBeUndefined()
  return facts
}
