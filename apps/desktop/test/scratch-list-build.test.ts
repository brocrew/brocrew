// Scratch only, never merged: times main's whole list build (the window's listConversations) under
// agent-like churn, with the per-phase breakdown a stall line gives.
//   LB_DB=<file>   a Default-scale fixture copy (prepared with LB_STEP=prep first)
//   LB_SYNTH=n     instead, a made-up workspace of n conversations (to dry-run the file)
import { closeSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { createSessionStore } from '../src/main/db/session-store'
import { MainThreadWork, timedMethods } from '../src/main/stall-watch'
import { RuntimeHost } from './helpers/test-host'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { homesUnder } from './helpers/scratch-host'

const FILE = process.env.LB_DB ?? ''
const SYNTH = Number(process.env.LB_SYNTH ?? (process.env.CI === 'true' ? '3800' : '0'))
const STEP = process.env.LB_STEP ?? 'run'
const EVICT = (process.env.LB_EVICT ?? '').split(',').filter((f) => f !== '')
const ROUNDS = Number(process.env.LB_ROUNDS ?? '40')
const COLD_BUILDS = Number(process.env.LB_COLD_BUILDS ?? '3')
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

function evict(): void {
  const buffer = Buffer.alloc(8 * 1024 * 1024)
  for (const file of EVICT) {
    const fd = openSync(file, 'r')
    try {
      for (let at = 0; at < statSync(file).size; ) {
        const read = readSync(fd, buffer, 0, buffer.length, at)
        if (read === 0) break
        at += read
      }
    } finally {
      closeSync(fd)
    }
  }
}
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
let seed = 77
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}

describe.skipIf(FILE === '' && SYNTH === 0)('the list build under churn', () => {
  it('times the build the window asks for, cold and then warm, with its phases', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'list-build-'))
    const file = FILE !== '' ? FILE : join(dir, 'brobot2.sqlite')
    const db = openDatabase(file)
    try {
      applyMigrations(db, MIGRATIONS)
      createRoutingParentIndex(db)
      if (STEP === 'prep') {
        db.pragma('wal_checkpoint(TRUNCATE)')
        console.info('LB prepared')
        return
      }
      const work = new MainThreadWork()
      const originalStore = createSessionStore(db, Date.now, work)
      if (SYNTH > 0)
        for (let i = 0; i < SYNTH; i += 1) {
          const id = `s${String(i)}`
          originalStore.create({ id, provider: 'claude', profileId: `p${String(i % 5)}`, cwd: dir, approvalMode: 'ask' })
          for (let n = 0; n < 5; n += 1)
            originalStore.append(id, originalStore.nextOrdinal(id), { type: 'status', state: 'working' } as never, 1000 + n)
        }
      const store = timedMethods(originalStore, 'store', work)
      const host = new RuntimeHost({
        store,
        mainThreadWork: work,
        ...neutralHostDeps(() => dir),
        createRuntime: (provider) => new FakeRuntime(provider),
        ...homesUnder(() => dir),
        readProviderConfig: fixtureProviderConfig,
        newSessionId: () => `sess_${String(Math.floor(random() * 1e9))}`,
      } as never)
      mkdirSync(join(dir, 'exports'), { recursive: true })
      const ids = (
        db.prepare('SELECT id FROM provider_session ORDER BY updated_at DESC').all() as { id: string }[]
      ).map((row) => row.id)
      const move = () => (host as unknown as { moveTheListing(): void }).moveTheListing()
      const once = async () => {
        work.take()
        const began = performance.now()
        const answer = await host.listConversations()
        const ms = performance.now() - began
        return { ms, phases: work.take(), answer }
      }
      // The first build after the host starts, caches cold when LB_EVICT names files to read through.
      const cold: number[] = []
      for (let k = 0; k < COLD_BUILDS; k += 1) {
        if (EVICT.length > 0) evict()
        move()
        const built = await once()
        cold.push(built.ms)
        const top = built.phases.slice(0, 6).map((p) => `${p.what} ${p.ms.toFixed(0)} ms (${String(p.count)}x)`)
        console.info(`LB cold build ${String(k)}: ${built.ms.toFixed(0)} ms | ${top.join(', ')}`)
      }
      const byPhase = new Map<string, number[]>()
      const builds: number[] = []
      let rows = 0
      for (let r = 0; r < ROUNDS; r += 1) {
        const id = ids[Math.floor(random() * Math.min(ids.length, 400))]!
        store.append(id, store.nextOrdinal(id), { type: 'status', state: 'working' } as never, Date.now())
        move()
        const built = await once()
        builds.push(built.ms)
        for (const p of built.phases) byPhase.set(p.what, [...(byPhase.get(p.what) ?? []), p.ms])
        rows = 'resumable' in built.answer ? built.answer.resumable.length + built.answer.unresumable.length : -1
      }
      console.info(`LB conversations listed ${String(rows)}; cold builds ${cold.map((v) => v.toFixed(0)).join(' ')} ms`)
      console.info(`LB warm builds under churn (${String(ROUNDS)}): median ${median(builds).toFixed(0)} ms, p90 ${[...builds].sort((a, b) => a - b)[Math.floor(builds.length * 0.9)]!.toFixed(0)} ms, max ${Math.max(...builds).toFixed(0)} ms`)
      const phases = [...byPhase].map(([what, v]) => ({ what, median: median(v), seen: v.length }))
      for (const p of phases.sort((a, b) => b.median - a.median).slice(0, 12))
        console.info(`LB   phase ${p.what}: median ${p.median.toFixed(1)} ms in ${String(p.seen)} builds`)
      expect(builds.length).toBe(ROUNDS)
    } finally {
      db.close()
      if (FILE === '') rmSync(dir, { recursive: true, force: true })
    }
  }, 3_600_000)
})
