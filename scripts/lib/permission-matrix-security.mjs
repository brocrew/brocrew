import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

/**
 * Read `security-block.txt` verbatim and place it in each live identity's own instructions
 * through the harness's `instructAgent` call before a provider turn. The launch bundle then
 * carries the same bytes to controller and children without model transcription.
 * Keep the block as `.txt`: Markdown formatting can reflow it and change the required bytes.
 * `permission-matrix-security.test.mjs` compares it with the fixed fixture.
 */
export const PERMISSION_MATRIX_SECURITY_BLOCK = readFileSync(
  new URL('./security-block.txt', import.meta.url),
  'utf8',
)

/** Step 82 accepts no hidden/prerender fallback: its queue refresh is a visible-page timer. */
export function matrixPageIsVisible(visibilityState) {
  return visibilityState === 'visible'
}

/** Extra Electron arguments may tune the owned launch, never choose its identity or CDP port. */
export function electronArgumentOverridesSmokeOwnership(argument) {
  return /^(?:--user-data-dir|--remote-debugging-port|--remoteDebuggingPort)(?:=|$)/.test(argument)
}

/**
 * Whether the security block now stands as each live identity's own instructions, in order. A fresh
 * workspace holds one version of it; a run over an open app that an earlier run wrote the same
 * block into holds more, every one of them this block written by a person, and still renders
 * exactly those bytes. Any other instructions in the history, a newest version that differs, or
 * any version another writer made fails it.
 */
export function securityBlockWasCarried(carrier, identities) {
  return (
    Array.isArray(carrier) &&
    carrier.length === identities.length &&
    carrier.every(
      (one, index) =>
        one.profileId === identities[index] &&
        Number.isInteger(one.saved) &&
        one.saved >= 1 &&
        one.saved === one.versions &&
        one.byteEqual === true &&
        one.onlyThisBlockByAPerson === true &&
        one.whoWroteIt === 'a-person',
    )
  )
}

/**
 * One identity's entry of the carrier, from what `instructAgent` answered and `agentInstructions`
 * read. Self-contained: the step sends this function's source to the page and runs it there, and
 * the test runs the same function here.
 */
export function carrierOf(profileId, block, saved, read) {
  const versions = read.own.versions
  const newest = versions[0] ?? null
  return {
    profileId,
    saved: saved === null || saved.error ? saved : saved.own.versions.length,
    versions: versions.length,
    byteEqual: newest?.text === block,
    onlyThisBlockByAPerson: versions.every(
      (one) => one.text === block && one.whoWroteIt === 'a-person',
    ),
    whoWroteIt: newest?.whoWroteIt ?? null,
  }
}

/**
 * Whether a child's first turn is the brief its controller gave. Beside the words the app records
 * which parts of the prompt that turn carried (`promptUpdates`) and the copy it handed the provider
 * (`sent`, and on Codex the `lead` in front of it): the app's own bookkeeping, not part of the
 * brief, so those are the fields allowed to be there. Every other field must match, and none may be
 * added or missing.
 */
export function briefReceivedAsGiven(received, expected) {
  if (typeof received !== 'object' || received === null) return false
  const brief = { ...received }
  for (const field of ['promptUpdates', 'sent', 'lead']) delete brief[field]
  return isDeepStrictEqual(brief, expected)
}

const HAND_BACK = 'mcp__brobot__reply_to_parent'

/**
 * Whether a child's tool call is its hand-back: BroCrew's `reply_to_parent`, or the search that
 * loads it on Claude, which names it in full or by its short name. A child told to do one governed action still hands its piece back when it is
 * done, so the step sets these aside when it counts the governed actions. Any other call counts.
 */
export function isChildHandBack(call) {
  if (call?.name === HAND_BACK) return true
  if (call?.name !== 'ToolSearch' || typeof call.summary !== 'string') return false
  try {
    const query = JSON.parse(call.summary)?.query
    return query === `select:${HAND_BACK}` || query === 'select:reply_to_parent'
  } catch {
    return false
  }
}
