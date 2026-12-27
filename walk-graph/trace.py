from pathlib import Path

root = Path('apps/desktop/src/main')

def replace(file, old, new):
    path = root / file
    source = path.read_text()
    if source.count(old) != 1:
        raise ValueError(f'{file}: expected exactly one instrumentation site')
    path.write_text(source.replace(old, new))

replace('db/start-window-reader.ts', 'export const A_SLOW_WINDOW_READ_US = 1_000_000', 'export const A_SLOW_WINDOW_READ_US = 0')
replace('db/start-window-reader.ts', 'const debug = debugIsOn()', 'const debug = true')
replace('db/start-window-reader.ts', "import { debugIsOn, logDebug } from '../logging/log'", '')
replace('db/start-window-reader.ts', "logDebug('window-reader-timing', phase, { pid: process.pid, workerId, ...facts })",
        "console.log('BENCH-WORKER', JSON.stringify({ phase, workerId, ...facts }))")
replace('window-read-askers.ts', "type Answered = 'read' | 'joined' | 'kept'",
        """type Answered = 'read' | 'joined' | 'kept'
let askId = 0
const benchOwner = new AsyncLocalStorage<{ asker: string; askId: number }>()
export const benchCountAs = <T>(asker: string, run: () => T): T =>
  benchOwner.run({ asker, askId: ++askId }, run)
export function benchAsker() {
  const owner = benchOwner.getStore() ?? asking.getStore()
  return { asker: owner?.asker ?? 'other', askId: owner?.askId ?? null }
}""")
replace('window-read-askers.ts', 'readonly asker: string; forThePerson: boolean', 'readonly asker: string; readonly askId: number; forThePerson: boolean')
replace('window-read-askers.ts', 'const store = { asker, forThePerson }', 'const store = { asker, forThePerson, askId: ++askId }')
replace('window-read-askers.ts', "  one[answered]++", """  console.log('BENCH-ASK', JSON.stringify({ kind, answered, ...benchAsker(), atMs: Date.now() }))
  one[answered]++""")
replace('db/window-worker-reader.ts', "import { aPersonIsAsking }", "import { aPersonIsAsking, benchAsker }")
replace('db/window-worker-reader.ts', "this.reportTiming?.('enqueue', {",
        "this.reportTiming?.('enqueue', { ...benchAsker(), atMs: Date.now(),")
replace('database/window-read-cache.ts', 'import { noteWindowAsk }', 'import { benchAsker, noteWindowAsk }')
replace('database/window-read-cache.ts', 'for (let attempt = 0; attempt < 2; attempt++) {', """for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1)
        console.log('BENCH-RETRY', JSON.stringify({ kind: query.kind, ...benchAsker(), atMs: Date.now() }))""")

replace('runtime/waiting-count.ts', 'export interface CountedWaiting', """import { benchCountAs } from '../window-read-askers'

export interface CountedWaiting""")
replace('runtime/waiting-count.ts', 'read = this.read()', "read = benchCountAs('waiting count', () => this.read())")
replace('runtime/host-split/change-tracking.ts',
        'this.host.moveThePersons()\n    }',
        """console.log('BENCH-INVALIDATION', JSON.stringify({ cause: what, atMs: Date.now() }))
      this.host.moveThePersons()
    }""")
replace('runtime/host-split/change-tracking.ts',
        'this.host.moveThePersons()\n    this.host.aServiceMayTakeItsNext',
        """console.log('BENCH-INVALIDATION', JSON.stringify({ cause: 'state moved', atMs: Date.now() }))
    this.host.moveThePersons()
    this.host.aServiceMayTakeItsNext""")

replace('db/window-reader.worker.ts', "import { sampleWorkerMemoryAfterRead }",
        "import { profileRead, shouldProfile } from './graph-bench-profile'\nimport { sampleWorkerMemoryAfterRead }")
replace('db/window-reader.worker.ts', "port.on('message', (incoming: unknown) => {",
        "port.on('message', async (incoming: unknown) => {")
replace('db/window-reader.worker.ts',
        'result = reader.read(query, () => flag !== undefined && Atomics.load(flag, 0) !== 0)',
        """const read = () => reader.read(query, () => flag !== undefined && Atomics.load(flag, 0) !== 0)
          result = shouldProfile(query.kind) ? await profileRead(query.kind, id, read) : read()""")
