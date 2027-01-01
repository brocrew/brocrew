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

writeFileSync(join(main, 'cold-quit-observer.ts'), `
import { appendFileSync, writeFileSync } from 'node:fs'
let repair = 'not started'
let listing = 'not requested'
export function observeRepair(phase: string) { repair = phase }
export function observeListing(phase: 'waiting' | 'answered') {
  if (listing === 'answered') return
  listing = phase
  const path = process.env.STARTUP_TIMING_TRACE
  if (phase === 'answered' && path !== undefined) writeFileSync(path + '.listing-complete', '')
}
export function observeQuit() {
  const path = process.env.STARTUP_TIMING_TRACE
  if (path !== undefined)
    appendFileSync(path + '.quit-state', JSON.stringify({ at: Date.now(), repair, listing }) + '\\n')
}
`)
edit('index.ts', [
  ["import { MainThreadWork } from './stall-watch'", "import { MainThreadWork } from './stall-watch'\nimport { observeListing, observeQuit } from './cold-quit-observer'"],
  ['          const finishFirstList =', "          if (aListingAsk(kind)) observeListing('waiting')\n          const finishFirstList ="],
  ['                firstListAcceptedAt ??= performance.now()', "                observeListing('answered')\n                firstListAcceptedAt ??= performance.now()"],
  ["  app.on('before-quit', (event) => lifetime.beforeQuit(event))", "  app.on('before-quit', observeQuit)\n  app.on('before-quit', (event) => lifetime.beforeQuit(event))"],
])
edit('runtime/runtime-host.ts', [
  ["import { errorMessage } from '@brobot2/runtime/wire-values'", "import { errorMessage } from '@brobot2/runtime/wire-values'\nimport { observeRepair } from '../cold-quit-observer'"],
  ["            selected = host.deps.store.startupRepairOwners(phase)", "            observeRepair(phase)\n            selected = host.deps.store.startupRepairOwners(phase)"],
  ["        const messages = host.deps.store.settleStrandedMessagesInSteps(", "        observeRepair('held messages')\n        const messages = host.deps.store.settleStrandedMessagesInSteps("],
  ["        waiting += message.value", "        waiting += message.value\n        observeRepair('questions')"],
  ["          selected = host.deps.store.startupRepairOwners('work')", "          observeRepair('work and background state')\n          selected = host.deps.store.startupRepairOwners('work')"],
  ["      this.finishStartup = () => {\n        sayRepairs()", "      this.finishStartup = () => {\n        observeRepair('finished')\n        sayRepairs()"],
])
