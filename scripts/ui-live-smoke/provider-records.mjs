/** What the app's database and the providers' own files say about a conversation. */

import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  copyFileSync,
  existsSync,
  rmSync,
  readdirSync,
  statSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import {
  interruptedTurnQuery,
  codexThreadOf,
  providerRefQuery,
  isRolloutOf,
  howACommandArrived,
  promptsIn,
  claudeSessionOf,
  isClaudeTranscriptOf,
} from '../lib/turn-query.mjs'
import { whileTorn } from '../lib/torn-copy.mjs'
import { EVIDENCE, ATTACH_MODE } from './settings.mjs'

// --- the run ---

/**
 * Query one of our own databases through a private copy, never in place.
 *
 * `sqlite3 -readonly` is not truly read-only: a read-only open cannot drive WAL recovery, so a
 * database whose `-wal` is hot and whose `-shm` is gone is refused outright (the owner decides when
 * it checkpoints, so no sleep is the answer); where it succeeds it creates the `-shm` sidecar.
 *
 * The `-wal` is copied along with the database: without it the copy misses every transaction the
 * app had not checkpointed, and the query would report a clean absence of the thing under test.
 *
 * The app keeps writing while the files are copied one after another, so a copy can be torn; SQLite
 * says so, and {@link whileTorn} reads again from a fresh copy.
 */
function queryDatabase(dbPath, sql, timeoutMs = 10_000) {
  return whileTorn(() => queryCopyOf(dbPath, sql, timeoutMs))
}

function queryCopyOf(dbPath, sql, timeoutMs) {
  const scratch = mkdtempSync(join(tmpdir(), 'brobot2-smoke-db-'))
  try {
    const copy = join(scratch, 'copy.sqlite')
    copyFileSync(dbPath, copy)
    for (const suffix of ['-wal', '-shm']) {
      if (existsSync(`${dbPath}${suffix}`)) copyFileSync(`${dbPath}${suffix}`, `${copy}${suffix}`)
    }
    // No `-readonly` on the copy: recovery must be allowed to happen somewhere we own, not where we
    // promised it would not.
    return execFileSync('sqlite3', ['-json', copy, sql], {
      encoding: 'utf8',
      timeout: timeoutMs,
    }).trim()
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * The two answers {@link inspectInterruptedTurn} gives without reading a turn row. The interrupt step
 * checks this list so a run with no ledger on disk is not reported as a checked claim.
 */
const TURN_ROW_UNREAD = ['no ledger on disk to check', 'sqlite3 unavailable — turn row not checked']

/**
 * Read only this run's isolated SQLite ledger. Scope the interrupted ending and any later events to
 * the requested session; the null legacy argument reads the whole run's ledger. Late arrival is
 * timing-dependent, so require correct attribution if one arrives, not that the race occur.
 * @param {string|null} sessionId
 */
function inspectInterruptedTurn(sessionId = null) {
  const dbPath = join(EVIDENCE, 'user-data', 'brobot2.sqlite')
  if (!existsSync(dbPath)) return TURN_ROW_UNREAD[0]
  const sql = interruptedTurnQuery(sessionId)
  let row
  try {
    row = queryDatabase(dbPath, sql)
  } catch {
    return TURN_ROW_UNREAD[1]
  }
  if (!row) {
    throw new Error(
      `no interrupted turn was recorded for a turn we interrupted${sessionId ? ` in ${sessionId}` : ''}`,
    )
  }
  const [turn] = JSON.parse(row)
  if (turn.closed_at === null) throw new Error('the interrupted turn was left open')
  // Reported, not asserted: whether a late message arrived is the provider's timing, not our code.
  return turn.late > 0
    ? `turn closed "interrupted"; ${turn.late} event(s) attributable to it AFTER close (042's anomaly, now queryable)`
    : 'turn closed "interrupted"; nothing arrived after it this run'
}

/**
 * Where the interrupt step reads what Codex did with the interrupted turn: the rollout of this run's
 * own conversation, in this run's own Codex home. Only the file {@link isRolloutOf} accepts is opened
 * (never `auth.json`), and an attached app's homes are not this run's, so the answer is then `unread`.
 *
 * @param {string} sessionId — the app session the step interrupted.
 * @returns {{ unread: string } | { thread: string, rollout: string }}
 */
function codexRolloutOf(sessionId) {
  const userData = join(EVIDENCE, 'user-data')
  const dbPath = join(userData, 'brobot2.sqlite')
  if (ATTACH_MODE) {
    return {
      unread: 'this run attached to an app it did not launch, whose homes are not its to read',
    }
  }
  if (!existsSync(dbPath)) return { unread: `no ledger at ${dbPath} to find the thread in` }
  let row
  try {
    row = JSON.parse(queryDatabase(dbPath, providerRefQuery(sessionId)) || '[]')[0]
  } catch (error) {
    return {
      unread: `sqlite3 could not read this run's ledger: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  if (!row) throw new Error(`the ledger holds no provider_session row for ${sessionId}`)
  if (row.provider !== 'codex') {
    return {
      unread: `the conversation is ${row.provider}'s, and only a Codex rollout is read for this claim`,
    }
  }
  const thread = codexThreadOf(row.external_ref)
  if (!thread) throw new Error(`${sessionId} carries no Codex thread id: ${row.external_ref}`)
  // Bounded twice: a Codex home is `provider-homes/<scope>/<profile>/codex`, found within four
  // levels, and its rollouts are `sessions/<yyyy>/<mm>/<dd>/…`, within four more. Inside a Codex
  // home only `sessions/` is descended into; anything else is listed no deeper than the four levels
  // that find a home.
  const homes = join(userData, 'provider-homes')
  const codexHomes = []
  const findHomes = (dir, depth) => {
    if (depth > 4) return
    for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (entry.name === 'codex') codexHomes.push(join(dir, entry.name))
      else findHomes(join(dir, entry.name), depth + 1)
    }
  }
  findHomes(homes, 0)
  const found = []
  const findRollouts = (dir, depth) => {
    if (depth > 4 || !existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) findRollouts(join(dir, entry.name), depth + 1)
      else if (entry.isFile() && isRolloutOf(entry.name, thread)) found.push(join(dir, entry.name))
    }
  }
  for (const home of codexHomes) findRollouts(join(home, 'sessions'), 0)
  if (found.length !== 1) {
    throw new Error(
      `thread ${thread} (${sessionId}) has ${found.length} rollout file(s) under ` +
        `${codexHomes.length} Codex home(s) in ${homes}: ${JSON.stringify(found)}`,
    )
  }
  return { thread, rollout: found[0] }
}

/**
 * What the Claude CLI received for a slash command a person typed, read off the transcript the CLI
 * keeps for this run's own conversation, in this run's own Claude home.
 *
 * Lets steps 62 and 70 tell "the provider declined" from "the app never sent a command"
 * ({@link howACommandArrived} decides). A person's command is sent as typed, so a `wrapped` answer
 * means that rule regressed.
 *
 * What it opens: homes are listed to find a `claude` directory, and under its `projects/` the one
 * file opened is the one {@link isClaudeTranscriptOf} accepts for this conversation's session, so
 * a credential file beside it is never read. Only this run's own `user-data`.
 *
 * @returns {Promise<{ wrapped: string } | { note: string }>}
 */
async function howTheCliReceived(cdp, command) {
  const sessionId = await cdp.evaluate(
    `return document.querySelector('[data-cy^=open-session-][data-active=true]')?.dataset.sessionId ?? null`,
  )
  const unread = (why) => ({ note: `what the CLI received for ${command} was not read — ${why}` })
  if (ATTACH_MODE) return unread('this run attached to an app whose homes are not its to read')
  if (!sessionId) return unread('no active conversation on the rail to key the query on')
  const userData = join(EVIDENCE, 'user-data')
  const dbPath = join(userData, 'brobot2.sqlite')
  if (!existsSync(dbPath)) return unread(`no ledger at ${dbPath}`)
  let session
  try {
    const row = JSON.parse(queryDatabase(dbPath, providerRefQuery(sessionId)) || '[]')[0]
    session = row ? claudeSessionOf(row.external_ref) : null
  } catch (error) {
    return unread(
      `sqlite3 could not read the ledger: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!session) return unread(`${sessionId} carries no Claude session id`)
  // Bounded as {@link codexRolloutOf} is: a `claude` home within four levels of
  // `provider-homes/`, its transcript within two under `projects/`.
  const homes = []
  const findHomes = (dir, depth) => {
    if (depth > 4) return
    for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (entry.name === 'claude') homes.push(join(dir, entry.name))
      else findHomes(join(dir, entry.name), depth + 1)
    }
  }
  findHomes(join(userData, 'provider-homes'), 0)
  const found = []
  const findTranscript = (dir, depth) => {
    if (depth > 2 || !existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) findTranscript(join(dir, entry.name), depth + 1)
      else if (entry.isFile() && isClaudeTranscriptOf(entry.name, session)) {
        found.push(join(dir, entry.name))
      }
    }
  }
  for (const home of homes) findTranscript(join(home, 'projects'), 0)
  if (found.length !== 1) return unread(`${found.length} transcript file(s) for session ${session}`)
  if (statSync(found[0]).size > 16 * 1024 * 1024) return unread(`${found[0]} is past 16 MiB`)
  const arrived = howACommandArrived(promptsIn(readFileSync(found[0], 'utf8')), command)
  if (arrived.arrived === 'wrapped') return { wrapped: arrived.text }
  return {
    note:
      arrived.arrived === 'command'
        ? `the CLI received ${command} as a command`
        : `no prompt the CLI recorded ends with ${command}`,
  }
}

/**
 * The Claude transcript of one conversation, whole, or why it was not read.
 *
 * Same bounds as {@link howTheCliReceived}: only this run's own `user-data`; files under a
 * `claude/projects/` folder are compared by name and the one opened is the one
 * {@link isClaudeTranscriptOf} accepts, so a credential file beside it is never read. It is a walk
 * of its own because `smoke-steps-704.test.mjs` pins that helper's body.
 *
 * @returns {{ text: string } | { unread: string }}
 */
function theClaudeTranscriptOf(sessionId) {
  if (ATTACH_MODE) return { unread: 'this run attached to an app whose homes are not its to read' }
  const userData = join(EVIDENCE, 'user-data')
  const ledger = join(userData, 'brobot2.sqlite')
  if (!existsSync(ledger)) return { unread: `no ledger at ${ledger}` }
  const stored = JSON.parse(queryDatabase(ledger, providerRefQuery(sessionId)) || '[]')[0]
  const claudeId = stored ? claudeSessionOf(stored.external_ref) : null
  if (!claudeId) return { unread: `${sessionId} carries no Claude session id` }
  const transcripts = []
  const visit = (dir, depth) => {
    if (depth > 7 || !existsSync(dir)) return
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) continue
      const at = join(dir, item.name)
      if (item.isDirectory()) visit(at, depth + 1)
      else if (
        item.isFile() &&
        at.includes(`${sep}claude${sep}projects${sep}`) &&
        isClaudeTranscriptOf(item.name, claudeId)
      ) {
        transcripts.push(at)
      }
    }
  }
  visit(join(userData, 'provider-homes'), 0)
  if (transcripts.length !== 1) {
    return { unread: `${transcripts.length} transcript file(s) for session ${claudeId}` }
  }
  if (statSync(transcripts[0]).size > 16 * 1024 * 1024) {
    return { unread: `${transcripts[0]} is past 16 MiB` }
  }
  return { text: readFileSync(transcripts[0], 'utf8') }
}

export {
  queryDatabase,
  inspectInterruptedTurn,
  codexRolloutOf,
  TURN_ROW_UNREAD,
  howTheCliReceived,
  theClaudeTranscriptOf,
}
