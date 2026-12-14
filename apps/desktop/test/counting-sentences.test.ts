import { describe, expect, it } from 'vitest'
import { scanSummary } from '../src/renderer/src/lib/home-scan'
import { inventorySummary, type InventoryReading } from '../src/renderer/src/lib/tool-inventory'
import type { AdoptionReport } from '../src/shared/runtime-ipc'

describe('the sentences that count with it keep their words', () => {
  const report = (more: Partial<AdoptionReport>): AdoptionReport =>
    ({
      found: 3,
      adopted: 2,
      alreadyKnown: 0,
      imported: 0,
      descentsLearned: 0,
      named: 0,
      skipped: [],
      ...more,
    }) as AdoptionReport

  it('the scan summary says one descent and one conversation, or several', () => {
    expect(scanSummary(report({ descentsLearned: 1, named: 1 }))).toBe(
      '2 adopted, 1 descent recorded, 1 conversation this app started can be reopened again',
    )
    expect(scanSummary(report({ descentsLearned: 2, named: 2 }))).toBe(
      '2 adopted, 2 descents recorded, 2 conversations this app started can be reopened again',
    )
  })

  it('the tool summary says one other server, or several', () => {
    const reading = (servers: number): InventoryReading =>
      ({
        kind: 'published',
        own: { tools: [] },
        foreign: Array.from({ length: servers }, () => ({ tools: [{}] })),
        builtins: [],
        unclaimed: [],
      }) as unknown as InventoryReading
    expect(inventorySummary(reading(1))).toBe(
      '0 of 0 BroCrew tools confirmed · 1 from 1 other server',
    )
    expect(inventorySummary(reading(2))).toBe(
      '0 of 0 BroCrew tools confirmed · 2 from 2 other servers',
    )
  })
})
