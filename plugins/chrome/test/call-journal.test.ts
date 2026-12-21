import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createCallJournal, errorKind } from '../src/callJournal.js'
import type { CallJournal } from '../src/callJournal.js'
import { blocking } from '../src/blockingStep.js'
import { harnessWithTab, removeHarnessesWithTab } from './fakes.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

const dirs: string[] = []
const journals: CallJournal[] = []
afterEach(async () => {
  for (const j of journals.splice(0)) j.close()
  await removeHarnessesWithTab()
  await removeTempHomes(dirs.splice(0))
})
function journal(now?: () => number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'call-journal-'))
  dirs.push(dir)
  const j = createCallJournal({ dir, version: '9.9.9', ...(now ? { now } : {}) })
  journals.push(j)
  const lines = () =>
    fs
      .readdirSync(dir)
      .filter((n) => n.startsWith('chrome-calls-'))
      .sort()
      .flatMap((n) => fs.readFileSync(path.join(dir, n), 'utf8').trim().split('\n'))
      .map((l) => JSON.parse(l) as Record<string, unknown>)
  return { dir, j, lines }
}
const PRIVATE = 'https://private.example/account?token=abc'

it('a slow call is written with the time it spent in each phase and nothing from the page', () => {
  let t = 1_000_000
  const { j, lines } = journal(() => t)
  const trace = j.begin(
    'navigate',
    { tabId: 't12', url: PRIVATE, timeoutMs: 45000 },
    new AbortController().signal,
  )
  trace.phase('download-policy', () => ({ policyQueued: 2, policyOldestMs: 41000 }))
  t += 44_000
  trace.phase('tool')
  trace.stage('page-ready')
  t += 3_000
  trace.end({})
  const call = lines().find((l) => l.kind === 'call')!
  expect(call).toMatchObject({
    tool: 'navigate',
    tab: 't12',
    timeoutMs: 45000,
    ms: 47000,
    outcome: 'ok',
    slowestPhase: 'download-policy',
    policyQueued: 2,
    policyOldestMs: 41000,
    phases: [
      ['tool', 0],
      ['download-policy', 44000],
      ['tool', 0],
      ['action', 3000],
    ],
  })
  expect(JSON.stringify(lines())).not.toContain('private.example')
})

it('a call the caller gives up on is written at once with where it waited, and again when it ends', () => {
  let t = 0
  const { j, lines } = journal(() => t)
  const holder = j.begin('evaluate', { tabId: 't3' }, new AbortController().signal)
  const releaseTab = holder.hold('tab:t3')
  const caller = new AbortController()
  const trace = j.begin('snapshot', { tabId: 't3' }, caller.signal)
  t += 1_000
  trace.phase('tab-turn', trace.holderOf('tab:t3'))
  t += 60_000
  caller.abort()
  expect(lines().find((l) => l.kind === 'gave-up')).toMatchObject({
    tool: 'snapshot',
    afterMs: 61000,
    phase: 'tab-turn',
    phaseMs: 60000,
    behindCall: holder.id,
    behindTool: 'evaluate',
    behindRunningMs: 61000,
  })
  t += 9_000
  releaseTab()
  holder.end({})
  trace.end({ error: 'Error: cancelled before tab t3 was ready; nothing was sent' })
  const late = lines().find((l) => l.kind === 'call' && l.tool === 'snapshot')!
  expect(late).toMatchObject({
    outcome: 'tool-error',
    errorKind: 'cancelled',
    finishedAfterGiveUpMs: 9000,
    slowestPhase: 'tab-turn',
  })
})

it('keeps only a category of an error, never its text', () => {
  const { j, lines } = journal()
  const trace = j.begin('navigate', { tabId: 't1' }, new AbortController().signal)
  trace.end({
    error: `NAVIGATION_FAILED t1: net::ERR_FAILED; current URL ${PRIVATE}`,
    isError: false,
  })
  expect(lines().find((l) => l.kind === 'call')).toMatchObject({
    outcome: 'tool-error',
    errorKind: 'navigation-failed',
  })
  expect(JSON.stringify(lines())).not.toContain('private.example')
  expect(errorKind('tab t1 was not ready within 15 s (the browser did not answer)')).toBe(
    'not-ready',
  )
})

it('counts every call per tool each hour, so rates can be computed', () => {
  let t = Date.UTC(2026, 11, 1, 10, 59, 0)
  const { j, lines } = journal(() => t)
  for (const tool of ['list_tabs', 'list_tabs', 'click'])
    j.begin(tool, {}, new AbortController().signal).end({})
  t += 120_000
  j.begin('click', {}, new AbortController().signal).end({})
  expect(lines().find((l) => l.kind === 'hour')).toMatchObject({
    hour: '2026-12-01T10:00:00.000Z',
    tools: {
      list_tabs: { calls: 2, slow: 0, gaveUp: 0, errors: 0 },
      click: { calls: 1, slow: 0, gaveUp: 0, errors: 0 },
    },
  })
})

it('keeps one file per day for 15 days, and a full day keeps only its hourly lines', () => {
  let t = Date.UTC(2026, 11, 1, 10, 0, 0)
  const { dir, j } = journal(() => t)
  const old = path.join(dir, 'chrome-calls-2026-11-15.jsonl')
  const kept = path.join(dir, 'chrome-calls-2026-11-17.jsonl')
  for (const f of [old, kept]) fs.writeFileSync(f, '{"kind":"start"}\n')
  t = Date.UTC(2026, 11, 2, 0, 0, 1)
  const today = path.join(dir, 'chrome-calls-2026-12-02.jsonl')
  j.begin('click', {}, new AbortController().signal).end({ error: 'Error: x' })
  expect(fs.existsSync(old)).toBe(false)
  expect(fs.existsSync(kept)).toBe(true)
  expect(fs.readFileSync(today, 'utf8')).toContain('"kind":"call"')
  fs.appendFileSync(today, 'x'.repeat(4 * 1024 * 1024) + '\n')
  j.close()
  const again = createCallJournal({ dir, version: '9.9.9', now: () => t })
  journals.push(again)
  for (let i = 0; i < 3; i++)
    again.begin('click', {}, new AbortController().signal).end({ error: 'Error: x' })
  t += 3_600_000
  again.begin('click', {}, new AbortController().signal).end({})
  const tail = fs.readFileSync(today, 'utf8').trim().split('\n').slice(-3).join('\n')
  expect(tail.match(/day-full/g)).toHaveLength(1)
  expect(tail).toContain('"kind":"hour"')
})

it('names a synchronous step that stopped the server, and records the stop itself', async () => {
  const { lines } = journal()
  await new Promise((r) => setTimeout(r, 1050))
  blocking('process-list', () => {
    const until = Date.now() + 2200
    while (Date.now() < until);
  })
  await new Promise((r) => setTimeout(r, 1100))
  expect(lines()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'blocking', step: 'process-list' }),
      expect.objectContaining({ kind: 'stall' }),
    ]),
  )
})

it('a tab call stuck in download routing is recorded in that phase, before its own wait starts', async () => {
  const { h, tabId } = await harnessWithTab()
  const { j, lines } = journal()
  Object.assign(h.browser, {
    agentCall: (_p: string[], _fn: () => Promise<unknown>, signal?: AbortSignal) =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
    downloadPolicyWait: () => ({ queued: 1, oldestMs: 30000 }),
  })
  const tools = createAgentChromeTools(h.deps)
  const caller = new AbortController()
  const trace = j.begin('snapshot', { tabId }, caller.signal)
  const done = tools
    .find((t) => t.definition.name === 'snapshot')!
    .execute({ tabId }, { signal: caller.signal, trace })
    .catch(() => undefined)
  await new Promise((r) => setTimeout(r, 20))
  caller.abort()
  await done
  expect(lines().find((l) => l.kind === 'gave-up')).toMatchObject({
    tool: 'snapshot',
    tab: tabId,
    phase: 'download-policy',
    policyQueued: 1,
    policyOldestMs: 30000,
  })
})

it('a tab call behind another call on the same tab names that call', async () => {
  const { h, tabId, page } = await harnessWithTab()
  const { j, lines } = journal()
  const tools = createAgentChromeTools(h.deps)
  const run = (tool: string, args: Record<string, unknown>, signal: AbortSignal) => {
    const trace = j.begin(tool, args, signal)
    return tools
      .find((t) => t.definition.name === tool)!
      .execute(args, { signal, trace })
      .catch(() => undefined)
      .finally(() => trace.end({}))
  }
  let finish!: () => void
  page.evaluate = (() => new Promise((r) => (finish = () => r(1)))) as typeof page.evaluate
  const first = run('evaluate', { tabId, expression: '1' }, new AbortController().signal)
  await new Promise((r) => setTimeout(r, 20))
  const caller = new AbortController()
  const second = run('snapshot', { tabId, timeoutMs: 1000 }, caller.signal)
  await new Promise((r) => setTimeout(r, 20))
  caller.abort()
  await second
  finish()
  await first
  expect(lines().find((l) => l.kind === 'gave-up')).toMatchObject({
    tool: 'snapshot',
    phase: 'tab-turn',
    behindTool: 'evaluate',
    behindGaveUp: false,
  })
})

it('a detail that throws when the caller gives up is left out, and nothing is thrown', () => {
  const { j, lines } = journal()
  const caller = new AbortController()
  const trace = j.begin('open_tab', { profile: 'p' }, caller.signal)
  let reads = 0
  trace.phase('download-policy', () => {
    if (reads++ > 0) throw new Error('profile authorization changed')
    return { policyQueued: 1 }
  })
  expect(() => caller.abort()).not.toThrow()
  expect(lines().find((l) => l.kind === 'gave-up')).toMatchObject({
    phase: 'download-policy',
    policyQueued: 1,
  })
})

it('names the call ahead with its state when the record is written, not when the wait began', () => {
  let t = 0
  const { j, lines } = journal(() => t)
  const ahead = new AbortController()
  const a = j.begin('evaluate', { tabId: 't3' }, ahead.signal)
  const releaseTab = a.hold('tab:t3')
  t = 50_000
  const b = j.begin('snapshot', { tabId: 't3', timeoutMs: 15000 }, new AbortController().signal)
  b.phase('tab-turn', b.holderOf('tab:t3'))
  t = 60_000
  ahead.abort()
  t = 65_000
  b.end({
    error:
      'Error: tab t3 was not ready within 15 s (an earlier call on this tab is still running); nothing was sent',
  })
  expect(lines().find((l) => l.kind === 'call' && l.tool === 'snapshot')).toMatchObject({
    errorKind: 'not-ready',
    slowestPhase: 'tab-turn',
    behindCall: a.id,
    behindGaveUp: true,
    behindRunningMs: 65000,
  })
  t = 70_000
  releaseTab()
  a.end({})
})

it('adds up every synchronous step per hour, and the time they stopped the server during a call', () => {
  let t = Date.UTC(2026, 11, 1, 10, 59, 0)
  const { j, lines } = journal(() => t)
  const trace = j.begin('list_tabs', {}, new AbortController().signal, 'call-7f3a')
  for (let i = 0; i < 3; i++)
    blocking('volume-identity', () => {
      const until = Date.now() + 30
      while (Date.now() < until);
    })
  t += 6_000
  trace.end({})
  const call = lines().find((l) => l.kind === 'call')!
  expect(call).toMatchObject({ appCall: 'call-7f3a', tool: 'list_tabs' })
  expect(call.blockedMs as number).toBeGreaterThanOrEqual(75)
  t += 60_000
  j.begin('list_tabs', {}, new AbortController().signal).end({})
  const hour = lines().find((l) => l.kind === 'hour') as { blocking: Record<string, { n: number }> }
  expect(hour.blocking['volume-identity']!.n).toBe(3)
  expect(lines().some((l) => l.kind === 'blocking')).toBe(false)
})

it('counts a step nested in another once in the time the server was stopped', () => {
  let t = 0
  const { j, lines } = journal(() => t)
  const trace = j.begin('open_tab', { profile: 'p' }, new AbortController().signal)
  const spin = (ms: number) => {
    const until = Date.now() + ms
    while (Date.now() < until);
  }
  blocking('shared-registry', () => {
    spin(40)
    blocking('volume-identity', () => spin(120))
  })
  t = 6_000
  trace.end({})
  const call = lines().find((l) => l.kind === 'call')!
  expect(call.blockedMs as number).toBeGreaterThanOrEqual(150)
  expect(call.blockedMs as number).toBeLessThan(260)
})
