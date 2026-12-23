import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * `ask` on Codex is the Codex CLI's default preset (`workspace-write` + `on-request`), so a write
 * inside the conversation's own folder, or a temporary folder, runs with no card. Every live step
 * whose subject is Codex asking about a write therefore aims it outside both.
 *
 * These pin each step's source: that its target is built outside the folder. Whether Codex then
 * asks is a live fact measured by a live batch; `unasked-roots.test.mjs` holds the helper that
 * decides "outside". A step that moves its target back inside turns this red before a batch has to.
 *
 * Scoped by what the steps are about, not a list of lines, wherever the source allows: every
 * `apply_patch` the reopen-grant probe scripts, and every write `smoke:codex`'s approval steps
 * make, is derived from the file rather than named here.
 */
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (path) => readFileSync(join(REPO, path), 'utf8')

describe('738 · a Codex card step writes OUTSIDE the folder (R96)', () => {
  it('⛔ smoke:codex — every write an approval step makes is outside, but §3.1d’s one control', () => {
    const codex = read('packages/runtime/smoke/codex-live.smoke.ts')
    expect(codex).toContain("const outside = runScratch('codex-smoke-outside')")
    expect(codex).toMatch(
      /const unaskedRoot = writableUnasked\(outside, scratch\)\s*if \(unaskedRoot !== null\) \{\s*throw/,
    )
    // Derived: every file a step names by `join(<root>, '<name>.txt')`.
    const targets = [...codex.matchAll(/const (\w+) = join\((scratch|outside), '([^']+\.txt)'\)/g)]
    const inside = targets.filter((match) => match[2] === 'scratch').map((match) => match[3])
    expect(inside).toEqual(['r96-inside.txt'])
    expect(targets.length).toBeGreaterThanOrEqual(11) // ⚠️ the positive control: the read finds them
    // The pair: the inside write raises no card and lands; the outside one is asked.
    expect(codex).toContain(
      'r1.approvals === 0 && existsSync(inside) && r2.approvals >= 1 && !existsSync(beyond)',
    )
    expect(codex).toContain("const yoloPath = join(outside, 'yolo.txt')")
  })

  it('⛔ probe:codex-approval-reason — `sandbox-denied` touches the arm’s outside folder', () => {
    const probe = read('packages/runtime/smoke/codex-approval-reason-probe.smoke.ts')
    expect(probe).toMatch(
      /if \(turn === 'sandbox-denied'\) \{\s*return \{\s*action: \{ kind: 'exec', args: \{ cmd: `\/usr\/bin\/touch \$\{join\(outside, `\$\{turn\}\.txt`\)\}` \} \},/,
    )
  })

  it('⛔ probe:codex-reopen-grant — every scripted patch is outside the arm’s cwd', () => {
    const probe = read('packages/runtime/smoke/codex-reopen-grant-probe.smoke.ts')
    // Derived: every file a scripted `apply_patch` adds or updates.
    const patched = [...probe.matchAll(/patch(?:Add|Update)\(join\((\w+), '([^']+)'\)/g)]
    expect(patched.length).toBe(6)
    expect(patched.map((match) => match[1])).toEqual(Array(6).fill('outside'))
    expect(probe).toContain("writeFileSync(join(outside, 'p697.txt'), 'one\\n')")
    expect(probe).toContain("'p697.txt': read(outside, 'p697.txt')")
  })

  it('⛔ probe:codex-reopen-grant — a card that offers Codex’s kept rule says `always` (R95), in literals', () => {
    const probe = read('packages/runtime/smoke/codex-reopen-grant-probe.smoke.ts').replace(
      /\s+/g,
      ' ',
    )
    // A live run measured all 19 of its command cards offering *Always allow*, where earlier runs
    // measured `once`; the probe holds both groups to it in literal values, never derived from the
    // same rule `persistenceOf` applies.
    expect(probe).toContain(
      "expect(proposed.map((card) => card.persistence)).toEqual(proposed.map(() => 'always'))",
    )
    expect(probe).toContain(
      "expect(sweepCards.map((card) => card.persistence)).toEqual(sweepCards.map(() => 'always'))",
    )
    expect(probe).toContain('expect(sweepCards).toHaveLength(ARMS.sweep.turns.length)')
  })
})
