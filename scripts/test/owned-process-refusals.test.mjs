import { describe, expect, it } from 'vitest'
import { liveScriptSource } from './live-script-source.mjs'
import { fakeProcesses, identity, lifecycleOver } from './owned-process-fakes.mjs'

describe('ownership-scoped teardown', () => {
  /**
   * The refusal has to name the state it refused on.
   *
   * `signal` answers a boolean, and the one `smoke:ui` step that signals one launch twice died on
   * "its saved process identity no longer matches", a sentence true of exactly one of the six ways
   * this can decline and false of the one at hand (a launcher that had simply finished). Each arm
   * below is a DIFFERENT sentence: a shared one would pass over the defect this exists to remove.
   */
  describe('…and says which state it refused on', () => {
    const twoStates = (mutate) => {
      const launcher = identity({ pid: 900, parentPid: 1, pgid: 900, command: 'launcher' })
      const fake = fakeProcesses(launcher)
      const lifecycle = lifecycleOver(fake, launcher, {
        killer: () => {},
      })
      mutate(fake, launcher)
      return lifecycle.signalWhy('SIGINT')
    }

    it('⚑ says `sent` when it really signalled — the control the refusals differ from', () => {
      expect(twoStates(() => {})).toEqual({ signalled: true, why: 'sent' })
    })

    /**
     * `exiting` and `replaced` are separated by `start`, not by the command: the same pid with a
     * different command line is still the process authority was saved for (mid-teardown), and only a
     * different `lstart` means the number changed hands.
     */
    const REFUSALS = [
      ['gone', (fake, launcher) => fake.processes.delete(launcher.pid)],
      [
        'collected',
        (fake, launcher) => fake.processes.set(launcher.pid, { ...launcher, runState: 'Z' }),
      ],
      [
        'exiting',
        (fake, launcher) =>
          fake.processes.set(launcher.pid, {
            ...launcher,
            command: 'the same process, tearing down',
          }),
      ],
      [
        'replaced',
        (fake, launcher) =>
          fake.processes.set(launcher.pid, { ...launcher, start: 'a whole new process here' }),
      ],
      ['unverifiable', (fake, launcher) => fake.unreadable.add(launcher.pid)],
    ]

    /**
     * `ps` said alive and the KERNEL said no. This is its own state: it must not report as
     * `unverifiable`, byte-identical to a `ps` that could not be read. The errno is carried into the
     * sentence because it is the only refusal that has one.
     */
    it('⛔ a signal the kernel refuses is not reported as a ps that could not be asked', () => {
      const launcher = identity({ pid: 930, parentPid: 1, pgid: 930, command: 'launcher' })
      const fake = fakeProcesses(launcher)
      const lifecycle = lifecycleOver(fake, launcher, {
        killer: () => {
          throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
        },
      })
      const refused = lifecycle.signalWhy('SIGINT')
      expect(refused).toEqual({
        signalled: false,
        why: 'the launcher reads unsignallable, not alive (ESRCH)',
      })
      expect(refused.why).not.toBe(twoStates((f, l) => f.unreadable.add(l.pid)).why)
    })

    // `startsWith`, not equality: the two refusals that carry an errno append it, and that detail is
    // the whole content of an `unsignallable`. The kind is what this row is about.
    it.each(REFUSALS)('⛔ a launcher that reads %s is refused in those words', (kind, mutate) => {
      const result = twoStates(mutate)
      expect(result.signalled).toBe(false)
      expect(result.why.startsWith(`the launcher reads ${kind}, not alive`), result.why).toBe(true)
    })

    /**
     * No two of them may read alike, and nothing else says so. A supervisor that finished, a zombie
     * row, a process mid-teardown, a pid that changed hands and a `ps` that could not be asked are five
     * different answers to "why did the second signal not happen".
     */
    it('⛔ the five refusals are five distinct sentences', () => {
      const said = REFUSALS.map(([, mutate]) => twoStates(mutate).why)
      expect(new Set(said).size).toBe(REFUSALS.length)
    })

    it('⛔ an untrustworthy descendant re-scan is named as such, with the launcher beside it', () => {
      const launcher = identity({ pid: 910, parentPid: 1, pgid: 910, command: 'launcher' })
      const fake = fakeProcesses(launcher)
      const lifecycle = lifecycleOver(fake, launcher, {
        discoverDescendants: () => {
          throw new Error('ps went away mid-scan')
        },
        killer: () => {},
      })
      const result = lifecycle.signalWhy('SIGINT')
      expect(result.signalled).toBe(false)
      expect(result.why).toBe(
        'the descendant re-scan could not be trusted, and the launcher reads alive',
      )
    })

    it('⚑ `signal` still answers a plain boolean, because every caller tests it as one', () => {
      const launcher = identity({ pid: 920, parentPid: 1, pgid: 920, command: 'launcher' })
      const fake = fakeProcesses(launcher)
      const lifecycle = lifecycleOver(fake, launcher, {
        killer: () => {},
      })
      expect(lifecycle.signal('SIGINT')).toBe(true)
      fake.processes.delete(launcher.pid)
      expect(lifecycle.signal('SIGINT')).toBe(false)
    })

    /**
     * The second quit reaches the APP once its launcher has gone. The launcher exits with `pnpm`,
     * milliseconds into the first quit, while the app is still shutting down with its parent gone.
     * `signalWhy` can only say `gone` there; `signalRememberedWhy` reaches the app by the identity
     * saved while it was provably ours, refuses a pid that changed hands, and refuses one it never
     * saved.
     */
    it('⚑ 722 · reaches the remembered app once its launcher is gone, and nothing it never saved', () => {
      const launcher = identity({ pid: 940, parentPid: 1, pgid: 940, command: 'launcher' })
      const app = identity({ pid: 941, parentPid: 940, pgid: 940, command: 'Electron --app' })
      const fake = fakeProcesses(launcher, app)
      const signals = []
      const lifecycle = lifecycleOver(fake, launcher, {
        killer: (pid, signal) => signals.push([pid, signal]),
      })
      lifecycle.remember(app.pid)
      fake.processes.delete(launcher.pid)
      fake.processes.set(app.pid, { ...app, parentPid: 1 })

      expect(lifecycle.signalWhy('SIGINT').why).toBe('the launcher reads gone, not alive')
      expect(lifecycle.signalRememberedWhy(app.pid, 'SIGINT')).toEqual({
        signalled: true,
        why: 'sent',
      })
      fake.processes.set(app.pid, { ...app, parentPid: 1, start: 'a whole new process here' })
      expect(lifecycle.signalRememberedWhy(app.pid, 'SIGINT')).toEqual({
        signalled: false,
        why: `pid ${app.pid} reads replaced, not alive`,
      })
      expect(lifecycle.signalRememberedWhy(launcher.pid, 'SIGINT').why).toBe(
        `pid ${launcher.pid} is not a process this launch remembered`,
      )
      expect(signals).toEqual([[app.pid, 'SIGINT']])

      // The smoke aims its second signal there: one to the launch's group, then one to the app.
      const smoke = liveScriptSource('ui-live-smoke.mjs')
      expect(smoke).toMatch(
        /own\.signal\('SIGINT'\)\s+await sleep\(50\)\s+own\.signalApp\('SIGINT'\)/,
      )
    })
  })
})
