/**
 * The recovery entry check's pure parts: the bridge the contract declares, the history a copy
 * must read back, the start lines main prints, and the data folders and ports a launch refuses.
 * The run itself is scripts/recovery-real-entry-check.mjs. Pure parts, tested in
 * scripts/test/recovery-real-entry-check.test.mjs.
 */
import { homedir, tmpdir } from 'node:os'
import { posix, win32 } from 'node:path'
import { FORBIDDEN_DEFAULT_PORT, FORBIDDEN_PERSON_PORT } from './smoke-target.mjs'

/**
 * The switch this check passes so a hidden launch keeps its recovery window open, out of sight.
 * Main says so in {@link KEEP_WINDOW_LINE}.
 */
export const KEEP_RECOVERY_WINDOW_ARG = '--brobot-test-keep-recovery-window'

/** What main prints when it honours {@link KEEP_RECOVERY_WINDOW_ARG}. */
export const KEEP_WINDOW_LINE = `BroCrew keeps its recovery window on a hidden launch: ${KEEP_RECOVERY_WINDOW_ARG}`

/** The start lines main prints, pinned here rather than read from the build under test. */
export const START_LINES = {
  fail: 'BroCrew did not start.',
  openedForRecovery: 'BroCrew opened only its recovery window: its data is not opened for work.',
  openedNormally: 'BroCrew opened its data normally.',
  ready: 'BroCrew is ready: its data is open and checked.',
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** macOS `sun_path`: the one-host gate socket inside the data folder must fit it. */
const SUN_PATH_MAX = 104
const GATE_SOCKET = 'one-host.sock'

/**
 * The rows `everyRowKind` adds after each answer, a millisecond apart from two seconds after the
 * question, as `type` and `text` (null where the event has none).
 */
const ROWS_AFTER_THE_ANSWER = [
  ['image', null],
  ['sub_agent', null],
  ['sub_agent', null],
  ['tool_call', null],
  ['workflow_run', null],
  ['message_queued', 'one more thing'],
]

/** The body of `export interface <name> { … }` in a TypeScript source, or null. */
function interfaceBody(source, name) {
  const match = new RegExp(`export interface ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(source)
  return match === null ? null : match[1]
}

/** Member names declared at the top level of an interface body, comments left out. */
function membersOf(body) {
  const code = body
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
  return code.flatMap((line) => {
    const match = /^ {2}(?:readonly\s+)?(\w+)\s*(\(|:)\s*(\w+)?/.exec(line)
    return match === null ? [] : [{ name: match[1], method: match[2] === '(', type: match[3] }]
  })
}

/**
 * The bridge the contract declares: `RecoveryBridge`'s methods, and for each member typed as
 * another interface of the same file, that interface's methods.
 */
export function contractBridge(source) {
  const body = interfaceBody(source, 'RecoveryBridge')
  if (body === null) throw new Error('the shared contract declares no RecoveryBridge')
  const methods = []
  const nested = {}
  for (const member of membersOf(body)) {
    if (member.method) {
      methods.push(member.name)
      continue
    }
    const inner = interfaceBody(source, member.type ?? '')
    if (inner === null) throw new Error(`RecoveryBridge.${member.name} is not an interface here`)
    nested[member.name] = membersOf(inner)
      .filter((one) => one.method)
      .map((one) => one.name)
      .sort()
  }
  return { methods: methods.sort(), nested }
}

/**
 * What is wrong with the bridge the page was given, against the contract. `shape` maps each key
 * to `'function'`, another shape, or a `typeof` word.
 */
export function bridgeProblems(shape, contract) {
  if (shape === null || typeof shape !== 'object') return ['window.recovery is not on the page']
  const problems = []
  const wanted = [...contract.methods, ...Object.keys(contract.nested)]
  for (const key of Object.keys(shape)) {
    if (!wanted.includes(key)) problems.push(`window.recovery.${key} is not in the contract`)
  }
  for (const name of contract.methods) {
    if (!(name in shape)) problems.push(`window.recovery.${name} is missing`)
    else if (shape[name] !== 'function')
      problems.push(`window.recovery.${name} is ${JSON.stringify(shape[name])}, not a function`)
  }
  for (const [name, methods] of Object.entries(contract.nested)) {
    const inner = shape[name]
    if (inner === null || typeof inner !== 'object') {
      problems.push(`window.recovery.${name} is ${JSON.stringify(inner)}, not an object`)
      continue
    }
    for (const key of Object.keys(inner)) {
      if (!methods.includes(key))
        problems.push(`window.recovery.${name}.${key} is not in the contract`)
    }
    for (const method of methods) {
      if (inner[method] !== 'function')
        problems.push(`window.recovery.${name}.${method} is ${JSON.stringify(inner[method])}`)
    }
  }
  return problems
}

/** Icon references that point at no symbol of the page; an external reference counts as one. */
export function danglingIcons(refs, symbolIds) {
  const ids = new Set(symbolIds)
  return [...new Set(refs)].filter((href) => !href.startsWith('#') || !ids.has(href.slice(1)))
}

/**
 * The history the restored copy holds, as the fixture lays it down: one conversation per
 * checkpoint up to the copy, each a question an hour before its checkpoint and an answer a second
 * later, read back newest activity first; with `everyRowKind`, then the rows whose controls the
 * window must not draw. The checkpoints are a day apart, the newest a day before `now`.
 */
export function expectedHistory({ now, checkpoints, copy, everyRowKind = false }) {
  const rows = []
  for (let index = 0; index <= copy; index += 1) {
    const createdAt = now - (checkpoints - index) * DAY_MS
    const asked = createdAt - HOUR_MS
    const n = index + 1
    rows.push({
      id: `conversation-${String(n)}`,
      events: [
        { type: 'user_turn', text: `Asked before copy ${String(n)}.`, at: asked },
        {
          type: 'assistant_message',
          text: `Answered before copy ${String(n)}.`,
          at: asked + 1_000,
        },
        ...(everyRowKind
          ? ROWS_AFTER_THE_ANSWER.map(([type, text], index) => ({
              type,
              text,
              at: asked + 2_000 + index,
            }))
          : []),
      ],
    })
  }
  return rows.reverse()
}

/** Each difference between the history read and the one expected: ids, order, words and times. */
export function historyProblems(observed, expected) {
  if (!Array.isArray(observed)) return [`the history read is ${JSON.stringify(observed)}`]
  const problems = []
  const ids = observed.map((row) => row.id)
  const wantedIds = expected.map((row) => row.id)
  if (JSON.stringify(ids) !== JSON.stringify(wantedIds)) {
    problems.push(`conversations ${JSON.stringify(ids)}, expected ${JSON.stringify(wantedIds)}`)
  }
  for (const want of expected) {
    const got = observed.find((row) => row.id === want.id)
    if (got === undefined) continue
    const events = (got.events ?? []).map(({ type, text, at }) => ({ type, text, at }))
    if (JSON.stringify(events) !== JSON.stringify(want.events)) {
      problems.push(
        `${want.id} reads ${JSON.stringify(events)}, expected ${JSON.stringify(want.events)}`,
      )
    }
  }
  return problems
}

/** What a launch said about its start, read from its output. */
export function readStartLines(output) {
  const lines = output.split(/\r?\n/)
  const at = lines.indexOf(START_LINES.fail)
  return {
    failed: at !== -1,
    reason: at === -1 ? null : (lines[at + 1] ?? null),
    openedForRecovery: lines.includes(START_LINES.openedForRecovery),
    openedNormally: lines.includes(START_LINES.openedNormally),
    ready: lines.includes(START_LINES.ready),
    keepsTheWindow: lines.includes(KEEP_WINDOW_LINE),
  }
}

/**
 * The built files that are missing or older than the newest source, by `out/`-relative path.
 * `built` maps each path to its mtime, or null when it is missing.
 */
export function staleBuild(built, newestSource) {
  return Object.entries(built)
    .filter(([, mtime]) => mtime === null || mtime < newestSource)
    .map(([path]) => path)
}

/**
 * Whether a data folder may be used: under the temp directory, and nowhere near the app's own
 * (`~/Library/Application Support/@brobot2` on a Mac, `%APPDATA%\@brobot2` on Windows). Windows
 * compares without case, as its file system does, and has no socket to fit: its gate is a pipe.
 */
export function refusedDataFolder(
  folder,
  {
    temp = tmpdir(),
    home = homedir(),
    platform = process.platform,
    appData = process.env.APPDATA,
  } = {},
) {
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  const at = path.resolve(folder)
  const own = windows
    ? path.join(appData ?? path.join(home, 'AppData', 'Roaming'), '@brobot2')
    : path.join(home, 'Library', 'Application Support', '@brobot2')
  const same = (text) => (windows ? text.toLowerCase() : text)
  const within = (inner, outer) =>
    same(inner) === same(outer) || same(inner).startsWith(same(outer + path.sep))
  if (within(at, own)) return `${at} is inside BroBot's own data folder`
  if (!within(at, path.resolve(temp)) || same(at) === same(path.resolve(temp))) {
    return `${at} is not under the temp directory`
  }
  if (!windows && path.join(at, GATE_SOCKET).length > SUN_PATH_MAX) {
    return `${at} is too long for the one-host gate socket; run with a shorter TMPDIR`
  }
  return null
}

/** Whether a debugging port may be used: never a person's app's. */
export function refusedPort(port) {
  if (!Number.isInteger(port) || port <= 0) return `${String(port)} is not a port`
  if (port === FORBIDDEN_PERSON_PORT || port === FORBIDDEN_DEFAULT_PORT) {
    return `${String(port)} belongs to a person's BroBot`
  }
  return null
}
