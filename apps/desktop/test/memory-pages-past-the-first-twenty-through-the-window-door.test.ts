import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { AgentMemoryReading, AgentMemoryStore } from '../src/shared/agent-memory'
import { F093World } from './lib/f093-host'

/**
 * # F093 · C8 b — `agentMemory({ profileId, after, limit })`, paged, through the window's own door
 *
 * ⚑ The contract (§1.7): `limit` defaults to 20 and is at most 100; each store carries `total` and
 * `nextAfter`, the last file the page went through (`null` after the last page); the fixed files are
 * on page one only; a page ends at its 256 KiB budget and the next goes on with the file that did not
 * fit, so no file falls between two pages, and a file removed between pages moves nothing. Managed
 * entries on every page can be amended through a fresh guarded selection.
 *
 * ⚑ The dev's test reads `host.agentMemoryPage` directly for page one and page two; these go through
 * `executeRuntimeCommand`, as the preload's `agentMemory` does, and read a second full page, the last
 * partial one, a page that straddles the twentieth file, a page past the end, and the budget's edge.
 */

describe('F093 · memory pages, through the window’s door', () => {
  let world: F093World
  let host: RuntimeHost

  beforeEach(() => {
    world = new F093World()
    host = world.buildHost()
  })

  afterEach(async () => {
    await world.dispose()
  })

  /** `MEMORY.md` and `count` topic files, `topic-00.md` … — each `bytes` long when given. */
  const seed = (count: number, bytes?: (at: number) => number): void => {
    const dir = join(world.homeOf('claude', 'lead'), 'memory')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'MEMORY.md'), '- [Style](style.md) — one line per change\n')
    for (let at = 0; at < count; at++) {
      const name = `topic-${String(at).padStart(2, '0')}.md`
      const size = bytes?.(at)
      writeFileSync(
        join(dir, name),
        size === undefined ? `Topic ${String(at)}.\n` : 'x'.repeat(size),
      )
    }
  }

  const page = async (input: { after?: string; limit?: number }): Promise<AgentMemoryStore> => {
    const reading = (await executeRuntimeCommand(host, world.window, {
      kind: 'agentMemory',
      profileId: 'lead',
      ...input,
    })) as AgentMemoryReading
    const claude = reading.stores.find((one) => one.provider === 'claude')
    if (claude === undefined) throw new Error('no Claude store')
    return claude
  }

  const names = (store: AgentMemoryStore): string[] =>
    store.entries.map((one) => basename(one.path))
  const topics = (from: number, to: number): string[] =>
    Array.from({ length: to - from }, (_, at) => `topic-${String(from + at).padStart(2, '0')}.md`)

  it('⚑ a limit alone pages: the fixed file and the first topics, with the total and where the next page starts', async () => {
    seed(45)
    const first = await page({ limit: 5 })
    expect(names(first)).toEqual(['MEMORY.md', ...topics(0, 5)])
    expect(first.total).toBe(46)
    expect(first.nextAfter).toBe('topic-04.md')
    expect(first.entries.every((one) => one.amendable)).toBe(true)
  })

  it('⚑ a name alone pages twenty: a second full page, without the fixed file', async () => {
    seed(45)
    const second = await page({ after: 'topic-19.md' })
    expect(names(second)).toEqual(topics(20, 40))
    expect(second.total).toBe(46)
    expect(second.nextAfter).toBe('topic-39.md')
    expect(second.entries.every((one) => one.amendable)).toBe(true)
  })

  it('the last page is partial and says it is the last', async () => {
    seed(45)
    const last = await page({ after: 'topic-39.md', limit: 20 })
    expect(names(last)).toEqual(topics(40, 45))
    expect(last.nextAfter).toBeNull()
    expect(last.total).toBe(46)
    expect(last.entries.every((one) => one.amendable)).toBe(true)
  })

  it('a page after the last name or past it is an empty last page, and still says how many there are', async () => {
    seed(45)
    for (const after of ['topic-44.md', 'topic-99.md']) {
      const beyond = await page({ after, limit: 20 })
      expect(beyond.entries, after).toEqual([])
      expect(beyond.nextAfter, after).toBeNull()
      expect(beyond.total, after).toBe(46)
      // Not "nothing written": the store holds 46.
      expect(beyond.state, after).toBe('past-the-last-page')
    }
  })

  it('does not skip an unread entry when a previously listed topic is removed', async () => {
    seed(6)
    const first = await page({ limit: 3 })
    expect(names(first)).toEqual(['MEMORY.md', ...topics(0, 3)])
    expect(first.nextAfter).toBe('topic-02.md')
    rmSync(join(world.homeOf('claude', 'lead'), 'memory', 'topic-00.md'))

    const second = await page({ after: first.nextAfter!, limit: 3 })
    expect(names(second)).toEqual(topics(3, 6))
    expect(second.nextAfter).toBeNull()
  })

  it('⛔ a limit over 100 is refused at the door', async () => {
    seed(3)
    await expect(page({ limit: 101 })).rejects.toThrow(/invalid runtime command/)
    expect(names(await page({ limit: 100 }))).toEqual(['MEMORY.md', ...topics(0, 3)])
  })

  it('⛔ a page ends where its 256 KiB do, and the next starts at the file that did not fit — none falls between', async () => {
    // ⚑ Five of 60 KiB and a small sixth: four fit beside MEMORY.md, the fifth does not.
    seed(6, (at) => (at < 5 ? 60 * 1024 : 1024))
    const first = await page({ limit: 20 })
    expect(names(first)).toEqual(['MEMORY.md', ...topics(0, 4)])
    expect(first.nextAfter).toBe('topic-03.md')
    const second = await page({ after: first.nextAfter ?? 'none', limit: 20 })
    expect(names(second)).toEqual(topics(4, 6))
    expect(second.nextAfter).toBeNull()
    // ⛔ Every topic file once, in order, across the two pages.
    expect([...names(first).slice(1), ...names(second)]).toEqual(topics(0, 6))
  })
})
