/** Fakes the owned-process tests share: an identity, a process table, a lifecycle over it. */
import { EventEmitter } from 'node:events'
import { createOwnedProcessLifecycle } from '../lib/owned-process.mjs'

export const identity = ({
  pid,
  start = `start-${pid}`,
  executable = `/repo/bin/process-${pid}`,
  parentPid = 900,
  pgid = pid,
  command = `process-${pid} --owned`,
  // `S` — sleeping, which is what a live process reads as. It is carried on the identity and
  // deliberately excluded from the saved authority; see the two tests on it in owned-process.test.mjs.
  runState = 'S',
}) => ({ pid, start, executable, parentPid, pgid, command, runState })

export function fakeProcesses(...initial) {
  const processes = new Map(initial.map((item) => [item.pid, { ...item }]))
  const reads = []
  const unreadable = new Set()
  return {
    processes,
    reads,
    unreadable,
    readIdentity(pid) {
      reads.push(pid)
      if (unreadable.has(pid)) throw new Error(`identity ${pid} is unreadable`)
      const current = processes.get(pid)
      return current ? { ...current } : null
    },
  }
}

/**
 * A lifecycle for `launcher` over the fake table, with no real pause. Each test passes only what it
 * varies; `timers: undefined` keeps the real pause.
 */
export const lifecycleOver = (fake, launcher, options = {}) =>
  createOwnedProcessLifecycle({
    launcherPid: launcher.pid,
    readIdentity: fake.readIdentity,
    eventEmitter: new EventEmitter(),
    timers: { pause: () => {} },
    ...options,
  })

/** A lifecycle over the fake table whose killer records each `[pid, signal]` it is asked to send. */
export const recordedLifecycle = (fake, launcher, options = {}) => {
  const signals = []
  const lifecycle = lifecycleOver(fake, launcher, {
    killer: (pid, signal) => signals.push([pid, signal]),
    ...options,
  })
  return { signals, lifecycle }
}

/**
 * A launch that remembered `child`, then lost its launcher: the child is still in the table, now
 * reading as `child` with `now` laid over it.
 */
export const childAfterItsLauncher = (launcher, child, now) => {
  const fake = fakeProcesses(launcher, child)
  const { signals, lifecycle } = recordedLifecycle(fake, launcher, { attempts: 2 })
  lifecycle.remember(child.pid)
  fake.processes.delete(launcher.pid)
  fake.processes.set(child.pid, { ...child, ...now })
  return { fake, signals, lifecycle }
}
