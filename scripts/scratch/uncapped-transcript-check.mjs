import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const testFile = 'apps/desktop/test/filtered-transcripts-keep-their-answers.test.ts'
const limit = '    resourceLimits: { maxOldGenerationSizeMb: 64 },\n'
const testSource = readFileSync(testFile, 'utf8')
if (testSource.split(limit).length !== 2) throw new Error('Expected exactly one worker limit.')
writeFileSync(testFile, testSource.replace(limit, ''))
mkdirSync('receipts', { recursive: true })
const head = spawnSync('git', ['rev-parse', 'HEAD', 'HEAD^'], { encoding: 'utf8' })
if (head.status !== 0) throw new Error(head.stderr)
writeFileSync('receipts/source.txt', `${head.stdout}${process.platform} ${process.arch} ${process.version}\n`)

let failures = 0
for (let trial = 1; trial <= 30; trial++) {
  const started = Date.now()
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      '--project', 'desktop',
      '--maxWorkers=1',
      testFile,
      '-t', 'answers a long filtered transcript',
    ],
    { encoding: 'utf8', timeout: 90_000, killSignal: 'SIGKILL' },
  )
  const log = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')
  writeFileSync(`receipts/trial-${trial}.log`, log)
  const passed = result.status === 0 && /1 passed \| 1 skipped/.test(log)
  failures += Number(!passed)
  const line = [trial, passed ? 'passed' : 'failed', result.status, result.signal, Date.now() - started].join('\t')
  appendFileSync('receipts/results.tsv', `${line}\n`)
  console.log(line)
  if (!passed) console.log(log.slice(-6000))
}
console.log(`${30 - failures}/30 uncapped reads passed`)
process.exitCode = Number(failures > 0)
