import { execFile } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { timeProgramStarts } from '../src/main/program-starts'
import { MainThreadWork, startStallWatch } from '../src/main/stall-watch'

const run = promisify(execFile)

/** The lines of a watch whose one tick comes after `slow`. */
const linesOf = (slow: (work: MainThreadWork) => void): string[] => {
  const work = new MainThreadWork()
  const lines: string[] = []
  let tick = (): void => {}
  const watch = startStallWatch({
    work,
    log: (line) => lines.push(line),
    setInterval: (each) => (tick = each),
    clearInterval: () => {},
    later: (run) => run(),
    observeGc: false,
  })
  slow(work)
  tick()
  watch.stop()
  return lines
}

it.each([
  ['/a/made-up/folder/claude', 'claude'],
  ['/a/made-up/folder/codex.exe', 'codex'],
  ['/a/made-up/folder/fictional-tool', 'another program'],
])('a freeze says that starting %s held the app, as %s', async (file, name) => {
  const holdTheStart = (): void => {
    const until = performance.now() + 700
    while (performance.now() < until);
  }
  let start: Promise<unknown> = Promise.resolve()
  const lines = linesOf((work) => {
    timeProgramStarts(work)
    subscribe('tracing:child_process.spawn:start', holdTheStart)
    start = run(file)
    unsubscribe('tracing:child_process.spawn:start', holdTheStart)
  })
  await expect(start).rejects.toThrow('ENOENT')
  expect(lines).toHaveLength(1)
  expect(lines[0]).toMatch(new RegExp(`during it: starting ${name} \\d{3,4} ms`))
  expect(lines[0]).not.toMatch(/made-up|fictional/)
})

it('a real start is timed and runs as before', async () => {
  const work = new MainThreadWork()
  timeProgramStarts(work)
  const { stdout } = await run(process.execPath, ['-p', '"it ran"'])
  expect(stdout.trim()).toBe('it ran')
  expect(work.take().map(({ what }) => what)).toEqual(['starting another program'])
})
