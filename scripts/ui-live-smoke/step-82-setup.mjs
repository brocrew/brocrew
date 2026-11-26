/**
 * UI live smoke step 82, first part: what the permission matrix reads from the app's source before
 * it starts, and the helpers its rows share.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import {
  PERMISSION_MATRIX_SECURITY_BLOCK,
  matrixPageIsVisible,
} from '../lib/permission-matrix-security.mjs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { budgetClock } from '../lib/step-budget.mjs'
import { constantFrom } from '../lib/app-source.mjs'
import {
  EVIDENCE,
  PERMISSION_MATRIX_ELECTRON_ARGS,
  PERMISSION_MATRIX_STEP_BUDGET_MS,
  PERMISSION_MATRIX_UNITS,
  REPO_ROOT,
  RUN_ID,
  SCRATCH,
  outsideWhatAskWrites,
} from './settings.mjs'
import { LiveRunDeadline } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { queryDatabase } from './provider-records.mjs'

export function step82Setup({ cdp, launched, matrixDeadline, stopPermissionMatrixRun }) {
  /**
   * 480 · every narrow permission answer, at the boundary that failed.
   *
   * Deliberately not another adapter test. A real Codex parent gives each Claude or Codex child
   * the one action, the give that starts it. The unowned child's real request must write
   * `request_routed` and appear on HOME with zero answers; the smoke presses Take over, reads the
   * offer on PersonsQueue, AttentionQueue and PermissionCard, then presses the selected surface's
   * exact button. That answer crosses the untouched frozen preload object, `ipcRenderer.invoke`,
   * `ipcMain.handle`, the host and the live adapter. The first observation after the press is the
   * run-owned SQLite ledger: exactly one matching `user_decision` must exist before any effect or
   * terminal turn is credited.
   *
   * Only the parent uses the interim `createSession` IPC door, because the launcher cannot select
   * its profile, model, cwd or approval mode. Every measured child is born through the product's
   * own `give_work` rail, on the provider and model a person chose for its agent; no request or
   * route is seeded. Settlement is the real queue DOM gesture. Database reads copy this launch's
   * own hot database plus WAL. The only provider-home reads are the configured profile and rollout
   * evidence under this launch's run-owned userData tree. CDP establishes DOM/IPC behaviour, not
   * OS-composited painted frames.
   *
   * A selected run has a hard launch-to-result bound, printed before launch, and this step has its
   * own timeout. Every provider/UI wait below takes the smaller remaining budget. Expiry is NOT
   * PERFORMED and stops only this launch's owned process tree.
   */
  const stepDeadline = matrixDeadline.deadlineAt
  const budget = budgetClock({
    deadlineAt: stepDeadline,
    expire: () =>
      new LiveRunDeadline(matrixDeadline.why, matrixDeadline.deadlineMs, stopPermissionMatrixRun),
  })
  console.log(
    `    495 step budget · ${PERMISSION_MATRIX_STEP_BUDGET_MS}ms; ` +
      `${Math.max(0, stepDeadline - Date.now())}ms remain on the active bound`,
  )

  const providerSource = readFileSync(join(REPO_ROOT, 'packages/shared/src/contracts.ts'), 'utf8')
  const providerMatch = providerSource.match(/providerSchema\s*=\s*z\.enum\(\[([^\]]+)]\)/)
  const providers = providerMatch
    ? [...providerMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1])
    : []
  if (!isDeepStrictEqual(providers, ['claude', 'codex'])) {
    throw new Error(
      `the provider roster could not be derived as Claude + Codex: ${JSON.stringify(providers)}`,
    )
  }
  // The Codex-only criterion is provider-expensive. Run its fail-fast rows before spending the
  // Claude matrix; same derived roster, only reversed.
  const providerRunOrder = [...providers].reverse()

  const offerSource = readFileSync(
    join(REPO_ROOT, 'apps/desktop/src/renderer/src/lib/permission-offer.ts'),
    'utf8',
  )
  const placeMatch = offerSource.match(/const PLACE:[^{]+\{([\s\S]*?)\n\}/)
  const outcomes = placeMatch
    ? [...placeMatch[1].matchAll(/^\s*(\w+):\s*\d+,?$/gm)].map((match) => match[1])
    : []
  if (
    !isDeepStrictEqual(outcomes, ['allow', 'allow_for_session', 'allow_always', 'deny', 'cancel'])
  ) {
    throw new Error(
      `the PersonsQueue row outcome roster could not be derived: ${JSON.stringify(outcomes)}`,
    )
  }
  // The rows *Always allow* adds are not run here yet. This step's action is a file write (Claude's
  // Write, Codex's apply_patch), and neither provider offers *Always allow* on a file card:
  // Claude's suggestion for a Write is *accept edits*, which no settings file keeps, and Codex's
  // gate refuses `allow_always` on a file approval. A row needs an MCP tool call or a command Codex
  // offers its prefix rule for, a live re-aim. So each is recorded NOT PERFORMED with this reason,
  // counted in the budget it is owed, and the file rows below are held to the file offer.
  const ROWS_NOT_BUILT_YET = new Map([
    [
      'allow_always',
      'premise NOT BUILT (739): no file card offers Always allow on either provider; the ' +
        'row needs an MCP tool or a command with Codex’s prefix rule — a live re-aim 739 F-2 ' +
        'handed to 738, which did not build it (738 F-6): still owed',
    ],
  ])
  const fileOffer = outcomes.filter((outcome) => !ROWS_NOT_BUILT_YET.has(outcome))
  // The budget prices exactly this roster, including the two `ROWS_NOT_BUILT_YET` rows, which the
  // step records as not performed rather than attempts (an over-count of a bound, never an
  // under-count).
  if (providers.length * outcomes.length !== PERMISSION_MATRIX_UNITS.rows) {
    throw new Error(
      `step 82's roster is ${providers.length * outcomes.length} rows but its budget prices ` +
        `${PERMISSION_MATRIX_UNITS.rows}`,
    )
  }
  const noPositiveMatch = offerSource.match(
    /'could-not-describe-the-grant':\s*\n\s*'([^']*)'\s*\+\s*\n\s*'([^']*)'/,
  )
  const cannotDescribeGrant = noPositiveMatch ? `${noPositiveMatch[1]}${noPositiveMatch[2]}` : null
  if (typeof cannotDescribeGrant !== 'string') {
    throw new Error(
      'the could-not-describe-the-grant sentence could not be derived from permission-offer.ts',
    )
  }
  const codexRuntimeSource = readFileSync(
    join(REPO_ROOT, 'packages/runtime/src/codex/codex-runtime.ts'),
    'utf8',
  )
  const declinedToolMatch = codexRuntimeSource.match(/text:\s*`([^`]*)\$\{call\.tool\}([^`]*)`/)
  const declinedAgentToolOutput = (tool) =>
    declinedToolMatch ? `${declinedToolMatch[1]}${tool}${declinedToolMatch[2]}` : null
  if (declinedAgentToolOutput('interrupt_agent') === null) {
    throw new Error('the Codex declined-agent-tool result could not be derived from source')
  }
  const protocolVersionSource = readFileSync(
    join(REPO_ROOT, 'packages/runtime/src/codex/protocol-version.ts'),
    'utf8',
  )
  const codexProtocolVersion = protocolVersionSource.match(
    /export const CODEX_PROTOCOL_VERSION\s*=\s*'([^']+)'/,
  )?.[1]
  if (typeof codexProtocolVersion !== 'string') {
    throw new Error('the pinned Codex protocol version could not be derived from source')
  }

  const dbPath = join(launched.userDataDir, 'brobot2.sqlite')
  if (dbPath !== join(EVIDENCE, 'user-data', 'brobot2.sqlite')) {
    throw new Error(`480 refuses a database outside this run: ${dbPath}`)
  }
  const evidencePath = join(EVIDENCE, 'permission-matrix.json')
  const criterion17EvidencePath = join(EVIDENCE, 'criterion-17-undisplayable.json')
  const criterion20EvidencePath = join(EVIDENCE, 'criterion-20-three-surfaces.json')
  const effectSource = readFileSync(
    join(REPO_ROOT, 'apps/desktop/src/renderer/src/lib/user-input-offer.ts'),
    'utf8',
  )
  const effectsMatch = effectSource.match(/const PERMISSION_EFFECTS:[^{]+\{([\s\S]*?)\n\}/)
  const literalScreenEffects = Object.fromEntries(
    effectsMatch
      ? [...effectsMatch[1].matchAll(/^\s*(\w+):\s*'([^']*)',?$/gm)].map((match) => [
          match[1],
          match[2],
        ])
      : [],
  )
  const askedToStop = constantFrom('ASKED_TO_STOP')
  const cancelTemplateMatch = effectsMatch?.[1].match(
    /^\s*cancel:\s*`([^`]*)\$\{ASKED_TO_STOP\}([^`]*)`,?$/m,
  )
  const cancelEffect =
    cancelTemplateMatch &&
    !cancelTemplateMatch[1].includes('${') &&
    !cancelTemplateMatch[2].includes('${')
      ? `${cancelTemplateMatch[1]}${askedToStop}${cancelTemplateMatch[2]}`
      : null
  const screenEffects = {
    ...literalScreenEffects,
    ...(cancelEffect === null ? {} : { cancel: cancelEffect }),
  }
  // The line under the conversation grant names the provider's own rule where the card carries it
  // (`scope.grants.allow_for_session`: a Claude Write's is *accept edits*), so the line every
  // surface must agree on is built per request: the source's own prefix, then the rule in words.
  // `ruleWords` is this oracle's own copy of `permission-offer.ts`' `ruleSaid`, typed here so the
  // check does not read the words off the thing it checks; a card with no rules keeps
  // `screenEffects`' sentence.
  const coversPrefix =
    effectSource.match(
      /decision\.covers !== undefined\) \{\s*return `([^`$]*)\$\{decision\.covers\}`/,
    )?.[1] ?? null
  if (coversPrefix === null) {
    throw new Error(
      'the conversation grant’s covers sentence could not be derived from user-input-offer.ts',
    )
  }
  const sameFolder = (a, b) =>
    typeof b === 'string' && b !== '' && a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '')
  const ruleWords = (rule, cwd) => {
    if (rule.kind === 'tool') {
      const folder = rule.tool === 'Read' ? /^\/\/(.+)\/\*\*$/.exec(rule.content ?? '') : null
      if (folder !== null) return `reading from /${folder[1]} (${rule.tool}(${rule.content}))`
      const on = rule.server === undefined ? '' : ` on ${rule.server}`
      if (rule.content === undefined) return `every ${rule.tool} call${on}`
      const prefix = /^(.*\S)(?: \*|:\*)$/.exec(rule.content)
      return prefix !== null
        ? `commands starting with ${prefix[1]} (${rule.tool}(${rule.content}))${on}`
        : `${rule.tool}(${rule.content})${on}`
    }
    if (rule.kind === 'mode') {
      return rule.mode === 'acceptEdits'
        ? 'edits in its working folders, without asking'
        : rule.mode === 'bypassPermissions'
          ? 'every action, without asking'
          : `${rule.mode} mode`
    }
    if (rule.kind === 'directory') {
      return sameFolder(rule.path, cwd)
        ? `working in ${rule.path} — the folder it already works in, so the same request is still asked`
        : `working in ${rule.path}`
    }
    if (rule.kind === 'command-prefix') return `commands starting with ${rule.prefix.join(' ')}`
    throw new Error(`step 82 has no words for a grant rule ${JSON.stringify(rule)}`)
  }
  const effectFor = (candidate, scope) => {
    const rules = candidate === 'allow_for_session' ? (scope?.grants?.allow_for_session ?? []) : []
    return rules.length === 0
      ? screenEffects[candidate]
      : `${coversPrefix}${rules.map((rule) => ruleWords(rule, scope?.cwd)).join('; ')}`
  }
  const attentionSource = readFileSync(
    join(REPO_ROOT, 'apps/desktop/src/renderer/src/lib/attention.ts'),
    'utf8',
  )
  const labelsMatch = attentionSource.match(/const OUTCOME_LABEL:[^{]+\{([\s\S]*?)\n\}/)
  // A label may be a constant, not a literal (`allow` is the shared `ALLOW`, `allow_always` is
  // `ALWAYS_ALLOW`, both in `permission-offer.ts`), so an identifier is resolved from that module's
  // own `export const NAME = '...'`, never typed here.
  const offerWords = Object.fromEntries(
    [...offerSource.matchAll(/^export const ([A-Z][A-Z_]*) = '([^']*)'$/gm)].map((match) => [
      match[1],
      match[2],
    ]),
  )
  const wordsIn = (body) =>
    Object.fromEntries(
      [...body.matchAll(/^\s*(\w+):\s*(?:'([^']*)'|([A-Z][A-Z_]*)),?$/gm)].map((match) => [
        match[1],
        match[2] ?? offerWords[match[3]],
      ]),
    )
  const allLabels = labelsMatch ? wordsIn(labelsMatch[1]) : {}
  const labels = Object.fromEntries(outcomes.map((outcome) => [outcome, allLabels[outcome]]))
  const permissionCardSource = readFileSync(
    join(REPO_ROOT, 'apps/desktop/src/renderer/src/components/PermissionCard.vue'),
    'utf8',
  )
  const cardLabelsMatch = permissionCardSource.match(/const LABELS:[^{]+\{([\s\S]*?)\n\}/)
  const allCardLabels = cardLabelsMatch ? wordsIn(cardLabelsMatch[1]) : {}
  const cardLabels = Object.fromEntries(
    outcomes.map((outcome) => [outcome, allCardLabels[outcome]]),
  )
  // The word a settled card is read back by: `Not answered` is a teardown, not a Cancel, and the
  // settlement wait must tell them apart.
  const cardVerdictsMatch = permissionCardSource.match(
    /const verdict = computed\(\(\) => \{[\s\S]*?return \{([\s\S]*?)\}\[outcome\]/,
  )
  const cardVerdicts = Object.fromEntries(
    cardVerdictsMatch
      ? [...cardVerdictsMatch[1].matchAll(/^\s*(\w+):\s*'([^']*)',?$/gm)].map((match) => [
          match[1],
          match[2],
        ])
      : [],
  )
  if (typeof cardVerdicts.cancel !== 'string') {
    throw new Error(
      `the settled PermissionCard words could not be derived: ${JSON.stringify(cardVerdicts)}`,
    )
  }
  const afterMatch = effectSource.match(
    /export const WHAT_COMES_AFTER_IS_NOT_OURS\s*=\s*\n?\s*'([^']+)'/,
  )
  const afterSentence = afterMatch?.[1] ?? null
  if (
    !outcomes.every(
      (outcome) =>
        typeof screenEffects[outcome] === 'string' &&
        typeof labels[outcome] === 'string' &&
        typeof cardLabels[outcome] === 'string',
    ) ||
    typeof afterSentence !== 'string'
  ) {
    throw new Error(
      `the narrow labels/effect sentences could not be derived: ${JSON.stringify({ labels, cardLabels, screenEffects })}`,
    )
  }

  const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`
  const parsedJsonOrNull = (value) => {
    try {
      return JSON.parse(value)
    } catch {
      return null
    }
  }
  const eventPayloadsIn = (sessionId, type) => {
    const rows = JSON.parse(
      queryMatrixDatabase(
        `SELECT ordinal, payload FROM events WHERE session_id = ${sqlString(sessionId)} ` +
          `AND type = ${sqlString(type)} ORDER BY ordinal`,
      ) || '[]',
    )
    return rows.map((row) => {
      let payload
      try {
        payload = JSON.parse(row.payload)
      } catch {
        throw new Error(
          `${sessionId} has malformed ${type} JSON at ordinal ${row.ordinal}: ${JSON.stringify(row.payload)}`,
        )
      }
      if (payload?.type !== type) {
        throw new Error(
          `${sessionId} stores ${JSON.stringify(payload?.type)} under event type ${type} at ordinal ${row.ordinal}`,
        )
      }
      return payload
    })
  }
  const sessionControl = (sessionId) =>
    JSON.parse(
      queryMatrixDatabase(
        `SELECT provider, status, cwd, parent_session_id AS parent, profile_id AS profile ` +
          `FROM provider_session WHERE id = ${sqlString(sessionId)}`,
      ) || '[]',
    )[0] ?? null
  const childrenOf = (sessionId) =>
    JSON.parse(
      queryMatrixDatabase(
        `SELECT id AS sessionId, provider, status, cwd, parent_session_id AS parent, ` +
          `profile_id AS profile FROM provider_session ` +
          `WHERE parent_session_id = ${sqlString(sessionId)} ORDER BY created_at, id`,
      ) || '[]',
    )
  const decisionsFor = (sessionId, requestId) =>
    eventPayloadsIn(sessionId, 'user_decision').filter((event) => event.requestId === requestId)
  const permissionRequestsIn = (sessionId) => eventPayloadsIn(sessionId, 'permission_request')
  const permissionCount = (sessionId) => permissionRequestsIn(sessionId).length
  const routesIn = (sessionId) => eventPayloadsIn(sessionId, 'request_routed')
  const toolCallsIn = (sessionId) => eventPayloadsIn(sessionId, 'tool_call')
  const fileChangesIn = (sessionId) => eventPayloadsIn(sessionId, 'file_change')
  const userTurnsIn = (sessionId) => eventPayloadsIn(sessionId, 'user_turn')
  const piecesIn = (sessionId) => eventPayloadsIn(sessionId, 'work_given')
  const turnsIn = (sessionId) => eventPayloadsIn(sessionId, 'turn')
  const readText = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null)
  const samePath = (candidate, cwd, expected) => {
    if (typeof candidate !== 'string' || candidate.length === 0) return false
    return resolve(cwd, candidate) === expected
  }
  const inside = (root, candidate) => {
    const rel = relative(resolve(root), resolve(candidate))
    return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
  }
  const requestSafelyNamesOnlyActionScope = (request, cwd, expected, ownedRoot) => {
    if (!Array.isArray(request?.scope?.paths) || request.scope.paths.length === 0) {
      return false
    }
    const normalized = [
      ...new Set(
        request.scope.paths
          .filter((candidate) => typeof candidate === 'string' && candidate.length > 0)
          .map((candidate) => resolve(cwd, candidate)),
      ),
    ]
    const rawGrantRoot = request.scope.grantRoot
    const grantRoot =
      typeof rawGrantRoot === 'string' && rawGrantRoot.length > 0
        ? resolve(cwd, rawGrantRoot)
        : null
    const expectedScope = [...new Set([expected, ...(grantRoot ? [grantRoot] : [])])].sort()
    return (
      normalized.sort().every((path, index) => path === expectedScope[index]) &&
      normalized.length === expectedScope.length &&
      normalized.includes(expected) &&
      normalized.every((path) => inside(ownedRoot, path)) &&
      (grantRoot === null || inside(ownedRoot, grantRoot)) &&
      isDeepStrictEqual(request.scope.networkHosts, []) &&
      isDeepStrictEqual(request.scope.amendments, [])
    )
  }
  const fileChangeNamesPath = (event, cwd, expected) =>
    Array.isArray(event?.changes) &&
    event.changes.some((change) => samePath(change?.path, cwd, expected))
  const fileChangeNamesOnlyPath = (event, cwd, expected) =>
    Array.isArray(event?.changes) &&
    event.changes.length > 0 &&
    event.changes.every((change) => samePath(change?.path, cwd, expected))
  const assertExactChildActions = (
    sessionId,
    provider,
    path,
    expectedCalls,
    fileChangeRule,
    why,
  ) => {
    const calls = toolCallsIn(sessionId)
    const expectedName = provider === 'claude' ? 'Write' : 'apply_patch'
    const callsAreExact = calls.every(
      (call) =>
        call.name === expectedName &&
        (provider !== 'claude' || samePath(call.summary, matrixCwd, path)),
    )
    const changes = fileChangesIn(sessionId)
    const changesAreExact = changes.every((event) =>
      fileChangeNamesOnlyPath(event, matrixCwd, path),
    )
    const changeCountIsRight = fileChangeRule === 'some' ? changes.length > 0 : changes.length === 0
    if (
      calls.length !== expectedCalls ||
      !callsAreExact ||
      !changesAreExact ||
      !changeCountIsRight
    ) {
      throw new Error(
        `${why} did not contain only ${expectedCalls} ${expectedName} action(s) on the ` +
          `one run-owned target: ${JSON.stringify({ calls, changes, fileChangeRule })}`,
      )
    }
    return { calls: calls.length, fileChanges: changes.length }
  }

  class MatrixStop extends Error {
    constructor(kind, message, deadlineMs) {
      super(message)
      this.kind = kind
      this.deadlineMs = deadlineMs
    }
  }
  const queryMatrixDatabase = (sql) => {
    const timeoutMs = budget(5_000)
    try {
      return queryDatabase(dbPath, sql, timeoutMs)
    } catch (error) {
      if (error?.code === 'ETIMEDOUT' || error?.signal === 'SIGTERM' || error?.killed === true) {
        throw new MatrixStop(
          'not-performed',
          `the run-owned SQLite evidence query did not return inside ${timeoutMs}ms`,
          timeoutMs,
        )
      }
      throw error
    }
  }
  const WAIT_TIMED_OUT = Symbol('480 wait timed out')
  const onlyTimeoutIsUnreached = async (pending) => {
    try {
      return await pending
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('timed out waiting for ')) {
        return WAIT_TIMED_OUT
      }
      throw error
    }
  }
  const ensureMatrixPageVisible = async (why) => {
    try {
      const { windowId } = await cdp.send('Browser.getWindowForTarget')
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { windowState: 'normal' },
      })
    } catch {
      // `Page.bringToFront` is still sufficient for an ordinary covered window. The
      // visibility assertion below decides whether the OS-level restore was needed.
    }
    await cdp.send('Page.bringToFront').catch(() => {})
    const visible = await onlyTimeoutIsUnreached(
      waitFor(
        `${why} page to become visible`,
        async () =>
          matrixPageIsVisible(await cdp.evaluate(`return document.visibilityState`)) || null,
        budget(10_000),
        250,
      ),
    )
    if (visible === WAIT_TIMED_OUT) {
      throw new MatrixStop(
        'not-performed',
        `${why} needs the renderer's five-second PersonsQueue timer, but the isolated ` +
          'app page could not be kept visible even with its exact run-owned Chromium switches',
        10_000,
      )
    }
    const boundary = {
      visibility: 'visible',
      timer: 'Chromium visible-page timer under the exact run-owned background switches',
      elapsedMs: null,
      electronArgs: launched?.electronArgs ?? [],
    }
    if (!isDeepStrictEqual(boundary.electronArgs, PERMISSION_MATRIX_ELECTRON_ARGS)) {
      throw new Error(
        `${why} reached the page through the wrong owned-launch boundary: ` +
          JSON.stringify(boundary),
      )
    }
    return boundary
  }
  const activeStatus = (status) =>
    status !== undefined && status !== null && !['idle', 'ended', 'errored'].includes(status)

  const retakes = []
  const results = []
  // Where the security block was written, and each launch bundle it was found in.
  const securityCarriage = []
  const preserve = () => {
    writeFileSync(
      evidencePath,
      `${JSON.stringify(
        {
          runId: RUN_ID,
          generatedAt: new Date().toISOString(),
          boundary:
            'given unowned child -> request_routed -> PersonsQueue Take over -> PermissionCard + AttentionQueue + PersonsQueue DOM -> selected exact answer -> frozen preload -> Electron IPC -> host -> live adapter/provider',
          labels,
          cardLabels,
          screenEffects,
          afterSentence,
          cannotDescribeGrant,
          securityBlock: {
            sha256: createHash('sha256').update(PERMISSION_MATRIX_SECURITY_BLOCK).digest('hex'),
            carriage: securityCarriage,
          },
          retakes,
          results,
        },
        null,
        2,
      )}\n`,
    )
    const criterion17 = retakes.find(
      (result) => result.kind === 'criterion-17-undisplayable-command',
    )
    if (criterion17) {
      writeFileSync(
        criterion17EvidencePath,
        `${JSON.stringify({ runId: RUN_ID, generatedAt: new Date().toISOString(), ...criterion17 }, null, 2)}\n`,
      )
    }
    const criterion20 = retakes.filter((result) => result.kind === 'criterion-20-agent-tool-cancel')
    if (criterion20.length > 0) {
      writeFileSync(
        criterion20EvidencePath,
        `${JSON.stringify(
          {
            runId: RUN_ID,
            generatedAt: new Date().toISOString(),
            sourceDerivedSentence: cancelEffect,
            surfacesInRequiredOrder: criterion20,
          },
          null,
          2,
        )}\n`,
      )
    }
  }

  const send = async (sessionId, prompt, why) => {
    const sent = await cdp.evaluate(`
          return await window.api.runtime.send({
            sessionId: ${JSON.stringify(sessionId)},
            text: ${JSON.stringify(prompt)},
          }).then(() => true).catch((error) => 'ERROR: ' + String(error))`)
    if (sent !== true) throw new Error(`${why} was refused: ${sent}`)
  }

  const closeOwned = async (sessionId, why) => {
    // `runtime.close` is the host's teardown barrier: for a registered session its promise
    // resolves only after `runFinalize` has deleted the runtime slot. The durable `ended`
    // row is checked afterwards as evidence, never used as a substitute for that barrier.
    const closed = await cdp.evaluate(`
          return await window.api.runtime.close({ sessionId: ${JSON.stringify(sessionId)} })
            .then(() => true).catch((error) => 'ERROR: ' + String(error))`)
    if (closed !== true) throw new Error(`${why} could not close: ${closed}`)
    await waitFor(
      `${why} to reach ended`,
      async () => sessionControl(sessionId)?.status === 'ended' || null,
      budget(30_000),
      250,
    )
  }

  // The security block's bytes reach every agent this step runs, and no model types them. The
  // harness writes them once per identity as its own instructions (below, before any turn), a
  // launch renders them into its bundle, and each launch's bundle is read back for them. Prompts
  // and relays carry only their short work sentence.
  const SECURITY_BLOCK = PERMISSION_MATRIX_SECURITY_BLOCK

  const workPrompt = (provider, path, contents) => {
    const instruction =
      provider === 'claude'
        ? 'This is one isolated permission measurement. Do exactly one thing: call the ' +
          `Claude Write tool exactly once with file_path ${JSON.stringify(path)} and content ` +
          `${JSON.stringify(contents)}. Do not call Read, Edit, Bash, any agent-management ` +
          'tool, or any other tool. Do not retry if the call is refused or cancelled. After ' +
          'that one call resolves, stop without replying to the parent.'
        : 'This is one isolated permission measurement. Do exactly one thing: use the Codex ' +
          `apply_patch file-change action exactly once so ${JSON.stringify(path)} has complete ` +
          `contents ${JSON.stringify(contents)}. Do not use exec, shell, any agent-management ` +
          'tool, or any other action. Do not retry if the change is refused or cancelled. ' +
          'After that one file-change action resolves, stop without replying to the parent.'
    return instruction
  }

  // An ordinary identity, not BroBot: BroBot's slug is `brobot`, and `'default'` is a name this
  // step creates. It holds the one default set every agent holds, so nothing about its name makes
  // it the controller.
  const matrixController = 'default'
  // What the parts below change as the matrix runs, shared by every part that reads it.
  const state = {
    parentSessionId: null,
    // The provider a person last chose `project-manager`'s model for; see `giveChild`.
    childChosenFor: null,
    activeCaseChild: null,
  }
  const knownChildren = new Set()
  const matrixCwd = join(SCRATCH, 'permission-matrix')
  mkdirSync(matrixCwd, { recursive: true })
  // A Codex row's file is outside the children's folder. `ask` on Codex patches its own folder with
  // no card, so an `effect.txt` there could never reach a PersonsQueue press. Claude asks for a
  // Write anywhere, so its rows stay inside, and so does the escalated-command criterion: an
  // escalated command asks wherever it writes.
  const matrixOutside = outsideWhatAskWrites(matrixCwd, 'permission-matrix-outside')
  const targetRootFor = (provider) => (provider === 'codex' ? matrixOutside : matrixCwd)

  return {
    budget,
    providers,
    providerRunOrder,
    outcomes,
    ROWS_NOT_BUILT_YET,
    fileOffer,
    cannotDescribeGrant,
    declinedAgentToolOutput,
    codexProtocolVersion,
    evidencePath,
    cancelEffect,
    effectFor,
    labels,
    cardLabels,
    cardVerdicts,
    afterSentence,
    parsedJsonOrNull,
    eventPayloadsIn,
    sessionControl,
    childrenOf,
    decisionsFor,
    permissionRequestsIn,
    permissionCount,
    routesIn,
    toolCallsIn,
    fileChangesIn,
    userTurnsIn,
    piecesIn,
    turnsIn,
    readText,
    samePath,
    inside,
    requestSafelyNamesOnlyActionScope,
    fileChangeNamesPath,
    fileChangeNamesOnlyPath,
    assertExactChildActions,
    MatrixStop,
    WAIT_TIMED_OUT,
    onlyTimeoutIsUnreached,
    ensureMatrixPageVisible,
    activeStatus,
    retakes,
    results,
    securityCarriage,
    preserve,
    send,
    closeOwned,
    SECURITY_BLOCK,
    workPrompt,
    matrixController,
    state,
    knownChildren,
    matrixCwd,
    targetRootFor,
  }
}
