import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const main = 'apps/desktop/src/main'
function edit(file, changes) {
  const path = join(main, file)
  let source = readFileSync(path, 'utf8')
  for (const [from, to] of changes) {
    if (source.split(from).length !== 2) throw new Error(file + ': missing or duplicate ' + from)
    source = source.replace(from, to)
  }
  writeFileSync(path, source)
}
writeFileSync(join(main, 'question-startup-probe.ts'), `
import { writeFileSync } from 'node:fs'
const timing: { listAcceptedAt?: number; repairFinishedAt?: number; questionStartedAt?: number;
  questionSelectedAt?: number; questionPath?: string; usableListing?: boolean; writerCalls: number; payloadLedgers: number } = { writerCalls: 0, payloadLedgers: 0 }
const now = () => performance.timeOrigin + performance.now()
export function acceptedListing() { timing.listAcceptedAt ??= now() }
let recordedListingAnswer = false
export function answeredFullListing() {
  if (recordedListingAnswer) return
  recordedListingAnswer = true
  const path = process.env.STARTUP_TIMING_TRACE
  if (path !== undefined) writeFileSync(path + '.listing-complete', '')
}
export function reachedQuestions(path?: string) {
  timing.questionStartedAt = now()
  if (path !== undefined) timing.questionPath = path
}
export function choseQuestionOwners(usableListing: boolean) {
  timing.questionSelectedAt = now()
  timing.usableListing = usableListing
  timing.questionPath ??= usableListing ? 'already-ready' : 'writer'
}
export function repairedOnWriter() { timing.writerCalls++ }
export function readQuestionPayloads() { timing.payloadLedgers++ }
export function finishedRepair() { timing.repairFinishedAt = now() }
export function saveQuestionTrace() {
  const path = process.env.STARTUP_TIMING_TRACE
  if (path !== undefined) writeFileSync(path, JSON.stringify(timing))
}
`)
edit('index.ts', [
  ["import { MainThreadWork } from './stall-watch'", "import { MainThreadWork } from './stall-watch'\nimport { acceptedListing, answeredFullListing, saveQuestionTrace } from './question-startup-probe'"],
  ["              const refused = 'refused' in listing", "              answeredFullListing()\n              const refused = 'refused' in listing"],
  ['                firstListAcceptedAt ??= performance.now()', '                acceptedListing()\n                firstListAcceptedAt ??= performance.now()'],
  ["  app.on('will-quit', () => lifetime.noteQuitPhase('will-quit'))", "  app.on('will-quit', () => lifetime.noteQuitPhase('will-quit'))\n  app.once('will-quit', saveQuestionTrace)"],
])
const host = 'runtime/runtime-host.ts'
const joinStep = '        yield () => waitForStartupQuestionListing(host.windowReads)\n'
const candidate = readFileSync(join(main, host), 'utf8').includes(joinStep)
edit(host, [
  ["import { errorMessage } from '@brobot2/runtime/wire-values'", "import { errorMessage } from '@brobot2/runtime/wire-values'\nimport { choseQuestionOwners, finishedRepair, reachedQuestions, repairedOnWriter } from '../question-startup-probe'"],
  ['    const sayRepairs = (): void => {', '    const sayRepairs = (): void => {\n      finishedRepair()'],
  ['          settled = settledRequestOwners(host.windowReads.currentListing())',
   (candidate ? '' : '          reachedQuestions()\n') +
     '          settled = settledRequestOwners(host.windowReads.currentListing())\n          choseQuestionOwners(settled !== undefined)'],
  ['            asked += host.deps.store.settleStrandedRequests(', '            repairedOnWriter()\n            asked += host.deps.store.settleStrandedRequests('],
])
if (candidate) {
  edit(host, [
    [joinStep, `        yield () => {
          const pending = waitForStartupQuestionListing(host.windowReads)
          reachedQuestions(pending !== undefined ? 'joined' :
            host.windowReads.currentListing() !== undefined ? 'already-ready' : 'writer')
          return pending
        }
`],
  ])
}

edit('db/session-store-parts/ledger-events.ts', [
  ["import type { SessionStatus } from '@brobot2/shared'", "import type { SessionStatus } from '@brobot2/shared'\nimport { readQuestionPayloads } from '../../question-startup-probe'"],
  ['          const launched = selectALaunch.get(asker.id, generation) !== undefined',
   '          const launched = selectALaunch.get(asker.id, generation) !== undefined\n          if (launched) readQuestionPayloads()'],
])
