import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { liveScriptSource } from './live-script-source.mjs'
import {
  electronArgumentOverridesSmokeOwnership,
  matrixPageIsVisible,
  PERMISSION_MATRIX_SECURITY_BLOCK,
} from '../lib/permission-matrix-security.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const smoke = liveScriptSource('ui-live-smoke.mjs')
/**
 * Where this fixture came from: copied by a program, never typed, out of the runtime-dev
 * prompt's standing rules, from the `## 6` heading to the end of section 6.1, trailing
 * whitespace trimmed. It is `.txt` so no formatter has a parser for it. It must carry the
 * current rules: no seat is exempt, and the app launches hidden (`--brobot-hidden`).
 */
const fixtureBlock = readFileSync(join(here, 'fixtures/security-block-704.txt'), 'utf8')
const matrixCompleteAnchor = "await cdp.screenshot('480-permission-matrix-complete')"
const matrixStepStart = smoke.indexOf('await step(PERMISSION_MATRIX_STEP, async () =>')
const matrixStepEnd = smoke.indexOf('\n    if (permissionMatrixRunTimer)', matrixStepStart)
/**
 * Step 82's body is its own modules, read in the order `step82` calls them, so an order asserted
 * below is the order they run in. A part is found by the module that declares its function.
 */
const STEP_82_DIR = join(here, '../ui-live-smoke')
const stepModule = (file) => readFileSync(join(STEP_82_DIR, file), 'utf8')
const step82Files = readdirSync(STEP_82_DIR).filter((file) => /^step-82(-.+)?\.mjs$/.test(file))
const declaring = (name) =>
  step82Files.find((file) =>
    new RegExp(`^(export )?(async )?function ${name}\\(`, 'm').test(stepModule(file)),
  )
const orchestrator = stepModule('step-82.mjs')
const orchestratorStart = orchestrator.indexOf('export async function step82(')
const orchestratorBody =
  orchestratorStart < 0
    ? ''
    : orchestrator.slice(orchestratorStart, orchestrator.indexOf('\n}\n', orchestratorStart))
const matrixCalls = [...orchestratorBody.matchAll(/(await )?\b(\w+)\(made\)/g)].map(
  ([, awaited, name]) => ({ name, awaited: awaited !== undefined, file: declaring(name) }),
)
const matrixStep =
  matrixStepStart >= 0 && matrixStepEnd > matrixStepStart
    ? [
        smoke.slice(matrixStepStart, matrixStepEnd),
        ...matrixCalls.map((call) => stepModule(call.file)),
      ].join('\n')
    : ''
const matrixComplete = matrixStep.indexOf(matrixCompleteAnchor)
const giveControllerStart = matrixStep.indexOf('const giveChild = async')
const giveControllerEnd = matrixStep.indexOf('const waitForIntendedRequest = async')
const giveController = matrixStep.slice(giveControllerStart, giveControllerEnd)
const queueBoundaryStart = matrixStep.indexOf('const takeOverAndPress = async')
const queueBoundaryEnd = matrixStep.indexOf('const waitForDecision = async')
const queueBoundary = matrixStep.slice(queueBoundaryStart, queueBoundaryEnd)
const recoveryStart = matrixStep.indexOf('const closeAfterFailedRow = async')
const recoveryEnd = matrixStep.indexOf('const waitForIntendedRequest = async')
const recovery = matrixStep.slice(recoveryStart, recoveryEnd)
const matrixLoopStart = matrixStep.lastIndexOf('const stopped = []')
const matrixLoopEnd = matrixStep.indexOf(matrixCompleteAnchor)
const matrixLoop = matrixStep.slice(matrixLoopStart, matrixLoopEnd)

const expectOrdered = (...positions) => {
  for (const position of positions) expect(position).toBeGreaterThan(-1)
  for (let index = 1; index < positions.length; index += 1) {
    expect(positions[index]).toBeGreaterThan(positions[index - 1])
  }
}

describe('480 permission-matrix source boundaries', () => {
  it('⛔ scopes every source assertion to step 82, not an earlier stopped loop', () => {
    expectOrdered(matrixStepStart, matrixStepEnd)
    expect(smoke.slice(matrixStepStart, matrixStepEnd)).toContain('step82({')
    // Every step-82 module is a part `step82` calls, and the run is the call it returns.
    expect(matrixCalls.map((call) => call.file).toSorted()).toEqual(step82Files.toSorted())
    expect(orchestratorBody).toMatch(/\n {2}return \w+\(made\)$/)
    // A part that waits on the page is waited for before the next part runs.
    for (const call of matrixCalls.slice(0, -1)) {
      const isAsync = new RegExp(`^(export )?async function ${call.name}\\(`, 'm').test(
        stepModule(call.file),
      )
      expect(call.awaited, `${call.name} is ${isAsync ? '' : 'not '}async`).toBe(isAsync)
    }
    expect(matrixComplete).toBeGreaterThan(-1)
    expectOrdered(giveControllerStart, giveControllerEnd)
    expectOrdered(queueBoundaryStart, queueBoundaryEnd)
    expectOrdered(recoveryStart, recoveryEnd)
    expectOrdered(matrixLoopStart, matrixLoopEnd)
    expect(matrixStep).toContain(
      '480 · every narrow permission answer, at the boundary that failed',
    )
    expect(matrixLoop).toContain('const productFailures = []')
    expect(matrixLoop).not.toContain('stop without answering it')
  })

  it('⛔ derives the repaired Cancel sentence from the shared source bytes and rejects drift', () => {
    expect(matrixStep).toContain("const askedToStop = constantFrom('ASKED_TO_STOP')")
    expect(matrixStep).toContain('/^\\s*cancel:\\s*`([^`]*)\\$\\{ASKED_TO_STOP\\}([^`]*)`,?$/m')
    expect(matrixStep).toContain(
      '? `${cancelTemplateMatch[1]}${askedToStop}${cancelTemplateMatch[2]}`',
    )
    expect(matrixStep).toContain('...(cancelEffect === null ? {} : { cancel: cancelEffect })')
    expect(matrixStep).toContain('const isExactSourceCopy = sentence === cancelEffect')
    expect(matrixStep).not.toContain('/whole turn/i.test(sentence) && /interrupt/i.test(sentence)')

    const assessed = matrixStep.indexOf('const copyAssessment = assessCopy(')
    const rejected = matrixStep.indexOf("if (copyAssessment.verdict !== 'supported')", assessed)
    const closed = matrixStep.indexOf(
      'await closeOwned(child.sessionId, `${provider}/${outcome} measured child`)',
      assessed,
    )
    expectOrdered(assessed, rejected, closed)
  })

  it("🔴 reconstructs 483's exact accepted configuration and undisplayable live branch", () => {
    expect(matrixStep).toContain("const featureLine = 'exec_permission_approvals = true'")
    expect(matrixStep).toContain("profileId: 'project-manager'")
    expect(matrixStep).toContain('export const CODEX_PROTOCOL_VERSION')
    expect(matrixStep).toContain("const specialPath = ':brobot2-495-undisplayable'")
    expect(matrixStep).toContain("sandbox_permissions: 'with_additional_permissions'")
    expect(matrixStep).toContain("type: 'special'")
    expect(matrixStep).toContain("value: { kind: 'unknown', path: specialPath }")
    expect(matrixStep).toContain("const providerCommand = `/bin/zsh -lc '${command}'`")
    // Read in criterion 17's own body. The step also holds a Claude Write check that says
    // `persistence !== 'session'`, so a whole-step `toContain` would be satisfied by that neighbour.
    const criterion17Start = matrixStep.indexOf('const runCriterion17Retake = async')
    const criterion17 = matrixStep.slice(
      criterion17Start,
      matrixStep.indexOf('const stopped = []', criterion17Start),
    )
    expect(criterion17Start).toBeGreaterThan(-1)
    expect(criterion17).toContain("request.scope?.persistence !== 'once'")
    expect(criterion17).not.toContain("request.scope?.persistence !== 'session'")
    expect(criterion17).toContain(
      '!isDeepStrictEqual(request.scope?.amendments, providerAmendments)',
    )
    expect(matrixStep).toContain('const rolloutArguments = execInputMatch')
    expect(matrixStep).toContain('!isDeepStrictEqual(rolloutArguments, execArguments)')
    expect(matrixStep).toContain(
      "!isDeepStrictEqual(request.scope?.availableDecisions, ['deny', 'cancel'])",
    )
    expect(matrixStep).toContain(
      "request.scope?.noPositiveBecause !== 'could-not-describe-the-grant'",
    )
    expect(matrixStep).toContain('const commandRan = existsSync(markerFile)')
    expect(matrixStep).toContain('if (commandRan)')
    expect(matrixStep).toContain("'The provider offered no decisions'")
    expect(matrixStep).toContain("'criterion-17-undisplayable.json'")
  })

  it('🔴 observes one request on both answering surfaces and presses each Cancel door', () => {
    expect(matrixStep).toContain('const observeOwnedAndPress = async (')
    expect(matrixStep).toContain('[data-cy=permission-card]')
    expect(matrixStep).toContain('[data-cy^=persons-queue-row-]')
    expect(matrixStep).toContain('persons-queue-go-')
    // The answers are the buttons that carry a decision: the queue's door sits among the card's buttons.
    expect(matrixStep).toContain("const ANSWER_BUTTONS = 'button[data-permission-decision]'")
    expect(matrixStep).not.toContain('.permission-actions button')
    // A routed request is listed nowhere else on Waiting on you, and the row's answers are the
    // PermissionCard's own buttons: nothing here may look for the old attention row or queue buttons.
    for (const retired of [
      'attention-request-',
      'attention-decide-',
      'attention-cannot-allow',
      'persons-queue-cannot-allow-',
      '.pq-answer',
    ])
      expect(matrixStep).not.toContain(retired)
    expect(matrixStep).not.toContain('JSON.stringify(`[data-cy="permission-${outcome}')
    expect(matrixStep).toContain('control.surfaceCopy.permissionCard?.effect !== cancelEffect')
    expect(matrixStep).toContain('control.surfaceCopy.personsQueue?.effect !== cancelEffect')
    expect(matrixStep).toContain("calls[0]?.name !== 'brobot__interrupt_agent'")
    expect(matrixStep).toContain("terminal.turn.state !== 'interrupted'")
    expect(matrixStep).toContain('runOwnedToolOutputFor(providerToolCall)')
    expect(matrixStep).toContain('row.payload?.call_id === toolCall.callId')
    expect(matrixStep).toContain('runOwnedTurnAbortedFor(providerToolCall)')
    expect(matrixStep).toContain("row.payload?.reason === 'interrupted'")
    expect(matrixStep).toContain('/^aborted by user after \\d+(?:\\.\\d+)?s$/')
    expect(matrixStep).toContain("? 'declined-result'")
    expect(matrixStep).toContain("? 'aborted-result'")
    expect(matrixStep).toContain('adapterDeclinedResult: declined')
    expect(matrixStep).toContain('providerAnswer: `${providerResultKind}-and-turn-interrupted`')
    expect(matrixStep).toContain('const providerRunOrder = [...providers].reverse()')
    expect(matrixStep).toContain('const repairRetakesComplete =')
    expect(matrixStep).toContain("495's mandatory C17 + two-surface C20 retake set was incomplete")
    expectOrdered(
      matrixStep.indexOf('const repairRetakesComplete ='),
      matrixStep.indexOf('if (stopped.length > 0)'),
    )
    expect(matrixStep).toContain("['permission-card', 'persons-queue']")
    expect(matrixStep).toContain("'criterion-20-surfaces.json'")
  })

  it("⚠ reads the card's words from the card and compares one effect on both surfaces", () => {
    expect(matrixStep).toContain(
      "join(REPO_ROOT, 'apps/desktop/src/renderer/src/components/PermissionCard.vue')",
    )
    expect(matrixStep).not.toContain('expectedHomeButtons')
    expect(matrixStep).not.toContain('labels[candidate]')
    expect(matrixStep).toContain('const expectedCardButtons = orderedOffer.map(')
    expect(matrixStep).toContain('label: cardLabels[candidate]')
    expect(matrixStep).toContain("outcome: button.dataset.cy?.replace(/^permission-/, '')")
    expect(matrixStep).toContain('button.outcome === outcome')
  })

  it("⛔ 660: reads today's screens — Waiting on you, the in-flow queue, and main's two checks", () => {
    // The product side: the destination, the root it renders and the place the queue names.
    const renderer = (file) =>
      readFileSync(join(here, '../../apps/desktop/src/renderer/src/components', file), 'utf8')
    expect(renderer('SideRail.vue')).toContain('data-cy="rail-waiting"')
    const waiting = renderer('WaitingOnYou.vue')
    expect(waiting).toContain('data-cy="waiting-on-you"')
    // Each card on the page is drawn by the one card component the phone shares.
    expect(waiting).toMatch(/<WaitingCard\b/)
    const card = renderer('WaitingCard.vue')
    expect(card).toMatch(/<AttentionQueue\b/)
    expect(card).toMatch(/<PersonsQueue\b[^>]*\/>/)
    expect(renderer('PersonsQueue.vue')).toContain(
      `:data-place="props.floating ? 'overlay' : 'in-flow'"`,
    )

    // Home still has a rail button, so a click on it succeeds and then finds no queue.
    expect(matrixStep).not.toContain("'rail-home'")
    const clicks = [...matrixStep.matchAll(/clickWhenReady\(cdp, '([^']+)'\)/g)].map((m) => m[1])
    expect(clicks.length).toBeGreaterThan(0)
    expect(new Set(clicks)).toEqual(new Set(['rail-waiting']))
    const queues = matrixStep.match(/\[data-cy=persons-queue\]/g) ?? []
    expect(queues.length).toBeGreaterThan(0)
    expect(matrixStep.match(/\[data-cy=persons-queue\](?!\[data-place=in-flow\])/g)).toBeNull()

    const observe = matrixStep.slice(
      matrixStep.indexOf('const observeOwnedAndPress = async ('),
      matrixStep.indexOf('const takeOverAndPress = async'),
    )
    expect(observe).toContain('kind: persons.dataset.kind ?? null')
    expect(observe).toContain('runtimeFrozen: Object.isFrozen(window.api.runtime)')
    expect(observe).toContain("home.kind !== 'a-decision' ||")
    expect(observe).toContain('!home.runtimeFrozen ||')

    // A settled card is read back by its word, derived from the card: a teardown is not a Cancel.
    expect(matrixStep).toContain('const cardVerdictsMatch = permissionCardSource.match(')
    expect(matrixStep).toContain('if (card.verdict !== cardVerdicts[outcome] || card.note) {')

    // An absence read where the projections are never drawn passes without looking, and a card
    // held behind "N new" is not drawn either: it is shown before the list is read.
    const settle = matrixStep.slice(matrixStep.indexOf('const waitForProjectionSettlement = async'))
    expectOrdered(
      settle.indexOf("if (!document.querySelector('[data-cy=waiting-on-you]')) return null"),
      settle.indexOf("const held = document.querySelector('[data-cy=waiting-show-new]')"),
      settle.indexOf("const list = document.querySelector('[data-cy=waiting-list-approvals]')"),
      settle.indexOf('if (!list) return null'),
      settle.indexOf("const persons = [...list.querySelectorAll('[data-cy^=persons-queue-row-]')]"),
      settle.indexOf('return !persons ? { persons: false } : null'),
    )
  })
})

describe('480 §6 security propagation', () => {
  it('🔴 665 · R14: carries TODAY’s §6, byte-equal to the fixture copied out of the dispatch', () => {
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).toBe(fixtureBlock)
    expect(fixtureBlock).toHaveLength(7724)
    expect(Buffer.byteLength(fixtureBlock)).toBe(7949)
    expect(createHash('sha256').update(fixtureBlock).digest('hex')).toBe(
      'fdc042d50c8d47229287329cf4c2327248e714b35934d4142287f2b4e92deebd',
    )
    expect(
      fixtureBlock.startsWith('## 6 · 🔒 The security block, verbatim, every dispatch\n'),
    ).toBe(true)
    expect(fixtureBlock.endsWith('⚠️ **Paraphrasing it is how it was breached** (`417` §8).')).toBe(
      true,
    )
    // The current block, not an older one: the narrowing is in it, and the retired rule is not.
    expect(fixtureBlock).toContain('NEVER READ, COPY OR WRITE A CREDENTIAL')
    expect(fixtureBlock).toContain('NARROWED 2026-09-21')
    expect(fixtureBlock).not.toContain(
      '⛔ **Do not read, copy or write anything under his `provider-homes/`, and never an `auth.json`.**',
    )
    // Not the older block either: the frontend seat's exception was withdrawn, so a block that
    // still grants it tells a live identity a seat may use `:9444`.
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).toContain('NO SEAT IS EXEMPT — not even the frontend')
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).toContain('AND NO OTHER BROBOT WINDOW ON HIS SCREEN')
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).not.toContain('ONE SEAT IS EXEMPT')
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).not.toContain(
      "the frontend seat's dev-server exception",
    )
    // Not the sentence that became false: the app launches hidden now, so a block that still says a
    // live smoke's windows appear tells an identity a shown window is normal.
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).toContain('Since `695` the app launches hidden')
    expect(PERMISSION_MATRIX_SECURITY_BLOCK).not.toContain('Until the app can launch hidden')
  })

  it('🔴 665 · R14: no prompt or relay carries §6 — each identity’s own instructions do', () => {
    // No model transcribes it: nothing in the step concatenates it into text a turn carries.
    expect(matrixStep).not.toMatch(/\+\s*(?:PERMISSION_MATRIX_)?SECURITY_BLOCK/)
    expect(matrixStep).not.toContain('${SECURITY_BLOCK}')
    expect(matrixStep).not.toContain('U+0060')
    expect(matrixStep).toMatch(/const workPrompt = [\s\S]*?\n {4}return instruction\n {2}\}/)
    // The carrier: both live identities, after their handshakes, before the first give.
    const carrier = matrixStep.indexOf(
      "const carrier = await carrySecurityBlock(\n    cdp,\n    [matrixController, 'project-manager'],\n    SECURITY_BLOCK,\n  )",
    )
    expectOrdered(
      matrixStep.indexOf('the 495 project-manager profile handshake could not be created'),
      carrier,
      matrixStep.indexOf('const giveChild = async'),
    )
    // And every launch is read back for it: the controller's first, and each child's.
    expect(giveController).toContain(
      "await blockCarriedBy(matrixController, 'codex', 'the controller')",
    )
    expect(giveController).toContain(
      "await blockCarriedBy('project-manager', provider, `${provider}/${outcome} child`)",
    )
    expect(matrixStep).toContain("readFileSync(leaf, 'utf8').includes(SECURITY_BLOCK)")
    expect(matrixStep).toContain(
      'const { bundleLeaf, giveAsksFirst } = derivedFromSource(REPO_ROOT)',
    )
    // The helper writes through the person's door and reads the bytes back.
    const helperStart = smoke.indexOf('async function carrySecurityBlock(')
    const helper = smoke.slice(helperStart, smoke.indexOf('\n}\n', helperStart))
    expect(helper).toContain('window.api.runtime.instructAgent({ profileId, text: block })')
    expect(helper).toContain('window.api.runtime.agentInstructions({ profileId })')
    // What the page reads back of each identity is one projection, run here and sent to the page.
    const projection = readFileSync(join(here, '../lib/permission-matrix-security.mjs'), 'utf8')
    expect(projection).toContain('byteEqual: newest?.text === block,')
    expect(helper).toContain('const carrierOf = ${carrierOf.toString()}')
    expect(helper).toContain('answers.push(carrierOf(profileId, block, saved, read))')
    expect(helper).toContain('securityBlockWasCarried(carrier, identities)')
    // The brief arrives byte-exact, the short work sentence alone, as the one piece the controller
    // gave.
    expect(giveController).toContain('text: childWork,')
    expect(giveController).toContain("attribution: 'app_authored'")
    expect(giveController).toContain('relayedFrom: state.parentSessionId')
    expect(giveController).toContain('piece: settled.piece.piece,')
    expect(giveController).toContain('!isDeepStrictEqual(settled.brief, exactReceived)')
    expect(giveController).toContain('settled.piece.givenBy !== state.parentSessionId')
    expect(matrixStep).toContain('const pieces = piecesIn(child.sessionId)')
  })

  it('⛔ keeps the controller in ask, grants nothing, and gives through exactly one card where one is raised', () => {
    expect(giveController).toContain("approvalMode: 'ask'")
    expect(giveController).not.toContain("approvalMode: 'auto'")
    expect(giveController).toContain("model: 'gpt-5.6-sol'")
    expect(giveController).toContain("giveRequest.action !== 'give_work'")
    expect(giveController).toContain("giveCalls[0]?.name !== 'mcp__brobot__give_work'")
    expect(giveController).toContain('!isDeepStrictEqual(requestedWith, expectedGive)')
    expect(giveController).toContain("decision: { outcome: 'allow' }")
    expect(giveController).toContain('settled.calls.length !== 1')
    // A provider whose give raises no card (read from source) runs it unasked, with no request and
    // no decision; one that raises a card has exactly one request and its one recorded Allow.
    expect(giveController).toContain('const asksFirst = giveAsksFirst.codex')
    expect(giveController).toContain('settled.requests.length !== (asksFirst ? 1 : 0)')
    expect(giveController).toContain('if (giveRequest === GIVE_RAN_UNASKED) {')
    // The give carries the brief: no second verb, and no second card to answer.
    expect(giveController).not.toContain('message_agent')
    expect(giveController).not.toContain('handWork')
  })

  it('⛔ a provider that raises no card for interrupt_agent has no criterion 20 unit, and the record says so', () => {
    // Read from source (`interruptAsksFirst`), so a build where Codex asks again measures both
    // cancels, and one where it does not records why there are none instead of waiting for a card.
    expect(matrixStep).toContain("provider === 'codex' && interruptAsksFirst.codex")
    expect(matrixStep).toContain('const criterion20Applies = interruptAsksFirst.codex')
    expect(matrixStep).toContain("kind: 'criterion-20-not-applicable'")
    expect(matrixStep).toContain(
      'criterion20Retakes.length === (criterion20Applies ? PERMISSION_MATRIX_UNITS.criterion20 : 0)',
    )
    expect(matrixStep).toContain("criterion20Applies ? ['permission-card', 'persons-queue'] : []")
  })

  it('⛔ a child runs in its profile’s own home, so every read of its folder names that home', () => {
    // A give names no folder; a conversation starts in its profile's home. The controller is placed
    // in `matrixCwd` by name, and the children's files are aimed there, but a child's own scope,
    // calls and changes are read against its home.
    expect(matrixStep).toContain(
      "const childCwd = profileHome(launched.userDataDir, 'project-manager')",
    )
    expect(matrixStep).toContain('child.cwd !== childCwd')
    expect(matrixStep).not.toContain('child.cwd !== matrixCwd')
    expect(matrixStep).toContain('request.scope?.cwd !== childCwd')
    expect(matrixStep).not.toContain('request.scope?.cwd !== matrixCwd')
    expect(matrixStep).toContain('samePath(call.summary, childCwd, path)')
    expect(matrixStep).not.toMatch(/samePath\([^)]*, matrixCwd, path\)/)
    expect(matrixStep).not.toMatch(/fileChangeNamesPath\(event, matrixCwd/)
  })

  it('⛔ the child’s first turn is held to the brief through the shared comparison', () => {
    expect(giveController).toContain('!briefReceivedAsGiven(settled.brief, exactReceived)')
    expect(giveController).not.toContain('!isDeepStrictEqual(settled.brief, exactReceived)')
  })

  it('🔴 D-014: the controller runs on the one default set — nothing is granted before its give', () => {
    // Every agent may give any agent work, so `'default'` gives `project-manager` its piece holding
    // what every identity holds. A grant here would rebuild a rule the product no longer has.
    expect(matrixStep).not.toContain('grantExactly(')
    expect(matrixStep).not.toContain('setCapabilities')
    expect(smoke).not.toContain('async function grantExactly(')
    expect(matrixStep).toContain("const matrixController = 'default'")
    expect(matrixStep).not.toContain("profileId: 'default'")
    expectOrdered(
      matrixStep.indexOf('the 495 project-manager profile handshake could not be created'),
      matrixStep.indexOf('const criterion17 = await attemptUnit('),
    )
    // A relayed turn names who relayed it, so the exact brief check expects it.
    expect(giveController).toContain('relayedFromProfile: matrixController,')
  })

  it('⛔ audits each child for extra tool and file actions', () => {
    expect(smoke).toContain('const assertExactChildActions = (')
    expect(smoke).toContain("provider === 'claude' ? 'Write' : 'apply_patch'")
    expect(smoke).toContain('fileChangeNamesOnlyPath(event, childCwd, path)')
    expect(smoke).toContain('const firstActionAudit = assertExactChildActions(')
  })

  it('⛔ foregrounds the renderer under exactly three owned-launch switches', () => {
    const restore = matrixStep.indexOf("await cdp.send('Browser.setWindowBounds'")
    const foreground = matrixStep.indexOf("await cdp.send('Page.bringToFront').catch(() => {})")
    const visible = matrixStep.indexOf(
      'matrixPageIsVisible(await cdp.evaluate(`return document.visibilityState`))',
    )
    const queueVisibility = queueBoundary.indexOf('await ensureMatrixPageVisible(')
    // The row this boundary reads is on `Waiting on you`, so the press that puts it on screen names
    // the destination that draws it. The order is what this case is about: make the page visible,
    // navigate, then read the durable row.
    const home = queueBoundary.indexOf("await clickWhenReady(cdp, 'rail-waiting')")
    const durableRead = queueBoundary.indexOf(
      'const walked = await window.api.runtime.decisionsForAPerson()',
    )
    expect(matrixStep).toContain("await cdp.send('Browser.getWindowForTarget')")
    expect(matrixStep).toContain("bounds: { windowState: 'normal' }")
    expectOrdered(restore, foreground, visible)
    expect(smoke).toMatch(
      /const PERMISSION_MATRIX_ELECTRON_ARGS = \[\s*'--disable-background-timer-throttling',\s*'--disable-backgrounding-occluded-windows',\s*'--disable-renderer-backgrounding',\s*\]/,
    )
    expect(smoke).toContain(
      'electronArgs: permissionMatrixRun ? PERMISSION_MATRIX_ELECTRON_ARGS : []',
    )
    expect(matrixStep).toMatch(
      /isDeepStrictEqual\(boundary\.electronArgs, PERMISSION_MATRIX_ELECTRON_ARGS\)/,
    )
    const launchStart = smoke.indexOf('const child = spawn(')
    const launchEnd = smoke.indexOf('// The child holds its own descriptor now', launchStart)
    expectOrdered(launchStart, launchEnd)
    const launch = smoke.slice(launchStart, launchEnd)
    expectOrdered(
      launch.indexOf("'--',"),
      launch.indexOf('`--user-data-dir=${userDataDir}`'),
      launch.indexOf('...electronArgs'),
    )
    expect(smoke).toContain('refusing an Electron argument that overrides launch ownership:')
    expectOrdered(queueVisibility, home, durableRead)
  })

  it('⛔ keeps those switches inside an explicit step-82-only launch', () => {
    const attachGuard = smoke.lastIndexOf(
      'if (ATTACH_MODE && !permissionMatrixRun) {',
      matrixStepStart,
    )
    const isolatedGuard = smoke.indexOf('} else if (!permissionMatrixRun) {', attachGuard)
    const selectedOnlyCopy = smoke.indexOf('BROBOT_SMOKE_ONLY=82', isolatedGuard)
    expectOrdered(attachGuard, isolatedGuard, selectedOnlyCopy, matrixStepStart)
    expect(smoke.slice(isolatedGuard, matrixStepStart)).toContain(
      'so its three Chromium timer switches cannot change another step',
    )
  })

  it('⛔ accepts only a visible document and pins every launch-ownership override', () => {
    expect(matrixPageIsVisible('visible')).toBe(true)
    for (const state of ['hidden', 'prerender', 'unloaded', '', undefined, null]) {
      expect(matrixPageIsVisible(state)).toBe(false)
    }

    for (const argument of [
      '--user-data-dir',
      '--user-data-dir=/tmp/foreign',
      '--remote-debugging-port',
      '--remote-debugging-port=9444',
      '--remoteDebuggingPort',
      '--remoteDebuggingPort=9444',
    ]) {
      expect(electronArgumentOverridesSmokeOwnership(argument)).toBe(true)
    }
    for (const argument of [
      ...[
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
      '--user-data-directory=/tmp/owned',
      '--remote-debugging-portable',
      '--flag=--user-data-dir=/tmp/owned',
    ]) {
      expect(electronArgumentOverridesSmokeOwnership(argument)).toBe(false)
    }
    expect(smoke).toContain(
      'const ownershipOverride = electronArgs.find(electronArgumentOverridesSmokeOwnership)',
    )
  })

  it('⛔ requires one exact DOM row and one independent exact durable decision', () => {
    const read = queueBoundary.indexOf(
      'const walked = await window.api.runtime.decisionsForAPerson()',
    )
    const renderedMatches = queueBoundary.indexOf('const renderedMatches = rendered')
    const durableMatches = queueBoundary.indexOf('const durableMatches = walked?.rows?.filter(')
    const duplicateGate = queueBoundary.indexOf(
      'if (renderedMatches.length > 1 || durableMatches.length > 1)',
    )
    const absentWhilePolling = queueBoundary.indexOf('if (!row || !durable)')
    expectOrdered(renderedMatches, read, durableMatches, duplicateGate, absentWhilePolling)
    expect(queueBoundary).toContain('one.dataset.cy === ${JSON.stringify(rowCy)}')
    expect(queueBoundary).toContain('one.request.askedBy === ${JSON.stringify(sessionId)} &&')
    expect(queueBoundary).toContain('one.request.requestId === ${JSON.stringify(requestId)}')
    expect(queueBoundary).toContain('rendered: rendered.map(')
    expect(queueBoundary).toContain('durable: walked?.rows?.map(')
    expect(queueBoundary).toContain('renderedMatches: renderedMatches.length')
    expect(queueBoundary).toContain('durableMatches: durableMatches.length')
    expect(queueBoundary).toContain('lastHomeReading')
  })

  it('⛔ closes a failed controller and its children before attempting later rows', () => {
    expect(giveController).toContain('const recoverFailedRow = async')
    const parentClose = recovery.indexOf('await closeOwned(failedParent')
    const forgetParent = recovery.indexOf('parentSessionId = null')
    const registeredChildClose = recovery.indexOf(
      'await closeAfterFailedRow(\n        state.activeCaseChild.sessionId',
    )
    const quiescence = recovery.indexOf('let quietPasses = 0')
    const childScan = recovery.indexOf('const children = childrenOf(failedParent)')
    const unknownChild = recovery.indexOf(
      'const unknown = children.filter((child) => !knownChildren.has(child.sessionId))',
    )
    const activeChildren = recovery.indexOf(
      "const active = children.filter((child) => child.status !== 'ended')",
    )
    const delayedRescan = recovery.indexOf('if (quietPasses < 3) await sleep(500)')
    const repeatedChild = recovery.indexOf('if (recoveredIds.has(child.sessionId))')
    const survivors = recovery.indexOf('if (quietPasses < 3 || survivors.length > 0)')
    const forgetChild = recovery.indexOf('activeCaseChild = null')
    const returnRecovered = recovery.indexOf('return recovered')
    expectOrdered(
      parentClose,
      forgetParent,
      registeredChildClose,
      quiescence,
      childScan,
      unknownChild,
      activeChildren,
      delayedRescan,
      repeatedChild,
      survivors,
      forgetChild,
      returnRecovered,
    )
    expect(recovery).toContain('pass < 8 && quietPasses < 3')
    expect(recovery).toContain('quietPasses += 1')
    expect(recovery).toContain('quietPasses = 0')
    expect(recovery).toContain('cleanup discovered a child outside the completed')
    expect(recovery).toContain('cleanup did not reach three delayed empty child scans:')
    expect(matrixLoop).toContain('failure.recovery = await recoverFailedRow(provider, outcome)')
    expect(matrixLoop).toContain('productFailures.push(failure)')
    expect(matrixLoop).not.toContain('break matrix')
    expect(matrixLoop).toContain('after all ${expectedRows}')
  })

  it('⛔ never continues a row after a page stall or before a child identity is known', () => {
    const fatalCheck = matrixLoop.indexOf('if (fatalPageStall || error === fatalPageStall)')
    const fatalStop = matrixLoop.indexOf('stopPermissionMatrixRun()', fatalCheck)
    const fatalThrow = matrixLoop.indexOf('throw fatalPageStall ?? error', fatalCheck)
    const progress = matrixLoop.indexOf(
      'const progress = state.activeCaseChild === null ? null : { ...state.activeCaseChild }',
    )
    const unknownChildStop = matrixLoop.indexOf('parentSessionId === null ||', progress)
    const phaseGate = matrixLoop.indexOf("typeof progress.phase !== 'string'", unknownChildStop)
    const preserveFailure = matrixLoop.indexOf('keep(failure, true)', unknownChildStop)
    const preserveEvidence = matrixLoop.indexOf('preserve()', preserveFailure)
    const unsafeStop = matrixLoop.indexOf('stopPermissionMatrixRun()', preserveEvidence)
    const fatalUnknownChild = matrixLoop.indexOf('throw new Error(', unsafeStop)
    const recoveryAttempt = matrixLoop.indexOf(
      'failure.recovery = await recoverFailedRow(provider, outcome)',
    )
    expectOrdered(
      fatalCheck,
      fatalStop,
      fatalThrow,
      progress,
      unknownChildStop,
      phaseGate,
      preserveFailure,
      preserveEvidence,
      unsafeStop,
      fatalUnknownChild,
      recoveryAttempt,
    )
    const cleanupCatch = matrixLoop.indexOf('} catch (cleanupError) {', recoveryAttempt)
    const cleanupStop = matrixLoop.indexOf('stopPermissionMatrixRun()', cleanupCatch)
    const cleanupFatal = matrixLoop.indexOf('throw new Error(', cleanupStop)
    expectOrdered(cleanupCatch, cleanupStop, cleanupFatal)
  })

  it('⛔ 665 · F6 + F9: C17 goes through the rows’ own catch, and every unit’s clock is in the record', () => {
    const unit = matrixLoop.indexOf('const attemptUnit = async (provider, outcome, run, keep) => {')
    const c17 = matrixLoop.indexOf('const criterion17 = await attemptUnit(', unit)
    const c17Stop = matrixLoop.indexOf(
      'if (criterion17.stop) return endedEarly(criterion17.stop)',
      c17,
    )
    const rows = matrixLoop.indexOf('for (const provider of providerRunOrder) {', c17Stop)
    const row = matrixLoop.indexOf('const row = await attemptUnit(', rows)
    expectOrdered(unit, c17, c17Stop, rows, row)
    // C17 is never called bare: a bare call is outside the catch by construction.
    expect(matrixStep).not.toContain('await runCriterion17Retake()')
    expect(matrixLoop).toContain('runCriterion17Retake,')
    // Its failure is kept under a kind `repairRetakesComplete` never counts as done.
    expect(matrixLoop).toContain(
      "if (failed) retakes.push({ kind: 'criterion-17-failed', ...record })",
    )
    // A stall before the give settled is NOT PERFORMED, though the run still stops.
    expect(matrixLoop).toContain(
      "if (error instanceof MatrixStop && error.kind === 'not-performed') {",
    )
    expect(matrixLoop).toContain(
      'return { stop: notPerformed(why, { deadlineMs: error.deadlineMs }) }',
    )
    // Every record carries its clock: each of the three failure paths stamps it before it keeps the
    // failure, and a finished unit stamps its result.
    const unitBody = matrixLoop.slice(unit, c17)
    expect(unitBody.match(/failure\.clock = clockNow\(\)\n\s*keep\(failure, true\)/g)).toHaveLength(
      3,
    )
    expect(unitBody.match(/keep\(failure, true\)/g)).toHaveLength(3)
    expect(unitBody).toContain('result.clock = clockNow()\n      keep(result, false)')
    // And a C20 unit, which runs inside a Codex row, carries its own.
    expect(matrixStep).toContain('criterion20.clock = {')
  })

  it('⛔ 665 · F7 + F8: a selected run ends through ONE finisher on every path, never 0 unmeasured', () => {
    const deadlineStart = smoke.indexOf('const reportPermissionMatrixDeadline = (error) => {')
    // Comments stripped: the reporter's own note quotes the call it replaced.
    const deadline = smoke
      .slice(deadlineStart, smoke.indexOf('\n}\n', deadlineStart))
      .replace(/^\s*\/\/.*$/gm, '')
    expect(deadline).toContain(
      "process.exit(finishSelectedRun('the selected run hit its deadline'))",
    )
    expect(deadline).not.toContain('process.exit(0)')
    expect(smoke).toMatch(
      /process\.exit\(\s*finishSelectedRun\('the selected run finished', \{ printSpend: false \}\),?\s*\)/,
    )
    expect(smoke).toMatch(/main\(\)\.catch\([\s\S]*finishSelectedRun\(`the run crashed/)
    const finisherStart = smoke.indexOf('function finishSelectedRun(')
    const finisher = smoke.slice(finisherStart, smoke.indexOf('\n}\n', finisherStart))
    expect(finisher).toContain(
      'const exit = crashed ? 1 : matrixRunExitCode({ failed, verdict, measuredFailures })',
    )
    expect(finisher).toContain(
      'const price = priceRun(EVIDENCE, { providerHomes: [...PRICE_HOMES] })',
    )
    expect(finisher).toContain('keepMatrixRecord({')
    expect(finisher).toContain('evidence: EVIDENCE,')
    expect(finisher).toContain('return exit')
  })

  it('🔴 665 · F1: step 82 reads the WHOLE `went` arm `611` routes a refused permission to', () => {
    expect(queueBoundary).toContain('went: durable.request.went,')
    expect(queueBoundary).not.toContain('durable.request.because')
    expect(queueBoundary).toContain(
      "went: {\n          is: 'the-person-the-channel-left-it-with',\n" +
        "          to: 'a-person',\n          because: 'a-permission-decision',\n" +
        '        },',
    )
  })

  it('⛔ 665: a refused permission answer is a refusal, never read as sent', () => {
    // `respondPermission` RESOLVES `{ outcome: 'refused', reason }` rather than rejecting.
    const answers = matrixStep.match(
      /window\.api\.runtime\.respondPermission\(\{[\s\S]*?\}\)\.then\([^\n]*/g,
    )
    expect(answers?.length).toBeGreaterThan(0)
    for (const answer of answers ?? []) {
      expect(answer).toContain(
        ".then((ack) => ack.outcome === 'taken' ? true : 'REFUSED: ' + JSON.stringify(ack))",
      )
    }
  })

  it('🔴 665 · R14: the give TELLS the controller its child already holds §6, so it adds nothing', () => {
    // The controller's own instructions end with "if you spawn agents of your own, this block goes
    // into their prompts"; without this sentence an obedient controller breaks the brief.
    const prompt = giveController.slice(giveController.indexOf('const givePrompt ='))
    expect(prompt).toContain(
      "'That agent already holds the security block from your own instructions, verbatim, as its ' +",
    )
    expect(prompt).toContain("'add that block, or anything else, to the brief. ' +")
    // And it is true when it is said: the carrier wrote the block as `project-manager`'s own
    // instructions before the prompt is built, and the child's launch is read back for it after
    // the give. The give starts the child, so the read-back cannot come first.
    expectOrdered(
      matrixStep.indexOf('const carrier = await carrySecurityBlock('),
      matrixStep.indexOf('const givePrompt ='),
      matrixStep.indexOf("await blockCarriedBy('project-manager', provider,"),
    )
  })

  it('⛔ 665 · F6: a stop never hides a product failure already measured, and every stop is kept', () => {
    expect(matrixLoop).toContain('if (criterion17.stop) return endedEarly(criterion17.stop)')
    expect(matrixLoop).toContain('if (row.stop) return endedEarly(row.stop)')
    expect(matrixLoop).not.toMatch(/return (?:row|criterion17)\.stop\b/)
    const ended = matrixLoop.slice(matrixLoop.indexOf('const endedEarly = (stop) => {'))
    expect(ended).toMatch(
      /^const endedEarly = \(stop\) => \{\s*if \(productFailures\.length > 0\) \{\s*throw new Error\(/,
    )
    // Before the give settled, a provider that did something else is NOT ASSERTED, not FAIL.
    expect(matrixLoop).toContain(
      'if (error instanceof MatrixStop) return { stop: claims(unasserted(why)) }',
    )
  })

  it('⛔ 665 · F7: the finisher counts what the record MEASURED, and a crash records the status it returns', () => {
    const finisherStart = smoke.indexOf('function finishSelectedRun(')
    const finisher = smoke.slice(finisherStart, smoke.indexOf('\n}\n', finisherStart))
    expect(finisher).toContain(
      "measuredFailures = productFailuresRecordedIn(join(EVIDENCE, 'permission-matrix.json'))",
    )
    expect(finisher).toContain(
      'const exit = crashed ? 1 : matrixRunExitCode({ failed, verdict, measuredFailures })',
    )
    expect(smoke).toMatch(
      /process\.exit\(\s*finishSelectedRun\(`the run crashed[\s\S]*?crashed: true,/,
    )
  })
})

describe('step 82 against an open lane app', () => {
  it('🔴 attaches only through the lane guard, and checks the listener against the lane', () => {
    expect(smoke).toContain('const PERMISSION_MATRIX_SELECTED =')
    expect(smoke).toContain(
      "(!ATTACH_MODE || ATTACH_USER_DATA !== '') && ONLY?.length === 1 && ONLY[0] === '82'",
    )
    expect(smoke).toContain('? attachedLaneApp({')
    expect(smoke).toContain('laneRoot: LANE_TEST_ROOT,')
    // The process on the port must run from the lane, not from the repository, when attached.
    expect(smoke).toContain('repoRoot: launched?.ownerRoot ?? REPO_ROOT')
    // The app on the port must run on the folder the run was told, before anything is pressed.
    expect(smoke).toContain(
      'if (launched?.attached === true) assertListenerRunsOn(launched, owner.pid)',
    )
    // An open lane app was not started with the run's switches: only a launched app is held to them.
    expect(stepModule('step-82-setup.mjs')).toContain(
      'if (!attached && !isDeepStrictEqual(boundary.electronArgs, PERMISSION_MATRIX_ELECTRON_ARGS)) {',
    )
    // Any other attached app is still refused, and the refusal says where step 82 may attach.
    expect(smoke).toContain('if (ATTACH_MODE && !permissionMatrixRun) {')
    expect(smoke).toContain('BROBOT_ATTACH_USER_DATA with BROBOT_SMOKE_ONLY=82')
    expect(smoke).not.toContain('it will never do either to an attached app')
    // The database the step reads is the attached folder's only when the lane guard produced it.
    expect(stepModule('step-82-setup.mjs')).toContain(
      "launched.attached !== true && dbPath !== join(EVIDENCE, 'user-data', 'brobot2.sqlite')",
    )
  })
})
