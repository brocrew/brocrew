import { describe, expect, it } from 'vitest'
import { LOOK_EVERY_MS } from '../src/renderer/src/lib/persons-queue'
import { runtimeScreenCode } from './lib/runtime-screen-source'

/**
 * # D-019 · the rail learns what an agent is doing from the push, not by asking its list again
 *
 * ## What this file pins, and why it is a source census
 *
 * The host's one state (the one `get_agent_status` words) is drawn from the rail's list. UI-001
 * had the screen ask that list again wherever the state MIGHT have moved: when the five-second
 * waits reading moved, when work moved, and on the band's half-minute tick. Main now says when it
 * DID move — `runtime:states` carries each conversation whose state changed and the state it is in
 * now — so those re-reads are gone, and this file pins what took their place:
 *
 *  1. the screen hands every `runtime:states` message to the rail (`hearStates`) and lets go of it
 *     on unmount, and the rail folds it in without asking anything;
 *  2. the screen still asks the rail's list when work moves, for the work that names each
 *     conversation, which no push carries — and otherwise only on the `conversations` subject and
 *     after a retitle, never to learn a state;
 *  3. the band's half-minute tick reads the cast and nothing else;
 *  4. the waits reading keeps itself and asks nothing of the rail;
 *  5. the five-second tick feeds that reading and never asks the list itself.
 *
 * The file keeps the name the mutation tables know it by.
 *
 * Nothing in this repository mounts `RuntimeScreen`, so the wiring is read from its source, sliced
 * per function, per arm and per lifecycle hook, and every bound is asserted to exist before
 * anything is asserted about what lies between them.
 *
 * ## Every census below reads CODE, never prose
 *
 * The screen's and the rail's docblocks quote `onStates`, `hearStates` and `refreshResumable`
 * constantly. {@link code} blanks every comment through `prose-spans.ts`' parser, so a docblock
 * cannot satisfy or defeat a census.
 */

interface Source {
  readonly file: string
  readonly code: string
}

const SCREEN: Source = {
  file: 'RuntimeScreen.vue and its composables',
  code: runtimeScreenCode(),
}

/** The index of a marker that is in the source exactly once. */
function once(marker: string, where: Source = SCREEN): number {
  const at = where.code.indexOf(marker)
  expect(at, `${JSON.stringify(marker)} is no longer in ${where.file}`).toBeGreaterThan(-1)
  expect(
    where.code.indexOf(marker, at + 1),
    `${JSON.stringify(marker)} is in ${where.file} more than once`,
  ).toBe(-1)
  return at
}

/** A top-level function, from its signature to (not including) the `}` that closes it. */
function functionOf(signature: string, where: Source = SCREEN): string {
  const at = once(signature, where)
  const end = where.code.indexOf('\n}', at)
  expect(end, `${signature} has no closing brace at column zero`).toBeGreaterThan(at)
  return where.code.slice(at, end)
}

/** A `setInterval(...)` call, whole, by balancing its brackets, from a marker that names it. */
function intervalOf(marker: string): string {
  const at = once(marker)
  const open = SCREEN.code.indexOf('(', at + marker.length - 1)
  expect(open, `${marker} has no argument list`).toBe(at + marker.length - 1)
  let depth = 0
  let end = open
  for (; end < SCREEN.code.length; end += 1) {
    if (SCREEN.code[end] === '(') depth += 1
    if (SCREEN.code[end] === ')') {
      depth -= 1
      if (depth === 0) break
    }
  }
  expect(depth, `${marker} is never closed`).toBe(0)
  return SCREEN.code.slice(at, end + 1)
}

/** Where the rail's list is asked from this screen, however the call is awaited or chained. */
const ASKS_THE_RAILS_LIST = /\brail\.value\?\.refreshResumable\(\)/g

describe('D-019 · the rail learns what an agent is doing from the push, not by asking its list again', () => {
  it('work moving still asks the rail’s list, for the work that names each conversation — and nothing asks it to learn a state', () => {
    const conversationsAt = once('    conversations: () => {')
    const workAt = once('    work: () => {')
    const agentsAt = once('    agents: ')
    expect(conversationsAt).toBeLessThan(workAt)
    expect(workAt).toBeLessThan(agentsAt)
    const arm = SCREEN.code.slice(workAt, agentsAt)

    // The control: this is the work arm and not a neighbour. It runs the work readers, and it
    // does not run the conversations arm's `readTheRoom`.
    expect(arm).toContain('void rereadTheCast()')
    expect(arm).toContain('void readWhoIsWorking(true)')
    expect(arm).toContain('void readTheWork()')
    expect(arm).not.toContain('readTheRoom')

    // The rail's list, asked once, as a bare statement: nothing waits on it here.
    expect(arm).toMatch(/^\s*void rail\.value\?\.refreshResumable\(\)\s*$/m)
    expect(arm.match(ASKS_THE_RAILS_LIST)).toHaveLength(1)

    // A rename reads the selected title. Its work notice reaches the rail through the work arm.
    const rename = functionOf('async function renameConversation(')
    expect(rename).toContain('void readSelectedIdentity()')
    expect(rename).not.toMatch(ASKS_THE_RAILS_LIST)

    // Only conversation, work and agents notices ask the rail's list: the list carries each
    // conversation's saved title, which an agent's new name can change (1259). The library read
    // is separate.
    const conversations = SCREEN.code.slice(conversationsAt, workAt)
    const agents = SCREEN.code.slice(agentsAt, once('    persons: () => {'))
    expect(conversations).toContain('void library.value?.reread()')
    expect(arm).not.toContain('library.value?.reread()')
    const places = [conversations, arm, agents]
    expect(places.map((place) => place.match(ASKS_THE_RAILS_LIST)?.length ?? 0)).toEqual([1, 1, 1])
    expect(SCREEN.code.match(ASKS_THE_RAILS_LIST)).toHaveLength(3)
  })

  it('the one glance left on a clock asks nothing of the rail and reads no cast', () => {
    // The whole call, so nothing can ride beside the glance — gated or not. ⚑ D-033 · the band
    // has no tick of its own any more: every move of its work is pushed.
    expect(intervalOf('glancing = setInterval(')).toBe(
      'glancing = setInterval(() => void glance(), ROSTER_EVERY_MS)',
    )
    expect(SCREEN.code).not.toContain('casting = setInterval(')
  })

  it('a waits reading keeps itself and asks nothing of the rail; a refused one keeps the last', () => {
    // The whole body: the reading is asked, and stored only when it is one — `null` is *we did
    // not look*, and blanking on it would put every row back on its live facets.
    const fn = functionOf('async function readWhatIsWaitingOnce(): Promise<void> {')
    expect(fn).toMatch(
      /^async function readWhatIsWaitingOnce\(\): Promise<void> \{\s*const reading = await store\.whatEachConversationIsWaitingOn\(\)\s*if \(reading !== null\) conversationWaits\.value = reading\s*$/,
    )
    // …and nothing is kept to compare the next reading with.
    expect(SCREEN.code).not.toMatch(/\bwaitsSeen\b/)
  })

  it('the five-second tick is what feeds the waits reading, and it never asks the list itself', () => {
    const call = intervalOf('looking = setInterval(')

    // The control: this is the queue's interval, and it holds the reader the waits come from.
    expect(call).toContain('void lookForWhatIsYours(true)')
    expect(call).not.toContain('readTheWorkspace')
    expect(call).toContain('void readWhatIsWaiting()')
    expect(call.endsWith(', LOOK_EVERY_MS)')).toBe(true)
    expect(LOOK_EVERY_MS).toBe(5_000)

    // The first reading exists too, on the first pass before the interval, so the waits are drawn
    // before the first tick.
    const firstPass = SCREEN.code.slice(
      SCREEN.code.indexOf('\n  void lookForWhatIsYours()\n'),
      SCREEN.code.indexOf('looking = setInterval('),
    )
    expect(SCREEN.code.indexOf('\n  void lookForWhatIsYours()\n')).toBeGreaterThan(-1)
    expect(SCREEN.code.indexOf('\n  void lookForWhatIsYours()\n')).toBe(
      SCREEN.code.lastIndexOf('\n  void lookForWhatIsYours()\n'),
    )
    expect(firstPass).toContain('void readWhatIsWaiting()')

    // The rail's list is not asked on the five seconds: what each agent is doing is pushed.
    expect(call).not.toMatch(/\brail\b|refreshResumable/)
  })
})
