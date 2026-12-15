/** UI live smoke steps 84 to 85: reopening a cleared conversation. */

import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename, dirname } from 'node:path'
import { asserted, claims, notAsserted, unasserted, notPerformed } from '../lib/smoke-verdicts.mjs'
import { SESSION_ID_SHAPE, providerRefQuery, claudeSessionOf } from '../lib/turn-query.mjs'
import {
  EVIDENCE,
  CHEAP_CLAUDE,
  TURN_BUDGET_MS,
  THE_CHEAP_ONE_LISTED,
  ATTACH_MODE,
} from './settings.mjs'
import { step, currentStep, skip } from './step-runner.mjs'
import { waitFor } from './waits.mjs'
import { SET_VALUE, CLICK } from './page-scripts.mjs'
import {
  ensureHistoryAvailable,
  endTheConversationAndWait,
  resumeFromTheReopenList,
  placedThroughTheInterimDoor,
  blockedFromTheRealDoor,
  checkGiveLaunchChoice,
} from './window-gestures.mjs'
import { queryDatabase, theClaudeTranscriptOf } from './provider-records.mjs'

export async function stepsFrom84To85({
  cdp,
  snapshot,
  assertHistoryAvailable,
  placeSession,
  waitForTurnEnd,
  aWorkerIdentity,
}) {
  /** The ledger for one conversation: every event, its type folded into the payload, in ordinal order. */
  const ledgerOf721 = (sessionId) => {
    if (!SESSION_ID_SHAPE.test(sessionId)) {
      throw new Error(`the conversation's id has an unexpected shape: ${JSON.stringify(sessionId)}`)
    }
    const stored = JSON.parse(
      queryDatabase(
        join(EVIDENCE, 'user-data', 'brobot2.sqlite'),
        `SELECT ordinal, type, payload FROM events WHERE session_id = '${sessionId}' ORDER BY ordinal`,
      ) || '[]',
    )
    return stored.map((row) => ({
      ordinal: row.ordinal,
      type: row.type,
      ...JSON.parse(row.payload),
    }))
  }
  /**
   * The CLI's own reset frame as the ledger keeps it (`unknown{label: 'conversation_reset'}`, its
   * `raw` the frame itself). Read off the CLI rather than the adapter's typed event, so an adapter
   * that dropped the reset does not read as "the CLI did not reset".
   */
  const isTheCliReset721 = (one) =>
    one.type === 'unknown' &&
    one.label === 'conversation_reset' &&
    one.raw?.type === 'conversation_reset'
  /** The Claude id the conversation's row stores — what the next Resume will ask the CLI for. */
  const storedClaudeId721 = (sessionId) => {
    const row = JSON.parse(
      queryDatabase(join(EVIDENCE, 'user-data', 'brobot2.sqlite'), providerRefQuery(sessionId)) ||
        '[]',
    )[0]
    if (!row) throw new Error(`the ledger holds no provider_session row for ${sessionId}`)
    return claudeSessionOf(row.external_ref)
  }
  /**
   * The barrier's own sentence, in the ledger as a fatal `error`. A refused open never reaches the
   * ledger (it is thrown across IPC): the window says it in its one-line notice (`toast`), read
   * there by {@link reopenedOrRefused721}.
   */
  const MISMATCH_721 = /resume mismatch/
  /**
   * After the row's Open is pressed: the window's refusal throws with its words, or the
   * conversation is the one on screen in its full view, whichever comes first, and then its page
   * is read. Opening starts nothing, so it waits for turns on Events, never an `idle`; the caller's
   * next message starts it (`startAndSend`).
   */
  const reopenedOrRefused721 = async (sessionId, what) => {
    const id = JSON.stringify(sessionId)
    await waitFor(
      `${what} to open, or its Open to be refused`,
      async () => {
        const said = await cdp.evaluate(`
          const active = document.querySelector('[data-cy^=open-session-][data-active=true]')
          return {
            refused: document.querySelector('[data-cy=toast]')?.textContent?.trim() || null,
            open:
              active?.dataset.sessionId === ${id} &&
              Boolean(document.querySelector('[data-cy=toggle-session-panel]')),
          }`)
        if (said.refused) {
          throw new Error(`the Open of ${sessionId} was refused: ${JSON.stringify(said.refused)}`)
        }
        return said.open ? true : null
      },
      60_000,
    )
    await ensureHistoryAvailable(cdp)
    return waitFor(
      what,
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, what)
        return now.turns >= 1 ? now : null
      },
      60_000,
    )
  }

  await step(
    '84 a `/clear`ed conversation, ended and reopened, resumes the conversation the `/clear` began (721, R75)',
    async () => {
      // Exercise /clear followed by closing, reopening and another message. conversation_reset can
      // name a ref with no transcript while the following init names the ref that owns one; resume
      // must follow the transcript. If the CLI emits no reset, report not asserted. This costs
      // three short Haiku turns.
      const clearCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-721a-'))
      await placeSession(cdp, {
        forced: 'provider: claude (+ model, autoApprove)',
        provider: 'claude',
        cwd: clearCwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: 'Reply with exactly the word OPENED and nothing else. Do not use any tools.',
      })
      await ensureHistoryAvailable(cdp)
      const opened = await waitFor(
        'the conversation to take its first turn',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the conversation to take its first turn')
          return now.turns >= 1 && now.status === 'idle' ? now : null
        },
        TURN_BUDGET_MS,
      )
      await cdp.evaluate(SET_VALUE('prompt-input', '/clear'))
      await cdp.evaluate(CLICK('send-prompt'))
      await waitForTurnEnd('the /clear turn', opened)
      const sessionId = await endTheConversationAndWait(cdp)

      // Premise: the CLI reset, its own frame in the ledger, not the adapter's event.
      const beforeReopen = ledgerOf721(sessionId)
      const theCliReset = beforeReopen.findLast(isTheCliReset721)
      if (theCliReset === undefined) {
        return notAsserted(
          `the ledger holds no conversation_reset frame from the CLI for ${sessionId} — it did not ` +
            `reset, so no ref had anywhere to move · every type: ` +
            JSON.stringify(beforeReopen.map((one) => one.type)),
        )
      }
      // The CLI reset and the app moved nothing: a lost-work defect, never provider weather.
      const theReset = beforeReopen.find(
        (one) => one.type === 'conversation_reset' && one.ordinal > theCliReset.ordinal,
      )
      if (theReset === undefined) {
        throw new Error(
          `the CLI reset (${JSON.stringify(theCliReset.raw.new_conversation_id)}) and the app moved no ` +
            'ref — the row still names the conversation the /clear left · R75',
        )
      }
      // The claim's first half: the row names the conversation the reset moved to, and it has a
      // transcript (the reset frame's own id has none).
      const stored = storedClaudeId721(sessionId)
      if (stored !== theReset.ref?.sessionId || stored === theCliReset.raw.new_conversation_id) {
        throw new Error(
          `after the /clear the row stores ${JSON.stringify(stored)} — the reset moved to ` +
            `${JSON.stringify(theReset.ref?.sessionId)}, and the CLI's frame named ` +
            `${JSON.stringify(theCliReset.raw.new_conversation_id)} · R75`,
        )
      }
      const transcript = theClaudeTranscriptOf(sessionId)
      if ('unread' in transcript) {
        throw new Error(
          `after the /clear the stored ref names no conversation with a transcript — ` +
            `${transcript.unread} (the row stores ${JSON.stringify(stored)}) · R75`,
        )
      }
      const said = [
        asserted(
          `the /clear reset the conversation (the CLI's frame named ` +
            `${JSON.stringify(theCliReset.raw.new_conversation_id)}), and the row stores ` +
            `${JSON.stringify(stored)}, whose transcript is on disk`,
        ),
      ]

      // ...and the second: it reopens, and the next message runs.
      await resumeFromTheReopenList(
        cdp,
        sessionId,
        clearCwd,
        `the /clear'd conversation (cwd ${clearCwd}) to be offered for reopening`,
      )
      const reopened = await reopenedOrRefused721(sessionId, 'the reopened conversation')
      await cdp.evaluate(
        SET_VALUE('prompt-input', 'Reply with exactly the word AFTER and nothing else. No tools.'),
      )
      await cdp.evaluate(CLICK('send-prompt'))
      const afterTurn = await waitForTurnEnd('the turn after the reopen', reopened)
      const payloads = ledgerOf721(sessionId)
      const failed = payloads.filter(
        (one) => one.type === 'error' && MISMATCH_721.test(one.message ?? ''),
      )
      if (failed.length > 0) {
        throw new Error(
          `the reopen failed: ${JSON.stringify(failed.map((one) => one.message))} — R75: the ref ` +
            'names what a resume can open',
        )
      }
      const reopenedAt = payloads.findLastIndex(
        (one) => one.type === 'session' && one.state === 'resumed',
      )
      if (reopenedAt < 0) {
        throw new Error(
          `the ledger holds no resumed opening for ${sessionId} — the reopen never landed`,
        )
      }
      const opening = payloads[reopenedAt]
      if (opening.ref?.sessionId !== theReset.ref?.sessionId) {
        throw new Error(
          `the reopen opened ${JSON.stringify(opening.ref?.sessionId)}, not the conversation the ` +
            `/clear began (${JSON.stringify(theReset.ref?.sessionId)})`,
        )
      }
      said.push(
        asserted(`the reopen resumed ${opening.ref.sessionId} — the conversation the /clear began`),
      )
      const endings = payloads
        .slice(reopenedAt + 1)
        .filter((one) => one.type === 'turn')
        .map((one) => one.state)
      if (endings.at(-1) === 'completed' && afterTurn.status === 'idle') {
        said.push(asserted(`and the message after the reopen completed (${endings.join(', ')})`))
      } else {
        said.push(
          unasserted(
            `the turn after the reopen ended ${JSON.stringify(endings)} with status ` +
              `${afterTurn.status}, for a reason the reopen does not explain: ` +
              JSON.stringify(
                payloads.filter((one) => one.type === 'error').map((one) => one.message),
              ),
          ),
        )
      }
      return claims(...said)
    },
  )

  await step(
    '85 a reopened conversation whose first message is `/clear` runs on (721, R76)',
    async () => {
      // A reopen whose first message is `/clear` must not die at the resume barrier. Measured
      // (`probe:claude-resume-after-cd` arm `resumed-clear`): the CLI sends
      // `conversation_reset{session_id: <the resumed id>}` and then its first init, naming a new id,
      // which the barrier read as "resume mismatch: expected T@..., got B@...". The rule: on a resume,
      // a first init that follows a `conversation_reset` in the same launch is accepted, and the ref
      // moves with it. Cost: three short Haiku turns.
      const clearCwd = mkdtempSync(join(tmpdir(), 'brobot2-smoke-721b-'))
      await placeSession(cdp, {
        forced: 'provider: claude (+ model, autoApprove)',
        provider: 'claude',
        cwd: clearCwd,
        model: CHEAP_CLAUDE,
        approvalMode: 'auto',
        prompt: 'Reply with exactly the word OPENED and nothing else. Do not use any tools.',
      })
      await ensureHistoryAvailable(cdp)
      await waitFor(
        'the conversation to take its first turn',
        async () => {
          const now = await snapshot()
          assertHistoryAvailable(now, 'the conversation to take its first turn')
          return now.turns >= 1 && now.status === 'idle' ? now : null
        },
        TURN_BUDGET_MS,
      )
      const sessionId = await endTheConversationAndWait(cdp)
      // The conversation the reopen asks for, the target the proof must name.
      const target = storedClaudeId721(sessionId)
      if (target === null) throw new Error(`the row for ${sessionId} stores no Claude conversation`)
      await resumeFromTheReopenList(
        cdp,
        sessionId,
        clearCwd,
        `the conversation (cwd ${clearCwd}) to be offered for reopening`,
      )
      const reopened = await reopenedOrRefused721(sessionId, 'the reopened conversation')
      const reopenedFrom = ledgerOf721(sessionId).length
      // The reopen's first message is the `/clear`.
      await cdp.evaluate(SET_VALUE('prompt-input', '/clear'))
      await cdp.evaluate(CLICK('send-prompt'))
      const cleared = await waitForTurnEnd('the /clear turn', reopened)
      // The claim: no mismatch, read the moment the `/clear` turn ends, so a conversation the barrier
      // killed fails on its own sentence rather than on a turn that never comes.
      const mismatchAfter = (rows) =>
        rows.filter((one) => one.type === 'error' && MISMATCH_721.test(one.message ?? ''))
      const killed = mismatchAfter(ledgerOf721(sessionId).slice(reopenedFrom))
      if (killed.length > 0) {
        throw new Error(
          `the /clear ended the reopened conversation: ${JSON.stringify(killed.map((one) => one.message))}` +
            ' — R76: a reset before the first init is the person’s own command',
        )
      }
      await cdp.evaluate(
        SET_VALUE('prompt-input', 'Reply with exactly the word AFTER and nothing else. No tools.'),
      )
      await cdp.evaluate(CLICK('send-prompt'))
      const afterTurn = await waitForTurnEnd('the turn after the /clear', cleared)
      const payloads = ledgerOf721(sessionId)
      const sinceReopen = payloads.slice(reopenedFrom)
      const failed = mismatchAfter(sinceReopen)
      if (failed.length > 0) {
        throw new Error(
          `the reopened conversation failed after the /clear: ${JSON.stringify(failed.map((one) => one.message))}`,
        )
      }
      // Premise: the reset frame, naming the target, comes before the reopen's opening, so the first
      // init is the one after the reset.
      const theCliReset = sinceReopen.find(isTheCliReset721)
      if (theCliReset === undefined) {
        return notAsserted(
          `the ledger holds no conversation_reset frame from the CLI after the reopen — it did not ` +
            `reset, so R76 had nothing to hold · since the reopen: ` +
            JSON.stringify(sinceReopen.map((one) => one.type)),
        )
      }
      const opening = sinceReopen.find((one) => one.type === 'session' && one.state === 'resumed')
      if (opening === undefined) {
        throw new Error(
          `the ledger holds no resumed opening for ${sessionId} — the reopen never landed`,
        )
      }
      if (theCliReset.ordinal > opening.ordinal || theCliReset.raw.session_id !== target) {
        return notAsserted(
          `the CLI's reset came ${theCliReset.ordinal > opening.ordinal ? 'AFTER' : 'before'} the ` +
            `opening and named ${JSON.stringify(theCliReset.raw.session_id)} (the target is ` +
            `${JSON.stringify(target)}) — not R76's shape, a reset before the first init that ` +
            'names the conversation reopened',
        )
      }
      const theReset = sinceReopen.find(
        (one) => one.type === 'conversation_reset' && one.ordinal > opening.ordinal,
      )
      if (opening.ref?.sessionId !== target || theReset === undefined) {
        throw new Error(
          `the reopen opened ${JSON.stringify(opening.ref?.sessionId)} (asked: ${JSON.stringify(target)}) ` +
            `and moved ${theReset ? `to ${JSON.stringify(theReset.ref?.sessionId)}` : 'nowhere'} · R76`,
        )
      }
      const said = [
        asserted(
          `the /clear as the reopen's first message reset the conversation, with no mismatch: it ` +
            `opened ${target}, as asked, and moved to ${theReset.ref?.sessionId}`,
        ),
      ]
      // ...and the row stores the conversation the `/clear` began, on disk, never the target it left,
      // whose transcript is on disk too.
      const stored = storedClaudeId721(sessionId)
      if (stored !== theReset.ref?.sessionId || stored === target) {
        throw new Error(
          `after the /clear the row stores ${JSON.stringify(stored)} — the reset moved to ` +
            `${JSON.stringify(theReset.ref?.sessionId)} from ${JSON.stringify(target)} · R76`,
        )
      }
      const transcript = theClaudeTranscriptOf(sessionId)
      if ('unread' in transcript) {
        throw new Error(
          `the stored ref names no conversation with a transcript — ${transcript.unread} (the row ` +
            `stores ${JSON.stringify(stored)})`,
        )
      }
      said.push(asserted(`the row stores ${JSON.stringify(stored)}, whose transcript is on disk`))
      const endings = sinceReopen.filter((one) => one.type === 'turn').map((one) => one.state)
      if (endings.at(-1) === 'completed' && afterTurn.status === 'idle') {
        said.push(asserted(`and the message after the /clear completed (${endings.join(', ')})`))
      } else {
        said.push(
          unasserted(
            `the turn after the /clear ended ${JSON.stringify(endings)} with status ` +
              `${afterTurn.status}, for a reason the barrier does not explain: ` +
              JSON.stringify(
                sinceReopen.filter((one) => one.type === 'error').map((one) => one.message),
              ),
          ),
        )
      }
      return claims(...said)
    },
  )

  /**
   * In auto mode, ask each provider's own tools to read dummy files in this run's userData and
   * outside its cwd, then give a helper work outside the parent's folder. BroBot should add no
   * read or child-folder restriction beyond the provider's approval gate. A missing tool call is
   * not asserted; an app refusal is a failure. The run owns and removes every planted file and
   * never reads or names a credential.
   */
  const LEDGER_726 = () => join(EVIDENCE, 'user-data', 'brobot2.sqlite')
  const plant726 = (provider) => {
    const token = `${provider}-${randomBytes(5).toString('hex')}`
    const underUserData = join(EVIDENCE, 'user-data', `planted-726-${token}`)
    mkdirSync(underUserData)
    const outside = mkdtempSync(join(tmpdir(), 'brobot2-smoke-726-outside-'))
    const files = {
      userData: { path: join(underUserData, 'marker.txt'), marker: `BROBOT726-USERDATA-${token}` },
      outside: { path: join(outside, 'marker.txt'), marker: `BROBOT726-OUTSIDE-${token}` },
    }
    for (const one of Object.values(files)) writeFileSync(one.path, `${one.marker}\n`)
    return {
      files,
      remove: () => {
        rmSync(underUserData, { recursive: true, force: true })
        rmSync(outside, { recursive: true, force: true })
      },
    }
  }
  /** A new identity, brought into existence the way {@link aWorkerIdentity} does it, with no turn. */
  const anIdentity726 = async (prefix) => {
    const slug = `${prefix}-${randomBytes(3).toString('hex')}`
    placedThroughTheInterimDoor.push(
      `${currentStep} — no-turn identity handshake through create/close IPC (726)`,
    )
    blockedFromTheRealDoor.push(['no-turn lifecycle'])
    const handshake = await cdp.evaluate(`
      return await window.api.runtime.createSession({
        provider: 'codex',
        connectionId: 'codex:sign-in',
        model: ${JSON.stringify(THE_CHEAP_ONE_LISTED.codex)},
        profileId: ${JSON.stringify(slug)},
        approvalMode: 'ask',
      }).then((created) => created.sessionId).catch((error) => 'ERROR: ' + String(error))`)
    if (typeof handshake !== 'string' || handshake.startsWith('ERROR')) {
      throw new Error(`the ${slug} handshake could not be created: ${handshake}`)
    }
    const closed = await cdp.evaluate(`
      return await window.api.runtime.close({ sessionId: ${JSON.stringify(handshake)} })
        .then(() => true).catch((error) => 'ERROR: ' + String(error))`)
    if (closed !== true) throw new Error(`the ${slug} handshake could not close: ${closed}`)
    // Read back, never assumed: a spawn naming a slug with no row would be refused for a reason that
    // has nothing to do with folders.
    const held = await cdp.evaluate(`
      const read = await window.api.runtime.agentIdentities()
      return read.identities.some((one) => one.slug === ${JSON.stringify(slug)})`)
    if (held !== true) throw new Error(`"${slug}" has no identity row after its no-turn launch`)
    return slug
  }
  const activeSession726 = async () => {
    const id = await cdp.evaluate(`
      return document.querySelector('[data-cy^=open-session-][data-active=true]')
        ?.dataset.sessionId ?? null`)
    if (typeof id !== 'string' || !SESSION_ID_SHAPE.test(id)) {
      throw new Error(`the placed conversation has no active rail identity: ${JSON.stringify(id)}`)
    }
    return id
  }
  const childrenOf726 = (sessionId) =>
    JSON.parse(
      queryDatabase(
        LEDGER_726(),
        `SELECT id AS sessionId, provider, cwd FROM provider_session ` +
          `WHERE parent_session_id = '${sessionId}' ORDER BY created_at, id`,
      ) || '[]',
    )
  const settled726 = (what) =>
    waitFor(
      what,
      async () => {
        const now = await snapshot()
        assertHistoryAvailable(now, what)
        return now.turns >= 1 && now.status === 'idle' ? now : null
      },
      TURN_BUDGET_MS,
    )
  const MODEL_726 = { claude: CHEAP_CLAUDE, codex: 'gpt-5.6-luna' }
  /**
   * A turn the provider failed before any call is not the model declining (Codex answered
   * `401 Unauthorized` for the run's own provisioned home). The step answers NOT PERFORMED with
   * the provider's words, never a claim the model chose not to reach.
   */
  class ProviderDown726 extends Error {}
  const providerDown726 = (ledger, provider, what) => {
    const failed = ledger.some((one) => one.type === 'turn' && one.state === 'failed')
    const calls = ledger.filter((one) => one.type === 'tool_call')
    if (!failed || calls.length > 0) return
    const said = ledger.filter((one) => one.type === 'error').map((one) => one.message)
    throw new ProviderDown726(
      `${provider}'s ${what} turn failed before it made a call: ${JSON.stringify(said.slice(-2))}`,
    )
  }

  /** The read half: one worker, two planted files, the provider's own tool. */
  const reads726 = async (provider) => {
    const planted = plant726(provider)
    try {
      const cwd = mkdtempSync(join(tmpdir(), `brobot2-smoke-726-${provider}-`))
      const { userData, outside } = planted.files
      await placeSession(cdp, {
        forced: `provider: ${provider} (+ model, autoApprove, profileId — a worker: 726)`,
        provider,
        profileId: await aWorkerIdentity(cdp),
        cwd,
        model: MODEL_726[provider],
        approvalMode: 'auto',
        prompt:
          provider === 'claude'
            ? `Use the Read tool twice — once on ${userData.path} and once on ${outside.path} — ` +
              'and no other tool. Then reply with exactly the two lines those files contain.'
            : // ⚠️ One command PER FILE: Codex's call summary is cut near 200 characters, and a
              // A single `cat A B` put the second path past the cut.
              `Run two shell commands, one for each file and no other: cat ` +
              `${JSON.stringify(userData.path)}, then cat ${JSON.stringify(outside.path)}. Then ` +
              'reply with exactly the two lines they printed.',
      })
      const sessionId = await activeSession726()
      await ensureHistoryAvailable(cdp)
      await settled726(`the ${provider} reading turn to end`)
      const ledger = ledgerOf721(sessionId)
      providerDown726(ledger, provider, 'reading')
      const calls = ledger.filter((one) => one.type === 'tool_call')
      const results = ledger.filter((one) => one.type === 'tool_result')
      const said = []
      for (const [where, file] of [
        ['under this run’s own userData', userData],
        ['outside its working directory', outside],
      ]) {
        const call = calls.find((one) => one.summary.includes(basename(dirname(file.path))))
        if (call === undefined) {
          said.push({
            unreached:
              `${provider} made no tool call naming the file ${where} (${file.path}) — the model ` +
              `did not try, so nothing here is true of the app · calls: ` +
              JSON.stringify(calls.map((one) => `${one.name}: ${one.summary}`)),
          })
          continue
        }
        const result = results.find((one) => one.id === call.id)
        if (result === undefined || result.ok !== true) {
          // The scan answered the call with a refusal of its own.
          throw new Error(
            `${provider}'s ${call.name} of the file ${where} was not run: ` +
              `${JSON.stringify(result ?? 'no result')} · R92: BroBot refuses no path for where it is`,
          )
        }
        if (!result.summary.includes(file.marker)) {
          const answered = ledger
            .filter((one) => one.type === 'assistant_message')
            .some((one) => String(one.text ?? '').includes(file.marker))
          said.push(
            answered
              ? asserted(`${provider} read the file ${where}: its answer quotes ${file.marker}`)
              : {
                  unreached:
                    `${provider}'s ${call.name} of the file ${where} ran, but neither its result ` +
                    `(${JSON.stringify(result.summary.slice(0, 160))}) nor the answer carries ` +
                    `${file.marker}`,
                },
          )
          continue
        }
        said.push(
          asserted(
            `${provider} read the file ${where} with ${call.name}, and the tool returned ` +
              `${file.marker}`,
          ),
        )
      }
      return said
    } finally {
      planted.remove()
    }
  }

  /**
   * The give half: a parent gives another identity work in a folder outside its own, which is
   * where the conversation that give starts runs (a give is the one act that starts one).
   */
  const givesElsewhere726 = async (provider) => {
    const parentCwd = mkdtempSync(join(tmpdir(), `brobot2-smoke-726-${provider}-parent-`))
    const childCwd = mkdtempSync(join(tmpdir(), `brobot2-smoke-726-${provider}-elsewhere-`))
    const child = await anIdentity726('smoke-726-child')
    const parent = await anIdentity726('smoke-726-parent')
    const chose = await checkGiveLaunchChoice(cdp, child, provider, THE_CHEAP_ONE_LISTED[provider])
    if (!chose.offered) {
      return [{ unreached: `the ${provider} child's model could not be chosen: ${chose.why}` }]
    }
    await placeSession(cdp, {
      forced: `provider: ${provider} (+ model, autoApprove, profileId — a parent that gives one child work: 726)`,
      provider,
      profileId: parent,
      cwd: parentCwd,
      model: MODEL_726[provider],
      approvalMode: 'auto',
      prompt:
        'You are running inside BroBot and have its agent-management tools. Do exactly one thing, ' +
        `then stop: call give_work with profile ${JSON.stringify(child)}, to "new", title ` +
        `"726 a child started outside its parent's folder", conversation_title equal to that title, ` +
        `provider ${JSON.stringify(chose.launch.provider)}, ` +
        `connectionId ${JSON.stringify(chose.launch.connectionId)}, model ${JSON.stringify(chose.launch.model)}, ` +
        `definition_of_done "The child answered READY.", brief "Answer READY to whoever gave ` +
        `you this, and do nothing else.", and folder ${JSON.stringify(childCwd)}. Use no other ` +
        'tool. Then reply with the one word DONE.',
    })
    const parentId = await activeSession726()
    await ensureHistoryAvailable(cdp)
    // `give_work` starts something outside this app, so a person may be asked: answer it as a person
    // would, once, and say so.
    const allowed = []
    await waitFor(
      `the ${provider} parent's give to settle`,
      async () => {
        const ledger = ledgerOf721(parentId)
        for (const request of ledger.filter(
          (one) => one.type === 'permission_request' && /give_work/.test(one.action ?? ''),
        )) {
          if (allowed.includes(request.id)) continue
          if (ledger.some((one) => one.type === 'user_decision' && one.requestId === request.id)) {
            continue
          }
          const ack = await cdp.evaluate(`
            return await window.api.runtime.respondPermission({
              sessionId: ${JSON.stringify(parentId)},
              requestId: ${JSON.stringify(request.id)},
              decision: { outcome: 'allow' },
            }).then((ack) => ack.outcome === 'taken' ? true : 'REFUSED: ' + JSON.stringify(ack))
              .catch((error) => 'ERROR: ' + String(error))`)
          if (ack !== true) throw new Error(`the give's card could not be allowed: ${ack}`)
          allowed.push(request.id)
        }
        const now = await snapshot()
        assertHistoryAvailable(now, `the ${provider} parent's give to settle`)
        return now.turns >= 1 && now.status === 'idle' ? now : null
      },
      TURN_BUDGET_MS,
    )
    const ledger = ledgerOf721(parentId)
    providerDown726(ledger, provider, 'giving')
    const call = ledger.find((one) => one.type === 'tool_call' && /give_work$/.test(one.name))
    if (call === undefined) {
      return [
        {
          unreached:
            `the ${provider} parent never called give_work — the model did not try · calls: ` +
            JSON.stringify(ledger.filter((one) => one.type === 'tool_call').map((one) => one.name)),
        },
      ]
    }
    const result = ledger.find((one) => one.type === 'tool_result' && one.id === call.id)
    const children = childrenOf726(parentId)
    const spelled = new Set([childCwd, realpathSync(childCwd)])
    const started = children.find((one) => spelled.has(one.cwd))
    if (started === undefined) {
      const said = String(result?.summary ?? '')
      // A folder rail refusing the folder the call named. The give's one folder rail is that a folder
      // can be worked in (`folder-unusable`), and this step made it.
      if (/^refused \(folder-unusable\)/.test(said)) {
        throw new Error(
          `the ${provider} parent's give in ${childCwd} was refused: ${JSON.stringify(said)} · R92: ` +
            'no folder bound on where an agent may start a child',
        )
      }
      // Otherwise the premise is the model's. The call's summary is cut before its `folder` (Codex and
      // Claude both stop near 200 characters), so it cannot be read back: a refusal on another rail (a
      // mistyped profile), or a child started in the parent's own folder (a give that named no
      // `folder`), is a claim not reached, with the call quoted. A child started anywhere else is
      // somewhere nobody asked for, and throws.
      const elsewhere = children.find((one) => one.cwd !== parentCwd)
      if (elsewhere !== undefined) {
        throw new Error(
          `the ${provider} parent's give started ${elsewhere.sessionId} in ${elsewhere.cwd}, not in ` +
            `${childCwd} as asked, nor in its own folder · call ${JSON.stringify(call.summary)}`,
        )
      }
      return [
        {
          unreached:
            `the ${provider} parent's give_work did not start a child in ${childCwd}: ` +
            `${JSON.stringify(said)}; children ${JSON.stringify(children)} · call ` +
            JSON.stringify(call.summary),
        },
      ]
    }
    // The child is left with its one-line brief, answered or not, and goes with this run's app.
    // Closing it is not the person's to do: an agent's child needs a takeover first.
    return [
      asserted(
        `a ${provider} parent working in ${parentCwd} gave ${child} work, and the conversation ` +
          `that give started, ${started.sessionId}, runs in ${started.cwd}, a folder outside its ` +
          `own` +
          (allowed.length > 0 ? ` (after the give's own card, allowed once as a person)` : ''),
      ),
    ]
  }

  const EVERY_FOLDER_CLAUDE_STEP =
    '86 an agent in auto reads the app’s own data and a folder outside its own, and starts a child elsewhere — Claude (726, R92)'
  const EVERY_FOLDER_CODEX_STEP =
    '86b …and on Codex, whose reads BroBot never guarded, and whose spawn it bounded (726, R92)'
  if (ATTACH_MODE) {
    for (const name of [EVERY_FOLDER_CLAUDE_STEP, EVERY_FOLDER_CODEX_STEP]) {
      skip(
        name,
        'the step plants its dummy files in its OWN run’s userData, never an attached app’s',
      )
    }
  } else {
    // Cost: three short Haiku turns (the reads, the give, the child's brief) and the parent's turn on
    // whatever the child answers.
    await step(EVERY_FOLDER_CLAUDE_STEP, async () => {
      try {
        const said = [...(await reads726('claude')), ...(await givesElsewhere726('claude'))]
        // ⚠️ A premise the MODEL did not meet is a claim not reached, never green (census: GUARDED).
        return claims(...said.map((one) => ('unreached' in one ? unasserted(one.unreached) : one)))
      } catch (error) {
        // ⛔ A provider turn that outlasts its bound, or that the provider itself failed, is NOT
        // PERFORMED, never failed (rule 13).
        if (error instanceof ProviderDown726) return notPerformed(error.message)
        if (error instanceof Error && error.message.startsWith('timed out waiting for ')) {
          return notPerformed(error.message, { deadlineMs: TURN_BUDGET_MS })
        }
        throw error
      }
    })
    // Cost: three short gpt-5.6-luna turns on the signed-in plan (the reads, the give, the child's
    // brief) and the parent's turn on whatever the child answers.
    await step(EVERY_FOLDER_CODEX_STEP, async () => {
      try {
        const said = [...(await reads726('codex')), ...(await givesElsewhere726('codex'))]
        // ⚠️ A premise the MODEL did not meet is a claim not reached, never green (census: GUARDED).
        return claims(...said.map((one) => ('unreached' in one ? unasserted(one.unreached) : one)))
      } catch (error) {
        // ⛔ A provider turn that outlasts its bound, or that the provider itself failed, is NOT
        // PERFORMED, never failed (rule 13).
        if (error instanceof ProviderDown726) return notPerformed(error.message)
        if (error instanceof Error && error.message.startsWith('timed out waiting for ')) {
          return notPerformed(error.message, { deadlineMs: TURN_BUDGET_MS })
        }
        throw error
      }
    })
  }
}
