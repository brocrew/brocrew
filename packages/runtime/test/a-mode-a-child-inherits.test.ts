import { CLAUDE_IMPLEMENTATION } from './fixtures/claude-implementation'
import { CODEX_IMPLEMENTATION } from './fixtures/codex-implementation'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { APPROVAL_PROFILES } from '../src/codex/codex-runtime'

describe('499 · D-038 · the two Codex profiles each mode sends', () => {
  it('🔴 the two profiles differ in the approval policy and the sandbox', () => {
    // ⚑ 736 · R96 — `ask`'s sandbox is the Codex CLI's default preset (`workspace-write`; `read-only`
    // until then). It still differs from `auto`'s, so the sandbox axis stands.
    expect(APPROVAL_PROFILES.ask).toEqual({
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
      sandbox: 'workspace-write',
    })
    expect(APPROVAL_PROFILES.auto).toEqual({
      approvalPolicy: 'never',
      approvalsReviewer: 'user',
      sandbox: 'danger-full-access',
    })
    // ⚠️ **The reviewer is the paired NEGATIVE**, and it is what makes the two positives above a
    // measurement rather than a restatement: one field is the same in both modes.
    expect(APPROVAL_PROFILES.ask.approvalsReviewer).toBe(APPROVAL_PROFILES.auto.approvalsReviewer)
  })
})

/**
 * 🔴 **499 §3.2 · whose deferral the mid-turn mode change is — asserted, per provider.**
 *
 * ⛔ **The PO asked and would not guess:** *"Changing the mode does not take effect until the next
 * turn… I do not know whether that is the provider's behaviour or ours."* ⚑ **The answer is split,
 * and this section is what stops the two halves being restated wrongly a third time** — the
 * docblock in `approval-mode.ts` said *"Claude bakes the mode into the `Options` of a query"* for
 * two dispatches after `076`/`140` made every clause of it false.
 */
describe('499 §3.2 · the mid-turn deferral, and which half of it is ours', () => {
  const RUNTIME_SRC = new URL('../src/', import.meta.url)
  const read = (path: string): string => readFileSync(new URL(path, RUNTIME_SRC), 'utf8')
  const code = (path: string): string =>
    read(path)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')

  it('reads every owned Codex implementation leaf', () => {
    const leaves = readdirSync(new URL('codex/runtime-parts/', RUNTIME_SRC))
    expect(
      [
        'next-turn.ts',
        'codex/codex-runtime.ts',
        'codex/codex-transport.ts',
        ...leaves.map((leaf) => `codex/runtime-parts/${leaf}`),
      ].sort(),
    ).toEqual([...CODEX_IMPLEMENTATION].sort())
  })

  it('⛔ CODEX · the provider says *for subsequent turns*, in a GENERATED type we did not write', () => {
    // 🔴 **The strongest evidence available from source**, and it is the provider's own contract
    // rather than our prose: the only two methods that carry an approval profile are scoped by
    // Codex itself, and the one mid-turn write carries no such field at all.
    const settings = read('codex/protocol/v2/ThreadSettingsUpdateParams.ts')
    expect(settings).toContain('GENERATED CODE')
    expect(settings).toContain('Override the approval policy for subsequent turns')
    const turn = read('codex/protocol/v2/TurnStartParams.ts')
    expect(turn).toContain('Override the approval policy for this turn and subsequent turns')
    // ⛔ **`turn/steer` is the only wire call that reaches a RUNNING turn, and it has no room for
    // a mode.** A field named here would be the shape that could have proved the opposite.
    const steer = read('codex/protocol/v2/TurnSteerParams.ts')
    expect(steer).not.toMatch(/approvalPolicy|sandboxPolicy|approvalsReviewer/)
    // ⚑ **…and we never send the one that IS accepted mid-turn**, which is what makes the deferral
    // structural on our side too: the only path that carries the profile is the one that opens a
    // turn. Search shape: a `transport.request('thread/settings/update'` call, which does not exist.
    for (const leaf of CODEX_IMPLEMENTATION) {
      expect(code(leaf), leaf).not.toContain("'thread/settings/update'")
    }
    expect(code('codex/runtime-parts/request-params.ts')).toContain(
      'approvalProfileFor({ approvalMode })',
    )
  })

  it('🔴 CLAUDE · it is OURS, because nothing captures the mode at turn start', () => {
    const claude = CLAUDE_IMPLEMENTATION.map(code).join('\n')
    // ⛔ **The mode is not in the query `Options` at all.** `permissionMode` carries the plan bit.
    expect(claude).toContain("return planMode ? 'plan' : 'default'")
    expect(claude).not.toContain('bypassPermissions')
    expect(claude).not.toContain('allowDangerouslySkipPermissions')
    // ⚑ **Both decision points read the mode LIVE**, per tool call — the guard hook through a
    // thunk, and the callback off the switch — so an immediately-adopted change would be picked up
    // by the running turn's very next tool call.
    expect(claude).toContain('() => handle.approval.effective')
    expect(claude).toContain('if (isAutoApprove({ approvalMode: effectiveMode() })) return')
    expect(claude).toContain(
      'if (isAutoApprove({ approvalMode: this.approvals.effective }) && !this.settings.planning) {',
    )
    // ⛔ **`send()` passes the adopted mode NOWHERE**, unlike Codex, which hands it to
    // `turnStartParams`. That asymmetry is the whole of the finding.
    expect(code('codex/runtime-parts/request-params.ts')).toContain(
      'approvalPolicy: profile.approvalPolicy',
    )
  })

  it('⚠️ …and the DOCBLOCK says so, because a reader who believes the old one would "fix" the wrong thing', () => {
    // ⛔ **Standing rule 19.** `034`'s bullet claimed three Options fields hold the mode fixed for
    // the life of the query; all three clauses stopped being true at `050`/`076`/`140` and the
    // sentence did not move. ⚑ A safety-adjacent sentence with no test is a comment, so the
    // corrected claim is asserted by name here.
    const approvals = read('approval-mode.ts')
    expect(approvals).toContain('OURS, chosen')
    expect(approvals).not.toContain(
      'Claude** bakes the mode into the `Options` of a query that lives for the whole session',
    )
    // ⚑ **The reason survives the correction and is the thing that must not be lost**: the contract
    // is uniform on purpose, and a control that meant "now" on one provider and "soon" on the other
    // would lie half the time.
    expect(approvals).toContain('would be a control that lies half the time')
  })
})
