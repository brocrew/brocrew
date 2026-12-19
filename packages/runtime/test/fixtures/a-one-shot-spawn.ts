/**
 * ⚑ **A `node:child_process` whose next `spawn` a test can swap, once.** The Codex transport spawns
 * through the module directly with no seam, so a spec registers its own hoisted `armed` state and
 * lets its `vi.mock` factory build the module from here. ⛔ No import of `node:child_process`: the
 * factory loads this file, and a file that needed the mocked module would wait for the factory.
 */
interface ArmedSpawn {
  next: null | (() => unknown)
}

/** `real`, with `spawn` taking the armed replacement once and every other call going to the real one. */
export function withOneShotSpawn<Module extends { spawn: unknown }>(
  real: Module,
  armed: ArmedSpawn,
): Module {
  return {
    ...real,
    spawn: (...args: unknown[]): unknown => {
      const next = armed.next
      armed.next = null
      return next === null ? (real.spawn as (...given: unknown[]) => unknown)(...args) : next()
    },
  }
}
