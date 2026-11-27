import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { liveScriptSource } from './live-script-source.mjs'
import {
  childAfterItsLauncher,
  fakeProcesses,
  identity,
  lifecycleOver,
  recordedLifecycle,
} from './owned-process-fakes.mjs'
import { captureProcessIdentity, defaultReadProcessIdentity } from '../lib/owned-process.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/** What `stop()` answers when it could not verify the launcher and signalled nothing. */
const launcherUnverified = (launcher) => ({
  complete: false,
  signals: 0,
  remaining: [],
  exiting: [],
  unverifiable: [launcher.pid],
  refused: [],
})

describe('owned process identity', () => {
  it('captures every immutable identity field twice and refuses an identity that changes mid-capture', () => {
    const source = identity({
      pid: 101,
      start: 'Tue Sep 1 12:00:00 2026',
      executable: '/repo/Electron',
      parentPid: 100,
      pgid: 100,
      command: '/repo/Electron --remote-debugging-port=49152',
    })
    const captured = captureProcessIdentity(101, { readIdentity: () => source })

    expect(captured).toEqual(source)
    expect(Object.isFrozen(captured)).toBe(true)
    source.start = 'reused pid'
    source.command = 'foreign command'
    expect(captured.start).toBe('Tue Sep 1 12:00:00 2026')
    expect(captured.command).toBe('/repo/Electron --remote-debugging-port=49152')

    let sample = 0
    expect(
      captureProcessIdentity(101, {
        readIdentity: () => identity({ pid: 101, start: `sample-${sample++}` }),
      }),
    ).toBeNull()
  })

  it('does not let a change of run state look like a change of process', () => {
    // `runState` is read on every sample and compared against nothing: a process moves between `S`,
    // `R` and `SN` while it runs, and a capture that refused on that would refuse every busy process.
    let sample = 0
    const captured = captureProcessIdentity(102, {
      readIdentity: () => identity({ pid: 102, runState: sample++ === 0 ? 'S' : 'R' }),
    })
    expect(captured).not.toBeNull()
    expect(captured.runState).toBe('R')
  })
})

/**
 * The real `ps` parse, against a real process, with `ps` itself as the oracle.
 *
 * Every other test here injects `readIdentity`, leaving the reader unasserted. It is a positional
 * parse of a multi-field `ps` line where `lstart` is the only field with spaces; putting `state`
 * after it instead of before, or reading the wrong capture group, makes `start` the state letter
 * and `runState` empty, so no zombie is ever recognised. The oracle is one `ps` per field, a read
 * with no positions to get wrong.
 */
// This oracle reads POSIX ps fields; Windows process enumeration has a different interface.
describe.skipIf(process.platform === 'win32')('reading one process out of ps', () => {
  const askPs = (field) =>
    execFileSync('ps', ['-ww', '-p', String(process.pid), '-o', `${field}=`], {
      encoding: 'utf8',
    }).trim()

  it('lands every field where ps says it is, including the one with spaces in it', () => {
    const read = defaultReadProcessIdentity(process.pid)

    expect(read).not.toBeNull()
    expect(read.pid).toBe(process.pid)
    expect(read.start).toBe(askPs('lstart'))
    expect(read.parentPid).toBe(Number(askPs('ppid')))
    expect(read.pgid).toBe(Number(askPs('pgid')))
    expect(read.executable).toBe(askPs('comm'))
    // Non-empty and not the start time: an empty `runState` is what a mis-ordered field list produces,
    // and it reads as "not a zombie" about every process.
    //
    // `state` is the one field on the line that MOVES, so the oracle is its SHAPE rather than a second
    // reading: two samples of it disagree whenever load changes across the pair, which a parallel run
    // does, and that showed up as an intermittent red naming a process state.
    //
    // The shape still carries the positional claim: a state letter with optional flags is not the date
    // `lstart` produces, not the digits `pgid` produces, and not the lowercase `comm`.
    const A_PS_STATE = /^[A-Z][A-Za-z+<>]*$/
    expect(read.runState).toMatch(A_PS_STATE)
    // The control that keeps that regex honest: `ps` itself has to satisfy it.
    expect(askPs('state')).toMatch(A_PS_STATE)
    expect(read.runState).not.toBe('')
    // ...and it is none of its NEIGHBOURS on the same line, which is the mis-order this test is named
    // after.
    expect([read.start, String(read.pgid), String(read.parentPid), read.executable]).not.toContain(
      read.runState,
    )
    expect(read.start).toMatch(/\d{4}$/)
  })

  it('says gone, rather than throwing, when ps has no row for a pid', () => {
    // Five candidates, and `ps` itself decides which count. A pid freshly vacated by a collected child
    // is the only kind this can honestly ask about, and the OS may hand that number straight to
    // something else. Asking `ps` first keeps this an assertion about the MAPPING (exit status 1 ->
    // `null`) rather than a bet on pid allocation.
    const absent = []
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const pid = Number(execFileSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' }).trim())
      let stillThere = true
      try {
        execFileSync('ps', ['-p', String(pid)], { stdio: ['ignore', 'ignore', 'ignore'] })
      } catch {
        stillThere = false
      }
      if (!stillThere) absent.push(pid)
    }

    expect(absent.length).toBeGreaterThan(0)
    for (const pid of absent) expect(defaultReadProcessIdentity(pid)).toBeNull()
  })
})

describe('ownership-scoped teardown', () => {
  it('signals a saved child after it reparents to init, then disarms and stays idempotent', () => {
    const launcher = identity({ pid: 200, parentPid: 50, pgid: 200, command: 'pnpm launch' })
    const listener = identity({
      pid: 201,
      parentPid: 200,
      pgid: 200,
      executable: '/repo/Electron',
      command: '/repo/Electron --remote-debugging-port=49152',
    })
    const fake = fakeProcesses(launcher, listener)
    const events = new EventEmitter()
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      eventEmitter: events,
      killer(pid, signal) {
        signals.push([pid, signal])
        if (pid === -launcher.pid) {
          fake.processes.delete(launcher.pid)
          // This is the path a process-group-only reaper would lose.
          fake.processes.set(listener.pid, { ...listener, parentPid: 1 })
        }
        if (pid === listener.pid) fake.processes.delete(listener.pid)
      },
    })
    lifecycle.remember(listener.pid)

    expect(events.listenerCount('exit')).toBe(1)
    const first = lifecycle.stop()
    expect(first).toMatchObject({ complete: true, signals: 2, remaining: [], unverifiable: [] })
    expect(signals).toEqual([
      [-launcher.pid, 'SIGTERM'],
      [listener.pid, 'SIGTERM'],
    ])
    expect(events.listenerCount('exit')).toBe(0)
    expect(lifecycle.armed).toBe(false)

    expect(lifecycle.stop()).toBe(first)
    expect(lifecycle.kill9()).toBe(first)
    expect(signals).toHaveLength(2)
  })

  it('never signals a reused pid, and does not wait for one either', () => {
    const launcher = identity({ pid: 300, parentPid: 50, pgid: 300, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const { signals, lifecycle } = recordedLifecycle(fake, launcher, { attempts: 2 })

    // The pid still exists and `lstart` says the kernel started it at a different moment, which is
    // the one thing a live process cannot arrange. It is somebody else's.
    fake.processes.set(launcher.pid, { ...launcher, start: 'replacement launcher' })
    const result = lifecycle.stop()

    expect(result).toMatchObject({ complete: true, remaining: [], exiting: [] })
    expect(signals).toEqual([])
  })

  /**
   * The launcher half (complete) is above. The child half is not complete: same `lstart` means the
   * same process, still in the table and still holding its files, and calling that complete would
   * let the caller remove a directory it is still writing into.
   *
   * The safety property is asserted here too: an identity that no longer matches earns no `kill`.
   */
  it('waits for a saved child that is still in the table under a name it no longer answers to', () => {
    const launcher = identity({ pid: 300, parentPid: 50, pgid: 300, command: 'pnpm launch' })
    const child = identity({
      pid: 301,
      parentPid: 300,
      pgid: 300,
      executable: '/repo/Electron',
      command: '/repo/Electron --owned',
    })
    // Exactly what macOS `ps` reports for a process being torn down: the launcher is gone, and the
    // child keeps its pid, its start and its group while `comm` and `command` become `(Electron)`.
    const { fake, signals, lifecycle } = childAfterItsLauncher(launcher, child, {
      parentPid: 1,
      executable: '(Electron)',
      command: '(Electron)',
    })
    const waiting = lifecycle.stop()

    expect(waiting).toMatchObject({ complete: false, remaining: [], exiting: [child.pid] })
    // It is waited for and never signalled: the whole identity is what earns a `kill`.
    expect(signals).toEqual([])

    // ...and the moment it leaves the table, the same lifecycle completes.
    fake.processes.delete(child.pid)
    expect(lifecycle.stop()).toMatchObject({ complete: true, exiting: [] })
  })

  /**
   * Regression guard for a launcher that has already exited and is only waiting to be collected.
   *
   * The launcher is the CALLER's own direct child, so nobody but the caller can collect it, and
   * `blockingPause` stops the caller's event loop. If it counted as still-there, it would hold the
   * whole 40-attempt bound (a ~300 ms reap became 13.1-15.8 s and a red on a green product). A
   * zombie holds no descriptor and no page; it cannot be what the removal is racing.
   */
  it('does not wait for a pid that has already exited and is only waiting to be collected', () => {
    const launcher = identity({ pid: 310, parentPid: 50, pgid: 310, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const lifecycle = lifecycleOver(fake, launcher, {
      // A freeze is not an ending: `kill9` sends `SIGSTOP` before it kills, and a fake that treated every
      // signal alike would collect the launcher before the kill, passing this test for the wrong reason.
      killer: (pid, signal) => {
        if (signal === 'SIGSTOP') return
        fake.processes.set(launcher.pid, {
          ...launcher,
          runState: 'Z',
          executable: '<defunct>',
          command: '<defunct>',
        })
      },
      attempts: 40,
    })

    const result = lifecycle.kill9()
    expect(result).toMatchObject({ complete: true, remaining: [], exiting: [] })
    // One attempt, not forty: the bound is not what ended this.
    expect(result.signals).toBe(1)
  })

  /**
   * A zombie the identity comparison cannot tell from a live process.
   *
   * macOS rewrites a zombie's `comm` to `<defunct>`, so there the state check could sit anywhere below
   * `sameRememberedProcess` and nothing would move; Linux's `ps` reports `comm` unchanged. This is
   * that shape: every identity field intact, `Z` the only thing that says the process is finished.
   * Read after the identity comparison it is `alive`, and the teardown signals a table row until its
   * bound runs out.
   */
  it('sees a collected pid even when every identity field still matches', () => {
    const launcher = identity({ pid: 350, parentPid: 50, pgid: 350, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => {
        signals.push([pid, signal])
        if (signal === 'SIGSTOP') return
        fake.processes.set(launcher.pid, { ...launcher, runState: 'Z' })
      },
      attempts: 40,
    })

    const result = lifecycle.kill9()
    expect(result).toMatchObject({ complete: true, remaining: [], exiting: [] })
    // The freeze comes first, on the same group, and only then the kill.
    expect(signals).toEqual([
      [-launcher.pid, 'SIGSTOP'],
      [-launcher.pid, 'SIGKILL'],
    ])
  })

  it('tells a collected pid from one that is still coming down, on the state alone', () => {
    const launcher = identity({ pid: 330, parentPid: 50, pgid: 330, command: 'pnpm launch' })
    const dying = identity({ pid: 331, parentPid: 330, pgid: 330, command: '/repo/Electron' })
    const collected = identity({ pid: 332, parentPid: 330, pgid: 330, command: '/repo/Electron' })
    const fake = fakeProcesses(launcher, dying, collected)
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: () => {},
      attempts: 1,
    })
    lifecycle.remember(dying.pid)
    lifecycle.remember(collected.pid)

    fake.processes.delete(launcher.pid)
    // Identical to `ps` in every field the identity holds. The only difference is the state, and the
    // whole ruling turns on it.
    fake.processes.set(dying.pid, {
      ...dying,
      runState: '?E',
      executable: '(Electron)',
      command: '(Electron)',
    })
    fake.processes.set(collected.pid, {
      ...collected,
      runState: 'Z',
      executable: '(Electron)',
      command: '(Electron)',
    })

    expect(lifecycle.kill9()).toMatchObject({ complete: false, exiting: [dying.pid] })
  })

  /**
   * A child that appears while the teardown is deciding what to kill.
   *
   * `inspect()` is one `ps` per remembered pid times three fields (81 ms on a seven-pid lifecycle,
   * two to three times that under a full `pnpm run ci`), and the app can spawn during it. What it
   * spawns is a provider CLI that `codex-transport` starts `detached`: it leads its own process
   * group, so the group signal never reaches it and only a `remember()` can. A second discovery right
   * before the signal shrinks that window from an `inspect()` to a `ps -A`.
   */
  it('discovers a descendant that appears between the first scan and the signal', () => {
    const launcher = identity({ pid: 340, parentPid: 50, pgid: 340, command: 'pnpm launch' })
    const late = identity({
      pid: 341,
      parentPid: 340,
      // Its OWN group, which is what `detached: true` buys a provider child, and what makes `kill(-340)`
      // miss it entirely.
      pgid: 341,
      command: '/repo/codex app-server',
    })
    const fake = fakeProcesses(launcher)
    const signals = []
    let scans = 0
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => {
        signals.push([pid, signal])
        if (signal === 'SIGSTOP') return
        if (pid === -launcher.pid) fake.processes.delete(launcher.pid)
        if (pid === late.pid) fake.processes.delete(late.pid)
      },
      // The first scan is the one above `inspect()`; the app spawns during it, so only the second
      // scan — the one immediately before the signal — can see the child.
      discoverDescendants: () => {
        scans += 1
        if (scans === 1) return []
        fake.processes.set(late.pid, { ...late })
        return [{ pid: late.pid }]
      },
    })

    const result = lifecycle.kill9()

    expect(scans).toBeGreaterThanOrEqual(2)
    expect(signals).toContainEqual([late.pid, 'SIGKILL'])
    expect(result).toMatchObject({ complete: true, remaining: [], exiting: [] })
  })

  /**
   * The freeze closes the window the late second scan can only shrink.
   *
   * The app spawns while the teardown decides, so the order is the fix: `SIGSTOP` the group, and
   * only then ask what is under it. The fake spawns only while the tree is running. If the freeze
   * were removed, `scans` would still find the child on its second pass, so this asserts the SIGSTOP
   * lands before the scan that finds the child and before any kill.
   */
  it('⛔ freezes the group BEFORE the scan that decides what it owns, and kills only after', () => {
    const launcher = identity({ pid: 360, parentPid: 50, pgid: 360, command: 'pnpm launch' })
    const late = identity({
      pid: 361,
      parentPid: 360,
      pgid: 361,
      command: '/repo/codex app-server',
    })
    const fake = fakeProcesses(launcher)
    const events = []
    let frozen = false
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => {
        events.push(`${signal} ${String(pid)}`)
        if (signal === 'SIGSTOP') {
          if (pid === -launcher.pid) frozen = true
          return
        }
        fake.processes.delete(Math.abs(pid))
      },
      discoverDescendants: () => {
        events.push('scan')
        // A frozen tree spawns nothing. Before the freeze this scan finds an empty tree; the child exists
        // only because the app was still running when the first pass ran.
        if (!frozen) return []
        fake.processes.set(late.pid, { ...late })
        return [{ pid: late.pid }]
      },
    })

    const result = lifecycle.kill9()

    // The freeze is the FIRST thing, before any scan and before any kill.
    expect(events[0]).toBe(`SIGSTOP ${String(-launcher.pid)}`)
    expect(events.indexOf('scan')).toBe(1)
    // ...and the child the scan then found was frozen before it was killed, so it could not have
    // written a byte between being seen and being ended.
    expect(events.indexOf(`SIGSTOP ${String(late.pid)}`)).toBeLessThan(
      events.indexOf(`SIGKILL ${String(late.pid)}`),
    )
    expect(events.every((event, index) => !event.startsWith('SIGKILL') || index > 1)).toBe(true)
    expect(result).toMatchObject({ complete: true, refused: [], remaining: [] })
  })

  /**
   * A child already remembered is frozen by pid, not left to the group signal.
   *
   * `codex-transport` spawns `detached: true`, so the child calls `setsid` and `kill(-launcher)`
   * passes it by; it is only reached because a `remember()` saved its identity. If the freeze covered
   * the group alone, that process would keep running through the scan meant to enumerate it.
   */
  it('⛔ freezes a remembered child in its OWN group, which the group signal never reaches', () => {
    const launcher = identity({ pid: 390, parentPid: 50, pgid: 390, command: 'pnpm launch' })
    const detached = identity({
      pid: 391,
      parentPid: 390,
      pgid: 391,
      command: '/repo/codex app-server',
    })
    const fake = fakeProcesses(launcher, detached)
    const events = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => {
        events.push(`${signal} ${String(pid)}`)
        if (signal === 'SIGSTOP') return
        fake.processes.delete(Math.abs(pid))
      },
    })
    lifecycle.remember(detached.pid)

    lifecycle.kill9()

    // Its own pid, positive: the group signal above it names -390 and this process is in 391.
    expect(events.indexOf(`SIGSTOP ${String(detached.pid)}`)).toBeGreaterThan(-1)
    expect(events.indexOf(`SIGSTOP ${String(detached.pid)}`)).toBeLessThan(
      events.indexOf(`SIGKILL ${String(detached.pid)}`),
    )
    expect(events).not.toContain(`SIGSTOP ${String(-detached.pid)}`)
  })

  /**
   * The second pass, for the detached child's grandchild.
   *
   * The group freeze does not reach a `detached` child, so between that signal and the pass that
   * freezes it by pid it is still running and can spawn one of its own. One scan is not enough, which
   * is why {@link FREEZE_PASSES} is not 1. Without the loop the grandchild is never remembered,
   * frozen or killed, and it writes into the directory the caller is about to remove.
   */
  it('⛔ keeps scanning until a frozen tree stops producing processes', () => {
    const launcher = identity({ pid: 400, parentPid: 50, pgid: 400, command: 'pnpm launch' })
    const child = identity({
      pid: 401,
      parentPid: 400,
      pgid: 401,
      command: '/repo/codex app-server',
    })
    const grandchild = identity({ pid: 402, parentPid: 401, pgid: 401, command: 'codex sandbox' })
    const fake = fakeProcesses(launcher)
    const stopped = new Set()
    const killed = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => {
        if (signal === 'SIGSTOP') {
          stopped.add(Math.abs(pid))
          return
        }
        killed.push(Math.abs(pid))
        fake.processes.delete(Math.abs(pid))
      },
      discoverDescendants: () => {
        // The child appears once the LAUNCHER is frozen, and its own child only once the child itself is:
        // a tree that can still run can still add to itself.
        if (stopped.has(launcher.pid)) fake.processes.set(child.pid, { ...child })
        if (stopped.has(child.pid)) fake.processes.set(grandchild.pid, { ...grandchild })
        return [...fake.processes.keys()]
          .filter((pid) => pid !== launcher.pid)
          .map((pid) => ({ pid }))
      },
    })

    const result = lifecycle.kill9()

    expect(killed).toContain(grandchild.pid)
    expect(result).toMatchObject({ complete: true, refused: [], remaining: [] })
  })

  /**
   * The control the test above needs: the graceful ladder must never freeze. A stopped app cannot
   * run its own shutdown, and `quit:check` is the gate that measures exactly that.
   */
  it('⚑ …and `stop()` never freezes anything, because a frozen app cannot quit', () => {
    const launcher = identity({ pid: 365, parentPid: 50, pgid: 365, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => {
        signals.push(signal)
        if (signal !== 'SIGSTOP') fake.processes.delete(Math.abs(pid))
      },
    })

    expect(lifecycle.stop()).toMatchObject({ complete: true, refused: [] })
    expect(signals).toEqual(['SIGTERM'])
  })

  /**
   * A freeze the kernel refuses is a third answer, and it stops the removal.
   *
   * `unsignallable` is not `gone`: `ps` answered `alive` and the kill was refused, so the scan
   * below cannot be trusted and a child spawned behind it would be invisible. Reporting that as a
   * complete teardown would let a directory come off underneath a live writer.
   */
  it('⛔ refuses to call a teardown complete when the tree could not be frozen', () => {
    const launcher = identity({ pid: 370, parentPid: 50, pgid: 370, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const lifecycle = lifecycleOver(fake, launcher, {
      attempts: 1,
      killer: (pid, signal) => {
        if (signal === 'SIGSTOP') {
          throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
        }
        fake.processes.delete(Math.abs(pid))
      },
    })

    const result = lifecycle.kill9()

    // Every pid list is EMPTY and it is still not complete: nothing is running, and the question of
    // what was running could not be asked.
    expect(result).toMatchObject({ complete: false, remaining: [], exiting: [], unverifiable: [] })
    expect(result.refused).toHaveLength(1)
    expect(result.refused[0]).toContain('unsignallable (EPERM)')
    expect(result.refused[0]).toContain('could not be frozen')
  })

  /**
   * A launch that has already ENDED is not a refusal: `gone` cannot spawn anything, so there is
   * nothing to freeze. Without this pair, the rule above would be satisfied by a teardown that
   * refuses on every path.
   */
  it('⚑ …and a launcher that is already gone is nothing to freeze, not something refused', () => {
    const launcher = identity({ pid: 375, parentPid: 50, pgid: 375, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer: (pid, signal) => signals.push(signal),
    })
    fake.processes.delete(launcher.pid)

    expect(lifecycle.kill9()).toMatchObject({ complete: true, refused: [] })
    expect(signals).toEqual([])
  })

  /**
   * A tree that will not settle is refused rather than chased.
   *
   * Each pass freezes what the last one found, so a tree that keeps producing new pids is one where
   * the freeze is not holding, and going round again is the retry loop `owned-teardown.mjs` exists to
   * refuse. The bound is named in the sentence so a reader knows it was a bound.
   */
  it('⛔ refuses when the scan keeps finding processes nobody has frozen', () => {
    const launcher = identity({ pid: 380, parentPid: 50, pgid: 380, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    let next = 381
    const lifecycle = lifecycleOver(fake, launcher, {
      attempts: 1,
      killer: (pid, signal) => {
        if (signal === 'SIGSTOP') return
        fake.processes.delete(Math.abs(pid))
      },
      discoverDescendants: () => {
        const pid = next++
        fake.processes.set(pid, {
          ...identity({
            pid,
            parentPid: launcher.pid,
            pgid: pid,
            command: `spawner ${String(pid)}`,
          }),
        })
        return [{ pid }]
      },
    })

    const result = lifecycle.kill9()

    expect(result.complete).toBe(false)
    expect(result.refused).toEqual([
      'the descendant scan was still finding processes nobody had frozen after 5 passes, so this ' +
        'teardown cannot say what it owns',
    ])
  })

  it('a foreign parent alone does not withdraw authority to WAIT — only to signal', () => {
    const launcher = identity({ pid: 320, parentPid: 50, pgid: 320, command: 'pnpm launch' })
    const child = identity({ pid: 321, parentPid: 320, pgid: 320, command: 'Electron owned' })
    const { signals, lifecycle } = childAfterItsLauncher(launcher, child, { parentPid: 777 })

    // Same pid, same start: it is the process we launched, whatever `ps` now says its parent is.
    expect(lifecycle.stop()).toMatchObject({ complete: false, exiting: [child.pid] })
    expect(signals).toEqual([])
  })

  it('uses a positive pid, never a process group, when the launcher is not its group leader', () => {
    const launcher = identity({ pid: 400, parentPid: 50, pgid: 40, command: 'attached launcher' })
    const fake = fakeProcesses(launcher)
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer(pid, signal) {
        signals.push([pid, signal])
        fake.processes.delete(pid)
      },
    })

    expect(lifecycle.stop().complete).toBe(true)
    expect(signals).toEqual([[launcher.pid, 'SIGTERM']])
    expect(signals.some(([pid]) => pid < 0)).toBe(false)
  })

  it('tears down only identities remembered while ownership was established', () => {
    const launcher = identity({ pid: 500, parentPid: 50, pgid: 500, command: 'pnpm launch' })
    const listener = identity({ pid: 501, parentPid: 500, pgid: 500, command: 'Electron owned' })
    const historicalPortOwner = identity({
      pid: 599,
      parentPid: 42,
      pgid: 42,
      command: 'unrelated app now using the old port',
    })
    const fake = fakeProcesses(launcher, listener, historicalPortOwner)
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      killer(pid, signal) {
        signals.push([pid, signal])
        if (pid === -launcher.pid) fake.processes.delete(launcher.pid)
        if (pid === listener.pid) fake.processes.delete(listener.pid)
      },
    })
    lifecycle.remember(listener.pid)
    fake.reads.length = 0

    expect(lifecycle.stop().complete).toBe(true)
    expect(signals).toEqual([
      [-launcher.pid, 'SIGTERM'],
      [listener.pid, 'SIGTERM'],
    ])
    expect(fake.reads).not.toContain(historicalPortOwner.pid)

    const source = readFileSync(join(HERE, '../lib/owned-process.mjs'), 'utf8')
    expect(source).not.toContain("execFileSync('lsof'")
  })

  it('keeps its exit retry armed when identity is unverifiable, then kill9 completes safely', () => {
    const launcher = identity({ pid: 600, parentPid: 50, pgid: 600, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const events = new EventEmitter()
    const signals = []
    const pauses = []
    const lifecycle = lifecycleOver(fake, launcher, {
      eventEmitter: events,
      attempts: 2,
      intervalMs: 17,
      timers: { pause: (milliseconds) => pauses.push(milliseconds) },
      killer(pid, signal) {
        signals.push([pid, signal])
        if (signal === 'SIGSTOP') return
        fake.processes.delete(Math.abs(pid))
      },
    })
    fake.unreadable.add(launcher.pid)

    expect(lifecycle.stop()).toEqual(launcherUnverified(launcher))
    expect(pauses).toEqual([17])
    expect(signals).toEqual([])
    expect(events.listenerCount('exit')).toBe(1)
    expect(lifecycle.armed).toBe(true)

    fake.unreadable.delete(launcher.pid)
    const completed = lifecycle.kill9()
    expect(completed.complete).toBe(true)
    expect(signals).toEqual([
      [-launcher.pid, 'SIGSTOP'],
      [-launcher.pid, 'SIGKILL'],
    ])
    expect(events.listenerCount('exit')).toBe(0)
    expect(lifecycle.kill9()).toBe(completed)
    // Two, and still no MORE than two: the memoized result signals nothing a second time, so the
    // freeze rides inside the same teardown rather than becoming a separate gesture.
    expect(signals).toHaveLength(2)
  })

  it('rolls back only newly discovered identities when launcher provenance changes', () => {
    const launcher = identity({ pid: 650, parentPid: 50, pgid: 650, command: 'pnpm launch' })
    const proven = identity({ pid: 651, parentPid: 650, pgid: 650, command: 'Electron proven' })
    const transient = identity({ pid: 652, parentPid: 650, pgid: 650, command: 'helper transient' })
    const fake = fakeProcesses(launcher, proven, transient)
    const lifecycle = lifecycleOver(fake, launcher, {
      timers: undefined,
      discoverDescendants() {
        // Discovery began under the captured launcher, but its pid changed hands before the
        // post-discovery provenance check. Only identities learned in this window are suspect.
        fake.processes.set(launcher.pid, { ...launcher, start: 'replacement launcher' })
        return [transient.pid]
      },
    })
    lifecycle.remember(proven.pid)

    expect(lifecycle.refreshDescendants()).toBe(false)
    expect(lifecycle.identities.map(({ pid }) => pid)).toEqual([launcher.pid, proven.pid])
  })

  it('does not forget failed discovery after the launcher is gone', () => {
    const launcher = identity({ pid: 670, parentPid: 50, pgid: 670, command: 'pnpm launch' })
    const fake = fakeProcesses(launcher)
    const events = new EventEmitter()
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      eventEmitter: events,
      attempts: 1,
      discoverDescendants() {
        throw new Error('process tree unreadable')
      },
      killer(pid, signal) {
        signals.push([pid, signal])
        fake.processes.delete(Math.abs(pid))
      },
    })

    expect(lifecycle.stop()).toEqual({
      complete: false,
      signals: 1,
      remaining: [],
      exiting: [],
      unverifiable: [launcher.pid],
      refused: [],
    })
    expect(events.listenerCount('exit')).toBe(1)
    expect(lifecycle.stop()).toEqual(launcherUnverified(launcher))
    expect(events.listenerCount('exit')).toBe(1)
    expect(signals).toEqual([[-launcher.pid, 'SIGTERM']])
  })

  it('keeps discovery uncertainty sticky after a later readable scan', () => {
    const launcher = identity({ pid: 675, parentPid: 50, pgid: 675, command: 'stable launcher' })
    const fake = fakeProcesses(launcher)
    const events = new EventEmitter()
    let readable = false
    const lifecycle = lifecycleOver(fake, launcher, {
      timers: undefined,
      eventEmitter: events,
      discoverDescendants() {
        if (!readable) throw new Error('temporary process tree failure')
        return []
      },
    })

    expect(lifecycle.refreshDescendants()).toBe(false)
    readable = true
    expect(lifecycle.refreshDescendants()).toBe(false)
    fake.processes.delete(launcher.pid)
    expect(lifecycle.stop()).toEqual(launcherUnverified(launcher))
    expect(events.listenerCount('exit')).toBe(1)
  })

  it('captures late descendants before a graceful launcher signal', () => {
    const launcher = identity({ pid: 680, parentPid: 50, pgid: 680, command: 'pnpm launch' })
    const provider = identity({
      pid: 681,
      parentPid: 680,
      pgid: 681,
      command: 'provider detached child',
    })
    const fake = fakeProcesses(launcher, provider)
    const signals = []
    const lifecycle = lifecycleOver(fake, launcher, {
      discoverDescendants: () => [provider.pid],
      killer(pid, signal) {
        signals.push([pid, signal])
        if (pid === -launcher.pid) {
          fake.processes.delete(launcher.pid)
          fake.processes.set(provider.pid, { ...provider, parentPid: 1 })
        }
        if (pid === provider.pid) fake.processes.delete(provider.pid)
      },
    })

    expect(lifecycle.signal('SIGINT')).toBe(true)
    expect(lifecycle.identities.map(({ pid }) => pid)).toEqual([launcher.pid, provider.pid])
    expect(lifecycle.stop().complete).toBe(true)
    expect(signals).toEqual([
      [-launcher.pid, 'SIGINT'],
      [provider.pid, 'SIGTERM'],
    ])
  })

  it('⛔ a same-port contender cannot adopt or signal the incumbent listener', () => {
    const incumbent = identity({ pid: 700, parentPid: 50, pgid: 700, command: 'incumbent launch' })
    const listener = identity({
      pid: 701,
      parentPid: 700,
      pgid: 700,
      command: 'incumbent Electron',
    })
    const contender = identity({ pid: 800, parentPid: 50, pgid: 800, command: 'contender launch' })
    const fake = fakeProcesses(incumbent, listener, contender)
    const signals = []
    const second = lifecycleOver(fake, contender, {
      killer(pid, signal) {
        signals.push([pid, signal])
        if (pid === -contender.pid) fake.processes.delete(contender.pid)
      },
    })

    expect(() => second.remember(listener.pid)).toThrow(/neither a saved descendant/)
    expect(second.stop().complete).toBe(true)
    expect(signals).toEqual([[-contender.pid, 'SIGTERM']])
    expect(fake.processes.has(incumbent.pid)).toBe(true)
    expect(fake.processes.has(listener.pid)).toBe(true)
  })

  it('wires launchApp through saved identities, including the spawn-only contender path', () => {
    const source = liveScriptSource('ui-live-smoke.mjs')
    const supervisor = readFileSync(join(HERE, '../lib/owned-launcher.mjs'), 'utf8')
    const launch = source.slice(
      source.indexOf('async function launchApp('),
      source.indexOf('\n}\n', source.indexOf('async function launchApp(')),
    )

    expect(launch).toContain('createOwnedProcessLifecycle({')
    expect(launch).toContain("process.execPath,\n    [\n      OWNED_LAUNCHER,\n      'pnpm'")
    expect(launch).toMatch(
      /let lifecycle = null[\s\S]*createOwnedProcessLifecycle\([\s\S]*await claimOwnedLauncher\(child\)[\s\S]*catch \(error\) \{\s*if \(lifecycle\) lifecycle\.stop\(\)\s*if \(child\.connected\) child\.disconnect\(\)/,
    )
    expect(launch).toContain('if (contender) return handle')
    expect(launch).toMatch(
      /if \(contender\) return handle\s+try \{[\s\S]*\} catch \(error\) \{\s*stop\(\)\s*throw error\s*\}\s*return handle/,
    )
    expect(launch).toMatch(/withinLiveDeadline\([\s\S]*onDeadline: stop/)
    expect(launch).not.toContain("process.on('exit', stop)")
    expect(launch).not.toContain("execFileSync('lsof'")
    expect(source).toMatch(/user-data-sole-instance[\s\S]*contender: true/)
    expect(supervisor).toContain("process.kill(-process.pid, 'SIGKILL')")
    expect(supervisor).toContain("process.once('disconnect', failClosed)")
    expect(supervisor).toContain("process.on('SIGINT', () => {})")
    expect(supervisor).toContain("process.on('SIGTERM', () => {})")
  })
})
