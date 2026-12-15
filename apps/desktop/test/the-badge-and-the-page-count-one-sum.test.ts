import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { owedByList, owedHere, waitingCards } from '../src/renderer/src/lib/owed-here'
import type { PersonsQueue } from '../src/renderer/src/lib/persons-queue'

/**
 * The sidebar's Waiting on you badge and the page it opens count what a person owes with one
 * function, so the two numbers cannot drift apart.
 */

const rows = (n: number) => ({ rows: Array.from({ length: n }, (_, i) => ({ key: `r${i}` })) })

function queue(): PersonsQueue {
  return {
    view: ref({ count: 1, ...rows(1) }),
    asks: ref(rows(2)),
    serverRequests: ref(rows(3)),
    workWaits: ref({ todos: rows(4), incidents: rows(5), recoveries: rows(6) }),
    stalled: ref(rows(7)),
    stopped: ref(rows(8)),
  } as unknown as PersonsQueue
}

const notChosen = {
  use: [{ slug: 'ada', runsOn: { from: 'its-conversations-differ', startedOn: [] } }],
} as never

describe('what a person owes outside this window', () => {
  it('counts every population once, and the agents whose provider they must choose', () => {
    expect(owedHere(queue(), notChosen)).toBe(1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 1)
  })

  it('counts nothing for a queue that has not been read', () => {
    const empty = {
      view: ref(null),
      asks: ref(null),
      serverRequests: ref(null),
      workWaits: ref({ todos: rows(0), incidents: rows(0), recoveries: rows(0) }),
      stalled: ref(null),
      stopped: ref(null),
    } as unknown as PersonsQueue
    expect(owedHere(empty, null)).toBe(0)
  })

  it('draws every card each list counts', () => {
    const counted = queue()
    const listed = counted as unknown as Record<string, { value: { rows: { key: string }[] } }>
    const persons = {
      ...counted,
      cardRows: ref(listed.view!.value.rows),
      todoCards: ref(counted.workWaits.value.todos.rows.map((row) => ({ row }))),
      serverRequestsSettled: ref([]),
      workCards: ref({
        incidents: counted.workWaits.value.incidents.rows.map((entry) => ({ entry })),
        recoveries: counted.workWaits.value.recoveries.rows.map((entry) => ({ entry })),
      }),
      stoppedCards: ref(listed.stopped!.value.rows.map((row) => ({ row }))),
    } as unknown as PersonsQueue
    const drawn = waitingCards(persons, notChosen)
    const owed = owedByList(persons, notChosen)
    for (const list of ['questions', 'todo', 'approvals', 'work'] as const)
      expect(drawn[list], list).toHaveLength(owed[list])
  })

  it('shares one summary between the page and the rail, and both read main’s number (731)', () => {
    const screen = readFileSync(
      new URL('../src/renderer/src/components/RuntimeScreen.vue', import.meta.url),
      'utf8',
    )
    const attention = readFileSync(
      new URL('../src/renderer/src/composables/useRuntimeAttention.ts', import.meta.url),
      'utf8',
    )
    expect(attention).toMatch(/owedSummary\(\s*persons,[^)]*waitingCount\.value,?\s*\)/)
    expect(screen).not.toMatch(/owedHere\(/)
    expect(screen).toContain(':needs-you="waitingCount ?? 0"')
    expect(screen).toContain(':attention="homeNeedsYou"')
    expect(screen).toContain(':waiting-count="waitingCount"')
  })
})
