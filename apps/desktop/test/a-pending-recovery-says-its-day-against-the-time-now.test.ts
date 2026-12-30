import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, watch } from 'vue'
import { createPersonsQueue, type PersonsQueue } from '../src/renderer/src/lib/persons-queue'
import { whenSaid } from '../src/renderer/src/lib/work-waits'
import type { WorkIncident } from '../src/shared/work-incidents'
import { askedOfAPerson, routedProviderQuestion } from './helpers/queue-fixtures'
import { readScreenModules } from './lib/runtime-screen-source'

/**
 * A piece cut by a usage limit says when it picks up again: "at 09:00", "tomorrow at 09:00". The
 * day is worked out against the screen's clock, so that clock has to be the time now when the
 * sentence is drawn — also when a pending recovery is the only thing waiting.
 */

const SCREEN = readScreenModules('useRuntimeAttention')

/** The screen's own clock and the watch that decides when it ticks. */
function theScreensClock(): string {
  const start = SCREEN.indexOf('const clock = ref(Date.now())')
  const end = SCREEN.indexOf('onUnmounted(() => {', start)
  if (start < 0 || end < 0) throw new Error('the screen lost its clock')
  return ts.transpileModule(SCREEN.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText
}

const EVENING = new Date(2026, 10, 28, 23, 0).getTime()
const RESUMES = new Date(2026, 10, 29, 9, 0).getTime()

const RECOVERY: WorkIncident = {
  piece: 'piece-fictional',
  label: 'W9.1',
  title: null,
  holder: 'fictional-worker',
  holderName: 'Fictional Worker',
  giver: null,
  giverName: null,
  recovery: { because: 'usage-limit', resumesAt: RESUMES },
  kind: 'recovery-pending',
  since: EVENING - 60_000,
}

const EMPTY = {
  rows: [],
  walk: 'every-conversation-that-routed',
  ledgers: 0,
  rowsUnread: 0,
} as const

const TO_DO = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_fictional', at: EVENING - 120_000 }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Check the fictional report.', files: [] } },
)

function aScreen(
  somethingElseWaits: boolean,
  waits: { questions: Parameters<PersonsQueue['supply']>[0]; incidents: WorkIncident[] } = {
    questions: EMPTY,
    incidents: [RECOVERY],
  },
) {
  const persons = createPersonsQueue()
  const needsYou = ref<unknown[]>(somethingElseWaits ? [{ key: 'fictional:request' }] : [])
  const clock = runInNewContext(`${theScreensClock()}\n;clock`, {
    ref,
    watch,
    needsYou,
    persons,
    Date: globalThis.Date,
    setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args),
    clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
  }) as { value: number }
  // The screen's look supplies the queue with the clock as it stands, every few seconds.
  const look = (): void =>
    persons.supply(
      waits.questions,
      EMPTY,
      {
        held: new Set(),
        answerable: new Map(),
        answeredFromHere: new Set(),
        now: clock.value,
        lastLookAnswered: { questions: true, decisions: true },
      },
      { travel() {}, settle() {}, takeOver() {}, open() {} },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { incidents: waits.incidents, lastLookAnswered: true },
    )
  const says = (): string | undefined => persons.workWaits.value.recoveries.rows[0]?.says
  const todoAge = (): string | null | undefined => persons.workWaits.value.todos.rows[0]?.when
  return { look, says, todoAge }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(EVENING)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a pending recovery says its day against the time now', () => {
  it.each([
    ['with something else waiting', true],
    ['when it is the only thing waiting', false],
  ])('the next morning it says today, %s', async (_, somethingElseWaits) => {
    const screen = aScreen(somethingElseWaits)
    screen.look()
    expect(screen.says()).toContain(`picks up again ${whenSaid(RESUMES, EVENING)},`)
    expect(whenSaid(RESUMES, EVENING)).toMatch(/^tomorrow at /)

    // Overnight, with the window open, so the screen's watchers run; the look runs again at 08:00.
    await vi.advanceTimersByTimeAsync(9 * 60 * 60 * 1000)
    screen.look()

    expect(whenSaid(RESUMES, Date.now())).toMatch(/^at /)
    expect(screen.says()).toContain(`picks up again ${whenSaid(RESUMES, Date.now())},`)
  })
})

it('says how old a to-do is against the time now when it is the only thing waiting', async () => {
  const screen = aScreen(false, { questions: { ...EMPTY, rows: [TO_DO] }, incidents: [] })
  screen.look()
  expect(screen.todoAge()).toBe('2m ago')
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  screen.look()
  expect(screen.todoAge()).toBe('12m ago')
})
