import { afterEach, beforeEach, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { TURNS_BACK_MAX } from '../src/shared/last-exchange'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { answerOn } from './helpers/call-tool'
import { fullReplyPath, wholeReply } from './lib/full-reply'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'

/**
 * A read_transcript read that leaves older turns unshown says so and names a way to read them.
 * Followed as named, that way must work, also when the read already asked for the most turns and
 * the last turn shown began in the same millisecond as the next older one.
 */
const AT = Date.parse('2026-11-25T08:00:00Z')
const MINUTE = 60_000
const MATCHING = TURNS_BACK_MAX + 5
const entry = (i: number) => `fictional ledger entry ${String(i)} mentions tidepool`

let world: AServiceWorld
let host: RuntimeHost
let reader: string
let target: string

beforeEach(async () => {
  world = aServiceWorld()
  world.anAgent('reader', 'normal')
  world.anAgent('worker', 'normal')
  host = world.aHost()
  reader = await world.aPersonOpens(host, 'reader')
  const given = await world.gives(host, reader, 'worker')
  if (!given.ok) throw new Error('the task was not recorded')
  target = given.owner
  const write = (event: Record<string, unknown>, at: number) =>
    world.store.append(target, world.store.nextOrdinal(target), event as TranscriptEvent, at)
  // Entries 0 to 5 share one millisecond, across the boundary between the newest 20 and the rest.
  const startOf = (i: number) => AT + Math.max(i, 5) * MINUTE
  for (let i = 0; i < MATCHING; i++) {
    write({ type: 'user_turn', text: entry(i) }, startOf(i))
    write({ type: 'assistant_message', text: `noted entry ${String(i)}` }, startOf(i) + 1)
  }
})

afterEach(async () => {
  await world.cleanUp()
})

const read = async (args: Record<string, unknown>) =>
  answerOn(agentToolsFor(host, reader), 'read_transcript', { agent: target, ...args })

/**
 * Reads as the answers say, following each named way on, and returns every entry seen. `reply`
 * says which answer is followed: the reply itself, or the whole answer its temp file holds.
 * `between` runs after the first read, as other work goes on in the conversation.
 */
async function readToTheEnd(
  asked: Record<string, unknown>,
  reply: 'short' | 'whole' = 'whole',
  between: () => void = () => {},
): Promise<Set<number>> {
  const seen = new Set<number>()
  let args = asked
  for (let page = 0; page < 8; page++) {
    const answer = await read(args)
    expect(answer.structured).toMatchObject({ outcome: 'ok' })
    const text = reply === 'whole' ? wholeReply(answer.text) : answer.text
    for (const [, i] of text.matchAll(/fictional ledger entry (\d+) mentions/gu))
      seen.add(Number(i))
    if (page === 0) between()
    const before = /before: (\d+)/u.exec(text)?.[1]
    if (before !== undefined) {
      args = { ...args, before: Number(before) }
      continue
    }
    if (/larger turns_back/u.test(text)) {
      expect(args['turns_back']).toBeLessThan(TURNS_BACK_MAX)
      args = { ...args, turns_back: TURNS_BACK_MAX }
      continue
    }
    return seen
  }
  throw new Error('the reads did not come to an end')
}

const everyEntry = [...Array(MATCHING).keys()]
const sorted = (seen: Set<number>) => [...seen].sort((a, b) => a - b)

it('a search at the most turns names a way on that reads every older match', async () => {
  const first = await read({ search: 'tidepool', turns_back: TURNS_BACK_MAX })
  expect(first.structured).toMatchObject({ outcome: 'ok', matched: MATCHING, older: true })
  // The reply is the short form, its whole answer in a temp file: both are followed below.
  expect(fullReplyPath(first.text)).not.toBeNull()
  const whole = wholeReply(first.text)
  expect(whole).toContain(entry(24))
  expect(whole).not.toContain(entry(0))

  for (const reply of ['whole', 'short'] as const) {
    const seen = await readToTheEnd({ search: 'tidepool', turns_back: TURNS_BACK_MAX }, reply)
    expect(sorted(seen), reply).toEqual(everyEntry)
  }
})

it('an unfiltered read at the most turns names a way on that reads every older turn', async () => {
  const first = await read({ turns_back: TURNS_BACK_MAX })
  expect(first.structured).toMatchObject({ outcome: 'ok', older: true })
  expect(fullReplyPath(first.text)).not.toBeNull()

  for (const reply of ['whole', 'short'] as const) {
    const seen = await readToTheEnd({ turns_back: TURNS_BACK_MAX }, reply)
    expect(sorted(seen), reply).toEqual(everyEntry)
  }
})

it('a turn added between reads does not move the way on', async () => {
  const added = () =>
    world.store.append(
      target,
      world.store.nextOrdinal(target),
      { type: 'user_turn', text: 'a newer fictional turn mentions tidepool' } as TranscriptEvent,
      AT + 60 * MINUTE,
    )
  for (const asked of [{ search: 'tidepool' }, {}]) {
    const seen = await readToTheEnd({ ...asked, turns_back: TURNS_BACK_MAX }, 'whole', added)
    expect(sorted(seen)).toEqual(everyEntry)
  }
})

it('below the most turns, the way on is still a larger turns_back', async () => {
  const seen = await readToTheEnd({ search: 'tidepool', turns_back: 3 })
  expect(sorted(seen)).toEqual(everyEntry)
})
